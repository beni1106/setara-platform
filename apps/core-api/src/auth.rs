//! Identitas dari `Authorization: Bearer <token>`:
//! - token AI Agent dari environment, dicocokkan lewat hash;
//! - token tamu dan kasir dari tabel `auth_tokens`;
//! - `dev:customer`, `dev:barista`, `dev:agent`, hanya jika `APP_ENV=development`.

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts},
};
use uuid::Uuid;

use crate::{credentials::SecretHash, errors::ApiError, state::AppState};

/// Akun layanan yang dibuat oleh migration 0003.
pub const CASHIER_SUBJECT: &str = "system:cashier";
const AGENT_SUBJECT: &str = "system:agent";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Customer,
    /// Kasir. Di database masih bernama `barista`.
    Cashier,
    /// AI Agent. Bertindak atas nama customer di session, tanpa hak approval.
    Agent,
}

impl Role {
    pub fn as_db(self) -> &'static str {
        match self {
            Self::Customer => "customer",
            Self::Cashier => "barista",
            Self::Agent => "ai_agent",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Actor {
    pub id: Uuid,
    pub role: Role,
}

/// Kondisi session dari data yang diakses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionScope {
    /// Order tanpa session.
    None,
    Open,
    Closed,
}

impl SessionScope {
    pub fn from_db(status: Option<&str>) -> Self {
        match status {
            None => Self::None,
            Some("open") => Self::Open,
            Some(_) => Self::Closed,
        }
    }
}

impl Actor {
    /// Customer: miliknya sendiri. Kasir: yang ditugaskan kepadanya, atau yang belum punya
    /// kasir selama session-nya tidak tertutup. Agent: hanya di session terbuka.
    pub fn can_access(
        self,
        customer_id: Uuid,
        cashier_id: Option<Uuid>,
        session: SessionScope,
    ) -> bool {
        match self.role {
            Role::Customer => self.id == customer_id,
            Role::Cashier => match cashier_id {
                Some(id) => id == self.id,
                None => session != SessionScope::Closed,
            },
            Role::Agent => session == SessionScope::Open,
        }
    }
}

impl FromRequestParts<AppState> for Actor {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .ok_or(ApiError::Unauthorized)?;
        let hash = SecretHash::of(token);

        let subject = if state.auth.agent_token == Some(hash) {
            Some(AGENT_SUBJECT)
        } else if token.starts_with("dev:") {
            if !state.auth.dev_enabled {
                return Err(ApiError::Unauthorized);
            }
            Some(token)
        } else {
            None
        };

        let query = match subject {
            Some(subject) => {
                sqlx::query_as("SELECT id, role FROM users WHERE auth_subject = $1 AND is_active")
                    .bind(subject)
            }
            None => sqlx::query_as(
                "SELECT u.id, u.role
                 FROM auth_tokens t JOIN users u ON u.id = t.user_id
                 WHERE t.token_hash = $1 AND t.expires_at > NOW() AND u.is_active",
            )
            .bind(hash.as_bytes()),
        };

        let (id, role): (Uuid, String) = query
            .fetch_optional(&state.db)
            .await?
            .ok_or(ApiError::Unauthorized)?;

        let role = match role.as_str() {
            "customer" => Role::Customer,
            "barista" => Role::Cashier,
            "ai_agent" => Role::Agent,
            _ => return Err(ApiError::Forbidden),
        };

        Ok(Self { id, role })
    }
}
