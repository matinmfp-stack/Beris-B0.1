import type { RoleId } from '../../engine/osContracts.ts';
import {
  getAccentSwatch,
  getIdentityInitials,
  getPersonAccent,
  getRoleAccent,
} from '../../lib/workspaceTheme.ts';

export interface IdentityAvatarProps {
  name: string;
  userId?: string | null;
  roleId?: RoleId | null;
  colorBy?: 'person' | 'role';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  darkMode?: boolean;
  solid?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<IdentityAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[9px] rounded-full',
  sm: 'w-7 h-7 text-[10px] rounded-full',
  md: 'w-9 h-9 text-xs rounded-2xl',
  lg: 'w-11 h-11 text-sm rounded-2xl',
};

export function IdentityAvatar({
  name,
  userId,
  roleId,
  colorBy = 'person',
  size = 'sm',
  darkMode = false,
  solid = false,
  className = '',
}: IdentityAvatarProps) {
  const accent =
    colorBy === 'role'
      ? getRoleAccent(roleId)
      : getPersonAccent(userId || name, roleId);
  const swatch = getAccentSwatch(accent, darkMode);
  const initials = getIdentityInitials(name);

  return (
    <span
      data-identity-accent={accent}
      aria-hidden="true"
      className={`inline-flex items-center justify-center font-bold shrink-0 select-none ${SIZE_CLASSES[size]} ${className}`}
      style={
        solid
          ? { backgroundColor: swatch, color: darkMode ? '#050508' : '#FFFFFF' }
          : {
              backgroundColor: `${swatch}1F`,
              color: swatch,
              boxShadow: `inset 0 0 0 1px ${swatch}40`,
            }
      }
    >
      {initials}
    </span>
  );
}
