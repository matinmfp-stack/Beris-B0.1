import { normalizePersianText, toPersianDigits } from './persian.ts';

const JALALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

const PERSIAN_WEEKDAYS = [
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنج‌شنبه',
  'جمعه',
  'شنبه',
] as const;

export interface JalaliDateInfo {
  jy: number;
  jm: number;
  jd: number;
  formatted: string; // ۱۴۰۵/۰۹/۲۳
  formattedAscii: string; // 1405/09/23
  monthName: string;
  weekdayName: string;
  fullFormatted: string; // دوشنبه ۲۳ آذر ۱۴۰۵
}

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - div(a, b) * b;
}

export function gregorianToJalali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } {
  const gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    div(gy2 + 3, 4) -
    div(gy2 + 99, 100) +
    div(gy2 + 399, 400) +
    gd +
    gdm[gm - 1];
  let jy = -1595 + 33 * div(days, 12053);
  days = mod(days, 12053);
  jy += 4 * div(days, 1461);
  days = mod(days, 1461);
  if (days > 365) {
    jy += div(days - 1, 365);
    days = mod(days - 1, 365);
  }
  const jm = days < 186 ? 1 + div(days, 31) : 7 + div(days - 186, 30);
  const jd = 1 + (days < 186 ? mod(days, 31) : mod(days - 186, 30));
  return { jy, jm, jd };
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  const jy2 = jy + 1595;
  let days =
    -355668 +
    365 * jy2 +
    div(jy2, 33) * 8 +
    div(mod(jy2, 33) + 3, 4) +
    jd +
    (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  let gy = 400 * div(days, 146097);
  days = mod(days, 146097);
  if (days > 36524) {
    gy += 100 * div(--days, 36524);
    days = mod(days, 36524);
    if (days >= 365) days++;
  }
  gy += 4 * div(days, 1461);
  days = mod(days, 1461);
  if (days > 365) {
    gy += div(days - 1, 365);
    days = mod(days - 1, 365);
  }
  let gd = days + 1;
  const salA = [0, 31, (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > salA[gm]; gm++) {
    gd -= salA[gm];
  }
  return { gy, gm, gd };
}

export function parseIsoDateParts(isoDate: string): { year: number; month: number; day: number } {
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`تاریخ نامعتبر: ${isoDate}`);
  }
  return { year: parts[0], month: parts[1], day: parts[2] };
}

export function toIsoDateString(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function jalaliToIsoDate(jy: number, jm: number, jd: number): string {
  const { gy, gm, gd } = jalaliToGregorian(jy, jm, jd);
  return `${String(gy).padStart(4, '0')}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

export function toJalali(input: Date | string): JalaliDateInfo {
  const iso = typeof input === 'string' ? input.slice(0, 10) : toIsoDateString(input);
  const { year, month, day } = parseIsoDateParts(iso);
  const { jy, jm, jd } = gregorianToJalali(year, month, day);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const weekdayName = PERSIAN_WEEKDAYS[utcDate.getUTCDay()] ?? '';
  const monthName = JALALI_MONTH_NAMES[jm - 1] ?? '';
  const formattedAscii = `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
  const formatted = toPersianDigits(formattedAscii);
  const fullFormatted = `${weekdayName} ${toPersianDigits(jd)} ${monthName} ${toPersianDigits(jy)}`;
  return {
    jy,
    jm,
    jd,
    formatted,
    formattedAscii,
    monthName,
    weekdayName,
    fullFormatted,
  };
}

export function jalaliDateLabel(isoDate: string): string {
  return toJalali(isoDate).formatted;
}

export function jalaliLongLabel(isoDate: string): string {
  return toJalali(isoDate).fullFormatted;
}

export function addDaysIso(isoDate: string, days: number): string {
  const { year, month, day } = parseIsoDateParts(isoDate);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return toIsoDateString(dt);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = parseIsoDateParts(fromIso);
  const b = parseIsoDateParts(toIso);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isJalaliLeapYear(jy: number): boolean {
  const breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
  let jp = breaks[0];
  let jump = 0;
  for (let i = 1; i < breaks.length; i++) {
    const jm = breaks[i];
    jump = jm - jp;
    if (jy < jm) break;
    jp = jm;
  }
  let n = jy - jp;
  if (jump - n < 6) n = n - jump + Math.trunc((jump + 4) / 33) * 33;
  let leap = (((n + 1) % 33) - 1) % 4;
  if (leap === -1) leap = 4;
  return leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

/**
 * Resolves spoken Persian relative dates against a base ISO date:
 * "امروز", "فردا", "پس‌فردا", "هفته بعد", "آخر ماه", "ماه بعد / یکماهه", "دو ماهه"
 */
export function resolveRelativePersianDate(
  text: string,
  baseIso: string = todayIsoDate()
): { isoDate: string; daysDelta: number; labelFa: string } | null {
  const clean = normalizePersianText(text);
  if (!clean) return null;

  if (clean.includes('پس فردا') || clean.includes('پسفردا')) {
    return { isoDate: addDaysIso(baseIso, 2), daysDelta: 2, labelFa: 'پس‌فردا' };
  }
  if (clean.includes('فردا')) {
    return { isoDate: addDaysIso(baseIso, 1), daysDelta: 1, labelFa: 'فردا' };
  }
  if (clean.includes('امروز') || clean.includes('نقدی')) {
    return { isoDate: baseIso, daysDelta: 0, labelFa: 'امروز' };
  }
  if (clean.includes('اخر ماه') || clean.includes('آخر ماه') || clean.includes('سر ماه')) {
    const j = toJalali(baseIso);
    const lastDay = jalaliMonthLength(j.jy, j.jm);
    const isoDate = jalaliToIsoDate(j.jy, j.jm, lastDay);
    const daysDelta = Math.max(0, diffDaysIso(baseIso, isoDate));
    return { isoDate, daysDelta, labelFa: `آخر ${j.monthName}` };
  }
  if (clean.includes('دو هفته')) {
    return { isoDate: addDaysIso(baseIso, 14), daysDelta: 14, labelFa: 'دو هفته دیگر' };
  }
  if (clean.includes('هفته بعد') || clean.includes('یک هفته') || clean.includes('هفتگی')) {
    return { isoDate: addDaysIso(baseIso, 7), daysDelta: 7, labelFa: 'هفته بعد' };
  }
  if (clean.includes('دو ماه') || clean.includes('دوماهه')) {
    return { isoDate: addDaysIso(baseIso, 60), daysDelta: 60, labelFa: 'دو ماهه' };
  }
  if (
    clean.includes('ماه بعد') ||
    clean.includes('یک ماه') ||
    clean.includes('یکماهه') ||
    clean.includes('۳۰ روز') ||
    clean.includes('30 روز')
  ) {
    return { isoDate: addDaysIso(baseIso, 30), daysDelta: 30, labelFa: 'یک ماهه' };
  }
  return null;
}
