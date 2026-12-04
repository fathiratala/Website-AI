// Validasi input pelanggan di server. Browser juga memvalidasi, tapi yang menentukan adalah di sini.
import { InputError } from './errors.js';

const teks = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

function bilanganBulat(v, field, min, max, label) {
  const n = v === '' || v === undefined || v === null ? 0 : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new InputError(`${label} harus angka ${min}–${max}.`, field);
  }
  return n;
}

/** Data yang dibutuhkan untuk menghitung harga. */
export function validasiPenawaran(body, harga) {
  const asal = teks(body.asal);
  const tujuan = teks(body.tujuan);
  if (asal.length < 10 || asal.length > 250) throw new InputError('Alamat asal 10–250 karakter.', 'asal');
  if (tujuan.length < 10 || tujuan.length > 250) throw new InputError('Alamat tujuan 10–250 karakter.', 'tujuan');
  const ukuran = teks(body.ukuran);
  if (!Object.prototype.hasOwnProperty.call(harga.ukuran, ukuran)) throw new InputError('Pilih ukuran barang.', 'ukuran');
  const tenaga = bilanganBulat(body.tenaga, 'tenaga', 0, harga.tenaga_angkut.maksimal_orang, 'Jumlah tenaga angkut');
  const lantai = bilanganBulat(body.lantai, 'lantai', 0, harga.lantai_tanpa_lift.maksimal_lantai, 'Jumlah lantai tanpa lift');
  return { asal, tujuan, ukuran, tenaga, lantai };
}

/** Ubah 08xx / +628xx / 628xx menjadi 628xx. */
export function normalisasiWhatsapp(v) {
  const angka = String(v || '').replace(/[\s\-().]/g, '');
  const m = angka.match(/^(?:\+?62|0)(8\d{7,12})$/);
  return m ? `62${m[1]}` : null;
}

/** Waktu sekarang dalam WIB, format "YYYY-MM-DDTHH:MM". */
function sekarangWIB(now = Date.now()) {
  return new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 16);
}

/** Semua data untuk checkout. */
export function validasiPesanan(body, harga, now = Date.now()) {
  const dasar = validasiPenawaran(body, harga);
  const nama = teks(body.nama);
  if (nama.length < 2 || nama.length > 60) throw new InputError('Nama 2–60 karakter.', 'nama');
  const whatsapp = normalisasiWhatsapp(body.whatsapp);
  if (!whatsapp) throw new InputError('Nomor WhatsApp tidak valid. Contoh: 081234567890.', 'whatsapp');

  const tanggal = teks(body.tanggal);
  const jam = teks(body.jam);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(`${tanggal}T00:00:00Z`))) {
    throw new InputError('Tanggal angkut tidak valid.', 'tanggal');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(jam)) throw new InputError('Jam angkut tidak valid.', 'jam');
  const jadwal = `${tanggal}T${jam}`;
  if (jadwal <= sekarangWIB(now)) throw new InputError('Jadwal angkut harus setelah waktu sekarang (WIB).', 'tanggal');
  if (jadwal > sekarangWIB(now + 60 * 24 * 3600 * 1000)) throw new InputError('Jadwal angkut maksimal 60 hari ke depan.', 'tanggal');

  const catatan = teks(body.catatan);
  if (catatan.length > 300) throw new InputError('Catatan maksimal 300 karakter.', 'catatan');

  return { ...dasar, nama, whatsapp, tanggal, jam, catatan };
}
