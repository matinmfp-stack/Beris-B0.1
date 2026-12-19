import type { Express } from 'express';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import type {
  PartyActivityType,
  PartyType,
  ProductTechnicalSpec,
  ProductVariant,
} from '../../src/engine/types.ts';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth.ts';
import { appendAuditLog, db } from '../db.ts';
import { assertExpectedVersion, validateBase64Image, VersionConflictError } from '../middleware/security.ts';

function sanitizeStringArray(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => String(item ?? '').trim())
    .filter((s) => s.length > 0)
    .slice(0, 40);
}

function sanitizeTechnicalSpecs(input: unknown): ProductTechnicalSpec[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      const obj = (item ?? {}) as Record<string, unknown>;
      return {
        key: String(obj.key ?? '').trim().slice(0, 80),
        value: String(obj.value ?? '').trim().slice(0, 180),
      };
    })
    .filter((s) => s.key.length > 0 && s.value.length > 0)
    .slice(0, 30);
}

function sanitizeVariants(input: unknown): ProductVariant[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item, idx) => {
      const obj = (item ?? {}) as Record<string, unknown>;
      return {
        id: String(obj.id || `var_${idx + 1}`).trim(),
        label: String(obj.label ?? '').trim().slice(0, 100),
        sku: obj.sku ? String(obj.sku).trim().slice(0, 60) : undefined,
        size: obj.size ? String(obj.size).trim().slice(0, 40) : undefined,
        color: obj.color ? String(obj.color).trim().slice(0, 40) : undefined,
        priceRial:
          obj.priceRial !== undefined && Number.isSafeInteger(Number(obj.priceRial)) && Number(obj.priceRial) >= 0
            ? Number(obj.priceRial)
            : undefined,
      };
    })
    .filter((v) => v.label.length > 0)
    .slice(0, 40);
}

export function validateOptionalImageDataUrl(imageDataUrl: unknown): string | null | undefined {
  if (imageDataUrl === undefined) return undefined;
  if (imageDataUrl === null || imageDataUrl === '') return null;
  if (typeof imageDataUrl !== 'string') {
    throw new Error('فرمت تصویر کالا نامعتبر است.');
  }
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  if (!match) {
    throw new Error('تصویر کالا باید با فرمت استاندارد JPG، PNG یا WebP بارگذاری شود.');
  }
  const checked = validateBase64Image(imageDataUrl, match[1]);
  return `data:${checked.mimeType};base64,${checked.cleanBase64}`;
}

