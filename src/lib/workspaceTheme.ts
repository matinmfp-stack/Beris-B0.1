import type { RoleId } from '../engine/osContracts.ts';
import type { ShellPillarId } from '../navigation/navigationRegistry.ts';

export type AccentSwatchId =
  | 'teal'
  | 'indigo'
  | 'emerald'
  | 'sky'
  | 'violet'
  | 'amber'
  | 'rose'
  | 'cobalt'
  | 'plum'
  | 'cyan';

export type AccentThemeId = 'role' | 'person' | 'auto' | AccentSwatchId;

export interface AccentThemeOption {
  id: AccentSwatchId;
  labelFa: string;
  labelEn: string;
  swatchLight: string;
  swatchDark: string;
}

export const ACCENT_THEME_OPTIONS: readonly AccentThemeOption[] = [
  { id: 'teal', labelFa: 'فیروزه‌ای بریس', labelEn: 'Beris Teal', swatchLight: '#0B877A', swatchDark: '#2DD4BF' },
  { id: 'indigo', labelFa: 'نیلی مالی', labelEn: 'Indigo', swatchLight: '#4F46E5', swatchDark: '#818CF8' },
  { id: 'emerald', labelFa: 'سبز فروش', labelEn: 'Emerald', swatchLight: '#059669', swatchDark: '#34D399' },
  { id: 'amber', labelFa: 'کهربایی خرید', labelEn: 'Amber', swatchLight: '#B45309', swatchDark: '#FBBF24' },
  { id: 'sky', labelFa: 'لاجوردی انبار', labelEn: 'Sky Blue', swatchLight: '#0284C7', swatchDark: '#38BDF8' },
  { id: 'rose', labelFa: 'یاقوتی منابع انسانی', labelEn: 'Rose', swatchLight: '#BE123C', swatchDark: '#FB7185' },
  { id: 'violet', labelFa: 'بنفش تخصصی', labelEn: 'Violet', swatchLight: '#7C3AED', swatchDark: '#A78BFA' },
  { id: 'cobalt', labelFa: 'آبی کبالت', labelEn: 'Cobalt', swatchLight: '#2563EB', swatchDark: '#60A5FA' },
  { id: 'plum', labelFa: 'ارغوانی ملایم', labelEn: 'Plum', swatchLight: '#A21CAF', swatchDark: '#E879F9' },
  { id: 'cyan', labelFa: 'آبی فیروزه‌ای روشن', labelEn: 'Cyan', swatchLight: '#0E7490', swatchDark: '#22D3EE' },
] as const;

export const ROLE_DEFAULT_ACCENT: Record<RoleId, AccentSwatchId> = {
  admin: 'teal',
  accountant: 'indigo',
  sales: 'emerald',
  buyer: 'amber',
  warehouse: 'sky',
  hr: 'rose',
  medical_plugin: 'violet',
  restricted: 'cyan',
};

export const ROLE_ACCENT_META: ReadonlyArray<{
  role: RoleId;
  labelFa: string;
  labelEn: string;
  accent: AccentSwatchId;
}> = [
  { role: 'admin', labelFa: 'مدیر / مالک', labelEn: 'Owner / Admin', accent: 'teal' },
  { role: 'accountant', labelFa: 'حسابدار', labelEn: 'Accountant', accent: 'indigo' },
  { role: 'sales', labelFa: 'فروشنده', labelEn: 'Sales', accent: 'emerald' },
  { role: 'buyer', labelFa: 'مسئول خرید', labelEn: 'Buyer', accent: 'amber' },
  { role: 'warehouse', labelFa: 'انباردار', labelEn: 'Warehouse', accent: 'sky' },
  { role: 'hr', labelFa: 'منابع انسانی', labelEn: 'HR', accent: 'rose' },
  { role: 'medical_plugin', labelFa: 'فروش تخصصی پزشکی', labelEn: 'Medical Sales', accent: 'violet' },
];

