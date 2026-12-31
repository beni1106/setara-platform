use std::collections::{HashMap, HashSet};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{
    auth::{Actor, Role},
    dto::order::{
        CreateOrderData, CreateOrderRequest, CreateOrderResponse, OrderData, OrderItemData,
        OrderResponse, OrderStatus, ReviseOrderRequest,
    },
    errors::{ApiError, ErrorResponse},
    idempotency::{self, Claim},
    state::AppState,
};

const MAX_ITEMS: usize = 50;
const MAX_QUANTITY: i32 = 99;

/// Item yang sudah divalidasi, apa pun asal requestnya.
struct ItemInput<'a> {
    order_item_id: Option<Uuid>,
    product_id: Uuid,
    quantity: i32,
    customization: Option<&'a Value>,
}

struct PricedItem {
    order_item_id: Option<Uuid>,
    product_id: Uuid,
    name: String,
    quantity: i32,
    unit_price_idr: i64,
    line_total_idr: i64,
    customization: Value,
}

/// Harga dan ketersediaan selalu diambil dari database.
async fn price_items(
    conn: &mut PgConnection,
    items: &[ItemInput<'_>],
) -> Result<(Vec<PricedItem>, i64), ApiError> {
    if items.is_empty() || items.len() > MAX_ITEMS {
        return Err(ApiError::Validation("items must contain 1 to 50 entries"));
    }

    let ids: Vec<Uuid> = items.iter().map(|item| item.product_id).collect();

    let rows: Vec<(Uuid, String, i64, bool)> = sqlx::query_as(
        "SELECT id, name, price_idr, is_available FROM products
         WHERE id = ANY($1) ORDER BY id FOR SHARE",
    )
    .bind(&ids)
    .fetch_all(conn)
    .await?;

    let catalog: HashMap<Uuid, (String, i64, bool)> = rows
        .into_iter()
        .map(|(id, name, price, available)| (id, (name, price, available)))
        .collect();

    let mut total: i64 = 0;
    let mut priced = Vec::with_capacity(items.len());

    for item in items {
        if !(1..=MAX_QUANTITY).contains(&item.quantity) {
            return Err(ApiError::Validation("quantity must be between 1 and 99"));
        }

        let customization = match item.customization {
            None | Some(Value::Null) => json!({}),
            Some(value @ Value::Object(_)) => value.clone(),
            Some(_) => return Err(ApiError::Validation("customization must be an object")),
        };

        let (name, price, available) = catalog
            .get(&item.product_id)
            .ok_or(ApiError::UnknownProduct)?;

        if !available {
            return Err(ApiError::ProductUnavailable);
        }

        let line_total = price
            .checked_mul(i64::from(item.quantity))
            .ok_or(ApiError::Validation("order total is too large"))?;
        total = total
            .checked_add(line_total)
            .ok_or(ApiError::Validation("order total is too large"))?;

        priced.push(PricedItem {
            order_item_id: item.order_item_id,
            product_id: item.product_id,
            name: name.clone(),
            quantity: item.quantity,
            unit_price_idr: *price,
            line_total_idr: line_total,
            customization,
        });
    }

    Ok((priced, total))
}

/// Menyimpan satu versi (immutable), menjadikannya versi aktif, dan mencatat event.
async fn write_version(
    conn: &mut PgConnection,
    order_id: Uuid,
    version_number: i32,
    actor: Actor,
    change_summary: Option<&str>,
    items: Vec<PricedItem>,
    total: i64,
) -> Result<CreateOrderData, ApiError> {
    let version_id: Uuid = sqlx::query_scalar(
        "INSERT INTO order_versions
             (order_id, version_number, created_by_user_id, created_by_type,
              change_summary, total_amount_idr)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id",
    )
    .bind(order_id)
    .bind(version_number)
    .bind(actor.id)
    .bind(actor.role.as_db())
    .bind(change_summary)
    .bind(total)
    .fetch_one(&mut *conn)
    .await?;

    for item in items {
        let order_item_id = match item.order_item_id {
            Some(id) => id,
            None => {
                sqlx::query_scalar("INSERT INTO order_items (order_id) VALUES ($1) RETURNING id")
                    .bind(order_id)
                    .fetch_one(&mut *conn)
                    .await?
            }
        };

        sqlx::query(
            "INSERT INTO order_version_items
                 (order_id, order_version_id, order_item_id, product_id,
                  product_name_snapshot, quantity, unit_price_idr, line_total_idr, customization)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(order_id)
        .bind(version_id)
        .bind(order_item_id)
        .bind(item.product_id)
        .bind(item.name)
        .bind(item.quantity)
        .bind(item.unit_price_idr)
        .bind(item.line_total_idr)
        .bind(item.customization)
        .execute(&mut *conn)
        .await?;
    }

    sqlx::query(
        "UPDATE orders
         SET current_version_id = $2, status = 'pending_approval', updated_at = NOW()
         WHERE id = $1",
    )
    .bind(order_id)
    .bind(version_id)
    .execute(&mut *conn)
    .await?;

    let event_type = if version_number == 1 {
        "order.created"
    } else {
        "order.revised"
    };

    sqlx::query(
        "INSERT INTO order_events
             (order_id, order_version_id, actor_user_id, actor_type, event_type, payload)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(order_id)
    .bind(version_id)
    .bind(actor.id)
    .bind(actor.role.as_db())
    .bind(event_type)
    .bind(json!({ "version_number": version_number, "total_amount_idr": total }))
    .execute(&mut *conn)
    .await?;

    Ok(CreateOrderData {
        order_id,
        order_version_id: version_id,
        version_number,
        status: OrderStatus::PendingApproval,
        total_amount_idr: total,
    })
}

/// Customer hanya boleh mengakses ordernya sendiri. Kasir boleh mengakses order
/// yang belum punya kasir atau yang ditugaskan kepadanya.
pub(super) fn authorize(
    actor: Actor,
    customer_id: Uuid,
    cashier_id: Option<Uuid>,
) -> Result<(), ApiError> {
    let allowed = match actor.role {
        Role::Customer => actor.id == customer_id,
        Role::Cashier => cashier_id.is_none_or(|id| id == actor.id),
    };

    // 404, bukan 403, agar keberadaan order orang lain tidak bocor.
    if allowed {
        Ok(())
    } else {
        Err(ApiError::OrderNotFound)
    }
}

/// Create an order draft (version 1).
#[utoipa::path(
    post,
    path = "/api/v1/orders",
    request_body = CreateOrderRequest,
    params(("Idempotency-Key" = String, Header, description = "Unique key per action")),
    responses(
        (status = 201, body = CreateOrderResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 409, body = ErrorResponse),
        (status = 422, body = ErrorResponse)
    )
)]
pub async fn create_order(
    State(state): State<AppState>,
    actor: Actor,
    headers: HeaderMap,
    body: Result<Json<CreateOrderRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if actor.role != Role::Customer {
        return Err(ApiError::Forbidden);
    }

    let key = idempotency::key_from(&headers)?;
    let Json(request) = body.map_err(|_| ApiError::BadRequest("Invalid JSON request body"))?;
    let claim = Claim {
        actor_id: actor.id,
        operation: "order.create",
        key: &key,
    };

    let mut tx = state.db.begin().await?;

    if let Some(previous) = claim.begin(&mut tx, &request).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    let inputs: Vec<ItemInput> = request
        .items
        .iter()
        .map(|item| ItemInput {
            order_item_id: None,
            product_id: item.product_id,
            quantity: item.quantity,
            customization: item.customization.as_ref(),
        })
        .collect();
    let (items, total) = price_items(&mut tx, &inputs).await?;

    let order_id = Uuid::new_v4();
    let order_number = format!("ORD-{}", order_id.simple().to_string().to_uppercase());

    sqlx::query("INSERT INTO orders (id, order_number, customer_id) VALUES ($1, $2, $3)")
        .bind(order_id)
        .bind(order_number)
        .bind(actor.id)
        .execute(&mut *tx)
        .await?;

    let data = write_version(&mut tx, order_id, 1, actor, None, items, total).await?;
    let response =
        serde_json::to_value(CreateOrderResponse { data }).map_err(ApiError::internal)?;

    claim.complete(&mut tx, order_id, &response).await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(response)))
}

