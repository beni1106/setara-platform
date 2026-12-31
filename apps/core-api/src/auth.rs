//! Identitas sementara untuk development: `Authorization: Bearer dev:customer`.
//! Token dicocokkan dengan `users.auth_subject`. Hanya aktif jika `APP_ENV=development`.
//! Ganti isi extractor ini saat auth sungguhan sudah diputuskan.

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts},
};
use uuid::Uuid;

use crate::{errors::ApiError, state::AppState};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Customer,
    /// Kasir. Di database masih bernama `barista`.
    Cashier,
}

impl Role {
    pub fn as_db(self) -> &'static str {
        match self {
            Self::Customer => "customer",
            Self::Cashier => "barista",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Actor {
    pub id: Uuid,
    pub role: Role,
}

impl FromRequestParts<AppState> for Actor {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if !state.dev_auth_enabled {
            return Err(ApiError::Unauthorized);
        }

        let subject = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .filter(|subject| subject.starts_with("dev:"))
            .ok_or(ApiError::Unauthorized)?;

        let (id, role): (Uuid, String) =
            sqlx::query_as("SELECT id, role FROM users WHERE auth_subject = $1 AND is_active")
                .bind(subject)
                .fetch_optional(&state.db)
                .await?
                .ok_or(ApiError::Unauthorized)?;

        let role = match role.as_str() {
            "customer" => Role::Customer,
            "barista" => Role::Cashier,
            _ => return Err(ApiError::Forbidden),
        };

        Ok(Self { id, role })
    }
}
