use utoipa::OpenApi;

use crate::{
    dto::{
        order::{
            ApprovalDecision, CreateApprovalData, CreateApprovalRequest, CreateApprovalResponse,
            CreateOrderData, CreateOrderItemRequest, CreateOrderRequest, CreateOrderResponse,
            OrderStatus,
        },
        product::{ProductDetailResponse, ProductListResponse, ProductResponse},
    },
    errors::ErrorResponse,
    handlers::{
        health::{HealthResponse, ReadinessResponse},
        products,
    },
};

#[derive(OpenApi)]
#[openapi(
    paths(
        crate::handlers::health::health,
        crate::handlers::health::ready,
        products::list_products,
        products::get_product
    ),
    components(schemas(
        ErrorResponse,
        HealthResponse,
        ReadinessResponse,
        ProductResponse,
        ProductListResponse,
        ProductDetailResponse,
        OrderStatus,
        CreateOrderItemRequest,
        CreateOrderRequest,
        CreateOrderData,
        CreateOrderResponse,
        ApprovalDecision,
        CreateApprovalRequest,
        CreateApprovalData,
        CreateApprovalResponse
    )),
    info(
        title = "SETARA Core API",
        version = "0.1.0",
        description = "Core business API for SETARA platform"
    )
)]
pub struct ApiDoc;
