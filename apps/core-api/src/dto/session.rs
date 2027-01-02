use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use super::order::OrderStatus;
use crate::errors::ApiError;

/// Mengubah teks dari kolom ber-CHECK menjadi enum.
pub fn parse_db<T: DeserializeOwned>(value: String) -> Result<T, ApiError> {
    serde_json::from_value(Value::String(value)).map_err(ApiError::internal)
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    Open,
    Closed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum MessageType {
    Text,
    Clarification,
}

impl MessageType {
    pub fn as_db(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Clarification => "clarification",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SenderType {
    Customer,
    /// Kasir.
    Barista,
    AiAgent,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateMessageRequest {
    #[serde(rename = "type")]
    pub message_type: MessageType,
    #[schema(min_length = 1, max_length = 2000)]
    pub body: String,
    /// Teks tombol jawaban cepat: maksimal 10, masing-masing 1-100 karakter, tidak boleh sama.
    #[serde(default)]
    #[schema(max_items = 10)]
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SessionData {
    pub session_id: Uuid,
    pub status: SessionStatus,
    pub cashier_assigned: bool,
    pub last_message_seq: i32,
    /// UTC, format RFC 3339.
    #[schema(format = DateTime)]
    pub created_at: String,
    #[schema(format = DateTime)]
    pub closed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SessionResponse {
    pub data: SessionData,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SessionListResponse {
    pub data: Vec<SessionData>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct MessageData {
    pub message_id: Uuid,
    pub seq: i32,
    pub sender_type: SenderType,
    #[serde(rename = "type")]
    pub message_type: MessageType,
    pub body: String,
    pub options: Vec<String>,
    #[schema(format = DateTime)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct MessageResponse {
    pub data: MessageData,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SessionOrderSummary {
    pub order_id: Uuid,
    pub order_version_id: Uuid,
    pub version_number: i32,
    pub status: OrderStatus,
    pub total_amount_idr: i64,
    pub customer_approved: bool,
    pub barista_approved: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SessionDetailData {
    pub session: SessionData,
    /// Peran token yang membaca sesi ini.
    pub viewer_role: String,
    pub order: Option<SessionOrderSummary>,
    /// Paling banyak 100 pesan setelah `after`, urut dari yang terlama.
    pub messages: Vec<MessageData>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SessionDetailResponse {
    pub data: SessionDetailData,
}