export function registerMasterDataRoutes(app: Express): void {
  // 1. Update Full Product Catalog Item
  app.put(
    '/api/products/:id',
    requireAuth,
    requireRole(['owner', 'accountant', 'warehouse', 'buyer']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const existing = db
        .prepare('SELECT * FROM products WHERE id = ? AND business_id = ?')
        .get(String(req.params.id), s.businessId) as Record<string, unknown> | undefined;

      if (!existing) {
        res.status(404).json({ error: 'کالای مورد نظر یافت نشد.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        assertExpectedVersion(
          body.expectedVersion !== undefined ? Number(body.expectedVersion) : undefined,
          Number(existing.version ?? 1),
          existing
        );
      } catch (err) {
        if (err instanceof VersionConflictError) {
          res.status(409).json({
            error: err.message,
            serverVersion: err.serverVersion,
            serverRecord: err.serverRecord,
          });
          return;
        }
        throw err;
      }

      const name = body.name !== undefined ? String(body.name).trim() : String(existing.name);
      if (name.length < 2) {
        res.status(400).json({ error: 'نام کالا الزامی است.' });
        return;
      }

      const numInt = (val: unknown, fallback: number | null): number | null => {
        if (val === undefined) return fallback;
        if (val === null || val === '') return null;
        const n = Number(val);
        if (!Number.isSafeInteger(n) || n < 0) {
          throw new Error('مقادیر عددی قیمت، موجودی و ضرایب باید عدد صحیح نامنفی باشند.');
        }
        return n;
      };

      let validatedImage: string | null | undefined;
      try {
        validatedImage = validateOptionalImageDataUrl(body.imageDataUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تصویر نامعتبر است.' });
        return;
      }

      let salePrice: number;
      let costPrice: number;
      let minThr: number;
      let wholesalePrice: number | null;
      let institutionalPrice: number | null;
      let vipPrice: number | null;
      let safetyStock: number | null;
      let reorderPoint: number | null;
      let leadTimeDays: number | null;
      let unitsPerBox: number | null;
      let boxesPerCarton: number | null;

      try {
        salePrice = numInt(body.unitPriceRial, Number(existing.unit_price_rial)) ?? 0;
        costPrice = numInt(body.costPriceRial, Number(existing.cost_price_rial)) ?? 0;
        minThr = numInt(body.minStockThreshold, Number(existing.min_stock_threshold)) ?? 0;
        wholesalePrice = numInt(body.wholesalePriceRial, (existing.wholesale_price_rial as number | null) ?? null);
        institutionalPrice = numInt(
          body.institutionalPriceRial,
          (existing.institutional_price_rial as number | null) ?? null
        );
        vipPrice = numInt(body.vipPriceRial, (existing.vip_price_rial as number | null) ?? null);
        safetyStock = numInt(body.safetyStock, (existing.safety_stock as number | null) ?? null);
        reorderPoint = numInt(body.reorderPoint, (existing.reorder_point as number | null) ?? minThr);
        leadTimeDays = numInt(body.leadTimeDays, (existing.lead_time_days as number | null) ?? 3);
        unitsPerBox = numInt(body.unitsPerBox, (existing.units_per_box as number | null) ?? null);
        boxesPerCarton = numInt(body.boxesPerCarton, (existing.boxes_per_carton as number | null) ?? null);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'مقدار عددی نامعتبر' });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextVersion = Number(existing.version ?? 1) + 1;
      const sku = body.sku !== undefined ? String(body.sku).trim() || String(existing.sku) : String(existing.sku);
      const unit = body.unit !== undefined ? String(body.unit).trim() || 'عدد' : String(existing.unit);

      const techSpecsJson =
        body.technicalSpecs !== undefined
          ? JSON.stringify(sanitizeTechnicalSpecs(body.technicalSpecs))
          : (existing.technical_specs_json as string | null);
      const variantsJson =
        body.variants !== undefined
          ? JSON.stringify(sanitizeVariants(body.variants))
          : (existing.variants_json as string | null);
      const similarJson =
        body.similarProductIds !== undefined
          ? JSON.stringify(sanitizeStringArray(body.similarProductIds).filter((pid) => pid !== String(existing.id)))
          : (existing.similar_product_ids_json as string | null);
      const substituteJson =
        body.substituteProductIds !== undefined
          ? JSON.stringify(sanitizeStringArray(body.substituteProductIds).filter((pid) => pid !== String(existing.id)))
          : (existing.substitute_product_ids_json as string | null);

      db.prepare(
        `UPDATE products SET
          sku = ?, barcode = ?, name = ?, unit = ?, purchase_unit = ?, sale_unit = ?,
          units_per_box = ?, boxes_per_carton = ?, packaging_type = ?,
          unit_price_rial = ?, wholesale_price_rial = ?, institutional_price_rial = ?, vip_price_rial = ?, cost_price_rial = ?,
          min_stock_threshold = ?, safety_stock = ?, reorder_point = ?, lead_time_days = ?,
          brand = ?, model = ?, size_spec = ?, color_spec = ?, category = ?, sub_category = ?,
          technical_specs_json = ?, storage_condition = ?, storage_location = ?,
          image_data_url = ?, variants_json = ?, similar_product_ids_json = ?, substitute_product_ids_json = ?,
          track_batches = ?, version = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`
      ).run(
        sku,
        body.barcode !== undefined ? String(body.barcode || '').trim() || null : (existing.barcode as string | null),
        name,
        unit,
        body.purchaseUnit !== undefined
          ? String(body.purchaseUnit || '').trim() || null
          : (existing.purchase_unit as string | null),
        body.saleUnit !== undefined ? String(body.saleUnit || '').trim() || null : (existing.sale_unit as string | null),
        unitsPerBox,
        boxesPerCarton,
        body.packagingType !== undefined
          ? String(body.packagingType || '').trim() || null
          : (existing.packaging_type as string | null),
        salePrice,
        wholesalePrice,
        institutionalPrice,
        vipPrice,
        costPrice,
        minThr,
        safetyStock,
        reorderPoint,
        leadTimeDays,
        body.brand !== undefined ? String(body.brand || '').trim() || null : (existing.brand as string | null),
        body.model !== undefined ? String(body.model || '').trim() || null : (existing.model as string | null),
        body.sizeSpec !== undefined ? String(body.sizeSpec || '').trim() || null : (existing.size_spec as string | null),
        body.colorSpec !== undefined ? String(body.colorSpec || '').trim() || null : (existing.color_spec as string | null),
        body.category !== undefined ? String(body.category || '').trim() || null : (existing.category as string | null),
        body.subCategory !== undefined
          ? String(body.subCategory || '').trim() || null
          : (existing.sub_category as string | null),
        techSpecsJson,
        body.storageCondition !== undefined
          ? String(body.storageCondition || '').trim() || null
          : (existing.storage_condition as string | null),
        body.storageLocation !== undefined
          ? String(body.storageLocation || '').trim() || null
          : (existing.storage_location as string | null),
        validatedImage !== undefined ? validatedImage : (existing.image_data_url as string | null),
        variantsJson,
        similarJson,
        substituteJson,
        body.trackBatches !== undefined ? (body.trackBatches ? 1 : 0) : Number(existing.track_batches ?? 0),
        nextVersion,
        nowIso,
        String(existing.id),
        s.businessId
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ویرایش اطلاعات کاتالوگ کالا',
        targetType: 'product',
        targetId: String(existing.id),
        summary: `مشخصات کاتالوگ «${name}» (کد ${sku}) به‌روزرسانی شد`,
      });

      res.json({ ok: true, id: String(existing.id), version: nextVersion });
    }
  );

  // 2. Link / Update Supplier for Product
  app.post(
    '/api/products/:id/suppliers',
    requireAuth,
    requireRole(['owner', 'accountant', 'warehouse', 'buyer']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const product = db
        .prepare('SELECT id, name FROM products WHERE id = ? AND business_id = ?')
        .get(String(req.params.id), s.businessId) as { id: string; name: string } | undefined;
      if (!product) {
        res.status(404).json({ error: 'کالا یافت نشد.' });
        return;
      }

      const {
        supplierId,
        supplierSku = '',
        lastQuotedPriceRial = 0,
        minOrderQty = 1,
        leadTimeDays = 3,
        paymentTermsDays = 30,
        isPrimary = false,
        lastQuotedDateIso = todayIsoDate(),
        notes = '',
      } = req.body ?? {};

      const supplier = db
        .prepare('SELECT id, name, type FROM parties WHERE id = ? AND business_id = ?')
        .get(String(supplierId || ''), s.businessId) as { id: string; name: string; type: PartyType } | undefined;

      if (!supplier) {
        res.status(400).json({ error: 'تأمین‌کننده معتبر انتخاب نشده است.' });
        return;
      }

      const quotedPrice = Number(lastQuotedPriceRial);
      const moq = Math.max(1, Number(minOrderQty) || 1);
      const lead = Math.max(0, Number(leadTimeDays) || 0);
      const terms = Math.max(0, Number(paymentTermsDays) || 0);
      if (!Number.isSafeInteger(quotedPrice) || quotedPrice < 0) {
        res.status(400).json({ error: 'قیمت پیشنهادی تأمین‌کننده باید عدد صحیح نامنفی باشد.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (isPrimary) {
        db.prepare('UPDATE product_suppliers SET is_primary = 0 WHERE product_id = ? AND business_id = ?').run(
          product.id,
          s.businessId
        );
      }

      const existingLink = db
        .prepare('SELECT id FROM product_suppliers WHERE product_id = ? AND supplier_id = ? AND business_id = ?')
        .get(product.id, supplier.id, s.businessId) as { id: string } | undefined;

      if (existingLink) {
        db.prepare(
          `UPDATE product_suppliers SET
            supplier_name = ?, supplier_sku = ?, last_quoted_price_rial = ?, min_order_qty = ?,
            lead_time_days = ?, payment_terms_days = ?, is_primary = ?, last_quoted_date_iso = ?,
            notes = ?, updated_at = ?
          WHERE id = ? AND business_id = ?`
        ).run(
          supplier.name,
          String(supplierSku).trim() || null,
          quotedPrice,
          Math.trunc(moq),
          Math.trunc(lead),
          Math.trunc(terms),
          isPrimary ? 1 : 0,
          String(lastQuotedDateIso || todayIsoDate()),
          String(notes).trim() || null,
          nowIso,
          existingLink.id,
          s.businessId
        );
        res.json({ id: existingLink.id, updated: true });
        return;
      }

      const id = `ps_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      db.prepare(
        `INSERT INTO product_suppliers (
          id, business_id, product_id, supplier_id, supplier_name, supplier_sku,
          last_quoted_price_rial, min_order_qty, lead_time_days, payment_terms_days,
          is_primary, last_quoted_date_iso, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        s.businessId,
        product.id,
        supplier.id,
        supplier.name,
        String(supplierSku).trim() || null,
        quotedPrice,
        Math.trunc(moq),
        Math.trunc(lead),
        Math.trunc(terms),
        isPrimary ? 1 : 0,
        String(lastQuotedDateIso || todayIsoDate()),
        String(notes).trim() || null,
        nowIso
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'اتصال تأمین‌کننده به کالا',
        targetType: 'product',
        targetId: product.id,
        summary: `تأمین‌کننده «${supplier.name}» برای «${product.name}» ثبت شد`,
      });

      res.json({ id, updated: false });
    }
  );

  // 3. Remove Product Supplier Link
  app.delete(
    '/api/products/:id/suppliers/:linkId',
    requireAuth,
    requireRole(['owner', 'accountant', 'warehouse', 'buyer']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const result = db
        .prepare('DELETE FROM product_suppliers WHERE id = ? AND product_id = ? AND business_id = ?')
        .run(String(req.params.linkId), String(req.params.id), s.businessId);
      if (result.changes === 0) {
        res.status(404).json({ error: 'ارتباط تأمین‌کننده یافت نشد.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  // 4. Update Full Customer / Supplier Dossier
  app.put(
    '/api/parties/:id',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson', 'buyer']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const existing = db
        .prepare('SELECT * FROM parties WHERE id = ? AND business_id = ?')
        .get(String(req.params.id), s.businessId) as Record<string, unknown> | undefined;

      if (!existing) {
        res.status(404).json({ error: 'پرونده مشتری یا تأمین‌کننده یافت نشد.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        assertExpectedVersion(
          body.expectedVersion !== undefined ? Number(body.expectedVersion) : undefined,
          Number(existing.version ?? 1),
          existing
        );
      } catch (err) {
        if (err instanceof VersionConflictError) {
          res.status(409).json({
            error: err.message,
            serverVersion: err.serverVersion,
            serverRecord: err.serverRecord,
          });
          return;
        }
        throw err;
      }

      const name = body.name !== undefined ? String(body.name).trim() : String(existing.name);
      if (name.length < 2) {
        res.status(400).json({ error: 'نام طرف‌حساب الزامی است.' });
        return;
      }

      const creditLimit =
        body.creditLimitRial !== undefined
          ? Number(body.creditLimitRial)
          : Number(existing.credit_limit_rial ?? 0);
      if (!Number.isSafeInteger(creditLimit) || creditLimit < 0) {
        res.status(400).json({ error: 'سقف اعتبار باید عدد صحیح نامنفی باشد.' });
        return;
      }

      const discountBps =
        body.contractDiscountBps !== undefined
          ? Math.max(0, Math.min(5000, Math.trunc(Number(body.contractDiscountBps) || 0)))
          : Number(existing.contract_discount_bps ?? 0);

      const paymentTerms =
        body.paymentTermsDays !== undefined
          ? Math.max(0, Math.trunc(Number(body.paymentTermsDays) || 0))
          : Number(existing.payment_terms_days ?? 30);

      let assignedSalesName =
        body.assignedSalespersonName !== undefined
          ? String(body.assignedSalespersonName || '').trim() || null
          : (existing.assigned_salesperson_name as string | null);
      const assignedSalesId =
        body.assignedSalespersonId !== undefined
          ? String(body.assignedSalespersonId || '').trim() || null
          : (existing.assigned_salesperson_id as string | null);
      if (assignedSalesId && (!assignedSalesName || body.assignedSalespersonId !== undefined)) {
        const u = db
          .prepare('SELECT name FROM users WHERE id = ? AND business_id = ?')
          .get(assignedSalesId, s.businessId) as { name: string } | undefined;
        if (u) assignedSalesName = u.name;
      }

      const nowIso = new Date().toISOString();
      const nextVersion = Number(existing.version ?? 1) + 1;
      const partyType =
        body.type === 'supplier' || body.type === 'both' || body.type === 'customer'
          ? body.type
          : (existing.type as PartyType);

      db.prepare(
        `UPDATE parties SET
          name = ?, type = ?, phone = ?, secondary_phone = ?, contact_person = ?, email = ?,
          address = ?, city = ?, postal_code = ?, national_or_economic_id = ?,
          credit_limit_rial = ?, payment_terms_days = ?, organization_type = ?, customer_group = ?,
          pricing_tier = ?, contract_discount_bps = ?,
          assigned_salesperson_id = ?, assigned_salesperson_name = ?,
          supplied_categories_json = ?, supplied_brands_json = ?,
          last_contact_iso = ?, next_follow_up_iso = ?, follow_up_note = ?,
          notes = ?, version = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`
      ).run(
        name,
        partyType,
        body.phone !== undefined ? String(body.phone || '').trim() : String(existing.phone ?? ''),
        body.secondaryPhone !== undefined
          ? String(body.secondaryPhone || '').trim() || null
          : (existing.secondary_phone as string | null),
        body.contactPerson !== undefined
          ? String(body.contactPerson || '').trim() || null
          : (existing.contact_person as string | null),
        body.email !== undefined ? String(body.email || '').trim() || null : (existing.email as string | null),
        body.address !== undefined ? String(body.address || '').trim() || null : (existing.address as string | null),
        body.city !== undefined ? String(body.city || '').trim() || null : (existing.city as string | null),
        body.postalCode !== undefined
          ? String(body.postalCode || '').trim() || null
          : (existing.postal_code as string | null),
        body.nationalOrEconomicId !== undefined
          ? String(body.nationalOrEconomicId || '').trim()
          : String(existing.national_or_economic_id ?? ''),
        creditLimit,
        paymentTerms,
        body.organizationType !== undefined
          ? String(body.organizationType || 'retail')
          : String(existing.organization_type ?? 'retail'),
        body.customerGroup !== undefined
          ? String(body.customerGroup || '').trim() || null
          : (existing.customer_group as string | null),
        body.pricingTier !== undefined ? String(body.pricingTier || 'standard') : String(existing.pricing_tier ?? 'standard'),
        discountBps,
        assignedSalesId,
        assignedSalesName,
        body.suppliedCategories !== undefined
          ? JSON.stringify(sanitizeStringArray(body.suppliedCategories))
          : (existing.supplied_categories_json as string | null),
        body.suppliedBrands !== undefined
          ? JSON.stringify(sanitizeStringArray(body.suppliedBrands))
          : (existing.supplied_brands_json as string | null),
        body.lastContactIso !== undefined
          ? String(body.lastContactIso || '').trim() || null
          : (existing.last_contact_iso as string | null),
        body.nextFollowUpIso !== undefined
          ? String(body.nextFollowUpIso || '').trim() || null
          : (existing.next_follow_up_iso as string | null),
        body.followUpNote !== undefined
          ? String(body.followUpNote || '').trim() || null
          : (existing.follow_up_note as string | null),
        body.notes !== undefined ? String(body.notes || '').trim() : String(existing.notes ?? ''),
        nextVersion,
        nowIso,
        String(existing.id),
        s.businessId
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ویرایش پرونده طرف‌حساب',
        targetType: 'party',
        targetId: String(existing.id),
        summary: `اطلاعات پرونده «${name}» به‌روزرسانی شد`,
      });

      res.json({ ok: true, id: String(existing.id), version: nextVersion });
    }
  );

  // 5. Log Customer / Supplier Activity (Call, Visit, Complaint, Buyer Note, Follow-up)
  app.post(
    '/api/parties/:id/activities',
    requireAuth,
    requireRole(['owner', 'accountant', 'salesperson', 'buyer']),
    (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const party = db
        .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
        .get(String(req.params.id), s.businessId) as { id: string; name: string } | undefined;
      if (!party) {
        res.status(404).json({ error: 'طرف‌حساب یافت نشد.' });
        return;
      }

      const {
        activityType = 'call',
        title,
        notes = '',
        dateIso = todayIsoDate(),
        nextFollowUpIso = '',
      } = req.body ?? {};

      const validTypes = new Set<PartyActivityType>([
        'call',
        'visit',
        'complaint',
        'return_note',
        'buyer_note',
        'follow_up',
      ]);
      const cleanType: PartyActivityType = validTypes.has(activityType) ? activityType : 'call';
      if (!title || String(title).trim().length < 2) {
        res.status(400).json({ error: 'عنوان فعالیت یا یادداشت الزامی است.' });
        return;
      }

      const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();
      const cleanDate = String(dateIso || todayIsoDate());
      const cleanNext = String(nextFollowUpIso || '').trim() || null;

      db.prepare(
        `INSERT INTO party_activities (id, business_id, party_id, activity_type, title, notes, date_iso, next_follow_up_iso, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        s.businessId,
        party.id,
        cleanType,
        String(title).trim(),
        String(notes).trim() || null,
        cleanDate,
        cleanNext,
        s.name,
        nowIso
      );

      db.prepare(
        `UPDATE parties SET
          last_contact_iso = ?,
          next_follow_up_iso = COALESCE(?, next_follow_up_iso),
          follow_up_note = CASE WHEN ? IS NOT NULL THEN ? ELSE follow_up_note END,
          updated_at = ?
        WHERE id = ? AND business_id = ?`
      ).run(
        cleanDate,
        cleanNext,
        cleanNext,
        String(title).trim(),
        nowIso,
        party.id,
        s.businessId
      );

      appendAuditLog({
        businessId: s.businessId,
        userId: s.userId,
        userName: s.name,
        userRole: s.role,
        action: 'ثبت تعامل در پرونده طرف‌حساب',
        targetType: 'party',
        targetId: party.id,
        summary: `${party.name}: ${String(title).trim()}`,
      });

      res.json({ id });
    }
  );
}
