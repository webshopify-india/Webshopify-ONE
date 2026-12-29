/**
 * Who may give or change which role (Multi-Tenant-Architecture §4).
 * Owners manage everyone, including other owners. Managers manage the
 * counter and the books (cashier, accountant, staff) but never managers or
 * owners. Nobody else manages people.
 */
export type Role = 'owner' | 'manager' | 'cashier' | 'accountant' | 'staff';

export const ROLES: readonly Role[] = ['owner', 'manager', 'cashier', 'accountant', 'staff'] as const;

const RANK: Record<Role, number> = { owner: 4, manager: 3, accountant: 2, cashier: 2, staff: 1 };

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** May `actor` act on a member who holds `target` (assign it, change it, suspend it)? */
export function canManageRole(actor: Role, target: Role): boolean {
  if (actor === 'owner') return true;
  if (actor === 'manager') return RANK[target] < RANK.manager;
  return false;
}

/** The roles `actor` may hand out. */
export function assignableRoles(actor: Role): Role[] {
  return ROLES.filter((r) => canManageRole(actor, r));
}
