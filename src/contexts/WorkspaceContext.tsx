import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { EffectivePermissionContext } from '../engine/authorization.ts';
import type { RoleId } from '../engine/osContracts.ts';
import type { EnabledModule, UserAccount, Warehouse } from '../engine/types.ts';
import {
  pickDefaultWorkspaceId,
  resolveAuthorizedWorkspaces,
  type WorkspaceDefinition,
  type WorkspaceId,
} from '../engine/workspaces.ts';
import {
  getPermissionsForRole,
  mapEffectiveAuthToNavPermissions,
  type PermissionKey,
} from '../navigation/navigationRegistry.ts';

import type { AccentThemeId } from '../lib/workspaceTheme.ts';

export interface WorkspaceUiPreferences {
  sidebarCollapsed: boolean;
  expandedGroups: Record<string, boolean>;
  workspaceDensity: 'compact' | 'detailed';
  personalShortcuts: string[];
  uiModeOverride?: 'simple' | 'pro';
  accentTheme: AccentThemeId;
  hiddenNavGroups: string[];
  navGroupOrder: string[];
  preferredWorkspaceId?: string;
}

const DEFAULT_EXPANDED_GROUPS: Record<string, boolean> = {
  home: true,
  work_center: true,
  business_space: true,
  intelligence: false,
  ai_workforce: false,
  system_admin: false,
};

const DEFAULT_PERSONAL_SHORTCUTS = ['sale', 'scan', 'party', 'settlement'];

function storageKey(businessId: string, userId: string, roleId: string): string {
  return `beris.shell.prefs.${businessId}.${userId}.${roleId}`;
}

function legacyStorageKey(businessId: string, userId: string): string {
  return `beris.shell.prefs.${businessId}.${userId}`;
}

const DEFAULT_NAV_GROUP_ORDER = [
  'home',
  'work_center',
  'business_space',
  'intelligence',
  'ai_workforce',
  'system_admin',
];

const VALID_ACCENT_THEMES = new Set<AccentThemeId>([
  'role',
  'person',
  'auto',
  'teal',
  'indigo',
  'emerald',
  'sky',
  'violet',
  'amber',
  'rose',
  'cobalt',
  'plum',
  'cyan',
]);

function makeDefaultPrefs(): WorkspaceUiPreferences {
  return {
    sidebarCollapsed: false,
    expandedGroups: DEFAULT_EXPANDED_GROUPS,
    workspaceDensity: 'detailed',
    personalShortcuts: DEFAULT_PERSONAL_SHORTCUTS,
    accentTheme: 'role',
    hiddenNavGroups: [],
    navGroupOrder: DEFAULT_NAV_GROUP_ORDER,
  };
}

