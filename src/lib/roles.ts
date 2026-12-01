export type Role = 'admin' | 'manager' | 'sales_rep' | 'warehouse' | 'hr' | 'employee';

export const ALL_ROLES: Role[] = ['admin', 'manager', 'sales_rep', 'warehouse', 'hr', 'employee'];

export const DEPARTMENTS = [
  'Sales',
  'Regulatory',
  'Warehouse',
  'Finance',
  'Admin',
  'Collections',
  'Drivers',
  'Office',
] as const;

export interface Profile {
  id: string;
  full_name: string;
  full_name_ar: string | null;
  role: Role;
  job_title: string | null;
  department: string | null;
  phone: string | null;
  active: boolean;
  is_approver: boolean;
  is_finance_approver: boolean;
  is_treasury_approver: boolean;
}

/** GM (admin) or anyone flagged as approver (VP) — mirrors public.can_approve() in the DB. */
export function canApprove(p: Profile | null | undefined): boolean {
  return !!p && (p.role === 'admin' || p.is_approver);
}

/** HR-letters first sign-off (Bahaa, Finance & Administrative Manager) — mirrors public.is_finance(). */
export function isFinanceApprover(p: Profile | null | undefined): boolean {
  return !!p && (p.role === 'admin' || p.is_approver || p.is_finance_approver);
}

/** Money check on office-supply requests (Mohamed Eid, treasury) — mirrors public.is_treasury(). */
export function isTreasuryApprover(p: Profile | null | undefined): boolean {
  return !!p && (p.role === 'admin' || p.is_approver || p.is_treasury_approver);
}

/**
 * Invite positions: the admin picks ONE of these when creating an invite,
 * and the role, department and approver flags are all derived from it.
 */
export interface Position {
  key: string; // i18n key under positions.*
  title: string; // stored as the profile's job_title
  role: Role;
  department: (typeof DEPARTMENTS)[number] | null;
  is_approver?: boolean;
  is_finance_approver?: boolean;
  is_treasury_approver?: boolean;
}

// Mirrors the company org chart (Dec 2026): Bahaa = Finance & Administrative
// Manager (his branch: warehouses/treasury, driver, financial analyst,
// collections area managers, admin affairs, support services); Wael = Business
// Development Manager (his branch: sales team). Out-source parties get no accounts.
export const POSITIONS: Position[] = [
  { key: 'vp', title: 'VP', role: 'manager', department: 'Admin', is_approver: true },
  { key: 'bdm', title: 'Business Development Manager', role: 'manager', department: 'Sales' },
  { key: 'financeManager', title: 'Finance & Administrative Manager', role: 'employee', department: 'Finance', is_finance_approver: true },
  { key: 'salesRep', title: 'Sales Representative', role: 'sales_rep', department: 'Sales' },
  { key: 'businessCoordinator', title: 'Business Coordinator - Sales', role: 'employee', department: 'Sales' },
  { key: 'salesAssistant', title: 'Sales Assistant & Coordinator', role: 'employee', department: 'Sales' },
  { key: 'warehouseManager', title: 'Warehouses & Treasury Manager', role: 'warehouse', department: 'Warehouse', is_treasury_approver: true },
  { key: 'financialAnalyst', title: 'Financial Analyst', role: 'employee', department: 'Finance' },
  { key: 'areaManagerCollections', title: 'Area Manager - Collections', role: 'employee', department: 'Collections' },
  { key: 'adminAffairs', title: 'Administrative Affairs Specialist', role: 'employee', department: 'Admin' },
  { key: 'driver', title: 'Driver', role: 'employee', department: 'Drivers' },
  { key: 'supportServices', title: 'Support Services', role: 'employee', department: 'Office' },
  { key: 'hrSpecialist', title: 'HR Specialist', role: 'hr', department: 'Admin' },
  { key: 'officeEmployee', title: 'Office Employee', role: 'employee', department: 'Office' },
];

/** Suggestions for the free-text job title fields (not a closed list). */
export const JOB_TITLES = [
  'General Manager',
  'VP',
  'Business Development Manager',
  'Finance & Administrative Manager',
  'Warehouses & Treasury Manager',
  'Sales Representative',
  'Business Coordinator - Sales',
  'Sales Assistant & Coordinator',
  'Financial Analyst',
  'Area Manager - Collections',
  'Administrative Affairs Specialist',
  'HR Specialist',
  'Driver',
  'Support Services',
] as const;

/** Which sidebar modules each role can see. Frontend UX only — RLS enforces the real rules. */
export interface NavItem {
  key: string; // i18n key under nav.*
  path: string;
  roles: Role[];
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', path: '/', roles: ['admin', 'manager', 'sales_rep', 'warehouse', 'hr', 'employee'] },
  { key: 'crm', path: '/crm', roles: ['admin', 'manager', 'sales_rep'] },
  { key: 'inventory', path: '/inventory', roles: ['admin', 'manager', 'sales_rep', 'warehouse'] },
  { key: 'purchasing', path: '/purchasing', roles: ['admin', 'manager', 'sales_rep', 'warehouse'] },
  { key: 'hr', path: '/hr', roles: ['admin', 'manager', 'sales_rep', 'warehouse', 'hr', 'employee'] },
  { key: 'attendance', path: '/attendance', roles: ['admin', 'manager', 'sales_rep', 'warehouse', 'hr', 'employee'] },
  { key: 'users', path: '/users', roles: ['admin'] },
];

export function navForRole(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}
