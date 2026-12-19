import { ArrowDown, ArrowUp, Check, Eye, EyeOff, Palette, RotateCcw, Sparkles } from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import {
  ACCENT_THEME_OPTIONS,
  getAccentSwatch,
  WORKSPACE_ACCENT_META,
} from '../lib/workspaceTheme.ts';
import { getVisibleNavigationGroups } from '../navigation/navigationRegistry.ts';
import { GlassSheet } from './os/GlassPrimitives.tsx';

interface PersonalizeSheetProps {
  open: boolean;
  onClose: () => void;
  darkMode: boolean;
  isEn?: boolean;
}

const LOCKED_GROUPS = new Set(['home', 'system_admin']);

export function PersonalizeSheet({
  open,
  onClose,
  darkMode,
  isEn = false,
}: PersonalizeSheetProps) {
  const ctx = useWorkspaceContext();
  const tr = (fa: string, en: string) => (isEn ? en : fa);

  const permittedGroups = getVisibleNavigationGroups(ctx.activeRoleId, ctx.enabledModules);
  const orderMap = new Map(ctx.uiPrefs.navGroupOrder.map((id, idx) => [id, idx]));
  const orderedGroups = [...permittedGroups].sort((a, b) => {
    const ai = orderMap.has(a.id) ? orderMap.get(a.id)! : 100 + a.order;
    const bi = orderMap.has(b.id) ? orderMap.get(b.id)! : 100 + b.order;
    return ai - bi;
  });

  const orderedIds = orderedGroups.map((g) => g.id);

  const moveGroup = (groupId: string, dir: -1 | 1) => {
    const idx = orderedIds.indexOf(groupId as (typeof orderedIds)[number]);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= orderedIds.length) return;
    const nextOrder = [...orderedIds];
    const [moved] = nextOrder.splice(idx, 1);
    nextOrder.splice(nextIdx, 0, moved);
    ctx.setNavGroupOrder(nextOrder);
  };

  return (
    <GlassSheet
      open={open}
      onClose={onClose}
      title={tr('شخصی‌سازی ظاهر و بخش‌ها', 'Personalize Appearance & Sections')}
      subtitle={tr(
        'انتخاب رنگ محیط‌های کاری، ترتیب منوی کناری و نمایش بخش‌های پرکاربرد شما',
        'Choose workspace colors, reorder sidebar sections, and show/hide menus'
      )}
      maxWidthClass="max-w-[460px]"
      footer={
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={ctx.resetShellPrefs}
            className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-surface-muted)] hover:bg-[var(--bg-surface-solid)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{tr('بازنشانی پیش‌فرض', 'Reset defaults')}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            {tr('انجام شد', 'Done')}
          </button>
        </div>
      }
    >
      {/* Accent / Workspace Colors */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Palette className="w-4 h-4 text-[var(--brand-primary)]" />
          <span>{tr('رنگ محیط‌های کاری', 'Workspace Colors')}</span>
        </div>

        <button
          type="button"
          onClick={() => ctx.setAccentTheme('auto')}
          className={`w-full p-3.5 rounded-2xl border text-start transition-colors cursor-pointer space-y-2.5 ${
            ctx.uiPrefs.accentTheme === 'auto'
              ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/60 hover:bg-[var(--bg-surface-muted)]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--brand-primary)]" />
              <span className="text-xs font-bold text-[var(--text-primary)]">
                {tr('خودکار — رنگ متفاوت برای هر محیط کاری', 'Auto — Distinct tint per workspace')}
              </span>
            </div>
            {ctx.uiPrefs.accentTheme === 'auto' && (
              <Check className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {WORKSPACE_ACCENT_META.map((ws) => (
              <div
                key={ws.pillar}
                className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)] truncate"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: getAccentSwatch(ws.accent, darkMode) }}
                />
                <span className="truncate">{isEn ? ws.labelEn : ws.labelFa}</span>
              </div>
            ))}
          </div>
        </button>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {ACCENT_THEME_OPTIONS.map((opt) => {
            const active = ctx.uiPrefs.accentTheme === opt.id;
            const swatch = darkMode ? opt.swatchDark : opt.swatchLight;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => ctx.setAccentTheme(opt.id)}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--text-primary)] font-semibold'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/55 text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3.5 h-3.5 rounded-full shrink-0 ring-2 ring-black/10 dark:ring-white/15"
                    style={{ backgroundColor: swatch }}
                  />
                  <span className="truncate">{isEn ? opt.labelEn : opt.labelFa}</span>
                </span>
                {active && <Check className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />}
              </button>
            );
          })}
        </div>
      </section>

      {/* Sidebar Sections Order & Visibility */}
      <section className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)]">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            {tr('بخش‌های منوی کناری', 'Sidebar Sections')}
          </h3>
          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
            {tr(
              'بخش‌های غیرضروری را مخفی کنید یا ترتیب نمایش آن‌ها را تغییر دهید. خانه و مدیریت سیستم همیشه نمایش داده می‌شوند.',
              'Hide sections you rarely use or change their order. Home and Admin remain visible.'
            )}
          </p>
        </div>

        <div className="space-y-1.5">
          {orderedGroups.map((group, idx) => {
            const Icon = group.icon;
            const locked = LOCKED_GROUPS.has(group.id);
            const isHidden = !locked && ctx.uiPrefs.hiddenNavGroups.includes(group.id);
            const wsMeta = WORKSPACE_ACCENT_META.find((m) => m.pillar === group.id);
            const swatch = wsMeta ? getAccentSwatch(wsMeta.accent, darkMode) : undefined;

            return (
              <div
                key={group.id}
                className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 transition-colors ${
                  isHidden
                    ? 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 opacity-65'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/65'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                    style={
                      swatch
                        ? {
                            backgroundColor: `${swatch}1F`,
                            color: swatch,
                          }
                        : undefined
                    }
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {isEn ? group.labelEn : group.labelFa}
                    </div>
                    {locked && (
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        {tr('همیشه فعال', 'Always visible')}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveGroup(group.id, -1)}
                    aria-label={tr(`انتقال ${group.labelFa} به بالا`, `Move ${group.labelEn} up`)}
                    className="w-8 h-8 rounded-lg hover:bg-[var(--bg-surface-muted)] disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default text-[var(--text-secondary)]"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === orderedGroups.length - 1}
                    onClick={() => moveGroup(group.id, 1)}
                    aria-label={tr(`انتقال ${group.labelFa} به پایین`, `Move ${group.labelEn} down`)}
                    className="w-8 h-8 rounded-lg hover:bg-[var(--bg-surface-muted)] disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default text-[var(--text-secondary)]"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => ctx.toggleNavGroupVisibility(group.id)}
                    aria-label={
                      isHidden
                        ? tr(`نمایش بخش ${group.labelFa}`, `Show ${group.labelEn}`)
                        : tr(`مخفی کردن بخش ${group.labelFa}`, `Hide ${group.labelEn}`)
                    }
                    className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-default transition-colors ${
                      isHidden
                        ? 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                        : 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                    }`}
                  >
                    {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </GlassSheet>
  );
}