/// Replace the item list of an order, producing a new version.
#[utoipa::path(
    post,
    path = "/api/v1/orders/{order_id}/versions",
    request_body = ReviseOrderRequest,
    params(
        ("order_id" = Uuid, Path),
        ("Idempotency-Key" = String, Header, description = "Unique key per action")
    ),
    responses(
        (status = 201, body = CreateOrderResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse),
        (status = 422, body = ErrorResponse)
    )
)]
pub async fn revise_order(
    State(state): State<AppState>,
    actor: Actor,
    Path(order_id): Path<Uuid>,
    headers: HeaderMap,
    body: Result<Json<ReviseOrderRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let key = idempotency::key_from(&headers)?;
    let Json(request) = body.map_err(|_| ApiError::BadRequest("Invalid JSON request body"))?;
    let operation = format!("order.revise:{order_id}");
    let claim = Claim {
        actor_id: actor.id,
        operation: &operation,
        key: &key,
    };

    let mut tx = state.db.begin().await?;

    // Kunci baris order: revisi bersamaan diproses satu per satu.
    let (customer_id, cashier_id, status): (Uuid, Option<Uuid>, String) = sqlx::query_as(
        "SELECT customer_id, barista_id, status FROM orders WHERE id = $1 FOR NO KEY UPDATE",
    )
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::OrderNotFound)?;

    authorize(actor, customer_id, cashier_id)?;

    // Dicek sebelum expected_version agar retry tetap mendapat respons semula.
    if let Some(previous) = claim.begin(&mut tx, &request).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    // Dibaca setelah lock, jadi sudah mencakup revisi yang baru saja commit.
    let latest: i32 =
        sqlx::query_scalar("SELECT MAX(version_number) FROM order_versions WHERE order_id = $1")
            .bind(order_id)
            .fetch_one(&mut *tx)
            .await?;

    if !matches!(
        status.as_str(),
        "draft" | "needs_clarification" | "pending_approval"
    ) {
        return Err(ApiError::OrderNotEditable);
    }

    if request.expected_version != latest {
        return Err(ApiError::VersionConflict);
    }

    let existing: HashSet<Uuid> =
        sqlx::query_scalar("SELECT id FROM order_items WHERE order_id = $1")
            .bind(order_id)
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .collect();

    let mut seen = HashSet::new();
    for id in request.items.iter().filter_map(|item| item.order_item_id) {
        if !existing.contains(&id) || !seen.insert(id) {
            return Err(ApiError::Validation(
                "order_item_id must belong to this order and appear only once",
            ));
        }
    }

    let inputs: Vec<ItemInput> = request
        .items
        .iter()
        .map(|item| ItemInput {
            order_item_id: item.order_item_id,
            product_id: item.product_id,
            quantity: item.quantity,
            customization: item.customization.as_ref(),
        })
        .collect();
    let (items, total) = price_items(&mut tx, &inputs).await?;

    if actor.role == Role::Cashier {
        sqlx::query("UPDATE orders SET barista_id = $2 WHERE id = $1")
            .bind(order_id)
            .bind(actor.id)
            .execute(&mut *tx)
            .await?;
    }

    let data = write_version(
        &mut tx,
        order_id,
        latest + 1,
        actor,
        request.change_summary.as_deref(),
        items,
        total,
    )
    .await?;
    let response =
        serde_json::to_value(CreateOrderResponse { data }).map_err(ApiError::internal)?;

    claim.complete(&mut tx, order_id, &response).await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(response)))
}

