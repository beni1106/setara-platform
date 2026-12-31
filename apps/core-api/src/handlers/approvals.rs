use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{
    orders::{LockedOrder, authorize, lock_order},
    sessions::assign_cashier,
};
use crate::{
    auth::{Actor, Role, SessionScope},
    dto::order::{
        ApprovalDecision, CreateApprovalData, CreateApprovalRequest, CreateApprovalResponse,
        OrderStatus, TicketData, TicketResponse, TicketStatus,
    },
    errors::{ApiError, ErrorResponse},
    idempotency::{self, Claim},
    state::AppState,
};

/// Menyimpan keputusan satu pihak dan mengembalikan status order setelahnya.
/// Order harus sudah dikunci oleh pemanggil.
async fn record_decision(
    conn: &mut PgConnection,
    order: &LockedOrder,
    order_id: Uuid,
    version_id: Uuid,
    actor: Actor,
    decision: ApprovalDecision,
) -> Result<OrderStatus, ApiError> {
    assign_cashier(
        conn,
        actor,
        order.cashier_id,
        order.session_id,
        Some(order_id),
    )
    .await?;

    sqlx::query(
        "INSERT INTO order_approvals
             (order_id, order_version_id, approver_user_id, approver_role, decision)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(order_id)
    .bind(version_id)
    .bind(actor.id)
    .bind(actor.role.as_db())
    .bind(decision.as_db())
    .execute(&mut *conn)
    .await?;

    let event_type = match decision {
        ApprovalDecision::Approved => "order.approved",
        ApprovalDecision::Rejected => "order.rejected",
    };
    sqlx::query(
        "INSERT INTO order_events
             (order_id, order_version_id, actor_user_id, actor_type, event_type)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(order_id)
    .bind(version_id)
    .bind(actor.id)
    .bind(actor.role.as_db())
    .bind(event_type)
    .execute(&mut *conn)
    .await?;

    if decision == ApprovalDecision::Rejected {
        sqlx::query(
            "UPDATE orders SET status = 'needs_clarification', updated_at = NOW() WHERE id = $1",
        )
        .bind(order_id)
        .execute(&mut *conn)
        .await?;
        return Ok(OrderStatus::NeedsClarification);
    }

    // UNIQUE (order_version_id, approver_role) menjamin dua baris berarti dua pihak.
    let approvals: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM order_approvals
         WHERE order_version_id = $1 AND decision = 'approved'",
    )
    .bind(version_id)
    .fetch_one(&mut *conn)
    .await?;

    if approvals < 2 {
        return Ok(OrderStatus::PendingApproval);
    }

    confirm(conn, order_id, version_id).await?;
    Ok(OrderStatus::Confirmed)
}

/// Menerbitkan tiket dan mengonfirmasi order.
async fn confirm(
    conn: &mut PgConnection,
    order_id: Uuid,
    version_id: Uuid,
) -> Result<(), ApiError> {
    let ticket_number = format!("TKT-{}", Uuid::new_v4().simple().to_string().to_uppercase());

    sqlx::query(
        "INSERT INTO order_tickets (order_id, order_version_id, ticket_number)
         VALUES ($1, $2, $3)",
    )
    .bind(order_id)
    .bind(version_id)
    .bind(&ticket_number)
    .execute(&mut *conn)
    .await?;

    sqlx::query(
        "UPDATE orders
         SET status = 'confirmed', confirmed_at = NOW(), updated_at = NOW()
         WHERE id = $1",
    )
    .bind(order_id)
    .execute(&mut *conn)
    .await?;

    sqlx::query(
        "INSERT INTO order_events
             (order_id, order_version_id, actor_type, event_type, payload)
         VALUES ($1, $2, 'system', 'order.confirmed', $3)",
    )
    .bind(order_id)
    .bind(version_id)
    .bind(json!({ "ticket_number": ticket_number }))
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Approve or reject the current version of an order.
#[utoipa::path(
    post,
    path = "/api/v1/orders/{order_id}/approvals",
    request_body = CreateApprovalRequest,
    params(
        ("order_id" = Uuid, Path),
        ("Idempotency-Key" = String, Header, description = "Unique key per action")
    ),
    responses(
        (status = 201, body = CreateApprovalResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse)
    )
)]
pub async fn create_approval(
    State(state): State<AppState>,
    actor: Actor,
    Path(order_id): Path<Uuid>,
    headers: HeaderMap,
    body: Result<Json<CreateApprovalRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    // Persetujuan hanya boleh datang dari manusia.
    if actor.role == Role::Agent {
        return Err(ApiError::Forbidden);
    }

    let key = idempotency::key_from(&headers)?;
    let Json(request) = body.map_err(|_| ApiError::BadRequest("Invalid JSON request body"))?;
    let operation = format!("order.approve:{order_id}");
    let claim = Claim {
        actor_id: actor.id,
        operation: &operation,
        key: &key,
    };

    let mut tx = state.db.begin().await?;

    // Lock yang sama dengan revisi: approval dan revisi tidak bisa saling menyalip.
    let order = lock_order(&mut tx, actor, order_id).await?;

    // Dicek sebelum status agar retry tetap mendapat respons semula.
    if let Some(previous) = claim.begin(&mut tx, &request).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    if order.session_closed {
        return Err(ApiError::SessionClosed);
    }

    let version_id = request.order_version_id;
    if order.current_version_id != Some(version_id) {
        return Err(ApiError::VersionConflict);
    }

    let recorded: Option<String> = sqlx::query_scalar(
        "SELECT decision FROM order_approvals
         WHERE order_version_id = $1 AND approver_role = $2",
    )
    .bind(version_id)
    .bind(actor.role.as_db())
    .fetch_optional(&mut *tx)
    .await?;

    let status = OrderStatus::from_db(&order.status)?;
    let order_status = match recorded {
        // Keputusan yang sama dikirim ulang dengan key lain: tidak ada yang berubah.
        Some(previous) if previous == request.decision.as_db() => status,
        Some(_) => return Err(ApiError::ApprovalAlreadyRecorded),
        None if matches!(status, OrderStatus::PendingApproval) => {
            record_decision(
                &mut tx,
                &order,
                order_id,
                version_id,
                actor,
                request.decision,
            )
            .await?
        }
        None => return Err(ApiError::OrderNotApprovable),
    };

    let response = serde_json::to_value(CreateApprovalResponse {
        data: CreateApprovalData {
            order_id,
            order_version_id: version_id,
            decision: request.decision,
            order_status,
        },
    })
    .map_err(ApiError::internal)?;

    claim
        .complete(&mut tx, order_id, StatusCode::CREATED, &response)
        .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(response)))
}

