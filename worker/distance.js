// Estimasi jarak tahap pertama (tanpa API berbayar).
// Cara kerja: cari nama kecamatan/kelurahan/kampus di teks alamat, ambil koordinat
// titik tengah area tersebut, hitung jarak garis lurus x faktor jalan.
// Untuk mengganti ke Google Distance Matrix, cukup ganti isi estimasiJarak() (lihat README).
import areaData from './data/area.json' with { type: 'json' };
import { InputError } from './errors.js';

const normalisasi = (s) => ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Cari area di alamat. Jika ada beberapa, ambil yang paling belakang (biasanya kecamatan ditulis di akhir). */
export function cariArea(alamat) {
  const teks = normalisasi(alamat);
  let terbaik = null;
  for (const area of areaData.area) {
    for (const alias of area.alias) {
      const pos = teks.lastIndexOf(` ${alias} `);
      if (pos === -1) continue;
      if (!terbaik || pos > terbaik.pos || (pos === terbaik.pos && alias.length > terbaik.alias.length)) {
        terbaik = { pos, alias, area };
      }
    }
  }
  return terbaik ? terbaik.area : null;
}

function haversineKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function daftarNamaArea() {
  return areaData.area.map((a) => a.nama);
}

/**
 * @returns {Promise<{km:number, sumber:string, area_asal:string, area_tujuan:string}>}
 * Dibuat async supaya nanti bisa langsung diganti dengan pemanggilan API jarak.
 */
export async function estimasiJarak(asal, tujuan /*, env */) {
  const a = cariArea(asal);
  const b = cariArea(tujuan);
  const contoh = 'Tulis nama kecamatan/kelurahan, misalnya: Tembalang, Banyumanik, Gunungpati.';
  if (!a) throw new InputError(`Area alamat asal belum dikenali. ${contoh}`, 'asal');
  if (!b) throw new InputError(`Area alamat tujuan belum dikenali. ${contoh}`, 'tujuan');

  const km = a.id === b.id ? areaData.jarak_dalam_area_km : haversineKm(a, b) * areaData.faktor_jalan;
  return {
    km: Math.round(km * 10) / 10,
    sumber: 'estimasi-area',
    area_asal: a.nama,
    area_tujuan: b.nama,
  };
}
