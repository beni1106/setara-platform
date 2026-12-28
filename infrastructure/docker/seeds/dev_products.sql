INSERT INTO products (
    id,
    sku,
    name,
    description,
    price_idr,
    is_available
)
VALUES
(
    '10000000-0000-4000-8000-000000000001',
    'COF-001',
    'Americano',
    'Espresso with water',
    18000,
    TRUE
),
(
    '10000000-0000-4000-8000-000000000002',
    'COF-002',
    'Cafe Latte',
    'Espresso with steamed milk',
    25000,
    TRUE
),
(
    '10000000-0000-4000-8000-000000000003',
    'COF-003',
    'Cappuccino',
    'Espresso with steamed milk foam',
    27000,
    TRUE
),
(
    '10000000-0000-4000-8000-000000000004',
    'NON-001',
    'Chocolate',
    'Chocolate-based beverage',
    23000,
    TRUE
)
ON CONFLICT (sku) DO NOTHING;
