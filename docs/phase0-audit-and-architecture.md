# گزارش ممیزی فاز صفر و نقشه معماری سیستم (Beris Phase 0 Audit & Architecture Map)

این سند نقشه معماری پایه، جداول دیتابیس، موتورهای قطعی، مسیرهای API، مدل دسترسی فعلی و اصلاحات بنیادین فاز صفر (P0) را پیش از توسعهٔ قابلیت‌های فازهای بعدی مستند می‌کند.

---

## ۱. پشته فنی و ساختار ماژول‌ها

- **فرانت‌اند:** React 19 + Vite + TypeScript + Tailwind CSS v4 + Motion + Lucide Icons
  - نقطه ورود: `src/App.tsx` (ناوبری ۵بخشی: خانه، کارها و فاکتورها، مالی و چک، تحلیل‌ها، دستیار + تنظیمات و پرسنل)
  - موتور قطعی سمت کلاینت/مشترک (`src/engine/`):
    - `money.ts`: حسابداری تمام‌صحیح بر پایهٔ ریال (پرهیز از اعشار شناور، گرد کردن Half-Up، تبدیل به تومان برای نمایش)
    - `jalali.ts`: تقویم دقیق جلالی/شمسی و محاسبه اختلاف روز و تاریخ‌های نسبی فارسی
    - `persian.ts`: نرمال‌سازی حروف عربی/فارسی، تبدیل ارقام، تشخیص اعداد و مقادیر محاوره‌ای، پاک‌سازی ورودی‌های غیرمعتمد
    - `accounting.ts`: محاسبه قطعی فاکتور، دفتر روزنامه دوبل، تراز آزمایشی، سود و زیان، ترازنامه، صورت جریان وجوه نقد، عمر بدهی، ریسک مشتری و اعتبارسنجی صیاد/مودیان
    - `inventory.ts`: تخصیص FEFO بچ/لات، هشدار انقضا، ردیابی فراخوان (Recall)، بهای تمام‌شده و ارزش‌گذاری موجودی (`weighted_avg` / `fifo`)، تحلیل ABC و شبیه‌ساز What-If
  - کتابخانه‌های کلاینت (`src/lib/`): `apiClient.ts`, `offline.ts`, `http.ts`, `imageUpload.ts`, `voiceInput.ts`, `excel.ts`
- **بک‌اند:** Node.js + Express (`server.ts`) + `node:sqlite` (WAL Mode + Foreign Keys)
  - سرویس‌های هسته (`server/services/`):
    - `transaction.ts`: تراکنش اتمیک `BEGIN IMMEDIATE ... COMMIT / ROLLBACK` و زیرساخت Idempotency
    - `invoiceLifecycleService.ts`: چرخه قطعی صدور، تأیید، تبدیل پیش‌فاکتور و برگردان اسناد با به‌روزرسانی اتمیک موجودی، بچ FEFO، لایه ارزش‌گذاری و دفتر روزنامه
    - `requestContext.ts`: شناسه یکتای درخواست (`X-Request-Id`) و زمینهٔ ممیزی (`actorType`, `ipAddress`)
  - امنیت و احراز هویت: `server/auth.ts`, `server/middleware/security.ts`, `server/middleware/errorHandler.ts`
  - مسیرهای ماژولار: `server/routes/extensions.ts`, `server/routes/masterData.ts`
  - لایه هوش مصنوعی قابل تعویض: `server/ai/provider.ts`, `server/ai/agent.ts`, `server/ai/config.ts` (هوش مصنوعی فقط استخراج/پیش‌نویس می‌سازد؛ هیچ عددی را محاسبه یا ذخیره نمی‌کند)

---

## ۲. جداول پایگاه داده SQLite (با Migration 008)

- **هسته کسب‌وکار و امنیت:** `schema_migrations`, `businesses`, `users`, `user_sessions`, `rate_limit_hits`, `idempotency_records`, `audit_logs` (دارای تریگر منع ویرایش و حذف برای تغییرناپذیری کامل)
- **داده‌های پایه (Master Data):** `parties`, `party_activities`, `products`, `product_suppliers`, `warehouses`, `product_batches`, `institutional_contracts`
- **اسناد مالی و موجودی:** `invoices`, `checks`, `expenses`, `journal_entries`, `inventory_movements`, `stock_valuation_layers`, `payment_promises`
- **هوش مصنوعی، تعامل و ماژول‌ها:** `review_queue`, `messages`, `ai_memories`, `automations`, `accountant_shares`, `employees`, `fixed_assets`, `loans_obligations`

