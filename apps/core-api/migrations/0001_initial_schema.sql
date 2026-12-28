-- =========================================================
-- SETARA INITIAL DATABASE SCHEMA
-- PostgreSQL 18
-- =========================================================

-- 1. USERS
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_subject TEXT UNIQUE,
    display_name VARCHAR(150) NOT NULL,
    role VARCHAR(20) NOT NULL
        CHECK (role IN ('customer', 'barista', 'admin')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. PRODUCTS
CREATE TABLE products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sku VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    price_idr BIGINT NOT NULL CHECK (price_idr >= 0),
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. ORDERS
CREATE TABLE orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_number VARCHAR(50) NOT NULL UNIQUE,

    customer_id UUID NOT NULL REFERENCES users(id)
        ON DELETE RESTRICT,

    barista_id UUID REFERENCES users(id)
        ON DELETE RESTRICT,

    current_version_id UUID,

    status VARCHAR(30) NOT NULL DEFAULT 'draft'
        CHECK (status IN (
            'draft',
            'needs_clarification',
            'pending_approval',
            'confirmed',
            'in_preparation',
            'ready',
            'completed',
            'cancelled'
        )),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    confirmed_at TIMESTAMPTZ,

    CHECK (barista_id IS NULL OR barista_id <> customer_id)
);

-- 4. ORDER VERSIONS
CREATE TABLE order_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL REFERENCES orders(id)
        ON DELETE RESTRICT,

    version_number INTEGER NOT NULL CHECK (version_number > 0),

    created_by_user_id UUID REFERENCES users(id)
        ON DELETE RESTRICT,

    created_by_type VARCHAR(20) NOT NULL
        CHECK (created_by_type IN (
            'customer', 'barista', 'ai_agent', 'system', 'admin'
        )),

    change_summary TEXT,

    total_amount_idr BIGINT NOT NULL
        CHECK (total_amount_idr >= 0),

    requires_clarification BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (order_id, version_number),
    UNIQUE (id, order_id)
);

-- The current version must belong to the same order.
ALTER TABLE orders
ADD CONSTRAINT fk_orders_current_version
FOREIGN KEY (current_version_id, id)
REFERENCES order_versions(id, order_id)
DEFERRABLE INITIALLY DEFERRED;

-- 5. ORDER ITEMS
CREATE TABLE order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL REFERENCES orders(id)
        ON DELETE RESTRICT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (id, order_id)
);

-- 6. ORDER VERSION ITEMS
CREATE TABLE order_version_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL,
    order_version_id UUID NOT NULL,
    order_item_id UUID NOT NULL,

    product_id UUID NOT NULL REFERENCES products(id)
        ON DELETE RESTRICT,

    product_name_snapshot VARCHAR(150) NOT NULL,

    quantity INTEGER NOT NULL CHECK (quantity > 0),

    unit_price_idr BIGINT NOT NULL
        CHECK (unit_price_idr >= 0),

    line_total_idr BIGINT NOT NULL
        CHECK (line_total_idr >= 0),

    customization JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(customization) = 'object'),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_version_items_version
        FOREIGN KEY (order_version_id, order_id)
        REFERENCES order_versions(id, order_id),

    CONSTRAINT fk_version_items_item
        FOREIGN KEY (order_item_id, order_id)
        REFERENCES order_items(id, order_id),

    UNIQUE (order_version_id, order_item_id),

    CHECK (
        line_total_idr = quantity::BIGINT * unit_price_idr
    )
);

-- 7. ORDER APPROVALS
CREATE TABLE order_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL,
    order_version_id UUID NOT NULL,

    approver_user_id UUID NOT NULL REFERENCES users(id)
        ON DELETE RESTRICT,

    approver_role VARCHAR(20) NOT NULL
        CHECK (approver_role IN ('customer', 'barista')),

    decision VARCHAR(20) NOT NULL
        CHECK (decision IN ('approved', 'rejected')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    FOREIGN KEY (order_version_id, order_id)
        REFERENCES order_versions(id, order_id),

    UNIQUE (order_version_id, approver_role)
);

-- 8. ORDER EVENTS
CREATE TABLE order_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL REFERENCES orders(id)
        ON DELETE RESTRICT,

    order_version_id UUID,

    actor_user_id UUID REFERENCES users(id)
        ON DELETE RESTRICT,

    actor_type VARCHAR(20) NOT NULL
        CHECK (actor_type IN (
            'customer', 'barista', 'ai_agent', 'system', 'admin'
        )),

    event_type VARCHAR(100) NOT NULL,

    payload JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    FOREIGN KEY (order_version_id, order_id)
        REFERENCES order_versions(id, order_id)
);

-- 9. ORDER TICKETS
CREATE TABLE order_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL UNIQUE REFERENCES orders(id)
        ON DELETE RESTRICT,

    order_version_id UUID NOT NULL,

    ticket_number VARCHAR(50) NOT NULL UNIQUE,

    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    status VARCHAR(20) NOT NULL DEFAULT 'issued'
        CHECK (status IN (
            'issued',
            'in_preparation',
            'ready',
            'completed',
            'cancelled'
        )),

    FOREIGN KEY (order_version_id, order_id)
        REFERENCES order_versions(id, order_id)
);

-- 10. IDEMPOTENCY KEYS
CREATE TABLE idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    actor_user_id UUID NOT NULL REFERENCES users(id)
        ON DELETE RESTRICT,

    operation VARCHAR(100) NOT NULL,

    idempotency_key VARCHAR(255) NOT NULL,

    request_hash VARCHAR(64) NOT NULL,

    response_status SMALLINT,
    response_body JSONB,
    resource_id UUID,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,

    UNIQUE (actor_user_id, operation, idempotency_key),

    CHECK (expires_at > created_at),

    CHECK (
        request_hash ~ '^[0-9a-f]{64}$'
    ),

    CHECK (
        response_status IS NULL
        OR response_status BETWEEN 100 AND 599
    )
);

-- =========================================================
-- INDEXES
-- =========================================================

CREATE INDEX idx_orders_customer_created
ON orders(customer_id, created_at DESC);

CREATE INDEX idx_orders_barista_status
ON orders(barista_id, status);

CREATE INDEX idx_order_version_items_version
ON order_version_items(order_version_id);

CREATE INDEX idx_order_approvals_version
ON order_approvals(order_version_id);

CREATE INDEX idx_order_events_order_created
ON order_events(order_id, created_at DESC);

CREATE INDEX idx_idempotency_expires
ON idempotency_keys(expires_at);

CREATE INDEX idx_products_available
ON products(is_available);

-- =========================================================
-- IMMUTABILITY PROTECTION
-- =========================================================

CREATE FUNCTION prevent_immutable_record_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION
        'Records in table % cannot be updated or deleted',
        TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER trg_order_versions_immutable
BEFORE UPDATE OR DELETE ON order_versions
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_record_mutation();

CREATE TRIGGER trg_order_version_items_immutable
BEFORE UPDATE OR DELETE ON order_version_items
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_record_mutation();

CREATE TRIGGER trg_order_approvals_immutable
BEFORE UPDATE OR DELETE ON order_approvals
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_record_mutation();

CREATE TRIGGER trg_order_events_immutable
BEFORE UPDATE OR DELETE ON order_events
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_record_mutation();
