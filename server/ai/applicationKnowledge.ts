import { normalizePersianText } from '../../src/engine/persian.ts';
import type { WorkTask } from '../../src/types/workCenter.ts';

export type AssistantNavigationTarget = {
  label: string;
  targetSection: 'home' | 'business' | 'finance' | 'analytics' | 'assistant';
  targetSubTab?: string;
};

interface AppGuideEntry extends AssistantNavigationTarget {
  id: string;
  description: string;
  keywords: string[];
  requiredAnyPermission: string[];
  steps: string[];
}

const APP_GUIDE: readonly AppGuideEntry[] = [
  {
    id: 'home',
    label: 'نمای اصلی کسب‌وکار',
    description: 'اولویت‌های امروز، وضعیت کلی عملیات و خلاصه‌های مجاز کسب‌وکار.',
    keywords: ['خانه', 'داشبورد', 'نمای کلی', 'امروز', 'اولویت'],
    requiredAnyPermission: [],
    targetSection: 'home',
    steps: ['از مقصد «خانه» وارد نمای اصلی شو.', 'کارت‌های امروز و هشدارهای قابل مشاهده را بررسی کن.'],
  },
  {
    id: 'work_inbox',
    label: 'مرکز کار یکپارچه',
    description: 'صندوق کار، تأییدها، ارجاع‌ها و پیگیری‌های مجاز کاربر.',
    keywords: ['مرکز کار', 'صندوق کار', 'وظیفه', 'تسک', 'تأیید', 'ارجاع', 'کارتابل'],
    requiredAnyPermission: ['work.task.read', 'work.approval.view'],
    targetSection: 'business',
    targetSubTab: 'inbox',
    steps: ['از «مرکز کار» وارد صندوق یکپارچه شو.', 'موارد نیازمند اقدام را بر اساس اولویت و سررسید بررسی کن.'],
  },
  {
    id: 'my_desk',
    label: 'میز کار من',
    description: 'کارهای مستقیم، اولویت‌ها و ارجاع‌های شخصی کاربر.',
    keywords: ['میز کار من', 'کارهای من', 'وظایف من', 'کار امروز', 'تسک های من', 'پیگیری شخصی'],
    requiredAnyPermission: ['work.task.read'],
    targetSection: 'business',
    targetSubTab: 'my_desk',
    steps: ['از «مرکز کار» وارد «میز کار من» شو.', 'وظایف مستقیم و وضعیت هرکدام را بررسی کن.'],
  },
  {
    id: 'approvals',
    label: 'صندوق تأییدها',
    description: 'پیش‌نویس‌ها و اسنادی که در محدوده مجاز کاربر نیاز به تصمیم دارند.',
    keywords: ['تأیید', 'تایید', 'پیش نویس', 'موافقت', 'رد سند', 'approval'],
    requiredAnyPermission: ['work.approval.view'],
    targetSection: 'business',
    targetSubTab: 'approvals',
    steps: ['از «مرکز کار» وارد «صندوق تأییدها» شو.', 'اثر و جزئیات هر مورد را بررسی کن و فقط در حدود اختیار خود تصمیم بگیر.'],
  },
  {
    id: 'sales',
    label: 'فروش و فاکتورها',
    description: 'فاکتور فروش، پیش‌فاکتور، سفارش و پیگیری فروش.',
    keywords: ['فروش', 'فاکتور فروش', 'پیش فاکتور', 'مشتری', 'سفارش فروش', 'quote', 'invoice'],
    requiredAnyPermission: ['sales.customer.read', 'sales.invoice.create'],
    targetSection: 'business',
    targetSubTab: 'sales',
    steps: ['از «فضای کسب‌وکار» وارد «فروش و فاکتورها» شو.', 'طرف‌حساب و اقلام را انتخاب کن و پیش از ثبت، جمع و شرایط سند را بازبینی کن.'],
  },
  {
    id: 'purchases',
    label: 'خرید و تأمین',
    description: 'خرید از تأمین‌کننده، درخواست و سفارش خرید و تطبیق مدارک خرید.',
    keywords: ['خرید', 'فاکتور خرید', 'سفارش خرید', 'تأمین کننده', 'تامین کننده', 'خریداری', 'purchase', 'supplier'],
    requiredAnyPermission: ['procurement.supplier.read', 'procurement.purchase_order.create'],
    targetSection: 'business',
    targetSubTab: 'purchases',
    steps: ['از «فضای کسب‌وکار» وارد «خرید و تأمین» شو.', 'تأمین‌کننده و اقلام را بررسی کن؛ سفارش، رسید کالا و فاکتور خرید را با هم یکی فرض نکن.'],
  },
  {
    id: 'inventory',
    label: 'کالا و انبار',
    description: 'کاتالوگ کالا، موجودی، گردش، انبارگردانی و بچ/انقضا.',
    keywords: ['انبار', 'موجودی', 'کالا', 'بچ', 'سری ساخت', 'انقضا', 'stock', 'inventory'],
    requiredAnyPermission: ['inventory.item.read'],
    targetSection: 'business',
    targetSubTab: 'inventory',
    steps: ['از «فضای کسب‌وکار» وارد «کالا و انبار» شو.', 'موجودی و گردش را در انبار مجاز انتخاب‌شده بررسی کن.'],
  },
  {
    id: 'parties',
    label: 'مشتریان و تأمین‌کنندگان',
    description: 'پرونده طرف‌حساب‌ها و اطلاعاتی که در محدوده دسترسی کاربر قرار دارد.',
    keywords: ['مشتری', 'مشتریان', 'تأمین کننده', 'تامین کننده', 'طرف حساب', 'دفتر حساب', 'پرونده مشتری'],
    requiredAnyPermission: ['sales.customer.read', 'procurement.supplier.read'],
    targetSection: 'business',
    targetSubTab: 'parties',
    steps: ['از «فضای کسب‌وکار» وارد «مشتریان و تأمین‌کنندگان» شو.', 'پرونده طرف‌حساب و سوابق قابل مشاهده را بررسی کن.'],
  },
  {
    id: 'checks',
    label: 'چک‌های صیادی',
    description: 'چک‌های دریافتی و پرداختی، سررسیدها و وضعیت چک.',
    keywords: ['چک', 'صیادی', 'سررسید چک', 'چک برگشتی', 'وصول چک'],
    requiredAnyPermission: ['finance.check.read'],
    targetSection: 'finance',
    targetSubTab: 'checks',
    steps: ['از بخش مالی وارد «چک‌های صیادی» شو.', 'وضعیت و سررسید چک را بررسی کن؛ ثبت یا تغییر وضعیت تابع مجوز جداگانه است.'],
  },
  {
    id: 'settlements',
    label: 'مطالبات و تسویه',
    description: 'پیگیری دریافتنی‌ها، پرداختنی‌ها و تخصیص تسویه.',
    keywords: ['تسویه', 'دریافتنی', 'پرداختنی', 'مطالبات', 'بدهکار', 'وصول'],
    requiredAnyPermission: ['finance.settlement.read', 'finance.reports.read'],
    targetSection: 'finance',
    targetSubTab: 'receivables',
    steps: ['از بخش مالی وارد «مطالبات و تسویه» شو.', 'مانده و اسناد باز را بررسی کن؛ تخصیص یا برگشت تسویه نیازمند مجوز عملیاتی است.'],
  },
  {
    id: 'accounting',
    label: 'دفتر کل و حسابداری',
    description: 'دفتر روزنامه، اسناد حسابداری، تراز آزمایشی و مغایرت.',
    keywords: ['دفتر کل', 'حسابداری', 'سند حسابداری', 'روزنامه', 'تراز آزمایشی', 'مغایرت بانکی'],
    requiredAnyPermission: ['finance.journal.read', 'finance.reports.read'],
    targetSection: 'finance',
    targetSubTab: 'accountant',
    steps: ['از بخش مالی وارد «دفتر کل و حسابداری» شو.', 'سند، سطرها و اثر حسابداری را قبل از هرگونه تأیید یا ثبت بررسی کن.'],
  },
  {
    id: 'reports',
    label: 'گزارش‌ها و صورت‌های مالی',
    description: 'گزارش‌های عملکرد، سود و زیان، ترازنامه و تحلیل مالی.',
    keywords: ['گزارش', 'گزارش مالی', 'سود و زیان', 'ترازنامه', 'نقدینگی', 'تحلیل عملکرد'],
    requiredAnyPermission: ['finance.reports.read'],
    targetSection: 'analytics',
    targetSubTab: 'reports',
    steps: ['از بخش هوشمندی وارد «گزارش‌ها و صورت‌های مالی» شو.', 'بازه زمانی و دامنه گزارش را بررسی کن و ارقام را با منبع آن‌ها تطبیق بده.'],
  },
  {
    id: 'assistant',
    label: 'دستیار بریس',
    description: 'گفت‌وگو درباره داده‌های مجاز، راهنمای برنامه و ساخت پیش‌نویس‌های قابل بازبینی.',
    keywords: ['دستیار', 'هوش مصنوعی', 'چت', 'عامل', 'ایجنت', 'راهنمای برنامه', 'کمک'],
    requiredAnyPermission: [],
    targetSection: 'assistant',
    steps: ['از دستیار بریس سؤال بپرس.', 'برای عملیات مالی یا تغییردهنده داده، پیش‌نویس و تأیید جداگانه لازم است.'],
  },
];