---

## ۳. ماتریس نقش‌های کاربری (RBAC)

| نقش | دسترسی‌های مجاز | محدودیت‌ها |
|---|---|---|
| `owner` (مالک) | دسترسی کامل مالی، تنظیمات، قفل دوره، پرسنل، رمز مالک، نشست‌ها | — |
| `accountant` (حسابدار) | اسناد مالی، سند دستی، قفل دوره، چک، هزینه، بکاپ، لینک حسابدار | فاقد تنظیم رمز مالک |
| `salesperson` (فروشنده) | طرف‌حساب، فاکتور فروش، تأیید/برگردان فروش، چک، یادآوری | فاقد تنظیمات سیستم، قفل دوره، سند دستی، حقوق و دارایی |
| `warehouse` (انباردار) | کاتالوگ کالا، بچ/لات، انبار، انتقال بین انبار، انبارگردانی، تعدیل | فاقد اسناد مالی و قیمت‌گذاری فروش |
| `buyer` (مسئول خرید) | طرف‌حساب/تأمین‌کننده، کاتالوگ کالا و لینک تأمین‌کننده | فاقد صدور فاکتور فروش، سند دستی و تنظیمات مالی |

---

## ۴. اصلاحات قطعی فاز صفر (P0 Fixes)

1. **یکپارچه‌سازی ارزش‌گذاری انبار و بهای تمام‌شده (COGS):**
   - افزودن حساب‌های `1310` (مالیات ارزش افزوده خرید / قابل تهاتر) و `5200` (بهای تمام‌شده کالای فروش‌رفته - COGS).
   - ثبت خرید کالا در دارایی `1200` (موجودی کالا) و ثبت همزمان سند `5200 / 1200` در فروش و برگشت از فروش.
   - جدول `stock_valuation_layers` و پشتیبانی انتخابی `weighted_avg` (میانگین موزون، پیش‌فرض) و `fifo` در تنظیمات کسب‌وکار.
2. **تراکنش اتمیک (Atomicity) در چرخه اسناد و چک‌ها:**
   - تمام مسیرهای حساس مالی و انبار (`/api/invoices`, `/confirm`, `/reverse`, `/convert`, `/api/review-queue/:id/resolve`, `/api/checks`, `/api/checks/:id/status`, `/api/expenses`, `/api/settlements`, `/api/inventory/batches`, `/transfer`) داخل `BEGIN IMMEDIATE ... COMMIT / ROLLBACK` اجرا می‌شوند.
   - در تایید پیش‌نویس (`confirm`) و برگردان فاکتور (`reverse`)، تخصیص/بازگشت بچ‌های FEFO، لایه‌های ارزش‌گذاری و ثبت ردیف‌های `inventory_movements` نیز به‌صورت کامل انجام می‌شود.
3. **تکرارناپذیری درخواست‌ها (Idempotency) و جداسازی صف آفلاین:**
   - جدول `idempotency_records` با کلید `(business_id, idempotency_key, method, path)` از ثبت تکراری در همزمانی یا ارسال مجدد آفلاین جلوگیری می‌کند.
   - صف آفلاین و تعارض‌های کلاینت به کلید `(businessId, userId)` محدود شده‌اند و ارسال مجدد آن‌ها با `Idempotency-Key` پایدار انجام می‌شود.
4. **امنیت نشست، لاگ ممیزی تغییرناپذیر و محدودیت نرخ:**
   - الزام وجود `SESSION_SECRET` در محیط تولید (`NODE_ENV === 'production'`) و غیرفعال‌سازی کامل `demo-enter` در تولید.
   - مدیریت نشست‌ها در جدول `user_sessions` (پشتیبانی از خروج از نشست فعلی، خروج از همه دستگاه‌ها و ابطال فوری توکن).
   - تکمیل `audit_logs` با `before_json`, `after_json`, `actor_type`, `request_id`, `ip_address` و محافظت با تریگر SQLite در برابر تغییر یا حذف.
   - افزودن جدول `rate_limit_hits` برای ماندگاری محدودیت نرخ در مسیرهای حساس احراز هویت و اشتراک.
