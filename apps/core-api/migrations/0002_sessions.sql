-- =========================================================
-- SESSION PERCAKAPAN DAN IDENTITAS AI AGENT
-- =========================================================

-- 1. ROLE AI AGENT
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('customer', 'barista', 'admin', 'ai_agent'));

-- 2. SESSIONS
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    customer_id UUID NOT NULL REFERENCES users(id)
        ON DELETE RESTRICT,

    barista_id UUID REFERENCES users(id)
        ON DELETE RESTRICT,

    status VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'closed')),

    -- Nomor pesan terakhir. Dinaikkan saat baris session dikunci.
    last_message_seq INTEGER NOT NULL DEFAULT 0
        CHECK (last_message_seq >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMPTZ,

    UNIQUE (id, customer_id),
    CHECK (barista_id IS NULL OR barista_id <> customer_id),
    CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);

-- 3. SESSION MESSAGES
CREATE TABLE session_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    session_id UUID NOT NULL REFERENCES sessions(id)
        ON DELETE RESTRICT,

    seq INTEGER NOT NULL CHECK (seq > 0),

    sender_user_id UUID NOT NULL REFERENCES users(id)
        ON DELETE RESTRICT,

    sender_type VARCHAR(20) NOT NULL
        CHECK (sender_type IN ('customer', 'barista', 'ai_agent')),

    message_type VARCHAR(20) NOT NULL
        CHECK (message_type IN ('text', 'clarification')),

    body TEXT NOT NULL
        CHECK (char_length(body) BETWEEN 1 AND 2000),

    -- Teks tombol jawaban cepat.
    options TEXT[] NOT NULL DEFAULT '{}'
        CHECK (cardinality(options) <= 10 AND array_position(options, NULL) IS NULL),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (session_id, seq)
);

CREATE TRIGGER trg_session_messages_immutable
BEFORE UPDATE OR DELETE ON session_messages
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_record_mutation();

-- 4. HUBUNGAN ORDER KE SESSION
-- UNIQUE: satu session maksimal satu order.
-- FK gabungan: pemilik order harus sama dengan pemilik session.
ALTER TABLE orders
    ADD COLUMN session_id UUID UNIQUE,
    ADD CONSTRAINT fk_orders_session
        FOREIGN KEY (session_id, customer_id)
        REFERENCES sessions(id, customer_id)
        ON DELETE RESTRICT;

-- 5. INDEX
CREATE INDEX idx_sessions_open
ON sessions(created_at)
WHERE status = 'open';
