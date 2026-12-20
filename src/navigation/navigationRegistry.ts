import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Briefcase,
  Camera,
  CheckSquare,
  CreditCard,
  FileText,
  GitBranch,
  Inbox,
  LayoutDashboard,
  Package,
  Plug,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import type { EffectivePermissionContext } from '../engine/authorization.ts';
import type { RoleId } from '../engine/osContracts.ts';
import type { EnabledModule } from '../engine/types.ts';
import type { NavSection } from '../types/workspace.ts';

export type ShellPillarId =
  | 'home'
  | 'work_center'
  | 'business_space'
  | 'intelligence'
  | 'ai_workforce'
  | 'system_admin';

export type PermissionKey =
  | 'view_home'
  | 'view_work_center'
  | 'view_sales'
  | 'view_purchases'
  | 'view_inventory'
  | 'view_parties'
  | 'view_finance'
  | 'view_accounting'
  | 'view_hr_assets'
  | 'view_intelligence'
  | 'view_ai_workforce'
  | 'view_policies'
  | 'view_settings'
  | 'create_sale'
  | 'create_purchase'
  | 'create_check'
  | 'create_settlement'
  | 'create_expense'
  | 'create_party'
  | 'create_product';

export type NavGroupId = ShellPillarId;

export interface NavigationItem {
  id: string;
  labelFa: string;
  labelEn: string;
  descriptionFa?: string;
  descriptionEn?: string;
  icon: typeof Sparkles;
  route: string;
  pillar: ShellPillarId;
  section: NavSection;
  subTarget?: string;
  group: NavGroupId;
  requiredPermission?: PermissionKey;
  requiredFeature?: EnabledModule | 'hr_or_assets';
  hiddenForRoles?: RoleId[];
  visibility: 'visible' | 'hidden';
  mobileVisibility: 'drawer' | 'bottom' | 'hidden';
  order: number;
  shortcut?: string;
  badgeKey?: 'approvals' | 'finance' | 'ocr' | 'conflicts';
}

export interface NavigationGroup {
  id: NavGroupId;
  labelFa: string;
  labelEn: string;
  icon: typeof Sparkles;
  pillar: ShellPillarId;
  order: number;
  defaultExpanded: boolean;
  items: NavigationItem[];
}

export interface QuickCreateActionDef {
  id: string;
  kind: 'sale' | 'purchase' | 'check' | 'settlement' | 'expense' | 'party' | 'product';
  labelFa: string;
  labelEn: string;
  descFa: string;
  descEn: string;
  icon: typeof FileText;
  requiredPermission: PermissionKey;
  order: number;
}

/**
 * Single Source of Truth for ALL real, existing production Beris destinations.
 * Every entry maps strictly to an implemented view in App.tsx (zero dead links or placeholders).
 */