export const WORKSPACE_DEFAULT_ACCENT: Record<ShellPillarId, AccentSwatchId> = {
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
  accent: AccentSwatchId;
}> = [
  { pillar: 'home', labelFa: 'خانه', labelEn: 'Home', accent: 'teal' },
  { pillar: 'work_center', labelFa: 'مرکز کار', labelEn: 'Work Center', accent: 'indigo' },
  { pillar: 'business_space', labelFa: 'فضای کسب‌وکار', labelEn: 'Business', accent: 'emerald' },
  { pillar: 'intelligence', labelFa: 'هوشمندی', labelEn: 'Intelligence', accent: 'sky' },
  { pillar: 'ai_workforce', labelFa: 'نیروی هوشمند', labelEn: 'AI Team', accent: 'violet' },
  { pillar: 'system_admin', labelFa: 'مدیریت سیستم', labelEn: 'Admin', accent: 'amber' },
];

const ALL_SWATCH_IDS: readonly AccentSwatchId[] = ACCENT_THEME_OPTIONS.map((o) => o.id);

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getRoleAccent(roleId?: RoleId | null): AccentSwatchId {
  if (!roleId) return 'teal';
  return ROLE_DEFAULT_ACCENT[roleId] ?? 'teal';
}

export function getPersonAccent(
  personKey: string,
  fallbackRole?: RoleId | null
): AccentSwatchId {
  const cleaned = personKey.trim().toLowerCase();
  if (!cleaned) return getRoleAccent(fallbackRole);
  const idx = hashString(cleaned) % ALL_SWATCH_IDS.length;
  return ALL_SWATCH_IDS[idx] ?? 'teal';
}

/**
 * Assigns distinct, deterministic accent colors to every person in a team list.
 * Minimizes collisions across teammates (up to 10 completely unique colors first).
 */
export function buildTeamAccentMap(
  people: ReadonlyArray<{ id: string; name?: string; roleId?: RoleId }>
): Record<string, AccentSwatchId> {
  const map: Record<string, AccentSwatchId> = {};
  const used = new Set<AccentSwatchId>();

  for (const person of people) {
    const seed = `${person.id}:${person.name ?? ''}`.trim().toLowerCase();
    const preferredIdx = hashString(seed) % ALL_SWATCH_IDS.length;
    let chosen: AccentSwatchId = ALL_SWATCH_IDS[preferredIdx];

    if (used.size < ALL_SWATCH_IDS.length && used.has(chosen)) {
      for (let step = 1; step < ALL_SWATCH_IDS.length; step++) {
        const candidate = ALL_SWATCH_IDS[(preferredIdx + step) % ALL_SWATCH_IDS.length];
        if (!used.has(candidate)) {
          chosen = candidate;
          break;
        }
      }
    }

    map[person.id] = chosen;
    used.add(chosen);
  }

  return map;
}

export function getIdentityInitials(name?: string | null): string {
  const cleaned = (name ?? '').trim();
  if (!cleaned) return 'ک';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`;
  }
  return cleaned.slice(0, 2);
}

export function resolveEffectiveAccent(
  accentTheme: AccentThemeId,
  activePillar: ShellPillarId,
  roleId?: RoleId | null,
  personKey?: string | null
): AccentSwatchId {
  if (accentTheme === 'role') {
    return getRoleAccent(roleId);
  }
  if (accentTheme === 'person') {
    return getPersonAccent(personKey ?? '', roleId);
  }
  if (accentTheme === 'auto') {
    return WORKSPACE_DEFAULT_ACCENT[activePillar] ?? 'teal';
  }
  return accentTheme;
}

export function getAccentSwatch(accent: AccentSwatchId, darkMode = false): string {
  const found = ACCENT_THEME_OPTIONS.find((opt) => opt.id === accent);
  if (!found) return darkMode ? '#2DD4BF' : '#0B877A';
  return darkMode ? found.swatchDark : found.swatchLight;
}

export function getAccentMeta(accent: AccentSwatchId): AccentThemeOption {
  return (
    ACCENT_THEME_OPTIONS.find((opt) => opt.id === accent) ?? ACCENT_THEME_OPTIONS[0]
  );
}
