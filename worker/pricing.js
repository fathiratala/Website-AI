// Semua perhitungan uang dilakukan di sini (server). Angka dari browser tidak dipakai.
import { InputError } from './errors.js';

/**
 * Hitung total harga satu trip.
 * Rumus: harga dasar ukuran
 *      + tarif_per_km x (km dibulatkan ke atas - batas_minimum_km), minimal 0
 *      + tarif_per_orang x jumlah tenaga angkut
 *      + tarif_per_lantai x jumlah lantai tanpa lift
 */
export function hitungHarga(harga, { ukuran, jarakKm, tenaga = 0, lantai = 0 }) {
  const u = harga.ukuran[ukuran];
  if (!u) throw new InputError('Ukuran barang tidak dikenal.', 'ukuran');

  const km = Math.max(1, Math.ceil(jarakKm));
  const kmMin = harga.jarak.batas_minimum_km;
  const kmTagih = Math.max(0, km - kmMin);

  const rincian = [
    { kode: 'dasar', label: `Harga dasar ukuran ${u.label} (${u.keterangan})`, jumlah: u.harga_dasar },
    {
      kode: 'jarak',
      label: kmTagih > 0
        ? `Jarak ${km} km (${kmMin} km pertama termasuk harga dasar, tambahan ${kmTagih} km)`
        : `Jarak ${km} km (masih dalam ${kmMin} km pertama)`,
      jumlah: kmTagih * harga.jarak.tarif_per_km,
    },
  ];
  if (tenaga > 0) {
    rincian.push({ kode: 'tenaga', label: `Tenaga angkut ${tenaga} orang`, jumlah: tenaga * harga.tenaga_angkut.tarif_per_orang });
  }
  if (lantai > 0) {
    rincian.push({ kode: 'lantai', label: `Lantai tanpa lift ${lantai} lantai`, jumlah: lantai * harga.lantai_tanpa_lift.tarif_per_lantai });
  }

  const total = rincian.reduce((s, r) => s + r.jumlah, 0);
  const { bayarMuka, sisa, persen } = hitungBayarMuka(harga, total);
  return { km, km_tagih: kmTagih, rincian, total, bayar_muka: bayarMuka, sisa, bayar_muka_persen: persen };
}

/** Bayar muka = persen x total, dibulatkan ke atas ke kelipatan pembulatan (default Rp1.000). */
export function hitungBayarMuka(harga, total) {
  const persen = harga.bayar_muka_persen;
  const bulat = harga.pembulatan_bayar_muka || 1;
  const bayarMuka = Math.min(total, Math.ceil((total * persen) / 100 / bulat) * bulat);
  return { bayarMuka, sisa: total - bayarMuka, persen };
}

/**
 * Bagi hasil (khusus admin). Mitra menerima sisa pelunasan tunai di lokasi,
 * jadi selisihnya diselesaikan lewat transfer antara pemilik website dan mitra.
 * transfer_pemilik_ke_mitra > 0: pemilik website mentransfer ke mitra.
 * transfer_pemilik_ke_mitra < 0: mitra menyetor ke pemilik website.
 */
export function hitungBagiHasil(total, sisaTunai, mitraPersen) {
  if (!(mitraPersen >= 0 && mitraPersen <= 100)) throw new InputError('Persentase mitra harus 0–100.');
  const bagianMitra = Math.round((total * mitraPersen) / 100);
  const bagianPemilik = total - bagianMitra;
  return {
    total,
    mitra_persen: mitraPersen,
    pemilik_persen: 100 - mitraPersen,
    bagian_mitra: bagianMitra,
    bagian_pemilik: bagianPemilik,
    bayar_muka_diterima_pemilik: total - sisaTunai,
    sisa_diterima_mitra_tunai: sisaTunai,
    transfer_pemilik_ke_mitra: bagianMitra - sisaTunai,
  };
}
