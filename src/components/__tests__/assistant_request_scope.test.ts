import { describe, expect, it } from 'vitest';
import { RequestScopeGuard } from '../../lib/requestScopeGuard.ts';

describe('RequestScopeGuard', () => {
  it('invalidates late results when the authenticated scope changes', () => {
    const guard = new RequestScopeGuard();
    const oldScope = guard.begin();

    expect(guard.isCurrent(oldScope)).toBe(true);

    guard.invalidate();
    const newScope = guard.begin();

    expect(guard.isCurrent(oldScope)).toBe(false);
    expect(guard.isCurrent(newScope)).toBe(true);
  });

  it('allows only operations captured from the most recently activated scope', () => {
    const guard = new RequestScopeGuard();
    const firstScope = guard.begin();
    const secondScope = guard.begin();

    expect(guard.isCurrent(firstScope)).toBe(false);
    expect(guard.isCurrent(secondScope)).toBe(true);
  });

  it('invalidates outstanding work when a component scope is disposed', () => {
    const guard = new RequestScopeGuard();
    const requestScope = guard.begin();

    guard.invalidate();

    expect(guard.isCurrent(requestScope)).toBe(false);
  });
});