export function getApplicationGuide(
  rawQuery: string,
  permissionList: readonly string[]
): {
  matched: boolean;
  availableCount: number;
  items: Array<AppGuideEntry>;
  messageFa: string;
} {
  const permissions = new Set(permissionList);
  const available = APP_GUIDE.filter((entry) =>
    entry.requiredAnyPermission.length === 0 ||
    entry.requiredAnyPermission.some((permission) => permissions.has(permission))
  );
  const query = normalizePersianText(rawQuery).trim();
  if (!query) {
    return {
      matched: false,
      availableCount: available.length,
      items: available.slice(0, 6).map((entry) => ({ ...entry })),
      messageFa: 'این‌ها مقصدهای مرتبطی هستند که در دسترسی فعلی شما وجود دارند.',
    };
  }

  const matches = available.map((entry) => {
    const haystack = normalizePersianText([
      entry.label,
      entry.description,
      ...entry.keywords,
    ].join(' '));
    const score = query.split(/\s+/).filter((term) => term.length >= 2 && haystack.includes(term)).length;
    return { entry, score };
  }).filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((item) => ({ ...item.entry }));

  return {
    matched: matches.length > 0,
    availableCount: available.length,
    items: matches,
    messageFa: matches.length
      ? 'مقصدهای زیر با درخواست شما هم‌خوانی دارند.'
      : 'درخواست با مقصد مشخصی در برنامه تطبیق داده نشد؛ نام بخش یا کاری را دقیق‌تر بیان کنید.',
  };
}

