import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  FileText,
  Lock,
  Plus,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { computeLiquiditySummary } from '../engine/accounting.ts';
import { jalaliDateLabel, todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import type {
  LifecycleStage,
  PodHandoffItem,
  RoleId,
  WorkPod,
} from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { buildOcrDocumentDraft } from '../engine/policies.ts';
import type { OcrReviewItem, SourceTrace, UserAccount } from '../engine/types.ts';
import { prepareUploadImageDataUrl } from '../lib/imageUpload.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';
import { GlassCard, GlassSheet, InlineDecisionTwin } from './os/GlassPrimitives.tsx';
import { SourceTraceButton } from './SourceTraceButton.tsx';

interface WorkPodBoardViewProps {
  workspace: WorkspaceSnapshot;
  activeRoleId: RoleId;
  onUploadPhoto: (imageDataUrl: string, title: string) => Promise<void>;
  onVerifyOcrFields: (reviewId: string, fieldKeys: string[]) => Promise<void>;
  onHandoffOcrToPod: (reviewId: string, podId: string, targetUserId?: string) => Promise<void>;
  onCreatePod: (payload: {
    nameFa: string;
    memberUserIds: string[];
    allowedKinds: PodHandoffItem['kind'][];
    autoDraftForTargetRole: boolean;
  }) => Promise<void>;
  onCreateHandoff: (
    podId: string,
    payload: {
      kind: PodHandoffItem['kind'];
      titleFa: string;
      assignedToUserId?: string;
      amountRial?: number;
    }
  ) => Promise<void>;
  onTransitionHandoff: (itemId: string, nextStage: LifecycleStage) => Promise<void>;
  onAddPodNote: (podId: string, noteFa: string) => Promise<void>;
  onOpenDetailedOcr: () => void;
  onInspectTrace: (trace: SourceTrace) => void;
}

const STAGE_META: Record<LifecycleStage, { label: string; next?: LifecycleStage; nextLabel?: string }> = {
  draft: { label: 'پیش‌نویس', next: 'needs_review', nextLabel: 'ارسال به بررسی' },
  ocr_pending: { label: 'در صف اسکن', next: 'needs_review', nextLabel: 'آغاز بررسی' },
  needs_review: { label: 'نیازمند تطبیق', next: 'handed_off', nextLabel: 'تحویل به انبار' },
  handed_off: { label: 'تحویل‌شده (منتظر تأیید)', next: 'approved', nextLabel: 'تأیید کنترل' },
  approved: { label: 'تأییدشده', next: 'posted', nextLabel: 'ثبت نهایی' },
  posted: { label: 'ثبت نهایی' },
  disputed: { label: 'دارای مغایرت', next: 'needs_review', nextLabel: 'بازبینی مجدد' },
  reversed: { label: 'برگردان' },
};

const KIND_LABEL: Record<PodHandoffItem['kind'], string> = {
  purchase_invoice: 'فاکتور خرید',
  warehouse_receipt: 'رسید انبار',
  check_notice: 'اعلان چک',
  price_alert: 'هشدار قیمت',
  task: 'کار ارجاعی',
};

export function WorkPodBoardView({
  workspace,
  activeRoleId,
  onUploadPhoto,
  onVerifyOcrFields,
  onHandoffOcrToPod,
  onCreatePod,
  onCreateHandoff,
  onTransitionHandoff,
  onAddPodNote,
  onOpenDetailedOcr,
  onInspectTrace,
}: WorkPodBoardViewProps) {
  const pods = workspace.workPods ?? [];
  const pendingOcr = workspace.reviewQueue.filter((r) => r.status === 'pending');
  const activeOcr = pendingOcr[0] ?? null;

  const [selectedPodId, setSelectedPodId] = useState<string>(pods[0]?.id ?? '');
  const [newPodSheetOpen, setNewPodSheetOpen] = useState(false);
  const [newPodName, setNewPodName] = useState('');
  const [memberA, setMemberA] = useState(workspace.users[0]?.id ?? '');
  const [memberB, setMemberB] = useState(workspace.users[1]?.id ?? workspace.users[0]?.id ?? '');
  const [noteInput, setNoteInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmItem, setConfirmItem] = useState<PodHandoffItem | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePod: WorkPod | null = pods.find((p) => p.id === selectedPodId) ?? pods[0] ?? null;
  const liquidity = computeLiquiditySummary(
    workspace.journalEntries,
    workspace.invoices,
    workspace.checks,
    todayIsoDate()
  );

  const ocrDraft = activeOcr ? buildOcrDocumentDraft(activeOcr) : null;
  const warehouseUser =
    workspace.users.find((u) => u.role === 'warehouse') ?? workspace.users[0] ?? null;

  // Build ONE short Persian disambiguation question when OCR has uncertainty or mismatch
  const disambiguationQuestion = activeOcr ? getSingleClarifyingQuestion(activeOcr) : null;

  const handleScanUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploading(true);
    try {
      const dataUrl = await prepareUploadImageDataUrl(file, { maxDimension: 1600, quality: 0.85 });
      await onUploadPhoto(dataUrl, file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خواندن تصویر ناموفق بود.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const resolveUserName = (id?: string) => {
    if (!id) return 'همه اعضای غرفه';
    const user: UserAccount | undefined = workspace.users.find((u) => u.id === id);
    return user?.name ?? id;
  };

  const buildItemTrace = (item: PodHandoffItem): SourceTrace => ({
    label: item.titleFa,
    formula: `جریان ${KIND_LABEL[item.kind]} · منبع: ${item.trace.sourceType}`,
    documentIds: [item.trace.sourceId],
    actorName: resolveUserName(item.createdByUserId),
    timestampIso: new Date().toISOString(),
    details: [
      `وضعیت فعلی: ${STAGE_META[item.stage].label}`,
      `اطمینان استخراج: ${toPersianDigits(Math.round((item.trace.confidence ?? 1) * 100))}٪`,
      item.amountRial ? `مبلغ: ${formatToman(item.amountRial)}` : 'بدون مبلغ ثبت‌شده',
    ],
  });

  return (
    <div className="space-y-5">
      {/* Zero-Friction Unified Scan -> Match -> Handoff Card */}
      <GlassCard as="section" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">اسکن ← تطبیق ← تحویل ← ثبت</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              تصویر سند را بررسی کنید و با یک لمس به‌صورت پیش‌نویس تحویل انبار دهید
            </p>
          </div>
          <label className="min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap">
            <Camera className="w-4 h-4 shrink-0" />
            <span>{uploading ? 'در حال خواندن تصویر…' : 'اسکن فاکتور یا رسید'}</span>
            <input
              type="file"
              aria-label="بارگذاری یا عکسبرداری فاکتور"
              accept="image/*,.heic,.heif"
              capture="environment"
              className="hidden"
              disabled={uploading}
              onChange={handleScanUpload}
            />
          </label>
        </div>

        {errorMsg && (
          <div
            role="alert"
            aria-live="polite"
            className="p-3 rounded-2xl bg-[var(--bg-canvas)] text-xs text-[var(--status-danger)] flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {activeOcr && ocrDraft ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch pt-1">
            {/* Compact Preview */}
            <div className="lg:col-span-4 rounded-2xl bg-[var(--bg-canvas)] overflow-hidden flex items-center justify-center min-h-[160px] border border-[var(--border-hairline)]">
              {activeOcr.imageDataUrl ? (
                <img
                  src={activeOcr.imageDataUrl}
                  alt={activeOcr.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full max-h-[220px] object-cover"
                />
              ) : (
                <div className="text-center p-4 space-y-1.5 text-[var(--text-secondary)]">
                  <FileText className="w-8 h-8 mx-auto text-[var(--brand-primary)]" />
                  <div className="text-xs font-medium">{activeOcr.title}</div>
                </div>
              )}
            </div>

            {/* Unified Extracted Summary + Single Disambiguation Question */}
            <div className="lg:col-span-8 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-[var(--text-primary)]">{activeOcr.title}</div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                    اطمینان کل:{' '}
                    <span
                      className={
                        ocrDraft.requiresManualLock
                          ? 'text-[var(--status-warning)] font-semibold'
                          : 'text-[var(--status-success)] font-semibold'
                      }
                    >
                      {toPersianDigits(Math.round((ocrDraft.trace.confidence ?? 0.9) * 100))}٪
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs tabular-nums">
                  <div className="p-2.5 rounded-2xl bg-[var(--bg-canvas)]">
                    <div className="text-[var(--text-secondary)]">طرف‌حساب</div>
                    <div className="font-semibold mt-0.5 truncate">{ocrDraft.vendorOrPartyName.value}</div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-[var(--bg-canvas)]">
                    <div className="text-[var(--text-secondary)]">تاریخ</div>
                    <div className="font-semibold mt-0.5">{jalaliDateLabel(activeOcr.issueDateIso)}</div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-[var(--bg-canvas)]">
                    <div className="text-[var(--text-secondary)]">جمع استخراج‌شده</div>
                    <div className="font-semibold mt-0.5 text-[var(--brand-primary)]">
                      {formatToman(ocrDraft.totalAmountRial.value)}
                    </div>
                  </div>
                </div>

                {disambiguationQuestion && (
                  <div className="p-3 rounded-2xl bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs flex items-start gap-2">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-semibold">یک پرسش کوتاه پیش از ارسال:</div>
                      <p className="leading-relaxed">{disambiguationQuestion}</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {ocrDraft.requiresManualLock && (
                  <button
                    type="button"
                    disabled={busyId === 'verify_ocr'}
                    onClick={async () => {
                      setBusyId('verify_ocr');
                      setErrorMsg(null);
                      try {
                        await onVerifyOcrFields(activeOcr.id, ['partyName', 'issueDateIso', 'totalAmountRial']);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'تأیید مقدار استخراج‌شده ناموفق بود.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="min-h-[44px] px-4 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs font-semibold cursor-pointer"
                  >
                    بررسی و تأیید همین مورد
                  </button>
                )}

                <button
                  type="button"
                  disabled={busyId === 'handoff_ocr' || !activePod || Boolean(ocrDraft.requiresManualLock)}
                  onClick={async () => {
                    if (!activePod) return;
                    setBusyId('handoff_ocr');
                    setErrorMsg(null);
                    try {
                      await onHandoffOcrToPod(activeOcr.id, activePod.id, warehouseUser?.id);
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'ارسال به انبار ناموفق بود.');
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer transition-colors"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>ارسال به انبار (Work Pod)</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenDetailedOcr}
                  className="min-h-[44px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
                >
                  بازبینی کامل
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="py-5 text-center text-xs text-[var(--text-secondary)]">
            همه اسناد اسکن‌شده بررسی شده‌اند. با زدن «اسکن فاکتور یا رسید» یک سند جدید وارد جریان کار کنید.
          </div>
        )}
      </GlassCard>

      {/* Work Pod Switcher + Handoff Pipeline */}
      <GlassCard as="section" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">غرفه‌های همکاری بین نقش‌ها</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              مسیر قفل‌شده: پیش‌نویس ← بررسی ← تأیید ← ثبت نهایی ({ROLE_FA_LABEL[activeRoleId]})
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNewPodSheetOpen(true)}
            className="min-h-[40px] px-4 rounded-full bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>غرفه جدید</span>
          </button>
        </div>

        {pods.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {pods.map((pod) => (
              <button
                key={pod.id}
                type="button"
                onClick={() => setSelectedPodId(pod.id)}
                className={`min-h-[38px] px-4 rounded-full text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activePod?.id === pod.id
                    ? 'bg-[var(--brand-primary)] text-white font-semibold'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {pod.nameFa} · {toPersianDigits(pod.items.length)}
              </button>
            ))}
          </div>
        )}

        {!activePod ? (
          <div className="py-6 text-center text-xs text-[var(--text-secondary)]">
            هنوز غرفه همکاری ساخته نشده است.
          </div>
        ) : (
          <div className="space-y-4">
            {activePod.items.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-secondary)]">
                موردی در این غرفه نیست؛ فاکتور اسکن‌شده را ارسال کنید یا ارجاع جدید بسازید.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {activePod.items.map((item) => {
                  const stageInfo = STAGE_META[item.stage];
                  const trace = buildItemTrace(item);
                  const isFinalStep = stageInfo.next === 'posted' || stageInfo.next === 'approved';
                  return (
                    <div
                      key={item.id}
                      className="py-4 first:pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {item.titleFa}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-1.5 tabular-nums">
                          <span>{KIND_LABEL[item.kind]}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {resolveUserName(item.createdByUserId)} ← {resolveUserName(item.assignedToUserId)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              item.stage === 'posted' || item.stage === 'approved'
                                ? 'text-[var(--status-success)] font-medium'
                                : 'text-[var(--brand-gold)] font-medium'
                            }
                          >
                            {stageInfo.label}
                          </span>
                          {item.amountRial ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[var(--text-primary)]">
                                {formatToman(item.amountRial)}
                              </span>
                            </>
                          ) : null}
                          <span aria-hidden="true">·</span>
                          <SourceTraceButton trace={trace} onInspect={onInspectTrace} />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {item.kind === 'purchase_invoice' && item.stage !== 'posted' && (
                          <button
                            type="button"
                            disabled={busyId === `draft_${item.id}`}
                            onClick={async () => {
                              setBusyId(`draft_${item.id}`);
                              try {
                                await onCreateHandoff(activePod.id, {
                                  kind: 'warehouse_receipt',
                                  titleFa: `پیش‌نویس رسید انبار: ${item.titleFa}`,
                                  assignedToUserId: item.assignedToUserId,
                                  amountRial: item.amountRial,
                                });
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="min-h-[40px] px-3.5 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-xs font-semibold cursor-pointer"
                          >
                            پیش‌نویس رسید انبار
                          </button>
                        )}
                        {stageInfo.next ? (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={async () => {
                              if (isFinalStep) {
                                setConfirmItem(item);
                                return;
                              }
                              setBusyId(item.id);
                              try {
                                await onTransitionHandoff(item.id, stageInfo.next!);
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="min-h-[40px] px-4 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <span>{stageInfo.nextLabel}</span>
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-xs font-medium text-[var(--status-success)] inline-flex items-center gap-1">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>تکمیل‌شده</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quick Note Pin */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (noteInput.trim().length < 2) return;
                setBusyId('note');
                try {
                  await onAddPodNote(activePod.id, noteInput.trim());
                  setNoteInput('');
                } finally {
                  setBusyId(null);
                }
              }}
              className="pt-3 border-t border-[var(--border-hairline)] flex items-center gap-2"
            >
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="یادداشت کوتاه برای هماهنگی این غرفه…"
                className="flex-1 min-h-[40px] px-3.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <button
                type="submit"
                disabled={busyId === 'note' || noteInput.trim().length < 2}
                className="min-h-[40px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                ثبت یادداشت
              </button>
            </form>
          </div>
        )}
      </GlassCard>

      {/* New WorkPod Sheet */}
      <GlassSheet
        open={newPodSheetOpen}
        title="ساخت غرفه همکاری جدید"
        subtitle="اتصال مستقیم دو نقش برای تحویل پیش‌نویس بدون نمایش کل سیستم"
        onClose={() => setNewPodSheetOpen(false)}
        footer={
          <button
            type="button"
            disabled={busyId === 'create_pod' || newPodName.trim().length < 2}
            onClick={async () => {
              setBusyId('create_pod');
              try {
                await onCreatePod({
                  nameFa: newPodName.trim(),
                  memberUserIds: Array.from(new Set([memberA, memberB].filter(Boolean))),
                  allowedKinds: ['purchase_invoice', 'warehouse_receipt', 'check_notice', 'price_alert', 'task'],
                  autoDraftForTargetRole: true,
                });
                setNewPodName('');
                setNewPodSheetOpen(false);
              } finally {
                setBusyId(null);
              }
            }}
            className="w-full min-h-[46px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            ساخت غرفه
          </button>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">نام غرفه</span>
            <input
              type="text"
              value={newPodName}
              onChange={(e) => setNewPodName(e.target.value)}
              placeholder="مثلاً فروش ↔ مالی"
              className="w-full min-h-[42px] px-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">عضو اول</span>
            <select
              value={memberA}
              onChange={(e) => setMemberA(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
            >
              {workspace.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)]">عضو دوم</span>
            <select
              value={memberB}
              onChange={(e) => setMemberB(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
            >
              {workspace.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </GlassSheet>

      {/* Inline Decision Twin Sheet before approving/posting handoff */}
      <GlassSheet
        open={Boolean(confirmItem)}
        title="تأیید مرحله نهایی در جریان کار"
        subtitle={confirmItem?.titleFa}
        onClose={() => setConfirmItem(null)}
        footer={
          confirmItem && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmItem(null)}
                className="min-h-[46px] px-5 rounded-full bg-[var(--bg-surface-muted)] text-sm font-medium cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmItem;
                  const next = STAGE_META[target.stage].next;
                  setConfirmItem(null);
                  if (!next) return;
                  setBusyId(target.id);
                  try {
                    await onTransitionHandoff(target.id, next);
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="flex-1 min-h-[46px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>تأیید و ثبت مرحله</span>
              </button>
            </div>
          )
        }
      >
        {confirmItem && (
          <InlineDecisionTwin
            summary={{
              directionLabelFa: KIND_LABEL[confirmItem.kind],
              liquidDeltaRial:
                confirmItem.kind === 'purchase_invoice' ? -(confirmItem.amountRial ?? 0) : 0,
              projectedLiquidAfterRial:
                liquidity.totalLiquidRial -
                (confirmItem.kind === 'purchase_invoice' ? confirmItem.amountRial ?? 0 : 0),
              inventoryDeltaLabelFa:
                confirmItem.kind === 'warehouse_receipt'
                  ? 'افزایش موجودی بر اساس شمارش واقعی انباردار'
                  : 'بدون تغییر مستقیم موجودی تا تأیید رسید انبار',
            }}
          />
        )}
      </GlassSheet>
    </div>
  );
}

const ROLE_FA_LABEL: Record<RoleId, string> = {
  admin: 'مدیر کل',
  accountant: 'حسابدار',
  buyer: 'مسئول خرید',
  warehouse: 'انباردار',
  sales: 'فروشنده',
  hr: 'منابع انسانی',
  medical_plugin: 'افزونه پزشکی',
  restricted: 'دسترسی محدود',
};

function getSingleClarifyingQuestion(item: OcrReviewItem): string | null {
  const lowField = item.fields.find((f) => f.confidence < 0.85 || f.needsReview);
  if (lowField) {
    return `آیا مقدار «${lowField.label}» که به‌صورت «${String(lowField.value)}» خوانده شده صحیح است؟`;
  }
  const lowLine = item.lines.find((l) => l.confidence < 0.85);
  if (lowLine) {
    return `آیا تعداد و قیمت ردیف «${lowLine.description}» (${toPersianDigits(lowLine.qty)} ${lowLine.unit}) با برگه اصلی مطابقت دارد؟`;
  }
  if (item.extractedTotalRial) {
    const sum = item.lines.reduce((s, l) => s + l.qty * l.unitPriceRial, 0);
    if (sum !== item.extractedTotalRial) {
      return `جمع اقلام (${formatToman(sum)}) با عدد چاپی (${formatToman(item.extractedTotalRial)}) اختلاف دارد؛ آیا تخفیف یا هزینه حمل روی برگه هست؟`;
    }
  }
  return null;
}
