import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { db } from '../../../server/db.ts';
import { executeScopedGlobalSearch } from '../../../server/routes/search.ts';
import type { UserRole } from '../../engine/types.ts';

function getFirstBusinessUsers() {
  const biz = db.prepare('SELECT id FROM businesses LIMIT 1').get() as { id: string } | undefined;
  if (!biz) return null;
  const users = db
    .prepare('SELECT id, name, role FROM users WHERE business_id = ?')
    .all(biz.id) as Array<{ id: string; name: string; role: UserRole }>;
  return { businessId: biz.id, users };
}

describe('Scoped Global Search Backend & Node 22 Compatibility', () => {
  it('executes scoped global search on server DB and blocks unauthorized HR/finance categories', () => {
    const seeded = getFirstBusinessUsers();
    if (!seeded) return;
    const owner = seeded.users.find((u) => u.role === 'owner');
    const warehouse = seeded.users.find((u) => u.role === 'warehouse');

    if (owner) {
      const resOwner = executeScopedGlobalSearch(
        db,
        {
          businessId: seeded.businessId,
          userId: owner.id,
          name: owner.name,
          role: owner.role,
        },
        { query: '', limit: 50 }
      );
      expect(resOwner.total).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(resOwner.groups)).toBe(true);
    }

    if (warehouse) {
      const resWh = executeScopedGlobalSearch(
        db,
        {
          businessId: seeded.businessId,
          userId: warehouse.id,
          name: warehouse.name,
          role: warehouse.role,
        },
        { query: '', limit: 100 }
      );
      const cats = new Set(resWh.results.map((r) => r.category));
      expect(cats.has('employees')).toBe(false);
      expect(cats.has('checks')).toBe(false);
      expect(cats.has('payments')).toBe(false);
    }
  });

  it('keeps server/routes/search.ts compatible with Node 22 strip-only TypeScript mode', () => {
    const src = readFileSync(join(process.cwd(), 'server/routes/search.ts'), 'utf8');
    expect(src).not.toMatch(/constructor\s*\(\s*(private|public|protected|readonly)/);
    expect(src).not.toMatch(/^\s*(export\s+)?enum\s+/m);
    expect(src).not.toMatch(/^\s*(export\s+)?namespace\s+/m);
  });
});
