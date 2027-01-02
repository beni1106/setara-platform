# SETARA Platform

SETARA adalah platform komunikasi berbasis AI Agent untuk kasir Tuli di bisnis F&B. Tujuannya membantu kasir Tuli dan pelanggan menyepakati pesanan yang sama sebelum pesanan dibuat.

Pesanan baru menjadi tiket setelah pelanggan dan kasir menyetujui versi pesanan yang sama. AI Agent boleh membantu menyusun pesanan, tetapi tidak bisa memberi persetujuan.

## Status Fitur

- Core API menyimpan katalog, percakapan, versi pesanan, persetujuan, dan tiket di PostgreSQL. Harga diambil dari katalog Core API.
- AI Runtime memakai Qwen3 4B melalui Ollama. Alur lokal yang diuji mencakup pencarian katalog, klarifikasi jumlah atau nama item, konfirmasi salah ketik, pembuatan draft beberapa menu, dan revisi jumlah pada satu item. Katalog simulasi menguji bahwa pesanan baru dengan menu habis menunggu pilihan pengganti.
- Frontend pelanggan dan kasir memakai Core API untuk menyelaraskan sesi, versi draft, persetujuan, dan tiket. Tes Playwright menjalankan profil browser terpisah, simulasi putus koneksi, pemulihan setelah reload kasir, dan antrean dua pelanggan.
- Pengujian dari HP fisik, uji model dengan contoh menu yang lebih beragam, dan integrasi OpenAI langsung masih tertunda. Akun kasir perorangan, sinkronisasi stok dan penetapan harga modifier masih perlu dikerjakan.

## Teknologi

| Bagian | Teknologi | Versi |
|---|---|---|
| Backend | Rust (edition 2024) | 1.101.0 |
| | Axum | 0.8.9 |
| | Tokio | 1.55.1 |
| | SQLx | 0.9.1 |
| | Serde | 1.0.230 |
| | Utoipa (OpenAPI) | 6.0.0 |
| Frontend | Node.js | 24 |
| | Next.js | 16.5.3 |
| | React | 19.3.1 |
| | Tailwind CSS | 4.3.3 |
| | TypeScript | 5.9.3 |
| Database | PostgreSQL | 18.7 |
| Infrastruktur | Docker Compose, GitHub Actions | - |

## Struktur Folder

```text
.github/
  workflows/        CI GitHub Actions
apps/
  core-api/         Backend Rust
    migrations/     Skema database
    src/            Kode API dan test
  web/              Frontend Next.js
  ai-runtime/       Agent pesanan dengan Ollama atau OpenAI
docs/
  api/              Kontrak API
  database/         ERD
infrastructure/
  docker/           Docker Compose untuk PostgreSQL
    seeds/          Data awal untuk development
.env.example        Contoh konfigurasi
CONTRIBUTING.md     Aturan kontribusi
```

## Yang Harus Dipasang

**Semua sistem operasi**

