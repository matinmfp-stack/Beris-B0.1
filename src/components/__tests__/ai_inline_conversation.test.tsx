// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiInlineConversationPanel } from '../os/AiInlineConversationPanel.tsx';

function jsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => payload,
  } as unknown as Response;
}

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    open: true,
    queuedQuestion: null,
    onQuestionConsumed: vi.fn(),
    token: 'test-token',
    businessId: 'biz_1',
    aiProviderMode: 'gemini' as const,
    lang: 'fa' as const,
    activeWorkspace: 'business_space',
    activeSubTab: 'sales',
    onAiStatusChange: vi.fn(),
    onAssistantBusyChange: vi.fn(),
    onSaveDraftFromAgent: vi.fn(async () => undefined),
    onNavigate: vi.fn(),
    onNavigateHub: vi.fn(),
    onTriggerScan: vi.fn(),
    onRefreshWorkspace: vi.fn(async () => undefined),
    onOpenFullAssistant: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('inline AI conversation', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the animated response state while the model is pending, then marks the answer complete', async () => {
    let resolveAdvisor: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/conversation/latest')) return jsonResponse({ conversation: null });
      if (url === '/api/ai/advisor') {
        return new Promise<Response>((resolve) => {
          resolveAdvisor = resolve;
        });
      }
      if (url.includes('/api/ai/advisor/conversations?')) return jsonResponse({ conversations: [] });
      throw new Error('Unexpected request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AiInlineConversationPanel
        {...makeProps({ queuedQuestion: { id: 'dock_loading', text: 'گزارش فروش را آماده کن' } })}
      />
    );

    const loadingStatus = await screen.findByTestId('ai-inline-response-loading');
    const panel = screen.getByTestId('ai-inline-conversation');
    expect(loadingStatus.getAttribute('aria-live')).toBe('polite');
    expect(panel.getAttribute('data-phase')).toBe('thinking');
    expect(panel.getAttribute('aria-busy')).toBe('true');

    await waitFor(() => expect(resolveAdvisor).toBeTypeOf('function'));
    resolveAdvisor?.(jsonResponse({
      conversationId: 'conversation_loading',
      answer: { providerName: 'Beris Agent', reply: 'گزارش فروش آماده شد.' },
      aiStatus: { mode: 'online', model: 'test-model', fallbackUsed: false },
      toolsUsed: [],
      processingMs: 1200,
    }));

    expect(await screen.findByText('گزارش فروش آماده شد.')).toBeTruthy();
    await waitFor(() => {
      expect(panel.getAttribute('data-phase')).toBe('answered');
      expect(panel.getAttribute('aria-busy')).toBe('false');
    });
    expect(screen.queryByTestId('ai-inline-response-loading')).toBeNull();
  });

  it('shows a queued dock question immediately while restoring the saved conversation', async () => {
    let resolveLatest: ((response: Response) => void) | undefined;
    const question = 'وضعیت درخواست‌های خرید در صف چیست؟';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/conversation/latest')) {
        return new Promise<Response>((resolve) => {
          resolveLatest = resolve;
        });
      }
      if (url === '/api/ai/advisor') {
        return jsonResponse({
          conversationId: 'conversation_early_feedback',
          answer: {
            providerName: 'Beris Agent',
            reply: 'درخواست‌های صف بررسی شدند.',
          },
          aiStatus: { mode: 'online', model: 'test-model', fallbackUsed: false },
        });
      }
      if (url.includes('/api/ai/advisor/conversations?')) return jsonResponse({ conversations: [] });
      throw new Error('Unexpected request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AiInlineConversationPanel
        {...makeProps({
          queuedQuestion: { id: 'dock_early_feedback', text: question },
        })}
      />
    );

    const pendingQuestion = await screen.findByTestId('ai-inline-pending-question');
    expect(pendingQuestion.textContent).toContain(question);
    expect(screen.getByTestId('ai-inline-response-loading').textContent).toContain('در حال بررسی داده‌های مجاز و آماده‌سازی پاسخ');
    expect(fetchMock.mock.calls.some(([input]) => String(input) === '/api/ai/advisor')).toBe(false);

    await act(async () => {
      resolveLatest?.(jsonResponse({ conversation: null }));
    });

    expect(await screen.findByText('درخواست‌های صف بررسی شدند.')).toBeTruthy();
    expect(screen.getAllByText(question)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/ai/advisor')).toHaveLength(1);
  });

  it('loads the saved thread before sending a dock question and renders the answer inline', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/conversation/latest')) {
        return jsonResponse({ conversation: null });
      }
      if (url === '/api/ai/advisor') {
        return jsonResponse({
          conversationId: 'conversation_1',
          answer: {
            providerName: 'Beris Agent',
            reply: 'فروش این ماه بر اساس اسناد ثبت‌شده بررسی شد.',
            suggestedActions: [{ label: 'مشاهده فروش', targetSection: 'business', targetSubTab: 'sales' }],
          },
          aiStatus: { mode: 'online', model: 'test-model', fallbackUsed: false },
          toolsUsed: ['get_financial_snapshot'],
          processingMs: 850,
          executionMetrics: {
            modelRoundTrips: 2,
            modelExecutionMs: 1_400,
            toolExecutionMs: 120,
            toolCalls: 1,
          },
        });
      }
      if (url.includes('/api/ai/advisor/conversations?')) {
        return jsonResponse({ conversations: [] });
      }
      throw new Error('Unexpected request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);
    const consumed = vi.fn();

    render(
      <AiInlineConversationPanel
        {...makeProps({
          queuedQuestion: { id: 'dock_1', text: 'وضعیت فروش این ماه را بررسی کن' },
          onQuestionConsumed: consumed,
        })}
      />
    );

    expect(await screen.findByText('فروش این ماه بر اساس اسناد ثبت‌شده بررسی شد.')).toBeTruthy();
    expect(screen.getByText('وضعیت فروش این ماه را بررسی کن')).toBeTruthy();
    expect(screen.getByText('Beris Agent')).toBeTruthy();
    expect(screen.getByText('get_financial_snapshot')).toBeTruthy();
    expect(screen.getByText('0.9s')).toBeTruthy();
    expect(screen.getByTestId('ai-execution-metrics')).toBeTruthy();
    expect(screen.getByTestId('ai-model-execution-time').textContent).toContain('1.4s');
    expect(screen.getByTestId('ai-tool-execution-time').textContent).toContain('0.1s');
    expect(screen.getByTestId('ai-model-roundtrips').textContent).toContain('۲');
    expect(screen.getByTestId('ai-tool-calls').textContent).toContain('۱');
    expect(consumed).toHaveBeenCalledWith('dock_1');

    const advisorCall = fetchMock.mock.calls.find(([input]) => String(input) === '/api/ai/advisor');
    expect(advisorCall).toBeTruthy();
    const body = JSON.parse(String(advisorCall?.[1]?.body));
    expect(body.question).toBe('وضعیت فروش این ماه را بررسی کن');
    expect(body.activeWorkspace).toBeUndefined();
    expect(body.uiContext).toMatchObject({ activeWorkspace: 'business_space', activeSubTab: 'sales' });
  });

  it('searches owner-scoped conversation history and opens a selected thread', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/conversation/latest')) return jsonResponse({ conversation: null });
      if (url.includes('/conversations?')) {
        return jsonResponse({
          conversations: [{
            id: 'conversation_2',
            title: 'گفتگوی خرید دیروز',
            createdAtIso: '2026-12-21T10:00:00.000Z',
            updatedAtIso: '2026-12-21T10:10:00.000Z',
            messageCount: 2,
            lastMessage: 'پیش‌نویس خرید آماده است.',
          }],
        });
      }
      if (url.endsWith('/conversations/conversation_2')) {
        return jsonResponse({
          conversation: {
            id: 'conversation_2',
            title: 'گفتگوی خرید دیروز',
            messages: [
              { id: 'm1', role: 'user', content: 'فاکتور خرید را بررسی کن.' },
              {
                id: 'm2',
                role: 'assistant',
                content: 'پیش‌نویس خرید آماده است.',
                providerName: 'Beris Agent',
                responseMetadata: {
                  executionMetrics: {
                    modelRoundTrips: 1,
                    modelExecutionMs: 900,
                    toolExecutionMs: 75,
                    toolCalls: 2,
                  },
                },
              },
            ],
          },
        });
      }
      throw new Error('Unexpected request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AiInlineConversationPanel {...makeProps()} />);
    await screen.findByText('پاسخ‌ها در همین گفتگو نمایش داده می‌شوند');
    expect(screen.getByRole('button', { name: 'نمایش گفتگوی کامل' }).getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'تاریخچه گفتگوها' }));
    expect(await screen.findByTestId('ai-conversation-history')).toBeTruthy();
    const search = screen.getByRole('searchbox', { name: 'جستجو در تاریخچه گفتگو' });
    fireEvent.change(search, { target: { value: 'خرید' } });
    expect(await screen.findByText('گفتگوی خرید دیروز')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /گفتگوی خرید دیروز/ }));
    expect(await screen.findByText('پیش‌نویس خرید آماده است.')).toBeTruthy();
    expect(screen.getByText('فاکتور خرید را بررسی کن.')).toBeTruthy();
    expect(screen.getByTestId('ai-model-execution-time').textContent).toContain('0.9s');
    expect(screen.getByTestId('ai-tool-execution-time').textContent).toContain('0.1s');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/ai/advisor/conversations/conversation_2',
      expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } })
    ));
  });

  it('offers warehouse receipt and handoff destinations from inventory context', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ conversation: null })));
    const onNavigate = vi.fn();
    const onNavigateHub = vi.fn();

    render(
      <AiInlineConversationPanel
        {...makeProps({
          activeSubTab: 'inventory',
          onNavigate,
          onNavigateHub,
        })}
      />
    );

    await screen.findByText('پاسخ‌ها در همین گفتگو نمایش داده می‌شوند');
    fireEvent.click(screen.getByRole('button', { name: 'نمایش گفتگوی کامل' }));
    fireEvent.click(screen.getByRole('button', { name: 'ثبت رسید کالا (GRN)' }));
    expect(onNavigate).toHaveBeenCalledWith('settings', 'enterprise');

    fireEvent.click(screen.getByRole('button', { name: 'میز تحویل بین تیمی' }));
    expect(onNavigateHub).toHaveBeenCalledWith('work_center', 'pods');
  });

  it('ignores malformed or negative persisted AI timing diagnostics', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/conversation/latest')) {
        return jsonResponse({
          conversation: {
            id: 'conversation_bad_metrics',
            title: 'گفتگوی قدیمی',
            messages: [{
              id: 'm_bad',
              role: 'assistant',
              content: 'پاسخ ذخیره‌شده',
              providerName: 'Beris Agent',
              responseMetadata: {
                executionMetrics: {
                  modelRoundTrips: -1,
                  modelExecutionMs: 10,
                  toolExecutionMs: 5,
                  toolCalls: 1,
                },
              },
            }],
          },
        });
      }
      throw new Error('Unexpected request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AiInlineConversationPanel {...makeProps()} />);
    expect(await screen.findByText('پاسخ ذخیره‌شده')).toBeTruthy();
    expect(screen.queryByTestId('ai-execution-metrics')).toBeNull();
  });

  it('shows a readable error instead of leaving a blank blurred surface', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 503,
      headers: { get: () => 'application/json' },
      json: async () => ({ error: 'سرویس هوش مصنوعی موقتاً در دسترس نیست.' }),
    } as unknown as Response)));

    render(<AiInlineConversationPanel {...makeProps()} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'پیام به دستیار' })).toBeNull();
    expect(screen.getByRole('button', { name: 'نمایش گفتگوی کامل' })).toBeTruthy();
  });
});
