import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { formatToman } from '../engine/money.ts';
import type { UserPolicy } from '../engine/osContracts.ts';
import { parseNaturalPolicyCommand } from '../engine/policies.ts';
import { GlassCard } from './os/GlassPrimitives.tsx';
import { UserPoliciesPanel } from './UserPoliciesPanel.tsx';

interface PolicyManagerViewProps {
  policies: UserPolicy[];
  warehouses?: Array<{ id: string; name: string }>;
  onSavePolicy: (userId: string, patch: Partial<UserPolicy>) => Promise<void>;
  initialPrompt?: string;
  onClearInitialPrompt?: () => void;
}

/**
 * Spatial Policy Manager with a Conversational Persian Policy Translator.
 * Converts natural Persian instructions into a structured, reviewable UserPolicy preview.
 */
export function PolicyManagerView({
  policies,
  warehouses = [],
  onSavePolicy,
  initialPrompt,
  onClearInitialPrompt,
}: PolicyManagerViewProps) {
  const [text, setText] = useState(initialPrompt ?? '');
  const [applying, setApplying] = useState(false);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (initialPrompt && initialPrompt.trim()) {
      setText(initialPrompt);
      setAppliedMsg(null);
      onClearInitialPrompt?.();
    }
  }, [initialPrompt, onClearInitialPrompt]);

  const parsedPreview = useMemo(() => {
    const normalized = text.trim();
    if (normalized.length < 5) return null;

    // Support friendly morning/afternoon shift keywords before delegating to engine parser
    const expanded = normalized
      .replace(/شیفت صبح/g, 'شیفت 8 تا 14')
      .replace(/شیفت عصر/g, 'شیفت 14 تا 20')
      .replace(/شیفت کامل/g, 'شیفت 8 تا 17');

    return parseNaturalPolicyCommand(expanded, policies, warehouses);
  }, [text, policies, warehouses]);

  const handleApply = async () => {
    if (!parsedPreview) return;
    setApplying(true);
    setAppliedMsg(null);
    try {
      await onSavePolicy(parsedPreview.userId, parsedPreview.patch);
      setAppliedMsg(parsedPreview.summaryFa);
      setText('');
    } finally {
      setApplying(false);
    }
  };

  const examplePrompts = [
    'سقف تایید فروشنده را ۵ میلیون تومان کن',
    'شیفت انباردار را ۸ تا ۱۶ کن',
    'پورسانت فروشنده را ۳ درصد کن',
  ];

  return (
    <div className="space-y-5">
      <GlassCard as="section" className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">مترجم فارسی سیاست دسترسی</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                قانون دلخواهتان را به فارسی بنویسید؛ پیش‌نمایش دقیق قبل از ذخیره نمایش داده می‌شود
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <textarea
            rows={2}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setAppliedMsg(null);
            }}
            placeholder="مثال: آقای رضایی فقط انبار مرکزی تا سقف ۵۰ میلیون در شیفت صبح"
            className="w-full p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--brand-primary)] leading-relaxed"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {examplePrompts.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => setText(sample)}
                className="px-3 py-1.5 rounded-full bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>

        {parsedPreview && (
          <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--brand-primary)]/30 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-[var(--brand-primary)] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>پیش‌نمایش سیاست قابل تأیید</span>
              </div>
              <span className="text-xs text-[var(--text-secondary)]">{parsedPreview.fullName}</span>
            </div>

            <p className="text-xs text-[var(--text-primary)] leading-relaxed">{parsedPreview.summaryFa}</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs tabular-nums">
              {parsedPreview.patch.approvalLimitRial !== undefined && (
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)]">
                  <div className="text-[var(--text-secondary)]">سقف تأیید جدید</div>
                  <div className="font-semibold mt-0.5">{formatToman(parsedPreview.patch.approvalLimitRial)}</div>
                </div>
              )}
              {parsedPreview.patch.shift && (
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)]">
                  <div className="text-[var(--text-secondary)]">شیفت تهران</div>
                  <div className="font-semibold mt-0.5">
                    {parsedPreview.patch.shift.startTime} تا {parsedPreview.patch.shift.endTime}
                  </div>
                </div>
              )}
              {parsedPreview.patch.allowedWarehouseIds && (
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)]">
                  <div className="text-[var(--text-secondary)]">انبارهای مجاز</div>
                  <div className="font-semibold mt-0.5">
                    {parsedPreview.patch.allowedWarehouseIds
                      .map((id) => warehouses.find((w) => w.id === id)?.name ?? id)
                      .join(' · ')}
                  </div>
                </div>
              )}
              {parsedPreview.patch.commissionRatePct !== undefined && (
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)]">
                  <div className="text-[var(--text-secondary)]">درصد پورسانت</div>
                  <div className="font-semibold mt-0.5">{parsedPreview.patch.commissionRatePct}٪</div>
                </div>
              )}
              {parsedPreview.patch.canOverrideAfterHours !== undefined && (
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)]">
                  <div className="text-[var(--text-secondary)]">ثبت خارج از شیفت</div>
                  <div className="font-semibold mt-0.5">
                    {parsedPreview.patch.canOverrideAfterHours ? 'مجاز' : 'ممنوع'}
                  </div>
                </div>
              )}
              {parsedPreview.patch.active !== undefined && (
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)]">
                  <div className="text-[var(--text-secondary)]">وضعیت حساب</div>
                  <div className="font-semibold mt-0.5">
                    {parsedPreview.patch.active ? 'فعال' : 'غیرفعال'}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={applying}
                onClick={handleApply}
                className="min-h-[42px] px-5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {applying ? 'در حال اعمال…' : 'تأیید و اعمال سیاست'}
              </button>
            </div>
          </div>
        )}

        {appliedMsg && (
          <div className="text-xs text-[var(--status-success)] font-medium flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>اعمال شد: {appliedMsg}</span>
          </div>
        )}
      </GlassCard>

      {policies.length > 0 && (
        <UserPoliciesPanel policies={policies} warehouses={warehouses} onSavePolicy={onSavePolicy} />
      )}
    </div>
  );
}
