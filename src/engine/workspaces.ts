import type { EffectivePermissionContext, GranularPermission } from './authorization.ts';
import type { RoleId } from './osContracts.ts';
import type { AccentSwatchId } from '../lib/workspaceTheme.ts';
import type { ShellPillarId } from '../navigation/navigationRegistry.ts';

/**
 * Canonical BERIS 3.0 Responsibility Workspaces (22 distinct operational workspaces).
 * A workspace is a scoped lens on top of server-verified EffectivePermissionContext:
 * selecting a workspace NEVER expands the user's underlying permissions.
 */
export type WorkspaceId =
  | 'owner_ceo'
  | 'executive_mgmt'
  | 'operations_mgmt'
  | 'finance_manager'
  | 'general_accountant'
  | 'accounts_receivable'
  | 'accounts_payable'
  | 'treasury'
  | 'sales_manager'
  | 'sales_rep'
  | 'procurement_manager'
  | 'procurement_officer'
  | 'warehouse_manager'
  | 'warehouse_operator'
  | 'quality_control'
  | 'hr_manager'
  | 'hr_specialist'
  | 'payroll_specialist'
  | 'customer_support'
  | 'logistics_delivery'
  | 'auditor'
  | 'system_admin';

export interface WorkspaceDefinition {
  id: WorkspaceId;
  labelFa: string;
  labelEn: string;
  departmentFa: string;
  departmentEn: string;
  descriptionFa: string;
  baseRoleId: RoleId;
  /** User MUST hold ALL of these permissions (or be owner/admin) to enter this workspace. */
  requiredPermissions: readonly GranularPermission[];
  /** Accent identity mapped to Beris restrained semantic palette. */
  accentSwatch: AccentSwatchId;
  defaultPillar: ShellPillarId;
  defaultSubTarget?: string;
  allowedPillars: readonly ShellPillarId[];
  aiDomainContextFa: string;
  quickActionIds: readonly string[];
}

