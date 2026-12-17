export type Permission =
  | 'pos.sell' | 'pos.refund' | 'pos.hold' | 'cash.close'
  | 'inventory.read' | 'inventory.write' | 'inventory.adjust'
  | 'catalog.read' | 'catalog.write'
  | 'prescription.read' | 'prescription.create' | 'prescription.verify' | 'prescription.dispense'
  | 'patient.read' | 'patient.write' | 'patient.export' | 'patient.delete'
  | 'purchasing.read' | 'purchasing.manage'
  | 'reports.read' | 'reports.export'
  | 'controlled.read' | 'controlled.dispense'
  | 'settings.read' | 'settings.manage'
  | 'users.manage' | 'audit.read' | 'branch.manage';

export type UserRole = 'OWNER' | 'PHARMACIST' | 'CASHIER' | 'INVENTORY_CLERK';

const ALL: Permission[] = [
  'pos.sell', 'pos.refund', 'pos.hold', 'cash.close',
  'inventory.read', 'inventory.write', 'inventory.adjust',
  'catalog.read', 'catalog.write',
  'prescription.read', 'prescription.create', 'prescription.verify', 'prescription.dispense',
  'patient.read', 'patient.write', 'patient.export', 'patient.delete',
  'purchasing.read', 'purchasing.manage',
  'reports.read', 'reports.export',
  'controlled.read', 'controlled.dispense',
  'settings.read', 'settings.manage',
  'users.manage', 'audit.read', 'branch.manage',
];

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  OWNER: ALL,
  PHARMACIST: [
    'pos.sell', 'pos.refund', 'pos.hold', 'cash.close',
    'inventory.read', 'inventory.write', 'inventory.adjust',
    'catalog.read', 'catalog.write',
    'prescription.read', 'prescription.create', 'prescription.verify', 'prescription.dispense',
    'patient.read', 'patient.write', 'patient.export',
    'purchasing.read', 'purchasing.manage',
    'reports.read', 'reports.export',
    'controlled.read', 'controlled.dispense',
    'settings.read', 'audit.read',
  ],
  CASHIER: [
    'pos.sell', 'pos.refund', 'pos.hold', 'cash.close',
    'inventory.read', 'catalog.read',
    'prescription.read', 'prescription.create',
    'patient.read', 'patient.write',
    'reports.read',
  ],
  INVENTORY_CLERK: [
    'inventory.read', 'inventory.write', 'inventory.adjust',
    'catalog.read', 'catalog.write',
    'purchasing.read', 'purchasing.manage',
    'reports.read', 'reports.export',
  ],
};

export function can(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function permissionsFor(role: UserRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}