- Git
- Rust 1.101.0 lewat [rustup](https://rustup.rs)
- Node.js 24 (sudah termasuk npm)
- Docker dengan Docker Compose

**Khusus Windows**

- Visual Studio Build Tools dengan workload **Desktop development with C++**. Rust membutuhkannya untuk kompilasi.
- Docker Desktop

Setelah rustup terpasang, pasang versi Rust yang sama dengan CI:

```sh
rustup toolchain install 1.101.0 --component rustfmt,clippy
rustup default 1.101.0
```

## Cara Menjalankan

Ikuti urutannya. Seed harus dimasukkan **setelah** Core API jalan, karena tabel baru dibuat oleh migration saat Core API pertama kali dinyalakan.

Kecuali disebutkan lain, jalankan perintah dari folder utama repo. Di Linux, tambahkan `sudo` di depan `docker` kalau user kamu belum masuk grup `docker`.

### 1. Clone repo

```sh
git clone https://github.com/beni1106/setara-platform.git
cd setara-platform
git switch develop
```

### 2. Salin `.env`

PowerShell:

```powershell
Copy-Item .env.example .env
```

Linux/macOS:

```bash
cp .env.example .env
```

Buka `.env`, lalu ganti nilai `POSTGRES_PASSWORD` **sebelum** lanjut ke langkah 3. Jangan commit file ini.

### 3. Nyalakan PostgreSQL

```sh
docker compose -f infrastructure/docker/compose.yaml up -d
docker compose -f infrastructure/docker/compose.yaml ps
```

Lanjut setelah statusnya `healthy`.

### 4. Jalankan Core API

```sh
cd apps/core-api
cargo run
```

Tunggu sampai muncul `SETARA Core API is running`. Biarkan terminal ini terbuka.

### 5. Masukkan data seed

Buka terminal baru di folder utama repo. Kalau `POSTGRES_USER` atau `POSTGRES_DB` di `.env` kamu ubah, sesuaikan nilai `-U` dan `-d`.

PowerShell (tanda `<` tidak didukung, jadi pakai `Get-Content -Raw`):

```powershell
Get-Content -Raw infrastructure/docker/seeds/dev_users.sql | docker compose -f infrastructure/docker/compose.yaml exec -T postgres psql -U setara_admin -d setara_dev
Get-Content -Raw infrastructure/docker/seeds/dev_products.sql | docker compose -f infrastructure/docker/compose.yaml exec -T postgres psql -U setara_admin -d setara_dev
```

Linux/macOS:

```bash
docker compose -f infrastructure/docker/compose.yaml exec -T postgres psql -U setara_admin -d setara_dev < infrastructure/docker/seeds/dev_users.sql
docker compose -f infrastructure/docker/compose.yaml exec -T postgres psql -U setara_admin -d setara_dev < infrastructure/docker/seeds/dev_products.sql
```

Seed aman dijalankan ulang, karena data yang sudah ada akan dilewati.

### 6. Jalankan AI Runtime dan frontend

Untuk alur pesanan langsung, ikuti [panduan AI Runtime](apps/ai-runtime/README.md) dan [panduan integrasi frontend](apps/web/README-INTEGRASI-CORE-API.md). Samakan token agent di Core API dan runtime. Frontend mendengarkan di port 3000, sedangkan runtime memakai port 3001.

Di terminal baru, dari folder utama repo:

```sh
cd apps/web
npm ci
npm run dev
```

### Alamat development

| Layanan | URL |
|---|---|
| Frontend | http://localhost:3000 |
| Core API | http://127.0.0.1:8081 |
| Cek API | http://127.0.0.1:8081/health |
| Cek API dan database | http://127.0.0.1:8081/ready |
| OpenAPI (JSON) | http://127.0.0.1:8081/api-docs/openapi.json |

## Environment Variable

| Variabel | Nilai di `.env.example` | Fungsi |
|---|---|---|
| `POSTGRES_DB` | `setara_dev` | Nama database |
| `POSTGRES_USER` | `setara_admin` | User database |
| `POSTGRES_PASSWORD` | placeholder, wajib diganti | Password database |
| `POSTGRES_HOST` | `127.0.0.1` | Alamat database yang dihubungi Core API |
| `POSTGRES_PORT` | `5432` | Port database yang dihubungi Core API |
| `APP_HOST` | `127.0.0.1` | Alamat Core API |
| `APP_PORT` | `8081` | Port Core API |
| `APP_ENV` | `development` | Auth development hanya aktif kalau nilainya `development` |
| `CASHIER_ACCESS_CODE` | kosong | Kode yang ditukar kasir dengan token. Panjangnya 12-200 karakter |
| `AGENT_API_TOKEN` | kosong | Token rahasia AI Agent, minimal 32 karakter. Hanya untuk server, jangan dipakai di frontend |
| `CORS_ALLOWED_ORIGIN` | `http://localhost:3000` | Alamat frontend yang boleh memanggil API dari browser |
| `RUST_LOG` | `setara_core_api=debug,tower_http=info` | Tingkat detail log |

`CASHIER_ACCESS_CODE` dan `AGENT_API_TOKEN` boleh kosong di development. Di mode lain, Core API menolak start kalau salah satunya kosong, terlalu pendek, atau nilainya sama. Pakai huruf dan angka acak supaya tidak bentrok dengan format `.env`.

## Endpoint

| Method | Path | Fungsi | Akses |
|---|---|---|---|
| GET | `/health` | Cek API hidup | Publik |
| GET | `/ready` | Cek API dan koneksi database | Publik |
| GET | `/api-docs/openapi.json` | Dokumen OpenAPI | Publik |
| POST | `/api/v1/auth/guest` | Buat identitas tamu dan token | Publik |
| POST | `/api/v1/auth/cashier` | Tukar kode akses kasir dengan token | Publik, butuh kode kasir |
| GET | `/api/v1/products` | Daftar produk | Publik |
| GET | `/api/v1/products/{product_id}` | Detail produk | Publik |
| POST | `/api/v1/orders` | Buat pesanan | Pelanggan, AI Agent |
| GET | `/api/v1/orders/{order_id}` | Lihat pesanan | Pelanggan, kasir, AI Agent |
| POST | `/api/v1/orders/{order_id}/versions` | Revisi pesanan | Pelanggan, kasir, AI Agent |
| POST | `/api/v1/orders/{order_id}/approvals` | Setujui atau tolak pesanan | Pelanggan, kasir |
| GET | `/api/v1/orders/{order_id}/ticket` | Lihat tiket | Pelanggan, kasir, AI Agent |
| POST | `/api/v1/sessions` | Buka session | Pelanggan |
| GET | `/api/v1/sessions` | Daftar session | Kasir |
| GET | `/api/v1/sessions/{session_id}` | Lihat session dan pesannya | Pelanggan, kasir, AI Agent |
| POST | `/api/v1/sessions/{session_id}/messages` | Kirim pesan | Pelanggan, kasir, AI Agent |
| POST | `/api/v1/sessions/{session_id}/close` | Tutup session | Pelanggan, kasir |

Batas akses tiap role:

- **Pelanggan:** hanya data miliknya sendiri.
- **Kasir:** data yang ditugaskan kepadanya, atau yang belum punya kasir selama session-nya belum ditutup.
- **AI Agent:** hanya data di session yang masih terbuka.

Semua request `POST` ke pesanan dan session wajib memakai header `Idempotency-Key`. Format request, response, dan error ada di [kontrak API](docs/api/api-contract.md).

## Auth

Endpoint pesanan dan session membutuhkan header `Authorization: Bearer <token>`.

| Role | Cara mendapat token | Masa berlaku |
|---|---|---|
| Pelanggan | `POST /api/v1/auth/guest` | 24 jam |
| Kasir | `POST /api/v1/auth/cashier` dengan kode akses | 12 jam |
| AI Agent | Nilai `AGENT_API_TOKEN`, hanya di server | Sampai nilainya diganti |

Aturan pemakaian token untuk frontend dan AI runtime ada di [kontrak API](docs/api/api-contract.md#auth).

### Token development

Untuk development, ada token siap pakai. Token ini baru bisa dipakai setelah `dev_users.sql` dimasukkan.

| Token | Role |
|---|---|
| `dev:customer` | Pelanggan |
| `dev:barista` | Kasir (di database bernama `barista`) |
| `dev:agent` | AI Agent (`ai_agent`) |

Contoh melihat daftar session sebagai kasir:

```powershell
Invoke-RestMethod http://127.0.0.1:8081/api/v1/sessions -Headers @{ Authorization = "Bearer dev:barista" }
```

```bash
curl http://127.0.0.1:8081/api/v1/sessions -H "Authorization: Bearer dev:barista"
```

> **Ini bukan auth production.** Siapa pun yang tahu token ini bisa memakainya. Token hanya aktif saat `APP_ENV=development`. Di mode lain, token `dev:*` selalu ditolak dengan 401.

## Menjalankan Test

Test backend membutuhkan PostgreSQL yang menyala dan `DATABASE_URL`. Tiap test memakai database sementara sendiri, jadi data development kamu tidak berubah.

Ganti `<password>` dengan password di `.env`. Karakter khusus seperti `@`, `#`, atau `/` harus ditulis dalam bentuk URL encoding, misalnya `@` menjadi `%40`.

PowerShell:

```powershell
cd apps/core-api
$env:DATABASE_URL = "postgres://setara_admin:<password>@127.0.0.1:5432/setara_dev"
cargo test --locked --all-targets
```

Linux/macOS:

```bash
cd apps/core-api
export DATABASE_URL='postgres://setara_admin:<password>@127.0.0.1:5432/setara_dev'
cargo test --locked --all-targets
```

Pemeriksaan lain yang dijalankan CI untuk backend, dari `apps/core-api`:

```sh
cargo fmt -- --check
cargo check --locked
cargo clippy --locked --all-targets -- -D warnings -A dead_code
```

Untuk frontend, dari `apps/web`:

```sh
npm ci
npm run lint
npm run build
```

## Masalah Umum

**Port sudah terpakai**

- Port 8081: matikan Core API lain yang masih jalan, atau ganti `APP_PORT` di `.env`.
- Port 5432: biasanya ada PostgreSQL lain di komputermu. Matikan dulu. Mengganti `POSTGRES_PORT` saja tidak cukup, karena port Docker ditulis langsung di `compose.yaml`.

Cari proses yang memakai port:

```powershell
Get-NetTCPConnection -LocalPort 8081 -State Listen | Select-Object OwningProcess
```

```bash
lsof -i :8081
```

**Docker belum jalan**

Pesannya biasanya `failed to connect to the docker API` atau `Cannot connect to the Docker daemon`. Buka Docker Desktop dan tunggu sampai siap, atau jalankan `sudo systemctl start docker` di Linux.

**Seed gagal: `relation "users" does not exist`**

Tabelnya belum dibuat. Jalankan Core API sampai muncul `SETARA Core API is running`, lalu ulangi seed.

**Password database ditolak**

PostgreSQL hanya membaca `POSTGRES_PASSWORD` saat database pertama kali dibuat. Kalau password di `.env` diganti setelah itu, password di database tetap yang lama.

Solusinya, kembalikan `POSTGRES_PASSWORD` di `.env` ke nilai lama.

Kalau lupa password lamanya dan data lokalnya tidak dibutuhkan, hapus volume database:

> **PERINGATAN:** perintah ini menghapus **semua data database lokal** secara permanen dan tidak bisa dibatalkan.

```sh
docker compose -f infrastructure/docker/compose.yaml down -v
```

Setelah itu, isi password baru di `.env`, lalu ulangi setup dari [langkah 3](#3-nyalakan-postgresql).

## Kontribusi

Baca [CONTRIBUTING.md](CONTRIBUTING.md) untuk aturan branch, commit, dan pull request. Semua pull request menuju `develop`.

## Tim

- Repan: DevOps & System Architect
- Reza: Backend Engineer
- Nopal: AI Agent Engineer
- Esak: Frontend Engineer