export const WORKSPACE_REGISTRY: readonly WorkspaceDefinition[] = [
  // Executive & Operations
  {
    id: 'owner_ceo',
    labelFa: 'مالک / مدیرعامل',
    labelEn: 'Owner / CEO',
    departmentFa: 'مدیریت ارشد',
    departmentEn: 'Executive',
    descriptionFa: 'اتاق کنترل سازمان، نقدینگی، ریسک‌ها و تأییدهای استراتژیک',
    baseRoleId: 'admin',
    requiredPermissions: ['system.permissions.manage', 'finance.reports.read'],
    accentSwatch: 'teal',
    defaultPillar: 'home',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce', 'system_admin'],
    aiDomainContextFa: 'تحلیل کلان سازمان، نقدینگی، تمرکز مشتری/تأمین‌کننده و تصمیم‌های استراتژیک',
    quickActionIds: ['qc_sale', 'qc_purchase', 'qc_check', 'qc_settlement', 'qc_expense'],
  },
  {
    id: 'executive_mgmt',
    labelFa: 'مدیریت اجرایی',
    labelEn: 'Executive Management',
    departmentFa: 'مدیریت ارشد',
    departmentEn: 'Executive',
    descriptionFa: 'نمای عملکرد واحدها، گلوگاه‌های عملیاتی و گزارش‌های مدیریتی',
    baseRoleId: 'admin',
    requiredPermissions: ['finance.reports.read', 'system.org.manage'],
    accentSwatch: 'cyan',
    defaultPillar: 'intelligence',
    defaultSubTarget: 'overview',
    allowedPillars: ['home', 'work_center', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'پایش عملکرد واحدهای سازمانی، SLA و تصمیم‌های اجرایی',
    quickActionIds: ['qc_expense'],
  },
  {
    id: 'operations_mgmt',
    labelFa: 'مدیریت عملیات',
    labelEn: 'Operations Management',
    departmentFa: 'عملیات',
    departmentEn: 'Operations',
    descriptionFa: 'هماهنگی خرید، انبار، ارسال و صف تحویل‌های بین‌واحدی',
    baseRoleId: 'admin',
    requiredPermissions: ['procurement.supplier.read', 'inventory.item.read', 'work.task.create'],
    accentSwatch: 'cobalt',
    defaultPillar: 'work_center',
    defaultSubTarget: 'pods',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'گلوگاه‌های عملیاتی زنجیره تأمین، تحویل سفارش و هماهنگی تیم‌ها',
    quickActionIds: ['qc_purchase', 'qc_product'],
  },

  // Finance & Treasury
  {
    id: 'finance_manager',
    labelFa: 'مدیر مالی',
    labelEn: 'Finance Manager',
    departmentFa: 'مالی و حسابداری',
    departmentEn: 'Finance',
    descriptionFa: 'نظارت بر دفتر کل، صورت‌های مالی، قفل دوره و کنترل داخلی',
    baseRoleId: 'accountant',
    requiredPermissions: ['finance.journal.read', 'finance.reports.read', 'finance.period.lock'],
    accentSwatch: 'indigo',
    defaultPillar: 'business_space',
    defaultSubTarget: 'accountant',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'مغایرت‌های مالی، ترازنامه، سود و زیان و کنترل بستن دوره',
    quickActionIds: ['qc_check', 'qc_settlement', 'qc_expense'],
  },
  {
    id: 'general_accountant',
    labelFa: 'حسابدار کل',
    labelEn: 'General Accountant',
    departmentFa: 'مالی و حسابداری',
    departmentEn: 'Finance',
    descriptionFa: 'ثبت و بررسی اسناد روزنامه، تراز آزمایشی و تطبیق سه‌جانبه',
    baseRoleId: 'accountant',
    requiredPermissions: ['finance.journal.read', 'finance.journal.create'],
    accentSwatch: 'indigo',
    defaultPillar: 'business_space',
    defaultSubTarget: 'accountant',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'اسناد حسابداری دوطرفه، کنترل تراز و تطبیق اسناد مالی',
    quickActionIds: ['qc_settlement', 'qc_expense'],
  },
  {
    id: 'accounts_receivable',
    labelFa: 'حساب‌های دریافتنی',
    labelEn: 'Accounts Receivable',
    departmentFa: 'مالی و حسابداری',
    departmentEn: 'Finance',
    descriptionFa: 'مطالبات مشتریان، پیگیری وصول، چک‌های دریافتی و تسویه',
    baseRoleId: 'accountant',
    requiredPermissions: ['finance.settlement.read', 'sales.customer.read'],
    accentSwatch: 'emerald',
    defaultPillar: 'business_space',
    defaultSubTarget: 'receivables',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'تحلیل سن مطالبات، وعده‌های پرداخت و پیگیری مشتریان بدهکار',
    quickActionIds: ['qc_settlement', 'qc_check'],
  },
  {
    id: 'accounts_payable',
    labelFa: 'حساب‌های پرداختنی',
    labelEn: 'Accounts Payable',
    departmentFa: 'مالی و حسابداری',
    departmentEn: 'Finance',
    descriptionFa: 'بدهی به تأمین‌کنندگان، تطبیق سه‌طرفه و برنامه‌ریزی پرداخت',
    baseRoleId: 'accountant',
    requiredPermissions: ['finance.settlement.read', 'procurement.supplier.read'],
    accentSwatch: 'amber',
    defaultPillar: 'business_space',
    defaultSubTarget: 'purchases',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'سررسید بدهی تأمین‌کنندگان، تطبیق فاکتور خرید و جریان نقدی خروجی',
    quickActionIds: ['qc_settlement', 'qc_check', 'qc_expense'],
  },
  {
    id: 'treasury',
    labelFa: 'خزانه‌داری',
    labelEn: 'Treasury',
    departmentFa: 'خزانه‌داری',
    departmentEn: 'Treasury',
    descriptionFa: 'حساب‌های بانکی، تطبیق چندسیگناله صورت‌حساب و چک‌های صیادی',
    baseRoleId: 'accountant',
    requiredPermissions: ['finance.bank_account.read', 'finance.check.read'],
    accentSwatch: 'emerald',
    defaultPillar: 'business_space',
    defaultSubTarget: 'checks',
    allowedPillars: ['home', 'work_center', 'business_space', 'ai_workforce'],
    aiDomainContextFa: 'موجودی بانک‌ها، تطبیق صورت‌حساب و سررسید چک‌ها',
    quickActionIds: ['qc_check', 'qc_settlement'],
  },

  // Sales & CRM
  {
    id: 'sales_manager',
    labelFa: 'مدیر فروش',
    labelEn: 'Sales Manager',
    departmentFa: 'فروش و مشتریان',
    departmentEn: 'Sales',
    descriptionFa: 'مدیریت تیم فروش، تخفیف‌ها، اعتبار مشتریان و سودآوری فروش',
    baseRoleId: 'sales',
    requiredPermissions: ['sales.customer.read', 'sales.discount.approve'],
    accentSwatch: 'emerald',
    defaultPillar: 'business_space',
    defaultSubTarget: 'sales',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'عملکرد تیم فروش، تخفیف‌های غیرعادی، اعتبار و سودآوری مشتریان',
    quickActionIds: ['qc_sale', 'qc_party'],
  },
  {
    id: 'sales_rep',
    labelFa: 'کارشناس فروش',
    labelEn: 'Sales Representative',
    departmentFa: 'فروش و مشتریان',
    departmentEn: 'Sales',
    descriptionFa: 'مشتریان اختصاصی، صدور پیش‌فاکتور/فاکتور فروش و پیگیری وصول',
    baseRoleId: 'sales',
    requiredPermissions: ['sales.customer.read', 'sales.invoice.create'],
    accentSwatch: 'cyan',
    defaultPillar: 'business_space',
    defaultSubTarget: 'sales',
    allowedPillars: ['home', 'work_center', 'business_space', 'ai_workforce'],
    aiDomainContextFa: 'خلاصه تاریخچه مشتریان اختصاصی و پیشنهاد پیگیری فروش',
    quickActionIds: ['qc_sale', 'qc_party', 'qc_settlement'],
  },

  // Procurement
  {
    id: 'procurement_manager',
    labelFa: 'مدیر تدارکات',
    labelEn: 'Procurement Manager',
    departmentFa: 'خرید و تدارکات',
    departmentEn: 'Procurement',
    descriptionFa: 'تأیید درخواست‌های خرید، کنترل قیمت و ارزیابی تأمین‌کنندگان',
    baseRoleId: 'buyer',
    requiredPermissions: ['procurement.supplier.read', 'procurement.request.approve'],
    accentSwatch: 'amber',
    defaultPillar: 'business_space',
    defaultSubTarget: 'purchases',
    allowedPillars: ['home', 'work_center', 'business_space', 'intelligence', 'ai_workforce'],
    aiDomainContextFa: 'مقایسه قیمت تأمین‌کنندگان، تأخیر تحویل و کنترل بودجه خرید',
    quickActionIds: ['qc_purchase', 'qc_party'],
  },
  {
    id: 'procurement_officer',
    labelFa: 'کارشناس خرید',
    labelEn: 'Procurement Officer',
    departmentFa: 'خرید و تدارکات',
    departmentEn: 'Procurement',
    descriptionFa: 'ثبت درخواست خرید، صدور سفارش خرید (PO) و هماهنگی تحویل',
    baseRoleId: 'buyer',
    requiredPermissions: ['procurement.supplier.read', 'procurement.request.create'],
    accentSwatch: 'amber',
    defaultPillar: 'business_space',
    defaultSubTarget: 'purchases',
    allowedPillars: ['home', 'work_center', 'business_space', 'ai_workforce'],
    aiDomainContextFa: 'پیگیری سفارش‌های خرید باز و پیشنهاد زمان سفارش مجدد',
    quickActionIds: ['qc_purchase', 'qc_party', 'qc_product'],
  },

  // Warehouse, Quality & Logistics
  {
    id: 'warehouse_manager',
    labelFa: 'مدیر انبار',
    labelEn: 'Warehouse Manager',
    departmentFa: 'انبار و لجستیک',
    departmentEn: 'Warehouse',
    descriptionFa: 'موجودی ۴گانه، انبارگردانی، تعدیل‌ها، بچ و کنترل انقضا',
    baseRoleId: 'warehouse',
    requiredPermissions: ['inventory.item.read', 'inventory.adjustment.approve'],
    accentSwatch: 'sky',
    defaultPillar: 'business_space',
    defaultSubTarget: 'inventory',
    allowedPillars: ['home', 'work_center', 'business_space', 'ai_workforce'],
    aiDomainContextFa: 'ریسک کمبود و انقضای کالا، انبارگردانی و تأیید تعدیل‌ها',
    quickActionIds: ['qc_product'],
  },
  {
    id: 'warehouse_operator',
    labelFa: 'اپراتور انبار',
    labelEn: 'Warehouse Operator',
    departmentFa: 'انبار و لجستیک',
    departmentEn: 'Warehouse',
    descriptionFa: 'دریافت کالا (GRN)، جاگذاری، جمع‌آوری و حواله ارسال سریع',
    baseRoleId: 'warehouse',
    requiredPermissions: ['inventory.item.read', 'inventory.receipt.confirm'],
    accentSwatch: 'sky',
    defaultPillar: 'work_center',
    defaultSubTarget: 'pods',
    allowedPillars: ['home', 'work_center', 'business_space'],
    aiDomainContextFa: 'صف رسیدهای ورودی و جمع‌آوری سفارش‌ها در انبارهای مجاز',
    quickActionIds: [],
  },
  {
    id: 'quality_control',
    labelFa: 'کنترل کیفیت',
    labelEn: 'Quality Control',
    departmentFa: 'کیفیت و قرنطینه',
    departmentEn: 'Quality',
    descriptionFa: 'بررسی کالاهای قرنطینه، تأیید/رد مرجوعی و گزارش عدم انطباق',
    baseRoleId: 'warehouse',
    requiredPermissions: ['inventory.quality.resolve'],
    accentSwatch: 'emerald',
    defaultPillar: 'business_space',
    defaultSubTarget: 'inventory',
    allowedPillars: ['home', 'work_center', 'business_space'],
    aiDomainContextFa: 'بچ‌های قرنطینه‌شده، اقلام آسیب‌دیده و کیفیت تأمین‌کنندگان',
    quickActionIds: [],
  },
  {
    id: 'logistics_delivery',
    labelFa: 'لجستیک و ارسال',
    labelEn: 'Logistics & Delivery',
    departmentFa: 'انبار و لجستیک',
    departmentEn: 'Logistics',
    descriptionFa: 'تخصیص راننده و مسیر، حواله خروج و ثبت رسید تحویل مشتری (PoD)',
    baseRoleId: 'warehouse',
    requiredPermissions: ['inventory.movement.create'],
    accentSwatch: 'amber',
    defaultPillar: 'work_center',
    defaultSubTarget: 'inbox',
    allowedPillars: ['home', 'work_center', 'business_space'],
    aiDomainContextFa: 'وضعیت ارسال‌ها، تحویل‌های ناموفق و بهینه‌سازی مسیر',
    quickActionIds: [],
  },

  // Human Resources & Payroll
  {
    id: 'hr_manager',
    labelFa: 'مدیر منابع انسانی',
    labelEn: 'HR Manager',
    departmentFa: 'منابع انسانی',
    departmentEn: 'Human Resources',
    descriptionFa: 'ساختار سازمانی، پرونده پرسنل، قراردادها و مدیریت حقوق',
    baseRoleId: 'hr',
    requiredPermissions: ['hr.employee.manage', 'hr.payroll.read'],
    accentSwatch: 'rose',
    defaultPillar: 'business_space',
    defaultSubTarget: 'hr_assets',
    allowedPillars: ['home', 'work_center', 'business_space', 'ai_workforce'],
    aiDomainContextFa: 'ساختار تیم، نواقص پرونده پرسنل و برنامه‌ریزی نیروی انسانی',
    quickActionIds: [],
  },
  {
    id: 'hr_specialist',
    labelFa: 'کارشناس منابع انسانی',
    labelEn: 'HR Specialist',
    departmentFa: 'منابع انسانی',
    departmentEn: 'Human Resources',
    descriptionFa: 'حضور و غیاب، شیفت‌ها، مرخصی و پرونده‌های اداری کارکنان',
    baseRoleId: 'hr',
    requiredPermissions: ['hr.employee.read'],
    accentSwatch: 'plum',
    defaultPillar: 'business_space',
    defaultSubTarget: 'hr_assets',
    allowedPillars: ['home', 'work_center', 'business_space'],
    aiDomainContextFa: 'مدارک پرسنلی و پیگیری وضعیت مرخصی و شیفت‌ها',
    quickActionIds: [],
  },
  {
    id: 'payroll_specialist',
    labelFa: 'کارشناس حقوق و دستمزد',
    labelEn: 'Payroll Specialist',
    departmentFa: 'منابع انسانی و مالی',
    departmentEn: 'Payroll',
    descriptionFa: 'تهیه و محاسبه لیست حقوق، کسورات، مساعده و کنترل تفکیک وظایف',
    baseRoleId: 'hr',
    requiredPermissions: ['hr.payroll.read', 'hr.payroll.prepare'],
    accentSwatch: 'rose',
    defaultPillar: 'business_space',
    defaultSubTarget: 'hr_assets',
    allowedPillars: ['home', 'work_center', 'business_space'],
    aiDomainContextFa: 'محاسبه حقوق ناخالص/خالص، مساعده‌ها و انطباق فیش حقوقی',
    quickActionIds: [],
  },

  // Support, Audit & Admin
  {
    id: 'customer_support',
    labelFa: 'پشتیبانی مشتریان',
    labelEn: 'Customer Support',
    departmentFa: 'خدمات مشتریان',
    departmentEn: 'Support',
    descriptionFa: 'تیکت‌های مشتریان، SLA، شکایات و ثبت درخواست مرجوعی',
    baseRoleId: 'sales',
    requiredPermissions: ['support.ticket.manage'],
    accentSwatch: 'teal',
    defaultPillar: 'work_center',
    defaultSubTarget: 'inbox',
    allowedPillars: ['home', 'work_center', 'business_space'],
    aiDomainContextFa: 'تیکت‌های باز، زمان پاسخ SLA و پیگیری شکایات مشتریان',
    quickActionIds: [],
  },
  {
    id: 'auditor',
    labelFa: 'حسابرس داخلی',
    labelEn: 'Internal Auditor',
    departmentFa: 'حسابرسی و کنترل داخلی',
    departmentEn: 'Audit',
    descriptionFa: 'بازبینی فقط-خواندنی اسناد، لاگ ممیزی، مغایرت‌ها و انطباق',
    baseRoleId: 'admin',
    requiredPermissions: ['system.audit.read', 'finance.journal.read'],
    accentSwatch: 'violet',
    defaultPillar: 'intelligence',
    defaultSubTarget: 'reports',
    allowedPillars: ['home', 'work_center', 'intelligence'],
    aiDomainContextFa: 'یافتن ناهنجاری‌های مالی، بررسی لاگ تغییرات و کنترل تفکیک وظایف',
    quickActionIds: [],
  },
  {
    id: 'system_admin',
    labelFa: 'مدیر سیستم',
    labelEn: 'System Administrator',
    departmentFa: 'فناوری و امنیت',
    departmentEn: 'System Admin',
    descriptionFa: 'مدیریت کاربران، سیاست‌های دسترسی، افزونه‌ها و پشتیبان‌گیری',
    baseRoleId: 'admin',
    requiredPermissions: ['system.users.manage', 'system.settings.manage'],
    accentSwatch: 'violet',
    defaultPillar: 'system_admin',
    defaultSubTarget: 'policies',
    allowedPillars: ['home', 'work_center', 'system_admin', 'intelligence'],
    aiDomainContextFa: 'پیکربندی دسترسی‌ها، امنیت نشست‌ها و مدیریت افزونه‌ها',
    quickActionIds: [],
  },
] as const;

export function getWorkspaceDef(id?: string | null): WorkspaceDefinition | undefined {
  if (!id) return undefined;
  return WORKSPACE_REGISTRY.find((w) => w.id === id);
}

/**
 * Resolves the exact list of workspaces a user is genuinely authorized to switch into,
 * strictly derived from their server-verified EffectivePermissionContext.
 * Never grants access to restricted workspaces just because a user clicks a switcher.
 */
export function resolveAuthorizedWorkspaces(
  authContext?: EffectivePermissionContext | null,
  fallbackRoleId: RoleId = 'restricted'
): WorkspaceDefinition[] {
  if (authContext) {
    if (!authContext.active) return [];
    if (authContext.isOwnerOrAdmin) {
      return [...WORKSPACE_REGISTRY];
    }
    const permSet = new Set(authContext.permissions);
    return WORKSPACE_REGISTRY.filter((ws) =>
      ws.requiredPermissions.every((reqPerm) => permSet.has(reqPerm))
    );
  }

  // Safe fallback when server authContext isn't loaded yet (unit tests / offline shell init)
  if (fallbackRoleId === 'restricted') return [];
  if (fallbackRoleId === 'admin') return [...WORKSPACE_REGISTRY];
  return WORKSPACE_REGISTRY.filter((ws) => ws.baseRoleId === fallbackRoleId);
}

export function pickDefaultWorkspaceId(
  authorized: readonly WorkspaceDefinition[],
  roleId: RoleId
): WorkspaceId | null {
  if (authorized.length === 0) return null;
  const preferredByRole: Record<RoleId, WorkspaceId> = {
    admin: 'owner_ceo',
    accountant: 'general_accountant',
    sales: 'sales_rep',
    buyer: 'procurement_officer',
    warehouse: 'warehouse_operator',
    hr: 'hr_manager',
    medical_plugin: 'sales_rep',
    restricted: 'customer_support',
  };
  const preferred = preferredByRole[roleId];
  return authorized.find((w) => w.id === preferred)?.id ?? authorized[0].id;
}
