import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../../../server/migrations.ts';
import { dispatchBusinessMessage, isSupportedMessagingChannel } from '../../../server/messaging/providers.ts';
import { validateBase64Audio } from '../../../server/middleware/security.ts';
import {
  computeBalanceSheet,
  computeInvoiceTotals,
  computePartyBalances,
  computeProfitAndLoss,
  computeTrialBalance,
  createReversalJournal,
  generateJournalForInvoice,
} from '../accounting.ts';
import { tomanToRial } from '../money.ts';
import type { InvoiceRecord, JournalEntry, Party, Product } from '../types.ts';

describe('E2E business workflows (OCR queue -> invoice -> balance -> undo/reverse & shares/messaging)', () => {
  it('executes full OCR review approval -> journal posting -> balance update -> compensating reversal', () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);

    const bizId = 'biz_med_e2e';
    const partyId = 'pty_clinic_1';
    const productId = 'prd_gloves_1';
    const reviewId = 'rev_e2e_1';

    db.prepare(
      `INSERT INTO businesses (id, name, trade_segment, owner_name, settings_json, demo_unlocked, created_at)
       VALUES (?, 'تجهیزات پزشکی بریس', 'لوازم مصرفی پزشکی', 'دکتر حسینی', '{}', 1, '2026-12-15')`
    ).run(bizId);

    db.prepare(
      `INSERT INTO parties (id, business_id, name, type, phone, credit_limit_rial, created_at)
       VALUES (?, ?, 'کلینیک مهر', 'customer', '09123334455', 0, '2026-12-15')`
    ).run(partyId, bizId);

    db.prepare(
      `INSERT INTO products (id, business_id, sku, name, unit, unit_price_rial, cost_price_rial, stock_qty, min_stock_threshold)
       VALUES (?, ?, 'MED-101', 'دستکش جراحی استریل', 'جعبه', ?, ?, 50, 10)`
    ).run(productId, bizId, tomanToRial(500_000), tomanToRial(350_000));

    // 1. Insert pending review queue item
    const reviewPayload = {
      id: reviewId,
      businessId: bizId,
      kind: 'invoice_photo',
      title: 'فاکتور خرید کلینیک مهر',
      invoiceType: 'sale' as const,
      partyId,
      partyName: 'کلینیک مهر',
      issueDateIso: '2026-12-15',
      dueDateIso: '2026-12-30',
      lines: [
        {
          productId,
          description: 'دستکش جراحی استریل',
          qty: 6,
          unit: 'جعبه',
          unitPriceRial: tomanToRial(500_000),
          confidence: 0.91,
        },
      ],
      status: 'pending',
      createdAt: '2026-12-15T08:00:00.000Z',
      providerName: 'Gemini 4 Hydrogen',
    };

    db.prepare(
      `INSERT INTO review_queue (id, business_id, kind, title, image_data_url, data_json, status, created_at, provider_name)
       VALUES (?, ?, 'invoice_photo', ?, NULL, ?, 'pending', ?, 'Gemini 4 Hydrogen')`
    ).run(reviewId, bizId, reviewPayload.title, JSON.stringify(reviewPayload), reviewPayload.createdAt);

    // 2. Resolve & approve OCR review item -> deterministic compute + confirmed invoice + journal
    const invId = 'inv_e2e_1';
    const computed = computeInvoiceTotals(
      {
        type: 'sale',
        partyId,
        issueDateIso: reviewPayload.issueDateIso,
        dueDateIso: reviewPayload.dueDateIso,
        lines: reviewPayload.lines,
      },
      invId
    );
    expect(computed.grandTotalRial).toBe(tomanToRial(3_000_000));

    const invoice: InvoiceRecord = {
      id: invId,
      businessId: bizId,
      number: 'F-1001',
      type: 'sale',
      status: 'confirmed',
      partyId,
      partyName: 'کلینیک مهر',
      issueDateIso: reviewPayload.issueDateIso,
      dueDateIso: reviewPayload.dueDateIso,
      createdBy: 'usr_owner',
      createdAt: '2026-12-15T08:10:00.000Z',
      confirmedAt: '2026-12-15T08:10:00.000Z',
      ...computed,
    };

    db.prepare(
      `INSERT INTO invoices (id, business_id, number, type, status, party_id, party_name, issue_date_iso, due_date_iso, data_json, created_by, created_at, confirmed_at)
       VALUES (?, ?, ?, 'sale', 'confirmed', ?, ?, ?, ?, ?, 'usr_owner', ?, ?)`
    ).run(
      invoice.id,
      bizId,
      invoice.number,
      partyId,
      invoice.partyName,
      invoice.issueDateIso,
      invoice.dueDateIso,
      JSON.stringify(invoice),
      invoice.createdAt,
      invoice.confirmedAt!
    );

    const journal = generateJournalForInvoice(invoice, '2026-12-15T08:10:00.000Z');
    db.prepare(
      `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
    ).run(
      journal.id,
      bizId,
      journal.dateIso,
      journal.referenceType,
      journal.referenceId,
      journal.description,
      JSON.stringify(journal.lines),
      journal.createdBy,
      journal.createdAt
    );

    db.prepare("UPDATE review_queue SET status = 'approved' WHERE id = ? AND business_id = ?").run(reviewId, bizId);

    const parties: Party[] = [
      {
        id: partyId,
        businessId: bizId,
        name: 'کلینیک مهر',
        type: 'customer',
        phone: '09123334455',
        creditLimitRial: 0,
        createdAt: '2026-12-15',
      },
    ];
    const journalsAfterConfirm: JournalEntry[] = [journal];
    const balancesAfterConfirm = computePartyBalances(parties, [invoice], [], journalsAfterConfirm, '2026-12-15');
    expect(balancesAfterConfirm[0].netReceivableRial).toBe(tomanToRial(3_000_000));

    // 3. Reverse / Undo the confirmed invoice -> compensating entry restores balance cleanly
    const reversal = createReversalJournal(journal, 'برگردان تستی', 'usr_owner', '2026-12-15', '2026-12-15T08:20:00.000Z');
    db.prepare(
      `INSERT INTO journal_entries (id, business_id, date_iso, reference_type, reference_id, description, lines_json, created_by, created_at, is_reversal, reverses_entry_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      reversal.id,
      bizId,
      reversal.dateIso,
      reversal.referenceType,
      reversal.referenceId,
      reversal.description,
      JSON.stringify(reversal.lines),
      reversal.createdBy,
      reversal.createdAt,
      journal.id
    );
    const reversedInvoice: InvoiceRecord = { ...invoice, status: 'reversed', reversedByEntryId: reversal.id };
    db.prepare("UPDATE invoices SET status = 'reversed', data_json = ?, reversed_by_entry_id = ? WHERE id = ?").run(
      JSON.stringify(reversedInvoice),
      reversal.id,
      invoice.id
    );

    const allJournals = [journal, reversal];
    const balancesAfterUndo = computePartyBalances(parties, [reversedInvoice], [], allJournals, '2026-12-15');
    expect(balancesAfterUndo[0].netReceivableRial).toBe(0);

    const tb = computeTrialBalance(allJournals);
    const sumDebit = tb.reduce((s, r) => s + r.debitTotalRial, 0);
    const sumCredit = tb.reduce((s, r) => s + r.creditTotalRial, 0);
    expect(sumDebit).toBe(sumCredit);
    expect(computeProfitAndLoss(allJournals).netSalesRial).toBe(0);

    const products: Product[] = [
      {
        id: productId,
        businessId: bizId,
        sku: 'MED-101',
        name: 'دستکش جراحی استریل',
        unit: 'جعبه',
        unitPriceRial: tomanToRial(500_000),
        costPriceRial: tomanToRial(350_000),
        stockQty: 50,
        minStockThreshold: 10,
      },
    ];
    expect(computeBalanceSheet(allJournals, products, '2026-12-15').balanced).toBe(true);
  });

  it('supports SMS, Bale, and Eitaa providers while strictly rejecting WhatsApp', async () => {
    expect(isSupportedMessagingChannel('sms')).toBe(true);
    expect(isSupportedMessagingChannel('bale')).toBe(true);
    expect(isSupportedMessagingChannel('eitaa')).toBe(true);
    expect(isSupportedMessagingChannel('whatsapp')).toBe(false);

    const smsRes = await dispatchBusinessMessage({
      channel: 'sms',
      recipientPhone: '09121234567',
      partyName: 'داروخانه سینا',
      body: 'یادآوری سررسید چک',
    });
    expect(smsRes.accepted).toBe(true);
    expect(smsRes.channel).toBe('sms');

    const eitaaRes = await dispatchBusinessMessage({
      channel: 'eitaa',
      recipientPhone: '09121234567',
      partyName: 'داروخانه سینا',
      body: 'یادآوری فاکتور',
    });
    expect(eitaaRes.accepted).toBe(true);
    expect(eitaaRes.providerName).toContain('ایتا');
  });

  it('validates base64 audio payloads and manages accountant_shares expiry/revocation', () => {
    const sampleAudio = Buffer.from('RIFFdemoaudio').toString('base64');
    const valid = validateBase64Audio(sampleAudio, 'audio/webm;codecs=opus');
    expect(valid.mimeType).toBe('audio/webm');
    expect(() => validateBase64Audio(sampleAudio, 'audio/flac')).toThrow();
    expect(() => validateBase64Audio('invalid!@#', 'audio/mp4')).toThrow();

    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    db.prepare(
      `INSERT INTO accountant_shares (id, token, business_id, label, expires_at, revoked, created_by, created_at)
       VALUES ('shr_1', 'tok_abc123456789012345', 'biz_1', 'گزارش پاییز', '2026-12-30', 0, 'usr_1', '2026-12-15')`
    ).run();

    const row = db.prepare('SELECT * FROM accountant_shares WHERE token = ?').get('tok_abc123456789012345') as {
      revoked: number;
      expires_at: string;
    };
    expect(row.revoked).toBe(0);
    expect(row.expires_at).toBe('2026-12-30');

    db.prepare('UPDATE accountant_shares SET revoked = 1 WHERE id = ?').run('shr_1');
    const revokedRow = db.prepare('SELECT revoked FROM accountant_shares WHERE id = ?').get('shr_1') as { revoked: number };
    expect(revokedRow.revoked).toBe(1);
  });
});
