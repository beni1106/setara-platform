use std::collections::{HashMap, HashSet};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::sessions::{assign_cashier, lock_session};
use crate::{
    auth::{Actor, Role, SessionScope},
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

/// Hak akses order, lihat `Actor::can_access`.
pub(super) fn authorize(
    actor: Actor,
    customer_id: Uuid,
    cashier_id: Option<Uuid>,
    session: SessionScope,
) -> Result<(), ApiError> {
    // 404, bukan 403, agar keberadaan order orang lain tidak bocor.
    if actor.can_access(customer_id, cashier_id, session) {
        Ok(())
    } else {
        Err(ApiError::OrderNotFound)
    }
}

pub(super) struct LockedOrder {
    pub session_id: Option<Uuid>,
    pub session_closed: bool,
    pub cashier_id: Option<Uuid>,
    pub status: String,
    pub current_version_id: Option<Uuid>,
}

/// Mengunci order untuk diubah dan memeriksa akses. Perubahan pada order yang sama
/// diproses satu per satu. Urutan lock: session dulu, baru order, agar tidak deadlock.
pub(super) async fn lock_order(
    conn: &mut PgConnection,
    actor: Actor,
    order_id: Uuid,
) -> Result<LockedOrder, ApiError> {
    // session_id tidak pernah berubah setelah order dibuat, jadi aman dibaca tanpa lock.
    let session_id: Option<Uuid> =
        sqlx::query_scalar("SELECT session_id FROM orders WHERE id = $1")
            .bind(order_id)
            .fetch_optional(&mut *conn)
            .await?
            .ok_or(ApiError::OrderNotFound)?;

    let session_closed = match session_id {
        Some(id) => lock_session(conn, id).await?.closed,
        None => false,
    };

    let (customer_id, cashier_id, status, current_version_id): (
        Uuid,
        Option<Uuid>,
        String,
        Option<Uuid>,
    ) = sqlx::query_as(
        "SELECT customer_id, barista_id, status, current_version_id
         FROM orders WHERE id = $1 FOR NO KEY UPDATE",
    )
    .bind(order_id)
    .fetch_one(&mut *conn)
    .await?;

    // Untuk perubahan, session tertutup ditolak pemanggil dengan SESSION_CLOSED,
    // setelah retry idempotent diperiksa.
    let scope = match session_id {
        Some(_) => SessionScope::Open,
        None => SessionScope::None,
    };
    authorize(actor, customer_id, cashier_id, scope)?;

    Ok(LockedOrder {
        session_id,
        session_closed,
        cashier_id,
        status,
        current_version_id,
    })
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
        (status = 404, body = ErrorResponse),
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
    if actor.role == Role::Cashier {
        return Err(ApiError::Forbidden);
    }

    let key = idempotency::key_from(&headers)?;
    let Json(request) = body.map_err(|_| ApiError::BadRequest("Invalid JSON request body"))?;
    let claim = Claim {
        actor_id: actor.id,
        operation: "order.create",
        key: &key,
    };

    if actor.role == Role::Agent && request.session_id.is_none() {
        return Err(ApiError::Validation("session_id is required for AI Agent"));
    }

    let mut tx = state.db.begin().await?;

    let session = match request.session_id {
        Some(id) => {
            let session = lock_session(&mut tx, id).await?;
            // Session tertutup ditolak di bawah dengan SESSION_CLOSED.
            if !actor.can_access(session.customer_id, session.cashier_id, SessionScope::Open) {
                return Err(ApiError::SessionNotFound);
            }
            Some(session)
        }
        None => None,
    };

    if let Some(previous) = claim.begin(&mut tx, &request).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    // Order selalu milik customer, juga ketika agent yang membuatnya.
    let (customer_id, cashier_id) = match &session {
        Some(session) if session.closed => return Err(ApiError::SessionClosed),
        Some(session) => (session.customer_id, session.cashier_id),
        None => (actor.id, None),
    };

    if session.is_some() {
        let has_order: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM orders WHERE session_id = $1)")
                .bind(request.session_id)
                .fetch_one(&mut *tx)
                .await?;
        if has_order {
            return Err(ApiError::SessionHasOrder);
        }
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

    sqlx::query(
        "INSERT INTO orders (id, order_number, customer_id, barista_id, session_id)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(order_id)
    .bind(order_number)
    .bind(customer_id)
    .bind(cashier_id)
    .bind(request.session_id)
    .execute(&mut *tx)
    .await?;

    let data = write_version(&mut tx, order_id, 1, actor, None, items, total).await?;
    let response =
        serde_json::to_value(CreateOrderResponse { data }).map_err(ApiError::internal)?;

    claim
        .complete(&mut tx, order_id, StatusCode::CREATED, &response)
        .await?;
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

    let order = lock_order(&mut tx, actor, order_id).await?;

    // Dicek sebelum expected_version agar retry tetap mendapat respons semula.
    if let Some(previous) = claim.begin(&mut tx, &request).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    if order.session_closed {
        return Err(ApiError::SessionClosed);
    }

    // Dibaca setelah lock, jadi sudah mencakup revisi yang baru saja commit.
    let latest: i32 =
        sqlx::query_scalar("SELECT MAX(version_number) FROM order_versions WHERE order_id = $1")
            .bind(order_id)
            .fetch_one(&mut *tx)
            .await?;

    if !matches!(
        order.status.as_str(),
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

    assign_cashier(
        &mut tx,
        actor,
        order.cashier_id,
        order.session_id,
        Some(order_id),
    )
    .await?;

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

    claim
        .complete(&mut tx, order_id, StatusCode::CREATED, &response)
        .await?;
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
    type Header = (
        Uuid,
        Option<Uuid>,
        Option<String>,
        String,
        String,
        Uuid,
        i32,
        i64,
    );

    let (
        customer_id,
        cashier_id,
        session_status,
        order_number,
        status,
        version_id,
        version_number,
        total,
    ): Header = sqlx::query_as(
        "SELECT o.customer_id, o.barista_id, s.status,
                o.order_number, o.status, v.id, v.version_number, v.total_amount_idr
         FROM orders o
         JOIN order_versions v ON v.id = o.current_version_id
         LEFT JOIN sessions s ON s.id = o.session_id
         WHERE o.id = $1",
    )
    .bind(order_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::OrderNotFound)?;

    let scope = SessionScope::from_db(session_status.as_deref());
    authorize(actor, customer_id, cashier_id, scope)?;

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
