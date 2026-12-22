// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlobalSearchBar } from '../os/GlobalSearchBar.tsx';

describe('Beris global search surface', () => {
  afterEach(() => cleanup());

  it('keeps the header search focused on scoped records, not a second AI command box', () => {
    render(
      <GlobalSearchBar
        value=""
        onChange={vi.fn()}
        onOpenResult={vi.fn()}
        authToken={null}
        isEn={false}
      />
    );

    expect(screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'انتخاب حالت فرمان' })).toBeNull();
  });
});
