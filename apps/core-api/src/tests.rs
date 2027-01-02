//! Integration test terhadap PostgreSQL sungguhan. Butuh `DATABASE_URL`.
//! `sqlx::test` membuat database terpisah untuk tiap test dan menjalankan migration.

use std::{
    sync::{Arc, Mutex, atomic::AtomicU32, atomic::Ordering},
    time::{Duration, Instant},
};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

use crate::{
    credentials::{AuthSettings, RateLimiter, SecretHash},
    routes::create_router,
    state::AppState,
};

const LATTE: &str = "10000000-0000-4000-8000-000000000002";
const ACCESS_CODE: &str = "test-cashier-code";
const AGENT_TOKEN: &str = "test-agent-token-0123456789abcdef";

async fn app(pool: &PgPool) -> Router {
    app_with(pool, true).await
}

async fn app_with(pool: &PgPool, dev_enabled: bool) -> Router {
    for seed in [
        include_str!("../../../infrastructure/docker/seeds/dev_products.sql"),
        include_str!("../../../infrastructure/docker/seeds/dev_users.sql"),
    ] {
        sqlx::raw_sql(seed).execute(pool).await.unwrap();
    }

    let state = AppState {
        db: pool.clone(),
        auth: Arc::new(AuthSettings::new(dev_enabled, ACCESS_CODE, AGENT_TOKEN).unwrap()),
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

// ==========================================
// SESSION
// ==========================================

async fn post(app: &Router, uri: &str, user: &str, key: &str, body: Value) -> (StatusCode, Value) {
    send(app, "POST", uri, user, key, body).await
}

async fn get(app: &Router, uri: &str, user: &str) -> (StatusCode, Value) {
    send(app, "GET", uri, user, "", Value::Null).await
}

fn text(body: &str) -> Value {
    json!({ "type": "text", "body": body })
}

/// Membuat session sebagai customer. Mengembalikan URL dan id-nya.
async fn new_session(app: &Router, key: &str) -> (String, Value) {
    let (status, body) = post(app, "/api/v1/sessions", "customer", key, Value::Null).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["data"]["session_id"].clone();
    (format!("/api/v1/sessions/{}", id.as_str().unwrap()), id)
}

/// Membuat order di sebuah session. Mengembalikan URL order dan id versinya.
async fn session_order(app: &Router, session_id: &Value, user: &str) -> (String, Value) {
    let mut body = items(1);
    body["session_id"] = session_id.clone();
    let (status, body) = post(app, "/api/v1/orders", user, "session-order", body).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["data"]["order_id"].as_str().unwrap();
    (
        format!("/api/v1/orders/{id}"),
        body["data"]["order_version_id"].clone(),
    )
}

fn revision(expected_version: i32, quantity: i32) -> Value {
    json!({ "expected_version": expected_version, "items": items(quantity)["items"] })
}

async fn add_users(pool: &PgPool) {
    sqlx::query(
        "INSERT INTO users (auth_subject, display_name, role) VALUES
             ('dev:customer2', 'Customer 2', 'customer'),
             ('dev:barista2', 'Barista 2', 'barista')",
    )
    .execute(pool)
    .await
    .unwrap();
}

fn assert_error(response: &(StatusCode, Value), status: StatusCode, code: &str) {
    assert_eq!(response.0, status, "{}", response.1);
    assert_eq!(response.1["code"], code);
}

#[sqlx::test]
async fn messages_are_ordered_and_polled_with_after(pool: PgPool) {
    let app = app(&pool).await;
    let (session, _) = new_session(&app, "s").await;
    let messages = format!("{session}/messages");

    for (index, user) in ["customer", "barista", "agent"].into_iter().enumerate() {
        let (status, body) = post(&app, &messages, user, "m", text(user)).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["data"]["seq"], index + 1);
    }

    let (status, body) = get(&app, &session, "customer").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["session"]["last_message_seq"], 3);
    assert_eq!(body["data"]["messages"].as_array().unwrap().len(), 3);
    assert_eq!(body["data"]["order"], Value::Null);

    let (_, body) = get(&app, &format!("{session}?after=1"), "customer").await;
    let newer = body["data"]["messages"].as_array().unwrap();
    assert_eq!(newer.len(), 2);
    assert_eq!(newer[0]["seq"], 2);
    assert_eq!(newer[0]["sender_type"], "barista");
    assert_eq!(newer[1]["sender_type"], "ai_agent");

    let (_, body) = get(&app, &format!("{session}?after=3"), "customer").await;
    assert_eq!(body["data"]["messages"], json!([]));
    let invalid = get(&app, &format!("{session}?after=x"), "customer").await;
    assert_error(&invalid, StatusCode::BAD_REQUEST, "BAD_REQUEST");
}

