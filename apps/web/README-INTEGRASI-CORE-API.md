# SETARA Frontend — Tahap 1 Core API

Paket ini menghubungkan hal yang sudah tersedia dan aman dipakai sekarang:

1. Guest authentication untuk Customer (`POST /api/v1/auth/guest`).
2. Cashier authentication (`POST /api/v1/auth/cashier`).
3. Product catalog (`GET /api/v1/products`).

Session, messaging, order, approval, ticket, dan AI Runtime tetap menggunakan alur mock/local pada tahap ini. Jangan menganggap transaksi sudah tersimpan di PostgreSQL.

## File dalam patch

- `src/services/setaraAuth.ts` — menyimpan token beserta expiry, reuse guest token, validasi token kasir.
- `src/services/setaraCoreCatalog.ts` — mengambil katalog Core API dan mempertahankan metadata UI dari seed berdasarkan nama produk.
- `src/context/SetaraSessionContext.tsx` — memuat katalog dari Core API ketika mode catalog live aktif.
- `src/app/pelanggan/page.tsx` — memastikan guest token tersedia ketika halaman customer dibuka.
- `src/components/CashierLoginView.tsx` — menggunakan auth mode terpisah dan validasi access code minimal 12 karakter sesuai backend.

## 1. Terapkan file

Ekstrak isi ZIP ke folder `apps/web` pada repository. Izinkan replace pada file yang sama. Jangan menimpa `package.json`, `package-lock.json`, atau konfigurasi project.

## 2. Frontend `apps/web/.env.local`

Isi konfigurasi lokal berikut:

```env
NEXT_PUBLIC_CORE_API_URL=http://127.0.0.1:8081
NEXT_PUBLIC_SETARA_AUTH_MODE=live
NEXT_PUBLIC_SETARA_CATALOG_MODE=live
NEXT_PUBLIC_SETARA_MODE=mock
```

`NEXT_PUBLIC_SETARA_MODE=mock` sengaja dipertahankan. Pada tahap ini hanya autentikasi dan katalog yang memakai Core API; alur session, AI, order, dan approval belum diaktifkan.

Jangan masukkan `AGENT_API_TOKEN`, password database, atau `CASHIER_ACCESS_CODE` ke `.env.local` Frontend. Jangan membuat variabel `NEXT_PUBLIC_*` untuk secret.

## 3. Backend root `.env`

Pastikan konfigurasi Backend lokal sudah tersedia. Untuk login kasir, `CASHIER_ACCESS_CODE` harus diset di root `.env` repository (bukan `.env.local` Frontend) dengan kode lokal yang minimal 12 karakter. Jangan commit file `.env` dan jangan bagikan isinya.

Pastikan `CORS_ALLOWED_ORIGIN=http://localhost:3000`. Konfigurasi default Backend sudah memakai origin ini. Backend default berjalan di `127.0.0.1:8081`.

## 4. Install dan jalankan

Dari `apps/web`:

```powershell
npm run lint
npm run build
npm run dev
```

Jalankan Core API dari terminal lain, dari root repository:

```powershell
docker compose -f infrastructure/docker/compose.yaml up -d
cd apps/core-api
cargo run
```

Setelah mengubah `.env.local`, restart `npm run dev` supaya Next.js membaca environment baru.

## 5. Pengujian

- `http://127.0.0.1:8081/health` harus mengembalikan status sehat.
- `http://127.0.0.1:8081/ready` harus menunjukkan database siap.
- Buka `http://localhost:3000/pelanggan`; aplikasi meminta guest token sekali lalu menyimpan token sampai mendekati expiry.
- Buka `http://localhost:3000/kasir`; login memakai access code dari root `.env` Backend.
- Toast pada Frontend menyatakan jumlah produk yang berhasil dimuat dari Core API.

Endpoint produk saat ini hanya mengembalikan data dasar. Kategori, gambar, alias, dan pilihan modifier yang cocok akan diperkaya dari seed UI berdasarkan nama yang cocok. Produk yang tidak cocok tetap ditampilkan dengan metadata fallback. Harga dasar dan ketersediaan diambil dari Backend.

## Batas tahap ini

- Tombol/fitur yang mengubah stok di UI masih lokal, sebab belum ada endpoint update product availability.
- Order, session, messaging, approval, dan ticket belum menggunakan Core API.
- Harga modifier belum dipercaya Backend; jangan mengklaim total pesanan final sudah tervalidasi sampai kontrak modifier disepakati dan diimplementasikan.
- AI Runtime belum termasuk paket ini.
