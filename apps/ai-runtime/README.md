# SETARA AI Runtime

AI Runtime memahami pesanan dari teks pelanggan atau hasil transkripsi. Runtime mencari menu, menanyakan detail yang belum jelas, dan membuat atau merevisi draft melalui Rust Core API. Core API menetapkan harga dan menerbitkan tiket setelah persetujuan pelanggan dan kasir.

## Menjalankan di Windows

Dari root repo, buka PowerShell dan jalankan:

```powershell
Set-Location .\apps\ai-runtime
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
npm.cmd ci
npm.cmd run dev
```

Gunakan Node.js 24. Salin `.env.example` hanya saat `.env` belum ada. Isi `AGENT_API_TOKEN` dengan nilai rahasia lokal yang sama seperti pada Core API. Simpan kredensial di server. Core API default di `http://127.0.0.1:8081` dan AI Runtime di `http://127.0.0.1:3001`.

Dengan `AI_PROVIDER=ollama`, jalankan Ollama lokal dan pastikan `ollama list` menampilkan model `qwen3:4b`. Runtime memanggil Ollama di `http://127.0.0.1:11434` dan menerima tool calls serta JSON keputusan. Jika menjalankan Ollama dari direktori model yang dikelola sendiri, gunakan `OLLAMA_NOPRUNE=true` agar blob lokal tetap disimpan saat indeks model belum tersedia.

Setelah tim punya akses API OpenAI, isi `OPENAI_API_KEY`, ubah `AI_PROVIDER=openai`, dan restart AI Runtime. `OPENAI_MODEL` defaultnya `gpt-5.4-mini`.

Dari terminal PowerShell lain:

```powershell
Invoke-RestMethod http://127.0.0.1:3001/health
Invoke-RestMethod http://127.0.0.1:3001/ready
```

## Endpoint pengembangan

| Endpoint | Hasil |
| --- | --- |
| `GET /health` | `200` saat proses AI Runtime dapat dijangkau. |
| `GET /ready` | `200` jika Rust Core API melaporkan siap melalui `/ready`, atau `503` bila periksaannya gagal. Uji pesan langsung untuk memeriksa koneksi ke model. |
| `POST /api/v1/agent/turns` | Proses satu pesan pelanggan yang sudah disimpan di Core API. |

Jalankan `npm.cmd run check` untuk memeriksa sintaks JavaScript. Jika `/health` berhasil tetapi `/ready` menghasilkan `503`, pastikan Core API dan PostgreSQL sudah menyala. Coba `Invoke-RestMethod http://127.0.0.1:8081/ready` langsung dengan alamat yang disepakati bersama Reza dan Repan.

## Integrasi frontend

1. Pada alur pelanggan, buka session dan simpan pesan pelanggan sebagai `type: "text"` melalui [Core API](../../docs/api/api-contract.md). Pakai `data.message_id` dari respons Core API. Pesan boleh berasal dari input ketik atau transkrip yang sudah diperiksa pelanggan.
2. Panggil AI Runtime dari server frontend, misalnya lewat Next.js Route Handler, dan teruskan token **pelanggan** sebagai `Authorization: Bearer <token>`. Simpan URL runtime sebagai konfigurasi server. Untuk development gunakan `http://127.0.0.1:3001/api/v1/agent/turns`.
3. Kirim JSON di bawah. `base_version` adalah versi order yang dilihat saat mengirim pesan, atau `null` jika belum ada order. Gunakan nilai yang sama untuk retry pesan tersebut.

```json
{
  "session_id": "<UUID session>",
  "message_id": "<UUID pesan pelanggan>",
  "base_version": null
}
```

Respons `200` berbentuk `{ "data": ... }`. Untuk `draft_created`, `draft_revised`, dan `draft_unchanged`, respons memuat `data.order` dari Core API. Untuk `clarification`, `reply`, atau `already_answered`, respons memuat `data.message`. `data.tools`, jika tersedia, memuat nama tool yang benar-benar dipanggil. Gunakan polling Core API untuk memperbarui tampilan pelanggan dan kasir, termasuk detail item dan status persetujuan.