#[sqlx::test]
async fn message_content_is_validated(pool: PgPool) {
    let app = app(&pool).await;
    let (session, _) = new_session(&app, "s").await;
    let messages = format!("{session}/messages");

    // Batas atas dihitung per karakter setelah di-trim, bukan per byte.
    let longest = "é".repeat(100);
    let valid = json!({
        "type": "clarification",
        "body": format!("  {}  ", "é".repeat(2000)),
        "options": [" Small ", longest]
    });
    let (status, body) = post(&app, &messages, "agent", "ok", valid).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (_, polled) = get(&app, &session, "customer").await;
    let stored = &polled["data"]["messages"][0];
    assert_eq!(stored, &body["data"]);
    assert_eq!(stored["type"], "clarification");
    assert_eq!(stored["body"], "é".repeat(2000));
    assert_eq!(stored["options"], json!(["Small", longest]));

    let eleven: Vec<String> = (0..11).map(|n| n.to_string()).collect();
    for (name, body, options) in [
        ("body kosong", String::new(), json!([])),
        ("body spasi", " \n\t ".into(), json!([])),
        ("body panjang", "x".repeat(2001), json!([])),
        ("body NUL", "a\0b".into(), json!([])),
        ("terlalu banyak opsi", "x".into(), json!(eleven)),
        ("opsi kosong", "x".into(), json!(["A", ""])),
        ("opsi spasi", "x".into(), json!(["A", "   "])),
        ("opsi panjang", "x".into(), json!(["x".repeat(101)])),
        ("opsi sama", "x".into(), json!(["A", "A"])),
        ("opsi sama setelah trim", "x".into(), json!(["A", " A "])),
    ] {
        let request = json!({ "type": "text", "body": body, "options": options });
        let response = post(&app, &messages, "agent", name, request).await;
        assert_eq!(response.0, StatusCode::UNPROCESSABLE_ENTITY, "{name}");
        assert_eq!(response.1["code"], "VALIDATION_ERROR", "{name}");
    }

    let unknown_type = json!({ "type": "approval", "body": "x" });
    let response = post(&app, &messages, "agent", "type", unknown_type).await;
    assert_error(&response, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    assert_eq!(count(&pool, "session_messages").await, 1);
}

#[sqlx::test]
async fn queue_and_approval_flags_follow_current_version(pool: PgPool) {
    let app = app(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let queue = "/api/v1/sessions?queue=true";
    assert_eq!(get(&app, queue, "barista").await.1["data"], json!([]));
    let (order, v1) = session_order(&app, &id, "agent").await;
    assert_eq!(
        get(&app, queue, "barista").await.1["data"][0]["session_id"],
        id
    );
    decide(&app, &order, "customer", "c1", &v1, "approved").await;
    let (_, before) = get(&app, &session, "barista").await;
    assert_eq!(before["data"]["viewer_role"], "barista");
    assert_eq!(before["data"]["order"]["customer_approved"], true);
    assert_eq!(before["data"]["order"]["barista_approved"], false);

    let uri = format!("{order}/versions");
    let (_, revised) = post(&app, &uri, "agent", "r", revision(1, 2)).await;
    let v2 = &revised["data"]["order_version_id"];
    decide(&app, &order, "barista", "b", v2, "approved").await;
    let (_, after) = get(&app, &session, "customer").await;
    assert_eq!(after["data"]["viewer_role"], "customer");
    assert_eq!(after["data"]["order"]["customer_approved"], false);
    assert_eq!(after["data"]["order"]["barista_approved"], true);
    decide(&app, &order, "customer", "c2", v2, "approved").await;
    assert_eq!(get(&app, queue, "barista").await.1["data"], json!([]));
    let (_, final_state) = get(&app, &session, "customer").await;
    assert_eq!(final_state["data"]["order"]["status"], "confirmed");
}

#[sqlx::test]
async fn clarification_keeps_order_status(pool: PgPool) {
    let app = app(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let (order, _) = session_order(&app, &id, "agent").await;

    let question = json!({ "type": "clarification", "body": "Mau ukuran apa?" });
    for user in ["agent", "barista"] {
        let uri = format!("{session}/messages");
        let (status, body) = post(&app, &uri, user, "q", question.clone()).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    let (_, body) = get(&app, &order, "customer").await;
    assert_eq!(body["data"]["status"], "pending_approval");
    let (_, body) = get(&app, &session, "customer").await;
    assert_eq!(body["data"]["order"]["status"], "pending_approval");
    assert_eq!(body["data"]["order"]["version_number"], 1);
}

#[sqlx::test]
async fn concurrent_messages_get_unique_numbers(pool: PgPool) {
    let app = app(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let (order, v1) = session_order(&app, &id, "agent").await;
    let messages = format!("{session}/messages");
    let versions = format!("{order}/versions");

    // Kasir belum ditetapkan, jadi pesan, revisi, dan approval semuanya menyentuh
    // session dan order. Urutan lock yang salah akan muncul sebagai deadlock (500).
    let (a, b, c, d, revised, decided) = tokio::join!(
        post(&app, &messages, "customer", "1", text("a")),
        post(&app, &messages, "barista", "2", text("b")),
        post(&app, &messages, "barista", "3", text("c")),
        post(&app, &messages, "agent", "4", text("d")),
        post(&app, &versions, "barista", "5", revision(1, 2)),
        decide(&app, &order, "barista", "6", &v1, "approved"),
    );

    let mut numbers = Vec::new();
    for (status, body) in [a, b, c, d] {
        assert_eq!(status, StatusCode::CREATED, "{body}");
        numbers.push(body["data"]["seq"].as_i64().unwrap());
    }
    numbers.sort();
    assert_eq!(numbers, [1, 2, 3, 4]);
    assert_eq!(revised.0, StatusCode::CREATED, "{}", revised.1);
    assert!(
        [StatusCode::CREATED, StatusCode::CONFLICT].contains(&decided.0),
        "{}",
        decided.1
    );

    let (_, body) = get(&app, &session, "customer").await;
    assert_eq!(body["data"]["messages"].as_array().unwrap().len(), 4);
}

#[sqlx::test]
async fn duplicate_session_requests_are_idempotent(pool: PgPool) {
    let app = app(&pool).await;
    let url = "/api/v1/sessions";
    let (first, second) = tokio::join!(
        post(&app, url, "customer", "s", Value::Null),
        post(&app, url, "customer", "s", Value::Null),
    );
    assert_eq!(first.0, StatusCode::CREATED, "{}", first.1);
    assert_eq!(first, second);
    assert_eq!(count(&pool, "sessions").await, 1);

    let session = format!("{url}/{}", first.1["data"]["session_id"].as_str().unwrap());
    let messages = format!("{session}/messages");
    let (first, second) = tokio::join!(
        post(&app, &messages, "customer", "m", text("halo")),
        post(&app, &messages, "customer", "m", text("halo")),
    );
    assert_eq!(first.0, StatusCode::CREATED, "{}", first.1);
    assert_eq!(first, second);
    assert_eq!(count(&pool, "session_messages").await, 1);

    let reused = post(&app, &messages, "customer", "m", text("lain")).await;
    assert_error(&reused, StatusCode::CONFLICT, "IDEMPOTENCY_KEY_REUSED");
    for uri in [url, &messages, &format!("{session}/close")] {
        let response = post(&app, uri, "customer", "", text("x")).await;
        assert_error(&response, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    }

    // Retry setelah session tertutup tetap mendapat respons semula.
    let close = format!("{session}/close");
    let closed = post(&app, &close, "customer", "c", Value::Null).await;
    assert_eq!(closed.0, StatusCode::OK, "{}", closed.1);
    let retry = post(&app, &close, "customer", "c", Value::Null).await;
    assert_eq!(retry, closed);
    let retry = post(&app, &messages, "customer", "m", text("halo")).await;
    assert_eq!(retry, first);
}

#[sqlx::test]
async fn session_access_is_limited_by_role(pool: PgPool) {
    let app = app(&pool).await;
    add_users(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let messages = format!("{session}/messages");
    let close = format!("{session}/close");
    let url = "/api/v1/sessions";

    let response = get(&app, &session, "customer2").await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
    let response = post(&app, &messages, "customer2", "m", text("x")).await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
    let response = post(&app, &close, "customer2", "c", Value::Null).await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
    let mut order = items(1);
    order["session_id"] = id.clone();
    let response = post(&app, "/api/v1/orders", "customer2", "o", order.clone()).await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");

    for user in ["barista", "agent"] {
        let response = post(&app, url, user, "s", Value::Null).await;
        assert_error(&response, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    for user in ["customer", "agent"] {
        let response = get(&app, url, user).await;
        assert_error(&response, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    let response = post(&app, &close, "agent", "c", Value::Null).await;
    assert_error(&response, StatusCode::FORBIDDEN, "FORBIDDEN");
    let response = post(&app, "/api/v1/orders", "barista", "o", order).await;
    assert_error(&response, StatusCode::FORBIDDEN, "FORBIDDEN");
    let response = get(&app, &session, "nobody").await;
    assert_error(&response, StatusCode::UNAUTHORIZED, "UNAUTHORIZED");

    assert_eq!(count(&pool, "session_messages").await, 0);
    assert_eq!(count(&pool, "orders").await, 0);
}

#[sqlx::test]
async fn first_acting_cashier_is_assigned(pool: PgPool) {
    let app = app(&pool).await;
    add_users(&pool).await;

    // Kasir ditetapkan lewat tiap jenis tindakan, di session dan ordernya sekaligus.
    for action in ["message", "revise", "approve"] {
        let (status, created) = post(&app, "/api/v1/sessions", "customer", action, json!({})).await;
        assert_eq!(status, StatusCode::CREATED);
        let id = &created["data"]["session_id"];
        let session = format!("/api/v1/sessions/{}", id.as_str().unwrap());
        let mut body = items(1);
        body["session_id"] = id.clone();
        let (_, created) = post(&app, "/api/v1/orders", "agent", action, body).await;
        let order = format!(
            "/api/v1/orders/{}",
            created["data"]["order_id"].as_str().unwrap()
        );
        let v1 = &created["data"]["order_version_id"];

        // Membaca saja belum menetapkan kasir.
        for user in ["barista", "barista2"] {
            let (status, body) = get(&app, &session, user).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(body["data"]["session"]["cashier_assigned"], false);
        }

        let messages = format!("{session}/messages");
        let versions = format!("{order}/versions");
        let (status, body) = match action {
            "message" => post(&app, &messages, "barista", action, text("x")).await,
            "revise" => post(&app, &versions, "barista", action, revision(1, 2)).await,
            _ => decide(&app, &order, "barista", action, v1, "approved").await,
        };
        assert_eq!(status, StatusCode::CREATED, "{action}: {body}");

        let same_cashier: bool = sqlx::query_scalar(
            "SELECT s.barista_id = u.id AND o.barista_id = u.id
             FROM sessions s JOIN orders o ON o.session_id = s.id
             JOIN users u ON u.auth_subject = 'dev:barista'
             WHERE s.id = $1::text::uuid",
        )
        .bind(id.as_str().unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(same_cashier, "{action}");

        let response = get(&app, &session, "barista2").await;
        assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
        let response = post(&app, &messages, "barista2", action, text("x")).await;
        assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
        let response = get(&app, &order, "barista2").await;
        assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
        let response = post(&app, &versions, "barista2", action, revision(1, 3)).await;
        assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
    }

    // Order yang dibuat setelah kasir ditetapkan ikut mendapat kasir yang sama.
    let (session, id) = new_session(&app, "late").await;
    post(
        &app,
        &format!("{session}/messages"),
        "barista",
        "late",
        text("x"),
    )
    .await;
    let (order, _) = session_order(&app, &id, "agent").await;
    assert_eq!(get(&app, &order, "barista").await.0, StatusCode::OK);
    assert_eq!(get(&app, &order, "barista2").await.0, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn cashier_list_hides_closed_and_foreign_sessions(pool: PgPool) {
    let app = app(&pool).await;
    add_users(&pool).await;
    let (_, unassigned) = new_session(&app, "s1").await;
    let (mine, mine_id) = new_session(&app, "s2").await;
    let (foreign, _) = new_session(&app, "s3").await;
    let (closed, _) = new_session(&app, "s4").await;

    post(&app, &format!("{mine}/messages"), "barista", "a", text("x")).await;
    post(
        &app,
        &format!("{foreign}/messages"),
        "barista2",
        "b",
        text("x"),
    )
    .await;
    post(&app, &format!("{closed}/close"), "barista", "c", json!({})).await;

    let (status, body) = get(&app, "/api/v1/sessions", "barista").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let ids: Vec<&Value> = body["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|session| &session["session_id"])
        .collect();
    assert_eq!(ids, [&unassigned, &mine_id]);
}

#[sqlx::test]
async fn closed_session_rejects_changes_and_cancels_order(pool: PgPool) {
    let app = app(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let (order, v1) = session_order(&app, &id, "agent").await;
    decide(&app, &order, "customer", "c1", &v1, "approved").await;

    let close = format!("{session}/close");
    let (status, body) = post(&app, &close, "customer", "close", Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "closed");
    assert!(body["data"]["closed_at"].is_string());

    let (status, body) = get(&app, &session, "customer").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["order"]["status"], "cancelled");
    let cancelled: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM order_events
         WHERE event_type = 'order.cancelled' AND actor_type = 'customer'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(cancelled, 1);

    let mut new_order = items(1);
    new_order["session_id"] = id.clone();
    let messages = format!("{session}/messages");
    let versions = format!("{order}/versions");
    for response in [
        post(&app, &messages, "customer", "x1", text("x")).await,
        post(&app, &messages, "agent", "x1", text("x")).await,
        post(&app, "/api/v1/orders", "customer", "x2", new_order).await,
        post(&app, &versions, "customer", "x3", revision(1, 2)).await,
        post(&app, &versions, "agent", "x3", revision(1, 2)).await,
        decide(&app, &order, "barista", "x4", &v1, "approved").await,
        post(&app, &close, "customer", "x5", Value::Null).await,
    ] {
        assert_error(&response, StatusCode::CONFLICT, "SESSION_CLOSED");
    }
    assert_eq!(count(&pool, "order_tickets").await, 0);

    // Order yang sudah confirmed tidak ikut dibatalkan.
    let (session, id) = new_session(&app, "s2").await;
    let mut body = items(1);
    body["session_id"] = id;
    let (_, created) = post(&app, "/api/v1/orders", "customer", "o2", body).await;
    let order = format!(
        "/api/v1/orders/{}",
        created["data"]["order_id"].as_str().unwrap()
    );
    let v1 = &created["data"]["order_version_id"];
    decide(&app, &order, "customer", "d1", v1, "approved").await;
    decide(&app, &order, "barista", "d2", v1, "approved").await;
    let close = format!("{session}/close");
    let (status, _) = post(&app, &close, "barista", "close", Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    let (_, body) = get(&app, &order, "customer").await;
    assert_eq!(body["data"]["status"], "confirmed");
    assert_eq!(ticket(&app, &order, "customer").await.0, StatusCode::OK);
}

#[sqlx::test]
async fn agent_order_belongs_to_customer(pool: PgPool) {
    let app = app(&pool).await;
    let (_, id) = new_session(&app, "s").await;
    let (order, _) = session_order(&app, &id, "agent").await;

    let (owner, version_by, version_type, event_by, event_type): (
        String,
        String,
        String,
        String,
        String,
    ) = sqlx::query_as(
        "SELECT c.auth_subject, v.auth_subject, ov.created_by_type, e.auth_subject, oe.actor_type
         FROM orders o
         JOIN users c ON c.id = o.customer_id
         JOIN order_versions ov ON ov.order_id = o.id
         JOIN users v ON v.id = ov.created_by_user_id
         JOIN order_events oe ON oe.order_id = o.id
         JOIN users e ON e.id = oe.actor_user_id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(owner, "dev:customer");
    assert_eq!(
        [version_by, version_type, event_by, event_type],
        ["dev:agent", "ai_agent", "dev:agent", "ai_agent"]
    );
    assert_eq!(get(&app, &order, "customer").await.0, StatusCode::OK);
}

#[sqlx::test]
async fn agent_order_requires_session(pool: PgPool) {
    let app = app(&pool).await;
    let response = post(&app, "/api/v1/orders", "agent", "a", items(1)).await;
    assert_error(
        &response,
        StatusCode::UNPROCESSABLE_ENTITY,
        "VALIDATION_ERROR",
    );

    let mut unknown = items(1);
    unknown["session_id"] = json!("30000000-0000-4000-8000-000000000009");
    let response = post(&app, "/api/v1/orders", "agent", "b", unknown).await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
    assert_eq!(count(&pool, "orders").await, 0);
}

#[sqlx::test]
async fn agent_only_reaches_orders_in_open_sessions(pool: PgPool) {
    let app = app(&pool).await;
    let (loose, _) = new_order(&app).await;
    let response = get(&app, &loose, "agent").await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
    let response = ticket(&app, &loose, "agent").await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
    let uri = format!("{loose}/versions");
    let response = post(&app, &uri, "agent", "r", revision(1, 2)).await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");

    let (session, id) = new_session(&app, "s").await;
    let (order, _) = session_order(&app, &id, "agent").await;
    assert_eq!(get(&app, &order, "agent").await.0, StatusCode::OK);
    let response = ticket(&app, &order, "agent").await;
    assert_error(&response, StatusCode::NOT_FOUND, "TICKET_NOT_FOUND");

    let uri = format!("{session}/close");
    post(&app, &uri, "customer", "c", Value::Null).await;
    let response = get(&app, &order, "agent").await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
    let response = ticket(&app, &order, "agent").await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
    let response = get(&app, &session, "agent").await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
}

#[sqlx::test]
async fn agent_can_never_decide(pool: PgPool) {
    let app = app(&pool).await;
    let (loose, loose_version) = new_order(&app).await;
    let (_, id) = new_session(&app, "s").await;
    let (order, v1) = session_order(&app, &id, "agent").await;

    for (order, version) in [(&loose, &loose_version), (&order, &v1)] {
        for decision in ["approved", "rejected"] {
            let response = decide(&app, order, "agent", decision, version, decision).await;
            assert_error(&response, StatusCode::FORBIDDEN, "FORBIDDEN");
        }
    }

    assert_eq!(count(&pool, "order_approvals").await, 0);
    let (_, body) = get(&app, &order, "customer").await;
    assert_eq!(body["data"]["status"], "pending_approval");
}

#[sqlx::test]
async fn agent_revision_requires_new_approval(pool: PgPool) {
    let app = app(&pool).await;
    let (_, id) = new_session(&app, "s").await;
    let (order, v1) = session_order(&app, &id, "agent").await;
    decide(&app, &order, "customer", "c1", &v1, "approved").await;

    let uri = format!("{order}/versions");
    let (status, revised) = post(&app, &uri, "agent", "r", revision(1, 2)).await;
    assert_eq!(status, StatusCode::CREATED, "{revised}");
    let v2 = &revised["data"]["order_version_id"];

    let (_, body) = decide(&app, &order, "barista", "b", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "pending_approval");
    assert_eq!(count(&pool, "order_tickets").await, 0);
    let (_, body) = decide(&app, &order, "customer", "c2", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "confirmed");
}

#[sqlx::test]
async fn concurrent_orders_in_one_session_create_one(pool: PgPool) {
    let app = app(&pool).await;
    let (_, id) = new_session(&app, "s").await;
    let mut body = items(1);
    body["session_id"] = id;

    let (a, b) = tokio::join!(
        post(&app, "/api/v1/orders", "customer", "a", body.clone()),
        post(&app, "/api/v1/orders", "agent", "b", body),
    );
    let (created, refused) = if a.0 == StatusCode::CREATED {
        (a, b)
    } else {
        (b, a)
    };
    assert_eq!(created.0, StatusCode::CREATED, "{}", created.1);
    assert_error(&refused, StatusCode::CONFLICT, "SESSION_HAS_ORDER");
    assert_eq!(count(&pool, "orders").await, 1);
}

#[sqlx::test]
async fn closing_races_with_last_approval(pool: PgPool) {
    let app = app(&pool).await;
    let mut tickets = 0;

    // Pemenangnya boleh siapa saja, tapi hasilnya tidak pernah campuran.
    for round in 0..10 {
        let key = format!("round-{round}");
        let (session, id) = new_session(&app, &key).await;
        let mut body = items(1);
        body["session_id"] = id;
        let (_, created) = post(&app, "/api/v1/orders", "agent", &key, body).await;
        let order = format!(
            "/api/v1/orders/{}",
            created["data"]["order_id"].as_str().unwrap()
        );
        let v1 = &created["data"]["order_version_id"];
        decide(&app, &order, "customer", &key, v1, "approved").await;

        let close = format!("{session}/close");
        let approve = decide(&app, &order, "barista", &key, v1, "approved");
        let shut = post(&app, &close, "customer", &key, Value::Null);
        // Bergantian siapa yang dimulai lebih dulu.
        let (decided, closed) = if round % 2 == 0 {
            tokio::join!(approve, shut)
        } else {
            let (closed, decided) = tokio::join!(shut, approve);
            (decided, closed)
        };

        assert_eq!(closed.0, StatusCode::OK, "{}", closed.1);
        let (_, body) = get(&app, &order, "customer").await;
        if decided.0 == StatusCode::CREATED {
            tickets += 1;
            assert_eq!(body["data"]["status"], "confirmed");
            assert_eq!(ticket(&app, &order, "customer").await.0, StatusCode::OK);
        } else {
            assert_error(&decided, StatusCode::CONFLICT, "SESSION_CLOSED");
            assert_eq!(body["data"]["status"], "cancelled");
            let response = ticket(&app, &order, "customer").await;
            assert_error(&response, StatusCode::NOT_FOUND, "TICKET_NOT_FOUND");
        }
        assert_eq!(count(&pool, "order_tickets").await, tickets);
    }
}

/// Kasir yang tercatat di session dan di ordernya.
async fn assigned_cashiers(pool: &PgPool, session_id: &Value) -> (Option<String>, Option<String>) {
    sqlx::query_as(
        "SELECT su.auth_subject, ou.auth_subject
         FROM sessions s JOIN orders o ON o.session_id = s.id
         LEFT JOIN users su ON su.id = s.barista_id
         LEFT JOIN users ou ON ou.id = o.barista_id
         WHERE s.id = $1::text::uuid",
    )
    .bind(session_id.as_str().unwrap())
    .fetch_one(pool)
    .await
    .unwrap()
}

#[sqlx::test]
async fn concurrent_cashiers_only_one_is_assigned(pool: PgPool) {
    let app = app(&pool).await;
    add_users(&pool).await;

    // Kasir kedua bertindak lewat pesan, lalu lewat approval pada order yang sama.
    for round in 0..6 {
        let key = format!("round-{round}");
        let (session, id) = new_session(&app, &key).await;
        let mut body = items(1);
        body["session_id"] = id.clone();
        let (_, created) = post(&app, "/api/v1/orders", "agent", &key, body).await;
        let order = format!(
            "/api/v1/orders/{}",
            created["data"]["order_id"].as_str().unwrap()
        );
        let v1 = &created["data"]["order_version_id"];

        let messages = format!("{session}/messages");
        let first = post(&app, &messages, "barista", &key, text("a"));
        let (a, b) = if round % 2 == 0 {
            tokio::join!(first, post(&app, &messages, "barista2", &key, text("b")))
        } else {
            tokio::join!(
                first,
                decide(&app, &order, "barista2", &key, v1, "approved")
            )
        };

        let winner = if a.0 == StatusCode::CREATED {
            assert_eq!(b.0, StatusCode::NOT_FOUND, "{}", b.1);
            "dev:barista"
        } else {
            assert_eq!(a.0, StatusCode::NOT_FOUND, "{}", a.1);
            assert_eq!(b.0, StatusCode::CREATED, "{}", b.1);
            "dev:barista2"
        };
        let expected = Some(winner.to_owned());
        assert_eq!(
            assigned_cashiers(&pool, &id).await,
            (expected.clone(), expected)
        );
    }
}

#[sqlx::test]
async fn closing_assigns_the_cashier(pool: PgPool) {
    let app = app(&pool).await;
    add_users(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let (order, _) = session_order(&app, &id, "agent").await;

    let close = format!("{session}/close");
    let (status, body) = post(&app, &close, "barista", "c", Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["cashier_assigned"], true);

    let expected = Some("dev:barista".to_owned());
    assert_eq!(
        assigned_cashiers(&pool, &id).await,
        (expected.clone(), expected)
    );
    assert_eq!(get(&app, &order, "barista").await.0, StatusCode::OK);
    let response = get(&app, &session, "barista2").await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
}

#[sqlx::test]
async fn polling_returns_100_messages_then_the_rest(pool: PgPool) {
    let app = app(&pool).await;
    let (session, _) = new_session(&app, "s").await;
    let messages = format!("{session}/messages");
    for n in 1..=101 {
        let content = text(&format!("pesan {n}"));
        let (status, body) = post(&app, &messages, "customer", &n.to_string(), content).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    let (_, body) = get(&app, &session, "barista").await;
    assert_eq!(body["data"]["session"]["last_message_seq"], 101);
    let numbers: Vec<i64> = body["data"]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|message| message["seq"].as_i64().unwrap())
        .collect();
    assert_eq!(numbers, (1..=100).collect::<Vec<i64>>());

    let (_, body) = get(&app, &format!("{session}?after=100"), "barista").await;
    let rest = body["data"]["messages"].as_array().unwrap();
    assert_eq!(rest.len(), 1);
    assert_eq!(rest[0]["seq"], 101);
    assert_eq!(rest[0]["body"], "pesan 101");
}

#[sqlx::test]
async fn order_without_session_still_works(pool: PgPool) {
    let app = app(&pool).await;
    // Session lain yang ditutup tidak boleh memengaruhi order tanpa session.
    let (session, _) = new_session(&app, "s").await;
    let (order, v1) = new_order(&app).await;
    let close = format!("{session}/close");
    post(&app, &close, "customer", "c", Value::Null).await;

    let unlinked: bool = sqlx::query_scalar("SELECT session_id IS NULL FROM orders")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(unlinked);

    decide(&app, &order, "customer", "c1", &v1, "approved").await;
    let uri = format!("{order}/versions");
    let (status, revised) = post(&app, &uri, "barista", "r", revision(1, 2)).await;
    assert_eq!(status, StatusCode::CREATED, "{revised}");
    let v2 = &revised["data"]["order_version_id"];
    decide(&app, &order, "customer", "c2", v2, "approved").await;
    let (_, body) = decide(&app, &order, "barista", "b", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "confirmed");
    assert_eq!(ticket(&app, &order, "customer").await.0, StatusCode::OK);
}

#[sqlx::test]
async fn full_session_flow_issues_ticket(pool: PgPool) {
    let app = app(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let messages = format!("{session}/messages");
    post(&app, &messages, "customer", "m1", text("Latte satu")).await;

    let (order, _) = session_order(&app, &id, "agent").await;
    let question = json!({
        "type": "clarification", "body": "Jadi berapa gelas?", "options": ["1", "2"]
    });
    post(&app, &messages, "agent", "m2", question).await;
    post(&app, &messages, "customer", "m3", text("2")).await;

    let uri = format!("{order}/versions");
    let (status, revised) = post(&app, &uri, "agent", "r", revision(1, 2)).await;
    assert_eq!(status, StatusCode::CREATED, "{revised}");
    let v2 = &revised["data"]["order_version_id"];

    decide(&app, &order, "customer", "c", v2, "approved").await;
    let (_, body) = decide(&app, &order, "barista", "b", v2, "approved").await;
    assert_eq!(body["data"]["order_status"], "confirmed", "{body}");

    for user in ["customer", "barista", "agent"] {
        let (status, issued) = ticket(&app, &order, user).await;
        assert_eq!(status, StatusCode::OK, "{issued}");
        assert_eq!(&issued["data"]["order_version_id"], v2);
    }
    let (_, body) = get(&app, &session, "barista").await;
    assert_eq!(body["data"]["order"]["status"], "confirmed");
    assert_eq!(body["data"]["order"]["total_amount_idr"], 50000);
    assert_eq!(body["data"]["messages"].as_array().unwrap().len(), 3);
}

#[sqlx::test]
async fn closed_session_without_cashier_is_private_to_customer(pool: PgPool) {
    let app = app(&pool).await;
    let (session, id) = new_session(&app, "s").await;
    let (order, _) = session_order(&app, &id, "agent").await;
    let (loose, _) = new_order(&app).await;

    // Selama terbuka, session tanpa kasir dan ordernya bisa dibaca kasir.
    assert_eq!(get(&app, &session, "barista").await.0, StatusCode::OK);
    assert_eq!(get(&app, &order, "barista").await.0, StatusCode::OK);

    let close = format!("{session}/close");
    let (status, body) = post(&app, &close, "customer", "c", Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["cashier_assigned"], false);

    let response = get(&app, &session, "barista").await;
    assert_error(&response, StatusCode::NOT_FOUND, "SESSION_NOT_FOUND");
    let response = get(&app, &order, "barista").await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");
    let response = ticket(&app, &order, "barista").await;
    assert_error(&response, StatusCode::NOT_FOUND, "ORDER_NOT_FOUND");

    // Customer pemiliknya tetap bisa membaca. Order tanpa session tidak terpengaruh.
    assert_eq!(get(&app, &session, "customer").await.0, StatusCode::OK);
    assert_eq!(get(&app, &order, "customer").await.0, StatusCode::OK);
    let response = ticket(&app, &order, "customer").await;
    assert_error(&response, StatusCode::NOT_FOUND, "TICKET_NOT_FOUND");
    assert_eq!(get(&app, &loose, "barista").await.0, StatusCode::OK);
}

// ---------------------------------------------------------
// Auth: tamu, kasir, dan token agent
// ---------------------------------------------------------

/// Seperti `send`, tetapi token ditulis lengkap dan header respons ikut dikembalikan.
async fn call(
    app: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    key: &str,
    body: Value,
) -> (StatusCode, HeaderMap, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(uri)
        .header("idempotency-key", key)
        .header("content-type", "application/json");
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    let request = request.body(Body::from(body.to_string())).unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, headers, body)
}

async fn status_of(app: &Router, uri: &str, token: &str) -> StatusCode {
    call(app, "GET", uri, Some(token), "", Value::Null).await.0
}

async fn guest(app: &Router) -> String {
    let (status, headers, body) =
        call(app, "POST", "/api/v1/auth/guest", None, "", Value::Null).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(headers["cache-control"], "no-store");
    assert_eq!(body["data"]["role"], "customer");
    assert_eq!(body["data"]["token_type"], "Bearer");
    body["data"]["token"].as_str().unwrap().to_owned()
}

async fn login(app: &Router, code: &str) -> (StatusCode, HeaderMap, Value) {
    let body = json!({ "access_code": code });
    call(app, "POST", "/api/v1/auth/cashier", None, "", body).await
}

async fn cashier(app: &Router) -> String {
    let (status, headers, body) = login(app, ACCESS_CODE).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(headers["cache-control"], "no-store");
    assert_eq!(body["data"]["role"], "barista");
    body["data"]["token"].as_str().unwrap().to_owned()
}

/// Membuat session dengan token tertentu. Mengembalikan URI dan id session.
async fn session_as(app: &Router, token: &str) -> (String, Value) {
    let (status, _, body) = call(
        app,
        "POST",
        "/api/v1/sessions",
        Some(token),
        "s",
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["data"]["session_id"].clone();
    (format!("/api/v1/sessions/{}", id.as_str().unwrap()), id)
}

#[sqlx::test]
async fn guests_only_reach_their_own_data(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let (first, second) = (guest(&app).await, guest(&app).await);
    assert_ne!(first, second);

    let (session, _) = session_as(&app, &first).await;
    let (status, _, body) = call(&app, "POST", "/api/v1/orders", Some(&first), "o", items(1)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let order = format!(
        "/api/v1/orders/{}",
        body["data"]["order_id"].as_str().unwrap()
    );

    for uri in [&session, &order] {
        assert_eq!(status_of(&app, uri, &first).await, StatusCode::OK);
        assert_eq!(status_of(&app, uri, &second).await, StatusCode::NOT_FOUND);
    }
    let sessions = "/api/v1/sessions";
    assert_eq!(
        status_of(&app, sessions, &first).await,
        StatusCode::FORBIDDEN
    );
}

#[sqlx::test]
async fn only_token_hashes_are_stored(pool: PgPool) {
    let app = app_with(&pool, false).await;
    for token in [guest(&app).await, cashier(&app).await] {
        let (hashed, plain): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*) FILTER (WHERE token_hash = sha256(convert_to($1, 'UTF8'))),
                    COUNT(*) FILTER (WHERE auth_tokens::text LIKE '%' || $1 || '%')
             FROM auth_tokens",
        )
        .bind(&token)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!((hashed, plain), (1, 0));
    }

    let hours: Vec<i32> = sqlx::query_scalar(
        "SELECT (EXTRACT(EPOCH FROM expires_at - created_at) / 3600)::int
         FROM auth_tokens ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(hours, [12, 24]);
}

#[sqlx::test]
async fn expired_tokens_are_rejected_then_removed(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let customer = guest(&app).await;
    let (session, _) = session_as(&app, &customer).await;
    let barista = cashier(&app).await;
    assert_eq!(status_of(&app, &session, &barista).await, StatusCode::OK);

    sqlx::query(
        "UPDATE auth_tokens SET created_at = NOW() - INTERVAL '2 days',
                                expires_at = NOW() - INTERVAL '1 second'",
    )
    .execute(&pool)
    .await
    .unwrap();

    for token in [&customer, &barista] {
        assert_eq!(
            status_of(&app, &session, token).await,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(count(&pool, "auth_tokens").await, 2);

    // Token baru membersihkan yang kedaluwarsa. Tamu baru tidak bisa membuka session lama.
    let fresh = guest(&app).await;
    assert_eq!(count(&pool, "auth_tokens").await, 1);
    assert_eq!(
        status_of(&app, &session, &fresh).await,
        StatusCode::NOT_FOUND
    );
}

#[sqlx::test]
async fn invalid_tokens_are_rejected(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let uri = "/api/v1/sessions";
    let unknown = "0".repeat(64);

    for token in ["", "x", &unknown, ACCESS_CODE, "system:agent"] {
        assert_eq!(
            status_of(&app, uri, token).await,
            StatusCode::UNAUTHORIZED,
            "{token}"
        );
    }
    let (status, _, _) = call(&app, "GET", uri, None, "", Value::Null).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let request = Request::builder()
        .uri(uri)
        .header("authorization", format!("Basic {}", cashier(&app).await))
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn inactive_users_are_rejected(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let customer = guest(&app).await;
    let (session, _) = session_as(&app, &customer).await;
    let barista = cashier(&app).await;

    sqlx::query("UPDATE users SET is_active = FALSE")
        .execute(&pool)
        .await
        .unwrap();

    for token in [&customer, &barista, AGENT_TOKEN] {
        assert_eq!(
            status_of(&app, &session, token).await,
            StatusCode::UNAUTHORIZED
        );
    }
    let (status, _, _) = login(&app, ACCESS_CODE).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn cashier_logs_in_with_access_code(pool: PgPool) {
    let app = app_with(&pool, false).await;

    let (status, _, body) = login(&app, "wrong-cashier-code").await;
    assert_error(
        &(status, body),
        StatusCode::UNAUTHORIZED,
        "INVALID_ACCESS_CODE",
    );
    assert_eq!(count(&pool, "auth_tokens").await, 0);

    // Login ulang memakai akun yang sama, jadi session lama tetap terbaca.
    let (session, _) = session_as(&app, &guest(&app).await).await;
    let first = cashier(&app).await;
    let messages = format!("{session}/messages");
    let (status, _, body) = call(&app, "POST", &messages, Some(&first), "m", text("Halo")).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    let second = cashier(&app).await;
    assert_ne!(first, second);
    assert_eq!(status_of(&app, &session, &second).await, StatusCode::OK);
    assert_eq!(
        status_of(&app, "/api/v1/sessions", &second).await,
        StatusCode::OK
    );
}

#[sqlx::test]
async fn access_code_length_is_limited(pool: PgPool) {
    let app = app_with(&pool, false).await;

    // Ditolak sebelum dibandingkan, jadi tidak menghabiskan jatah percobaan.
    for code in ["", "   ", &"x".repeat(201), &"é".repeat(201)] {
        for _ in 0..3 {
            let (status, _, body) = login(&app, code).await;
            assert_error(
                &(status, body),
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_ERROR",
            );
        }
    }
    for code in ["x".repeat(200), "é".repeat(200)] {
        let (status, _, body) = login(&app, &code).await;
        assert_error(
            &(status, body),
            StatusCode::UNAUTHORIZED,
            "INVALID_ACCESS_CODE",
        );
    }

    for body in [
        json!({}),
        json!({ "access_code": 1 }),
        json!({ "access_code": ACCESS_CODE, "role": "admin" }),
    ] {
        let (status, _, body) = call(&app, "POST", "/api/v1/auth/cashier", None, "", body).await;
        assert_error(&(status, body), StatusCode::BAD_REQUEST, "BAD_REQUEST");
    }

    // Spasi dan baris baru di ujung diabaikan, sama seperti di environment.
    let (status, _, _) = login(&app, &format!("  {ACCESS_CODE}\n")).await;
    assert_eq!(status, StatusCode::OK);
}

#[sqlx::test]
async fn cashier_login_is_rate_limited(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let token = cashier(&app).await;

    for _ in 0..10 {
        let (status, _, _) = login(&app, "wrong-cashier-code").await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }

    // Kode yang benar pun ditolak. Token yang sudah ada tetap jalan.
    let (status, headers, body) = login(&app, ACCESS_CODE).await;
    assert_error(
        &(status, body),
        StatusCode::TOO_MANY_REQUESTS,
        "TOO_MANY_ATTEMPTS",
    );
    let seconds: u64 = headers["retry-after"].to_str().unwrap().parse().unwrap();
    assert!((1..=300).contains(&seconds), "{seconds}");
    assert_eq!(
        status_of(&app, "/api/v1/sessions", &token).await,
        StatusCode::OK
    );
}

#[sqlx::test]
async fn guest_creation_is_rate_limited(pool: PgPool) {
    let app = app_with(&pool, false).await;
    for _ in 0..30 {
        guest(&app).await;
    }
    let before = count(&pool, "users").await;
    let (status, headers, body) =
        call(&app, "POST", "/api/v1/auth/guest", None, "", Value::Null).await;
    assert_error(
        &(status, body),
        StatusCode::TOO_MANY_REQUESTS,
        "TOO_MANY_ATTEMPTS",
    );
    assert!(headers.contains_key("retry-after"));
    assert_eq!(count(&pool, "users").await, before);
}

#[test]
fn rate_limit_holds_under_concurrency_and_resets() {
    let limiter = RateLimiter::new(10, Duration::from_secs(300));
    let start = Instant::now();
    let ran = AtomicU32::new(0);

    std::thread::scope(|scope| {
        for _ in 0..50 {
            scope.spawn(|| {
                let _ = limiter.attempt(start, || {
                    ran.fetch_add(1, Ordering::SeqCst);
                    false
                });
            });
        }
    });
    assert_eq!(ran.load(Ordering::SeqCst), 10);

    let almost = start + Duration::from_secs(299);
    assert!(limiter.attempt(almost, || true).is_err());

    // Setelah jendela habis, percobaan dibuka lagi. Yang berhasil tidak dihitung.
    let later = start + Duration::from_secs(301);
    for _ in 0..20 {
        assert!(limiter.attempt(later, || true) == Ok(true));
    }
    assert!(limiter.attempt(later, || false) == Ok(false));
}

#[sqlx::test]
async fn dev_tokens_only_work_in_development(pool: PgPool) {
    let production = app_with(&pool, false).await;
    let development = app_with(&pool, true).await;
    let uri = "/api/v1/sessions";

    for user in ["dev:customer", "dev:barista", "dev:agent"] {
        assert_eq!(
            status_of(&production, uri, user).await,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        status_of(&development, uri, "dev:barista").await,
        StatusCode::OK
    );

    // Token baru juga jalan di development.
    let (session, _) = session_as(&development, &guest(&development).await).await;
    for token in [&cashier(&development).await, AGENT_TOKEN] {
        assert_eq!(
            status_of(&development, &session, token).await,
            StatusCode::OK
        );
    }
}

#[sqlx::test]
async fn empty_development_secrets_disable_login(pool: PgPool) {
    let state = AppState {
        db: pool.clone(),
        auth: Arc::new(AuthSettings::new(true, "", " \n").unwrap()),
    };
    let app = create_router(state, "http://localhost:3000").unwrap();

    let (status, _, body) = login(&app, ACCESS_CODE).await;
    assert_error(
        &(status, body),
        StatusCode::UNAUTHORIZED,
        "INVALID_ACCESS_CODE",
    );
    for token in ["", AGENT_TOKEN] {
        assert_eq!(
            status_of(&app, "/api/v1/sessions", token).await,
            StatusCode::UNAUTHORIZED
        );
    }
}

#[test]
fn auth_settings_reject_weak_secrets() {
    let error = |dev, code: &str, token: &str| AuthSettings::new(dev, code, token).err();
    let long = "x".repeat(201);
    let spaced = format!("{} {}", "a".repeat(20), "b".repeat(20));

    for (code, token, name) in [
        ("", AGENT_TOKEN, "CASHIER_ACCESS_CODE"),
        ("short-code1", AGENT_TOKEN, "CASHIER_ACCESS_CODE"),
        (long.as_str(), AGENT_TOKEN, "CASHIER_ACCESS_CODE"),
        (ACCESS_CODE, "", "AGENT_API_TOKEN"),
        (ACCESS_CODE, "short-agent-token", "AGENT_API_TOKEN"),
        (ACCESS_CODE, spaced.as_str(), "AGENT_API_TOKEN"),
        (AGENT_TOKEN, AGENT_TOKEN, "must be different"),
    ] {
        let message = error(false, code, token).expect("harus ditolak");
        assert!(message.contains(name), "{message}");
        for secret in [code, token] {
            assert!(secret.is_empty() || !message.contains(secret), "{message}");
        }
    }

    assert!(error(false, ACCESS_CODE, AGENT_TOKEN).is_none());
    // Di development boleh kosong, tetapi nilai yang diisi tetap diperiksa.
    assert!(error(true, "", "").is_none());
    assert!(error(true, "short", "").is_some());
}

#[test]
fn auth_settings_trim_before_checking_length() {
    let error = |code: &str, token: &str| AuthSettings::new(false, code, token).err();

    // 11 dan 31 karakter tetap terlalu pendek walaupun ditambah spasi dan baris baru.
    let code = format!("  {}\r\n  ", "c".repeat(11));
    assert!(
        error(&code, AGENT_TOKEN)
            .unwrap()
            .contains("CASHIER_ACCESS_CODE")
    );
    let token = format!("\n{}   \n", "t".repeat(31));
    assert!(
        error(ACCESS_CODE, &token)
            .unwrap()
            .contains("AGENT_API_TOKEN")
    );
    assert!(error(" \r\n\t ", AGENT_TOKEN).unwrap().contains("required"));

    // Nilai yang sama tetap ketahuan walaupun spasinya berbeda.
    assert!(error(&format!(" {AGENT_TOKEN}\n"), AGENT_TOKEN).is_some());

    let padded = AuthSettings::new(
        false,
        &format!(" {ACCESS_CODE}\r\n"),
        &format!("\t{AGENT_TOKEN}\n"),
    )
    .unwrap_or_else(|message| panic!("{message}"));
    assert!(padded.cashier_code == Some(SecretHash::of(ACCESS_CODE)));
    assert!(padded.agent_token == Some(SecretHash::of(AGENT_TOKEN)));
}

#[derive(Clone, Default)]
struct LogBuffer(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for LogBuffer {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[sqlx::test]
async fn secrets_never_reach_logs_or_errors(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let logs = LogBuffer::default();
    let writer = logs.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_writer(move || writer.clone())
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);

    let wrong = "wrong-cashier-code";
    let customer = guest(&app).await;
    let barista = cashier(&app).await;
    let (session, _) = session_as(&app, &customer).await;
    let mut errors = login(&app, wrong).await.2.to_string();
    for token in [&customer, &barista, AGENT_TOKEN, wrong] {
        let uri = format!("{session}/close");
        let (_, _, body) = call(&app, "POST", &uri, Some(token), "", Value::Null).await;
        errors.push_str(&body.to_string());
    }

    // Kegagalan database juga tidak boleh mencetak token.
    sqlx::query("DROP TABLE auth_tokens")
        .execute(&pool)
        .await
        .unwrap();
    let (status, _, body) = login(&app, ACCESS_CODE).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    errors.push_str(&body.to_string());
    let (status, _, _) = call(&app, "GET", &session, Some(&customer), "", Value::Null).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    drop(guard);

    let logs = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert!(
        logs.contains("/api/v1/auth/cashier"),
        "log tidak tertangkap"
    );
    assert!(logs.contains("Internal server error"));
    for secret in [&customer, &barista, ACCESS_CODE, AGENT_TOKEN, wrong] {
        assert!(!logs.contains(secret), "rahasia muncul di log");
        assert!(!errors.contains(secret), "rahasia muncul di error");
    }
}

#[sqlx::test]
async fn full_flow_with_real_tokens_issues_ticket(pool: PgPool) {
    let app = app_with(&pool, false).await;
    let customer = guest(&app).await;
    let stranger = guest(&app).await;
    let barista = cashier(&app).await;
    let (session, id) = session_as(&app, &customer).await;

    // Pemeriksaan yang wajib dilakukan AI runtime sebelum memakai token agent.
    assert_eq!(status_of(&app, &session, &customer).await, StatusCode::OK);
    assert_eq!(
        status_of(&app, &session, &stranger).await,
        StatusCode::NOT_FOUND
    );

    let mut body = items(2);
    body["session_id"] = id;
    let (status, _, body) =
        call(&app, "POST", "/api/v1/orders", Some(AGENT_TOKEN), "o", body).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let order = format!(
        "/api/v1/orders/{}",
        body["data"]["order_id"].as_str().unwrap()
    );
    let approvals = format!("{order}/approvals");

    for decision in ["approved", "rejected"] {
        let request = json!({
            "order_version_id": body["data"]["order_version_id"], "decision": decision
        });
        let (status, _, _) = call(
            &app,
            "POST",
            &approvals,
            Some(AGENT_TOKEN),
            decision,
            request,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    let approve = json!({
        "order_version_id": body["data"]["order_version_id"], "decision": "approved"
    });
    for token in [&customer, &barista] {
        let (status, _, body) =
            call(&app, "POST", &approvals, Some(token), "a", approve.clone()).await;
        assert!(status.is_success(), "{body}");
    }

    let uri = format!("{order}/ticket");
    for token in [&customer, &barista, AGENT_TOKEN] {
        assert_eq!(status_of(&app, &uri, token).await, StatusCode::OK);
    }
    assert_eq!(
        status_of(&app, &uri, &stranger).await,
        StatusCode::NOT_FOUND
    );

    // Setelah session ditutup, agent kehilangan akses.
    let close = format!("{session}/close");
    let (status, _, _) = call(&app, "POST", &close, Some(&barista), "c", Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        status_of(&app, &session, AGENT_TOKEN).await,
        StatusCode::NOT_FOUND
    );
}
