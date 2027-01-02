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

### Auth

POST /api/v1/auth/guest

POST /api/v1/auth/cashier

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

### Sessions

POST /api/v1/sessions

GET /api/v1/sessions

GET /api/v1/sessions/{session_id}

POST /api/v1/sessions/{session_id}/messages

POST /api/v1/sessions/{session_id}/close

## 4. Request Rules

- All requests use JSON.
- Product prices are determined by Core API.
- Quantity must be greater than zero.
- User identity comes from authenticated context.
- State-changing requests require Idempotency-Key, except the auth endpoints.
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

## Auth

Semua endpoint order dan session memakai header `Authorization: Bearer <token>`. Token salah,
kedaluwarsa, atau tidak ada: UNAUTHORIZED (401).

| Role | Cara mendapat token | Masa berlaku |
|---|---|---|
| Customer (tamu) | POST /api/v1/auth/guest | 24 jam |
| Kasir (`barista`) | POST /api/v1/auth/cashier | 12 jam |
| AI Agent | `AGENT_API_TOKEN` dari environment server | Sampai nilainya diganti |

Endpoint auth tidak memakai Idempotency-Key, karena isi respons idempotency disimpan di database
dan token asli akan ikut tersimpan. Database hanya menyimpan hash token. Jika respons hilang,
minta token baru.

### Token tamu

POST /api/v1/auth/guest (tanpa body). Setiap panggilan membuat customer baru. Response 201:

{
  "data": {
    "token": "TOKEN_ACAK",
    "token_type": "Bearer",
    "role": "customer",
    "expires_at": "2027-01-02T06:45:00Z"
  }
}

### Token kasir

POST /api/v1/auth/cashier

{ "access_code": "KODE_KASIR" }

Response 200 sama seperti token tamu, dengan `role` berisi `barista`. Semua login kasir memakai satu
akun yang sama, jadi session lama tetap terbaca setelah login ulang.

| Kondisi | Status | Kode |
|---|---|---|
| Body bukan JSON yang sesuai | 400 | BAD_REQUEST |
| Kode salah | 401 | INVALID_ACCESS_CODE |
| `access_code` kosong atau lebih dari 200 karakter | 422 | VALIDATION_ERROR |
| Batas percobaan tercapai | 429 | TOO_MANY_ATTEMPTS |

Batasnya 10 kode salah per 5 menit untuk login kasir, dan 30 tamu baru per menit. Batas ini berlaku
untuk seluruh API, bukan per perangkat. Header `Retry-After` berisi jumlah detik sampai boleh mencoba
lagi. Selama dibatasi, kode kasir yang benar pun ditolak, tetapi token yang sudah ada tetap jalan.

### Aturan untuk frontend

- Simpan token tamu dan pakai lagi selama belum kedaluwarsa. Jangan meminta tamu baru di setiap
  halaman.
- Jika halaman customer mendapat 401, minta token tamu baru lalu mulai session baru. Tamu baru adalah
  customer lain, jadi **tidak bisa membuka session atau order lama**.
- Jika halaman kasir mendapat 401 UNAUTHORIZED, minta kasir memasukkan kode lagi.
- Saat memanggil AI runtime, kirim `session_id` beserta token customer.
- `AGENT_API_TOKEN` **tidak boleh ada di frontend**: tidak di kode, tidak di variabel
  `NEXT_PUBLIC_*`, dan tidak di respons ke browser.

### Aturan untuk AI runtime

Token agent bisa membuka semua session yang masih terbuka. Karena itu, setiap permintaan dari
frontend **wajib** diperiksa dulu:

1. Terima `session_id` dan token customer dari frontend.
2. Panggil GET /api/v1/sessions/{session_id} dengan **token customer itu**, bukan token agent.
3. Lanjut hanya jika hasilnya 200. Selain itu, tolak permintaannya.
4. Setelah lolos, pakai `AGENT_API_TOKEN` dan hanya untuk `session_id` yang sama.

Tanpa pemeriksaan ini, orang lain bisa memakai AI Agent untuk membuka session yang bukan miliknya.
`session_id` harus berasal dari langkah 1, bukan dari isi percakapan atau hasil model.
Token customer dan token agent tidak boleh masuk ke prompt atau log.

### Token development

`Bearer dev:customer`, `Bearer dev:barista`, dan `Bearer dev:agent` hanya aktif jika
APP_ENV=development dan membutuhkan seed dev_users.sql. Jalankan API sekali sebelum seed, karena role
agent dibuat oleh migration 0002.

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

Cara mendapat token dijelaskan di bagian Auth.

`session_id` pada Order Creation wajib untuk AI Agent dan opsional untuk customer. Order di dalam
session selalu milik customer session itu, dan satu session maksimal punya satu order.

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

## Sessions (sementara, menunggu kesepakatan tim)

Satu session mewakili satu percakapan di konter. Frontend membuat session, lalu mengirim
`session_id` ke AI Agent.

POST /api/v1/sessions (customer, header Idempotency-Key wajib, tanpa body). Response 201:

{
  "data": {
    "session_id": "UUID",
    "status": "open",
    "cashier_assigned": false,
    "last_message_seq": 0,
    "created_at": "2027-01-01T03:00:00Z",
    "closed_at": null
  }
}

