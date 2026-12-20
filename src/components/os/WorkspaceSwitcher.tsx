import { Check, ChevronDown, ChevronLeft, ChevronRight, Layers, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useWorkspaceContext } from '../../contexts/WorkspaceContext.tsx';
import { persianMatch, toPersianDigits } from '../../engine/persian.ts';
import { ROLE_WORKSPACES } from '../../engine/policies.ts';
import { getAccentSwatch } from '../../lib/workspaceTheme.ts';
import type { ShellPillarId } from '../../navigation/navigationRegistry.ts';

interface WorkspaceSwitcherProps {
  collapsed?: boolean;
  darkMode?: boolean;
  isEn?: boolean;
  onSelectWorkspace?: (pillar: ShellPillarId, subTarget?: string) => void;
}

/**
 * Real BERIS 3.0 Workspace Switcher.
 * - Lists ONLY workspaces authorized by the server-verified EffectivePermissionContext.
 * - Supports live Persian/English search and collapsible department groups.
 * - Clearly separates active user/role from workspace focus (never expands permissions).
 */
export function WorkspaceSwitcher({
  collapsed = false,
  darkMode = false,
  isEn = false,
  onSelectWorkspace,
}: WorkspaceSwitcherProps) {
  const ctx = useWorkspaceContext();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [collapsedDepts, setCollapsedDepts] = useState<Record<string, boolean>>({});

  const authorized = ctx.authorizedWorkspaces;
  const active = ctx.activeWorkspaceDef;
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));
  const roleLabel = ROLE_WORKSPACES[ctx.activeRoleId]?.titleFa ?? ctx.activeRoleId;

  const filteredWorkspaces = useMemo(() => {
    const q = query.trim();
    if (!q) return authorized;
    return authorized.filter(
      (ws) =>
        persianMatch(ws.labelFa, q) ||
        persianMatch(ws.labelEn, q) ||
        persianMatch(ws.departmentFa, q) ||
        persianMatch(ws.departmentEn, q) ||
        persianMatch(ws.descriptionFa, q)
    );
  }, [authorized, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof authorized>();
    for (const ws of filteredWorkspaces) {
      const dept = isEn ? ws.departmentEn : ws.departmentFa;
      const list = map.get(dept) ?? [];
      list.push(ws);
      map.set(dept, list);
    }
    return [...map.entries()];
  }, [filteredWorkspaces, isEn]);

  if (!active || authorized.length === 0) return null;

  const swatchColor = getAccentSwatch(active.accentSwatch, darkMode);

  const toggleDept = (dept: string) => {
    setCollapsedDepts((prev) => ({ ...prev, [dept]: !prev[dept] }));
  };

  const handlePick = (wsId: typeof active.id) => {
    const picked = authorized.find((w) => w.id === wsId);
    if (!picked) return;
    ctx.setActiveWorkspaceId(picked.id);
    setOpen(false);
    setQuery('');
    if (onSelectWorkspace) {
      onSelectWorkspace(picked.defaultPillar, picked.defaultSubTarget);
    }
  };

  const renderMenuBody = () => (
    <div className="space-y-1.5">
      {/* Header distinguishing organizational role vs workspace lens */}
      <div className="px-2 py-1.5 border-b border-[var(--border-hairline)] space-y-1">
        <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
          <span>{isEn ? 'Authorized Workspaces' : 'فضاهای کاری مجاز'}</span>
          <span className="tabular-nums font-medium">{fmtNum(authorized.length)}</span>
        </div>
        {ctx.activeUser && (
          <div className="text-[10.5px] text-[var(--text-secondary)] truncate">
            {isEn
              ? `Role: ${roleLabel} · Focus only`
              : `نقش سازمانی: ${roleLabel} · بدون تغییر سطح دسترسی`}
          </div>
        )}
      </div>

      {/* Live Search inside Switcher */}
      {authorized.length > 4 && (
        <div className="relative px-1">
          <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? 'Search workspaces…' : 'جست‌وجوی فضای کاری…'}
            aria-label={isEn ? 'Search authorized workspaces' : 'جست‌وجوی فضاهای کاری مجاز'}
            className="w-full h-8 ps-7 pe-7 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--brand-primary)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={isEn ? 'Clear search' : 'پاک کردن جست‌وجو'}
              className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Collapsible Department Groups */}
      <div className="max-h-72 overflow-y-auto space-y-1 px-0.5">
        {grouped.length === 0 ? (
          <div className="py-4 text-center text-xs text-[var(--text-secondary)]">
            {isEn ? 'No matching authorized workspace' : 'فضای کاری مجاز با این نام یافت نشد'}
          </div>
        ) : (
          grouped.map(([dept, items]) => {
            const isDeptCollapsed = !query.trim() && Boolean(collapsedDepts[dept]);
            const CollapseIcon = isEn ? ChevronRight : ChevronLeft;
            return (
              <div key={dept} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleDept(dept)}
                  aria-expanded={!isDeptCollapsed}
                  className="w-full px-2 py-1 rounded-md flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]/60 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1 truncate">
                    {isDeptCollapsed ? (
                      <CollapseIcon className="w-3 h-3 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    )}
                    <span className="truncate">{dept}</span>
                  </span>
                  <span className="text-[10px] tabular-nums">{fmtNum(items.length)}</span>
                </button>

                {!isDeptCollapsed && (
                  <div className="space-y-0.5 ps-2">
                    {items.map((ws) => {
                      const isActive = ws.id === active.id;
                      const dotColor = getAccentSwatch(ws.accentSwatch, darkMode);
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          role="menuitem"
                          onClick={() => handlePick(ws.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-start transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[var(--bg-surface-muted)] font-semibold text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: dotColor }}
                            />
                            <span className="truncate">{isEn ? ws.labelEn : ws.labelFa}</span>
                          </span>
                          {isActive && (
                            <Check className="w-3.5 h-3.5 shrink-0" style={{ color: dotColor }} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  if (collapsed) {
    return (
      <div className="relative flex justify-center">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={isEn ? 'Switch workspace' : 'تغییر فضای کاری'}
          title={`${isEn ? active.labelEn : active.labelFa} · ${isEn ? active.departmentEn : active.departmentFa}`}
          className="w-10 h-10 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer transition-colors"
        >
          <Layers className="w-4 h-4" style={{ color: swatchColor }} />
        </button>

        {open && (
          <div
            role="menu"
            aria-label={isEn ? 'Authorized workspaces' : 'فضاهای کاری مجاز'}
            className={`absolute top-12 z-50 w-72 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] p-1.5 shadow-2xl ${
              isEn ? 'left-0' : 'right-0'
            }`}
          >
            {renderMenuBody()}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => authorized.length > 1 && setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={authorized.length <= 1}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] hover:bg-[var(--bg-surface-muted)] transition-colors text-start cursor-pointer disabled:cursor-default disabled:hover:bg-[var(--bg-surface-solid)]"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-3.5 h-3.5 shrink-0" style={{ color: swatchColor }} />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--text-primary)] truncate leading-tight">
              {isEn ? active.labelEn : active.labelFa}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate leading-tight">
              {isEn ? active.departmentEn : active.departmentFa}
            </div>
          </div>
        </div>
        {authorized.length > 1 && (
          <ChevronDown
            className={`w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>

      {open && authorized.length > 1 && (
        <div
          role="menu"
          aria-label={isEn ? 'Authorized workspaces' : 'فضاهای کاری مجاز'}
          className="absolute inset-x-0 top-full mt-1.5 z-50 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] p-1.5 shadow-2xl"
        >
          {renderMenuBody()}
        </div>
      )}
    </div>
  );
}
