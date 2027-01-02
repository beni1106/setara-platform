//! Tipe yang memuat kode atau token sengaja tidak punya `Debug`.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CashierLoginRequest {
    #[schema(min_length = 1, max_length = 200)]
    pub access_code: String,
}

#[derive(Serialize, ToSchema)]
pub struct AuthTokenData {
    /// Dikirim sebagai `Authorization: Bearer <token>`. Hanya ditampilkan sekali.
    pub token: String,
    #[schema(example = "Bearer")]
    pub token_type: &'static str,
    /// `customer` atau `barista` (kasir).
    #[schema(example = "customer")]
    pub role: &'static str,
    pub expires_at: String,
}

#[derive(Serialize, ToSchema)]
pub struct AuthTokenResponse {
    pub data: AuthTokenData,
}
