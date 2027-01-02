# Integrasi SETARA dengan Core API dan agent lokal

Buka `http://<IP-Wi-Fi-laptop>:3000/pelanggan` di HP dan [konsol kasir](http://localhost:3000/kasir) di laptop. Hubungkan keduanya ke Wi-Fi yang sama. Setelah pelanggan mengirim pesanan, cocokkan **kode sesi** di HP dengan pilihan **Sesi pelanggan** di konsol kasir. Pesan, draft, persetujuan dan tiket diperbarui dari Core API. Jika tab kasir dimuat ulang selama login yang sama, sesi pilihan dilanjutkan dari Core API.

## Konfigurasi lokal

Jalankan PostgreSQL, Core API di port 8081 dengan data pengembangan, lalu [AI Runtime](../ai-runtime/README.md) di port 3001 dengan `AI_PROVIDER=ollama` dan `OLLAMA_MODEL=qwen3:4b`. Samakan `AGENT_API_TOKEN` di root dan runtime, lalu isi `CASHIER_ACCESS_CODE` di root. Next.js meneruskan permintaan browser dari `/core` ke Core API di laptop.

Isi `apps/web/.env.local` dengan konfigurasi berikut.

```env
NEXT_PUBLIC_CORE_API_URL=/core
CORE_API_BASE_URL=http://127.0.0.1:8081
NEXT_PUBLIC_SETARA_AUTH_MODE=live
NEXT_PUBLIC_SETARA_CATALOG_MODE=live
NEXT_PUBLIC_SETARA_MODE=live
AI_RUNTIME_URL=http://127.0.0.1:3001
```

Dari root repo, instal dependensi dengan `npm.cmd ci --prefix apps/web`. Siapkan frontend di laptop dengan perintah berikut. Untuk URL pelanggan, ganti `<IP-Wi-Fi-laptop>` dengan alamat Wi-Fi dari `ipconfig`. Gunakan LAN tepercaya untuk demo HTTP dengan data uji. Core API, AI Runtime, dan Ollama cukup mendengarkan di loopback.

```powershell
npm.cmd run build --prefix apps/web
npm.cmd run start --prefix apps/web -- --hostname 0.0.0.0 --port 3000
```

## Uji revisi dan tiket

Jalankan `npm.cmd run test:ticket --prefix apps/web` dari root repo dengan Node.js 24. Playwright memakai dua profil browser terisolasi, satu dengan tampilan HP. Untuk memakai alamat Wi-Fi pada sisi pelanggan, set `PW_CUSTOMER_ORIGIN` ke URL frontend pada alamat tersebut. Tes memakai kode kasir dari root `.env`. Setiap skenario membuat pesanan dan tiket uji di database lokal. Tangkapan layar tersimpan di `apps/web/test-results/` sampai pengujian berikutnya.

1. Masuk sebagai kasir. Di layar pelanggan, ketik “Dua Americano”. Kasir memilih kode yang muncul pada layar pelanggan. Kedua kartu menampilkan v1 dengan total Rp36.000 pada katalog pengembangan.
2. Pilih **Bawa Pulang**. Core menyimpan v2. Satu pihak menyetujui versi ini.
3. Pelanggan mengetik “Ubah dari dua Americano jadi satu”. Kedua kartu menampilkan v3, satu Americano, Rp18.000, dan kedua persetujuan kembali menunggu.
4. Setujui v3 pada kedua layar. Setelah satu persetujuan, status masih `pending_approval`. Setelah dua persetujuan, kedua layar menampilkan nomor tiket yang sama dari Core. Tes mengulang skenario dengan urutan persetujuan terbalik.

Tes Playwright juga memutus koneksi saat perangkat lain menyimpan perubahan atau menyetujui pesanan. Setelah koneksi pulih, tes memastikan versi terbaru dan tiket yang sama tampil kembali.

Saat dua pelanggan memesan, konsol tetap pada sesi yang dipilih. Tes memeriksa bahwa balasan kasir hanya sampai ke sesi tersebut. Jika pelanggan menutup sesi setelah mengonfirmasi pembatalan, sesi keluar dari antrean dan kasir bisa memilih pelanggan lain.

## Batas integrasi

- Jalur yang diuji dimulai dari pesan teks pelanggan. Next.js meneruskan permintaan ke agent melalui `/api/agent/turns`. Core menyimpan sesi, pesan pelanggan, versi pesanan, persetujuan dan tiket.
- Pilihan layanan disimpan sebagai `customization.fulfillment_type` pada tiap item karena kontrak Core saat ini hanya menerima kustomisasi per item. Perubahan layanan membuat versi baru.
- Riwayat tampilan dan pengaturan stok di UI masih lokal. Harga modifier belum divalidasi Core.
