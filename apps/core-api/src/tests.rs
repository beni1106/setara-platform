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

/// Membuat order sebagai customer. Mengembalikan URL order dan id versi 1.
async fn new_order(app: &Router) -> (String, Value) {
    let (status, body) = send(app, "POST", "/api/v1/orders", "customer", "new", items(1)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["data"]["order_id"].as_str().unwrap();
    (
        format!("/api/v1/orders/{id}"),
        body["data"]["order_version_id"].clone(),
    )
}

async fn decide(
    app: &Router,
    order: &str,
    user: &str,
    key: &str,
    version: &Value,
    decision: &str,
) -> (StatusCode, Value) {
    let body = json!({ "order_version_id": version, "decision": decision });
    send(app, "POST", &format!("{order}/approvals"), user, key, body).await
}

async fn ticket(app: &Router, order: &str, user: &str) -> (StatusCode, Value) {
    let uri = format!("{order}/ticket");
    send(app, "GET", &uri, user, "", Value::Null).await
}

#[sqlx::test]
async fn both_approvals_issue_one_ticket(pool: PgPool) {
    let app = app(&pool).await;
    let (order, v1) = new_order(&app).await;

    let (status, body) = decide(&app, &order, "customer", "c1", &v1, "approved").await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["order_status"], "pending_approval");

    // Satu approval belum cukup.
    let (status, body) = ticket(&app, &order, "customer").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "TICKET_NOT_FOUND");
    assert_eq!(count(&pool, "order_tickets").await, 0);

    let (status, body) = decide(&app, &order, "barista", "b1", &v1, "approved").await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["order_status"], "confirmed");

    let (status, issued) = ticket(&app, &order, "customer").await;
    assert_eq!(status, StatusCode::OK, "{issued}");
    assert_eq!(issued["data"]["order_version_id"], v1);
    assert_eq!(issued["data"]["status"], "issued");
    assert_eq!(ticket(&app, &order, "barista").await.1, issued);

    let (assigned, confirmed): (bool, bool) =
        sqlx::query_as("SELECT barista_id IS NOT NULL, confirmed_at IS NOT NULL FROM orders")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(assigned && confirmed);

    let mut events: Vec<String> = sqlx::query_scalar("SELECT event_type FROM order_events")
        .fetch_all(&pool)
        .await
        .unwrap();
    events.sort();
    assert_eq!(
        events,
        [
            "order.approved",
            "order.approved",
            "order.confirmed",
            "order.created"
        ]
    );

    // Order yang sudah dikonfirmasi tidak bisa direvisi.
    let change = json!({ "expected_version": 1, "items": items(2)["items"] });
    let uri = format!("{order}/versions");
    let (status, body) = send(&app, "POST", &uri, "customer", "r1", change).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "ORDER_NOT_EDITABLE");
}

#[sqlx::test]
async fn revision_requires_new_approvals(pool: PgPool) {
    let app = app(&pool).await;
    let (order, v1) = new_order(&app).await;
    decide(&app, &order, "customer", "c1", &v1, "approved").await;

    let change = json!({ "expected_version": 1, "items": items(2)["items"] });
    let uri = format!("{order}/versions");
    let (status, revised) = send(&app, "POST", &uri, "barista", "r1", change).await;
    assert_eq!(status, StatusCode::CREATED, "{revised}");
    let v2 = &revised["data"]["order_version_id"];

    let (status, body) = decide(&app, &order, "barista", "b1", &v1, "approved").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "VERSION_CONFLICT");

    // Approval customer untuk versi 1 tidak ikut ke versi 2.
    let (_, body) = decide(&app, &order, "barista", "b2", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "pending_approval");
    assert_eq!(count(&pool, "order_tickets").await, 0);

    let (_, body) = decide(&app, &order, "customer", "c2", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "confirmed");
    assert_eq!(
        &ticket(&app, &order, "customer").await.1["data"]["order_version_id"],
        v2
    );
}

