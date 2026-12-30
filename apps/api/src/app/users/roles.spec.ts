import { describe, expect, it } from 'vitest';
import { assignableRoles, canManageRole, isRole } from './roles';

describe('roles', () => {
  it('owners manage everyone, managers only the counter and the books, others nobody', () => {
    expect(assignableRoles('owner')).toEqual(['owner', 'manager', 'cashier', 'accountant', 'staff']);
    expect(assignableRoles('manager')).toEqual(['cashier', 'accountant', 'staff']);
    expect(assignableRoles('cashier')).toEqual([]);
    expect(assignableRoles('accountant')).toEqual([]);
    expect(assignableRoles('staff')).toEqual([]);
    expect(canManageRole('manager', 'manager')).toBe(false);
    expect(canManageRole('manager', 'owner')).toBe(false);
    expect(canManageRole('owner', 'owner')).toBe(true);
  });

  it('recognises only the five roles', () => {
    expect(isRole('cashier')).toBe(true);
    expect(isRole('admin')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});
