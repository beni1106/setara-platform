use axum::{
    Json,
    http::{HeaderValue, StatusCode, header},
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
    BadRequest(&'static str),
    Unauthorized,
    Forbidden,
    OrderNotFound,
    Validation(&'static str),
    UnknownProduct,
    ProductUnavailable,
    VersionConflict,
    OrderNotEditable,
    IdempotencyKeyReused,
    ApprovalAlreadyRecorded,
    OrderNotApprovable,
    TicketNotFound,
    SessionNotFound,
    SessionClosed,
    SessionHasOrder,
    InvalidAccessCode,
    /// Jumlah detik sampai boleh mencoba lagi.
    TooManyAttempts(u64),
}

impl ApiError {
    pub fn internal(error: impl std::fmt::Display) -> Self {
        tracing::error!(error = %error, "Internal server error");
        Self::InternalServerError
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        Self::internal(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let retry_after = match self {
            Self::TooManyAttempts(seconds) => Some(seconds),
            _ => None,
        };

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

            Self::BadRequest(message) => (StatusCode::BAD_REQUEST, "BAD_REQUEST", message),

            Self::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Authentication is required",
            ),

            Self::Forbidden => (
                StatusCode::FORBIDDEN,
                "FORBIDDEN",
                "You are not allowed to do this",
            ),

            Self::OrderNotFound => (
                StatusCode::NOT_FOUND,
                "ORDER_NOT_FOUND",
                "Order was not found",
            ),

            Self::Validation(message) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_ERROR",
                message,
            ),

            Self::UnknownProduct => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "UNKNOWN_PRODUCT",
                "One or more products do not exist",
            ),

            Self::ProductUnavailable => (
                StatusCode::CONFLICT,
                "PRODUCT_UNAVAILABLE",
                "One or more products are unavailable",
            ),

            Self::VersionConflict => (
                StatusCode::CONFLICT,
                "VERSION_CONFLICT",
                "Order has changed, reload and try again",
            ),

            Self::OrderNotEditable => (
                StatusCode::CONFLICT,
                "ORDER_NOT_EDITABLE",
                "Order can no longer be changed",
            ),

            Self::IdempotencyKeyReused => (
                StatusCode::CONFLICT,
                "IDEMPOTENCY_KEY_REUSED",
                "Idempotency-Key was used for a different request",
            ),

            Self::ApprovalAlreadyRecorded => (
                StatusCode::CONFLICT,
                "APPROVAL_ALREADY_RECORDED",
                "A different decision was already recorded for this version",
            ),

            Self::OrderNotApprovable => (
                StatusCode::CONFLICT,
                "ORDER_NOT_APPROVABLE",
                "Order is not waiting for approval",
            ),

            Self::TicketNotFound => (
                StatusCode::NOT_FOUND,
                "TICKET_NOT_FOUND",
                "Ticket has not been issued",
            ),

            Self::SessionNotFound => (
                StatusCode::NOT_FOUND,
                "SESSION_NOT_FOUND",
                "Session was not found",
            ),

            Self::SessionClosed => (
                StatusCode::CONFLICT,
                "SESSION_CLOSED",
                "Session is already closed",
            ),

            Self::SessionHasOrder => (
                StatusCode::CONFLICT,
                "SESSION_HAS_ORDER",
                "Session already has an order",
            ),

            Self::InvalidAccessCode => (
                StatusCode::UNAUTHORIZED,
                "INVALID_ACCESS_CODE",
                "Access code is incorrect",
            ),

            Self::TooManyAttempts(_) => (
                StatusCode::TOO_MANY_REQUESTS,
                "TOO_MANY_ATTEMPTS",
                "Too many attempts, try again later",
            ),
        };

        let body = ErrorResponse {
            code: code.into(),
            message: message.into(),
        };

        let mut response = (status, Json(body)).into_response();
        if let Some(seconds) = retry_after {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from(seconds));
        }
        response
    }
}
