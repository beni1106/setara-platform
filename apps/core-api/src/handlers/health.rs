use axum::{Json, extract::State};

use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    errors::{ApiError, ErrorResponse},
    state::AppState,
};

#[derive(Serialize, ToSchema)]
pub struct HealthResponse {
    pub status: String,
    pub service: String,
}

#[derive(Serialize, ToSchema)]
pub struct ReadinessResponse {
    pub status: String,
    pub service: String,
    pub database: String,
}

/// Liveness check.
#[utoipa::path(
    get,
    path = "/health",
    responses(
        (status = 200, description = "Service is alive", body = HealthResponse)
    )
)]
pub async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok".into(),
        service: "setara-core-api".into(),
    })
}

/// Database readiness check.
#[utoipa::path(
    get,
    path = "/ready",
    responses(
        (status = 200, description = "Database is ready", body = ReadinessResponse),
        (status = 503, description = "Database is unavailable", body = ErrorResponse)
    )
)]
pub async fn ready(State(state): State<AppState>) -> Result<Json<ReadinessResponse>, ApiError> {
    if let Err(error) = sqlx::query("SELECT 1").execute(&state.db).await {
        tracing::error!(
            error = %error,
            "Database readiness check failed"
        );

        return Err(ApiError::DatabaseUnavailable);
    }

    Ok(Json(ReadinessResponse {
        status: "ready".into(),
        service: "setara-core-api".into(),
        database: "connected".into(),
    }))
}
