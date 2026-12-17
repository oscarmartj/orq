import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const azar = (n = 32) => crypto.randomBytes(n).toString('base64url');
export const huella = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export function cifrarClave(clave, sal = crypto.randomBytes(16).toString('hex')) {
  return `${sal}:${crypto.scryptSync(clave, sal, 64, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }).toString('hex')}`;
}
export function comprobarClave(clave, guardada) {
  const [sal, hash] = guardada.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(cifrarClave(String(clave), sal).split(':')[1], 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function secretoTotp() {
  return [...crypto.randomBytes(32)].map((b) => B32[b & 31]).join('');
}
function base32(s) {
  let bits = '';
  for (const c of s.toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g)?.map((b) => parseInt(b, 2)) ?? []);
}
export function totp(secreto, paso) {
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(paso));
  const h = crypto.createHmac('sha1', base32(secreto)).update(m).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// Devuelve el paso aceptado, o null. `ultimo` impide usar dos veces el mismo código.
export function comprobarTotp(secreto, codigo, seg, ultimo = 0) {
  const c = String(codigo).replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const actual = Math.floor(seg / 30);
  for (const p of [actual, actual - 1, actual + 1]) {
    if (p > ultimo && crypto.timingSafeEqual(Buffer.from(totp(secreto, p)), Buffer.from(c))) return p;
  }
  return null;
}
