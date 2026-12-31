use utoipa::OpenApi;

use crate::{
    dto::{
        order::{
            ApprovalDecision, CreateApprovalData, CreateApprovalRequest, CreateApprovalResponse,
            CreateOrderData, CreateOrderItemRequest, CreateOrderRequest, CreateOrderResponse,
            OrderData, OrderItemData, OrderResponse, OrderStatus, ReviseOrderItemRequest,
            ReviseOrderRequest, TicketData, TicketResponse, TicketStatus,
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
        products::get_product,
        crate::handlers::orders::create_order,
        crate::handlers::orders::get_order,
        crate::handlers::orders::revise_order,
        crate::handlers::approvals::create_approval,
        crate::handlers::approvals::get_ticket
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
        ReviseOrderItemRequest,
        ReviseOrderRequest,
        OrderItemData,
        OrderData,
        OrderResponse,
        ApprovalDecision,
        CreateApprovalRequest,
        CreateApprovalData,
        CreateApprovalResponse,
        TicketStatus,
        TicketData,
        TicketResponse
    )),
    info(
        title = "SETARA Core API",
        version = "0.1.0",
        description = "Core business API for SETARA platform"
    )
)]
pub struct ApiDoc;
