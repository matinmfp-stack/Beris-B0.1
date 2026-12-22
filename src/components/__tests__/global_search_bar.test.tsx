// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { GlobalSearchBar, type GlobalSearchResultItem } from '../os/GlobalSearchBar.tsx';

function response(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function searchPayload(query: string, id: string, title: string): unknown {
  const item: GlobalSearchResultItem = {
    id,
    recordId: id,
    category: 'products',
    categoryLabelFa: 'کالاها',
    categoryLabelEn: 'Products',
    title,
    subtitle: 'GLV-01',
    pillar: 'business_space',
    subTarget: 'inventory',
  };
  return {
    query,
    total: 1,
    truncated: false,
    countsByCategory: { products: 1 },
    results: [item],
    groups: [{
      category: 'products',
      labelFa: 'کالاها',
      labelEn: 'Products',
      count: 1,
      items: [item],
    }],
  };
}

function SearchHarness({
  businessId = 'biz_1',
  userId = 'usr_1',
  authToken = 'token_1',
}: {
  businessId?: string;
  userId?: string;
  authToken?: string | null;
}) {
  const [value, setValue] = useState('GLV');
  return (
    <GlobalSearchBar
      value={value}
      onChange={setValue}
      onOpenResult={vi.fn()}
      authToken={authToken}
      businessId={businessId}
      userId={userId}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('global search scope and result freshness', () => {
  it('hides previous query hits immediately while the next debounced request is pending', async () => {
    let resolveSecond: ((value: Response) => void) | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('q=GLV')) return response(searchPayload('GLV', 'product_old', 'دستکش قدیمی'));
      if (url.includes('q=MASK')) {
        return new Promise<Response>((resolve) => {
          resolveSecond = resolve;
        });
      }
      throw new Error('Unexpected search request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<SearchHarness />);
    const input = screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' });
    fireEvent.focus(input);
    expect(await screen.findByRole('option', { name: /دستکش قدیمی/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: 'MASK' } });
    await waitFor(() => expect(screen.queryByRole('option', { name: /دستکش قدیمی/ })).toBeNull());
    expect(screen.getByText('در حال جست‌وجو در اطلاعات مجاز…')).toBeTruthy();

    await waitFor(() => expect(resolveSecond).toBeTypeOf('function'));
    await act(async () => {
      resolveSecond?.(response(searchPayload('MASK', 'product_new', 'ماسک جدید')));
    });
    expect(await screen.findByRole('option', { name: /ماسک جدید/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /دستکش قدیمی/ })).toBeNull();
  });

  it('offers a one-tap retry after a server search error', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 503,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ error: 'سرویس جست‌وجو موقتاً در دسترس نیست.' }),
          text: async () => JSON.stringify({ error: 'سرویس جست‌وجو موقتاً در دسترس نیست.' }),
        } as unknown as Response;
      }
      return response(searchPayload('GLV', 'product_retried', 'دستکش پس از تلاش مجدد'));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<SearchHarness />);
    fireEvent.focus(screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' }));
    expect(await screen.findByText('سرویس جست‌وجو موقتاً در دسترس نیست.')).toBeTruthy();

    fireEvent.click(screen.getByTestId('global-search-retry'));
    expect(await screen.findByRole('option', { name: /دستکش پس از تلاش مجدد/ })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'دوباره تلاش کن' })).toBeNull();
  });

  it('clears old tenant/user results when the search scope or authentication changes', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return response(searchPayload('GLV', 'product_private', 'کالای کاربر قبلی'));
    });
    vi.stubGlobal('fetch', fetchMock);

    const view = render(<SearchHarness businessId="biz_1" userId="usr_1" authToken="token_1" />);
    const input = screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' });
    fireEvent.focus(input);
    expect(await screen.findByRole('option', { name: /کالای کاربر قبلی/ })).toBeTruthy();

    view.rerender(<SearchHarness businessId="biz_2" userId="usr_2" authToken="token_2" />);
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /کالای کاربر قبلی/ })).toBeNull();
      expect(screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' }).getAttribute('aria-expanded')).toBe('false');
    });

    view.rerender(<SearchHarness businessId="biz_2" userId="usr_2" authToken={null} />);
    expect(screen.queryByRole('option', { name: /کالای کاربر قبلی/ })).toBeNull();
  });
});
