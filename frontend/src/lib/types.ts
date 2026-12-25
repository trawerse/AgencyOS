/** A role code from the configurable RBAC catalogue (e.g. "department_head"). Display only: never gate UI on it. */
export type Role = string;
export type ScopeName = "own" | "team" | "business_unit" | "department" | "all";

export interface Paginated<T> {
  count: number;
  page: number;
  pages: number;
  results: T[];
}

export interface UserMini {
  id: number;
  full_name: string;
  initials: string;
  email: string;
  job_title: string;
}

export interface DepartmentMini {
  id: number;
  name: string;
  code: string;
}

export interface OrgUnitMini {
  id: number;
  name: string;
  code?: string;
}

export interface RoleSummary {
  id: number;
  code: string;
  name: string;
  department: string | null;
  business_unit: string | null;
  team: string | null;
}

export interface User extends UserMini {
  role: Role | null;
  role_name: string;
  roles: RoleSummary[];
  /** Only on a single person: what the viewer may open about them. */
  viewer_can?: { time: boolean; leave: boolean };
  business_unit: (OrgUnitMini & { kind: string; department_id: number }) | null;
  team: OrgUnitMini | null;
  is_locked: boolean;
  custom_fields?: Record<string, unknown>;
  first_name: string;
  last_name: string;
  employee_code: string | null;
  phone: string;
  department: DepartmentMini | null;
  manager: UserMini | null;
  employment_type: "FULL_TIME" | "PART_TIME" | "CONTRACT" | "INTERN";
  hourly_cost?: string;
  weekly_capacity_hours: number;
  joined_on: string;
  is_active: boolean;
  last_login: string | null;
  direct_report_count: number | null;
}

export type Capability =
  | "manage_users"
  | "manage_departments"
  | "view_clients"
  | "manage_clients"
  | "view_projects"
  | "create_projects"
  | "log_time"
  | "approve_timesheets"
  | "approve_leave"
  | "view_team_attendance"
  | "edit_attendance"
  | "view_reports"
  | "view_audit_log"
  | "review_tasks"
  | "manage_roles"
  | "view_roles"
  | "manage_settings"
  | "view_org"
  | "view_leads"
  | "create_leads"
  | "import_leads"
  | "view_pipelines"
  | "manage_pipelines"
  | "view_contacts"
  | "view_activities"
  | "view_academy"
  | "view_marketing"
  | "view_targets"
  | "view_approvals"
  | "manage_approval_policies"
  | "manage_automation"
  | "view_department_dashboard"
  | "view_sales"
  | "view_support"
  | "view_recruitment"
  | "view_admissions"
  | "view_finance"
  | "view_finance_company"
  | "approve_finance"
  | "view_hr"
  | "manage_hr"
  | "view_payroll"
  | "run_payroll"
  | "view_kpi"
  | "manage_kpi"
  | "view_company_dashboard"
  | "view_privacy"
  | "manage_privacy";

export interface Me extends User {
  capabilities: Record<Capability, boolean>;
  /** permission code → widest scope held, e.g. { "projects.view": "department" } */
  permissions: Record<string, ScopeName>;
  fields_access: Record<string, "view" | "edit" | null>;
  features: Record<string, boolean>;
  is_people_manager: boolean;
  /** Has company-dashboard widgets granted individually (directors without company-wide access). */
  has_dashboard_grants?: boolean;
  mfa: { enrolled: boolean; required: boolean; setup_required: boolean };
  organisation: { id: number; name: string; timezone: string; currency: string; fy_start_month: number };
}

export interface Department extends DepartmentMini {
  description: string;
  head: UserMini | null;
  is_active: boolean;
  member_count: number;
  project_count: number;
}

export type ClientStatus = "LEAD" | "ACTIVE" | "PAUSED" | "CHURNED";
export interface Client {
  id: number;
  name: string;
  industry: string;
  status: ClientStatus;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  website: string;
  address: string;
  gstin: string;
  pan: string;
  state_code: string;
  notes: string;
  account_manager: UserMini | null;
  monthly_retainer: string;
  project_count: number;
  active_project_count: number;
  logged_minutes: number;
  can_edit: boolean;
  created_at: string;
}

export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type ProjectStatus = "PLANNING" | "ACTIVE" | "ON_HOLD" | "COMPLETED" | "CANCELLED";

export interface ProjectMini {
  id: number;
  name: string;
  key: string;
  color: string;
}