Jika runtime mengembalikan `409` karena pesan, versi, atau session berubah, muat ulang state Core API sebelum melanjutkan. Permintaan kedua yang berjalan bersamaan pada session yang sama menerima `AGENT_BUSY`. Jika respons terputus, baca state di Core API untuk mengetahui apakah draft atau balasan sudah tersimpan sebelum mengirim pesan baru.

Contoh alur demo:

1. Pelanggan menulis “Americano”. Agent mencari katalog dan menanyakan jumlah.
2. Pelanggan menjawab “Dua”. Agent membuat draft memakai ID produk dari katalog.
3. Pelanggan meminta “Ubah jadi satu saja”. Agent merevisi draft memakai versi yang aktif.
4. Pelanggan dan kasir menyetujui versi terbaru melalui UI. Core API menerbitkan tiket setelah kedua persetujuan masuk.

Satu instance runtime memproses maksimal satu permintaan aktif per session. Jalankan satu instance untuk demo. `OPENAI_MODEL` bisa diatur dari environment dan defaultnya `gpt-5.4-mini`.

Jalankan `node apps/ai-runtime/test/message-draft-live.mjs` dari root repo setelah layanan lokal aktif, data dummy dimuat, dan kode kasir tersedia di `.env` root. Tes memeriksa penolakan token kasir saat memanggil agent, klarifikasi jumlah, pembuatan draft, dan revisi melalui konteks percakapan. Alur beberapa menu memeriksa bahwa revisi tanpa nama memerlukan klarifikasi dan perubahan jumlah untuk satu item mempertahankan item lainnya.

Jalankan `npm.cmd run test:revision --prefix apps/ai-runtime` untuk menguji validasi revisi dengan respons model simulasi. Tes ini bisa dijalankan tanpa Ollama dan Core API.

Untuk pesanan baru, agent dapat meminta konfirmasi jika satu nama menu mirip dengan nama resmi di katalog. Jika pesanan menyebut menu yang sedang habis, agent meminta pelanggan menulis ulang pesanan dan menunggu sebelum menyimpan draft. Jalankan `npm.cmd run test:menu --prefix apps/ai-runtime` untuk menguji kondisi ini dengan katalog simulasi.

## Uji interpretasi dengan OpenAI

`src/openai-catalog-probe.mjs` menggunakan OpenAI Responses API lewat Vercel AI SDK dan mendaftarkan tool `search_catalog` untuk uji baca-saja. Tes ini memeriksa bahwa model memanggil tool katalog, memilih ID dari hasil tool, dan membaca jumlah dari teks pesanan. Alur bisnis untuk menyimpan draft atau menyetujui pesanan berada di luar uji ini.

Buat API key di dashboard OpenAI Platform. Tambahkan `OPENAI_API_KEY` ke file `.env` lokal yang sudah ada, dengan tetap menyimpan nilai `CORE_API_BASE_URL` untuk backend. `OPENAI_MODEL` opsional dan nilai defaultnya `gpt-5.4-mini`. Simpan key di `.env` yang diabaikan Git. [OpenAI Platform API keys](https://platform.openai.com/api-keys)

```powershell
npm.cmd run test:openai:mock
npm.cmd run test:openai
npm.cmd run test:catalog
```

`test:openai:mock` mengganti respons model dengan data simulasi dan tetap membaca katalog Core API yang aktif. Gunakan ini untuk mengecek pendaftaran tool serta pengembalian hasil tool ke model. `test:openai` memanggil model OpenAI sungguhan dengan satu pesanan dummy, “Satu Americano”. Tes hanya lulus bila respons model menggunakan hasil pencarian katalog untuk Americano dan memberi jumlah `1`. API OpenAI ditagih melalui project pemilik key. [Panduan OpenAI API](https://developers.openai.com/api/docs/quickstart) · [Provider OpenAI di Vercel AI SDK](https://ai-sdk.dev/providers/ai-sdk-providers/openai)

[Dokumentasi tool Vercel AI SDK](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool)

Catat bantuan AI yang benar-benar digunakan saat mengembangkan runtime dan cocokkan deklarasi dengan ketentuan orisinalitas Tech League.
