INSERT INTO users (
    id,
    auth_subject,
    display_name,
    role
)
VALUES
(
    '20000000-0000-4000-8000-000000000001',
    'dev:customer',
    'SETARA Development Customer',
    'customer'
),
(
    '20000000-0000-4000-8000-000000000002',
    'dev:barista',
    'SETARA Development Barista',
    'barista'
),
(
    '20000000-0000-4000-8000-000000000003',
    'dev:agent',
    'SETARA Development AI Agent',
    'ai_agent'
)
ON CONFLICT (id) DO NOTHING;
