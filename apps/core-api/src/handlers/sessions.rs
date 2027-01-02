use std::collections::HashSet;

use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::{
    auth::{Actor, Role, SessionScope},
    dto::{
        order::OrderStatus,
        session::{
            CreateMessageRequest, MessageData, MessageResponse, SessionData, SessionDetailData,
            SessionDetailResponse, SessionListResponse, SessionOrderSummary, SessionResponse,
            parse_db,
        },
    },
    errors::{ApiError, ErrorResponse},
    idempotency::{self, Claim},
    state::AppState,
};

const MAX_BODY_CHARS: usize = 2000;
const MAX_OPTIONS: usize = 10;
const MAX_OPTION_CHARS: usize = 100;

#[derive(FromRow)]
struct SessionRow {
    id: Uuid,
    customer_id: Uuid,
    barista_id: Option<Uuid>,
    status: String,
    last_message_seq: i32,
    created_at: String,
    closed_at: Option<String>,
}

impl SessionRow {
    fn into_data(self) -> Result<SessionData, ApiError> {
        Ok(SessionData {
            session_id: self.id,
            status: parse_db(self.status)?,
            cashier_assigned: self.barista_id.is_some(),
            last_message_seq: self.last_message_seq,
            created_at: self.created_at,
            closed_at: self.closed_at,
        })
    }
}

/// `SELECT` untuk `SessionRow`. Waktu diformat sebagai RFC 3339 UTC.
macro_rules! select_session {
    ($rest:literal) => {
        concat!(
            r#"SELECT id, customer_id, barista_id, status, last_message_seq,
                      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                      to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS closed_at
               FROM sessions "#,
            $rest
        )
    };
}

pub(super) struct LockedSession {
    pub customer_id: Uuid,
    pub cashier_id: Option<Uuid>,
    pub closed: bool,
}

/// Mengunci session. Urutan lock di seluruh API: session dulu, baru order.
pub(super) async fn lock_session(
    conn: &mut PgConnection,
    session_id: Uuid,
) -> Result<LockedSession, ApiError> {
    let (customer_id, cashier_id, status): (Uuid, Option<Uuid>, String) = sqlx::query_as(
        "SELECT customer_id, barista_id, status FROM sessions WHERE id = $1 FOR NO KEY UPDATE",
    )
    .bind(session_id)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::SessionNotFound)?;

    Ok(LockedSession {
        customer_id,
        cashier_id,
        closed: status == "closed",
    })
}

/// Kasir pertama yang bertindak menjadi kasir session beserta ordernya.
/// Session dan order harus sudah dikunci, atau session sudah dikunci lebih dulu.
pub(super) async fn assign_cashier(
    conn: &mut PgConnection,
    actor: Actor,
    current: Option<Uuid>,
    session_id: Option<Uuid>,
    order_id: Option<Uuid>,
) -> Result<(), ApiError> {
    if actor.role != Role::Cashier || current.is_some() {
        return Ok(());
    }

    sqlx::query("UPDATE sessions SET barista_id = $1, updated_at = NOW() WHERE id = $2")
        .bind(actor.id)
        .bind(session_id)
        .execute(&mut *conn)
        .await?;

    sqlx::query(
        "UPDATE orders SET barista_id = $1, updated_at = NOW() WHERE id = $2 OR session_id = $3",
    )
    .bind(actor.id)
    .bind(order_id)
    .bind(session_id)
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Teks yang sudah di-trim, atau `None` jika kosong, terlalu panjang, atau memuat NUL
/// (ditolak PostgreSQL).
fn clean_text(value: &str, max_chars: usize) -> Option<&str> {
    let value = value.trim();
    let valid = !value.is_empty() && value.chars().count() <= max_chars && !value.contains('\0');
    valid.then_some(value)
}

fn validate_message(request: &CreateMessageRequest) -> Result<(&str, Vec<&str>), ApiError> {
    let body = clean_text(&request.body, MAX_BODY_CHARS)
        .ok_or(ApiError::Validation("body must be 1 to 2000 characters"))?;

    if request.options.len() > MAX_OPTIONS {
        return Err(ApiError::Validation(
            "options must contain at most 10 entries",
        ));
    }

    let mut seen = HashSet::new();
    let mut options = Vec::with_capacity(request.options.len());
    for option in &request.options {
        let option = clean_text(option, MAX_OPTION_CHARS).ok_or(ApiError::Validation(
            "each option must be 1 to 100 characters",
        ))?;
        if !seen.insert(option) {
            return Err(ApiError::Validation("options must be unique"));
        }
        options.push(option);
    }

    Ok((body, options))
}

/// Start a conversation session.
#[utoipa::path(
    post,
    path = "/api/v1/sessions",
    params(("Idempotency-Key" = String, Header, description = "Unique key per action")),
    responses(
        (status = 201, body = SessionResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 409, body = ErrorResponse)
    )
)]
pub async fn create_session(
    State(state): State<AppState>,
    actor: Actor,
    headers: HeaderMap,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if actor.role != Role::Customer {
        return Err(ApiError::Forbidden);
    }

    let key = idempotency::key_from(&headers)?;
    let claim = Claim {
        actor_id: actor.id,
        operation: "session.create",
        key: &key,
    };

    let mut tx = state.db.begin().await?;

    if let Some(previous) = claim.begin(&mut tx, &json!({})).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    let session_id = Uuid::new_v4();
    sqlx::query("INSERT INTO sessions (id, customer_id) VALUES ($1, $2)")
        .bind(session_id)
        .bind(actor.id)
        .execute(&mut *tx)
        .await?;

    let row: SessionRow = sqlx::query_as(select_session!("WHERE id = $1"))
        .bind(session_id)
        .fetch_one(&mut *tx)
        .await?;
    let response = serde_json::to_value(SessionResponse {
        data: row.into_data()?,
    })
    .map_err(ApiError::internal)?;

    claim
        .complete(&mut tx, session_id, StatusCode::CREATED, &response)
        .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(response)))
}

