import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Beris glass and rendering performance guardrails', () => {
  const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');
  const panel = readFileSync(join(process.cwd(), 'src/components/os/ContextualPanel.tsx'), 'utf8');
  const glassSheets = readFileSync(join(process.cwd(), 'src/components/os/GlassPrimitives.tsx'), 'utf8');
  const modalPanels = readFileSync(join(process.cwd(), 'src/components/ModalsAndPanels.tsx'), 'utf8');

  it('reserves deep blur for floating surfaces rather than every content card', () => {
    const start = css.indexOf('.soft-card,');
    const end = css.indexOf('.girih-subtle-bg', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(css.slice(start, end)).not.toContain('backdrop-filter');
    expect(css).toContain('.mac-glass-window');
    expect(css).toContain('.ai-console-pill');
    expect(css).toContain('.beris-deferred-content');
  });

  it('memoizes dashboard aggregations that otherwise rerun during local UI state changes', () => {
    const todayPulse = readFileSync(join(process.cwd(), 'src/components/TodayPulseView.tsx'), 'utf8');
    const workspaceDashboard = readFileSync(join(process.cwd(), 'src/components/home/WorkspaceDashboardView.tsx'), 'utf8');

    expect(todayPulse).toContain('const personalTodayItems = useMemo(');
    expect(todayPulse).toContain('const bouncedChecks = useMemo(');
    expect(todayPulse).toContain('const majorDraft = useMemo(');
    expect(workspaceDashboard).toContain('const scopedInvoices = useMemo(');
    expect(workspaceDashboard).toContain('const partyBalances = useMemo(');
    expect(workspaceDashboard).toContain('const expiringBatches = useMemo(');
    expect(workspaceDashboard).toContain('const openHandoffs = useMemo(');
  });

  it('uses a spring transition for floating windows and respects reduced motion', () => {
    expect(panel).toContain("type: 'spring'");
    expect(panel).toContain("willChange: 'transform, opacity'");
    expect(glassSheets).toContain('mac-glass-window');
    expect(modalPanels).toContain('mac-glass-window');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
