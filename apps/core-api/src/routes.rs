use axum::{
    Json, Router,
    http::{HeaderValue, Method, header},
    routing::{get, post},
};

use tower_http::{cors::CorsLayer, trace::TraceLayer};

use utoipa::OpenApi;

use crate::{
    handlers::{approvals, auth, health, orders, products, sessions},
    openapi::ApiDoc,
    state::AppState,
};

async fn openapi_json() -> Json<utoipa::openapi::OpenApi> {
    Json(ApiDoc::openapi())
}

pub fn create_router(
    state: AppState,
    allowed_origin: &str,
) -> Result<Router, Box<dyn std::error::Error + Send + Sync>> {
    let origin: HeaderValue = allowed_origin.parse()?;

    let cors = CorsLayer::new()
        .allow_origin(origin)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::HeaderName::from_static("idempotency-key"),
        ])
        // Supaya frontend bisa membaca waktu tunggu dari respons 429.
        .expose_headers([header::RETRY_AFTER]);

    let app = Router::new()
        .route("/health", get(health::health))
        .route("/ready", get(health::ready))
        .route("/api/v1/auth/guest", post(auth::create_guest))
        .route("/api/v1/auth/cashier", post(auth::login_cashier))
        .route("/api/v1/products", get(products::list_products))
        .route("/api/v1/products/{product_id}", get(products::get_product))
        .route("/api/v1/orders", post(orders::create_order))
        .route("/api/v1/orders/{order_id}", get(orders::get_order))
        .route(
            "/api/v1/orders/{order_id}/versions",
            post(orders::revise_order),
        )
        .route(
            "/api/v1/orders/{order_id}/approvals",
            post(approvals::create_approval),
        )
        .route(
            "/api/v1/orders/{order_id}/ticket",
            get(approvals::get_ticket),
        )
        .route(
            "/api/v1/sessions",
            get(sessions::list_sessions).post(sessions::create_session),
        )
        .route("/api/v1/sessions/{session_id}", get(sessions::get_session))
        .route(
            "/api/v1/sessions/{session_id}/messages",
            post(sessions::create_message),
        )
        .route(
            "/api/v1/sessions/{session_id}/close",
            post(sessions::close_session),
        )
        .route("/api-docs/openapi.json", get(openapi_json))
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    Ok(app)
}
