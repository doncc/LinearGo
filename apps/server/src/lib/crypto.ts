/**
 * 密码哈希与随机令牌工具（使用 Node 内置 crypto，无原生扩展依赖）
 */
import crypto from 'node:crypto';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateSessionToken(): string {
  return `lgs_${crypto.randomBytes(24).toString('base64url')}`;
}

export function generateApiToken(scope: 'rw' | 'ro'): {
  plaintext: string;
  prefix: string;
  suffix: string;
  hash: string;
} {
  const plaintext = `lg_${scope}_${crypto.randomBytes(24).toString('base64url')}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 12),
    // 仅保存末尾 5 位用于列表核对，中间 21 位仍保持隐藏
    suffix: plaintext.slice(-5),
    hash: hashToken(plaintext),
  };
}

export function generateUploadToken(): string {
  return `up_${crypto.randomBytes(18).toString('base64url')}`;
}

function getTokenEncryptionKey(): Buffer {
  // 优先使用独立配置的 TOKEN_ENC_KEY，未配置时基于 COOKIE_SECRET 域分离派生以保证重启稳定
  const raw =
    process.env.TOKEN_ENC_KEY?.trim() ||
    `lineargo-token-enc:${process.env.COOKIE_SECRET || 'lineargo-lan-dev-cookie-secret'}`;
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptApiToken(plaintext: string): string {
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptApiToken(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('密钥密文格式无效');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = getTokenEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
