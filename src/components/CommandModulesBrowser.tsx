import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Camera,
  CheckCircle2,
  CreditCard,
  FileSpreadsheet,
  FileText,
  GitBranch,
  KeyRound,
  Layers,
  Lock,
  Package,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Stethoscope,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import type { EnabledModule } from '../engine/types.ts';
import { GlassCard } from './os/GlassPrimitives.tsx';

export type CommandModuleTarget =
  | { pillar: 'today' }
  | { pillar: 'workflow'; tab: 'pods' | 'ocr' | 'sales' | 'purchases' | 'inventory' | 'parties' | 'assistant' }
  | { pillar: 'finance_people'; tab: 'checks' | 'receivables' | 'accountant' | 'hr_assets' }
  | { pillar: 'command'; tab: 'analytics' | 'policies' | 'enterprise' | 'settings'; analyticsSub?: 'overview' | 'reports' | 'simulator' | 'automations' };

interface ModuleEntry {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof Package;
  target: CommandModuleTarget;
  requiresModule?: EnabledModule;
}

const MODULE_GROUPS: Array<{
  id: string;
  title: string;
  subtitle: string;
  items: ModuleEntry[];
}> = [
  {
    id: 'operations',
    title: 'عملیات و جریان کار',
    subtitle: 'فروش، خرید، اسکن سند و تحویل بین‌نقشی',
    items: [
      { id: 'today_pulse', title: 'پالس امروز', subtitle: 'تصمیم‌های فوری و خلاصه روز', icon: Sparkles, target: { pillar: 'today' } },
      { id: 'work_pods', title: 'غرفه‌های همکاری', subtitle: 'اتاق مشترک تامین و انبار', icon: GitBranch, target: { pillar: 'workflow', tab: 'pods' } },
      { id: 'ocr_inbox', title: 'صندوق اسکن OCR', subtitle: 'استخراج فاکتور با بررسی انسانی', icon: Camera, target: { pillar: 'workflow', tab: 'ocr' } },
      { id: 'sales_orders', title: 'فروش و پیش‌فاکتور', subtitle: 'صدور، تبدیل و مرجوعی فروش', icon: FileText, target: { pillar: 'workflow', tab: 'sales' } },
      { id: 'purchases', title: 'خرید و هزینه‌ها', subtitle: 'سفارش خرید و ثبت مخارج', icon: ShoppingBag, target: { pillar: 'workflow', tab: 'purchases' } },
      { id: 'inventory', title: 'انبار و موجودی', subtitle: 'کاردکس کالا و هشدار نقطه سفارش', icon: Package, target: { pillar: 'workflow', tab: 'inventory' } },
      { id: 'parties', title: 'طرف‌حساب‌ها و CRM', subtitle: 'مشتریان، تأمین‌کنندگان و پیگیری', icon: Users, target: { pillar: 'workflow', tab: 'parties' } },
      { id: 'ai_workspace', title: 'دستیار هوشمند', subtitle: 'گفت‌وگو و پیش‌نویس‌ساز فارسی', icon: Activity, target: { pillar: 'workflow', tab: 'assistant' } },
    ],
  },
  {
    id: 'finance',
    title: 'مالی، چک و حسابداری',
    subtitle: 'جریان نقدی، دفتر کل دوطرفه و تراز قطعی',
    items: [
      { id: 'sayad_checks', title: 'چک‌های صیادی', subtitle: 'ثبت، پیگیری، واگذاری و یادآوری', icon: CreditCard, target: { pillar: 'finance_people', tab: 'checks' } },
      { id: 'receivables', title: 'دریافتنی و تسویه', subtitle: 'قول پرداخت و تراز بدهی‌ها', icon: Wallet, target: { pillar: 'finance_people', tab: 'receivables' } },
      { id: 'general_ledger', title: 'دفتر کل و روزنامه', subtitle: 'اسناد دوطرفه و تراز آزمایشی', icon: BookOpen, target: { pillar: 'finance_people', tab: 'accountant' } },
      { id: 'period_lock', title: 'قفل دوره مالی', subtitle: 'بستن حساب‌ها و ممیزی تغییرات', icon: Lock, target: { pillar: 'finance_people', tab: 'accountant' } },
      { id: 'financial_statements', title: 'صورت‌های مالی', subtitle: 'سود و زیان، ترازنامه و جریان نقد', icon: FileSpreadsheet, target: { pillar: 'command', tab: 'analytics', analyticsSub: 'reports' } },
      { id: 'analytics_overview', title: 'تحلیل و شاخص‌ها', subtitle: 'روند فروش، حاشیه سود و وصول', icon: BarChart3, target: { pillar: 'command', tab: 'analytics', analyticsSub: 'overview' } },
      { id: 'decision_twin', title: 'دوقلوی دیجیتال مالی', subtitle: 'شبیه‌سازی نقدینگی و سناریوها', icon: TrendingUp, target: { pillar: 'command', tab: 'analytics', analyticsSub: 'simulator' } },
      { id: 'automations', title: 'اتوماسیون‌های هوشمند', subtitle: 'قواعد خودکار هشدار و یادآوری', icon: Zap, target: { pillar: 'command', tab: 'analytics', analyticsSub: 'automations' } },
    ],
  },
  {
    id: 'governance',
    title: 'افراد، سیاست دسترسی و حاکمیت',
    subtitle: 'Role + UserPolicy، ساعت شیفت تهران و لاگ حسابرسی',
    items: [
      { id: 'policy_translator', title: 'مترجم فارسی دسترسی', subtitle: 'تبدیل جمله فارسی به سیاست دقیق', icon: ShieldCheck, target: { pillar: 'command', tab: 'policies' } },
      { id: 'role_shift_limits', title: 'شیفت و سقف تایید', subtitle: 'ساعت کاری آسیا/تهران و سقف ریالی', icon: UserCheck, target: { pillar: 'command', tab: 'policies' } },
      { id: 'audit_trail', title: 'ردپای ممیزی و امنیت', subtitle: 'ورودها، تأییدها و تنظیمات امنیتی', icon: KeyRound, target: { pillar: 'command', tab: 'settings' } },
      { id: 'backup_sync', title: 'پشتیبان‌گیری و آفلاین', subtitle: 'خروجی JSON و مدیریت صف آفلاین', icon: Layers, target: { pillar: 'command', tab: 'settings' } },
      { id: 'multi_business', title: 'تنظیمات کسب‌وکار', subtitle: 'هویت، تقویم، زبان و تجربه کاربری', icon: Settings, target: { pillar: 'command', tab: 'settings' } },
      { id: 'balance_controls', title: 'کنترل سازمانی و تدارکات', subtitle: 'PR، PO، GRN، تطبیق ۳طرفه و تسویه ترکیبی', icon: Scale, target: { pillar: 'command', tab: 'enterprise' } },
    ],
  },
  {
    id: 'extensions',
    title: 'افزونه‌های تخصصی (جدا از هسته عمومی)',
    subtitle: 'این ماژول‌ها فقط در صورت فعال‌سازی در پروفایل کسب‌وکار لود می‌شوند',
    items: [
      {
        id: 'hr_payroll_assets',
        title: 'منابع انسانی و دارایی ثابت',
        subtitle: 'لیست حقوق، تردد و استهلاک اموال',
        icon: Building2,
        target: { pillar: 'finance_people', tab: 'hr_assets' },
        requiresModule: 'hr_payroll',
      },
      {
        id: 'medical_extension',
        title: 'افزونه لوازم پزشکی و کلینیک',
        subtitle: 'بچ، انقضا، زنجیره سرد و قرارداد بیمارستان',
        icon: Stethoscope,
        target: { pillar: 'workflow', tab: 'inventory' },
        requiresModule: 'medical_supplies',
      },
    ],
  },
];

