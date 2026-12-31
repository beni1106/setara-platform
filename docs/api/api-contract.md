# SETARA API Contract

## 1. Overview

- API: SETARA Core API
- Version: v1
- Protocol: HTTP
- Data format: JSON
- Documentation: OpenAPI 3.1
- Backend: Rust + Axum

## 2. Base URL

Development:
http://127.0.0.1:8081

API prefix:
/api/v1

## 3. Endpoints

### Products

GET /api/v1/products

GET /api/v1/products/{product_id}

### Orders

POST /api/v1/orders

GET /api/v1/orders/{order_id}

POST /api/v1/orders/{order_id}/versions

### Approvals

POST /api/v1/orders/{order_id}/approvals

### Tickets

GET /api/v1/orders/{order_id}/ticket

## 4. Request Rules

- All requests use JSON.
- Product prices are determined by Core API.
- Quantity must be greater than zero.
- User identity comes from authenticated context.
- State-changing requests require Idempotency-Key.
- AI Agent cannot directly access PostgreSQL.

## 5. Order Creation Example

POST /api/v1/orders

Headers:
- Content-Type: application/json
- Idempotency-Key: unique-request-key

Request:

{
  "items": [
    {
      "product_id": "UUID",
      "quantity": 2,
      "customization": {
        "sugar_level": "less_sugar",
        "ice_level": "normal"
      }
    }
  ]
}

Response:

{
  "data": {
    "order_id": "UUID",
    "order_version_id": "UUID",
    "version_number": 1,
    "status": "pending_approval",
    "total_amount_idr": 50000
  }
}

## Order Revision (sementara, menunggu kesepakatan tim)

POST /api/v1/orders/{order_id}/versions (header Idempotency-Key wajib)

{
  "expected_version": 1,
  "items": [
    { "order_item_id": "UUID (item lama)", "product_id": "UUID", "quantity": 3 },
    { "product_id": "UUID", "quantity": 1 }
  ],
  "change_summary": "opsional"
}

`items` adalah daftar lengkap versi baru. Semua item dihitung ulang dengan harga katalog saat ini.
Response 201 sama seperti Order Creation.

GET /api/v1/orders/{order_id} mengembalikan versi aktif beserta item.

Error body: { "code": "...", "message": "..." }. Kode: BAD_REQUEST (400), UNAUTHORIZED (401),
FORBIDDEN (403), ORDER_NOT_FOUND (404), VERSION_CONFLICT, ORDER_NOT_EDITABLE,
PRODUCT_UNAVAILABLE, IDEMPOTENCY_KEY_REUSED (409), VALIDATION_ERROR, UNKNOWN_PRODUCT (422).

Auth development: `Authorization: Bearer dev:customer` atau `Bearer dev:barista`
(hanya jika APP_ENV=development, perlu seed dev_users.sql).

## 6. Approval Rules (sementara, menunggu kesepakatan tim)

- Customer and cashier (role `barista`) must approve the same version.
- Approval must reference the current order version.
- Unauthorized approval must be rejected.
- Duplicate approval must be handled safely.
- Ticket generation requires both valid approvals.

POST /api/v1/orders/{order_id}/approvals (header Idempotency-Key wajib)

{ "order_version_id": "UUID", "decision": "approved" }

`decision`: `approved` atau `rejected`. Response 201:

{
  "data": {
    "order_id": "UUID",
    "order_version_id": "UUID",
    "decision": "approved",
    "order_status": "pending_approval"
  }
}

- Baru satu pihak setuju: `order_status` tetap `pending_approval`.
- Kedua pihak setuju: `order_status` menjadi `confirmed` dan satu tiket terbit.
- Salah satu menolak: `order_status` menjadi `needs_clarification`. Order harus direvisi,
  lalu versi baru membutuhkan approval dari kedua pihak.
- Kasir pertama yang memberi keputusan menjadi kasir order tersebut.
- Mengirim ulang keputusan yang sama untuk versi yang sama aman (201, tanpa data ganda).

Error 409: VERSION_CONFLICT (bukan versi aktif), APPROVAL_ALREADY_RECORDED (keputusan berbeda
sudah tercatat), ORDER_NOT_APPROVABLE (order tidak sedang menunggu approval).

GET /api/v1/orders/{order_id}/ticket

{
  "data": {
    "ticket_number": "TKT-...",
    "order_id": "UUID",
    "order_version_id": "UUID",
    "status": "issued",
    "issued_at": "2027-01-01T03:00:00Z"
  }
}

Error 404: TICKET_NOT_FOUND (tiket belum terbit), ORDER_NOT_FOUND.

## 7. Error Responses

Supported HTTP status codes:

- 400 Bad Request
- 401 Unauthorized
- 403 Forbidden
- 404 Not Found
- 409 Conflict
- 422 Unprocessable Entity
- 500 Internal Server Error
- 503 Service Unavailable

Error codes should remain stable across API versions.

## 8. Integration Responsibilities

Frontend:
- Consume REST API.
- Display current order state.
- Display clarification and approval interfaces.

Core Backend:
- Validate requests.
- Own all business transactions.
- Validate prices and availability.
- Manage order versions and approvals.
- Generate official tickets.

AI Runtime:
- Interpret customer intent.
- Generate structured order proposals.
- Request clarification when information is ambiguous.
- Call authorized Core API business tools.

## 9. Security

- Never trust user IDs supplied by request bodies.
- Validate authorization for every transaction.
- Never expose database credentials.
- Never give AI Agent direct database access.
- Use idempotency for transaction requests.

## 10. Current Implementation Status

Implemented:
- GET /health, /ready, /api-docs/openapi.json
- GET /api/v1/products, /api/v1/products/{product_id}
- POST /api/v1/orders
- GET /api/v1/orders/{order_id}
- POST /api/v1/orders/{order_id}/versions
- POST /api/v1/orders/{order_id}/approvals
- GET /api/v1/orders/{order_id}/ticket

Planned:
- Clarification endpoints

Status: Initial API contract draft.
