// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiDock } from '../os/AiDock.tsx';

function DockHarness({ onSubmitCommand, onOpenAiConversation = vi.fn(), commandBusy = false }: { onSubmitCommand: (text: string) => void; onOpenAiConversation?: () => void; commandBusy?: boolean }) {
  const [value, setValue] = useState('');
  return (
    <AiDock
      commandInput={value}
      onCommandInputChange={setValue}
      onSubmitCommand={onSubmitCommand}
      commandBusy={commandBusy}
      isRecordingVoice={false}
      onToggleVoice={vi.fn()}
      onTriggerScanCamera={vi.fn()}
      onTriggerUploadFile={vi.fn()}
      onOpenAiConversation={onOpenAiConversation}
      onOpenAiWorkspace={vi.fn()}
      isEn={false}
    />
  );
}

describe('Floating AI dock', () => {
  afterEach(() => cleanup());

  it('keeps the command input and submits from the floating capsule', () => {
    const onSubmitCommand = vi.fn();
    render(<DockHarness onSubmitCommand={onSubmitCommand} />);
    const input = screen.getByRole('textbox', { name: 'کنسول فرمان هوش مصنوعی' });
    fireEvent.change(input, { target: { value: 'خلاصه فروش این ماه را تحلیل کن' } });
    fireEvent.click(screen.getByRole('button', { name: 'اجرای دستور هوش مصنوعی' }));
    expect(onSubmitCommand).toHaveBeenCalledWith('خلاصه فروش این ماه را تحلیل کن');
  });

  it('opens the persistent conversation and history from a quiet history control', () => {
    const onOpenAiConversation = vi.fn();
    render(<DockHarness onSubmitCommand={vi.fn()} onOpenAiConversation={onOpenAiConversation} />);
    expect(screen.queryByRole('button', { name: 'همکار هوشمند زمینه‌ای' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'گفتگو و تاریخچه' }));
    expect(onOpenAiConversation).toHaveBeenCalledTimes(1);
  });

  it('shows the minimal dynamic island only while processing', () => {
    const { rerender } = render(<DockHarness onSubmitCommand={vi.fn()} />);
    expect(screen.queryByTestId('ai-dynamic-island')).toBeNull();
    rerender(<DockHarness onSubmitCommand={vi.fn()} commandBusy />);
    expect(screen.getByTestId('ai-dynamic-island').getAttribute('data-state')).toBe('thinking');
  });

  it('retains its capability tray and exposes a stable idle AI state', () => {
    render(<DockHarness onSubmitCommand={vi.fn()} />);
    const dock = screen.getByTestId('beris-ai-dock');
    expect(dock.querySelector('[data-ai-state="idle"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'قابلیت‌ها و فرمان‌های آماده هوشمند' }));
    expect(screen.getByTestId('ai-capabilities-tray')).toBeTruthy();
  });
});