#[derive(Debug, Default, Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    queue: bool,
}

/// List open sessions that are unassigned or assigned to the calling cashier.
#[utoipa::path(
    get,
    path = "/api/v1/sessions",
    params(("queue" = Option<bool>, Query, description = "Newest active sessions awaiting service")),
    responses(
        (status = 200, body = SessionListResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse)
    )
)]
pub async fn list_sessions(
    State(state): State<AppState>,
    actor: Actor,
    Query(query): Query<ListQuery>,
) -> Result<Json<SessionListResponse>, ApiError> {
    if actor.role != Role::Cashier {
        return Err(ApiError::Forbidden);
    }

    // Nama tabel ditulis lengkap agar urutan memakai timestamp asli, bukan teks hasil format.
    let rows: Vec<SessionRow> = sqlx::query_as(select_session!(
        "WHERE status = 'open' AND (barista_id IS NULL OR barista_id = $1)
         AND (NOT $2 OR (
             (last_message_seq > 0 OR EXISTS (SELECT 1 FROM orders WHERE session_id = sessions.id))
             AND NOT EXISTS (SELECT 1 FROM orders WHERE session_id = sessions.id
                             AND status NOT IN ('draft', 'needs_clarification', 'pending_approval'))
         ))
         ORDER BY CASE WHEN $2 THEN sessions.created_at END DESC, sessions.created_at, id LIMIT 100"
    ))
    .bind(actor.id)
    .bind(query.queue)
    .fetch_all(&state.db)
    .await?;

    let data = rows
        .into_iter()
        .map(SessionRow::into_data)
        .collect::<Result<_, _>>()?;

    Ok(Json(SessionListResponse { data }))
}

#[derive(Debug, Deserialize)]
pub struct SessionQuery {
    #[serde(default)]
    after: i32,
}

