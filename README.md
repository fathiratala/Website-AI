# Angkut Kos Semarang

Website satu halaman untuk memesan jasa angkut pindahan kos di Semarang: harga transparan, dihitung otomatis, dan bayar muka lewat Midtrans Snap (QRIS, virtual account, e-wallet). Tanpa login.

- **Frontend:** HTML, CSS, dan JavaScript vanilla di `public/`
- **Backend:** Cloudflare Worker di `worker/` (hitung jarak, harga, bayar muka, dan bagi hasil, lalu buat transaksi Midtrans)
- **Hosting:** Cloudflare Workers (Static Assets + Worker dalam satu deploy)

## Struktur

```
public/
  index.html        satu halaman: Harga, Cara Pesan, Form Pesan, FAQ, Kontak
  style.css         satu layout cair untuk semua lebar layar
  app.js            form, tampilan harga, Midtrans Snap, tombol WhatsApp
  data/harga.json   tabel harga (dibaca halaman DAN Worker)
  data/usaha.json   nama usaha, nomor WhatsApp, jam layanan
worker/
  index.js          router API
  pricing.js        rumus harga, bayar muka, bagi hasil
  distance.js       estimasi jarak (diganti API jarak nanti)
  validate.js       validasi input di server
  midtrans.js       Snap, cek status, verifikasi notifikasi
  data/mitra.json   data mitra + persentase bagi hasil (RAHASIA, tidak di public/)
  data/area.json    koordinat kira-kira kecamatan di Semarang
wrangler.jsonc      konfigurasi Cloudflare
.env.example        daftar nama secret (tanpa nilai)
```

## Alur pesan (3 langkah)

1. Pelanggan klik **Pesan Sekarang** di halaman utama, lalu diarahkan ke form.
2. Pelanggan mengisi form. Harga, bayar muka, dan sisa tampil otomatis dari `POST /api/quote`.
3. Pelanggan klik **Bayar Muka**. Server membuat transaksi Snap lewat `POST /api/checkout`, lalu popup Midtrans muncul.

Setelah bayar, browser mengecek status ke server (`GET /api/order/:id/status`, yang bertanya langsung ke Midtrans). Kalau lunas, halaman menampilkan kode pesanan dan tombol **Kirim ke WhatsApp**.

## Rumus harga

```
total = harga_dasar[ukuran]
      + tarif_per_km × max(0, ceil(jarak_km) − batas_minimum_km)
      + tarif_per_orang × jumlah_tenaga_angkut
      + tarif_per_lantai × jumlah_lantai_tanpa_lift
bayar_muka = ceil(total × bayar_muka_persen / 100 / 1000) × 1000
sisa       = total − bayar_muka   (dibayar saat barang sampai, di luar website)
```

Semua angka ada di `public/data/harga.json`. Worker meng-import file yang sama, jadi tabel di halaman dan perhitungan resmi selalu sama. Angka yang dikirim browser tidak pernah dipakai.

### Kenapa tarif per km, bukan flat per zona?

Untuk tahap pertama, tarif **per km di atas batas minimum** dipilih karena:

- **Satu rumus untuk semua rute.** Tarif zona butuh matriks harga zona × zona (16 kecamatan = 256 pasangan) atau aturan batas zona yang sering diperdebatkan pelanggan ("kos saya di perbatasan").
- **Mudah naik kelas.** Saat estimasi jarak diganti API jarak sungguhan, rumusnya tidak berubah. Yang berubah hanya angka km-nya.
- **Mudah dijelaskan.** Kalimatnya: "5 km pertama sudah termasuk harga dasar, selanjutnya Rp5.000/km."

## Bagi hasil (khusus admin)

`worker/data/mitra.json` berisi persentase default (70% mitra, 30% pemilik website) dan daftar mitra. File ini **tidak** ada di `public/`, jadi pelanggan tidak bisa membukanya. API pelanggan juga tidak pernah mengembalikan angka bagi hasil.

Mitra menerima sisa pelunasan tunai di lokasi, jadi selisihnya diselesaikan dengan transfer:

```
bagian_mitra              = total × mitra_persen
transfer_pemilik_ke_mitra = bagian_mitra − sisa   (negatif = mitra setor ke pemilik)
```

Contoh: total Rp400.000, DP Rp200.000, sisa Rp200.000. Bagian mitra Rp280.000, jadi pemilik mentransfer Rp80.000 ke mitra.

