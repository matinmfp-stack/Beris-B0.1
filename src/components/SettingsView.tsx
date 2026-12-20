import { useState } from 'react';
import { Building2, Cpu, FileSpreadsheet, KeyRound, Moon, Palette, Shield, Sun, Wifi, WifiOff } from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import { toPersianDigits } from '../engine/persian.ts';
import type { UserPolicy } from '../engine/osContracts.ts';
import type {
  AppLanguage,
  EnabledModule,
  InventoryValuationMethod,
  UiExperienceMode,
  UserRole,
} from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { ACCENT_THEME_OPTIONS } from '../lib/workspaceTheme.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { PersonalizeSheet } from './PersonalizeSheet.tsx';
import { UserPoliciesPanel } from './UserPoliciesPanel.tsx';

interface SettingsViewProps {
  workspace: WorkspaceSnapshot;
  currentRole: UserRole;
  aiProviderMode: 'gemini' | 'local';
  darkMode: boolean;
  simulateOffline: boolean;
  onToggleDarkMode: () => void;
  onChangeAiProvider: (mode: 'gemini' | 'local') => void;
  onToggleSimulateOffline: () => void;
  onUpdateSettings: (patch: {
    enableMoadianPrep?: boolean;
    defaultTaxRateBps?: number;
    language?: AppLanguage;
    currencyDisplay?: 'toman' | 'rial';
    enabledModules?: EnabledModule[];
    uiMode?: UiExperienceMode;
    inventoryValuationMethod?: InventoryValuationMethod;
  }) => Promise<void>;
  onSwitchRoleDemo: (role: UserRole) => Promise<void>;
  onClaimOwnerPassword: (password: string) => Promise<void>;
  onCreateBusiness: (data: {
    businessName: string;
    tradeSegment: string;
    ownerName: string;
    phoneOrEmail: string;
    password: string;
  }) => Promise<void>;
  onImportCsvRows: (kind: 'parties' | 'products', rows: Array<Record<string, unknown>>) => Promise<void>;
  onOpenImportWizard?: () => void;
  onSaveUserPolicy?: (userId: string, patch: Partial<UserPolicy>) => Promise<void>;
  onOpenPolicies?: () => void;
  onOpenExtensions?: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'مالک (دسترسی کامل)',
  accountant: 'حسابدار (اسناد، قفل دوره، گزارش)',
  salesperson: 'فروشنده (فاکتور، چک، مشتری)',
  warehouse: 'انباردار (موجودی کالا)',
  buyer: 'مسئول خرید و تدارکات (تأمین و سفارش)',
  hr: 'منابع انسانی و پرسنل',
  restricted: 'دسترسی محدود',
};

