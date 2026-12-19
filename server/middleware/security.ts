import type { DatabaseSync } from 'node:sqlite';
import type { NextFunction, Request, Response } from 'express';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message: string;
  db?: DatabaseSync;
  bucketPrefix?: string;
}) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${options.bucketPrefix ?? 'rl'}:${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const windowStart = now - options.windowMs;

    if (options.db) {
      try {
        options.db
          .prepare('DELETE FROM rate_limit_hits WHERE bucket_key = ? AND hit_ts <= ?')
          .run(key, windowStart);
        const row = options.db
          .prepare('SELECT COUNT(*) as cnt FROM rate_limit_hits WHERE bucket_key = ? AND hit_ts > ?')
          .get(key, windowStart) as { cnt: number };
        if (row.cnt >= options.maxRequests) {
          res.status(429).json({ error: options.message });
          return;
        }
        options.db
          .prepare('INSERT INTO rate_limit_hits (bucket_key, hit_ts) VALUES (?, ?)')
          .run(key, now);
        next();
        return;
      } catch {
        // Fallback cleanly to in-memory map if rate_limit_hits table is unavailable
      }
    }

    const recent = (hits.get(key) ?? []).filter((ts) => ts > windowStart);

    if (recent.length >= options.maxRequests) {
      res.status(429).json({ error: options.message });
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    if (hits.size > 5000) {
      for (const [k, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= windowStart)) {
          hits.delete(k);
        }
      }
    }

    next();
  };
}

export function validateBase64Image(
  imageBase64: unknown,
  mimeType: unknown
): { cleanBase64: string; mimeType: string; byteSize: number } {
  const mime = typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim().toLowerCase() : 'image/jpeg';
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new Error('فرمت تصویر مجاز نیست. فقط JPG، PNG یا WebP پذیرفته می‌شود.');
  }

  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    throw new Error('تصویر ارسال نشده است.');
  }

  const stripped = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(stripped)) {
    throw new Error('ساختار داده تصویر نامعتبر است.');
  }

  const approxBytes = Math.floor((stripped.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_IMAGE_BYTES) {
    throw new Error('حجم تصویر باید کمتر از ۶ مگابایت باشد.');
  }

  return { cleanBase64: stripped, mimeType: mime, byteSize: approxBytes };
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/aac',
]);
const MAX_AUDIO_BYTES = 6 * 1024 * 1024; // 6 MB

export function validateBase64Audio(
  audioBase64: unknown,
  mimeType: unknown
): { cleanBase64: string; mimeType: string; byteSize: number } {
  const rawMime = typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim().toLowerCase() : 'audio/webm';
  const baseMime = rawMime.split(';')[0]?.trim() || 'audio/webm';
  if (!ALLOWED_AUDIO_MIMES.has(baseMime)) {
    throw new Error('فرمت فایل صوتی پشتیبانی نمی‌شود. فقط WebM، MP4، MP3، WAV یا OGG مجاز است.');
  }

  if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
    throw new Error('فایل صوتی ارسال نشده است.');
  }

  const stripped = audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+;= -]+;base64,/, '').trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(stripped)) {
    throw new Error('ساختار داده صوتی نامعتبر است.');
  }

  const approxBytes = Math.floor((stripped.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_AUDIO_BYTES) {
    throw new Error('حجم فایل صوتی باید کمتر از ۶ مگابایت باشد.');
  }

  return { cleanBase64: stripped, mimeType: baseMime, byteSize: approxBytes };
}

export class VersionConflictError extends Error {
  readonly serverVersion: number;
  readonly serverRecord: unknown;

  constructor(message: string, serverVersion: number, serverRecord: unknown) {
    super(message);
    this.name = 'VersionConflictError';
    this.serverVersion = serverVersion;
    this.serverRecord = serverRecord;
  }
}

export function assertExpectedVersion(
  expectedVersion: unknown,
  currentVersion: number,
  serverRecord: unknown
): void {
  if (expectedVersion === undefined || expectedVersion === null) return;
  const parsed = Number(expectedVersion);
  if (Number.isSafeInteger(parsed) && parsed !== currentVersion) {
    throw new VersionConflictError(
      'تضاد نسخه (Sync Conflict): این رکورد در سرور به‌روزرسانی شده است.',
      currentVersion,
      serverRecord
    );
  }
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}
