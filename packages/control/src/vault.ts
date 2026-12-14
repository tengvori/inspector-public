// At-rest encryption for customer documents and everything derived from them (parsed text, extracted requirements):
// AES-256-GCM with a key held outside the database (systemd credential "vault-key"). Stored form: "TV1" | iv 12 |
// tag 16 | ciphertext. A database or disk copy alone reveals no document content.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('TV1');
export class Vault {
  constructor(private key: Buffer) { if (key.length !== 32) throw new Error('vault key must be 32 bytes'); }
  static fromBase64(s: string) { return new Vault(Buffer.from(s.trim(), 'base64')); }
  static random() { return new Vault(randomBytes(32)); }
  seal(plain: Buffer): Buffer {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct]);
  }
  open(sealed: Buffer): Buffer {
    if (!sealed.subarray(0, 3).equals(MAGIC)) throw new Error('not a sealed value');
    const d = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(3, 15));
    d.setAuthTag(sealed.subarray(15, 31));
    return Buffer.concat([d.update(sealed.subarray(31)), d.final()]);
  }
  sealJson(v: unknown) { return this.seal(Buffer.from(JSON.stringify(v), 'utf8')); }
  openJson<T>(b: Buffer | Uint8Array) { return JSON.parse(this.open(Buffer.from(b)).toString('utf8')) as T; }
}
