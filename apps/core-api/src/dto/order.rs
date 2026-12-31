use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::errors::ApiError;

// ==========================================
// ORDER STATUS
// ==========================================

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OrderStatus {
    Draft,
    NeedsClarification,
    PendingApproval,
    Confirmed,
    InPreparation,
    Ready,
    Completed,
    Cancelled,
}

impl OrderStatus {
    pub fn from_db(value: &str) -> Result<Self, ApiError> {
        serde_json::from_value(Value::String(value.to_owned())).map_err(ApiError::internal)
    }
}

// ==========================================
// CREATE ORDER REQUEST
// ==========================================

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateOrderItemRequest {
    pub product_id: Uuid,

    #[schema(minimum = 1)]
    pub quantity: i32,

    #[serde(default)]
    pub customization: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateOrderRequest {
    pub items: Vec<CreateOrderItemRequest>,
}

// ==========================================
// CREATE ORDER RESPONSE
// ==========================================

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CreateOrderData {
    pub order_id: Uuid,
    pub order_version_id: Uuid,
    pub version_number: i32,
    pub status: OrderStatus,
    pub total_amount_idr: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CreateOrderResponse {
    pub data: CreateOrderData,
}

// ==========================================
// REVISE ORDER
// ==========================================

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ReviseOrderItemRequest {
    /// Isi untuk item lama, kosongkan untuk item baru.
    pub order_item_id: Option<Uuid>,
    pub product_id: Uuid,
    #[schema(minimum = 1, maximum = 99)]
    pub quantity: i32,
    pub customization: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ReviseOrderRequest {
    pub expected_version: i32,
    /// Daftar lengkap item versi baru. Item yang tidak disertakan dianggap dihapus.
    pub items: Vec<ReviseOrderItemRequest>,
    pub change_summary: Option<String>,
}

// ==========================================
// ORDER DETAIL
// ==========================================

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
pub struct OrderItemData {
    pub order_item_id: Uuid,
    pub product_id: Uuid,
    pub product_name: String,
    pub quantity: i32,
    pub unit_price_idr: i64,
    pub line_total_idr: i64,
    pub customization: Value,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OrderData {
    pub order_id: Uuid,
    pub order_number: String,
    pub status: OrderStatus,
    pub order_version_id: Uuid,
    pub version_number: i32,
    pub total_amount_idr: i64,
    pub items: Vec<OrderItemData>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OrderResponse {
    pub data: OrderData,
}

// ==========================================
// APPROVAL
// ==========================================

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecision {
    Approved,
    Rejected,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateApprovalRequest {
    #[allow(dead_code)] // Dipakai di tahap approval.
    pub order_version_id: Uuid,
    #[allow(dead_code)] // Dipakai di tahap approval.
    pub decision: ApprovalDecision,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CreateApprovalData {
    pub order_id: Uuid,
    pub order_version_id: Uuid,
    pub decision: ApprovalDecision,
    pub order_status: OrderStatus,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CreateApprovalResponse {
    pub data: CreateApprovalData,
}
