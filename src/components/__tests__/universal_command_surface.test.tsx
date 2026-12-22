// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlobalSearchBar } from '../os/GlobalSearchBar.tsx';

function CommandHarness({ onSubmitCommand }: { onSubmitCommand: (text: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <GlobalSearchBar
      value={value}
      onChange={setValue}
      onOpenResult={vi.fn()}
      onSubmitCommand={onSubmitCommand}
      commandBusy={false}
      isEn={false}
    />
  );
}

describe('Beris universal command surface', () => {
  afterEach(() => cleanup());

  it('routes Ask mode to the existing safe command handler instead of search', () => {
    const onSubmitCommand = vi.fn();
    render(<CommandHarness onSubmitCommand={onSubmitCommand} />);

    fireEvent.click(screen.getByRole('button', { name: 'انتخاب حالت فرمان' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /تحلیل/ }));
    const input = screen.getByRole('combobox', { name: 'ورودی فرمان هوشمند بریس' });
    fireEvent.change(input, { target: { value: 'وضعیت نقدینگی را تحلیل کن' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);

    expect(onSubmitCommand).toHaveBeenCalledWith('وضعیت نقدینگی را تحلیل کن');
  });

  it('keeps Find mode as the default and exposes request modes without a second input', () => {
    render(<CommandHarness onSubmitCommand={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب حالت فرمان' }));
    expect(screen.getByRole('menuitem', { name: /پیش‌نویس/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /اقدام/ })).toBeTruthy();
  });
});
