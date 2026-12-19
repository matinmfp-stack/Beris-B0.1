# توکن‌های طراحی بریس (Beris Design Tokens — Frozen Baseline Phase 0)

این سند مقادیر قطعی و فریز‌شدهٔ سیستم طراحی بصری برنامهٔ **بریس (Beris)** را بر اساس فایل `src/index.css` ثبت می‌کند.
تمام فازهای توسعه موظف به حفظ این پالت رنگی، تایپوگرافی و هندسهٔ کارت‌ها هستند تا هویت بصری برنامه یکپارچه بماند.

---

## ۱. پالت رنگی تم روشن (`:root`)

| توکن CSS | مقدار | کاربرد |
|---|---|---|
| `--bg-canvas` | `#F6F5F1` | پس‌زمینهٔ اصلی بوم برنامه (کرم ملایم) |
| `--bg-surface` | `#FFFFFF` | سطح کارت‌ها و پنل‌ها |
| `--bg-surface-muted` | `#EAE8E1` | پس‌زمینهٔ دکمه‌های خنثی، تب‌ها و المان‌های ثانویه |
| `--bg-glass` | `rgba(255, 255, 255, 0.72)` | سطح شیشه‌ای برای نوار بالا و منوها |
| `--border-hairline` | `rgba(29, 31, 35, 0.08)` | حاشیهٔ ظریف کارت‌ها و جداکننده‌ها |
| `--text-primary` | `#1D1F23` | متن اصلی و تیترها |
| `--text-secondary` | `#6B6F76` | متن توضیحی و برچسب‌های کم‌اهمیت‌تر |
| `--brand-primary` | `#0E8A7D` | رنگ اصلی برند (فیروزه‌ای ایرانی) |
| `--brand-primary-hover` | `#0B7268` | حالت هاور دکمه‌های اصلی |
| `--brand-primary-soft` | `#E6F4F2` | پس‌زمینهٔ نرم وضعیت فعال و برند |
| `--brand-gold` | `#C9962B` | رنگ تاکیدی طلایی (هشدارها، دستیار و جزئیات ویژه) |
| `--brand-gold-soft` | `#FBF3DF` | پس‌زمینهٔ نرم طلایی |
| `--status-success` | `#2F8F4E` | وضعیت موفق / تسویه / آنلاین |
| `--status-warning` | `#B06F00` | هشدار / در انتظار بررسی |
| `--status-danger` | `#C0392B` | خطا / برگشتی / ریسک بالا |

## ۲. پالت رنگی تم تیره (`.dark`)

| توکن CSS | مقدار |
|---|---|
| `--bg-canvas` | `#0F1216` |
| `--bg-surface` | `#171B21` |
| `--bg-surface-muted` | `#222730` |
| `--bg-glass` | `rgba(23, 27, 33, 0.78)` |
| `--border-hairline` | `rgba(255, 255, 255, 0.09)` |
| `--text-primary` | `#F3F4F6` |
| `--text-secondary` | `#9CA3AF` |
| `--brand-primary` | `#2DD4BF` |
| `--brand-primary-hover` | `#14B8A6` |
| `--brand-primary-soft` | `rgba(45, 212, 191, 0.14)` |
| `--brand-gold` | `#F5B841` |
| `--brand-gold-soft` | `rgba(245, 184, 65, 0.15)` |
| `--status-success` | `#34D399` |
| `--status-warning` | `#FBBF24` |
| `--status-danger` | `#F87171` |

## ۳. تایپوگرافی و اعداد
- **فونت اصلی:** `'Vazirmatn', -apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif`
- **تراز ستونی اعداد:** `font-feature-settings: "tnum" 1` و کلاس `.tabular-nums` برای مبالغ ریال/تومان و تاریخ‌ها.
- **جهت‌چینی پیش‌فرض:** فارسی راست‌به‌چپ (`dir="rtl"`)، پشتیبانی دوزبانه (`dir="ltr"` در حالت انگلیسی).

## ۴. کامپوننت‌ها و سطوح کلاس‌محور (`src/index.css`)
- **`.soft-card`:** `border-radius: 18px`، `border: 1px solid var(--border-hairline)`، سایهٔ نرم دوطبقه (`0 1px 2px` + `0 8px 24px`).
- **`.frosted-surface`:** پس‌زمینهٔ `--bg-glass` با `backdrop-filter: blur(20px) saturate(180%)`.
- **`.girih-subtle-bg`:** الگوی هندسی بسیار ملایم گره‌چینی با گرادیانت فیروزه‌ای و طلایی.
- **دسترس‌پذیری و چاپ:** `@media (prefers-reduced-motion: reduce)` و `@media print` (پشتیبانی کلاس `.no-print`).