/// Poll a session: status, order summary, and messages newer than `after`.
#[utoipa::path(
    get,
    path = "/api/v1/sessions/{session_id}",
    params(
        ("session_id" = Uuid, Path),
        ("after" = Option<i32>, Query, description = "Last message seq already received")
    ),
    responses(
        (status = 200, body = SessionDetailResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse)
    )
)]
pub async fn get_session(
    State(state): State<AppState>,
    actor: Actor,
    Path(session_id): Path<Uuid>,
    query: Result<Query<SessionQuery>, QueryRejection>,
) -> Result<Json<SessionDetailResponse>, ApiError> {
    type MessageRow = (Uuid, i32, String, String, String, Vec<String>, String);

    let Query(query) = query.map_err(|_| ApiError::BadRequest("after must be an integer"))?;

    let session: SessionRow = sqlx::query_as(select_session!("WHERE id = $1"))
        .bind(session_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(ApiError::SessionNotFound)?;

    let scope = SessionScope::from_db(Some(&session.status));
    if !actor.can_access(session.customer_id, session.barista_id, scope) {
        return Err(ApiError::SessionNotFound);
    }

    let order: Option<(Uuid, Uuid, i32, String, i64, bool, bool)> = sqlx::query_as(
        "SELECT o.id, v.id, v.version_number, o.status, v.total_amount_idr,
                EXISTS (SELECT 1 FROM order_approvals WHERE order_version_id = v.id
                        AND approver_role = 'customer' AND decision = 'approved'),
                EXISTS (SELECT 1 FROM order_approvals WHERE order_version_id = v.id
                        AND approver_role = 'barista' AND decision = 'approved')
         FROM orders o
         JOIN order_versions v ON v.id = o.current_version_id
         WHERE o.session_id = $1",
    )
    .bind(session_id)
    .fetch_optional(&state.db)
    .await?;

    let messages: Vec<MessageRow> = sqlx::query_as(
        r#"SELECT id, seq, sender_type, message_type, body, options,
                  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
           FROM session_messages
           WHERE session_id = $1 AND seq > $2
           ORDER BY seq LIMIT 100"#,
    )
    .bind(session_id)
    .bind(query.after)
    .fetch_all(&state.db)
    .await?;

    let order = order
        .map(
            |(order_id, order_version_id, version_number, status, total, customer, barista)| {
                Ok::<_, ApiError>(SessionOrderSummary {
                    order_id,
                    order_version_id,
                    version_number,
                    status: OrderStatus::from_db(&status)?,
                    total_amount_idr: total,
                    customer_approved: customer,
                    barista_approved: barista,
                })
            },
        )
        .transpose()?;

    let messages = messages
        .into_iter()
        .map(
            |(message_id, seq, sender_type, message_type, body, options, created_at)| {
                Ok(MessageData {
                    message_id,
                    seq,
                    sender_type: parse_db(sender_type)?,
                    message_type: parse_db(message_type)?,
                    body,
                    options,
                    created_at,
                })
            },
        )
        .collect::<Result<_, ApiError>>()?;

    Ok(Json(SessionDetailResponse {
        data: SessionDetailData {
            session: session.into_data()?,
            viewer_role: actor.role.as_db().to_owned(),
            order,
            messages,
        },
    }))
}

/// Send a message. Clarifications never change the order status.
#[utoipa::path(
    post,
    path = "/api/v1/sessions/{session_id}/messages",
    request_body = CreateMessageRequest,
    params(
        ("session_id" = Uuid, Path),
        ("Idempotency-Key" = String, Header, description = "Unique key per action")
    ),
    responses(
        (status = 201, body = MessageResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse),
        (status = 422, body = ErrorResponse)
    )
)]
pub async fn create_message(
    State(state): State<AppState>,
    actor: Actor,
    Path(session_id): Path<Uuid>,
    headers: HeaderMap,
    body: Result<Json<CreateMessageRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let key = idempotency::key_from(&headers)?;
    let Json(request) = body.map_err(|_| ApiError::BadRequest("Invalid JSON request body"))?;
    let (text, options) = validate_message(&request)?;
    let operation = format!("session.message:{session_id}");
    let claim = Claim {
        actor_id: actor.id,
        operation: &operation,
        key: &key,
    };

    let mut tx = state.db.begin().await?;

    let session = lock_session(&mut tx, session_id).await?;
    // Session tertutup ditolak di bawah dengan SESSION_CLOSED.
    if !actor.can_access(session.customer_id, session.cashier_id, SessionScope::Open) {
        return Err(ApiError::SessionNotFound);
    }

    if let Some(previous) = claim.begin(&mut tx, &request).await? {
        return Ok((StatusCode::CREATED, Json(previous)));
    }

    if session.closed {
        return Err(ApiError::SessionClosed);
    }

    assign_cashier(&mut tx, actor, session.cashier_id, Some(session_id), None).await?;

    // Session terkunci, jadi nomor terlihat berurutan oleh client yang polling.
    let seq: i32 = sqlx::query_scalar(
        "UPDATE sessions SET last_message_seq = last_message_seq + 1, updated_at = NOW()
         WHERE id = $1 RETURNING last_message_seq",
    )
    .bind(session_id)
    .fetch_one(&mut *tx)
    .await?;

    let (message_id, created_at): (Uuid, String) = sqlx::query_as(
        r#"INSERT INTO session_messages
               (session_id, seq, sender_user_id, sender_type, message_type, body, options)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')"#,
    )
    .bind(session_id)
    .bind(seq)
    .bind(actor.id)
    .bind(actor.role.as_db())
    .bind(request.message_type.as_db())
    .bind(text)
    .bind(&options)
    .fetch_one(&mut *tx)
    .await?;

    let response = serde_json::to_value(MessageResponse {
        data: MessageData {
            message_id,
            seq,
            sender_type: parse_db(actor.role.as_db().to_owned())?,
            message_type: request.message_type,
            body: text.to_owned(),
            options: options.into_iter().map(str::to_owned).collect(),
            created_at,
        },
    })
    .map_err(ApiError::internal)?;

    claim
        .complete(&mut tx, message_id, StatusCode::CREATED, &response)
        .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(response)))
}

