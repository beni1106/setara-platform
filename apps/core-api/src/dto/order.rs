use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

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

// ==========================================
// CREATE ORDER REQUEST
// ==========================================

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateOrderItemRequest {
    #[allow(dead_code)] // Used by upcoming order endpoint.
    pub product_id: Uuid,

    #[schema(minimum = 1)]
    pub quantity: i32,

    #[serde(default)]
    pub customization: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateOrderRequest {
    #[allow(dead_code)] // Used by upcoming order endpoint.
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
    #[allow(dead_code)] // Used by upcoming order endpoint.
    pub order_version_id: Uuid,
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