Penugasan mitra dilakukan **manual**. Untuk menghitung bagi hasil per mitra:

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  "https://<domain>/api/admin/bagi-hasil?total=400000&sisa=200000&mitra=M01"
```

## Pencatatan pesanan

Belum memakai database. Worker menulis log JSON yang bisa dilihat lewat `npm run tail` atau Cloudflare dashboard → Workers → Logs:

- `PESANAN_DIBUAT`: detail lengkap dan bagi hasil, saat transaksi Snap dibuat
- `PESANAN_LUNAS`: dari notifikasi Midtrans yang signature-nya valid dan statusnya dicek ulang ke API Midtrans
- `STATUS_PEMBAYARAN` dan `NOTIFIKASI_DITOLAK`

Midtrans dashboard → Transactions juga menyimpan semua transaksi. `custom_field1–3` berisi jadwal, ukuran, total, sisa, dan alamat. Kalau butuh riwayat yang bisa dicari, tambahkan Cloudflare KV atau D1 nanti.

## Setup lokal

Butuh [Node.js](https://nodejs.org) 18+ dan akun Cloudflare (gratis).

```bash
npm install
cp .env.example .dev.vars     # Windows: copy .env.example .dev.vars
```

Isi `.dev.vars` (file ini di-ignore git, **jangan di-commit**):

```
MIDTRANS_SERVER_KEY=SB-Mid-server-xxxxxxxx
MIDTRANS_CLIENT_KEY=SB-Mid-client-xxxxxxxx
MIDTRANS_IS_PRODUCTION=false
ADMIN_TOKEN=isi-string-acak-panjang
```

Key sandbox ada di [dashboard.sandbox.midtrans.com](https://dashboard.sandbox.midtrans.com) → Settings → Access Keys.

```bash
npm run dev      # http://localhost:8787
```

### Uji pembayaran sandbox

Gunakan simulator Midtrans: [simulator.sandbox.midtrans.com](https://simulator.sandbox.midtrans.com). Pilih QRIS, VA, atau e-wallet di popup, lalu bayar lewat simulator.

- **Sukses:** bayar di simulator. Halaman lalu menampilkan kode pesanan dan tombol WhatsApp.
- **Gagal:** untuk kartu, gunakan kartu uji "denied" dari dokumentasi Midtrans. Untuk VA/QRIS, biarkan sampai expire atau tutup popup.

Agar log `PESANAN_LUNAS` muncul, set **Payment Notification URL** di dashboard Midtrans (Settings → Configuration) ke `https://<domain>/api/midtrans/notification`. Untuk lokal, gunakan tunnel (misalnya `cloudflared tunnel --url http://localhost:8787`).

## Deploy ke Cloudflare

```bash
npx wrangler login
npx wrangler secret put MIDTRANS_SERVER_KEY
npx wrangler secret put MIDTRANS_CLIENT_KEY
npx wrangler secret put ADMIN_TOKEN
npm run deploy
```

Untuk production Midtrans: ubah `MIDTRANS_IS_PRODUCTION` di `wrangler.jsonc` menjadi `"true"`, isi ulang secret dengan key production, dan ganti Notification URL di dashboard production.

## Mengganti estimasi jarak dengan API jarak

Saat ini `worker/distance.js` mencari nama kecamatan, kelurahan, atau kampus di teks alamat (`worker/data/area.json`), lalu menghitung garis lurus × faktor jalan 1,4. Hasilnya kira-kira saja.

Untuk memakai Google Distance Matrix, ganti isi fungsi `estimasiJarak()` saja. Rumus harga tidak perlu diubah.

```js
export async function estimasiJarak(asal, tujuan, env) {
  const url = new URL('https://maps.googleapis.com/maps/api/distancematrix/json');
  url.searchParams.set('origins', `${asal}, Semarang`);
  url.searchParams.set('destinations', `${tujuan}, Semarang`);
  url.searchParams.set('region', 'id');
  url.searchParams.set('key', env.GOOGLE_MAPS_API_KEY);
  const data = await (await fetch(url)).json();
  const el = data.rows?.[0]?.elements?.[0];
  if (el?.status !== 'OK') throw new InputError('Alamat tidak ditemukan. Periksa kembali alamat asal/tujuan.');
  return { km: Math.round(el.distance.value / 100) / 10, sumber: 'google', area_asal: asal, area_tujuan: tujuan };
}
```

Lalu jalankan `npx wrangler secret put GOOGLE_MAPS_API_KEY` dan tambahkan namanya di `.env.example`. Batasi API key ke Distance Matrix API saja. Pertimbangkan cache per pasangan alamat (Cache API/KV) supaya biaya API tidak membengkak, karena quote dipanggil setiap kali form berubah.

## API

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/config` | Client key Midtrans + URL snap.js |
| POST | `/api/quote` | `{asal, tujuan, ukuran, tenaga, lantai}` → jarak + rincian harga |
| POST | `/api/checkout` | Data form lengkap → `{token, pesanan}` |
| GET | `/api/order/:id/status` | `lunas` / `menunggu` / `gagal` / `dibatalkan` / `tidak_ditemukan` |
| POST | `/api/midtrans/notification` | Webhook Midtrans (signature diverifikasi) |
| GET | `/api/admin/bagi-hasil` | Admin saja (Bearer `ADMIN_TOKEN`) |

## TODO yang harus diisi pemilik

- [ ] Nama usaha, nomor WhatsApp, jam layanan: `public/data/usaha.json`
- [ ] Harga dasar, tarif per km, batas km, tarif tenaga angkut, tarif lantai, persen bayar muka: `public/data/harga.json`
- [ ] Daftar mitra dan persentase bagi hasil: `worker/data/mitra.json`
- [ ] Verifikasi koordinat dan alias area: `worker/data/area.json`
- [ ] Kebijakan ganti jadwal/pembatalan di FAQ: `public/index.html`
- [ ] Midtrans server key & client key (sandbox lalu production) sebagai secret
- [ ] `ADMIN_TOKEN` sebagai secret

## Tahap berikutnya (opsional)

- Halaman cek status pesanan memakai kode pesanan (endpoint `/api/order/:id/status` sudah ada)
- Penyimpanan pesanan di KV/D1 jika volume bertambah
- API jarak sungguhan (lihat di atas)
