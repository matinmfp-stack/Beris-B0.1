import { createContext, useContext } from 'react';
import { jalaliDateLabel, jalaliLongLabel } from '../engine/jalali.ts';
import { formatRial, formatToman, rialToToman } from '../engine/money.ts';
import { formatNumberFa, toPersianDigits } from '../engine/persian.ts';
import type { AppLanguage } from '../engine/types.ts';

export interface I18nContextValue {
  lang: AppLanguage;
  dir: 'rtl' | 'ltr';
  currencyDisplay: 'toman' | 'rial';
  t: (fa: string, en: string) => string;
  formatMoney: (rial: number, signed?: boolean) => string;
  formatNum: (val: number | string) => string;
  formatDate: (iso: string, long?: boolean) => string;
}

const defaultCtx: I18nContextValue = {
  lang: 'fa',
  dir: 'rtl',
  currencyDisplay: 'toman',
  t: (fa) => fa,
  formatMoney: (rial, signed) => formatToman(rial, { signed }),
  formatNum: (val) => toPersianDigits(val),
  formatDate: (iso, long) => (long ? jalaliLongLabel(iso) : jalaliDateLabel(iso)),
};

export const I18nContext = createContext<I18nContextValue>(defaultCtx);

export function buildI18nValue(
  lang: AppLanguage,
  currencyDisplay: 'toman' | 'rial' = 'toman'
): I18nContextValue {
  const dir = lang === 'en' ? 'ltr' : 'rtl';
  return {
    lang,
    dir,
    currencyDisplay,
    t: (fa: string, en: string) => (lang === 'en' ? en : fa),
    formatMoney: (rial: number, signed = false) => {
      if (lang === 'en') {
        const val = currencyDisplay === 'rial' ? rial : rialToToman(rial);
        const prefix = signed && val > 0 ? '+' : '';
        return `${prefix}${val.toLocaleString('en-US')} ${currencyDisplay === 'rial' ? 'IRR' : 'Toman'}`;
      }
      return currencyDisplay === 'rial' ? formatRial(rial, true, signed) : formatToman(rial, { signed });
    },
    formatNum: (val: number | string) => {
      if (lang === 'en') {
        return typeof val === 'number' ? val.toLocaleString('en-US') : String(val);
      }
      return typeof val === 'number' ? formatNumberFa(val) : toPersianDigits(val);
    },
    formatDate: (iso: string, long = false) => {
      if (lang === 'en') {
        return iso.slice(0, 10);
      }
      return long ? jalaliLongLabel(iso) : jalaliDateLabel(iso);
    },
  };
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