export function SettingsView({
  workspace,
  currentRole,
  aiProviderMode,
  darkMode,
  simulateOffline,
  onToggleDarkMode,
  onChangeAiProvider,
  onToggleSimulateOffline,
  onUpdateSettings,
  onSwitchRoleDemo,
  onClaimOwnerPassword,
  onCreateBusiness,
  onImportCsvRows,
  onOpenImportWizard,
  onSaveUserPolicy,
  onOpenPolicies,
  onOpenExtensions,
}: SettingsViewProps) {
  const { t, lang } = useI18n();
  const wsCtx = useWorkspaceContext();
  const [personalizeOpen, setPersonalizeOpen] = useState(false);
  const [ownerPass, setOwnerPass] = useState('');
  const [newBizName, setNewBizName] = useState('');
  const [newBizTrade, setNewBizTrade] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newOwnerLogin, setNewOwnerLogin] = useState('');
  const [newOwnerPass, setNewOwnerPass] = useState('');
  const [csvText, setCsvText] = useState('');
  const [csvKind, setCsvKind] = useState<'parties' | 'products'>('parties');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const currentLang = workspace.business.settings.language ?? 'fa';
  const currentCurrency = workspace.business.settings.currencyDisplay ?? 'toman';
  const currentUiMode: UiExperienceMode = workspace.business.settings.uiMode ?? 'pro';
  const currentValuationMethod: InventoryValuationMethod =
    workspace.business.settings.inventoryValuationMethod ?? 'weighted_avg';
  const enabledModules = workspace.business.settings.enabledModules ?? [];
  const medicalEnabled = enabledModules.includes('medical_supplies');
  const hrEnabled = enabledModules.includes('hr_payroll');
  const assetsEnabled = enabledModules.includes('fixed_assets');
  const allAdvancedEnabled = medicalEnabled && hrEnabled && assetsEnabled;
  const anyAdvancedEnabled = medicalEnabled || hrEnabled || assetsEnabled;

  const toggleModule = (mod: EnabledModule) => {
    const next = enabledModules.includes(mod)
      ? enabledModules.filter((m) => m !== mod)
      : [...enabledModules, mod];
    onUpdateSettings({ enabledModules: next });
  };

  const toggleAllAdvancedModules = () => {
    const next: EnabledModule[] = allAdvancedEnabled
      ? []
      : ['medical_supplies', 'hr_payroll', 'fixed_assets'];
    onUpdateSettings({ enabledModules: next });
  };

  const handleImport = async () => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const rows = lines.map((line) => {
      const cols = line.split(/[,،;\t]/).map((c) => c.trim());
      if (csvKind === 'parties') {
        return { name: cols[0], phone: cols[1] ?? '', type: cols[2] === 'تامین' ? 'supplier' : 'customer' };
      }
      const priceToman = parseInt(cols[1] ?? '0', 10) || 0;
      const qty = parseInt(cols[2] ?? '0', 10) || 0;
      return { name: cols[0], unitPriceRial: priceToman * 10, stockQty: qty, unit: cols[3] || 'عدد' };
    });

    await onImportCsvRows(csvKind, rows);
    setCsvText('');
    setStatusMsg(`${toPersianDigits(rows.length)} ردیف با موفقیت وارد شد.`);
  };

  return (
    <div className="space-y-5 pb-8">
      <div>
        <h1 className="text-2xl font-bold">تنظیمات، امنیت و نقش‌ها</h1>
        <p className="text-sm text-[var(--text-secondary)] mt-0.5">
          مدیریت دسترسی‌ها، موتور هوش مصنوعی قابل تعویض، حالت آفلاین و آماده‌سازی سامانه مودیان
        </p>
      </div>

      {statusMsg && (
        <div className="soft-card p-3.5 text-sm text-[var(--status-success)] font-medium">{statusMsg}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Appearance & Offline Mode */}
        <section className="soft-card p-5 space-y-4">
          <h2 className="text-base font-semibold">ظاهر و رفتار آفلاین</h2>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {darkMode ? <Moon className="w-5 h-5 text-[var(--brand-gold)]" /> : <Sun className="w-5 h-5 text-[var(--brand-gold)]" />}
              <div>
                <div className="text-sm font-medium">حالت شب / روز</div>
                <div className="text-xs text-[var(--text-secondary)]">پشتیبانی کامل از پس‌زمینه تیره و روشن</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="min-h-[40px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
            >
              {darkMode ? 'روشن کن' : 'تیره کن'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
            <div className="flex items-center gap-2.5">
              {simulateOffline ? (
                <WifiOff className="w-5 h-5 text-[var(--status-warning)]" />
              ) : (
                <Wifi className="w-5 h-5 text-[var(--status-success)]" />
              )}
              <div>
                <div className="text-sm font-medium">شبیه‌سازی قطع اینترنت (تست آفلاین)</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  ثبت‌ها در صف محلی ذخیره شده و پس از اتصال ارسال می‌شوند
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleSimulateOffline}
              className={`min-h-[40px] px-4 rounded-full text-xs font-medium cursor-pointer ${
                simulateOffline
                  ? 'bg-[var(--brand-gold-soft)] text-[var(--brand-gold)]'
                  : 'bg-[var(--bg-surface-muted)] text-[var(--text-primary)]'
              }`}
            >
              {simulateOffline ? 'آفلاین (وصل شو)' : 'آنلاین (قطع تست)'}
            </button>
          </div>

          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Palette className="w-5 h-5 text-[var(--brand-primary)]" />
                <div>
                  <div className="text-sm font-medium">رنگ‌بندی نقش، شخص و محیط‌های کاری</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    رنگ متفاوت برای هر عنوان کاری، هر کاربر یا هر محیط کاری و چیدمان منو
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPersonalizeOpen(true)}
                className="min-h-[38px] px-3.5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold cursor-pointer transition-colors shrink-0"
              >
                شخصی‌سازی
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'role', label: 'هر نقش / عنوان کاری' },
                  { id: 'person', label: 'هر شخص' },
                  { id: 'auto', label: 'هر محیط کاری' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => wsCtx.setAccentTheme(mode.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer transition-colors ${
                    wsCtx.uiPrefs.accentTheme === mode.id
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
              {ACCENT_THEME_OPTIONS.map((opt) => {
                const active = wsCtx.uiPrefs.accentTheme === opt.id;
                const swatch = darkMode ? opt.swatchDark : opt.swatchLight;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => wsCtx.setAccentTheme(opt.id)}
                    title={opt.labelFa}
                    aria-label={opt.labelFa}
                    className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                      active ? 'ring-2 ring-offset-2 ring-[var(--brand-primary)] scale-110' : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                );
              })}
            </div>
          </div>

          <PersonalizeSheet
            open={personalizeOpen}
            onClose={() => setPersonalizeOpen(false)}
            darkMode={darkMode}
            isEn={lang === 'en'}
          />
        </section>

        {/* Swappable AI & Moadian Prep */}
        <section className="soft-card p-5 space-y-4">
          <h2 className="text-base font-semibold">هوش مصنوعی و ماژول‌های اختیاری</h2>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Cpu className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>ارائه‌دهنده دستیار (قابل تعویض)</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChangeAiProvider('gemini')}
                className={`p-3 rounded-xl border text-right text-xs cursor-pointer ${
                  aiProviderMode === 'gemini'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/60 font-semibold'
                    : 'border-[var(--border-hairline)]'
                }`}
              >
                <div>مدل ابری (Gemini 4)</div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">پشتیبانی از عکس فاکتور و متن</div>
              </button>
              <button
                type="button"
                onClick={() => onChangeAiProvider('local')}
                className={`p-3 rounded-xl border text-right text-xs cursor-pointer ${
                  aiProviderMode === 'local'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/60 font-semibold'
                    : 'border-[var(--border-hairline)]'
                }`}
              >
                <div>موتور بومی فارسی</div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">بدون نیاز به سرویس خارجی</div>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
            <div>
              <div className="text-sm font-medium">{t('زبان و جهت رابط کاربری', 'Language & Direction')}</div>
              <div className="text-xs text-[var(--text-secondary)]">
                {t('پشتیبانی کامل از فارسی (راست‌به‌چپ + شمسی) و انگلیسی (چپ‌به‌راست)', 'Switch between Persian (RTL + Jalali) and English (LTR)')}
              </div>
            </div>
            <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-1 text-xs">
              <button
                type="button"
                onClick={() => onUpdateSettings({ language: 'fa' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentLang === 'fa' ? 'bg-[var(--brand-primary)] text-white font-semibold' : ''
                }`}
              >
                فارسی
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ language: 'en' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentLang === 'en' ? 'bg-[var(--brand-primary)] text-white font-semibold' : ''
                }`}
              >
                English
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
            <div>
              <div className="text-sm font-medium">{t('واحد نمایش مبالغ', 'Display Currency')}</div>
              <div className="text-xs text-[var(--text-secondary)]">
                {t('ذخیره‌سازی همیشه به ریال صحیح انجام می‌شود', 'Storage is always integer Rial')}
              </div>
            </div>
            <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-1 text-xs">
              <button
                type="button"
                onClick={() => onUpdateSettings({ currencyDisplay: 'toman' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentCurrency === 'toman' ? 'bg-[var(--brand-primary)] text-white font-semibold' : ''
                }`}
              >
                {t('تومان', 'Toman')}
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ currencyDisplay: 'rial' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentCurrency === 'rial' ? 'bg-[var(--brand-primary)] text-white font-semibold' : ''
                }`}
              >
                {t('ریال', 'IRR')}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
            <div>
              <div className="text-sm font-medium">{t('سطح رابط کاربری (ساده / حرفه‌ای)', 'Interface Mode (Simple / Pro)')}</div>
              <div className="text-xs text-[var(--text-secondary)]">
                {t(
                  'ساده: تمرکز بر فروش، چک و دستیار؛ حرفه‌ای: دفتر روزنامه، سند دستی، مغایرت‌گیری و تحلیل ABC',
                  'Simple: focused daily operations; Pro: full accounting journal, bank reconciliation & ABC'
                )}
              </div>
            </div>
            <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-1 text-xs shrink-0">
              <button
                type="button"
                onClick={() => onUpdateSettings({ uiMode: 'simple' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentUiMode === 'simple' ? 'bg-[var(--brand-primary)] text-white font-semibold' : ''
                }`}
              >
                {t('ساده', 'Simple')}
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ uiMode: 'pro' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentUiMode === 'pro' ? 'bg-[var(--brand-primary)] text-white font-semibold' : ''
                }`}
              >
                {t('حرفه‌ای', 'Pro')}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
            <div>
              <div className="text-sm font-medium">
                {t('روش ارزش‌گذاری موجودی کالا', 'Inventory Valuation Method')}
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                {t(
                  'محاسبه بهای تمام‌شده کالای فروش‌رفته (COGS) با میانگین موزون یا اولین ورود، اولین خروج',
                  'Compute COGS using Weighted Average or FIFO layers'
                )}
              </div>
            </div>
            <div className="inline-flex rounded-full bg-[var(--bg-surface-muted)] p-1 text-xs shrink-0">
              <button
                type="button"
                onClick={() => onUpdateSettings({ inventoryValuationMethod: 'weighted_avg' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentValuationMethod === 'weighted_avg'
                    ? 'bg-[var(--brand-primary)] text-white font-semibold'
                    : ''
                }`}
              >
                {t('میانگین موزون', 'Weighted Avg')}
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ inventoryValuationMethod: 'fifo' })}
                className={`px-3 py-1 rounded-full cursor-pointer ${
                  currentValuationMethod === 'fifo'
                    ? 'bg-[var(--brand-primary)] text-white font-semibold'
                    : ''
                }`}
              >
                FIFO
              </button>
            </div>
          </div>

          {onOpenExtensions ? (
            <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">
                  {t('پروفایل افزونه‌ها (پزشکی، پرسنل، دارایی‌ها)', 'Extension Profiles (Medical, HR & Assets)')}
                </div>
                <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                  {enabledModules.length > 0
                    ? `${enabledModules.length} افزونه فعال — مدیریت یکپارچه در بخش افزونه‌ها`
                    : 'هسته عمومی خالص — بدون افزونه اضافی فعال'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenExtensions}
                className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {t('مدیریت افزونه‌ها ←', 'Manage Extensions →')}
              </button>
            </div>
          ) : (
            <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">
                    {t('ماژول‌های پیشرفته (تجهیزات پزشکی، پرسنل و دارایی‌ها)', 'Advanced Modules (Medical, HR & Assets)')}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {t(
                      'برای اصناف تخصصی مثل لوازم و تجهیزات مصرفی پزشکی؛ کسب‌وکارهای عمومی می‌توانند خاموش نگه دارند',
                      'Enable specialized lot/FEFO, HR payroll, and fixed assets when needed'
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleAllAdvancedModules}
                  className={`min-h-[38px] px-4 rounded-full text-xs font-medium shrink-0 cursor-pointer ${
                    allAdvancedEnabled
                      ? 'bg-[var(--brand-primary)] text-white'
                      : anyAdvancedEnabled
                        ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                        : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                  }`}
                >
                  {allAdvancedEnabled
                    ? t('همه فعال ✓', 'All Enabled ✓')
                    : anyAdvancedEnabled
                      ? t('فعال‌سازی همه', 'Enable All')
                      : t('خاموش (ساده)', 'Off (Clean)')}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 p-3 rounded-2xl bg-[var(--bg-canvas)]/80 border border-[var(--border-hairline)]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium">{t('تجهیزات پزشکی، بچ/لات و انقضا (FEFO)', 'Medical Supplies, Batches & FEFO')}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {t('ردیابی تاریخ انقضا، فراخوان و قراردادهای بیمارستانی', 'Lot expiry, recall traceability & hospital contracts')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleModule('medical_supplies')}
                    className={`min-h-[32px] px-3 rounded-full text-[11px] font-medium shrink-0 cursor-pointer ${
                      medicalEnabled
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {medicalEnabled ? t('فعال ✓', 'Enabled ✓') : t('غیرفعال', 'Disabled')}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)]">
                  <div>
                    <div className="text-xs font-medium">{t('پرسنل و فیش حقوقی (HR)', 'HR & Payroll')}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {t('پرونده همکاران، مساعده و پیش‌نویس حقوق', 'Employees, advances & payroll drafts')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleModule('hr_payroll')}
                    className={`min-h-[32px] px-3 rounded-full text-[11px] font-medium shrink-0 cursor-pointer ${
                      hrEnabled
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {hrEnabled ? t('فعال ✓', 'Enabled ✓') : t('غیرفعال', 'Disabled')}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)]">
                  <div>
                    <div className="text-xs font-medium">{t('دارایی‌های ثابت و اقساط تسهیلات', 'Fixed Assets & Loans')}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {t('استهلاک تجهیزات و یادآوری سررسید اقساط', 'Asset depreciation & loan schedules')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleModule('fixed_assets')}
                    className={`min-h-[32px] px-3 rounded-full text-[11px] font-medium shrink-0 cursor-pointer ${
                      assetsEnabled
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {assetsEnabled ? t('فعال ✓', 'Enabled ✓') : t('غیرفعال', 'Disabled')}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
            <div>
              <div className="text-sm font-medium">آماده‌سازی سامانه مودیان (فقط اعتبارسنجی)</div>
              <div className="text-xs text-[var(--text-secondary)]">
                بررسی کد اقتصادی و فرمت داده‌ها بدون ارسال مستقیم به سامانه
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({ enableMoadianPrep: !workspace.business.settings.enableMoadianPrep })
              }
              className={`min-h-[38px] px-4 rounded-full text-xs font-medium cursor-pointer ${
                workspace.business.settings.enableMoadianPrep
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
              }`}
            >
              {workspace.business.settings.enableMoadianPrep ? 'فعال ✓' : 'غیرفعال'}
            </button>
          </div>
        </section>

        {/* Roles & Security */}
        <section className="soft-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[var(--brand-primary)]" />
            <h2 className="text-base font-semibold">نقش‌های کاربری و قفل رمز</h2>
          </div>

          {workspace.business.demoUnlocked ? (
            <div className="space-y-3">
              <div className="text-xs text-[var(--text-secondary)]">
                برای آزمودن محدودیت‌های هر نقش می‌توانید نقش فعال را جابه‌جا کنید:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(['owner', 'accountant', 'salesperson', 'warehouse', 'buyer'] as UserRole[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onSwitchRoleDemo(r)}
                    className={`p-2.5 rounded-xl border text-right text-xs cursor-pointer ${
                      currentRole === r
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] font-semibold'
                        : 'border-[var(--border-hairline)]'
                    }`}
                  >
                    {ROLE_LABELS[r]}
                  </button>
                ))}
              </div>

              {currentRole === 'owner' && (
                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                  <div className="text-xs font-medium flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>تنظیم رمز اختصاصی مالک (غیرفعال‌سازی ورود سریع)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={ownerPass}
                      onChange={(e) => setOwnerPass(e.target.value)}
                      placeholder="رمز حداقل ۶ کاراکتر"
                      className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await onClaimOwnerPassword(ownerPass);
                        setOwnerPass('');
                        setStatusMsg('رمز اختصاصی مالک ثبت شد.');
                      }}
                      className="min-h-[40px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-medium cursor-pointer"
                    >
                      قفل با رمز
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-[var(--status-success)]">
              این کسب‌وکار با رمز اختصاصی محافظت می‌شود. نقش فعلی: {ROLE_LABELS[currentRole]}
            </p>
          )}
        </section>

        {/* Excel/CSV Onboarding Import + Create Business */}
        <section className="soft-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-[var(--brand-gold)]" />
              <h2 className="text-base font-semibold">ورود سریع از اکسل / CSV</h2>
            </div>
            {onOpenImportWizard && (
              <button
                type="button"
                onClick={onOpenImportWizard}
                className="px-3.5 py-1.5 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs font-semibold cursor-pointer"
              >
                باز کردن ویزارد هوشمند CSV ↗
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCsvKind('parties')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                csvKind === 'parties' ? 'bg-[var(--brand-primary)] text-white' : 'bg-[var(--bg-surface-muted)]'
              }`}
            >
              مشتریان (نام، تلفن)
            </button>
            <button
              type="button"
              onClick={() => setCsvKind('products')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                csvKind === 'products' ? 'bg-[var(--brand-primary)] text-white' : 'bg-[var(--bg-surface-muted)]'
              }`}
            >
              کالاها (نام، قیمت تومان، موجودی، واحد)
            </button>
          </div>
          <textarea
            rows={3}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={
              csvKind === 'parties'
                ? 'نمونه:\nآقای حسینی, 09123334455\nفروشگاه بهار, 09128889900'
                : 'نمونه:\nچای ایرانی, 450000, 20, بسته\nقند شکسته, 180000, 35, کارتن'
            }
            className="w-full p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
          />
          <button
            type="button"
            onClick={handleImport}
            className="min-h-[40px] px-5 rounded-full bg-[var(--brand-primary)] text-white text-xs font-medium cursor-pointer"
          >
            ورود ردیف‌ها به کسب‌وکار
          </button>

          <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Building2 className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>ایجاد کسب‌وکار مستقل جدید</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={newBizName}
                onChange={(e) => setNewBizName(e.target.value)}
                placeholder="نام کسب‌وکار"
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <input
                type="text"
                value={newBizTrade}
                onChange={(e) => setNewBizTrade(e.target.value)}
                placeholder="صنف (مثلاً لوازم‌یدکی)"
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <input
                type="text"
                value={newOwnerName}
                onChange={(e) => setNewOwnerName(e.target.value)}
                placeholder="نام مالک"
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <input
                type="text"
                value={newOwnerLogin}
                onChange={(e) => setNewOwnerLogin(e.target.value)}
                placeholder="موبایل یا ایمیل"
                className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <input
                type="password"
                value={newOwnerPass}
                onChange={(e) => setNewOwnerPass(e.target.value)}
                placeholder="رمز عبور (حداقل ۶ کاراکتر)"
                className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                await onCreateBusiness({
                  businessName: newBizName,
                  tradeSegment: newBizTrade,
                  ownerName: newOwnerName,
                  phoneOrEmail: newOwnerLogin,
                  password: newOwnerPass,
                });
                setNewBizName('');
                setNewBizTrade('');
                setNewOwnerName('');
                setNewOwnerLogin('');
                setNewOwnerPass('');
              }}
              className="min-h-[40px] px-5 rounded-full bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-medium transition-colors cursor-pointer"
            >
              ساخت کسب‌وکار و شروع
            </button>
          </div>
        </section>

        {currentRole === 'owner' && onOpenPolicies ? (
          <section className="soft-card p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">{t('سیاست‌های دسترسی، شیفت و سقف تأیید', 'Access Policies, Shifts & Limits')}</h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t(
                  'تنظیم یکپارچه با مترجم فارسی سیاست دسترسی در بخش فرماندهی ← سیاست‌های دسترسی',
                  'Manage roles, shifts, and approval limits in Command → Access Policies'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenPolicies}
              className="min-h-[40px] px-4 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {t('باز کردن مدیریت سیاست‌ها ←', 'Open Policy Manager →')}
            </button>
          </section>
        ) : (
          currentRole === 'owner' && onSaveUserPolicy && workspace.userPolicies && workspace.userPolicies.length > 0 && (
            <UserPoliciesPanel
              policies={workspace.userPolicies}
              warehouses={workspace.warehouses}
              onSavePolicy={onSaveUserPolicy}
            />
          )
        )}
      </div>
    </div>
  );
}
