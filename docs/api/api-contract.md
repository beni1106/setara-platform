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
http://127.0.0.1:8080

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

## 6. Approval Rules

- Customer and barista must approve the same version.
- Approval must reference the current order version.
- Unauthorized approval must be rejected.
- Duplicate approval must be handled safely.
- Ticket generation requires both valid approvals.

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
- GET /health
- GET /ready
- GET /api-docs/openapi.json

Planned:
- Product endpoints
- Order endpoints
- Versioning endpoints
- Approval endpoints
- Ticket endpoints
- Clarification endpoints

Status: Initial API contract draft.
