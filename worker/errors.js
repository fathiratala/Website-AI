// Kesalahan input dari pelanggan: pesannya aman ditampilkan apa adanya (HTTP 400).
export class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'InputError';
    this.field = field;
  }
}
