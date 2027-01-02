-- =========================================================
-- TOKEN LOGIN DAN AKUN LAYANAN
-- =========================================================

-- 1. AUTH TOKENS
-- Hanya hash SHA-256 yang disimpan. Role dibaca dari users.
CREATE TABLE auth_tokens (
    token_hash BYTEA PRIMARY KEY
        CHECK (octet_length(token_hash) = 32),

    user_id UUID NOT NULL REFERENCES users(id)
        ON DELETE CASCADE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,

    CHECK (expires_at > created_at)
);

CREATE INDEX idx_auth_tokens_expires_at
ON auth_tokens(expires_at);

-- 2. AKUN KASIR DAN AI AGENT
-- Tidak berisi rahasia. Kode dan token berasal dari environment variable.
INSERT INTO users (id, auth_subject, display_name, role)
VALUES
(
    '30000000-0000-4000-8000-000000000001',
    'system:cashier',
    'Kasir SETARA',
    'barista'
),
(
    '30000000-0000-4000-8000-000000000002',
    'system:agent',
    'SETARA AI Agent',
    'ai_agent'
);
