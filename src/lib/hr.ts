export type LeaveType =
  | 'ordinary' | 'annual' | 'casual' | 'sick'
  | 'unpaid' | 'mission' | 'personal' | 'permission'; // legacy rows still render
/**
 * Request-form options (Dec 2026 restructure):
 * ordinary = 30 days/yr in advance; annual = ONE continuous week (5 working
 * days) per year from the same 30; casual = separate 7 days, same-day OK;
 * sick = certificate decides what it costs. Missions & personal permissions
 * moved to Attendance → Missions & permissions.
 */
export const LEAVE_TYPES: LeaveType[] = ['ordinary', 'annual', 'casual', 'sick'];
export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export interface LeaveRequest {
  id: string;
  employee_id: string;
  type: LeaveType;
  start_date: string;
  end_date: string;
  half_day: boolean;
  start_time: string | null; // permission only
  end_time: string | null;   // permission only
  reason: string | null;
  attachment_path: string | null;
  status: LeaveStatus;
  reviewed_by: string | null;
  review_comment: string | null;
  certificate_accepted: boolean | null; // sick only
  absence_days: number;                 // sick without certificate beyond casual balance
  created_at: string;
}

export interface LeaveBalance {
  employee_id: string;
  year: number;
  annual_total: number; // the 30-day pool (ordinary + the annual week)
  annual_used: number;
  casual_total: number; // 7 casual/emergency days (also backs uncertified sick)
  casual_used: number;
  sick_total: number;   // legacy, unused since Dec 2026
  sick_used: number;
}

export interface AttendanceLog {
  id: string;
  employee_id: string;
  type: 'check_in' | 'check_out';
  ts: string;
  lat: number | null;
  lng: number | null;
}

export type VisitPurpose = 'shelf_count' | 'sales_call' | 'collection_follow_up' | 'delivery' | 'other';
export const VISIT_PURPOSES: VisitPurpose[] = ['shelf_count', 'sales_call', 'collection_follow_up', 'delivery', 'other'];

export interface Visit {
  id: string;
  rep_id: string;
  hospital_id: string;
  ts: string;
  lat: number | null;
  lng: number | null;
  purpose: VisitPurpose;
  notes: string | null;
  shelf_count_id: string | null;
}

export interface InviteCode {
  code: string;
  role: string;
  job_title: string | null;
  department: string | null;
  created_by: string | null;
  created_at: string;
  used_by: string | null;
  used_at: string | null;
  is_approver: boolean;
  is_finance_approver: boolean;
  is_treasury_approver: boolean;
}

/** Is this a working day? (Fri=5 / Sat=6 are the weekend.) */
export function isWorkingDay(d: Date): boolean {
  return d.getDay() !== 5 && d.getDay() !== 6;
}

/** Leave cost in days: working days only (Fri/Sat inside the range are free). */
export function leaveDays(r: { start_date: string; end_date: string; half_day: boolean; type?: LeaveType }): number {
  if (r.type === 'permission') return 0; // legacy: hours within one day
  if (r.half_day) return 0.5;
  let n = 0;
  const d = new Date(`${r.start_date}T00:00:00`);
  const stop = new Date(`${r.end_date}T00:00:00`);
  while (d <= stop) {
    if (isWorkingDay(d)) n += 1;
    d.setDate(d.getDate() + 1);
  }
  return n;
}

/** The date `n` working days after `iso` (n=4 → end of a 5-working-day week). */
export function addWorkingDays(iso: string, n: number): string {
  let date = iso;
  let left = n;
  while (left > 0) {
    date = addDays(date, 1);
    if (isWorkingDay(new Date(`${date}T00:00:00`))) left -= 1;
  }
  return date;
}

// ---------- Missions & personal permissions (Attendance) ----------
export type PermitType = 'mission' | 'personal';
export type PermitStatus = 'pending' | 'approved' | 'rejected';

export interface Permit {
  id: string;
  user_id: string;
  type: PermitType;
  on_date: string;
  full_day: boolean;
  start_time: string | null;
  end_time: string | null;
  reason: string | null;
  status: PermitStatus;
  decided_by: string | null;
  decided_at: string | null;
  decided_comment: string | null;
  created_at: string;
}

// ---------- Weekly comings-and-goings report (sales reps) ----------
export interface WeeklyReportDay {
  date: string;        // yyyy-mm-dd
  time_in: string;     // '' when absent
  time_out: string;
  notes: string;
}

export interface WeeklyReport {
  id: string;
  rep_id: string;
  week_start: string;  // Saturday
  days: WeeklyReportDay[];
  status: 'draft' | 'submitted';
  submitted_at: string | null;
  created_at: string;
}

/** Sunday that starts the week containing d (work week Sun–Thu; Fri/Sat off). */
export function weekStartOf(d: Date): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const off = x.getDay(); // Sun=0 … Sat=6 (Fri/Sat count toward the week that began the previous Sunday)
  x.setDate(x.getDate() - off);
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${x.getFullYear()}-${m}-${day}`;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

// ---------- Office-supply requests ----------
export type OfficeRequestStatus = 'pending_finance' | 'pending_approval' | 'approved' | 'rejected';

export interface OfficeRequest {
  id: string;
  requester_id: string;
  item: string;
  qty: number;
  notes: string | null;
  status: OfficeRequestStatus;
  finance_by: string | null;
  finance_at: string | null;
  finance_comment: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decided_comment: string | null;
  created_at: string;
}

const OREQ_BADGE: Record<OfficeRequestStatus, string> = {
  pending_finance: 'bg-amber-100 text-amber-700',
  pending_approval: 'bg-blue-100 text-blue-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
};

export function officeBadgeCls(status: OfficeRequestStatus): string {
  return OREQ_BADGE[status] ?? OREQ_BADGE.pending_finance;
}

// ---------- HR letters & documents (salary letter, insurance stamp, ...) ----------
export type HrLetterType = 'salary' | 'employment' | 'insurance' | 'other';
export const HR_LETTER_TYPES: HrLetterType[] = ['salary', 'employment', 'insurance', 'other'];
export type HrLetterStatus = 'pending_finance' | 'pending_hr' | 'done' | 'rejected';

export interface HrLetter {
  id: string;
  requester_id: string;
  letter_type: HrLetterType;
  addressed_to: string | null;
  details: string | null;
  status: HrLetterStatus;
  finance_by: string | null;
  finance_at: string | null;
  finance_comment: string | null;
  done_by: string | null;
  done_at: string | null;
  done_comment: string | null;
  created_at: string;
}

const HRL_BADGE: Record<HrLetterStatus, string> = {
  pending_finance: 'bg-amber-100 text-amber-700',
  pending_hr: 'bg-blue-100 text-blue-700',
  done: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
};

export function hrLetterBadgeCls(status: HrLetterStatus): string {
  return HRL_BADGE[status] ?? HRL_BADGE.pending_finance;
}

const LEAVE_BADGE: Record<LeaveStatus, string> = {
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
};

export function leaveBadgeCls(status: LeaveStatus): string {
  return LEAVE_BADGE[status] ?? LEAVE_BADGE.pending;
}

/** Random, unambiguous 8-char invite code (no 0/O/1/I). */
export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint32Array(8);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}
