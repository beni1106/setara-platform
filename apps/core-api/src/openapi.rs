use utoipa::OpenApi;

use crate::{
    dto::{
        auth::{AuthTokenData, AuthTokenResponse, CashierLoginRequest},
        order::{
            ApprovalDecision, CreateApprovalData, CreateApprovalRequest, CreateApprovalResponse,
            CreateOrderData, CreateOrderItemRequest, CreateOrderRequest, CreateOrderResponse,
            OrderData, OrderItemData, OrderResponse, OrderStatus, ReviseOrderItemRequest,
            ReviseOrderRequest, TicketData, TicketResponse, TicketStatus,
        },
        product::{ProductDetailResponse, ProductListResponse, ProductResponse},
        session::{
            CreateMessageRequest, MessageData, MessageResponse, MessageType, SenderType,
            SessionData, SessionDetailData, SessionDetailResponse, SessionListResponse,
            SessionOrderSummary, SessionResponse, SessionStatus,
        },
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
        crate::handlers::auth::create_guest,
        crate::handlers::auth::login_cashier,
        products::list_products,
        products::get_product,
        crate::handlers::orders::create_order,
        crate::handlers::orders::get_order,
        crate::handlers::orders::revise_order,
        crate::handlers::approvals::create_approval,
        crate::handlers::approvals::get_ticket,
        crate::handlers::sessions::create_session,
        crate::handlers::sessions::list_sessions,
        crate::handlers::sessions::get_session,
        crate::handlers::sessions::create_message,
        crate::handlers::sessions::close_session
    ),
    components(schemas(
        ErrorResponse,
        HealthResponse,
        ReadinessResponse,
        CashierLoginRequest,
        AuthTokenData,
        AuthTokenResponse,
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
        TicketResponse,
        SessionStatus,
        MessageType,
        SenderType,
        CreateMessageRequest,
        SessionData,
        SessionResponse,
        SessionListResponse,
        MessageData,
        MessageResponse,
        SessionOrderSummary,
        SessionDetailData,
        SessionDetailResponse
    )),
    info(
        title = "SETARA Core API",
        version = "0.1.0",
        description = "Core business API for SETARA platform"
    )
)]
pub struct ApiDoc;