export type AssistantWorkTask = Pick<
  WorkTask,
  'id' | 'title' | 'description' | 'creatorId' | 'assigneeId' | 'sensitive' |
  'status' | 'priority' | 'dueDateIso' | 'relatedDocLabel' | 'relatedEntityType' | 'relatedEntityId'
>;

const ACTIVE_TASK_STATUSES = new Set(['open', 'accepted', 'in_progress', 'blocked', 'waiting']);
const PRIORITY_SCORE: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function getMyWorkSummary(
  visibleTasks: readonly AssistantWorkTask[],
  userId: string,
  todayIso: string
): {
  total: number;
  overdueCount: number;
  dueTodayCount: number;
  tasks: Array<{
    id: string;
    title: string;
    description: string;
    status: string;
    priority: string;
    dueDateIso?: string;
    overdue: boolean;
    relatedDocLabel?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
  }>;
} {
  const tasks = visibleTasks
    .filter((task) =>
      !task.sensitive &&
      ACTIVE_TASK_STATUSES.has(task.status) &&
      (task.assigneeId === userId || task.creatorId === userId)
    )
    .map((task) => {
      const dueDateIso = task.dueDateIso?.slice(0, 10);
      return {
        id: task.id,
        title: task.title.slice(0, 160),
        description: task.description.slice(0, 280),
        status: task.status,
        priority: task.priority,
        dueDateIso,
        overdue: Boolean(dueDateIso && dueDateIso < todayIso),
        relatedDocLabel: task.relatedDocLabel?.slice(0, 120),
        relatedEntityType: task.relatedEntityType?.slice(0, 40),
        relatedEntityId: task.relatedEntityId?.slice(0, 80),
      };
    })
    .sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.dueDateIso && b.dueDateIso && a.dueDateIso !== b.dueDateIso) {
        return a.dueDateIso.localeCompare(b.dueDateIso);
      }
      if (a.dueDateIso && !b.dueDateIso) return -1;
      if (!a.dueDateIso && b.dueDateIso) return 1;
      return (PRIORITY_SCORE[a.priority] ?? 4) - (PRIORITY_SCORE[b.priority] ?? 4);
    });

  return {
    total: tasks.length,
    overdueCount: tasks.filter((task) => task.overdue).length,
    dueTodayCount: tasks.filter((task) => task.dueDateIso === todayIso).length,
    tasks: tasks.slice(0, 12),
  };
}