/// Get the ticket of a confirmed order.
#[utoipa::path(
    get,
    path = "/api/v1/orders/{order_id}/ticket",
    params(("order_id" = Uuid, Path)),
    responses(
        (status = 200, body = TicketResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse)
    )
)]
pub async fn get_ticket(
    State(state): State<AppState>,
    actor: Actor,
    Path(order_id): Path<Uuid>,
) -> Result<Json<TicketResponse>, ApiError> {
    type Access = (Uuid, Option<Uuid>, Option<String>);

    let (customer_id, cashier_id, session_status): Access = sqlx::query_as(
        "SELECT o.customer_id, o.barista_id, s.status
         FROM orders o LEFT JOIN sessions s ON s.id = o.session_id
         WHERE o.id = $1",
    )
    .bind(order_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::OrderNotFound)?;

    let scope = SessionScope::from_db(session_status.as_deref());
    authorize(actor, customer_id, cashier_id, scope)?;

    let (ticket_number, order_version_id, status, issued_at): (String, Uuid, String, String) =
        sqlx::query_as(
            r#"SELECT ticket_number, order_version_id, status,
                      to_char(issued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
               FROM order_tickets WHERE order_id = $1"#,
        )
        .bind(order_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(ApiError::TicketNotFound)?;

    Ok(Json(TicketResponse {
        data: TicketData {
            ticket_number,
            order_id,
            order_version_id,
            status: TicketStatus::from_db(&status)?,
            issued_at,
        },
    }))
}
