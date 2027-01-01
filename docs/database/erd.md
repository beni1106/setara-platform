# SETARA Database Architecture

## 1. Database Overview

- Database: PostgreSQL 18.7
- Database access: Rust Core API using SQLx
- Primary key: UUID
- Monetary values: BIGINT (IDR)
- Flexible metadata: JSONB

## 2. Core Entities

| Entity | Responsibility |
|---|---|
| users | Customer, barista, admin, and AI Agent identities |
| products | Product catalog, price, and availability |
| orders | Main order identity and current status |
| order_versions | Immutable order revision history |
| order_items | Stable identity of each order item |
| order_version_items | Item snapshots for each version |
| order_approvals | Customer and barista approvals |
| order_events | Append-only activity history |
| order_tickets | Official confirmed order ticket |
| idempotency_keys | Duplicate request prevention |
| sessions | One counter conversation between customer, cashier, and AI Agent |
| session_messages | Append-only messages of a session |
| auth_tokens | Hashed guest and cashier tokens with expiry |

## 3. Entity Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ ORDERS : places
    USERS ||--o{ ORDERS : assigned_to
    PRODUCTS ||--o{ ORDER_VERSION_ITEMS : references

    ORDERS ||--o{ ORDER_VERSIONS : has
    ORDERS ||--o{ ORDER_ITEMS : identifies

    ORDER_VERSIONS ||--|{ ORDER_VERSION_ITEMS : contains
    ORDER_ITEMS ||--o{ ORDER_VERSION_ITEMS : snapshots

    ORDER_VERSIONS ||--o{ ORDER_APPROVALS : receives
    USERS ||--o{ ORDER_APPROVALS : approves

    ORDERS ||--o{ ORDER_EVENTS : records
    ORDER_VERSIONS ||--o{ ORDER_EVENTS : relates_to

    ORDERS ||--o| ORDER_TICKETS : generates
    ORDER_VERSIONS ||--o| ORDER_TICKETS : confirms

    USERS ||--o{ IDEMPOTENCY_KEYS : owns
    USERS ||--o{ AUTH_TOKENS : authenticates_with

    USERS ||--o{ SESSIONS : starts
    USERS |o--o{ SESSIONS : assigned_to
    SESSIONS ||--o{ SESSION_MESSAGES : contains
    USERS ||--o{ SESSION_MESSAGES : sends
    SESSIONS |o--o| ORDERS : produces
```

## 4. Database Table Specification

### 4.1 users

Stores application user identities.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| auth_subject | TEXT | Unique, Nullable |
| display_name | VARCHAR(150) | NOT NULL |
| role | VARCHAR(20) | CHECK: customer, barista, admin, ai_agent |
| is_active | BOOLEAN | DEFAULT TRUE |
| created_at | TIMESTAMPTZ | NOT NULL |
| updated_at | TIMESTAMPTZ | NOT NULL |

Each guest is a new `customer` row without personal data. Migration 0003 creates two service accounts:
`system:cashier` (shared by all cashier logins) and `system:agent`. They contain no secrets.

### 4.2 products

Stores the product catalog.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| sku | VARCHAR(50) | UNIQUE, NOT NULL |
| name | VARCHAR(150) | NOT NULL |
| description | TEXT | Nullable |
| price_idr | BIGINT | CHECK >= 0 |
| is_available | BOOLEAN | DEFAULT TRUE |
| created_at | TIMESTAMPTZ | NOT NULL |
| updated_at | TIMESTAMPTZ | NOT NULL |

Product prices must be validated by Core API before order confirmation.

### 4.3 orders

Stores the main order identity.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_number | VARCHAR(50) | UNIQUE, NOT NULL |
| customer_id | UUID | FK users |
| barista_id | UUID | FK users, Nullable |
| current_version_id | UUID | Nullable FK to order_versions(id, order_id) |
| session_id | UUID | UNIQUE, Nullable, composite FK (session_id, customer_id) to sessions |
| status | VARCHAR(30) | CHECK order statuses |
| created_at | TIMESTAMPTZ | NOT NULL |
| updated_at | TIMESTAMPTZ | NOT NULL |
| confirmed_at | TIMESTAMPTZ | Nullable |

The current version number identifies the latest active order revision.

The composite session FK guarantees that an order and its session have the same customer.
An order created by the AI Agent still belongs to that customer.

### 4.4 order_versions

Stores immutable order revisions.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_id | UUID | FK orders |
| version_number | INTEGER | NOT NULL |
| created_by_user_id | UUID | FK users, Nullable |
| created_by_type | VARCHAR(20) | NOT NULL |
| change_summary | TEXT | Nullable |
| total_amount_idr | BIGINT | CHECK >= 0 |
| requires_clarification | BOOLEAN | DEFAULT FALSE |
| created_at | TIMESTAMPTZ | NOT NULL |

Constraints:

- UNIQUE(order_id, version_number)
- UNIQUE(id, order_id)

Version records must not be overwritten.

### 4.5 order_items

Maintains stable order item identities.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_id | UUID | FK orders |
| created_at | TIMESTAMPTZ | NOT NULL |

Constraint:

- UNIQUE(id, order_id)

This table preserves the identity of an item across order revisions.

### 4.6 order_version_items

Stores item snapshots for each order version.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_id | UUID | NOT NULL |
| order_version_id | UUID | FK order_versions |
| order_item_id | UUID | FK order_items |
| product_id | UUID | FK products |
| product_name_snapshot | VARCHAR(150) | NOT NULL |
| quantity | INTEGER | CHECK > 0 |
| unit_price_idr | BIGINT | CHECK >= 0 |
| line_total_idr | BIGINT | CHECK >= 0 |
| customization | JSONB | DEFAULT {} |

Constraints:

- UNIQUE(order_version_id, order_item_id)
- Composite FK(order_version_id, order_id)
- Composite FK(order_item_id, order_id)

Product name and price snapshots must remain historically accurate even if the catalog changes.

### 4.7 order_approvals

Stores customer and barista approval decisions.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_id | UUID | NOT NULL |
| order_version_id | UUID | NOT NULL |
| approver_user_id | UUID | FK users |
| approver_role | VARCHAR(20) | customer or barista |
| decision | VARCHAR(20) | approved or rejected |
| created_at | TIMESTAMPTZ | NOT NULL |

Constraints:

- UNIQUE(order_version_id, approver_role)
- Composite FK(order_version_id, order_id)

The Core API must verify that the approving user is the actual customer or assigned barista.

### 4.8 order_events

Stores order activity and audit history.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_id | UUID | FK orders |
| order_version_id | UUID | Nullable |
| actor_user_id | UUID | Nullable |
| actor_type | VARCHAR(20) | NOT NULL |
| event_type | VARCHAR(100) | NOT NULL |
| payload | JSONB | DEFAULT {} |
| created_at | TIMESTAMPTZ | NOT NULL |

Order events are append-only.

Actors may include customer, barista, AI agent, system, and admin.

### 4.9 order_tickets

Stores official confirmed order tickets.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| order_id | UUID | UNIQUE, FK orders |
| order_version_id | UUID | NOT NULL |
| ticket_number | VARCHAR(50) | UNIQUE, NOT NULL |
| issued_at | TIMESTAMPTZ | NOT NULL |
| status | VARCHAR(20) | NOT NULL |

Constraints:

- UNIQUE(order_id)
- Composite FK(order_version_id, order_id)

Only one official ticket may exist for each order.

Ticket creation requires successful approval from both parties on the current version.

### 4.10 idempotency_keys

Prevents duplicate transaction execution.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| actor_user_id | UUID | FK users |
| operation | VARCHAR(100) | NOT NULL |
| idempotency_key | VARCHAR(255) | NOT NULL |
| request_hash | VARCHAR(64) | NOT NULL |
| response_status | SMALLINT | Nullable |
| response_body | JSONB | Nullable |
| resource_id | UUID | Nullable |
| created_at | TIMESTAMPTZ | NOT NULL |
| expires_at | TIMESTAMPTZ | NOT NULL |

Constraint:

- UNIQUE(actor_user_id, operation, idempotency_key)

The same key with a different request payload must be rejected.

### 4.11 sessions

Stores one counter conversation. Added in migration 0002.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| customer_id | UUID | FK users |
| barista_id | UUID | FK users, Nullable, differs from customer_id |
| status | VARCHAR(20) | CHECK: open, closed |
| last_message_seq | INTEGER | DEFAULT 0, CHECK >= 0 |
| created_at | TIMESTAMPTZ | NOT NULL |
| updated_at | TIMESTAMPTZ | NOT NULL |
| closed_at | TIMESTAMPTZ | Set only when status is closed |

Constraint:

- UNIQUE(id, customer_id)

The first cashier who acts is assigned to both the session and its order.

### 4.12 session_messages

Stores session messages. Added in migration 0002.

| Column | Type | Constraint |
|---|---|---|
| id | UUID | Primary Key |
| session_id | UUID | FK sessions |
| seq | INTEGER | CHECK > 0 |
| sender_user_id | UUID | FK users |
| sender_type | VARCHAR(20) | CHECK: customer, barista, ai_agent |
| message_type | VARCHAR(20) | CHECK: text, clarification |
| body | TEXT | 1 to 2000 characters |
| options | TEXT[] | DEFAULT {}, at most 10, no NULL entries |
| created_at | TIMESTAMPTZ | NOT NULL |

Constraint:

- UNIQUE(session_id, seq)

Messages are append-only. `seq` is assigned while the session row is locked, so polling by `seq`
cannot skip a message.

### 4.13 auth_tokens

Stores guest and cashier login tokens. Added in migration 0003.

| Column | Type | Constraint |
|---|---|---|
| token_hash | BYTEA | Primary Key, CHECK 32 bytes (SHA-256) |
| user_id | UUID | FK users, ON DELETE CASCADE |
| created_at | TIMESTAMPTZ | NOT NULL |
| expires_at | TIMESTAMPTZ | NOT NULL, CHECK > created_at |

The plain token is never stored. The role is read from users. Expired rows are removed whenever a new token is issued. The AI Agent token comes from the environment and is not stored here.

## 5. Database Constraints and Indexes

Important constraints:

1. Every primary key uses UUID.
2. Foreign keys preserve relational integrity.
3. Monetary values use BIGINT in IDR.
4. Quantity must be greater than zero.
5. Order versions must be unique per order.
6. An order can have at most one official ticket.
7. An approval can exist only once per role and version.
8. Idempotency keys must be unique within actor and operation scope.

Recommended indexes:

- orders(customer_id, created_at)
- orders(barista_id, status)
- order_versions(order_id, version_number)
- order_version_items(order_version_id)
- order_approvals(order_version_id)
- order_events(order_id, created_at)
- order_tickets(ticket_number)
- sessions(created_at) WHERE status = 'open'
- auth_tokens(expires_at)

## 6. Order State Machine

Initial states:

- draft
- needs_clarification
- pending_approval
- confirmed
- in_preparation
- ready
- completed
- cancelled

State transitions must be validated by Core API.

Cancelled and completed are terminal states.

Closing a session cancels its order unless the order is already confirmed. Clarification messages do not change the order status; only a rejection moves it to needs_clarification.

Creating a new version invalidates previous-version approvals for confirmation purposes without deleting historical approval records.

## 7. Approval and Ticket Transaction

The confirmation operation must:

1. Begin a PostgreSQL transaction.
2. Lock the session row (if any), then the order row, using SELECT FOR NO KEY UPDATE.
3. Read the current order version.
4. Verify customer approval for that version.
5. Verify barista approval for that version.
6. Verify order status eligibility.
7. Create one official ticket.
8. Update order status to confirmed.
9. Record an audit event.
10. Commit the transaction.

Every transaction that touches both must lock the session before the order to avoid deadlocks.

If any operation fails, roll back the transaction.

A unique constraint on order_tickets.order_id prevents duplicate tickets.

## 8. Architecture Principles

- PostgreSQL is the source of truth.
- Rust Core API owns business transaction validation.
- AI Agent cannot access PostgreSQL directly.
- Realtime only communicates relevant state changes.
- Historical order versions and audit events are preserved.
- Critical business invariants are enforced through database constraints and transactions.

## 9. Review Status

Draft: Initial architecture proposal.

Pending review with Backend Engineer before SQL migration implementation.
