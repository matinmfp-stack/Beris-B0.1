import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { computeScaledDimensions, isHeicOrHeifFile, prepareUploadImageDataUrl } from '../../lib/imageUpload.ts';
import { HttpJsonError, safeReadJson } from '../../lib/http.ts';
import { describeVoiceError, pickSupportedAudioMimeType, startBrowserSpeechRecognition } from '../../lib/voiceInput.ts';
import { apiErrorHandler, apiNotFoundHandler } from '../../../server/middleware/errorHandler.ts';
import {
  clearAiRuntimeCooldown,
  formatGeminiErrorSummary,
  getDefaultAiStatus,
  recordAiFallback,
  recordAiOnlineSuccess,
} from '../../../server/ai/config.ts';
import { formatNumberFa } from '../persian.ts';
import { formatRial, formatToman, tomanToRial } from '../money.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  clearAiRuntimeCooldown();
});

describe('Block B1: Phone photo compression, 10MB 413 JSON handling & safeReadJson', () => {
  it('scales large phone dimensions to max 1600px on the longest edge while keeping small images untouched', () => {
    expect(computeScaledDimensions(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(computeScaledDimensions(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(computeScaledDimensions(1200, 800, 1600)).toEqual({ width: 1200, height: 800 });
  });

  it('compresses a 10MB phone photo file in browser canvas to JPEG ~0.85 and rejects undecodable HEIC cleanly', async () => {
    const drawImage = vi.fn();
    const fillRect = vi.fn();
    const toDataURL = vi.fn(() => 'data:image/jpeg;base64,/9j/compressed');
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ fillStyle: '', fillRect, drawImage })),
      toDataURL,
    };

    vi.stubGlobal('document', {
      createElement: vi.fn(() => mockCanvas),
    });

    const closeBitmap = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({
        width: 4032,
        height: 3024,
        close: closeBitmap,
      }))
    );

    const bigPhoneFile = new File([new Uint8Array(10 * 1024 * 1024)], 'IMG_4021.JPG', {
      type: 'image/jpeg',
    });

    const dataUrl = await prepareUploadImageDataUrl(bigPhoneFile, {
      maxDimension: 1600,
      quality: 0.85,
    });

    expect(dataUrl).toBe('data:image/jpeg;base64,/9j/compressed');
    expect(mockCanvas.width).toBe(1600);
    expect(mockCanvas.height).toBe(1200);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.85);
    expect(closeBitmap).toHaveBeenCalled();

    // Now simulate an undecodable HEIC photo
    expect(isHeicOrHeifFile({ name: 'IMG_1001.HEIC', type: '' })).toBe(true);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('decode failed');
      })
    );
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          setTimeout(() => this.onerror?.(), 0);
        }
      }
    );

    const heicFile = new File([new Uint8Array(256)], 'IMG_1001.HEIC', { type: 'image/heic' });
    await expect(prepareUploadImageDataUrl(heicFile)).rejects.toThrow(/HEIC\/HEIF/);
  });

  it('safeReadJson turns HTML 413/502 error pages into Persian HttpJsonError without raw JSON syntax crashes', async () => {
    const html413 = new Response('<!DOCTYPE html><html><body>413 Payload Too Large</body></html>', {
      status: 413,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });

    await expect(safeReadJson(html413)).rejects.toBeInstanceOf(HttpJsonError);
    await expect(
      safeReadJson(
        new Response('<!DOCTYPE html><html><body>413</body></html>', {
          status: 413,
          headers: { 'content-type': 'text/html' },
        })
      )
    ).rejects.toThrow(/حجم فایل یا تصویر ارسالی بیش از حد مجاز سرور است/);

    // Preserves structured JSON payload (such as aiStatus) on HTTP 503
    const json503 = new Response(
      JSON.stringify({
        error: 'سقف مصرف پر شده',
        aiStatus: { mode: 'local', model: 'local-persian-rules', fallbackUsed: true },
      }),
      { status: 503, headers: { 'content-type': 'application/json' } }
    );
    try {
      await safeReadJson(json503);
      expect.unreachable('should have thrown HttpJsonError');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpJsonError);
      const httpErr = err as HttpJsonError<{ aiStatus?: { fallbackUsed?: boolean } }>;
      expect(httpErr.status).toBe(503);
      expect(httpErr.payload?.aiStatus?.fallbackUsed).toBe(true);
    }
  });

  it('Express returns JSON 413 (never HTML) for >10MB JSON payload and JSON 404 for unknown /api/* routes', async () => {
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.post('/api/ai/ocr-invoice', (_req, res) => {
      res.json({ ok: true });
    });
    app.use(apiNotFoundHandler);
    app.use((_req, res) => {
      res.status(200).type('text/html').send('<!DOCTYPE html><html><body>SPA</body></html>');
    });
    app.use(apiErrorHandler);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const oversizePayload = JSON.stringify({ imageDataUrl: 'A'.repeat(10.5 * 1024 * 1024) });
      const res413 = await fetch(`${baseUrl}/api/ai/ocr-invoice`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: oversizePayload,
      });
      expect(res413.status).toBe(413);
      expect(res413.headers.get('content-type')).toContain('application/json');
      const body413 = (await res413.json()) as { error: string };
      expect(body413.error).toContain('۱۰ مگابایت');

      const res404 = await fetch(`${baseUrl}/api/nonexistent-endpoint`);
      expect(res404.status).toBe(404);
      expect(res404.headers.get('content-type')).toContain('application/json');
      const body404 = (await res404.json()) as { error: string };
      expect(body404.error).toBeTruthy();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Block B2: Honest Gemini runtime telemetry & fallback tracking', () => {
  it('never reports online status when a request fell back to local rules', () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-key-for-unit';
    try {
      recordAiOnlineSuccess('gemini-4-hydrogen');
      expect(getDefaultAiStatus('gemini').mode).toBe('online');
      expect(getDefaultAiStatus('gemini').fallbackUsed).toBe(false);

      recordAiFallback('gemini-4-hydrogen', new Error('429 Rate limit exceeded'));
      const status = getDefaultAiStatus('gemini');
      expect(status.mode).toBe('local');
      expect(status.fallbackUsed).toBe(true);
      expect(status.attemptedModel).toBe('gemini-4-hydrogen');
      expect(status.reason).toContain('سقف مصرف');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('formats 429, 401/403, and 404 Gemini errors into understandable Persian explanations', () => {
    expect(formatGeminiErrorSummary(new Error('HTTP 429 resource_exhausted'), 'gemini-4-hydrogen')).toMatchObject({
      isRateLimit: true,
    });
    expect(formatGeminiErrorSummary(new Error('403 API key invalid'), 'gemini-4-hydrogen').persianReason).toContain(
      'معتبر نیست'
    );
    expect(formatGeminiErrorSummary(new Error('404 model not found'), 'gemini-4-hydrogen').persianReason).toContain(
      'در دسترس نیست'
    );
  });
});

describe('Block B3: Voice MIME negotiation, permission diagnostics & SpeechRecognition fallback', () => {
  it('selects the first browser-supported audio MIME type in preference order', () => {
    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: (mime: string) => mime === 'audio/mp4',
    });
    expect(pickSupportedAudioMimeType()).toBe('audio/mp4');

    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: () => false,
    });
    expect(pickSupportedAudioMimeType()).toBeUndefined();
  });

  it('maps microphone permission, missing device, and no-speech errors into clear Persian guidance', () => {
    expect(describeVoiceError({ name: 'NotAllowedError' }, 'fa')).toContain('اجازه دسترسی به میکروفون');
    expect(describeVoiceError({ name: 'NotFoundError' }, 'fa')).toContain('میکروفونی');
    expect(describeVoiceError({ error: 'no-speech' }, 'fa')).toContain('صدایی شنیده نشد');
  });

  it('uses fa-IR in browser SpeechRecognition fallback and forwards transcripts & errors', () => {
    interface MockRecInstance {
      lang: string;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: (ev: { error?: string }) => void;
    }
    let createdInstance: MockRecInstance | null = null;

    class MockSpeechRec {
      lang = '';
      interimResults = false;
      maxAlternatives = 1;
      continuous = false;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void = () => {};
      onerror: (ev: { error?: string }) => void = () => {};
      onend = () => {};
      start = vi.fn(() => {
        createdInstance = this;
      });
      stop = vi.fn();
    }

    vi.stubGlobal('window', {
      webkitSpeechRecognition: MockSpeechRec,
    });

    const onTranscript = vi.fn();
    const onError = vi.fn();
    const handle = startBrowserSpeechRecognition({
      lang: 'fa',
      onTranscript,
      onError,
    });

    expect(handle).not.toBeNull();
    const inst = createdInstance as MockRecInstance | null;
    expect(inst?.lang).toBe('fa-IR');

    inst?.onresult({
      results: [[{ transcript: 'فروش ۵ کارتن دستکش به کلینیک نور' }]],
    });
    expect(onTranscript).toHaveBeenCalledWith('فروش ۵ کارتن دستکش به کلینیک نور');

    inst?.onerror({ error: 'no-speech' });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('صدایی شنیده نشد'));
  });
});

describe('Block B4: RTL-safe negative currency & number formatting', () => {
  it('isolates minus and plus signs using Unicode LRI..PDI so RTL never places the sign on the wrong side', () => {
    expect(formatNumberFa(-18_200_000)).toBe('\u2066−۱۸٬۲۰۰٬۰۰۰\u2069');
    expect(formatToman(-tomanToRial(18_200_000))).toBe('\u2066−۱۸٬۲۰۰٬۰۰۰\u2069 تومان');
    expect(formatToman(tomanToRial(1_250_000), { signed: true })).toBe('\u2066+۱٬۲۵۰٬۰۰۰\u2069 تومان');
    expect(formatRial(-5000)).toBe('\u2066−۵٬۰۰۰\u2069 ریال');

    // Positive unsigned formatting stays unchanged
    expect(formatToman(tomanToRial(1_250_000))).toBe('۱٬۲۵۰٬۰۰۰ تومان');
  });
});
