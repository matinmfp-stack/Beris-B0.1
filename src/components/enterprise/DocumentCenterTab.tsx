import { useState } from 'react';
import { FileClock, FileText, Lock } from 'lucide-react';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { mutateApiJson } from '../../lib/apiClient.ts';
import { GlassCard } from '../os/GlassPrimitives.tsx';

export interface DocumentsOverview {
  documents: Array<{
    id: string;
    title: string;
    category: string;
    accessScope: string;
    expiresAtIso: string | null;
    isExpiringSoon: boolean;
    status: string;
    currentVersion: number;
    versionHistory: Array<{ version: number; note: string; atIso: string; byName: string }>;
    referenceUrlOrCode: string;
    summary: string;
    updatedAtIso: string;
  }>;
}

interface Props {
  data: DocumentsOverview | null;
  authToken: string | null;
  onSuccess: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}

export function DocumentCenterTab({ data, authToken, onSuccess, onError }: Props) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('contract');
  const [scope, setScope] = useState<'internal' | 'restricted'>('internal');
  const [expiresAt, setExpiresAt] = useState('');
  const [refCode, setRefCode] = useState('');
  const [verNoteByDoc, setVerNoteByDoc] = useState<Record<string, string>>({});

  const handleCreateDoc = async () => {
    try {
      await mutateApiJson({
        url: '/api/enterprise/documents',
        method: 'POST',
        token: authToken,
        body: {
          title,
          category,
          accessScope: scope,
          expiresAtIso: expiresAt || null,
          referenceUrlOrCode: refCode,
        },
      });
      setTitle('');
      setExpiresAt('');
      setRefCode('');
      await onSuccess(t('سند جدید در مرکز اسناد ثبت شد ✓', 'Document created ✓'));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در ثبت سند.', 'Document creation failed.'));
    }
  };

  return (
    <div className="space-y-4">
      <GlassCard as="section" className="space-y-3">
        <h3 className="text-sm font-bold flex items-center gap-1.5">
          <FileText className="w-4 h-4 text-[var(--brand-primary)]" />
          <span>{t('ثبت سند جدید با نسخه‌بندی و تاریخ انقضا', 'New Versioned Document')}</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('عنوان سند یا قرارداد', 'Document title')}
            className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
          >
            <option value="contract">{t('قرارداد', 'Contract')}</option>
            <option value="policy">{t('آیین‌نامه', 'Policy')}</option>
            <option value="license">{t('مجوز / گواهی', 'License')}</option>
            <option value="financial">{t('مستند مالی', 'Financial')}</option>
          </select>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as 'internal' | 'restricted')}
            className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
          >
            <option value="internal">{t('داخلی (عمومی شرکت)', 'Internal')}</option>
            <option value="restricted">{t('محرمانه (مدیریت/مالی)', 'Restricted')}</option>
          </select>
          <input
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            title={t('تاریخ انقضا', 'Expiration date')}
          />
          <button
            type="button"
            onClick={() => void handleCreateDoc()}
            className="min-h-[40px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
          >
            {t('ثبت سند', 'Create Document')}
          </button>
        </div>
        <input
          value={refCode}
          onChange={(e) => setRefCode(e.target.value)}
          placeholder={t('کد بایگانی یا لینک مرجع (اختیاری)', 'Archive code or reference URL (optional)')}
          className="min-h-[36px] w-full sm:w-1/2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
        />
      </GlassCard>

      <GlassCard as="section" className="space-y-2.5">
        <h3 className="text-sm font-bold flex items-center gap-1.5">
          <FileClock className="w-4 h-4 text-[var(--brand-primary)]" />
          <span>
            {t('اسناد و تاریخچه نسخه‌ها', 'Documents & Version History')} ({fmtNum(data?.documents.length ?? 0)})
          </span>
        </h3>
        {(data?.documents.length ?? 0) === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            {t('هنوز سندی در مرکز اسناد ثبت نشده است.', 'No documents registered yet.')}
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {data?.documents.map((doc) => (
              <div key={doc.id} className="py-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">{doc.title}</span>
                    <span className="text-[var(--text-secondary)] tabular-nums">
                      v{fmtNum(doc.currentVersion)} · {doc.category}
                    </span>
                    {doc.accessScope === 'restricted' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--status-danger)] font-medium">
                        <Lock className="w-3 h-3" />
                        {t('محرمانه', 'Restricted')}
                      </span>
                    )}
                    {doc.isExpiringSoon && (
                      <span className="text-[11px] text-[var(--status-warning)] font-semibold">
                        {t('نزدیک به انقضا:', 'Expiring soon:')} {doc.expiresAtIso}
                      </span>
                    )}
                  </div>
                  {doc.referenceUrlOrCode && (
                    <span className="text-[11px] text-[var(--text-secondary)]">{doc.referenceUrlOrCode}</span>
                  )}
                </div>

                {doc.versionHistory.length > 0 && (
                  <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
                    {doc.versionHistory.slice(-3).map((v) => (
                      <div key={v.version}>
                        v{fmtNum(v.version)} · {v.byName}: {v.note}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <input
                    value={verNoteByDoc[doc.id] ?? ''}
                    onChange={(e) => setVerNoteByDoc((prev) => ({ ...prev, [doc.id]: e.target.value }))}
                    placeholder={t('توضیح تغییرات نسخه جدید...', 'New version note...')}
                    className="min-h-[32px] flex-1 min-w-[180px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const note = (verNoteByDoc[doc.id] ?? '').trim();
                      try {
                        await mutateApiJson({
                          url: `/api/enterprise/documents/${doc.id}/version`,
                          method: 'POST',
                          token: authToken,
                          body: { note },
                        });
                        setVerNoteByDoc((prev) => ({ ...prev, [doc.id]: '' }));
                        await onSuccess(t(`نسخه جدید «${doc.title}» ثبت شد ✓`, `New version added to ${doc.title} ✓`));
                      } catch (err) {
                        onError(err instanceof Error ? err.message : t('خطا در ثبت نسخه جدید.', 'Version update failed.'));
                      }
                    }}
                    className="min-h-[32px] px-3 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold cursor-pointer"
                  >
                    {t('ارتقا نسخه', 'Add Version')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  );
}