export const NAVIGATION_REGISTRY: readonly NavigationItem[] = [
  // 1. HOME
  {
    id: 'home_overview',
    labelFa: 'نمای اصلی کسب‌وکار',
    labelEn: 'Business Overview',
    descriptionFa: 'خلاصه نقدینگی، اولویت‌های امروز و نبض عملیات',
    descriptionEn: 'Liquidity summary, daily priorities, and operational pulse',
    icon: LayoutDashboard,
    route: '/',
    pillar: 'home',
    section: 'home',
    group: 'home',
    requiredPermission: 'view_home',
    visibility: 'visible',
    mobileVisibility: 'bottom',
    order: 10,
  },

  // 2. WORK CENTER
  {
    id: 'wc_unified',
    labelFa: 'مرکز کار یکپارچه',
    labelEn: 'Unified Work Center',
    descriptionFa: 'صندوق واحد وظایف، تأییدها، تحویل کار، مأموریت‌های AI، اعلان‌ها و فعالیت‌ها',
    descriptionEn: 'Unified inbox for tasks, approvals, handoffs, AI missions, notifications, and activity',
    icon: Inbox,
    route: '/work/inbox',
    pillar: 'work_center',
    section: 'business',
    subTarget: 'inbox',
    group: 'work_center',
    requiredPermission: 'view_work_center',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 19,
    badgeKey: 'approvals',
  },
  {
    id: 'wc_my_desk',
    labelFa: 'میز کار من',
    labelEn: 'My Desk',
    descriptionFa: 'اولویت‌ها و ارجاع‌های شخصی نقش فعال',
    descriptionEn: 'Personal tasks and role-scoped handoffs',
    icon: CheckSquare,
    route: '/work/my-desk',
    pillar: 'work_center',
    section: 'business',
    subTarget: 'my_desk',
    group: 'work_center',
    requiredPermission: 'view_work_center',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 20,
  },
  {
    id: 'wc_approvals',
    labelFa: 'صندوق تأییدها',
    labelEn: 'Approval Inbox',
    descriptionFa: 'پیش‌نویس‌ها، اسناد قفل‌شده OCR و چک‌های نیازمند تصمیم',
    descriptionEn: 'Drafts, locked OCR items, and checks awaiting decision',
    icon: Inbox,
    route: '/work/approvals',
    pillar: 'work_center',
    section: 'business',
    subTarget: 'approvals',
    group: 'work_center',
    requiredPermission: 'view_work_center',
    visibility: 'visible',
    mobileVisibility: 'bottom',
    order: 21,
    badgeKey: 'approvals',
  },
  {
    id: 'wc_pods',
    labelFa: 'اتاق‌های همکاری',
    labelEn: 'Work Pods',
    descriptionFa: 'هماهنگی خرید، انبار و فروش با ارجاع مرحله‌ای',
    descriptionEn: 'Cross-team handoffs across purchasing, warehouse, and sales',
    icon: GitBranch,
    route: '/work/pods',
    pillar: 'work_center',
    section: 'business',
    subTarget: 'pods',
    group: 'work_center',
    requiredPermission: 'view_work_center',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 22,
  },
  {
    id: 'wc_ocr_review',
    labelFa: 'صف اسکن و بازبینی',
    labelEn: 'OCR Review Queue',
    descriptionFa: 'بررسی و تأیید فاکتورها و چک‌های استخراج‌شده از عکس',
    descriptionEn: 'Review and approve invoices and checks scanned from photos',
    icon: Camera,
    route: '/work/review',
    pillar: 'work_center',
    section: 'business',
    subTarget: 'review',
    group: 'work_center',
    requiredPermission: 'view_work_center',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 23,
    badgeKey: 'ocr',
  },

  // 3. BUSINESS SPACE
  {
    id: 'biz_sales',
    labelFa: 'فروش و فاکتورها',
    labelEn: 'Sales & Invoices',
    descriptionFa: 'صدور فاکتور فروش، پیش‌فاکتور و پیگیری وضعیت',
    descriptionEn: 'Sales invoices, quotes, and fulfillment status',
    icon: FileText,
    route: '/business/sales',
    pillar: 'business_space',
    section: 'business',
    subTarget: 'sales',
    group: 'business_space',
    requiredPermission: 'view_sales',
    hiddenForRoles: ['warehouse'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 30,
  },
  {
    id: 'biz_purchases',
    labelFa: 'خرید و تأمین',
    labelEn: 'Purchases & Supply',
    descriptionFa: 'ثبت فاکتور خرید و کنترل تطبیق سه‌جانبه',
    descriptionEn: 'Purchase invoices and 3-way match verification',
    icon: ShoppingBag,
    route: '/business/purchases',
    pillar: 'business_space',
    section: 'business',
    subTarget: 'purchases',
    group: 'business_space',
    requiredPermission: 'view_purchases',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 31,
  },
  {
    id: 'biz_inventory',
    labelFa: 'کالا و انبار',
    labelEn: 'Products & Inventory',
    descriptionFa: 'کاتالوگ کالا، موجودی ۴گانه، انبارگردانی و بچ/انقضا',
    descriptionEn: 'Product catalog, 4-bucket stock, stocktake, and batches',
    icon: Package,
    route: '/business/inventory',
    pillar: 'business_space',
    section: 'business',
    subTarget: 'inventory',
    group: 'business_space',
    requiredPermission: 'view_inventory',
    hiddenForRoles: ['sales'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 32,
  },
  {
    id: 'biz_parties',
    labelFa: 'مشتریان و تأمین‌کنندگان',
    labelEn: 'Parties & CRM',
    descriptionFa: 'پرونده مشتریان، تأمین‌کنندگان و گردش حساب',
    descriptionEn: 'Customer and supplier profiles and ledgers',
    icon: Users,
    route: '/business/parties',
    pillar: 'business_space',
    section: 'business',
    subTarget: 'parties',
    group: 'business_space',
    requiredPermission: 'view_parties',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 33,
  },
  {
    id: 'biz_checks',
    labelFa: 'چک‌های صیادی',
    labelEn: 'Sayad Checks',
    descriptionFa: 'چک‌های دریافتی، پرداختی، سررسید نزدیک و برگشتی',
    descriptionEn: 'Receivable, payable, due-soon, and bounced checks',
    icon: CreditCard,
    route: '/finance/checks',
    pillar: 'business_space',
    section: 'finance',
    subTarget: 'checks',
    group: 'business_space',
    requiredPermission: 'view_finance',
    hiddenForRoles: ['warehouse'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 34,
    badgeKey: 'finance',
  },
  {
    id: 'biz_receivables',
    labelFa: 'مطالبات و تسویه',
    labelEn: 'Receivables & Settlements',
    descriptionFa: 'پیگیری بدهکاران، وعده پرداخت و یادآوری وصول',
    descriptionEn: 'Aging receivables, payment promises, and reminders',
    icon: Wallet,
    route: '/finance/receivables',
    pillar: 'business_space',
    section: 'finance',
    subTarget: 'receivables',
    group: 'business_space',
    requiredPermission: 'view_finance',
    hiddenForRoles: ['warehouse'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 35,
  },
  {
    id: 'biz_accountant',
    labelFa: 'دفتر کل و حسابداری',
    labelEn: 'Ledger & Accounting',
    descriptionFa: 'دفتر روزنامه، تراز آزمایشی، مغایرت بانکی و قفل دوره',
    descriptionEn: 'Journal, trial balance, bank reconciliation, and period lock',
    icon: BookOpen,
    route: '/finance/accountant',
    pillar: 'business_space',
    section: 'finance',
    subTarget: 'accountant',
    group: 'business_space',
    requiredPermission: 'view_accounting',
    hiddenForRoles: ['warehouse', 'sales', 'buyer'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 36,
  },
  {
    id: 'biz_hr_assets',
    labelFa: 'پرسنل، حقوق و دارایی ثابت',
    labelEn: 'HR, Payroll & Assets',
    descriptionFa: 'کارکنان، پیش‌نویس حقوق و دارایی‌های ثابت',
    descriptionEn: 'Staff records, payroll drafts, and fixed assets',
    icon: Briefcase,
    route: '/finance/hr-assets',
    pillar: 'business_space',
    section: 'finance',
    subTarget: 'hr_assets',
    group: 'business_space',
    requiredPermission: 'view_hr_assets',
    requiredFeature: 'hr_or_assets',
    hiddenForRoles: ['warehouse', 'sales', 'buyer'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 37,
  },

  // 4. INTELLIGENCE
  {
    id: 'intel_overview',
    labelFa: 'بینش‌ها و نمای کلی',
    labelEn: 'Insights Overview',
    descriptionFa: 'تحلیل عملکرد، رادار ناهنجاری و شاخص‌های کلیدی',
    descriptionEn: 'Performance analytics, anomaly radar, and KPIs',
    icon: BarChart3,
    route: '/intelligence/overview',
    pillar: 'intelligence',
    section: 'analytics',
    subTarget: 'overview',
    group: 'intelligence',
    requiredPermission: 'view_intelligence',
    hiddenForRoles: ['warehouse'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 40,
  },
  {
    id: 'intel_reports',
    labelFa: 'گزارش‌ها و صورت‌های مالی',
    labelEn: 'Financial Reports',
    descriptionFa: 'ترازنامه، سود و زیان و خروجی گزارش‌ها',
    descriptionEn: 'Balance sheet, P&L statements, and exports',
    icon: Receipt,
    route: '/intelligence/reports',
    pillar: 'intelligence',
    section: 'analytics',
    subTarget: 'reports',
    group: 'intelligence',
    requiredPermission: 'view_intelligence',
    hiddenForRoles: ['warehouse', 'sales'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 41,
  },
  {
    id: 'intel_simulator',
    labelFa: 'پیش‌بینی و شبیه‌ساز',
    labelEn: 'Forecast & Simulator',
    descriptionFa: 'پیش‌بینی نقدینگی و شبیه‌سازی سناریوهای مالی',
    descriptionEn: 'Cash flow forecasting and scenario simulator',
    icon: TrendingUp,
    route: '/intelligence/simulator',
    pillar: 'intelligence',
    section: 'analytics',
    subTarget: 'simulator',
    group: 'intelligence',
    requiredPermission: 'view_intelligence',
    hiddenForRoles: ['warehouse', 'sales'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 42,
  },
  {
    id: 'intel_automations',
    labelFa: 'اتوماسیون‌های هوشمند',
    labelEn: 'Automations',
    descriptionFa: 'قوانین و هشدارهای خودکار کسب‌وکار',
    descriptionEn: 'Automated business rules and alerts',
    icon: Activity,
    route: '/intelligence/automations',
    pillar: 'intelligence',
    section: 'analytics',
    subTarget: 'automations',
    group: 'intelligence',
    requiredPermission: 'view_intelligence',
    hiddenForRoles: ['warehouse', 'sales'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 43,
  },

  // 5. AI WORKFORCE
  {
    id: 'ai_assistant',
    labelFa: 'دستیار بریس',
    labelEn: 'Beris Assistant',
    descriptionFa: 'گفت‌وگو با داده‌های واقعی، ساخت پیش‌نویس و حافظه کسب‌وکار',
    descriptionEn: 'Chat with live data, build drafts, and business memory',
    icon: Bot,
    route: '/ai/assistant',
    pillar: 'ai_workforce',
    section: 'assistant',
    group: 'ai_workforce',
    requiredPermission: 'view_ai_workforce',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 50,
  },

  // 6. SYSTEM ADMIN
  {
    id: 'admin_policies',
    labelFa: 'کاربران و سیاست‌های دسترسی',
    labelEn: 'Users & Policies',
    descriptionFa: 'سقف تأیید، شیفت، محدوده انبار و دسترسی افراد',
    descriptionEn: 'Approval limits, shift windows, warehouses, and access rules',
    icon: ShieldCheck,
    route: '/admin/policies',
    pillar: 'system_admin',
    section: 'settings',
    subTarget: 'policies',
    group: 'system_admin',
    requiredPermission: 'view_policies',
    hiddenForRoles: ['warehouse', 'sales', 'buyer'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 60,
  },
  {
    id: 'admin_modules',
    labelFa: 'افزونه‌ها و اتصال‌ها',
    labelEn: 'Modules & Integrations',
    descriptionFa: 'فعال یا غیرفعال‌کردن ماژول‌ها و ابزارهای تخصصی',
    descriptionEn: 'Enable or disable specialized business extensions',
    icon: Plug,
    route: '/admin/modules',
    pillar: 'system_admin',
    section: 'settings',
    subTarget: 'modules',
    group: 'system_admin',
    requiredPermission: 'view_settings',
    hiddenForRoles: ['warehouse', 'sales', 'buyer'],
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 61,
  },
  {
    id: 'admin_settings',
    labelFa: 'تنظیمات سیستم',
    labelEn: 'System Settings',
    descriptionFa: 'پروفایل کسب‌وکار، زبان، واحد پول و پشتیبان‌گیری',
    descriptionEn: 'Business profile, language, currency display, and backups',
    icon: Settings,
    route: '/admin/settings',
    pillar: 'system_admin',
    section: 'settings',
    subTarget: 'settings',
    group: 'system_admin',
    requiredPermission: 'view_settings',
    visibility: 'visible',
    mobileVisibility: 'drawer',
    order: 62,
  },
] as const;

export const NAVIGATION_GROUP_META: readonly Omit<NavigationGroup, 'items'>[] = [
  { id: 'home', labelFa: 'خانه', labelEn: 'Home', icon: Sparkles, pillar: 'home', order: 1, defaultExpanded: true },
  { id: 'work_center', labelFa: 'مرکز کار', labelEn: 'Work Center', icon: Inbox, pillar: 'work_center', order: 2, defaultExpanded: true },
  { id: 'business_space', labelFa: 'فضای کسب‌وکار', labelEn: 'Business Space', icon: Briefcase, pillar: 'business_space', order: 3, defaultExpanded: true },
  { id: 'intelligence', labelFa: 'هوشمندی', labelEn: 'Intelligence', icon: BarChart3, pillar: 'intelligence', order: 4, defaultExpanded: false },
  { id: 'ai_workforce', labelFa: 'نیروی کار هوشمند', labelEn: 'AI Workforce', icon: Bot, pillar: 'ai_workforce', order: 5, defaultExpanded: false },
  { id: 'system_admin', labelFa: 'مدیریت سیستم', labelEn: 'System Admin', icon: Settings, pillar: 'system_admin', order: 6, defaultExpanded: false },
] as const;

export const QUICK_CREATE_ACTIONS: readonly QuickCreateActionDef[] = [
  {
    id: 'qc_sale',
    kind: 'sale',
    labelFa: 'فاکتور فروش',
    labelEn: 'Sales Invoice',
    descFa: 'صدور فاکتور یا پیش‌فاکتور فروش',
    descEn: 'Issue a sales invoice or quote',
    icon: FileText,
    requiredPermission: 'create_sale',
    order: 10,
  },
  {
    id: 'qc_purchase',
    kind: 'purchase',
    labelFa: 'فاکتور خرید',
    labelEn: 'Purchase Invoice',
    descFa: 'ثبت سفارش یا خرید کالا',
    descEn: 'Record a purchase invoice',
    icon: ShoppingBag,
    requiredPermission: 'create_purchase',
    order: 20,
  },
  {
    id: 'qc_check',
    kind: 'check',
    labelFa: 'ثبت چک صیادی',
    labelEn: 'Register Sayad Check',
    descFa: 'ثبت چک دریافتی یا پرداختی',
    descEn: 'Log a receivable or payable check',
    icon: CreditCard,
    requiredPermission: 'create_check',
    order: 30,
  },
  {
    id: 'qc_settlement',
    kind: 'settlement',
    labelFa: 'دریافت / پرداخت وجه',
    labelEn: 'Record Settlement',
    descFa: 'تسویه حساب مشتری یا تأمین‌کننده',
    descEn: 'Settle a party balance',
    icon: Wallet,
    requiredPermission: 'create_settlement',
    order: 40,
  },
  {
    id: 'qc_expense',
    kind: 'expense',
    labelFa: 'ثبت هزینه',
    labelEn: 'Record Expense',
    descFa: 'ثبت هزینه جاری کسب‌وکار',
    descEn: 'Record an operating expense',
    icon: Receipt,
    requiredPermission: 'create_expense',
    order: 50,
  },
  {
    id: 'qc_party',
    kind: 'party',
    labelFa: 'مشتری / تأمین‌کننده',
    labelEn: 'New Customer / Supplier',
    descFa: 'تعریف پرونده جدید',
    descEn: 'Create a customer or supplier profile',
    icon: UserPlus,
    requiredPermission: 'create_party',
    order: 60,
  },
  {
    id: 'qc_product',
    kind: 'product',
    labelFa: 'تعریف کالای جدید',
    labelEn: 'New Product',
    descFa: 'افزودن کالا به انبار',
    descEn: 'Add a product to inventory',
    icon: Package,
    requiredPermission: 'create_product',
    order: 70,
  },
] as const;

export function getPermissionsForRole(role: RoleId): Set<PermissionKey> {
  const base: PermissionKey[] = [
    'view_home',
    'view_work_center',
    'view_ai_workforce',
  ];

  switch (role) {
    case 'admin':
      return new Set<PermissionKey>([
        ...base,
        'view_settings',
        'view_sales',
        'view_purchases',
        'view_inventory',
        'view_parties',
        'view_finance',
        'view_accounting',
        'view_hr_assets',
        'view_intelligence',
        'view_policies',
        'create_sale',
        'create_purchase',
        'create_check',
        'create_settlement',
        'create_expense',
        'create_party',
        'create_product',
      ]);
    case 'accountant':
      // Focused Finance Desk: NO user admin, NO policies, NO HR/payroll by default,
      // NO unrestricted sales/purchase/warehouse creation!
      return new Set<PermissionKey>([
        ...base,
        'view_sales',
        'view_purchases',
        'view_inventory',
        'view_parties',
        'view_finance',
        'view_accounting',
        'view_intelligence',
        'create_check',
        'create_settlement',
        'create_expense',
      ]);
    case 'sales':
      return new Set<PermissionKey>([
        ...base,
        'view_sales',
        'view_parties',
        'view_finance',
        'view_intelligence',
        'create_sale',
        'create_party',
        'create_check',
        'create_settlement',
      ]);
    case 'buyer':
      return new Set<PermissionKey>([
        ...base,
        'view_purchases',
        'view_inventory',
        'view_parties',
        'view_intelligence',
        'create_purchase',
        'create_party',
        'create_product',
        'create_expense',
      ]);
    case 'warehouse':
      return new Set<PermissionKey>([
        ...base,
        'view_purchases',
        'view_inventory',
        'view_parties',
        'create_product',
      ]);
    case 'hr':
      // HR focuses on employees & payroll prep — NEVER owner/admin policies!
      return new Set<PermissionKey>([
        ...base,
        'view_hr_assets',
        'create_expense',
      ]);
    case 'medical_plugin':
      // Module entitlement ONLY — NEVER admin/owner permissions!
      return new Set<PermissionKey>([
        ...base,
        'view_sales',
        'view_inventory',
        'view_parties',
      ]);
    case 'restricted':
    default:
      // Fail closed for unknown/unassigned roles
      return new Set<PermissionKey>(['view_home', 'view_work_center']);
  }
}

/**
 * Derives UI navigation permissions directly from the authoritative server-generated
 * EffectivePermissionContext (never trusts static client templates alone).
 */
export function mapEffectiveAuthToNavPermissions(
  authContext: EffectivePermissionContext
): Set<PermissionKey> {
  if (!authContext.active) return new Set<PermissionKey>();
  const has = (code: EffectivePermissionContext['permissions'][number]) =>
    authContext.permissions.includes(code);

  const perms = new Set<PermissionKey>(['view_home', 'view_work_center']);
  if (authContext.effectiveRoleId !== 'restricted') {
    perms.add('view_ai_workforce');
  }
  if (has('sales.customer.read') || has('sales.order.manage') || has('sales.invoice.create')) {
    perms.add('view_sales');
    perms.add('view_parties');
  }
  if (has('procurement.supplier.read') || has('procurement.request.create')) {
    perms.add('view_purchases');
    perms.add('view_parties');
  }
  if (has('inventory.item.read')) perms.add('view_inventory');
  if (has('finance.check.read') || has('finance.settlement.read') || has('finance.bank_account.read')) {
    perms.add('view_finance');
  }
  if (has('finance.journal.read')) perms.add('view_accounting');
  if (authContext.scopes.payrollAllowed || has('hr.employee.read')) perms.add('view_hr_assets');
  if (has('finance.reports.read') || has('sales.quote.create') || has('procurement.request.create')) {
    perms.add('view_intelligence');
  }
  if (has('system.permissions.manage') || has('system.users.manage')) perms.add('view_policies');
  if (has('system.settings.manage') || authContext.isOwnerOrAdmin) perms.add('view_settings');

  if (has('sales.invoice.create')) perms.add('create_sale');
  if (has('procurement.purchase_order.create') || has('procurement.request.create')) {
    perms.add('create_purchase');
  }
  if (has('finance.check.manage')) perms.add('create_check');
  if (has('finance.settlement.create')) perms.add('create_settlement');
  if (has('finance.expense.manage')) perms.add('create_expense');
  if (has('sales.customer.manage') || has('procurement.request.create')) perms.add('create_party');
  if (has('inventory.movement.create') || has('procurement.purchase_order.create')) {
    perms.add('create_product');
  }
  return perms;
}

export function canAccessNavItem(
  item: NavigationItem,
  role: RoleId,
  permissions: Set<PermissionKey>,
  enabledModules: EnabledModule[] = []
): boolean {
  if (item.visibility !== 'visible') return false;
  if (item.hiddenForRoles?.includes(role)) return false;
  if (item.requiredPermission && !permissions.has(item.requiredPermission)) return false;
  if (item.requiredFeature) {
    if (item.requiredFeature === 'hr_or_assets') {
      const hasHr =
        enabledModules.includes('hr_payroll') ||
        enabledModules.includes('fixed_assets') ||
        role === 'hr' ||
        role === 'admin' ||
        role === 'accountant';
      if (!hasHr) return false;
    } else if (!enabledModules.includes(item.requiredFeature)) {
      return false;
    }
  }
  return true;
}

export function getVisibleNavigationItems(
  role: RoleId,
  enabledModules: EnabledModule[] = []
): NavigationItem[] {
  const permissions = getPermissionsForRole(role);
  return NAVIGATION_REGISTRY.filter((item) =>
    canAccessNavItem(item, role, permissions, enabledModules)
  ).sort((a, b) => a.order - b.order);
}

export function getVisibleNavigationGroups(
  role: RoleId,
  enabledModules: EnabledModule[] = []
): NavigationGroup[] {
  const items = getVisibleNavigationItems(role, enabledModules);
  return NAVIGATION_GROUP_META.map((meta) => ({
    ...meta,
    items: items.filter((item) => item.group === meta.id),
  }))
    .filter((group) => group.items.length > 0)
    .sort((a, b) => a.order - b.order);
}

/**
 * Dynamic Sidebar resolver backed strictly by server-verified permissions
 * and active Workspace scope. Never grants access beyond underlying permissions.
 */
export function getVisibleNavigationGroupsForContext(
  role: RoleId,
  permissions: Set<PermissionKey>,
  enabledModules: EnabledModule[] = [],
  allowedPillars?: readonly ShellPillarId[]
): NavigationGroup[] {
  const pillarAllowSet =
    allowedPillars && allowedPillars.length > 0
      ? new Set<ShellPillarId>(['home', ...allowedPillars])
      : null;

  const items = NAVIGATION_REGISTRY.filter((item) => {
    if (pillarAllowSet && !pillarAllowSet.has(item.pillar)) return false;
    return canAccessNavItem(item, role, permissions, enabledModules);
  }).sort((a, b) => a.order - b.order);

  return NAVIGATION_GROUP_META.map((meta) => ({
    ...meta,
    items: items.filter((item) => item.group === meta.id),
  }))
    .filter((group) => group.items.length > 0)
    .sort((a, b) => a.order - b.order);
}

export function getAuthorizedQuickCreateActions(
  permissions: Set<PermissionKey>
): QuickCreateActionDef[] {
  return QUICK_CREATE_ACTIONS.filter((a) => permissions.has(a.requiredPermission)).sort(
    (a, b) => a.order - b.order
  );
}

export function canUserCreateTasks(
  role: RoleId,
  authContext?: EffectivePermissionContext | null
): boolean {
  if (authContext) {
    if (!authContext.active) return false;
    if (authContext.isOwnerOrAdmin) return true;
    return authContext.permissions.includes('work.task.create');
  }
  return role !== 'restricted';
}

export function getQuickCreateActionsForRole(role: RoleId): QuickCreateActionDef[] {
  const permissions = getPermissionsForRole(role);
  return getAuthorizedQuickCreateActions(permissions);
}

export function resolveActiveNavItem(
  pillar: ShellPillarId,
  subTarget?: string
): NavigationItem | undefined {
  if (pillar === 'home') {
    return NAVIGATION_REGISTRY.find((i) => i.id === 'home_overview');
  }
  if (pillar === 'ai_workforce') {
    return NAVIGATION_REGISTRY.find((i) => i.id === 'ai_assistant');
  }
  if (subTarget) {
    const exact = NAVIGATION_REGISTRY.find(
      (i) => i.pillar === pillar && i.subTarget === subTarget
    );
    if (exact) return exact;
  }
  return NAVIGATION_REGISTRY.find((i) => i.pillar === pillar);
}

export function getNavItemByRoute(route: string): NavigationItem | undefined {
  return NAVIGATION_REGISTRY.find((i) => i.route === route);
}

export function getPillarMeta(pillar: ShellPillarId) {
  return NAVIGATION_GROUP_META.find((g) => g.id === pillar);
}
