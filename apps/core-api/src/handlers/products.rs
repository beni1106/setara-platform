use axum::{
    Json,
    extract::{Path, State},
};

use uuid::Uuid;

use crate::{
    dto::product::{ProductDetailResponse, ProductListResponse, ProductResponse},
    errors::ApiError,
    state::AppState,
};

/// Get all products.
#[utoipa::path(
    get,
    path = "/api/v1/products",
    responses(
        (
            status = 200,
            description = "Product catalog",
            body = ProductListResponse
        ),
        (
            status = 500,
            description = "Internal server error",
            body = crate::errors::ErrorResponse
        )
    )
)]
pub async fn list_products(
    State(state): State<AppState>,
) -> Result<Json<ProductListResponse>, ApiError> {
    let products = sqlx::query_as::<_, ProductResponse>(
        r#"
        SELECT
            id,
            sku,
            name,
            description,
            price_idr,
            is_available
        FROM products
        ORDER BY name ASC
        "#,
    )
    .fetch_all(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(
            error = %error,
            "Failed to retrieve products"
        );

        ApiError::InternalServerError
    })?;

    Ok(Json(ProductListResponse { data: products }))
}

/// Get product by ID.
#[utoipa::path(
    get,
    path = "/api/v1/products/{product_id}",
    params(
        ("product_id" = Uuid, Path, description = "Product UUID")
    ),
    responses(
        (
            status = 200,
            description = "Product details",
            body = ProductDetailResponse
        ),
        (
            status = 404,
            description = "Product not found",
            body = crate::errors::ErrorResponse
        ),
        (
            status = 500,
            description = "Internal server error",
            body = crate::errors::ErrorResponse
        )
    )
)]
pub async fn get_product(
    Path(product_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<ProductDetailResponse>, ApiError> {
    let product = sqlx::query_as::<_, ProductResponse>(
        r#"
        SELECT
            id,
            sku,
            name,
            description,
            price_idr,
            is_available
        FROM products
        WHERE id = $1
        "#,
    )
    .bind(product_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(
            error = %error,
            product_id = %product_id,
            "Failed to retrieve product"
        );

        ApiError::InternalServerError
    })?;

    let product = product.ok_or(ApiError::ProductNotFound)?;

    Ok(Json(ProductDetailResponse { data: product }))
}