#[sqlx::test]
async fn rejection_requires_revision(pool: PgPool) {
    let app = app(&pool).await;
    let (order, v1) = new_order(&app).await;

    let (status, body) = decide(&app, &order, "barista", "b1", &v1, "rejected").await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["order_status"], "needs_clarification");

    let (status, body) = decide(&app, &order, "customer", "c1", &v1, "approved").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "ORDER_NOT_APPROVABLE");

    let change = json!({ "expected_version": 1, "items": items(2)["items"] });
    let uri = format!("{order}/versions");
    let (_, revised) = send(&app, "POST", &uri, "customer", "r1", change).await;
    assert_eq!(revised["data"]["status"], "pending_approval");
    let v2 = &revised["data"]["order_version_id"];

    decide(&app, &order, "customer", "c2", v2, "approved").await;
    let (_, body) = decide(&app, &order, "barista", "b2", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "confirmed");
}

#[sqlx::test]
async fn repeated_decisions_are_safe(pool: PgPool) {
    let app = app(&pool).await;
    let (order, v1) = new_order(&app).await;

    let first = decide(&app, &order, "customer", "c1", &v1, "approved").await;
    assert_eq!(first.0, StatusCode::CREATED, "{}", first.1);
    // Key sama maupun key baru: tidak ada approval kedua.
    for key in ["c1", "c2"] {
        let again = decide(&app, &order, "customer", key, &v1, "approved").await;
        assert_eq!(again, first);
    }

    let (status, body) = decide(&app, &order, "customer", "c3", &v1, "rejected").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "APPROVAL_ALREADY_RECORDED");
    let (status, _) = decide(&app, &order, "customer", "", &v1, "approved").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    assert_eq!(count(&pool, "order_approvals").await, 1);
    assert_eq!(count(&pool, "order_events").await, 2);
}

#[sqlx::test]
async fn outsiders_cannot_approve(pool: PgPool) {
    let app = app(&pool).await;
    let (order, v1) = new_order(&app).await;
    sqlx::query(
        "INSERT INTO users (auth_subject, display_name, role) VALUES
             ('dev:customer2', 'Customer 2', 'customer'),
             ('dev:barista2', 'Barista 2', 'barista'),
             ('dev:admin', 'Admin', 'admin')",
    )
    .execute(&pool)
    .await
    .unwrap();

    for (user, expected) in [
        ("nobody", StatusCode::UNAUTHORIZED),
        ("admin", StatusCode::FORBIDDEN),
        ("customer2", StatusCode::NOT_FOUND),
    ] {
        let (status, _) = decide(&app, &order, user, "x", &v1, "approved").await;
        assert_eq!(status, expected, "{user}");
    }

    // Setelah satu kasir memberi keputusan, kasir lain tidak punya akses.
    decide(&app, &order, "barista", "b1", &v1, "approved").await;
    let (status, _) = decide(&app, &order, "barista2", "b2", &v1, "approved").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(count(&pool, "order_approvals").await, 1);

    decide(&app, &order, "customer", "c1", &v1, "approved").await;
    for user in ["customer2", "barista2"] {
        let (status, body) = ticket(&app, &order, user).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["code"], "ORDER_NOT_FOUND");
    }
}

#[sqlx::test]
async fn concurrent_approvals_issue_one_ticket(pool: PgPool) {
    let app = app(&pool).await;
    let (order, v1) = new_order(&app).await;

    let (a, b, c, d) = tokio::join!(
        decide(&app, &order, "customer", "c1", &v1, "approved"),
        decide(&app, &order, "customer", "c1", &v1, "approved"),
        decide(&app, &order, "barista", "b1", &v1, "approved"),
        decide(&app, &order, "barista", "b2", &v1, "approved"),
    );
    for (status, body) in [a, b, c, d] {
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    assert_eq!(count(&pool, "order_approvals").await, 2);
    assert_eq!(count(&pool, "order_tickets").await, 1);
    let (status, _) = ticket(&app, &order, "customer").await;
    assert_eq!(status, StatusCode::OK);
}
