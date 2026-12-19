import { useRef, useState } from 'react';
import { AlertTriangle, Bell, Camera, CheckCircle2, Clock, CreditCard, Landmark, Plus, Repeat, Sparkles } from 'lucide-react';
import { computePartyBalances, getCheckReminderStage } from '../engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import type { CheckRecord, CheckStatus, Party } from '../engine/types.ts';
import { prepareUploadImageDataUrl } from '../lib/imageUpload.ts';

interface ChecksViewProps {
  checks: CheckRecord[];
  parties: Party[];
  searchQuery: string;
  onSelectCheck: (check: CheckRecord) => void;
  onChangeStatus: (checkId: string, nextStatus: CheckStatus, endorsedToPartyId?: string) => Promise<void>;
  onSendReminder: (partyId: string, channel: 'sms' | 'bale' | 'eitaa', tone: 'ملایم' | 'رسمی' | 'قاطع', body: string) => Promise<void>;
  onOpenNewCheck: () => void;
  onScanCheckPhoto: (imageDataUrl: string) => Promise<void>;
}

const STATUS_META: Record<
  CheckStatus,
  { label: string; colorClass: string; icon: typeof Clock }
> = {
  in_flow: {
    label: 'در جریان',
    colorClass: 'text-amber-700 dark:text-amber-300 bg-amber-500/12',
    icon: Clock,
  },
  deposited: {
    label: 'خوابانده',
    colorClass: 'text-slate-700 dark:text-slate-300 bg-slate-500/12',
    icon: Landmark,
  },
  cleared: {
    label: 'وصول شده',
    colorClass: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12',
    icon: CheckCircle2,
  },
  bounced: {
    label: 'برگشتی',
    colorClass: 'text-red-700 dark:text-red-300 bg-red-500/12',
    icon: AlertTriangle,
  },
  endorsed: {
    label: 'واگذار شده',
    colorClass: 'text-teal-700 dark:text-teal-300 bg-teal-500/12',
    icon: Repeat,
  },
};

