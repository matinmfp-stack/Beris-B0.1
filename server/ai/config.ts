import { GoogleGenAI } from '@google/genai';

// Default models verified live against @google/genai 3.9.0 Interactions API:
// - gemini-3.5-flash-lite: ~600-800ms ultra-fast intent parsing & routing
// - gemini-helium: reliable multimodal OCR, PDF extraction, reasoning & tool-calling agent
// (Avoid defaulting to gemini-4-hydrogen when it experiences 503 capacity spikes.)
export const AI_MODELS = {
  instant: process.env.GEMINI_INSTANT_MODEL?.trim() || 'gemini-3.5-flash-lite',
  fastMultimodal: process.env.GEMINI_FAST_MODEL?.trim() || 'gemini-helium',
  agent: process.env.GEMINI_AGENT_MODEL?.trim() || 'gemini-helium',
  transcribe: process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || 'gemini-3.5-transcribe',
  tts: process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-lite-tts',
} as const;

export interface AiRuntimeStatus {
  mode: 'online' | 'local';
  model: string;
  attemptedModel?: string;
  fallbackUsed: boolean;
  reason?: string;
}

interface RuntimeTelemetryState {
  status: AiRuntimeStatus;
  cooldownUntilMs: number;
}

let runtimeTelemetry: RuntimeTelemetryState | null = null;

export function getConfiguredGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return key;
}

export function isGeminiConfigured(): boolean {
  return getConfiguredGeminiApiKey() !== null;
}

export function createGeminiClient(apiKey?: string): GoogleGenAI {
  const resolvedKey = apiKey ?? getConfiguredGeminiApiKey() ?? '';
  return new GoogleGenAI({
    apiKey: resolvedKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Audio transcription (gemini-3.5-transcribe) and TTS (gemini-3.8-flash-lite-tts)
// require apiVersion: 'v1beta' on @google/genai >= 3.0.0.
export function createGeminiAudioClient(apiKey?: string): GoogleGenAI {
  const resolvedKey = apiKey ?? getConfiguredGeminiApiKey() ?? '';
  return new GoogleGenAI({
    apiKey: resolvedKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Safely parses JSON returned by Gemini models even when wrapped in markdown
 * code fences (```json ... ```) or accompanied by brief prose.
 */
export function safeParseAiJson<T>(rawText: string | undefined | null, fallback?: T): T {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    if (fallback !== undefined) return fallback;
    throw new Error('پاسخ خالی از سرویس هوش مصنوعی دریافت شد.');
  }

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unfenced) as T;
  } catch {
    const objStart = unfenced.indexOf('{');
    const objEnd = unfenced.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      try {
        return JSON.parse(unfenced.slice(objStart, objEnd + 1)) as T;
      } catch {
        // Fall through to array / error check
      }
    }
    const arrStart = unfenced.indexOf('[');
    const arrEnd = unfenced.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      try {
        return JSON.parse(unfenced.slice(arrStart, arrEnd + 1)) as T;
      } catch {
        // Fall through
      }
    }
    if (fallback !== undefined) return fallback;
    throw new Error('ساختار خروجی هوش مصنوعی قابل خواندن نبود.');
  }
}

export async function runWithAiTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = 'AI_TIMEOUT'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function formatGeminiErrorSummary(err: unknown, modelId: string): {
  persianReason: string;
  isRateLimit: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (raw.includes('429') || /rate\s*limit|quota|resource_exhausted/i.test(raw)) {
    return {
      isRateLimit: true,
      persianReason: `سقف مصرف رایگان مدل ${modelId} موقتاً پر شده است (بازگشت خودکار به موتور محلی)`,
    };
  }
  if (raw.includes('401') || raw.includes('403') || /api[_\s]?key|permission|unauthorized/i.test(raw)) {
    return {
      isRateLimit: false,
      persianReason: `کلید یا دسترسی مدل ${modelId} معتبر نیست (بازگشت به موتور محلی)`,
    };
  }
  if (raw.includes('404') || /not\s*found|unsupported/i.test(raw)) {
    return {
      isRateLimit: false,
      persianReason: `مدل ${modelId} در این حساب در دسترس نیست (بازگشت به موتور محلی)`,
    };
  }
  if (raw.includes('TIMEOUT') || raw.includes('503') || /high demand|unavailable/i.test(raw)) {
    return {
      isRateLimit: false,
      persianReason: `سرویس ${modelId} موقتاً شلوغ یا کند بود (بازگشت خودکار به مسیر پشتیبان)`,
    };
  }
  return {
    isRateLimit: false,
    persianReason: `خطای موقت سرویس آنلاین ${modelId} (بازگشت به موتور محلی)`,
  };
}

export function recordAiOnlineSuccess(modelId: string): AiRuntimeStatus {
  const status: AiRuntimeStatus = {
    mode: 'online',
    model: modelId,
    fallbackUsed: false,
  };
  runtimeTelemetry = {
    status,
    cooldownUntilMs: 0,
  };
  return status;
}

export function recordAiFallback(
  attemptedModel: string,
  err: unknown,
  cooldownMs = 45_000
): AiRuntimeStatus {
  const { persianReason, isRateLimit } = formatGeminiErrorSummary(err, attemptedModel);
  const status: AiRuntimeStatus = {
    mode: 'local',
    model: 'local-persian-rules',
    attemptedModel,
    fallbackUsed: true,
    reason: persianReason,
  };
  runtimeTelemetry = {
    status,
    cooldownUntilMs: isRateLimit ? Date.now() + cooldownMs : Date.now() + 8_000,
  };
  return status;
}

export function getActiveFallbackCooldown(): AiRuntimeStatus | null {
  if (!runtimeTelemetry) return null;
  if (Date.now() < runtimeTelemetry.cooldownUntilMs && runtimeTelemetry.status.fallbackUsed) {
    return runtimeTelemetry.status;
  }
  return null;
}

export function clearAiRuntimeCooldown(): void {
  runtimeTelemetry = null;
}

export function getDefaultAiStatus(preferredMode?: 'gemini' | 'local'): AiRuntimeStatus {
  const envMode = (preferredMode ?? process.env.AI_PROVIDER ?? 'gemini').toLowerCase();
  if (envMode === 'local') {
    return {
      mode: 'local',
      model: 'local-persian-rules',
      fallbackUsed: false,
      reason: 'انتخاب کاربر (حالت محلی)',
    };
  }
  if (!isGeminiConfigured()) {
    return {
      mode: 'local',
      model: 'local-persian-rules',
      fallbackUsed: true,
      reason: 'کلید Gemini تنظیم نشده است',
    };
  }
  const activeFallback = getActiveFallbackCooldown();
  if (activeFallback) {
    return activeFallback;
  }
  if (runtimeTelemetry && Date.now() - Math.max(0, runtimeTelemetry.cooldownUntilMs) < 300_000) {
    return runtimeTelemetry.status;
  }
  return {
    mode: 'online',
    model: AI_MODELS.fastMultimodal,
    fallbackUsed: false,
  };
}
