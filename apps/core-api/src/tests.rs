//! Integration test terhadap PostgreSQL sungguhan. Butuh `DATABASE_URL`.
//! `sqlx::test` membuat database terpisah untuk tiap test dan menjalankan migration.

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

use crate::{routes::create_router, state::AppState};

const LATTE: &str = "10000000-0000-4000-8000-000000000002";

async fn app(pool: &PgPool) -> Router {
    for seed in [
        include_str!("../../../infrastructure/docker/seeds/dev_products.sql"),
        include_str!("../../../infrastructure/docker/seeds/dev_users.sql"),
    ] {
        sqlx::raw_sql(seed).execute(pool).await.unwrap();
    }

    let state = AppState {
        db: pool.clone(),
        dev_auth_enabled: true,
    };
    create_router(state, "http://localhost:3000").unwrap()
}

async fn send(
    app: &Router,
    method: &str,
    uri: &str,
    user: &str,
    key: &str,
    body: Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("authorization", format!("Bearer dev:{user}"))
        .header("idempotency-key", key)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn items(quantity: i32) -> Value {
    json!({ "items": [{ "product_id": LATTE, "quantity": quantity }] })
}

async fn count(pool: &PgPool, table: &'static str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn create_uses_database_price(pool: PgPool) {
    let app = app(&pool).await;
    let (status, body) = send(&app, "POST", "/api/v1/orders", "customer", "a", items(2)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["total_amount_idr"], 50000);
    assert_eq!(body["data"]["version_number"], 1);

    let uri = format!(
        "/api/v1/orders/{}",
        body["data"]["order_id"].as_str().unwrap()
    );
    let (status, order) = send(&app, "GET", &uri, "customer", "", Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{order}");
    assert_eq!(order["data"]["items"][0]["unit_price_idr"], 25000);
}

#[sqlx::test]
async fn rejects_bad_requests(pool: PgPool) {
    let app = app(&pool).await;
    let url = "/api/v1/orders";

    let (status, _) = send(&app, "POST", url, "nobody", "a", items(1)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = send(&app, "POST", url, "customer", "", items(1)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = send(&app, "POST", url, "customer", "b", items(0)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let injected = json!({ "items": [{ "product_id": LATTE, "quantity": 1, "price_idr": 1 }] });
    let (status, _) = send(&app, "POST", url, "customer", "c", injected).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    sqlx::query("UPDATE products SET is_available = FALSE")
        .execute(&pool)
        .await
        .unwrap();
    let (status, body) = send(&app, "POST", url, "customer", "d", items(1)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "PRODUCT_UNAVAILABLE");

    assert_eq!(count(&pool, "orders").await, 0);
    assert_eq!(count(&pool, "idempotency_keys").await, 0);
}

#[sqlx::test]
async fn duplicate_requests_create_one_order(pool: PgPool) {
    let app = app(&pool).await;
    let url = "/api/v1/orders";
    let (first, second) = tokio::join!(
        send(&app, "POST", url, "customer", "same", items(1)),
        send(&app, "POST", url, "customer", "same", items(1)),
    );
    assert_eq!(first.0, StatusCode::CREATED, "{}", first.1);
    assert_eq!(first, second);
    assert_eq!(count(&pool, "orders").await, 1);

    let (status, body) = send(&app, "POST", url, "customer", "same", items(3)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "IDEMPOTENCY_KEY_REUSED");
}

#[sqlx::test]
async fn revision_creates_new_version_and_rejects_stale(pool: PgPool) {
    let app = app(&pool).await;
    let (_, created) = send(&app, "POST", "/api/v1/orders", "customer", "a", items(1)).await;
    let order = format!(
        "/api/v1/orders/{}",
        created["data"]["order_id"].as_str().unwrap()
    );
    let versions = format!("{order}/versions");

    let (_, detail) = send(&app, "GET", &order, "barista", "", Value::Null).await;
    let item_id = detail["data"]["items"][0]["order_item_id"].clone();
    let change = json!({
        "expected_version": 1,
        "items": [{ "order_item_id": item_id, "product_id": LATTE, "quantity": 3 }]
    });

    let (status, body) = send(&app, "POST", &versions, "barista", "r1", change.clone()).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["version_number"], 2);
    assert_eq!(body["data"]["total_amount_idr"], 75000);

    // Retry mengembalikan respons yang sama, bukan konflik.
    let (status, retry) = send(&app, "POST", &versions, "barista", "r1", change.clone()).await;
    assert_eq!((status, retry), (StatusCode::CREATED, body));

    let (status, stale) = send(&app, "POST", &versions, "barista", "r2", change).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(stale["code"], "VERSION_CONFLICT");
    assert_eq!(count(&pool, "order_versions").await, 2);
    assert_eq!(count(&pool, "order_items").await, 1);
}

#[sqlx::test]
async fn concurrent_revisions_only_one_wins(pool: PgPool) {
    let app = app(&pool).await;
    let (_, created) = send(&app, "POST", "/api/v1/orders", "customer", "a", items(1)).await;
    let uri = format!(
        "/api/v1/orders/{}/versions",
        created["data"]["order_id"].as_str().unwrap()
    );
    let change = |q| json!({ "expected_version": 1, "items": items(q)["items"] });

    let (a, b) = tokio::join!(
        send(&app, "POST", &uri, "customer", "x", change(2)),
        send(&app, "POST", &uri, "barista", "y", change(3)),
    );
    let mut statuses = [a.0.as_u16(), b.0.as_u16()];
    statuses.sort();
    assert_eq!(statuses, [201, 409]);
}
