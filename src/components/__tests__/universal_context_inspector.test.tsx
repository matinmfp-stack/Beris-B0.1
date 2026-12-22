// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UniversalContextInspector } from '../os/UniversalContextInspector.tsx';
import type { GlobalSearchResultItem } from '../os/GlobalSearchBar.tsx';

const item: GlobalSearchResultItem = {
  id: 'invoice:inv_1',
  recordId: 'inv_1',
  category: 'invoices',
  categoryLabelFa: 'فاکتور',
  categoryLabelEn: 'Invoice',
  title: 'فاکتور فروش ۱۰۱',
  subtitle: 'کلینیک نور · ۲۵ میلیون تومان',
  meta: 'وضعیت: پیش‌نویس',
  pillar: 'business_space',
  subTarget: 'sales',
};

describe('Universal Context Inspector', () => {
  afterEach(() => cleanup());

  it('shows only search-returned fields and an explicit data boundary', () => {
    render(
      <UniversalContextInspector
        item={item}
        isEn={false}
        onClose={vi.fn()}
        onOpenRecord={vi.fn()}
        onAskAboutRecord={vi.fn()}
      />
    );

    expect(screen.getByTestId('universal-context-inspector')).toBeTruthy();
    expect(screen.getByText('فاکتور فروش ۱۰۱')).toBeTruthy();
    expect(screen.getByText('inv_1')).toBeTruthy();
    expect(screen.getByText('وضعیت: پیش‌نویس')).toBeTruthy();
    expect(screen.getByText(/فقط فیلدهایی را نشان می‌دهد/)).toBeTruthy();
  });

  it('opens the destination or sends an analysis request through explicit callbacks', () => {
    const onOpenRecord = vi.fn();
    const onAskAboutRecord = vi.fn();
    render(
      <UniversalContextInspector
        item={item}
        isEn={false}
        onClose={vi.fn()}
        onOpenRecord={onOpenRecord}
        onAskAboutRecord={onAskAboutRecord}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /بازکردن در ماژول/ }));
    fireEvent.click(screen.getByRole('button', { name: /تحلیل با بریس/ }));
    expect(onOpenRecord).toHaveBeenCalledWith(item);
    expect(onAskAboutRecord).toHaveBeenCalledWith(item);
  });
});