/// Get the current version of an order.
#[utoipa::path(
    get,
    path = "/api/v1/orders/{order_id}",
    params(("order_id" = Uuid, Path)),
    responses(
        (status = 200, body = OrderResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse)
    )
)]
pub async fn get_order(
    State(state): State<AppState>,
    actor: Actor,
    Path(order_id): Path<Uuid>,
) -> Result<Json<OrderResponse>, ApiError> {
    type Header = (Uuid, Option<Uuid>, String, String, Uuid, i32, i64);

    let (customer_id, cashier_id, order_number, status, version_id, version_number, total): Header =
        sqlx::query_as(
            "SELECT o.customer_id, o.barista_id, o.order_number, o.status,
                    v.id, v.version_number, v.total_amount_idr
             FROM orders o
             JOIN order_versions v ON v.id = o.current_version_id
             WHERE o.id = $1",
        )
        .bind(order_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(ApiError::OrderNotFound)?;

    authorize(actor, customer_id, cashier_id)?;

    let items = sqlx::query_as::<_, OrderItemData>(
        "SELECT order_item_id, product_id, product_name_snapshot AS product_name,
                quantity, unit_price_idr, line_total_idr, customization
         FROM order_version_items
         WHERE order_version_id = $1
         ORDER BY product_name_snapshot, order_item_id",
    )
    .bind(version_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(OrderResponse {
        data: OrderData {
            order_id,
            order_number,
            status: OrderStatus::from_db(&status)?,
            order_version_id: version_id,
            version_number,
            total_amount_idr: total,
            items,
        },
    }))
}
