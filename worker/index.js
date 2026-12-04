// Cloudflare Worker: API harga, checkout Midtrans Snap, status bayar, dan bagi hasil (admin).
// File statis di public/ dilayani oleh Cloudflare Static Assets; request yang tidak cocok
// dengan file statis (misalnya /api/...) masuk ke sini.
import harga from '../public/data/harga.json' with { type: 'json' };
import dataMitra from './data/mitra.json' with { type: 'json' };
import { InputError } from './errors.js';
import { hitungHarga, hitungBagiHasil } from './pricing.js';
import { estimasiJarak } from './distance.js';
import { validasiPenawaran, validasiPesanan } from './validate.js';
import {
  urlMidtrans, buatTransaksiSnap, cekStatusTransaksi, statusSederhana, verifikasiNotifikasi,
} from './midtrans.js';

const POLA_ORDER_ID = /^PKS-\d{8}-[A-Z2-9]{6}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function bacaJson(request) {
  try {
    return await request.json();
  } catch {
    throw new InputError('Format data tidak valid.');
  }
}

/** Order ID unik: PKS-YYYYMMDD-XXXXXX (6 karakter acak, ~1 miliar kombinasi per hari). */
export function buatOrderId(now = Date.now()) {
  const tgl = new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
  const huruf = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const acak = crypto.getRandomValues(new Uint8Array(6));
  return `PKS-${tgl}-${[...acak].map((b) => huruf[b % huruf.length]).join('')}`;
}

/** Hitung penawaran: jarak (server) + harga (server). */
async function buatPenawaran(input, env) {
  const jarak = await estimasiJarak(input.asal, input.tujuan, env);
  const h = hitungHarga(harga, { ukuran: input.ukuran, jarakKm: jarak.km, tenaga: input.tenaga, lantai: input.lantai });
  return {
    jarak_km: jarak.km,
    jarak_sumber: jarak.sumber,
    area_asal: jarak.area_asal,
    area_tujuan: jarak.area_tujuan,
    ...h,
  };
}

function catatLog(jenis, data) {
  // Pencatatan sederhana tahap pertama: dibaca admin lewat `wrangler tail` / Workers Logs.
  console.log(JSON.stringify({ log: jenis, waktu: new Date().toISOString(), ...data }));
}

async function handleQuote(request, env) {
  const input = validasiPenawaran(await bacaJson(request), harga);
  return json(await buatPenawaran(input, env));
}

async function handleCheckout(request, env) {
  const pesanan = validasiPesanan(await bacaJson(request), harga);
  const penawaran = await buatPenawaran(pesanan, env);
  const orderId = buatOrderId();
  const u = harga.ukuran[pesanan.ukuran];

  // Bagi hasil memakai persentase default; mitra ditugaskan manual oleh admin setelah lunas.
  const bagiHasil = hitungBagiHasil(penawaran.total, penawaran.sisa, dataMitra.bagi_hasil_default.mitra_persen);

  const ringkasan = {
    order_id: orderId,
    nama: pesanan.nama,
    whatsapp: pesanan.whatsapp,
    asal: pesanan.asal,
    tujuan: pesanan.tujuan,
    tanggal: pesanan.tanggal,
    jam: pesanan.jam,
    ukuran: `${u.label} (${u.keterangan})`,
    tenaga: pesanan.tenaga,
    lantai: pesanan.lantai,
    catatan: pesanan.catatan,
    ...penawaran,
  };

  const potong = (s, n) => String(s).slice(0, n);
  const snap = await buatTransaksiSnap(env, {
    transaction_details: { order_id: orderId, gross_amount: penawaran.bayar_muka },
    item_details: [{
      id: `DP-${pesanan.ukuran}`,
      price: penawaran.bayar_muka,
      quantity: 1,
      name: potong(`Bayar muka ${penawaran.bayar_muka_persen}% angkut ${u.label}`, 50),
    }],
    customer_details: { first_name: potong(pesanan.nama, 50), phone: pesanan.whatsapp },
    custom_field1: potong(JSON.stringify({
      j: `${pesanan.tanggal} ${pesanan.jam}`, u: pesanan.ukuran, t: pesanan.tenaga, l: pesanan.lantai,
      km: penawaran.jarak_km, tot: penawaran.total, sisa: penawaran.sisa,
    }), 255),
    custom_field2: potong(`Asal: ${pesanan.asal}`, 255),
    custom_field3: potong(`Tujuan: ${pesanan.tujuan}`, 255),
  });

  catatLog('PESANAN_DIBUAT', { ...ringkasan, bagi_hasil: bagiHasil });
  return json({ token: snap.token, pesanan: ringkasan });
}

