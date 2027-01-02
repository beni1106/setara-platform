//! Endpoint ini tidak memakai Idempotency-Key, karena tabel idempotency menyimpan isi
//! respons dan token asli akan ikut tersimpan.

use std::time::Instant;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderName, StatusCode, header},
};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{
    auth::{CASHIER_SUBJECT, Role},
    credentials::{MAX_ACCESS_CODE_CHARS, SecretHash},
    dto::auth::{AuthTokenData, AuthTokenResponse, CashierLoginRequest},
    errors::{ApiError, ErrorResponse},
    state::AppState,
};

const GUEST_TOKEN_HOURS: i32 = 24;
const CASHIER_TOKEN_HOURS: i32 = 12;

type TokenResponse = (
    StatusCode,
    [(HeaderName, &'static str); 1],
    Json<AuthTokenResponse>,
);

async fn issue_token(
    conn: &mut PgConnection,
    user_id: Uuid,
    role: Role,
    hours: i32,
) -> Result<AuthTokenData, ApiError> {
    // SKIP LOCKED: dua login bersamaan tidak saling menunggu saat membersihkan token.
    sqlx::query(
        "DELETE FROM auth_tokens WHERE token_hash IN (
             SELECT token_hash FROM auth_tokens WHERE expires_at <= NOW()
             FOR UPDATE SKIP LOCKED
         )",
    )
    .execute(&mut *conn)
    .await?;

    // Dua UUID v4 berisi 244 bit acak dari sistem operasi.
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());

    let expires_at: String = sqlx::query_scalar(
        r#"INSERT INTO auth_tokens (token_hash, user_id, expires_at)
           VALUES ($1, $2, NOW() + make_interval(hours => $3))
           RETURNING to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')"#,
    )
    .bind(SecretHash::of(&token).as_bytes())
    .bind(user_id)
    .bind(hours)
    .fetch_one(conn)
    .await?;

    Ok(AuthTokenData {
        token,
        token_type: "Bearer",
        role: role.as_db(),
        expires_at,
    })
}

fn token_response(status: StatusCode, data: AuthTokenData) -> TokenResponse {
    (
        status,
        [(header::CACHE_CONTROL, "no-store")],
        Json(AuthTokenResponse { data }),
    )
}

/// Create a guest customer and return its token.
#[utoipa::path(
    post,
    path = "/api/v1/auth/guest",
    responses(
        (status = 201, body = AuthTokenResponse),
        (status = 429, body = ErrorResponse)
    )
)]
pub async fn create_guest(State(state): State<AppState>) -> Result<TokenResponse, ApiError> {
    // `false`: setiap pembuatan tamu dihitung.
    state
        .auth
        .guest_limiter
        .attempt(Instant::now(), || false)
        .map_err(ApiError::TooManyAttempts)?;

    let mut tx = state.db.begin().await?;

    let user_id = Uuid::new_v4();
    sqlx::query("INSERT INTO users (id, display_name, role) VALUES ($1, 'Tamu', $2)")
        .bind(user_id)
        .bind(Role::Customer.as_db())
        .execute(&mut *tx)
        .await?;

    let data = issue_token(&mut tx, user_id, Role::Customer, GUEST_TOKEN_HOURS).await?;
    tx.commit().await?;

    Ok(token_response(StatusCode::CREATED, data))
}

/// Exchange the cashier access code for a token.
#[utoipa::path(
    post,
    path = "/api/v1/auth/cashier",
    request_body = CashierLoginRequest,
    responses(
        (status = 200, body = AuthTokenResponse),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 422, body = ErrorResponse),
        (status = 429, body = ErrorResponse)
    )
)]
pub async fn login_cashier(
    State(state): State<AppState>,
    body: Result<Json<CashierLoginRequest>, JsonRejection>,
) -> Result<TokenResponse, ApiError> {
    // Pesan asli dari JsonRejection tidak diteruskan, karena bisa memuat isi body.
    let Json(request) = body.map_err(|_| ApiError::BadRequest("Invalid JSON request body"))?;

    let code = request.access_code.trim();
    if code.is_empty() || request.access_code.chars().count() > MAX_ACCESS_CODE_CHARS {
        return Err(ApiError::Validation(
            "access_code must be 1 to 200 characters",
        ));
    }

    let code = SecretHash::of(code);
    let matches = state
        .auth
        .cashier_limiter
        .attempt(Instant::now(), || state.auth.cashier_code == Some(code))
        .map_err(ApiError::TooManyAttempts)?;
    if !matches {
        return Err(ApiError::InvalidAccessCode);
    }

    let mut tx = state.db.begin().await?;

    let user_id: Uuid =
        sqlx::query_scalar("SELECT id FROM users WHERE auth_subject = $1 AND is_active")
            .bind(CASHIER_SUBJECT)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(ApiError::Unauthorized)?;

    let data = issue_token(&mut tx, user_id, Role::Cashier, CASHIER_TOKEN_HOURS).await?;
    tx.commit().await?;

    Ok(token_response(StatusCode::OK, data))
}