/// Close a session. An order that is not confirmed yet is cancelled.
#[utoipa::path(
    post,
    path = "/api/v1/sessions/{session_id}/close",
    params(
        ("session_id" = Uuid, Path),
        ("Idempotency-Key" = String, Header, description = "Unique key per action")
    ),
    responses(
        (status = 200, body = SessionResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse)
    )
)]
pub async fn close_session(
    State(state): State<AppState>,
    actor: Actor,
    Path(session_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if actor.role == Role::Agent {
        return Err(ApiError::Forbidden);
    }

    let key = idempotency::key_from(&headers)?;
    let operation = format!("session.close:{session_id}");
    let claim = Claim {
        actor_id: actor.id,
        operation: &operation,
        key: &key,
    };

    let mut tx = state.db.begin().await?;

    let session = lock_session(&mut tx, session_id).await?;
    // Session tertutup ditolak di bawah dengan SESSION_CLOSED.
    if !actor.can_access(session.customer_id, session.cashier_id, SessionScope::Open) {
        return Err(ApiError::SessionNotFound);
    }

    if let Some(previous) = claim.begin(&mut tx, &json!({})).await? {
        return Ok((StatusCode::OK, Json(previous)));
    }

    if session.closed {
        return Err(ApiError::SessionClosed);
    }

    assign_cashier(&mut tx, actor, session.cashier_id, Some(session_id), None).await?;

    sqlx::query(
        "UPDATE sessions SET status = 'closed', closed_at = NOW(), updated_at = NOW()
         WHERE id = $1",
    )
    .bind(session_id)
    .execute(&mut *tx)
    .await?;

    let cancelled: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(
        "UPDATE orders SET status = 'cancelled', updated_at = NOW()
         WHERE session_id = $1
           AND status IN ('draft', 'needs_clarification', 'pending_approval')
         RETURNING id, current_version_id",
    )
    .bind(session_id)
    .fetch_optional(&mut *tx)
    .await?;

    if let Some((order_id, version_id)) = cancelled {
        sqlx::query(
            "INSERT INTO order_events
                 (order_id, order_version_id, actor_user_id, actor_type, event_type, payload)
             VALUES ($1, $2, $3, $4, 'order.cancelled', $5)",
        )
        .bind(order_id)
        .bind(version_id)
        .bind(actor.id)
        .bind(actor.role.as_db())
        .bind(json!({ "reason": "session_closed" }))
        .execute(&mut *tx)
        .await?;
    }

    let row: SessionRow = sqlx::query_as(select_session!("WHERE id = $1"))
        .bind(session_id)
        .fetch_one(&mut *tx)
        .await?;
    let response = serde_json::to_value(SessionResponse {
        data: row.into_data()?,
    })
    .map_err(ApiError::internal)?;

    claim
        .complete(&mut tx, session_id, StatusCode::OK, &response)
        .await?;
    tx.commit().await?;

    Ok((StatusCode::OK, Json(response)))
}
