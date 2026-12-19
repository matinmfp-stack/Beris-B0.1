import type { NextFunction, Request, Response } from 'express';
import { getRequestContext } from '../services/requestContext.ts';

/**
 * Ensures /api/* routes never return HTML error pages (such as Express's default 413 HTML
 * or Vite SPA fallback) when body parsing fails, payload exceeds 10MB, or a route throws.
 */
export function apiNotFoundHandler(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/api/') || req.path === '/api') {
    res.status(404).json({
      error: 'مسیر سرویس درخواستی یافت نشد.',
      code: 'NOT_FOUND',
      requestId: getRequestContext()?.requestId,
    });
    return;
  }
  next();
}

export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = getRequestContext()?.requestId;
  const errObj = (err && typeof err === 'object' ? err : {}) as {
    type?: string;
    status?: number;
    statusCode?: number;
    code?: string;
    message?: string;
  };

  if (errObj.type === 'entity.too.large' || errObj.status === 413 || errObj.statusCode === 413) {
    res.status(413).json({
      error:
        'حجم عکس یا فایل ارسالی بیش از حد مجاز سرور (۱۰ مگابایت) است. لطفاً تصویر را دوباره انتخاب کنید تا به‌صورت خودکار فشرده شود.',
      code: 'PAYLOAD_TOO_LARGE',
      requestId,
    });
    return;
  }

  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      error: 'ساختار داده ارسالی به سرور نامعتبر است.',
      code: 'INVALID_JSON',
      requestId,
    });
    return;
  }

  const status =
    typeof errObj.status === 'number' && errObj.status >= 400 && errObj.status < 600
      ? errObj.status
      : typeof errObj.statusCode === 'number' && errObj.statusCode >= 400 && errObj.statusCode < 600
        ? errObj.statusCode
        : 500;

  res.status(status).json({
    error:
      status >= 500
        ? 'خطای غیرمنتظره سرور رخ داد. لطفاً چند لحظه دیگر دوباره امتحان کنید.'
        : errObj.message || 'درخواست نامعتبر است.',
    code: errObj.code || (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST'),
    requestId,
  });
}
