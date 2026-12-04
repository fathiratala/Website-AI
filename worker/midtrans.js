// Integrasi Midtrans Snap. Server key HANYA dibaca dari env (secret), tidak pernah dikirim ke browser.

export function urlMidtrans(env) {
  const prod = env.MIDTRANS_IS_PRODUCTION === 'true';
  return prod
    ? { snap: 'https://app.midtrans.com', api: 'https://api.midtrans.com', snapJs: 'https://app.midtrans.com/snap/snap.js' }
    : { snap: 'https://app.sandbox.midtrans.com', api: 'https://api.sandbox.midtrans.com', snapJs: 'https://app.sandbox.midtrans.com/snap/snap.js' };
}

function headerAuth(env) {
  if (!env.MIDTRANS_SERVER_KEY) throw new Error('MIDTRANS_SERVER_KEY belum diisi (lihat README).');
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Basic ${btoa(`${env.MIDTRANS_SERVER_KEY}:`)}`,
  };
}

/** Buat transaksi Snap. Mengembalikan { token, redirect_url }. */
export async function buatTransaksiSnap(env, payload) {
  const res = await fetch(`${urlMidtrans(env).snap}/snap/v1/transactions`, {
    method: 'POST',
    headers: headerAuth(env),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    throw new Error(`Midtrans Snap gagal (${res.status}): ${JSON.stringify(data.error_messages || data)}`);
  }
  return data;
}

/** Ambil status transaksi langsung dari Midtrans (sumber kebenaran status bayar). */
export async function cekStatusTransaksi(env, orderId) {
  const res = await fetch(`${urlMidtrans(env).api}/v2/${encodeURIComponent(orderId)}/status`, {
    headers: headerAuth(env),
  });
  const data = await res.json().catch(() => ({}));
  if (data.status_code === '404' || res.status === 404) return { transaction_status: 'not_found' };
  if (!res.ok) throw new Error(`Midtrans status gagal (${res.status})`);
  return data;
}

/** Ringkas status Midtrans menjadi: lunas | menunggu | gagal | dibatalkan | tidak_ditemukan. */
export function statusSederhana(tx) {
  const s = tx.transaction_status;
  if (s === 'settlement') return 'lunas';
  if (s === 'capture') return tx.fraud_status === 'accept' || !tx.fraud_status ? 'lunas' : 'menunggu';
  if (s === 'pending' || s === 'authorize') return 'menunggu';
  if (s === 'deny' || s === 'expire' || s === 'failure') return 'gagal';
  if (s === 'cancel' || s === 'refund' || s === 'partial_refund' || s === 'chargeback') return 'dibatalkan';
  return 'tidak_ditemukan';
}

async function sha512Hex(teks) {
  const buf = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(teks));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Verifikasi signature_key notifikasi: SHA512(order_id + status_code + gross_amount + server_key). */
export async function verifikasiNotifikasi(env, n) {
  if (!n || !n.signature_key || !n.order_id) return false;
  const hitung = await sha512Hex(`${n.order_id}${n.status_code}${n.gross_amount}${env.MIDTRANS_SERVER_KEY}`);
  return hitung === n.signature_key;
}