export interface Project extends ProjectMini {
  description: string;
  client: { id: number; name: string };
  department: DepartmentMini | null;
  manager: UserMini;
  members: UserMini[];
  status: ProjectStatus;
  priority: Priority;
  start_date: string | null;
  due_date: string | null;
  budget_hours: string;
  billable: boolean;
  task_total: number;
  task_done: number;
  task_in_review: number;
  task_overdue: number;
  logged_minutes: number;
  can_manage: boolean;
  created_at: string;
  updated_at: string;
  business_unit?: { id: number; name: string } | null;
  billing_type?: "FIXED" | "TM" | "RETAINER" | "NON_BILLABLE";
  /** Hidden (undefined) unless the caller may see project revenue. */
  contract_value?: string;
  hourly_rate?: string | null;
  lead_id?: number | null;
  qa_required?: boolean;
  delivered_on?: string | null;
  maintenance_until?: string | null;
  milestone_total?: number;
  milestone_done?: number;
  open_issues?: number;
  version?: number;
}

export type TaskStatus = "BACKLOG" | "TODO" | "IN_PROGRESS" | "IN_REVIEW" | "CHANGES_REQUESTED" | "DONE";

export interface Task {
  id: number;
  code: string;
  number: number;
  project: ProjectMini;
  title: string;
  status: TaskStatus;
  priority: Priority;
  assignee: UserMini | null;
  due_date: string | null;
  estimate_hours: string | null;
  labels: string[];
  position: number;
  checklist_total: number;
  checklist_done: number;
  comment_count: number;
  logged_minutes: number;
  is_overdue: boolean;
  updated_at: string;
  milestone?: { id: number; name: string } | null;
  qa_status?: "NOT_TESTED" | "PASSED" | "FAILED";
}

export interface ChecklistItem {
  id: number;
  title: string;
  is_done: boolean;
  position: number;
}

export interface TaskDetail extends Task {
  description: string;
  reporter: UserMini | null;
  start_date: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  created_at: string;
  checklist: ChecklistItem[];
  qa_by?: UserMini | null;
  qa_at?: string | null;
  qa_note?: string;
  qa_required?: boolean;
  permissions: {
    edit: boolean;
    edit_all: boolean;
    delete: boolean;
    comment: boolean;
    review: boolean;
    log_time: boolean;
    transitions: TaskStatus[];
  };
}

export interface Comment {
  id: number;
  author: UserMini;
  kind: "COMMENT" | "REVIEW";
  body: string;
  created_at: string;
  edited_at: string | null;
  can_edit: boolean;
}

export interface Activity {
  id: number;
  actor: UserMini | null;
  verb: string;
  target_type: string;
  target_id: number;
  target_label: string;
  project: number | null;
  department_id: number | null;
  meta: Record<string, unknown>;
  /** field → [before, after] */
  changes: Record<string, [unknown, unknown]>;
  ip: string | null;
  user_agent: string;
  request_id: string;
  created_at: string;
}

export interface TimeEntry {
  id: number;
  user: UserMini;
  project: ProjectMini;
  task: { id: number; code: string; title: string } | null;
  date: string;
  minutes: number;
  description: string;
  billable: boolean;
  is_locked: boolean;
  created_at: string;
}

export type TimesheetStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
export interface Timesheet {
  id: number;
  user: UserMini;
  week_start: string;
  week_end: string;
  status: TimesheetStatus;
  submitted_at: string | null;
  reviewer: UserMini | null;
  reviewed_at: string | null;
  review_note: string;
  total_minutes: number;
  billable_minutes: number;
  can_review: boolean;
}

export interface TimesheetWeek {
  timesheet: Timesheet;
  entries: TimeEntry[];
  days: { date: string; minutes: number }[];
  projects: { project: ProjectMini; minutes: number; days: Record<string, number> }[];
  capacity_minutes: number;
  can_edit: boolean;
}

export type AttendanceStatus = "PRESENT" | "LATE" | "HALF_DAY" | "ABSENT" | "ON_LEAVE";
export interface AttendanceRecord {
  id: number;
  user: UserMini;
  date: string;
  check_in: string | null;
  check_out: string | null;
  status: AttendanceStatus;
  mode: "OFFICE" | "REMOTE";
  source: "WEB" | "DEVICE";
  note: string;
  worked_minutes: number;
  late_minutes: number;
  early_minutes: number;
  overtime_minutes: number;
  edited_by: UserMini | null;
  updated_at: string;
}

export type LeaveType = "ANNUAL" | "SICK" | "CASUAL" | "UNPAID";
export type LeaveStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
export interface LeaveRequest {
  id: number;
  user: UserMini;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  half_day: boolean;
  days: string;
  reason: string;
  status: LeaveStatus;
  reviewer: UserMini | null;
  reviewed_at: string | null;
  review_note: string;
  can_review: boolean;
  can_cancel: boolean;
  created_at: string;
}

export interface LeaveBalance {
  type: LeaveType;
  label: string;
  allowance: number;
  used: number;
  pending: number;
  remaining: number | null;
}

