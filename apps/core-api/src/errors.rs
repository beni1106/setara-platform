use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};

use serde::Serialize;
use utoipa::ToSchema;

#[derive(Debug, Serialize, ToSchema)]
pub struct ErrorResponse {
    pub code: String,
    pub message: String,
}

#[derive(Debug)]
pub enum ApiError {
    DatabaseUnavailable,
    ProductNotFound,
    InternalServerError,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            Self::DatabaseUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "DATABASE_UNAVAILABLE",
                "Database service is currently unavailable",
            ),

            Self::ProductNotFound => (
                StatusCode::NOT_FOUND,
                "PRODUCT_NOT_FOUND",
                "Product was not found",
            ),

            Self::InternalServerError => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_SERVER_ERROR",
                "An unexpected server error occurred",
            ),
        };

        let body = ErrorResponse {
            code: code.into(),
            message: message.into(),
        };

        (status, Json(body)).into_response()
    }
}
