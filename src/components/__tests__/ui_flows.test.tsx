// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeInvoiceTotals, generateJournalForInvoice } from '../../engine/accounting.ts';
import { tomanToRial } from '../../engine/money.ts';
import type { InvoiceRecord, OcrReviewItem, Party, Product } from '../../engine/types.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { buildI18nValue, I18nContext } from '../../i18n/index.tsx';
import { CommandDraftSheet } from '../ModalsAndPanels.tsx';
import { PartiesView } from '../PartiesView.tsx';
import { PhotoReviewView } from '../PhotoReviewView.tsx';
import { ProductCatalogView } from '../ProductCatalogView.tsx';
import { TodayPulseView } from '../TodayPulseView.tsx';

beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

afterEach(() => {
  cleanup();
});

function buildSampleWorkspace(): WorkspaceSnapshot {
  const party: Party = {
    id: 'pty_1',
    businessId: 'biz_test',
    name: 'درمانگاه شفا',
    type: 'customer',
    phone: '09121112233',
    creditLimitRial: tomanToRial(50_000_000),
    createdAt: '2026-12-01',
  };
  const product: Product = {
    id: 'prd_1',
    businessId: 'biz_test',
    sku: 'MED-01',
    name: 'دستکش معاینه نیتریل (بسته ۱۰۰ عددی)',
    unit: 'بسته',
    unitPriceRial: tomanToRial(350_000),
    costPriceRial: tomanToRial(260_000),
    stockQty: 40,
    minStockThreshold: 10,
  };

  const computedDraft = computeInvoiceTotals(
    {
      type: 'sale',
      partyId: party.id,
      issueDateIso: '2026-12-15',
      dueDateIso: '2026-12-30',
      lines: [
        {
          productId: product.id,
          description: product.name,
          qty: 4,
          unit: product.unit,
          unitPriceRial: product.unitPriceRial,
        },
      ],
    },
    'inv_draft_1'
  );

  const draftInvoice: InvoiceRecord = {
    id: 'inv_draft_1',
    businessId: 'biz_test',
    number: 'DRAFT-101',
    type: 'sale',
    status: 'draft',
    partyId: party.id,
    partyName: party.name,
    issueDateIso: '2026-12-15',
    dueDateIso: '2026-12-30',
    createdBy: 'usr_1',
    createdAt: '2026-12-15T08:00:00.000Z',
    ...computedDraft,
  };

  const computedConfirmed = computeInvoiceTotals(
    {
      type: 'sale',
      partyId: party.id,
      issueDateIso: '2026-12-14',
      dueDateIso: '2026-12-28',
      paidBankRial: tomanToRial(700_000),
      lines: [
        {
          productId: product.id,
          description: product.name,
          qty: 2,
          unit: product.unit,
          unitPriceRial: product.unitPriceRial,
        },
      ],
    },
    'inv_conf_1'
  );

  const confirmedInvoice: InvoiceRecord = {
    id: 'inv_conf_1',
    businessId: 'biz_test',
    number: 'F-1001',
    type: 'sale',
    status: 'confirmed',
    partyId: party.id,
    partyName: party.name,
    issueDateIso: '2026-12-14',
    dueDateIso: '2026-12-28',
    createdBy: 'usr_1',
    createdAt: '2026-12-14T08:00:00.000Z',
    confirmedAt: '2026-12-14T08:05:00.000Z',
    ...computedConfirmed,
  };

  const journal = generateJournalForInvoice(confirmedInvoice, '2026-12-14T08:05:00.000Z');

  return {
    business: {
      id: 'biz_test',
      name: 'تجهیزات پزشکی بهار',
      tradeSegment: 'لوازم و تجهیزات مصرفی پزشکی',
      ownerName: 'مهدی کریمی',
      demoUnlocked: true,
      createdAt: '2026-12-01',
      settings: {
        enableMoadianPrep: false,
        defaultTaxRateBps: 0,
        lockedUntilIso: null,
        currencyDisplay: 'toman',
        language: 'fa',
        uiMode: 'pro',
        enabledModules: ['medical_supplies'],
      },
    },
    businesses: [
      {
        id: 'biz_test',
        name: 'تجهیزات پزشکی بهار',
        ownerName: 'مهدی کریمی',
        tradeSegment: 'لوازم و تجهیزات مصرفی پزشکی',
        demoUnlocked: true,
        createdAt: '2026-12-01',
        settings: {
          enableMoadianPrep: false,
          defaultTaxRateBps: 0,
          lockedUntilIso: null,
          currencyDisplay: 'toman',
          language: 'fa',
          uiMode: 'pro',
          enabledModules: ['medical_supplies'],
        },
      },
    ],
    parties: [party],
    products: [product],
    invoices: [draftInvoice, confirmedInvoice],
    checks: [],
    expenses: [],
    journalEntries: [journal],
    reviewQueue: [],
    auditLogs: [],
    messages: [],
    warehouses: [],
    batches: [],
    inventoryMovements: [],
    contracts: [],
    aiMemories: [],
    automations: [],
    paymentPromises: [],
    employees: [],
    fixedAssets: [],
    loans: [],
    users: [],
    partyActivities: [
      {
        id: 'act_1',
        businessId: 'biz_test',
        partyId: 'pty_1',
        activityType: 'call',
        title: 'پیگیری سفارش ماهانه دستکش',
        dateIso: '2026-12-15',
        createdBy: 'سارا حسینی',
        createdAt: '2026-12-15T09:00:00Z',
      },
    ],
    productSuppliers: [
      {
        id: 'ps_1',
        businessId: 'biz_test',
        productId: 'prd_1',
        supplierId: 'pty_sup_1',
        supplierName: 'تأمین طب سپهر',
        lastQuotedPriceRial: tomanToRial(255_000),
        minOrderQty: 10,
        leadTimeDays: 3,
        paymentTermsDays: 30,
        isPrimary: true,
        lastQuotedDateIso: '2026-12-14',
        updatedAt: '2026-12-14',
      },
    ],
  };
}

