import { toPersianDigits } from '../engine/persian.ts';

export class HttpJsonError<T = unknown> extends Error {
  readonly status: number;
  readonly payload?: T;

  constructor(message: string, status: number, payload?: T) {
    super(message);
    this.name = 'HttpJsonError';
    this.status = status;
    this.payload = payload;
  }
}

/**
 * Safely reads a fetch Response without triggering raw JSON syntax errors like
 * `Unexpected token '<', "<!DOCTYPE"...` when a proxy or server returns HTML/text.
 */
export async function safeReadJson<T = Record<string, unknown>>(
  res: Response,
  fallbackErrorMessage = 'خطا در ارتباط با سرور. لطفاً دوباره امتحان کنید.'
): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');

  if (isJson) {
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new HttpJsonError(
        'پاسخ دریافتی از سرور معتبر نیست. لطفاً چند لحظه دیگر دوباره تلاش کنید.',
        res.status
      );
    }

    if (!res.ok) {
      const errMsg =
        data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
          ? String((data as { error: string }).error)
          : fallbackErrorMessage;
      throw new HttpJsonError(errMsg, res.status, data);
    }

    return data as T;
  }

  // Consume non-JSON body quietly without surfacing raw HTML/stack traces to the user
  await res.text().catch(() => '');

  if (res.status === 413) {
    throw new HttpJsonError(
      'حجم فایل یا تصویر ارسالی بیش از حد مجاز سرور است. لطفاً تصویر کم‌حجم‌تری انتخاب کنید.',
      413
    );
  }
  if (res.status === 404) {
    throw new HttpJsonError('سرویس درخواستی در سرور پیدا نشد.', 404);
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new HttpJsonError(
      'سرور موقتاً شلوغ یا در دسترس نیست. چند لحظه دیگر دوباره امتحان کنید.',
      res.status
    );
  }
  if (!res.ok) {
    throw new HttpJsonError(
      `خطای سرور (کد ${toPersianDigits(res.status)}). لطفاً دوباره امتحان کنید.`,
      res.status
    );
  }

  throw new HttpJsonError(
    'پاسخ سرور در قالب غیرمنتظره دریافت شد. لطفاً صفحه را بازآوری کنید.',
    res.status
  );
}