function loadPreferences(
  businessId: string,
  userId: string,
  roleId: string,
  allowLegacyMigration = false
): WorkspaceUiPreferences {
  if (typeof window === 'undefined') {
    return makeDefaultPrefs();
  }
  try {
    // Migrate the previous tenant+user preference record into a role-specific scope.
    const raw =
      window.localStorage.getItem(storageKey(businessId, userId, roleId)) ??
      (allowLegacyMigration ? window.localStorage.getItem(legacyStorageKey(businessId, userId)) : null);
    if (!raw) {
      return makeDefaultPrefs();
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceUiPreferences>;
    const accent =
      parsed.accentTheme && VALID_ACCENT_THEMES.has(parsed.accentTheme)
        ? parsed.accentTheme
        : 'role';
    return {
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      expandedGroups: {
        ...DEFAULT_EXPANDED_GROUPS,
        ...(parsed.expandedGroups ?? {}),
      },
      workspaceDensity: parsed.workspaceDensity === 'compact' ? 'compact' : 'detailed',
      personalShortcuts:
        Array.isArray(parsed.personalShortcuts) && parsed.personalShortcuts.length > 0
          ? parsed.personalShortcuts.map(String)
          : DEFAULT_PERSONAL_SHORTCUTS,
      uiModeOverride:
        parsed.uiModeOverride === 'simple' || parsed.uiModeOverride === 'pro'
          ? parsed.uiModeOverride
          : undefined,
      accentTheme: accent,
      hiddenNavGroups: Array.isArray(parsed.hiddenNavGroups)
        ? parsed.hiddenNavGroups
            .map(String)
            .filter((id) => id !== 'home' && id !== 'system_admin')
        : [],
      navGroupOrder:
        Array.isArray(parsed.navGroupOrder) && parsed.navGroupOrder.length > 0
          ? parsed.navGroupOrder.map(String)
          : DEFAULT_NAV_GROUP_ORDER,
      preferredWorkspaceId:
        typeof parsed.preferredWorkspaceId === 'string' && parsed.preferredWorkspaceId.trim()
          ? parsed.preferredWorkspaceId.trim()
          : undefined,
    };
  } catch {
    return makeDefaultPrefs();
  }
}

function savePreferences(
  businessId: string,
  userId: string,
  roleId: string,
  prefs: WorkspaceUiPreferences
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(businessId, userId, roleId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors in restricted/private browsers
  }
}

export interface WorkspaceContextValue {
  activeUser: {
    id: string;
    name: string;
    role: UserAccount['role'];
  } | null;
  activeRoleId: RoleId;
  /** True only when backend explicitly marks the tenant as demoUnlocked (never escalates real accounts). */
  canSwitchDemoRole: boolean;
  activeOrganization: {
    id: string;
    name: string;
    tradeSegment?: string;
    demoUnlocked?: boolean;
  } | null;
  warehouses: Warehouse[];
  activeWarehouseId: string; // 'all' or specific warehouse id
  setActiveWarehouseId: (warehouseId: string) => void;
  enabledModules: EnabledModule[];
  permissions: Set<PermissionKey>;
  authContext?: EffectivePermissionContext | null;
  authorizedWorkspaces: WorkspaceDefinition[];
  activeWorkspaceId: WorkspaceId | null;
  activeWorkspaceDef: WorkspaceDefinition | null;
  setActiveWorkspaceId: (workspaceId: WorkspaceId) => boolean;
  can: (permission: PermissionKey) => boolean;
  uiPrefs: WorkspaceUiPreferences;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  toggleGroupExpanded: (groupId: string) => void;
  setWorkspaceDensity: (density: 'compact' | 'detailed') => void;
  togglePersonalShortcut: (shortcutId: string) => void;
  setUiModeOverride: (mode: 'simple' | 'pro') => void;
  setAccentTheme: (theme: AccentThemeId) => void;
  toggleNavGroupVisibility: (groupId: string) => void;
  setNavGroupOrder: (order: string[]) => void;
  resetShellPrefs: () => void;
}

const FAIL_CLOSED_PERMS = new Set<PermissionKey>();

const defaultWorkspaceContext: WorkspaceContextValue = {
  activeUser: null,
  activeRoleId: 'restricted',
  canSwitchDemoRole: false,
  activeOrganization: null,
  warehouses: [],
  activeWarehouseId: 'all',
  setActiveWarehouseId: () => {},
  enabledModules: [],
  permissions: FAIL_CLOSED_PERMS,
  authContext: null,
  authorizedWorkspaces: [],
  activeWorkspaceId: null,
  activeWorkspaceDef: null,
  setActiveWorkspaceId: () => false,
  can: () => false,
  uiPrefs: makeDefaultPrefs(),
  setSidebarCollapsed: () => {},
  toggleSidebarCollapsed: () => {},
  toggleGroupExpanded: () => {},
  setWorkspaceDensity: () => {},
  togglePersonalShortcut: () => {},
  setUiModeOverride: () => {},
  setAccentTheme: () => {},
  toggleNavGroupVisibility: () => {},
  setNavGroupOrder: () => {},
  resetShellPrefs: () => {},
};

const WorkspaceContext = createContext<WorkspaceContextValue>(defaultWorkspaceContext);

interface WorkspaceProviderProps {
  activeUser: { id: string; name: string; role: UserAccount['role'] };
  activeRoleId: RoleId;
  canSwitchDemoRole: boolean;
  activeOrganization: {
    id: string;
    name: string;
    tradeSegment?: string;
    demoUnlocked?: boolean;
  };
  warehouses: Warehouse[];
  enabledModules: EnabledModule[];
  authContext?: EffectivePermissionContext | null;
  children: ReactNode;
}

/**
 * Extensible Workspace Context adapter backed strictly by real authenticated session data.
 * UI preferences (sidebar collapse & group expansion) persist safely per tenant+user.
 * Permissions are never elevated by client-side role toggles.
 */
function canMigrateLegacyPreferences(activeRoleId: RoleId, baseRole: UserAccount['role']): boolean {
  return (
    (activeRoleId === 'admin' && baseRole === 'owner') ||
    (activeRoleId === 'sales' && baseRole === 'salesperson') ||
    activeRoleId === baseRole
  );
}

export function WorkspaceProvider({
  activeUser,
  activeRoleId,
  canSwitchDemoRole,
  activeOrganization,
  warehouses,
  enabledModules,
  authContext,
  children,
}: WorkspaceProviderProps) {
  const allowLegacyPreferenceMigration = canMigrateLegacyPreferences(activeRoleId, activeUser.role);
  const [activeWarehouseId, setActiveWarehouseId] = useState<string>('all');
  const [uiPrefs, setUiPrefs] = useState<WorkspaceUiPreferences>(() =>
    loadPreferences(activeOrganization.id, activeUser.id, activeRoleId, allowLegacyPreferenceMigration)
  );

  // The provider can stay mounted while the user changes role or organization.
  // Reload each scope so one role never inherits another role's interface state.
  useEffect(() => {
    setUiPrefs(
      loadPreferences(activeOrganization.id, activeUser.id, activeRoleId, allowLegacyPreferenceMigration)
    );
  }, [activeOrganization.id, activeUser.id, activeRoleId, allowLegacyPreferenceMigration]);

  const updatePrefs = useCallback(
    (updater: (prev: WorkspaceUiPreferences) => WorkspaceUiPreferences) => {
      setUiPrefs((prev) => {
        const next = updater(prev);
        savePreferences(activeOrganization.id, activeUser.id, activeRoleId, next);
        return next;
      });
    },
    [activeOrganization.id, activeUser.id, activeRoleId]
  );

  const setSidebarCollapsed = useCallback(
    (collapsed: boolean) => {
      updatePrefs((prev) => ({ ...prev, sidebarCollapsed: collapsed }));
    },
    [updatePrefs]
  );

  const toggleSidebarCollapsed = useCallback(() => {
    updatePrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  }, [updatePrefs]);

  const toggleGroupExpanded = useCallback(
    (groupId: string) => {
      updatePrefs((prev) => ({
        ...prev,
        expandedGroups: {
          ...prev.expandedGroups,
          [groupId]: !prev.expandedGroups[groupId],
        },
      }));
    },
    [updatePrefs]
  );

  const setWorkspaceDensity = useCallback(
    (density: 'compact' | 'detailed') => {
      updatePrefs((prev) => ({ ...prev, workspaceDensity: density }));
    },
    [updatePrefs]
  );

  const togglePersonalShortcut = useCallback(
    (shortcutId: string) => {
      updatePrefs((prev) => {
        const exists = prev.personalShortcuts.includes(shortcutId);
        const next = exists
          ? prev.personalShortcuts.filter((s) => s !== shortcutId)
          : [...prev.personalShortcuts, shortcutId];
        return {
          ...prev,
          personalShortcuts: next.length > 0 ? next : prev.personalShortcuts,
        };
      });
    },
    [updatePrefs]
  );

  const setUiModeOverride = useCallback(
    (mode: 'simple' | 'pro') => {
      updatePrefs((prev) => ({ ...prev, uiModeOverride: mode }));
    },
    [updatePrefs]
  );

  const setAccentTheme = useCallback(
    (theme: AccentThemeId) => {
      updatePrefs((prev) => ({ ...prev, accentTheme: theme }));
    },
    [updatePrefs]
  );

  const toggleNavGroupVisibility = useCallback(
    (groupId: string) => {
      if (groupId === 'home' || groupId === 'system_admin') return;
      updatePrefs((prev) => {
        const exists = prev.hiddenNavGroups.includes(groupId);
        return {
          ...prev,
          hiddenNavGroups: exists
            ? prev.hiddenNavGroups.filter((id) => id !== groupId)
            : [...prev.hiddenNavGroups, groupId],
        };
      });
    },
    [updatePrefs]
  );

  const setNavGroupOrder = useCallback(
    (order: string[]) => {
      updatePrefs((prev) => ({ ...prev, navGroupOrder: order }));
    },
    [updatePrefs]
  );

  const resetShellPrefs = useCallback(() => {
    updatePrefs(() => makeDefaultPrefs());
  }, [updatePrefs]);

  const permissions = useMemo(
    () =>
      authContext && authContext.effectiveRoleId === activeRoleId
        ? mapEffectiveAuthToNavPermissions(authContext)
        : getPermissionsForRole(activeRoleId),
    [authContext, activeRoleId]
  );
  const can = useCallback((permission: PermissionKey) => permissions.has(permission), [permissions]);

  const authorizedWorkspaces = useMemo(
    () => resolveAuthorizedWorkspaces(authContext, activeRoleId),
    [authContext, activeRoleId]
  );

  const activeWorkspaceId = useMemo<WorkspaceId | null>(() => {
    const preferred = uiPrefs.preferredWorkspaceId as WorkspaceId | undefined;
    if (preferred && authorizedWorkspaces.some((w) => w.id === preferred)) {
      return preferred;
    }
    return pickDefaultWorkspaceId(authorizedWorkspaces, activeRoleId);
  }, [uiPrefs.preferredWorkspaceId, authorizedWorkspaces, activeRoleId]);

  const activeWorkspaceDef = useMemo<WorkspaceDefinition | null>(
    () => authorizedWorkspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [authorizedWorkspaces, activeWorkspaceId]
  );

  // Guarded switcher: NEVER allows entering an unauthorized workspace
  const setActiveWorkspaceId = useCallback(
    (workspaceId: WorkspaceId): boolean => {
      if (!authorizedWorkspaces.some((w) => w.id === workspaceId)) {
        return false;
      }
      updatePrefs((prev) => ({ ...prev, preferredWorkspaceId: workspaceId }));
      return true;
    },
    [authorizedWorkspaces, updatePrefs]
  );

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      activeUser,
      activeRoleId,
      canSwitchDemoRole,
      activeOrganization,
      warehouses,
      activeWarehouseId,
      setActiveWarehouseId,
      enabledModules,
      permissions,
      authContext: authContext ?? null,
      authorizedWorkspaces,
      activeWorkspaceId,
      activeWorkspaceDef,
      setActiveWorkspaceId,
      can,
      uiPrefs,
      setSidebarCollapsed,
      toggleSidebarCollapsed,
      toggleGroupExpanded,
      setWorkspaceDensity,
      togglePersonalShortcut,
      setUiModeOverride,
      setAccentTheme,
      toggleNavGroupVisibility,
      setNavGroupOrder,
      resetShellPrefs,
    }),
    [
      activeUser,
      activeRoleId,
      canSwitchDemoRole,
      activeOrganization,
      warehouses,
      activeWarehouseId,
      enabledModules,
      permissions,
      authContext,
      authorizedWorkspaces,
      activeWorkspaceId,
      activeWorkspaceDef,
      setActiveWorkspaceId,
      can,
      uiPrefs,
      setSidebarCollapsed,
      toggleSidebarCollapsed,
      toggleGroupExpanded,
      setWorkspaceDensity,
      togglePersonalShortcut,
      setUiModeOverride,
      setAccentTheme,
      toggleNavGroupVisibility,
      setNavGroupOrder,
      resetShellPrefs,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspaceContext(): WorkspaceContextValue {
  return useContext(WorkspaceContext);
}