describe('Beris critical UI flows (draft -> confirm -> undo & source trace)', () => {
  it('renders TodayPulseView, inspects source trace via «منبع», confirms draft via Decision Twin, and triggers undo/reverse', () => {
    const workspace = buildSampleWorkspace();
    const onConfirmDraft = vi.fn();
    const onDiscardDraft = vi.fn();
    const onReverseInvoice = vi.fn();
    const onInspectTrace = vi.fn();

    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <TodayPulseView
          workspace={workspace}
          userName="مهدی کریمی"
          activeRoleId="admin"
          onOpenPillar={vi.fn()}
          onOpenQuickScan={vi.fn()}
          onOpenNewSale={vi.fn()}
          onOpenAdvisor={vi.fn()}
          onConfirmDraft={onConfirmDraft}
          onDiscardDraft={onDiscardDraft}
          onReverseInvoice={onReverseInvoice}
          onInspectTrace={onInspectTrace}
          onSelectInvoice={vi.fn()}
        />
      </I18nContext.Provider>
    );

    // Click «منبع» button on liquidity/receivables card
    const sourceButtons = screen.getAllByRole('button', { name: /مشاهده منبع/ });
    expect(sourceButtons.length).toBeGreaterThan(0);
    fireEvent.click(sourceButtons[0]);
    expect(onInspectTrace).toHaveBeenCalledTimes(1);
    expect(onInspectTrace.mock.calls[0][0].formula).toBeTruthy();

    // Confirm pending draft through Inline Decision Twin sheet
    const confirmBtn = screen.getByRole('button', { name: 'تأیید و ثبت' });
    fireEvent.click(confirmBtn);
    expect(onConfirmDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأیید و ثبت قطعی' }));
    expect(onConfirmDraft).toHaveBeenCalledWith('inv_draft_1');

    // Undo / reverse confirmed invoice
    const undoBtn = screen.getByRole('button', { name: 'برگردان' });
    fireEvent.click(undoBtn);
    expect(onReverseInvoice).toHaveBeenCalledWith('inv_conf_1');
  });

  it('handles CommandDraftSheet source inspection and confirm/draft actions', async () => {
    const computed = computeInvoiceTotals({
      type: 'sale',
      partyId: 'pty_1',
      issueDateIso: '2026-12-15',
      dueDateIso: '2027-01-14',
      lines: [
        {
          productId: 'prd_1',
          description: 'دستکش معاینه نیتریل',
          qty: 10,
          unit: 'بسته',
          unitPriceRial: tomanToRial(350_000),
        },
      ],
    });

    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onInspectTrace = vi.fn();

    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <CommandDraftSheet
          open={true}
          draft={{
            type: 'sale',
            partyId: 'pty_1',
            partyName: 'درمانگاه شفا',
            issueDateIso: '2026-12-15',
            dueDateIso: '2027-01-14',
            paymentMode: 'credit',
            providerName: 'Gemini 4 Hydrogen',
            computed,
          }}
          clarifyingQuestion={null}
          queryMessage={null}
          onClose={vi.fn()}
          onConfirm={onConfirm}
          onInspectTrace={onInspectTrace}
        />
      </I18nContext.Provider>
    );

    const traceBtn = screen.getByRole('button', { name: /مشاهده منبع/ });
    fireEvent.click(traceBtn);
    expect(onInspectTrace).toHaveBeenCalledTimes(1);

    const saveDraftBtn = screen.getByRole('button', { name: 'ذخیره به‌عنوان پیش‌نویس' });
    fireEvent.click(saveDraftBtn);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ partyId: 'pty_1' }), true);
    });

    const confirmBtn = screen.getByRole('button', { name: 'تأیید و ثبت' });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ partyId: 'pty_1' }), false);
    });
  });

  it('renders PhotoReviewView review queue, toggles verify-all-confident, and submits edited resolution', async () => {
    const party: Party = {
      id: 'pty_1',
      businessId: 'biz_test',
      name: 'درمانگاه شفا',
      type: 'customer',
      phone: '09121112233',
      creditLimitRial: 0,
      createdAt: '2026-12-01',
    };
    const item: OcrReviewItem = {
      id: 'rev_1',
      businessId: 'biz_test',
      kind: 'invoice_photo',
      title: 'فاکتور تجهیزات مصرفی ۱۴۰۵/۰۹',
      invoiceType: 'sale',
      partyName: 'درمانگاه شفا',
      partyId: 'pty_1',
      issueDateIso: '2026-12-15',
      dueDateIso: '2026-12-15',
      lines: [
        {
          description: 'سرنگ ۵ سی‌سی',
          qty: 5,
          unit: 'بسته',
          unitPriceRial: tomanToRial(120_000),
          confidence: 0.78,
        },
      ],
      fields: [
        {
          key: 'partyName',
          label: 'نام طرف‌حساب',
          value: 'درمانگاه شفا',
          confidence: 0.94,
          needsReview: false,
          box: { x: 10, y: 10, w: 40, h: 10 },
        },
        {
          key: 'line_0',
          label: 'ردیف ۱',
          value: '5 بسته',
          confidence: 0.78,
          needsReview: true,
          box: { x: 10, y: 35, w: 75, h: 12 },
        },
      ],
      status: 'pending',
      createdAt: '2026-12-15T09:00:00.000Z',
      providerName: 'Gemini 4 Hydrogen',
    };

    const onResolveItem = vi.fn().mockResolvedValue(undefined);
    render(
      <PhotoReviewView
        items={[item]}
        parties={[party]}
        onUploadPhoto={vi.fn().mockResolvedValue(undefined)}
        onResolveItem={onResolveItem}
        onInspectTrace={vi.fn()}
      />
    );

    expect(screen.getByText(/۱ مورد برای بررسی از ۲ فیلد/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'تأیید همه‌ی موارد مطمئن' }));
    expect(screen.getByRole('button', { name: 'موارد مطمئن تأیید شدند ✓' })).toBeTruthy();

    const confirmBtn = screen.getByRole('button', { name: 'تأیید و ثبت فاکتور' });
    expect(confirmBtn.hasAttribute('disabled')).toBe(true);

    const manualVerifyCheckbox = screen.getByLabelText(/تعداد، فی واحد و جمع اقلام با اطمینان زیر ۸۵٪/);
    fireEvent.click(manualVerifyCheckbox);
    expect(confirmBtn.hasAttribute('disabled')).toBe(false);

    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(onResolveItem).toHaveBeenCalledWith(
        'rev_1',
        'approve',
        expect.objectContaining({
          editedPartyId: 'pty_1',
          editedIssueDateIso: '2026-12-15',
          verifiedFieldKeys: expect.arrayContaining(['totalAmountRial']),
        })
      );
    });
  });

  it('renders ProductCatalogView, drills into Product Detail with supplier links, and renders PartiesView dossiers & activities', async () => {
    const workspace = buildSampleWorkspace();
    const supplier: Party = {
      id: 'pty_sup_1',
      businessId: 'biz_test',
      name: 'تأمین طب سپهر',
      type: 'supplier',
      phone: '02188990011',
      creditLimitRial: 0,
      suppliedCategories: ['دستکش'],
      suppliedBrands: ['حریر'],
      createdAt: '2026-12-01',
    };
    workspace.parties.push(supplier);
    workspace.products[0].brand = 'حریر';
    workspace.products[0].category = 'دستکش';
    workspace.products[0].wholesalePriceRial = tomanToRial(310_000);
    workspace.products[0].technicalSpecs = [{ key: 'جنس', value: 'نیتریل بدون پودر' }];

    const onEditProduct = vi.fn();
    const onOpenSupplierDossier = vi.fn();

    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <ProductCatalogView
          workspace={workspace}
          searchQuery=""
          onOrderRestock={vi.fn()}
          onAddProduct={vi.fn()}
          onEditProduct={onEditProduct}
          onAdjustStock={vi.fn().mockResolvedValue(undefined)}
          onGenerateLowStockDraft={vi.fn().mockResolvedValue(undefined)}
          onSaveSupplierLink={vi.fn().mockResolvedValue(undefined)}
          onDeleteSupplierLink={vi.fn().mockResolvedValue(undefined)}
          onOpenSupplierDossier={onOpenSupplierDossier}
        />
      </I18nContext.Provider>
    );

    // Drill into product detail
    fireEvent.click(screen.getByRole('button', { name: 'جزئیات کالا' }));
    expect(screen.getByText('سطوح قیمت‌گذاری و تحلیل سود ناخالص')).toBeTruthy();
    expect(screen.getByText('نیتریل بدون پودر')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ویرایش کامل کالا' }));
    expect(onEditProduct).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'تأمین طب سپهر' }));
    expect(onOpenSupplierDossier).toHaveBeenCalledWith('pty_sup_1');

    cleanup();

    const onLogActivity = vi.fn().mockResolvedValue(undefined);
    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <PartiesView
          parties={workspace.parties}
          invoices={workspace.invoices}
          checks={workspace.checks}
          journalEntries={workspace.journalEntries}
          messages={workspace.messages}
          paymentPromises={workspace.paymentPromises}
          products={workspace.products}
          productSuppliers={workspace.productSuppliers}
          partyActivities={workspace.partyActivities}
          searchQuery=""
          onInspectTrace={vi.fn()}
          onOpenNewParty={vi.fn()}
          onEditParty={vi.fn()}
          onOpenSettlement={vi.fn()}
          onSendMessage={vi.fn().mockResolvedValue(undefined)}
          onLogActivity={onLogActivity}
        />
      </I18nContext.Provider>
    );

    expect(screen.getByText('کالاهای پرمصرف این مشتری:')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /تعاملات/ }));
    expect(screen.getByText(/پیگیری سفارش ماهانه دستکش/)).toBeTruthy();

    // Switch to supplier dossier
    fireEvent.click(screen.getByRole('button', { name: 'تأمین‌کنندگان' }));
    expect(screen.getByText('پرونده تأمین‌کننده و عملکرد تأمین')).toBeTruthy();
  });
});

