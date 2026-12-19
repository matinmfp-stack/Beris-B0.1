import type { ShellPillarId } from '../navigation/navigationRegistry.ts';

export type AccentThemeId =
  | 'auto'
  | 'teal'
  | 'indigo'
  | 'emerald'
  | 'sky'
  | 'violet'
  | 'amber'
  | 'rose';

export interface AccentThemeOption {
  id: Exclude<AccentThemeId, 'auto'>;
  labelFa: string;
  labelEn: string;
  swatchLight: string;
  swatchDark: string;
}

export const ACCENT_THEME_OPTIONS: readonly AccentThemeOption[] = [
  { id: 'teal', labelFa: 'فیروزه‌ای بریس', labelEn: 'Beris Teal', swatchLight: '#0B877A', swatchDark: '#2DD4BF' },
  { id: 'indigo', labelFa: 'نیلی عملیاتی', labelEn: 'Indigo', swatchLight: '#4F46E5', swatchDark: '#818CF8' },
  { id: 'emerald', labelFa: 'سبز تجاری', labelEn: 'Emerald', swatchLight: '#059669', swatchDark: '#34D399' },
  { id: 'sky', labelFa: 'لاجوردی تحلیلی', labelEn: 'Sky Blue', swatchLight: '#0284C7', swatchDark: '#38BDF8' },
  { id: 'violet', labelFa: 'بنفش هوشمند', labelEn: 'Violet', swatchLight: '#7C3AED', swatchDark: '#A78BFA' },
  { id: 'amber', labelFa: 'کهربایی گرم', labelEn: 'Amber', swatchLight: '#B45309', swatchDark: '#FBBF24' },
  { id: 'rose', labelFa: 'یاقوتی ملایم', labelEn: 'Rose', swatchLight: '#BE123C', swatchDark: '#FB7185' },
] as const;

export const WORKSPACE_DEFAULT_ACCENT: Record<ShellPillarId, Exclude<AccentThemeId, 'auto'>> = {
  home: 'teal',
  work_center: 'indigo',
  business_space: 'emerald',
  intelligence: 'sky',
  ai_workforce: 'violet',
  system_admin: 'amber',
};

export const WORKSPACE_ACCENT_META: ReadonlyArray<{
  pillar: ShellPillarId;
  labelFa: string;
  labelEn: string;
  accent: Exclude<AccentThemeId, 'auto'>;
}> = [
  { pillar: 'home', labelFa: 'خانه', labelEn: 'Home', accent: 'teal' },
  { pillar: 'work_center', labelFa: 'مرکز کار', labelEn: 'Work Center', accent: 'indigo' },
  { pillar: 'business_space', labelFa: 'فضای کسب‌وکار', labelEn: 'Business', accent: 'emerald' },
  { pillar: 'intelligence', labelFa: 'هوشمندی', labelEn: 'Intelligence', accent: 'sky' },
  { pillar: 'ai_workforce', labelFa: 'نیروی هوشمند', labelEn: 'AI Team', accent: 'violet' },
  { pillar: 'system_admin', labelFa: 'مدیریت سیستم', labelEn: 'Admin', accent: 'amber' },
];

export function resolveEffectiveAccent(
  accentTheme: AccentThemeId,
  activePillar: ShellPillarId
): Exclude<AccentThemeId, 'auto'> {
  if (accentTheme === 'auto') {
    return WORKSPACE_DEFAULT_ACCENT[activePillar] ?? 'teal';
  }
  return accentTheme;
}

export function getAccentSwatch(accent: Exclude<AccentThemeId, 'auto'>, darkMode = false): string {
  const found = ACCENT_THEME_OPTIONS.find((opt) => opt.id === accent);
  if (!found) return darkMode ? '#2DD4BF' : '#0B877A';
  return darkMode ? found.swatchDark : found.swatchLight;
}