interface CommandModulesBrowserProps {
  enabledModules: EnabledModule[];
  onToggleModule: (mod: EnabledModule) => Promise<void>;
  onNavigateModule: (target: CommandModuleTarget) => void;
}

export function CommandModulesBrowser({
  enabledModules,
  onToggleModule,
  onNavigateModule,
}: CommandModulesBrowserProps) {
  const medicalEnabled = enabledModules.includes('medical_supplies');
  const hrEnabled = enabledModules.includes('hr_payroll');
  const assetsEnabled = enabledModules.includes('fixed_assets');

  return (
    <div className="space-y-5">
      {/* Dedicated Extension Profile Card */}
      <GlassCard as="section" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">پروفایل افزونه‌های تخصصی کسب‌وکار</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                هسته عمومی بریس سبک باقی می‌ماند؛ افزونه‌های تخصصی مثل لوازم پزشکی به‌صورت اختیاری فعال یا غیرفعال می‌شوند
              </p>
            </div>
          </div>
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            {toPersianDigits(enabledModules.length)} افزونه فعال · مسیرهای یکپارچه
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => onToggleModule('medical_supplies')}
            className={`min-h-[56px] p-3.5 rounded-2xl border text-start transition-colors flex items-center justify-between gap-3 cursor-pointer ${
              medicalEnabled
                ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/40 text-[var(--text-primary)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <div className="min-w-0">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <Stethoscope className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <span>افزونه لوازم پزشکی</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                {medicalEnabled ? 'فعال · بچ، انقضا و قرارداد بیمارستانی' : 'غیرفعال · هسته عمومی خالص'}
              </div>
            </div>
            <CheckCircle2
              className={`w-5 h-5 shrink-0 ${
                medicalEnabled ? 'text-[var(--brand-primary)]' : 'text-[var(--border-hairline)]'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => onToggleModule('hr_payroll')}
            className={`min-h-[56px] p-3.5 rounded-2xl border text-start transition-colors flex items-center justify-between gap-3 cursor-pointer ${
              hrEnabled
                ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/40 text-[var(--text-primary)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <div className="min-w-0">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <span>منابع انسانی و حقوق</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                {hrEnabled ? 'فعال · لیست حقوق و پرسنل' : 'غیرفعال'}
              </div>
            </div>
            <CheckCircle2
              className={`w-5 h-5 shrink-0 ${
                hrEnabled ? 'text-[var(--brand-primary)]' : 'text-[var(--border-hairline)]'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => onToggleModule('fixed_assets')}
            className={`min-h-[56px] p-3.5 rounded-2xl border text-start transition-colors flex items-center justify-between gap-3 cursor-pointer ${
              assetsEnabled
                ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/40 text-[var(--text-primary)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <div className="min-w-0">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                <span>دارایی‌های ثابت</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                {assetsEnabled ? 'فعال · ثبت و استهلاک اموال' : 'غیرفعال'}
              </div>
            </div>
            <CheckCircle2
              className={`w-5 h-5 shrink-0 ${
                assetsEnabled ? 'text-[var(--brand-primary)]' : 'text-[var(--border-hairline)]'
              }`}
            />
          </button>
        </div>
      </GlassCard>

      {/* 4 Grouped Sections = 24 Navigable Modules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {MODULE_GROUPS.map((group) => (
          <GlassCard key={group.id} as="section" className="space-y-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">{group.title}</h3>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{group.subtitle}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {group.items.map((item) => {
                const Icon = item.icon;
                const disabledByProfile =
                  item.requiresModule && !enabledModules.includes(item.requiresModule);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (disabledByProfile && item.requiresModule) {
                        onToggleModule(item.requiresModule);
                      } else {
                        onNavigateModule(item.target);
                      }
                    }}
                    className="min-h-[56px] p-3 rounded-2xl bg-[var(--bg-canvas)] hover:bg-[var(--brand-primary-soft)]/70 border border-[var(--border-hairline)] flex items-start gap-2.5 text-start transition-colors cursor-pointer"
                  >
                    <Icon className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                        {disabledByProfile ? 'برای فعال‌سازی کلیک کنید' : item.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </GlassCard>
        ))}
      </div>
    </div>
  );
}