export function ChecksView({
  checks,
  parties,
  searchQuery,
  onSelectCheck,
  onChangeStatus,
  onSendReminder,
  onOpenNewCheck,
  onScanCheckPhoto,
}: ChecksViewProps) {
  const [directionFilter, setDirectionFilter] = useState<'all' | 'receivable' | 'payable'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | CheckStatus>('all');
  const [scanBusy, setScanBusy] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const today = todayIsoDate();

  // Unused in render directly except risk computation for timeline cues
  const partyBalances = computePartyBalances(parties, [], checks, [], today);

  const urgentReceivables = checks.filter(
    (c) =>
      c.direction === 'receivable' &&
      (c.status === 'in_flow' || c.status === 'deposited') &&
      getCheckReminderStage(c.dueDateIso, today) !== null
  );
  const bouncedCount = checks.filter((c) => c.status === 'bounced').length;

  const filtered = checks.filter((c) => {
    if (directionFilter !== 'all' && c.direction !== directionFilter) return false;
    if (statusFilter !== 'all' && c.status !== statusFilter) return false;
    if (
      searchQuery &&
      !persianMatch(c.partyName, searchQuery) &&
      !persianMatch(c.serialNumber, searchQuery) &&
      !persianMatch(c.sayadId, searchQuery)
    ) {
      return false;
    }
    return true;
  });

  const sortedByDue = [...filtered].sort((a, b) => a.dueDateIso.localeCompare(b.dueDateIso));

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">چک‌ها و اسناد دریافتنی</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            پیگیری خط زمانی سررسیدها (۷، ۳ و ۱ روز مانده)، اعتبارسنجی صیاد و اسکن هوشمند چک
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={scanInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            capture="environment"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setScanError(null);
              setScanBusy(true);
              try {
                const dataUrl = await prepareUploadImageDataUrl(file, { maxDimension: 1600, quality: 0.85 });
                await onScanCheckPhoto(dataUrl);
              } catch (err) {
                setScanError(err instanceof Error ? err.message : 'خطا در آماده‌سازی تصویر چک');
              } finally {
                setScanBusy(false);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            disabled={scanBusy}
            onClick={() => scanInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-sm font-medium shrink-0 cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            <span>{scanBusy ? 'در حال خواندن چک...' : 'اسکن چک با عکس'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenNewCheck}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-medium transition-colors active:scale-[0.97] shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>ثبت چک جدید</span>
          </button>
        </div>
      </div>

      {scanError && (
        <div className="soft-card p-3.5 border-[var(--status-danger)] text-[var(--status-danger)] text-xs sm:text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{scanError}</span>
        </div>
      )}

      {/* AI Check Watchdog Strip */}
      {(urgentReceivables.length > 0 || bouncedCount > 0) && (
        <div className="soft-card p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm">
            <Sparkles className="w-4 h-4 text-[var(--brand-gold)] shrink-0" />
            <span className="tabular-nums">
              پایش هوشمند دستیار:{' '}
              {urgentReceivables.length > 0 && (
                <>
                  <strong>{toPersianDigits(urgentReceivables.length)} چک دریافتنی</strong> نزدیک سررسید نیاز به یادآوری دارد
                </>
              )}
              {urgentReceivables.length > 0 && bouncedCount > 0 && ' · '}
              {bouncedCount > 0 && (
                <span className="text-[var(--status-danger)] font-semibold">
                  {toPersianDigits(bouncedCount)} چک برگشتی فعال
                </span>
              )}
            </span>
          </div>
          {bouncedCount > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'bounced' ? 'all' : 'bounced')}
              className="text-xs font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              {statusFilter === 'bounced' ? 'نمایش همه چک‌ها' : 'نمایش چک‌های برگشتی'}
            </button>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-muted)]">
          {[
            { id: 'all' as const, label: 'همه چک‌ها' },
            { id: 'receivable' as const, label: 'دریافتی از مشتری' },
            { id: 'payable' as const, label: 'پرداختی ما' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDirectionFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                directionFilter === tab.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(['all', 'in_flow', 'deposited', 'cleared', 'bounced', 'endorsed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
              }`}
            >
              {st === 'all' ? 'همه وضعیت‌ها' : STATUS_META[st].label}
            </button>
          ))}
        </div>
      </div>

      {/* Due-date Timeline Strip */}
      <section className="soft-card p-4">
        <div className="text-sm font-semibold mb-3">خط زمانی سررسیدهای پیش‌رو</div>
        {sortedByDue.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">چکی با این فیلتر پیدا نشد.</p>
        ) : (
          <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
            {sortedByDue.map((chk) => {
              const stage = getCheckReminderStage(chk.dueDateIso, today);
              const meta = STATUS_META[chk.status];
              const StatusIcon = meta.icon;
              return (
                <button
                  key={chk.id}
                  type="button"
                  onClick={() => onSelectCheck(chk)}
                  className="min-w-[210px] text-right p-3.5 rounded-2xl bg-[var(--bg-canvas)]/80 border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] transition-colors shrink-0 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold tabular-nums">{jalaliDateLabel(chk.dueDateIso)}</span>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium ${meta.colorClass}`}>
                      <StatusIcon className="w-3 h-3" />
                      {meta.label}
                    </span>
                  </div>
                  <div className="font-semibold text-sm mt-2 truncate">{chk.partyName}</div>
                  <div className="text-sm font-bold text-[var(--brand-primary)] mt-1 tabular-nums">
                    {formatToman(chk.amountRial)}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-1 tabular-nums">
                    {stage === 1
                      ? 'سررسید فردا'
                      : stage === 0
                        ? 'سررسید امروز'
                        : stage === 'overdue'
                          ? 'سررسید گذشته'
                          : stage
                            ? `${toPersianDigits(stage)} روز تا سررسید`
                            : chk.bankName}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Full Check List */}
      <div className="soft-card divide-y divide-[var(--border-hairline)]">
        {sortedByDue.map((chk) => {
          const meta = STATUS_META[chk.status];
          const StatusIcon = meta.icon;
          const stage = getCheckReminderStage(chk.dueDateIso, today);
          const pRisk = partyBalances.find((pb) => pb.partyId === chk.partyId);

          return (
            <div
              key={chk.id}
              onClick={() => onSelectCheck(chk)}
              className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[var(--bg-canvas)]/50 transition-colors cursor-pointer"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[var(--bg-canvas)] flex items-center justify-center shrink-0">
                  <CreditCard className="w-5 h-5 text-[var(--brand-primary)]" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm">{chk.partyName}</span>
                    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-md font-medium ${meta.colorClass}`}>
                      <StatusIcon className="w-3.5 h-3.5" />
                      {meta.label}
                    </span>
                    {pRisk && pRisk.bouncedChecksCount > 0 && (
                      <span className="text-xs text-[var(--status-danger)] font-medium">
                        سابقه برگشتی ({toPersianDigits(pRisk.bouncedChecksCount)})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                    <span>سریال {toPersianDigits(chk.serialNumber)}</span>
                    <span>·</span>
                    <span>صیاد {toPersianDigits(chk.sayadId)}</span>
                    <span>·</span>
                    <span>{chk.bankName}</span>
                    <span>·</span>
                    <span>سررسید {jalaliDateLabel(chk.dueDateIso)}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 justify-between md:justify-end shrink-0">
                <div className="text-left ml-2">
                  <div className="text-base font-bold tabular-nums">{formatToman(chk.amountRial)}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {chk.direction === 'receivable' ? 'دریافتی' : 'پرداختی'}
                  </div>
                </div>

                {(chk.status === 'in_flow' || chk.status === 'deposited') && (
                  <>
                    {chk.direction === 'receivable' && stage !== null && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSendReminder(
                            chk.partyId,
                            'sms',
                            'رسمی',
                            `با سلام، یادآوری سررسید چک شماره ${chk.serialNumber} به مبلغ ${formatToman(
                              chk.amountRial
                            )} در تاریخ ${jalaliDateLabel(chk.dueDateIso)}.`
                          );
                        }}
                        className="min-h-[38px] px-3 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        <span>ارسال یادآوری سررسید</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeStatus(chk.id, 'cleared');
                      }}
                      className="min-h-[38px] px-3.5 rounded-full bg-[var(--brand-primary)] text-white text-xs font-medium cursor-pointer"
                    >
                      وصول شد
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
