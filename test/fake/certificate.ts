// Certificates for tests, made on the spot. They are for this PC (127.0.0.1) and worth nothing anywhere else.
import { createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

export interface Certificate { name: string; key: KeyObject; pem: string }

/** One piece of DER: what it is, how long it is, and what is in it. */
function der(tag: number, ...parts: Uint8Array[]): Buffer {
  const body = Buffer.concat(parts), n = body.length;
  return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body]);
}
const seq = (...parts: Uint8Array[]): Buffer => der(0x30, ...parts);
const oid = (hex: string): Buffer => der(0x06, Buffer.from(hex, 'hex'));
const nameOf = (cn: string): Buffer => seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(cn)))));
const time = (ms: number): Buffer => der(0x17, Buffer.from(new Date(ms).toISOString().replace(/^\d\d|[-:T]|\.\d+/g, '')));
const YES = Buffer.from([0x01, 0x01, 0xff]), ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));

/** `by`: who has signed it, itself when nobody is named. `key`: of an earlier one, for two certificates of the same authority.
 *  `days`: from when to when it is valid, counted from now. Without `site` it is an authority. */
export function certificate(name: string, o: { by?: Certificate; key?: KeyObject; days?: [number, number]; site?: boolean } = {}): Certificate {
  const key = o.key ?? generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, [from, to] = (o.days ?? [-1, 1]).map((d) => Date.now() + d * 86_400_000);
  const extension = o.site ? seq(oid('551d11'), der(0x04, seq(der(0x87, Buffer.from([127, 0, 0, 1]))))) : seq(oid('551d13'), YES, der(0x04, seq(YES)));
  const inside = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1]), randomBytes(7)), ECDSA_SHA256, nameOf(o.by?.name ?? name), seq(time(from), time(to)), nameOf(name),
    createPublicKey(key).export({ type: 'spki', format: 'der' }), der(0xa3, seq(extension)),
  );
  const whole = seq(inside, ECDSA_SHA256, der(0x03, Buffer.from([0]), sign('sha256', inside, o.by?.key ?? key)));
  return { name, key, pem: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').replace(/.{64}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----\n` };
}