async function handleStatus(orderId, env) {
  if (!POLA_ORDER_ID.test(orderId)) throw new InputError('Kode pesanan tidak valid.');
  const tx = await cekStatusTransaksi(env, orderId);
  return json({ order_id: orderId, status: statusSederhana(tx), metode: tx.payment_type || null });
}

async function handleNotifikasi(request, env) {
  const n = await bacaJson(request);
  if (!(await verifikasiNotifikasi(env, n))) {
    catatLog('NOTIFIKASI_DITOLAK', { order_id: n && n.order_id });
    return json({ ok: false }, 403);
  }
  // Jangan percaya isi notifikasi begitu saja: cek ulang ke API Midtrans.
  const tx = await cekStatusTransaksi(env, n.order_id);
  const status = statusSederhana(tx);
  let detail = {};
  try { detail = JSON.parse(n.custom_field1 || '{}'); } catch { /* biarkan kosong */ }
  const data = {
    order_id: n.order_id, status, metode: tx.payment_type, dibayar: tx.gross_amount,
    asal: n.custom_field2, tujuan: n.custom_field3, detail,
  };
  if (status === 'lunas' && typeof detail.tot === 'number') {
    data.bagi_hasil = hitungBagiHasil(detail.tot, detail.sisa, dataMitra.bagi_hasil_default.mitra_persen);
  }
  catatLog(status === 'lunas' ? 'PESANAN_LUNAS' : 'STATUS_PEMBAYARAN', data);
  return json({ ok: true });
}

function adminSah(request, env) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_TOKEN || token.length !== env.ADMIN_TOKEN.length) return false;
  let beda = 0;
  for (let i = 0; i < token.length; i += 1) beda |= token.charCodeAt(i) ^ env.ADMIN_TOKEN.charCodeAt(i);
  return beda === 0;
}

/** GET /api/admin/bagi-hasil?total=400000&sisa=200000&mitra=M01 (header Authorization: Bearer <ADMIN_TOKEN>) */
function handleAdminBagiHasil(url, request, env) {
  if (!adminSah(request, env)) return json({ error: 'Tidak diizinkan.' }, 401);
  const total = Number(url.searchParams.get('total'));
  const sisa = Number(url.searchParams.get('sisa'));
  if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(sisa) || sisa < 0 || sisa > total) {
    throw new InputError('total dan sisa harus bilangan bulat, 0 <= sisa <= total.');
  }
  const idMitra = url.searchParams.get('mitra');
  const mitra = idMitra ? dataMitra.mitra.find((m) => m.id === idMitra) : null;
  if (idMitra && !mitra) throw new InputError('Mitra tidak ditemukan.');
  const persen = mitra ? mitra.mitra_persen : dataMitra.bagi_hasil_default.mitra_persen;
  return json({ mitra: mitra ? { id: mitra.id, nama: mitra.nama, whatsapp: mitra.whatsapp } : null, ...hitungBagiHasil(total, sisa, persen) });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      if (path === '/api/config' && request.method === 'GET') {
        if (!env.MIDTRANS_CLIENT_KEY) throw new Error('MIDTRANS_CLIENT_KEY belum diisi (lihat README).');
        return json({ clientKey: env.MIDTRANS_CLIENT_KEY, snapJs: urlMidtrans(env).snapJs });
      }
      if (path === '/api/quote' && request.method === 'POST') return await handleQuote(request, env);
      if (path === '/api/checkout' && request.method === 'POST') return await handleCheckout(request, env);
      if (path === '/api/midtrans/notification' && request.method === 'POST') return await handleNotifikasi(request, env);
      const m = path.match(/^\/api\/order\/([^/]+)\/status$/);
      if (m && request.method === 'GET') return await handleStatus(decodeURIComponent(m[1]), env);
      if (path === '/api/admin/bagi-hasil' && request.method === 'GET') return handleAdminBagiHasil(url, request, env);
      return json({ error: 'Endpoint tidak ditemukan.' }, 404);
    } catch (err) {
      if (err instanceof InputError) return json({ error: err.message, field: err.field || null }, 400);
      console.error(JSON.stringify({ log: 'ERROR', path, pesan: String(err && err.message) }));
      return json({ error: 'Terjadi gangguan di server. Coba lagi beberapa saat atau hubungi kami lewat WhatsApp.' }, 500);
    }
  },
};
