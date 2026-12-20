// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import {
  ACCENT_THEME_OPTIONS,
  buildTeamAccentMap,
  getAccentSwatch,
  getIdentityInitials,
  getPersonAccent,
  getRoleAccent,
  ROLE_ACCENT_META,
  resolveEffectiveAccent,
} from '../../lib/workspaceTheme.ts';
import { IdentityAvatar } from '../os/IdentityAvatar.tsx';
import type { RoleId } from '../../engine/osContracts.ts';

describe('Distinct Per-Role & Per-Person Visual Identity Themes', () => {
  it('assigns a unique signature color to every job title/role', () => {
    const roles: RoleId[] = [
      'admin',
      'accountant',
      'sales',
      'buyer',
      'warehouse',
      'hr',
      'medical_plugin',
    ];
    const assigned = roles.map((r) => getRoleAccent(r));
    expect(new Set(assigned).size).toBe(roles.length);
    expect(ROLE_ACCENT_META.length).toBe(roles.length);

    // Every role color must have both light and dark swatches defined
    for (const accent of assigned) {
      expect(getAccentSwatch(accent, false)).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(getAccentSwatch(accent, true)).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(getAccentSwatch(accent, false)).not.toBe(getAccentSwatch(accent, true));
    }
  });

  it('assigns unique deterministic colors to teammates even with the same role', () => {
    const team = [
      { id: 'u1', name: 'علی رضایی', roleId: 'sales' as RoleId },
      { id: 'u2', name: 'سارا محمدی', roleId: 'sales' as RoleId },
      { id: 'u3', name: 'رضا کریمی', roleId: 'sales' as RoleId },
      { id: 'u4', name: 'نگار حسینی', roleId: 'accountant' as RoleId },
      { id: 'u5', name: 'مهدی احمدی', roleId: 'warehouse' as RoleId },
      { id: 'u6', name: 'زهرا نوری', roleId: 'hr' as RoleId },
      { id: 'u7', name: 'امیر کاظمی', roleId: 'buyer' as RoleId },
      { id: 'u8', name: 'الهام شریفی', roleId: 'admin' as RoleId },
    ];
    const colorMap = buildTeamAccentMap(team);
    const colors = Object.values(colorMap);
    expect(new Set(colors).size).toBe(team.length);
    // Deterministic across repeated calls
    expect(buildTeamAccentMap(team)).toEqual(colorMap);
    // Individual helper is stable too
    expect(getPersonAccent('u1')).toBe(getPersonAccent('u1'));
    expect(ACCENT_THEME_OPTIONS.length).toBe(10);
  });

  it('resolves accent across role, person, workspace auto, and manual override modes', () => {
    expect(resolveEffectiveAccent('role', 'home', 'sales', 'u1')).toBe('emerald');
    expect(resolveEffectiveAccent('role', 'home', 'hr', 'u1')).toBe('rose');
    expect(resolveEffectiveAccent('role', 'home', 'warehouse', 'u1')).toBe('sky');
    expect(resolveEffectiveAccent('auto', 'work_center', 'sales', 'u1')).toBe('indigo');
    expect(resolveEffectiveAccent('auto', 'ai_workforce', 'sales', 'u1')).toBe('violet');
    expect(resolveEffectiveAccent('cobalt', 'home', 'sales', 'u1')).toBe('cobalt');
    expect(resolveEffectiveAccent('person', 'home', 'sales', 'user_alpha')).toBe(
      getPersonAccent('user_alpha', 'sales')
    );
  });

  it('computes clean Persian initials and renders IdentityAvatar with distinct accent metadata', () => {
    expect(getIdentityInitials('علی رضایی')).toBe('عر');
    expect(getIdentityInitials('سارا')).toBe('سا');

    const { container } = render(
      <div>
        <IdentityAvatar name="علی رضایی" userId="u1" roleId="sales" colorBy="role" />
        <IdentityAvatar name="نگار حسینی" userId="u4" roleId="accountant" colorBy="role" />
      </div>
    );
    const nodes = container.querySelectorAll('[data-identity-accent]');
    expect(nodes.length).toBe(2);
    expect(nodes[0].getAttribute('data-identity-accent')).toBe('emerald');
    expect(nodes[1].getAttribute('data-identity-accent')).toBe('indigo');
  });
});