export interface Notification {
  id: number;
  actor: UserMini | null;
  kind: string;
  title: string;
  body: string;
  link: string;
  is_read: boolean;
  created_at: string;
}

// --- Platform (Stage 0) ------------------------------------------------------------------------

export interface Organisation {
  id: number;
  name: string;
  code: string;
  legal_name: string;
  gstin: string;
  state_code: string;
  timezone: string;
  currency: string;
  fy_start_month: number;
}

export interface BusinessUnit {
  id: number;
  name: string;
  code: string;
  kind: "SERVICE" | "ACADEMY" | "CONSULTANCY" | "SUPPORT";
  description: string;
  department_id: number;
  head: UserMini | null;
  position: number;
  is_active: boolean;
  member_count: number;
}

export interface Team {
  id: number;
  name: string;
  department_id: number;
  business_unit_id: number | null;
  lead: UserMini | null;
  is_active: boolean;
  member_count: number;
}

export interface OrgHead { id: number; full_name: string; initials: string; job_title: string }
export interface OrgTreeTeam { id: number; name: string; lead: OrgHead | null; headcount: number }
export interface OrgTreeUnit { id: number; name: string; code: string; kind: string; head: OrgHead | null; headcount: number; teams: OrgTreeTeam[] }
export interface OrgTreeDept {
  id: number; name: string; code: string; kind: "OPERATING" | "CENTRAL"; head: OrgHead | null; headcount: number;
  business_units: OrgTreeUnit[]; teams: OrgTreeTeam[];
}
export interface OrgTree { organisation: { id: number; name: string }; departments: OrgTreeDept[] }

export interface RoleDef {
  id: number;
  code: string;
  name: string;
  description: string;
  level: number;
  level_label: string;
  is_system: boolean;
  is_privileged: boolean;
  is_active: boolean;
  member_count: number;
  updated_at: string;
}

export interface RoleDetail extends RoleDef {
  grants: Record<string, ScopeName>;
  fields_access: Record<string, "view" | "edit">;
}

export interface Catalogue {
  modules: { key: string; label: string; group: string; stage: number; description: string;
    actions: { key: string; label: string; scoped: boolean }[] }[];
  scopes: { key: ScopeName; label: string; rank: number }[];
  fields: { key: string; label: string; category: string; category_label: string; self_visible: boolean; stage: number }[];
  levels: { value: number; label: string }[];
}

export interface RoleAssignment {
  id: number;
  role: { id: number; code: string; name: string; level: number; is_privileged: boolean };
  department: OrgUnitMini | null;
  business_unit: OrgUnitMini | null;
  team: OrgUnitMini | null;
}

export interface DepartmentGrant {
  id: number;
  department: OrgUnitMini;
  business_unit: OrgUnitMini | null;
  reason: string;
  expires_at: string | null;
  created_at: string;
  granted_by: string | null;
}

export interface UserSession {
  id: number;
  kind: "WEB" | "MOBILE";
  device_name: string;
  ip: string | null;
  user_agent: string;
  created_at: string;
  last_seen_at: string;
  revoked_at: string | null;
  is_current: boolean;
}

export interface LoginEvent {
  id: number;
  email: string;
  outcome: "SUCCESS" | "FAILED" | "LOCKED" | "INACTIVE" | "MFA_FAILED" | "LOGOUT";
  channel: "WEB" | "MOBILE";
  ip: string | null;
  user_agent: string;
  created_at: string;
}

export interface MfaStatus { enrolled: boolean; required: boolean; recovery_codes_left: number }
export interface MfaSetup { secret: string; otpauth_uri: string; qr_svg: string }

export interface FeatureFlag {
  id: number;
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  department_ids: number[];
  business_unit_ids: number[];
  user_ids: number[];
  updated_at: string;
}

export type CustomFieldType =
  | "TEXT" | "LONG_TEXT" | "NUMBER" | "DECIMAL" | "DATE" | "BOOLEAN" | "SELECT" | "MULTI_SELECT" | "EMAIL" | "PHONE" | "URL";

export interface CustomFieldDef {
  id: number;
  entity: string;
  department_id: number | null;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  help_text: string;
  position: number;
  is_active: boolean;
  created_at: string;
}

export interface Share {
  id: number;
  access: "READ" | "EDIT";
  target: { type: "user" | "team" | "department"; id: number; name: string; initials?: string };
  reason: string;
  expires_at: string | null;
  shared_by: string | null;
  created_at: string;
}

export interface Attachment {
  id: number;
  name: string;
  size: number;
  mime_type: string;
  sha256: string;
  scan_status: "PENDING" | "CLEAN" | "INFECTED" | "SKIPPED" | "ERROR";
  scan_detail: string;
  uploaded_by: UserMini | null;
  created_at: string;
  is_downloadable: boolean;
  download_url: string | null;
}