GET /api/v1/sessions (kasir): maksimal 100 session terbuka yang belum punya kasir atau miliknya,
urut dari yang terlama. `data` berisi daftar objek seperti di atas.
`GET /api/v1/sessions?queue=true` menampilkan sesi yang sudah berisi pesan atau draft dan masih perlu dilayani, dengan sesi terbaru di awal. Sesi dengan tiket yang sudah terbit keluar dari antrean.

POST /api/v1/sessions/{session_id}/messages (header Idempotency-Key wajib)

{ "type": "clarification", "body": "Es-nya normal atau sedikit?", "options": ["Normal", "Sedikit"] }

- `type`: `text` atau `clarification`. Klarifikasi tidak mengubah status order.
- `body`: 1-2000 karakter setelah spasi di awal dan akhir dihapus.
- `options` (opsional): teks tombol jawaban cepat. Maksimal 10, masing-masing 1-100 karakter
  setelah spasi di awal dan akhir dihapus, dan tidak boleh ada yang sama.

Response 201 berisi `message_id`, `seq`, `sender_type` (`customer`, `barista`, `ai_agent`),
`type`, `body`, `options`, dan `created_at`.

GET /api/v1/sessions/{session_id}?after=12 (polling, disarankan tiap 2 detik)

{
  "data": {
    "session": { "session_id": "UUID", "status": "open", "last_message_seq": 13, "...": "..." },
    "viewer_role": "barista",
    "order": {
      "order_id": "UUID",
      "order_version_id": "UUID",
      "version_number": 1,
      "status": "pending_approval",
      "total_amount_idr": 25000,
      "customer_approved": false,
      "barista_approved": true
    },
    "messages": [ { "seq": 13, "...": "..." } ]
  }
}

- `order` bernilai null jika belum ada order. Ambil detail item lewat GET /orders/{order_id}
  saat `version_number` berubah.
- `viewer_role` menunjukkan peran token yang membaca sesi. AI Runtime hanya memproses pesan atas nama pemanggil dengan peran `customer`.
- `customer_approved` dan `barista_approved` hanya berlaku pada `order_version_id` saat ini.
  Ambil tiket dari `GET /api/v1/orders/{order_id}/ticket` setelah status menjadi `confirmed`.
- `messages` berisi maksimal 100 pesan dengan `seq` lebih besar dari `after`. Untuk polling
  berikutnya, kirim `seq` terbesar yang sudah diterima di `messages`, bukan `last_message_seq`.

POST /api/v1/sessions/{session_id}/close (header Idempotency-Key wajib, tanpa body). Response 200
berisi objek session. **Order yang belum `confirmed` ikut dibatalkan (`cancelled`)**, dan session
tidak bisa dibuka lagi. Frontend perlu meminta konfirmasi pengguna lebih dulu.

Hak akses:

| Aksi | Customer | Kasir | AI Agent |
|---|---|---|---|
| Buat session | Ya | 403 | 403 |
| Daftar session | 403 | Ya | 403 |
| Baca session, kirim pesan | Miliknya | Belum punya kasir atau miliknya | Session terbuka |
| Tutup session | Miliknya | Belum punya kasir atau miliknya | 403 |
| Buat order | Ya | 403 | Wajib `session_id` |
| Baca order dan tiket, revisi order | Miliknya | Belum punya kasir atau miliknya | Order di session terbuka |
| Approve atau reject | Miliknya | Belum punya kasir atau miliknya | Selalu 403 |

- Kasir pertama yang mengirim pesan, merevisi, memberi keputusan, atau menutup session menjadi
  kasir untuk session dan ordernya. Membaca saja tidak dihitung.
- Di luar hak akses: SESSION_NOT_FOUND atau ORDER_NOT_FOUND (404).
- Mengubah apa pun di session tertutup: SESSION_CLOSED (409).
- Membaca session tertutup beserta order dan tiketnya: hanya customer pemiliknya dan kasir yang
  ditetapkan. Jika session ditutup tanpa pernah punya kasir, hanya customer pemiliknya yang bisa
  membaca. Kasir lain dan AI Agent mendapat 404.
- Order tanpa session yang belum punya kasir tetap bisa dibaca semua kasir.
- Order kedua di session yang sama: SESSION_HAS_ORDER (409).

## 7. Error Responses

Supported HTTP status codes:

- 400 Bad Request
- 401 Unauthorized
- 403 Forbidden
- 404 Not Found
- 409 Conflict
- 422 Unprocessable Entity
- 429 Too Many Requests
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
- Never expose AGENT_API_TOKEN to the browser.
- Never log access codes or tokens.
- Serve the API over HTTPS outside local development.

## 10. Current Implementation Status

Implemented:
- GET /health, /ready, /api-docs/openapi.json
- POST /api/v1/auth/guest, POST /api/v1/auth/cashier
- GET /api/v1/products, /api/v1/products/{product_id}
- POST /api/v1/orders
- GET /api/v1/orders/{order_id}
- POST /api/v1/orders/{order_id}/versions
- POST /api/v1/orders/{order_id}/approvals
- GET /api/v1/orders/{order_id}/ticket
- POST /api/v1/sessions, GET /api/v1/sessions
- GET /api/v1/sessions/{session_id}
- POST /api/v1/sessions/{session_id}/messages
- POST /api/v1/sessions/{session_id}/close

Planned:
- Individual cashier accounts

Status: Initial API contract draft.
