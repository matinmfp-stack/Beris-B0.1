import { formatNumberFa } from './persian.ts';

/**
 * Documented base currency unit:
 * All monetary amounts in the database and accounting engine are stored
 * exclusively as safe integers in RIALS (`BASE_CURRENCY_UNIT = 'RIAL'`).
 * Never use floating-point numbers for money.
 * UI presents amounts in TOMAN (1 Toman = 10 Rials) using deterministic integer conversion.
 */
export const BASE_CURRENCY_UNIT = 'RIAL' as const;
export const RIALS_PER_TOMAN = 10 as const;

export function assertIntegerRial(value: number, fieldName = 'مبلغ'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`${fieldName} باید عدد صحیح (ریال) باشد؛ مقدار نامعتبر دریافت شد: ${String(value)}`);
  }
  return value;
}

export function assertNonNegativeRial(value: number, fieldName = 'مبلغ'): number {
  assertIntegerRial(value, fieldName);
  if (value < 0) {
    throw new Error(`${fieldName} نمی‌تواند منفی باشد.`);
  }
  return value;
}

export function roundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new Error('پارامترهای گردکردن عدد صحیح نیستند.');
  }
  const sign = numerator < 0 ? -1 : 1;
  const absNum = Math.abs(numerator);
  return sign * Math.trunc((absNum * 2 + denominator) / (2 * denominator));
}

export function applyBasisPoints(amountRial: number, bps: number): number {
  assertIntegerRial(amountRial, 'مبلغ پایه');
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
    throw new Error('نرخ درصدی (bps) نامعتبر است.');
  }
  return roundHalfUp(amountRial * bps, 10000);
}

export function tomanToRial(toman: number): number {
  if (!Number.isSafeInteger(toman)) {
    throw new Error('مبلغ تومان باید عدد صحیح باشد.');
  }
  const rial = toman * RIALS_PER_TOMAN;
  assertIntegerRial(rial, 'تبدیل تومان به ریال');
  return rial;
}

export function rialToToman(rial: number): number {
  assertIntegerRial(rial, 'ریال');
  return roundHalfUp(rial, RIALS_PER_TOMAN);
}

export function formatToman(
  rial: number,
  options: { withUnit?: boolean; signed?: boolean } = {}
): string {
  const { withUnit = true, signed = false } = options;
  assertIntegerRial(rial, 'مبلغ نمایش');
  const toman = rialToToman(rial);
  const formatted =
    signed && toman > 0 ? `\u2066+${formatNumberFa(toman)}\u2069` : formatNumberFa(toman);
  return withUnit ? `${formatted} تومان` : formatted;
}

export function formatRial(rial: number, withUnit = true, signed = false): string {
  assertIntegerRial(rial, 'مبلغ ریالی');
  const formatted =
    signed && rial > 0 ? `\u2066+${formatNumberFa(rial)}\u2069` : formatNumberFa(rial);
  return withUnit ? `${formatted} ریال` : formatted;
}
