import type { DatabaseSync } from 'node:sqlite';
import { ensureAiAssistantConversationSchema } from './services/aiConversationService.ts';

interface Migration {
  id: number;
  name: string;
  run: (db: DatabaseSync) => void;
}

function tableHasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  if (!tableHasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: '001_initial_tables',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS businesses (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          trade_segment TEXT NOT NULL,
          owner_name TEXT NOT NULL,
          settings_json TEXT NOT NULL,
          demo_unlocked INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          name TEXT NOT NULL,
          phone_or_email TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(business_id, phone_or_email)
        );

        CREATE TABLE IF NOT EXISTS parties (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          phone TEXT NOT NULL,
          national_or_economic_id TEXT,
          credit_limit_rial INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          sku TEXT NOT NULL,
          name TEXT NOT NULL,
          unit TEXT NOT NULL,
          unit_price_rial INTEGER NOT NULL,
          cost_price_rial INTEGER NOT NULL,
          stock_qty INTEGER NOT NULL,
          min_stock_threshold INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS invoices (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          type TEXT NOT NULL,
          status TEXT NOT NULL,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          issue_date_iso TEXT NOT NULL,
          due_date_iso TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          confirmed_at TEXT,
          reversed_by_entry_id TEXT
        );

        CREATE TABLE IF NOT EXISTS checks (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          direction TEXT NOT NULL,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          sayad_id TEXT NOT NULL,
          serial_number TEXT NOT NULL,
          bank_name TEXT NOT NULL,
          amount_rial INTEGER NOT NULL,
          issue_date_iso TEXT NOT NULL,
          due_date_iso TEXT NOT NULL,
          status TEXT NOT NULL,
          endorsed_to_party_id TEXT,
          endorsed_to_party_name TEXT,
          invoice_id TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS expenses (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          title TEXT NOT NULL,
          category TEXT NOT NULL,
          amount_rial INTEGER NOT NULL,
          payment_source TEXT NOT NULL,
          date_iso TEXT NOT NULL,
          status TEXT NOT NULL,
          notes TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS journal_entries (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          date_iso TEXT NOT NULL,
          reference_type TEXT NOT NULL,
          reference_id TEXT NOT NULL,
          description TEXT NOT NULL,
          lines_json TEXT NOT NULL,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          is_reversal INTEGER NOT NULL DEFAULT 0,
          reverses_entry_id TEXT
        );

        CREATE TABLE IF NOT EXISTS review_queue (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          image_data_url TEXT,
          data_json TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          provider_name TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          user_role TEXT NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          summary TEXT NOT NULL,
          timestamp_iso TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          party_id TEXT NOT NULL,
          channel TEXT NOT NULL,
          tone TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: 2,
    name: '002_version_and_extended_columns',
    run: (db) => {
      addColumnIfMissing(db, 'parties', 'organization_type', "TEXT NOT NULL DEFAULT 'retail'");
      addColumnIfMissing(db, 'parties', 'pricing_tier', "TEXT NOT NULL DEFAULT 'standard'");
      addColumnIfMissing(db, 'parties', 'contract_discount_bps', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'parties', 'version', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing(db, 'parties', 'updated_at', 'TEXT');

      addColumnIfMissing(db, 'products', 'brand', 'TEXT');
      addColumnIfMissing(db, 'products', 'category', 'TEXT');
      addColumnIfMissing(db, 'products', 'storage_condition', 'TEXT');
      addColumnIfMissing(db, 'products', 'reorder_point', 'INTEGER');
      addColumnIfMissing(db, 'products', 'variants_json', 'TEXT');
      addColumnIfMissing(db, 'products', 'track_batches', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'products', 'version', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing(db, 'products', 'updated_at', 'TEXT');

      addColumnIfMissing(db, 'invoices', 'doc_kind', "TEXT NOT NULL DEFAULT 'invoice'");
      addColumnIfMissing(db, 'invoices', 'version', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing(db, 'invoices', 'updated_at', 'TEXT');

      addColumnIfMissing(db, 'checks', 'version', 'INTEGER NOT NULL DEFAULT 1');
    },
  },
  {
    id: 3,
    name: '003_warehouses_batches_movements_contracts',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS warehouses (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          name TEXT NOT NULL,
          code TEXT NOT NULL,
          location TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS product_batches (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          lot_number TEXT NOT NULL,
          mfg_date_iso TEXT NOT NULL,
          expiry_date_iso TEXT NOT NULL,
          qty_on_hand INTEGER NOT NULL,
          cost_price_rial INTEGER NOT NULL,
          supplier_id TEXT,
          recall_status TEXT NOT NULL DEFAULT 'active',
          recall_notes TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS inventory_movements (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          batch_id TEXT,
          movement_type TEXT NOT NULL,
          qty_delta INTEGER NOT NULL,
          unit_cost_rial INTEGER NOT NULL,
          reference_type TEXT,
          reference_id TEXT,
          notes TEXT,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS institutional_contracts (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          title TEXT NOT NULL,
          discount_bps INTEGER NOT NULL DEFAULT 0,
          payment_terms_days INTEGER NOT NULL DEFAULT 30,
          start_date_iso TEXT NOT NULL,
          end_date_iso TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          notes TEXT,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: 4,
    name: '004_ai_memory_and_automations',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_memories (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          scope TEXT NOT NULL,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'user',
          created_by TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS automations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          title TEXT NOT NULL,
          prompt_text TEXT NOT NULL,
          trigger_type TEXT NOT NULL,
          action_summary TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_run_at TEXT,
          last_result_summary TEXT,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: 5,
    name: '005_hr_assets_and_promises',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS payment_promises (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          check_id TEXT,
          promised_date_iso TEXT NOT NULL,
          amount_rial INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          notes TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS employees (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          full_name TEXT NOT NULL,
          role_title TEXT NOT NULL,
          phone TEXT NOT NULL,
          base_salary_rial INTEGER NOT NULL,
          advances_rial INTEGER NOT NULL DEFAULT 0,
          hire_date_iso TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS fixed_assets (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          asset_code TEXT NOT NULL,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          purchase_date_iso TEXT NOT NULL,
          purchase_cost_rial INTEGER NOT NULL,
          useful_life_months INTEGER NOT NULL,
          salvage_value_rial INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'active',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS loans_obligations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          lender_name TEXT NOT NULL,
          principal_rial INTEGER NOT NULL,
          monthly_installment_rial INTEGER NOT NULL,
          remaining_installments INTEGER NOT NULL,
          next_due_date_iso TEXT NOT NULL,
          notes TEXT,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: 6,
    name: '006_accountant_shares',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS accountant_shares (
          id TEXT PRIMARY KEY,
          token TEXT UNIQUE NOT NULL,
          business_id TEXT NOT NULL,
          label TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: 7,
    name: '007_catalog_and_party_master',
    run: (db) => {
      // Extended Medical Product Catalog columns
      addColumnIfMissing(db, 'products', 'barcode', 'TEXT');
      addColumnIfMissing(db, 'products', 'purchase_unit', 'TEXT');
      addColumnIfMissing(db, 'products', 'sale_unit', 'TEXT');
      addColumnIfMissing(db, 'products', 'units_per_box', 'INTEGER');
      addColumnIfMissing(db, 'products', 'boxes_per_carton', 'INTEGER');
      addColumnIfMissing(db, 'products', 'packaging_type', 'TEXT');
      addColumnIfMissing(db, 'products', 'wholesale_price_rial', 'INTEGER');
      addColumnIfMissing(db, 'products', 'institutional_price_rial', 'INTEGER');
      addColumnIfMissing(db, 'products', 'vip_price_rial', 'INTEGER');
      addColumnIfMissing(db, 'products', 'safety_stock', 'INTEGER');
      addColumnIfMissing(db, 'products', 'lead_time_days', 'INTEGER');
      addColumnIfMissing(db, 'products', 'model', 'TEXT');
      addColumnIfMissing(db, 'products', 'size_spec', 'TEXT');
      addColumnIfMissing(db, 'products', 'color_spec', 'TEXT');
      addColumnIfMissing(db, 'products', 'sub_category', 'TEXT');
      addColumnIfMissing(db, 'products', 'technical_specs_json', 'TEXT');
      addColumnIfMissing(db, 'products', 'storage_location', 'TEXT');
      addColumnIfMissing(db, 'products', 'image_data_url', 'TEXT');
      addColumnIfMissing(db, 'products', 'similar_product_ids_json', 'TEXT');
      addColumnIfMissing(db, 'products', 'substitute_product_ids_json', 'TEXT');

      // Extended Customer & Supplier Dossier columns
      addColumnIfMissing(db, 'parties', 'secondary_phone', 'TEXT');
      addColumnIfMissing(db, 'parties', 'contact_person', 'TEXT');
      addColumnIfMissing(db, 'parties', 'email', 'TEXT');
      addColumnIfMissing(db, 'parties', 'address', 'TEXT');
      addColumnIfMissing(db, 'parties', 'city', 'TEXT');
      addColumnIfMissing(db, 'parties', 'postal_code', 'TEXT');
      addColumnIfMissing(db, 'parties', 'payment_terms_days', 'INTEGER DEFAULT 30');
      addColumnIfMissing(db, 'parties', 'customer_group', 'TEXT');
      addColumnIfMissing(db, 'parties', 'assigned_salesperson_id', 'TEXT');
      addColumnIfMissing(db, 'parties', 'assigned_salesperson_name', 'TEXT');
      addColumnIfMissing(db, 'parties', 'supplied_categories_json', 'TEXT');
      addColumnIfMissing(db, 'parties', 'supplied_brands_json', 'TEXT');
      addColumnIfMissing(db, 'parties', 'last_contact_iso', 'TEXT');
      addColumnIfMissing(db, 'parties', 'next_follow_up_iso', 'TEXT');
      addColumnIfMissing(db, 'parties', 'follow_up_note', 'TEXT');

      db.exec(`
        CREATE TABLE IF NOT EXISTS product_suppliers (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          supplier_id TEXT NOT NULL,
          supplier_name TEXT NOT NULL,
          supplier_sku TEXT,
          last_quoted_price_rial INTEGER NOT NULL DEFAULT 0,
          min_order_qty INTEGER NOT NULL DEFAULT 1,
          lead_time_days INTEGER NOT NULL DEFAULT 3,
          payment_terms_days INTEGER NOT NULL DEFAULT 30,
          is_primary INTEGER NOT NULL DEFAULT 0,
          last_quoted_date_iso TEXT NOT NULL,
          notes TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS party_activities (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          party_id TEXT NOT NULL,
          activity_type TEXT NOT NULL,
          title TEXT NOT NULL,
          notes TEXT,
          date_iso TEXT NOT NULL,
          next_follow_up_iso TEXT,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: 8,
    name: '008_phase0_valuation_security_idempotency',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS stock_valuation_layers (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          warehouse_id TEXT,
          batch_id TEXT,
          source_type TEXT NOT NULL,
          source_id TEXT,
          unit_cost_rial INTEGER NOT NULL,
          initial_qty INTEGER NOT NULL,
          remaining_qty INTEGER NOT NULL,
          acquired_date_iso TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_svl_biz_prod
          ON stock_valuation_layers(business_id, product_id, acquired_date_iso);

        CREATE TABLE IF NOT EXISTS idempotency_records (
          business_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          method TEXT NOT NULL,
          path TEXT NOT NULL,
          status_code INTEGER NOT NULL,
          response_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (business_id, idempotency_key, method, path)
        );

        CREATE TABLE IF NOT EXISTS user_sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          token_jti TEXT UNIQUE NOT NULL,
          device_label TEXT,
          ip_address TEXT,
          revoked_at TEXT,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_user_sessions_user
          ON user_sessions(user_id, business_id, revoked_at);

        CREATE TABLE IF NOT EXISTS rate_limit_hits (
          bucket_key TEXT NOT NULL,
          hit_ts INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket_ts
          ON rate_limit_hits(bucket_key, hit_ts);
      `);

      addColumnIfMissing(db, 'audit_logs', 'actor_type', "TEXT NOT NULL DEFAULT 'human'");
      addColumnIfMissing(db, 'audit_logs', 'before_json', 'TEXT');
      addColumnIfMissing(db, 'audit_logs', 'after_json', 'TEXT');
      addColumnIfMissing(db, 'audit_logs', 'request_id', 'TEXT');
      addColumnIfMissing(db, 'audit_logs', 'ip_address', 'TEXT');

      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
        BEFORE UPDATE ON audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'audit_logs is append-only');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
        BEFORE DELETE ON audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'audit_logs is append-only');
        END;
      `);

      // Seed opening valuation layers idempotently for existing products with positive stock
      const existingProducts = db
        .prepare('SELECT id, business_id, stock_qty, cost_price_rial FROM products WHERE stock_qty > 0')
        .all() as Array<{ id: string; business_id: string; stock_qty: number; cost_price_rial: number }>;

      const hasLayerStmt = db.prepare(
        'SELECT 1 FROM stock_valuation_layers WHERE business_id = ? AND product_id = ? LIMIT 1'
      );
      const insertLayerStmt = db.prepare(
        `INSERT OR IGNORE INTO stock_valuation_layers (
          id, business_id, product_id, warehouse_id, batch_id, source_type, source_id,
          unit_cost_rial, initial_qty, remaining_qty, acquired_date_iso, created_at
        ) VALUES (?, ?, ?, NULL, NULL, 'opening', 'migration_008', ?, ?, ?, ?, ?)`
      );
      const nowIso = new Date().toISOString();
      const todayDate = nowIso.slice(0, 10);

      for (const p of existingProducts) {
        const exists = hasLayerStmt.get(p.business_id, p.id);
        if (!exists) {
          insertLayerStmt.run(
            `svl_open_${p.id}`,
            p.business_id,
            p.id,
            Math.max(0, p.cost_price_rial),
            p.stock_qty,
            p.stock_qty,
            todayDate,
            nowIso
          );
        }
      }
    },
  },
  {
    id: 9,
    name: '009_policies_pods_payroll',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_policies (
          user_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          shift_json TEXT NOT NULL,
          approval_limit_rial INTEGER NOT NULL DEFAULT 2000000000,
          allowed_warehouse_ids_json TEXT NOT NULL DEFAULT '[]',
          allowed_customer_group_ids_json TEXT NOT NULL DEFAULT '[]',
          commission_rate_pct REAL,
          monthly_target_rial INTEGER,
          can_override_after_hours INTEGER NOT NULL DEFAULT 0,
          requires_second_approver_above_rial INTEGER,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (business_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS work_pods (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          name_fa TEXT NOT NULL,
          member_user_ids_json TEXT NOT NULL,
          allowed_kinds_json TEXT NOT NULL,
          auto_draft_for_target_role INTEGER NOT NULL DEFAULT 1,
          pinned_notes_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_work_pods_biz
          ON work_pods(business_id);

        CREATE TABLE IF NOT EXISTS pod_handoff_items (
          id TEXT PRIMARY KEY,
          pod_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title_fa TEXT NOT NULL,
          stage TEXT NOT NULL,
          created_by_user_id TEXT NOT NULL,
          assigned_to_user_id TEXT,
          amount_rial INTEGER,
          trace_json TEXT NOT NULL,
          low_confidence_fields_json TEXT NOT NULL DEFAULT '[]',
          created_at_jalali TEXT NOT NULL,
          updated_at_jalali TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pod_handoff_items_biz_pod
          ON pod_handoff_items(business_id, pod_id, updated_at);

        CREATE TABLE IF NOT EXISTS payroll_runs (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          period_jalali TEXT NOT NULL,
          status TEXT NOT NULL,
          policy_disclaimer_fa TEXT NOT NULL,
          lines_json TEXT NOT NULL,
          journal_entry_id TEXT,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_payroll_runs_biz
          ON payroll_runs(business_id, created_at);
      `);

      addColumnIfMissing(db, 'review_queue', 'verified_fields_json', 'TEXT');
    },
  },
  {
    id: 10,
    name: '010_work_center_tables',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS work_tasks (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          creator_id TEXT NOT NULL,
          creator_name TEXT NOT NULL,
          assignee_id TEXT,
          assignee_name TEXT,
          pod_id TEXT,
          related_entity_type TEXT,
          related_entity_id TEXT,
          related_doc_label TEXT,
          scope_warehouse_id TEXT,
          priority TEXT NOT NULL DEFAULT 'medium',
          sensitive INTEGER NOT NULL DEFAULT 0,
          due_date_iso TEXT,
          sla_due_iso TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          estimated_hours REAL,
          completed_at_iso TEXT,
          dependency_ids_json TEXT NOT NULL DEFAULT '[]',
          attachment_refs_json TEXT NOT NULL DEFAULT '[]',
          comments_json TEXT NOT NULL DEFAULT '[]',
          history_json TEXT NOT NULL DEFAULT '[]',
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_work_tasks_biz_status
          ON work_tasks(business_id, status, due_date_iso);
        CREATE INDEX IF NOT EXISTS idx_work_tasks_assignee
          ON work_tasks(business_id, assignee_id);

        CREATE TABLE IF NOT EXISTS work_notifications (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          user_id TEXT,
          category TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'info',
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          entity_type TEXT,
          entity_id TEXT,
          dedupe_key TEXT NOT NULL,
          is_read INTEGER NOT NULL DEFAULT 0,
          created_at_iso TEXT NOT NULL,
          read_at_iso TEXT,
          UNIQUE(business_id, dedupe_key)
        );
        CREATE INDEX IF NOT EXISTS idx_work_notifications_biz_user
          ON work_notifications(business_id, user_id, is_read, created_at_iso);

        CREATE TABLE IF NOT EXISTS ai_missions (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          agent_name TEXT NOT NULL,
          mission_type TEXT NOT NULL,
          title TEXT NOT NULL,
          goal TEXT NOT NULL,
          initiated_by_user_id TEXT NOT NULL,
          initiated_by_name TEXT NOT NULL,
          authorized_scope_json TEXT NOT NULL DEFAULT '{}',
          input_refs_json TEXT NOT NULL DEFAULT '[]',
          planned_actions_json TEXT NOT NULL DEFAULT '[]',
          executed_steps_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'queued',
          requires_approval INTEGER NOT NULL DEFAULT 0,
          output_refs_json TEXT NOT NULL DEFAULT '[]',
          error_details TEXT,
          retry_count INTEGER NOT NULL DEFAULT 0,
          ai_usage_json TEXT NOT NULL DEFAULT '{}',
          source_automation_id TEXT,
          started_at_iso TEXT NOT NULL,
          completed_at_iso TEXT,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_missions_biz_status
          ON ai_missions(business_id, status, updated_at_iso);
      `);

      addColumnIfMissing(db, 'pod_handoff_items', 'action_state', "TEXT NOT NULL DEFAULT 'sent'");
      addColumnIfMissing(db, 'pod_handoff_items', 'priority', "TEXT NOT NULL DEFAULT 'medium'");
      addColumnIfMissing(db, 'pod_handoff_items', 'due_date_iso', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'reason_text', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'context_note', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'related_task_id', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'related_entity_type', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'related_entity_id', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'status_history_json', "TEXT NOT NULL DEFAULT '[]'");
      addColumnIfMissing(db, 'pod_handoff_items', 'accepted_at_iso', 'TEXT');
      addColumnIfMissing(db, 'pod_handoff_items', 'completed_at_iso', 'TEXT');
    },
  },
  {
    id: 11,
    name: '011_security_hardening_and_handoff_state',
    run: (db) => {
      addColumnIfMissing(db, 'user_policies', 'can_access_payroll', 'INTEGER NOT NULL DEFAULT 0');

      db.exec('BEGIN');
      try {
        // Explicit payroll access default for admin and hr only; accountant requires explicit grant
        db.exec("UPDATE user_policies SET can_access_payroll = 1 WHERE role IN ('admin', 'hr')");

        // Backfill inconsistent handoff (stage, action_state) rows without destroying history
        const rows = db
          .prepare('SELECT id, stage, action_state, status_history_json FROM pod_handoff_items')
          .all() as Array<{
          id: string;
          stage: string;
          action_state: string;
          status_history_json: string | null;
        }>;
        const nowIso = new Date().toISOString();
        const updateStmt = db.prepare(
          'UPDATE pod_handoff_items SET action_state = ?, status_history_json = ? WHERE id = ?'
        );

        for (const row of rows) {
          let targetState: string | null = null;
          if (row.stage === 'needs_review' && row.action_state === 'sent') {
            targetState = 'returned';
          } else if (row.stage === 'posted' && row.action_state !== 'completed') {
            targetState = 'completed';
          } else if (
            row.stage === 'approved' &&
            !['accepted', 'in_progress', 'completed'].includes(row.action_state)
          ) {
            targetState = 'accepted';
          } else if (row.stage === 'disputed' && row.action_state !== 'rejected') {
            targetState = 'rejected';
          } else if (row.stage === 'reversed' && row.action_state !== 'cancelled') {
            targetState = 'cancelled';
          } else if (row.stage === 'draft' && row.action_state === 'sent') {
            targetState = 'draft';
          }

          if (targetState && targetState !== row.action_state) {
            let history: Array<Record<string, unknown>> = [];
            try {
              const parsed = JSON.parse(row.status_history_json || '[]');
              if (Array.isArray(parsed)) history = parsed;
            } catch {
              history = [];
            }
            history.push({
              atIso: nowIso,
              actorId: 'system_migration_011',
              actorName: 'همگام‌سازی سیستمی (Migration 011)',
              action: 'اصلاح ناسازگاری وضعیت تحویل کار',
              fromState: row.action_state,
              toState: targetState,
              reason: `Backfill based on stage='${row.stage}'`,
            });
            updateStmt.run(targetState, JSON.stringify(history), row.id);
          }
        }

        db.exec(`
          CREATE INDEX IF NOT EXISTS idx_work_tasks_creator
            ON work_tasks(business_id, creator_id);
          CREATE INDEX IF NOT EXISTS idx_ai_missions_initiator
            ON ai_missions(business_id, initiated_by_user_id);
        `);

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  },
  {
    id: 12,
    name: '012_ai_command_center_observability',
    run: (db) => {
      addColumnIfMissing(db, 'ai_missions', 'command_intent_json', 'TEXT');
      addColumnIfMissing(db, 'ai_missions', 'command_plan_json', 'TEXT');
      addColumnIfMissing(db, 'ai_missions', 'command_preview_json', 'TEXT');
      addColumnIfMissing(db, 'ai_missions', 'command_state', 'TEXT');
      addColumnIfMissing(db, 'ai_missions', 'latency_ms', 'INTEGER');

      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_command_metrics (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          mission_id TEXT,
          user_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          intent_kind TEXT,
          provider_mode TEXT NOT NULL,
          model_id TEXT,
          tool_id TEXT,
          status TEXT NOT NULL,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          injection_blocked INTEGER NOT NULL DEFAULT 0,
          approval_decision TEXT,
          error_code TEXT,
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_cmd_metrics_biz_time
          ON ai_command_metrics(business_id, created_at_iso DESC);
        CREATE INDEX IF NOT EXISTS idx_ai_cmd_metrics_mission
          ON ai_command_metrics(business_id, mission_id);
      `);
    },
  },
  {
    id: 13,
    name: '013_experience_os_onboarding_and_closing',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS business_onboarding_state (
          business_id TEXT PRIMARY KEY,
          completed_steps_json TEXT NOT NULL DEFAULT '[]',
          skipped_steps_json TEXT NOT NULL DEFAULT '[]',
          active_step_id TEXT,
          dismissed INTEGER NOT NULL DEFAULT 0,
          updated_by_user_id TEXT,
          updated_at_iso TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS daily_closing_logs (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          date_iso TEXT NOT NULL,
          note_text TEXT NOT NULL DEFAULT '',
          kept_risk_ids_json TEXT NOT NULL DEFAULT '[]',
          deferred_task_ids_json TEXT NOT NULL DEFAULT '[]',
          completed_task_ids_json TEXT NOT NULL DEFAULT '[]',
          summary_snapshot_json TEXT NOT NULL DEFAULT '{}',
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, user_id, date_iso)
        );

        CREATE INDEX IF NOT EXISTS idx_daily_closing_biz_date
          ON daily_closing_logs(business_id, date_iso DESC);
        CREATE INDEX IF NOT EXISTS idx_daily_closing_user_date
          ON daily_closing_logs(business_id, user_id, date_iso DESC);
      `);
    },
  },
  {
    id: 14,
    name: '014_enterprise_os_integrity_core',
    run: (db) => {
      // A8: Separate physical inventory states on products
      addColumnIfMissing(db, 'products', 'quarantined_qty', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'products', 'damaged_qty', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'products', 'reserved_qty', 'INTEGER NOT NULL DEFAULT 0');

      db.exec(`
        -- A2 / C1: Organizational Structure, Positions, Multi-Assignments & Temporary Delegations
        CREATE TABLE IF NOT EXISTS org_departments (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          name TEXT NOT NULL,
          code TEXT NOT NULL,
          parent_id TEXT,
          manager_user_id TEXT,
          active INTEGER NOT NULL DEFAULT 1,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_org_departments_biz
          ON org_departments(business_id, active);

        CREATE TABLE IF NOT EXISTS org_positions (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          department_id TEXT,
          title TEXT NOT NULL,
          code TEXT NOT NULL,
          permission_role TEXT NOT NULL,
          approval_limit_rial INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_org_positions_biz
          ON org_positions(business_id, department_id, active);

        CREATE TABLE IF NOT EXISTS position_assignments (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          employee_id TEXT,
          position_id TEXT NOT NULL,
          is_primary INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          effective_from_iso TEXT NOT NULL,
          effective_to_iso TEXT,
          assigned_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pos_assign_biz_user
          ON position_assignments(business_id, user_id, active);

        CREATE TABLE IF NOT EXISTS permission_delegations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          from_user_id TEXT NOT NULL,
          to_user_id TEXT NOT NULL,
          scope_role TEXT NOT NULL,
          max_amount_rial INTEGER NOT NULL DEFAULT 0,
          reason TEXT NOT NULL,
          starts_at_iso TEXT NOT NULL,
          ends_at_iso TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_delegations_biz_to
          ON permission_delegations(business_id, to_user_id, active);

        -- A4 / B1: Separate Procurement Lifecycle (PR -> PO -> GRN -> QC -> 3-Way Match)
        CREATE TABLE IF NOT EXISTS purchase_requisitions (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          requested_by_user_id TEXT NOT NULL,
          requested_by_name TEXT NOT NULL,
          department_id TEXT,
          needed_by_iso TEXT,
          status TEXT NOT NULL DEFAULT 'draft',
          lines_json TEXT NOT NULL,
          estimated_total_rial INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          approved_by_user_id TEXT,
          approved_at_iso TEXT,
          rejection_reason TEXT,
          converted_po_id TEXT,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_pr_biz_status
          ON purchase_requisitions(business_id, status, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS purchase_orders (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          requisition_id TEXT,
          supplier_id TEXT NOT NULL,
          supplier_name TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft',
          lines_json TEXT NOT NULL,
          total_amount_rial INTEGER NOT NULL DEFAULT 0,
          expected_date_iso TEXT,
          notes TEXT NOT NULL DEFAULT '',
          created_by_user_id TEXT NOT NULL,
          approved_by_user_id TEXT,
          approved_at_iso TEXT,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_po_biz_status
          ON purchase_orders(business_id, status, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS goods_receipt_notes (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          po_id TEXT,
          supplier_id TEXT NOT NULL,
          supplier_name TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          received_date_iso TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'posted',
          lines_json TEXT NOT NULL,
          total_received_value_rial INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          received_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_grn_biz_po
          ON goods_receipt_notes(business_id, po_id, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS quality_inspections (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          product_name TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          quarantined_qty INTEGER NOT NULL DEFAULT 0,
          accepted_qty INTEGER NOT NULL DEFAULT 0,
          damaged_qty INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          notes TEXT NOT NULL DEFAULT '',
          inspector_user_id TEXT,
          inspected_at_iso TEXT,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_qc_biz_status
          ON quality_inspections(business_id, status, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS three_way_match_records (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          po_id TEXT NOT NULL,
          grn_id TEXT NOT NULL,
          invoice_id TEXT NOT NULL,
          status TEXT NOT NULL,
          tolerance_bps INTEGER NOT NULL DEFAULT 100,
          discrepancy_json TEXT NOT NULL DEFAULT '[]',
          summary_json TEXT NOT NULL DEFAULT '{}',
          matched_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          UNIQUE(business_id, invoice_id)
        );
        CREATE INDEX IF NOT EXISTS idx_3wm_biz_po
          ON three_way_match_records(business_id, po_id, created_at_iso DESC);

        -- A6 / A7: Independent Financial Settlement Payments & Multi-Invoice Allocations
        CREATE TABLE IF NOT EXISTS settlement_payments (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          direction TEXT NOT NULL,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          date_iso TEXT NOT NULL,
          method TEXT NOT NULL,
          total_amount_rial INTEGER NOT NULL,
          allocated_amount_rial INTEGER NOT NULL DEFAULT 0,
          unallocated_amount_rial INTEGER NOT NULL DEFAULT 0,
          reference_number TEXT NOT NULL DEFAULT '',
          bank_account_label TEXT NOT NULL DEFAULT '',
          instruments_json TEXT NOT NULL DEFAULT '[]',
          journal_entry_id TEXT,
          status TEXT NOT NULL DEFAULT 'posted',
          reverses_payment_id TEXT,
          notes TEXT NOT NULL DEFAULT '',
          created_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_stl_pay_biz_party
          ON settlement_payments(business_id, party_id, status, date_iso DESC);

        CREATE TABLE IF NOT EXISTS settlement_allocations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          payment_id TEXT NOT NULL,
          invoice_id TEXT NOT NULL,
          allocated_amount_rial INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_stl_alloc_biz_inv
          ON settlement_allocations(business_id, invoice_id, status);
        CREATE INDEX IF NOT EXISTS idx_stl_alloc_biz_pay
          ON settlement_allocations(business_id, payment_id, status);
      `);
    },
  },
  {
    id: 15,
    name: '015_enterprise_os_full_operations',
    run: (db) => {
      db.exec(`
        -- A5 / B2: Sales Orders & Explicit Inventory Reservations
        CREATE TABLE IF NOT EXISTS sales_orders (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft',
          lines_json TEXT NOT NULL,
          total_amount_rial INTEGER NOT NULL DEFAULT 0,
          expected_delivery_iso TEXT,
          notes TEXT NOT NULL DEFAULT '',
          created_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_so_biz_status
          ON sales_orders(business_id, status, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS inventory_reservations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          sales_order_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          reserved_qty INTEGER NOT NULL,
          released_qty INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'active',
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_inv_res_biz_so
          ON inventory_reservations(business_id, sales_order_id, status);

        -- B4: Logistics & Delivery Orders
        CREATE TABLE IF NOT EXISTS delivery_orders (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          sales_order_id TEXT,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          driver_name TEXT NOT NULL DEFAULT '',
          vehicle_info TEXT NOT NULL DEFAULT '',
          route_label TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'picking',
          lines_json TEXT NOT NULL,
          transport_cost_rial INTEGER NOT NULL DEFAULT 0,
          dispatched_at_iso TEXT,
          delivered_at_iso TEXT,
          proof_of_delivery_note TEXT NOT NULL DEFAULT '',
          failure_reason TEXT NOT NULL DEFAULT '',
          created_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_delivery_biz_status
          ON delivery_orders(business_id, status, created_at_iso DESC);

        -- B5: Treasury, Bank Accounts & Multi-Signal Statement Reconciliation
        CREATE TABLE IF NOT EXISTS bank_accounts (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          label TEXT NOT NULL,
          account_type TEXT NOT NULL DEFAULT 'bank',
          bank_name TEXT NOT NULL DEFAULT '',
          iban_or_number TEXT NOT NULL DEFAULT '',
          opening_balance_rial INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bank_acc_biz
          ON bank_accounts(business_id, active);

        CREATE TABLE IF NOT EXISTS bank_statements (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          bank_account_id TEXT NOT NULL,
          tx_date_iso TEXT NOT NULL,
          direction TEXT NOT NULL,
          amount_rial INTEGER NOT NULL,
          reference_number TEXT NOT NULL DEFAULT '',
          counterparty_name TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'unmatched',
          matched_payment_id TEXT,
          match_score INTEGER NOT NULL DEFAULT 0,
          match_explanation_json TEXT NOT NULL DEFAULT '[]',
          reconciled_by_user_id TEXT,
          reconciled_at_iso TEXT,
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bank_stmt_biz_status
          ON bank_statements(business_id, status, tx_date_iso DESC);

        -- B9: Customer Support Tickets & Quarantine Return Authorizations
        CREATE TABLE IF NOT EXISTS support_tickets (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          party_id TEXT,
          party_name TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT 'complaint',
          priority TEXT NOT NULL DEFAULT 'medium',
          status TEXT NOT NULL DEFAULT 'open',
          subject TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          related_entity_type TEXT,
          related_entity_id TEXT,
          assigned_to_user_id TEXT,
          sla_due_iso TEXT,
          resolution_note TEXT NOT NULL DEFAULT '',
          created_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_tickets_biz_status
          ON support_tickets(business_id, status, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS customer_returns (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          number TEXT NOT NULL,
          original_invoice_id TEXT,
          party_id TEXT NOT NULL,
          party_name TEXT NOT NULL,
          warehouse_id TEXT NOT NULL,
          reason TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'quarantined',
          lines_json TEXT NOT NULL,
          total_return_rial INTEGER NOT NULL DEFAULT 0,
          created_by_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(business_id, number)
        );
        CREATE INDEX IF NOT EXISTS idx_cust_ret_biz_status
          ON customer_returns(business_id, status, created_at_iso DESC);

        -- B10: Unified Versioned Document Center
        CREATE TABLE IF NOT EXISTS enterprise_documents (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          title TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'general',
          access_scope TEXT NOT NULL DEFAULT 'internal',
          linked_entity_type TEXT,
          linked_entity_id TEXT,
          expires_at_iso TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          current_version INTEGER NOT NULL DEFAULT 1,
          version_history_json TEXT NOT NULL DEFAULT '[]',
          reference_url_or_code TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '',
          owner_user_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ent_docs_biz_cat
          ON enterprise_documents(business_id, category, status);
      `);
    },
  },
  {
    id: 16,
    name: '016_universal_import_staging_and_provenance',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS data_import_batches (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          created_by_user_id TEXT NOT NULL,
          source_name TEXT NOT NULL DEFAULT '',
          source_format TEXT NOT NULL DEFAULT 'normalized-json',
          source_hash TEXT NOT NULL,
          entity_kind TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'staged',
          total_rows INTEGER NOT NULL DEFAULT 0,
          ready_rows INTEGER NOT NULL DEFAULT 0,
          duplicate_rows INTEGER NOT NULL DEFAULT 0,
          invalid_rows INTEGER NOT NULL DEFAULT 0,
          imported_rows INTEGER NOT NULL DEFAULT 0,
          review_required_rows INTEGER NOT NULL DEFAULT 0,
          schema_version INTEGER NOT NULL DEFAULT 1,
          committed_by_user_id TEXT,
          committed_at_iso TEXT,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_import_batches_business_status
          ON data_import_batches(business_id, status, created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS data_import_rows (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          batch_id TEXT NOT NULL,
          row_index INTEGER NOT NULL,
          source_locator TEXT NOT NULL DEFAULT '',
          raw_json TEXT NOT NULL,
          normalized_json TEXT NOT NULL,
          status TEXT NOT NULL,
          warnings_json TEXT NOT NULL DEFAULT '[]',
          errors_json TEXT NOT NULL DEFAULT '[]',
          matched_entity_id TEXT,
          target_entity_id TEXT,
          confidence_json TEXT,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          UNIQUE(batch_id, row_index)
        );
        CREATE INDEX IF NOT EXISTS idx_import_rows_business_batch
          ON data_import_rows(business_id, batch_id, status, row_index);
      `);
    },
  },
  {
    id: 17,
    name: '017_per_user_notification_receipts',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS work_notification_reads (
          notification_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          is_read INTEGER NOT NULL DEFAULT 0,
          read_at_iso TEXT,
          created_at_iso TEXT NOT NULL,
          PRIMARY KEY(notification_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_notification_reads_business_user
          ON work_notification_reads(business_id, user_id, is_read, read_at_iso);
        -- Previous broadcast read state was shared and cannot be attributed safely.
        UPDATE work_notifications
          SET is_read = 0, read_at_iso = NULL
          WHERE user_id IS NULL;
      `);
    },
  },
  {
    id: 18,
    name: '018_sales_order_invoice_link',
    run: (db) => {
      addColumnIfMissing(db, 'invoices', 'sales_order_id', 'TEXT');
      addColumnIfMissing(db, 'delivery_orders', 'customer_return_id', 'TEXT');
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_unique_sales_order
          ON invoices(business_id, sales_order_id)
          WHERE sales_order_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_delivery_sales_order_status
          ON delivery_orders(business_id, sales_order_id, status);
      `);
    },
  },
  {
    id: 19,
    name: '019_ai_historical_document_intakes',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_historical_document_intakes (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          created_by_user_id TEXT NOT NULL,
          source_name TEXT NOT NULL,
          source_mime_type TEXT NOT NULL,
          source_sha256 TEXT NOT NULL,
          document_kind TEXT NOT NULL,
          overall_confidence REAL NOT NULL DEFAULT 0,
          analysis_json TEXT NOT NULL,
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_historical_intakes_business_created
          ON ai_historical_document_intakes(business_id, created_at_iso DESC);
        CREATE INDEX IF NOT EXISTS idx_ai_historical_intakes_user_created
          ON ai_historical_document_intakes(business_id, created_by_user_id, created_at_iso DESC);
      `);
    },
  },

  {
    id: 20,
    name: '020_ai_workbook_analyses',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_workbook_analyses (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          created_by_user_id TEXT NOT NULL,
          source_name TEXT NOT NULL,
          source_sha256 TEXT NOT NULL,
          evidence_json TEXT NOT NULL,
          interpretation_json TEXT NOT NULL,
          provider_name TEXT NOT NULL,
          model_id TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          UNIQUE(business_id, created_by_user_id, source_sha256)
        );
        CREATE INDEX IF NOT EXISTS idx_ai_workbooks_user_created
          ON ai_workbook_analyses(business_id, created_by_user_id, created_at_iso DESC);
      `);
    },
  },
  {
    id: 21,
    name: '021_ai_user_private_memories',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_user_memories (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          memory_type TEXT NOT NULL DEFAULT 'preference',
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'explicit_user_request',
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_user_memories_scope
          ON ai_user_memories(business_id, user_id, updated_at_iso DESC);
      `);
    },
  },
  {
    id: 22,
    name: '022_ai_assistant_persistent_conversations',
    run: (db) => ensureAiAssistantConversationSchema(db),
  },
];

export function runMigrations(db: DatabaseSync): string[] {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const existing = new Set(
    (db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>).map((r) => r.name)
  );

  const newlyApplied: string[] = [];
  const insertMig = db.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)');

  for (const mig of MIGRATIONS) {
    if (existing.has(mig.name)) continue;
    mig.run(db);
    insertMig.run(mig.id, mig.name, new Date().toISOString());
    newlyApplied.push(mig.name);
  }

  return newlyApplied;
}
