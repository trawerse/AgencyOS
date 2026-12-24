/** Stage 1 types (CRM, Central Sales, Academy, Approvals, Automation) and their labels. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Tone } from "./meta";
import type { UserMini } from "./types";

export interface Unit { id: number; name: string; code?: string }
export type TagColor = "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";

// ------------------------------------------------------------------ CRM
export type LeadStatus = "NEW" | "CONTACTED" | "QUALIFIED" | "WON" | "LOST";
export type LeadPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type StageKind = "OPEN" | "WON" | "LOST";
export type FollowUpState = "closed" | "missing" | "overdue" | "today" | "upcoming";

export interface Stage {
  id: number; pipeline?: number; name: string; position: number; kind: StageKind; probability: number; color: TagColor;
  required_fields: string[]; is_archived: boolean; lead_count?: number;
}
export interface Pipeline {
  id: number; name: string; kind: string; description: string; is_default: boolean; is_active: boolean; position: number;
  department: Unit | null; business_unit: Unit | null; stages: Stage[]; can_edit: boolean; template: string; version: number;
}
export interface Tag { id: number; name: string; color: TagColor }
export interface LeadSource { id: number; name: string; kind: string; is_active: boolean; position: number }
export interface LostReason { id: number; name: string; department_id: number | null; is_active: boolean; position: number }

export interface LeadRow {
  id: number; code: string; name: string; phone: string; email: string; company: string; city: string; interest: string;
  status: LeadStatus; priority: LeadPriority; expected_revenue?: string; score: number; owner: UserMini | null;
  stage: { id: number; name: string; kind: StageKind; color: TagColor; probability: number };
  source: { id: number; name: string } | null; department: Unit | null; business_unit: Unit | null; tags: Tag[];
  next_action: string; next_follow_up_at: string | null; last_contacted_at: string | null;
  first_contact_due_at: string | null; first_contacted_at: string | null; sla_breached_at: string | null;
  follow_up_state: FollowUpState; stage_entered_at: string; created_at: string; updated_at: string; pipeline_id: number;
  version: number;
}
export interface Lead extends LeadRow {
  owner_id: number | null; department_id: number; business_unit_id: number | null; source_id: number | null;
  campaign: { id: number; name: string } | null; account: { id: number; name: string } | null;
  contact: { id: number; name: string } | null; origin_department: Unit | null; utm: Record<string, string>;
  notes: string; lost_reason: { id: number; name: string } | null; lost_note: string; converted_at: string | null;
  closed_at: string | null; assigned_at: string | null; pipeline: { id: number; name: string; kind: string };
  created_by: UserMini | null;
  permissions: { edit: boolean; assign: boolean; transfer: boolean; delete: boolean; request_reassignment: boolean };
}

export type ActivityKind = "FOLLOW_UP" | "CALL" | "MEETING" | "VISIT" | "EMAIL" | "WHATSAPP" | "SMS" | "NOTE" | "FEEDBACK" | "TASK";
export type ActivityStatus = "PLANNED" | "DONE" | "CANCELLED";
export interface Activity {
  id: number; kind: ActivityKind; subject: string; body: string; status: ActivityStatus; due_at: string | null;
  completed_at: string | null; completed_by: UserMini | null; outcome: string; direction: string;
  duration_minutes: number | null; location: string; rating: number | null; is_personal: boolean; is_next_step: boolean;
  owner: UserMini | null; lead: { id: number; code: string; name: string; status: LeadStatus } | null;
  contact_id: number | null; created_by: UserMini | null; created_at: string; is_overdue: boolean; can_edit: boolean;
}
export type TimelineItem =
  | { type: "activity"; at: string; activity: Activity }
  | { type: "stage"; at: string; stage: { id: number; from_stage: string | null; to_stage: string; changed_by: UserMini | null; duration_seconds: number | null } }
  | { type: "assignment"; at: string; assignment: { id: number; from_user: UserMini | null; to_user: UserMini | null; from_department: string | null; to_department: string | null; method: string; reason: string; assigned_by: UserMini | null } }
  | { type: "change"; at: string; change: { verb: string; actor: string | null; changes: Record<string, [unknown, unknown]>; meta: Record<string, unknown> } };

export interface Relationship { id: number; kind: string; department: Unit | null; business_unit: Unit | null; owner: UserMini | null; since: string; is_active: boolean }
export interface Contact {
  id: number; name: string; phone: string; alt_phone: string; whatsapp: string; email: string; city: string; state: string;
  country: string; address: string; date_of_birth: string | null; occupation: string; company: string;
  account: { id: number; name: string } | null; notes: string; marketing_consent: boolean; consent_at: string | null;
  owner: UserMini | null; relationships: Relationship[]; open_leads: number; can_edit: boolean; created_at: string;
  updated_at: string; version: number; matched_existing?: boolean;
}

export interface CrmMeta {
  sources: LeadSource[]; lost_reasons: LostReason[]; tags: Tag[]; pipelines: Pipeline[];
  statuses: { value: LeadStatus; label: string }[]; priorities: { value: LeadPriority; label: string }[];
  activity_kinds: { value: ActivityKind; label: string }[]; outcomes: { value: string; label: string }[];
  requirable_fields: { value: string; label: string }[];
  templates: { key: string; name: string; stages: string[]; won_from: string }[];
  can: { create: boolean; import: boolean; export: boolean; assign: boolean; transfer: boolean; see_revenue: boolean; manage_settings: boolean; delete: boolean };
  filters: FilterField[];
}

export interface FilterField { key: string; label: string; type: "choice" | "text" | "date" | "number" | "bool"; ops: string[] }
export interface Condition { field: string; op: string; value?: string | boolean }
export interface LeadContact { id: number; name: string; phone: string; email: string; note: string; created_at: string }
export interface DeletedLead extends LeadRow { deleted_at: string; deleted_by: UserMini | null }

export interface ImportJob {
  id: number; entity: string; status: "UPLOADED" | "RUNNING" | "COMPLETED" | "FAILED" | "ROLLED_BACK"; original_name: string;
  headers: string[]; sample: Record<string, string>[]; total_rows: number; mapping: Record<string, string>;
  options: { department_id?: number | null; business_unit_id?: number | null; owner_id?: number | null; duplicates?: string; distribute?: boolean };
  department: Unit | null; processed_rows: number; created_count: number; updated_count: number; duplicate_count: number;
  error_count: number; errors: { row: number; errors: string[] }[]; created_by: UserMini | null; created_at: string;
  finished_at: string | null; rolled_back_at: string | null; fields_catalogue: { key: string; label: string; required: boolean }[];
}

// ------------------------------------------------------------------ Central Sales
export interface Campaign {
  id: number; name: string; code: string; channel: string; status: string; department: Unit | null; business_unit: Unit | null;
  target_department_ids: number[]; start_date: string | null; end_date: string | null; budget: string; spend: string;
  utm_source: string; utm_medium: string; description: string; owner: UserMini | null; can_edit: boolean; created_at: string;
  stats?: { leads: number; qualified: number; won: number; revenue: string; conversion_rate: number | null; cost_per_lead: string | null; cac: string | null };
  version: number;
}
export interface DistributionRule {
  id: number; name: string; position: number; is_active: boolean; conditions: Record<string, unknown>; method: "ROUND_ROBIN" | "LOAD" | "FIXED";
  members: UserMini[]; only_present: boolean; department: Unit | null; business_unit: Unit | null; owner: UserMini | null;
  last_assigned: UserMini | null; assigned_count: number; can_edit: boolean; version: number;
}
export interface SalesTarget {
  id: number; period: "MONTH" | "QUARTER"; period_start: string; metric: string; kpi: { id: number; key: string; name: string; unit: string } | null; target_value: string; department: Unit | null;
  business_unit: Unit | null; team: Unit | null; user: UserMini | null; level: string; is_baseline: boolean; notes: string;
  progress: { actual: string; achievement: number | null }; can_edit: boolean; version: number;
}

// ------------------------------------------------------------------ Academy
export interface Academy {
  id: number; name: string; code: string; description: string; business_unit: Unit; department: Unit;
  certificate_signatory: string; certificate_signatory_title: string; is_active: boolean;
  counts: { courses: number; batches: number; students: number };
}
export interface Course {
  id: number; academy_id: number; academy: string; category_id: number | null; category: string | null; code: string; name: string;
  description: string; fee: string; duration_weeks: number; duration_hours: number; mode: string; pass_percentage: number;
  is_active: boolean; modules: { id: number; title: string; description: string; hours: number; position: number }[];
  active_batches: number; active_students: number; version: number;
}
export interface Batch {
  id: number; code: string; name: string; academy: string; academy_id: number; course_id: number; course: { id: number; name: string; code: string };
  trainer: UserMini | null; start_date: string; end_date: string | null; days: string[]; start_time: string | null; end_time: string | null;
  capacity: number; mode: string; location: string; status: "PLANNED" | "ONGOING" | "COMPLETED" | "CANCELLED"; enrolled: number;
  can_edit: boolean; version: number;
}
export interface Enrolment {
  id: number; course: { id: number; name: string; code: string; pass_percentage: number };
  batch: { id: number; code: string; name: string; status: string } | null; status: string; enrolled_on: string;
  owner: UserMini | null; fee?: string; discount?: string; requested_discount?: string; discount_reason: string;
  discount_status: string; net_fee?: string; paid?: string; balance?: string;
  installments?: { id: number; number: number; due_date: string; amount: string; paid_amount: string; status: string }[];
  payments?: { id: number; receipt_no: string; amount: string; paid_on: string; mode: string; reference: string; received_by: UserMini | null }[];
  refunds?: { id: number; amount: string; reason: string; status: string; paid_on: string | null }[];
  admission_confirmed_at: string | null; completed_on: string | null; final_score: string | null; current_score: string | null;
  attendance_rate: number | null; certificate: { id: number; number: string; verification_code: string; issued_on: string; grade: string } | null;
  can_collect: boolean;
}
export interface StudentRow {
  id: number; code: string; name: string; phone: string; email: string; academy: string; status: string; owner: UserMini | null;
  registered_on: string; courses: { enrolment_id: number; id: number; name: string; status: string }[];
}
export interface Student extends StudentRow {
  contact_id: number; qualification: string; institution: string; guardian_name: string; guardian_phone: string;
  placement_opt_in: boolean; notes: string; enrolments: Enrolment[]; lead: { id: number; code: string } | null; can_edit: boolean;
  placements: { id: number; status: string; company: string; role_title: string; annual_package: string | null; placed_on: string | null }[];
}
export interface Session {
  id: number; date: string; start_time: string | null; end_time: string | null; topic: string; module: string | null;
  trainer: UserMini | null; is_cancelled: boolean; attendance_taken: boolean; present: number;
}

// ------------------------------------------------------------------ Approvals & automation
export interface ApprovalRequest {
  id: number; kind: string; title: string; description: string; amount: string | null; currency: string; requester: UserMini;
  department: Unit | null; status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"; current_level: number; total_levels: number;
  pending_approvers: UserMini[]; subject_label: string; subject_link: string; policy_name: string | null; decided_at: string | null;
  created_at: string; can_decide: boolean;
  actions: { id: number; level: number; actor: UserMini | null; on_behalf_of: UserMini | null; decision: string; comment: string; created_at: string }[];
}
export interface ApprovalPolicy {
  id: number; kind: string; name: string; department_id: number | null; department_name: string | null; min_amount: string;
  max_amount: string | null; auto_approve: boolean; is_active: boolean; position: number;
  steps: { level: number; approver_type: string; role_id: number | null; role_name: string | null; user_id: number | null; user_name: string | null; role_in_department: boolean }[];
}
export interface AutomationRule {
  id: number; name: string; description: string; trigger: string; department_id: number | null;
  conditions: { field: string; op: string; value?: unknown }[];
  actions: { type: string; to?: string[]; title?: string; body?: string; [k: string]: unknown }[];
  params: Record<string, number>; is_active: boolean; is_system: boolean; position: number;
  last_run: { status: string; at: string; detail: string } | null; updated_at: string;
}

// ------------------------------------------------------------------ labels
export const LEAD_STATUS: Record<LeadStatus, { label: string; tone: Tone }> = {
  NEW: { label: "New", tone: "blue" },
  CONTACTED: { label: "Contacted", tone: "amber" },
  QUALIFIED: { label: "Qualified", tone: "violet" },
  WON: { label: "Won", tone: "green" },
  LOST: { label: "Lost", tone: "red" },
};
export const LEAD_PRIORITY: Record<LeadPriority, { label: string; tone: Tone }> = {
  URGENT: { label: "Urgent", tone: "red" }, HIGH: { label: "High", tone: "orange" },
  MEDIUM: { label: "Medium", tone: "amber" }, LOW: { label: "Low", tone: "slate" },
};
/** Notion tag colour name → badge tone. */
export const COLOR_TONE: Record<TagColor, Tone> = {
  gray: "neutral", brown: "brown", orange: "orange", yellow: "amber", green: "green", blue: "blue", purple: "violet", pink: "pink", red: "red",
};
export const ACTIVITY_KIND: Record<ActivityKind, string> = {
  FOLLOW_UP: "Follow-up", CALL: "Call", MEETING: "Meeting", VISIT: "Visit", EMAIL: "Email", WHATSAPP: "WhatsApp", SMS: "SMS", NOTE: "Note",
  FEEDBACK: "Feedback", TASK: "Task",
};
export const OUTCOME: Record<string, string> = {
  CONNECTED: "Connected", NO_ANSWER: "No answer", BUSY: "Busy", CALLBACK: "Asked to call back", WRONG_NUMBER: "Wrong number",
  INTERESTED: "Interested", NOT_INTERESTED: "Not interested",
};
export const ENROLMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  REGISTERED: { label: "Registered", tone: "neutral" }, PAYMENT_PENDING: { label: "Payment pending", tone: "amber" },
  CONFIRMED: { label: "Confirmed", tone: "blue" }, IN_TRAINING: { label: "In training", tone: "violet" },
  COMPLETED: { label: "Completed", tone: "green" }, DROPPED: { label: "Dropped", tone: "red" }, CANCELLED: { label: "Cancelled", tone: "slate" },
};
export const BATCH_STATUS: Record<string, { label: string; tone: Tone }> = {
  PLANNED: { label: "Planned", tone: "neutral" }, ONGOING: { label: "Ongoing", tone: "blue" },
  COMPLETED: { label: "Completed", tone: "green" }, CANCELLED: { label: "Cancelled", tone: "red" },
};
export const INSTALLMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "Due", tone: "neutral" }, PARTIAL: { label: "Part paid", tone: "amber" }, PAID: { label: "Paid", tone: "green" },
  OVERDUE: { label: "Overdue", tone: "red" }, WAIVED: { label: "Waived", tone: "slate" },
};
export const APPROVAL_KIND: Record<string, string> = {
  LEAD_REASSIGNMENT: "Lead reassignment", DISCOUNT: "Discount", REFUND: "Refund", EXPENSE: "Expense", PURCHASE: "Purchase",
  QUOTATION: "Quotation", CONTRACT: "Contract", SALARY: "Salary change", FINANCIAL_ADJUSTMENT: "Financial adjustment", LEAVE: "Leave",
};
export const APPROVAL_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "Pending", tone: "amber" }, APPROVED: { label: "Approved", tone: "green" },
  REJECTED: { label: "Rejected", tone: "red" }, CANCELLED: { label: "Cancelled", tone: "slate" },
};
export const CAMPAIGN_CHANNEL: Record<string, string> = {
  GOOGLE_ADS: "Google Ads", META_ADS: "Meta ads", LINKEDIN: "LinkedIn", SEO: "SEO / organic", EMAIL: "Email", WHATSAPP: "WhatsApp",
  SMS: "SMS", EVENT: "Event / seminar", REFERRAL: "Referral programme", PRINT: "Print / outdoor", OTHER: "Other",
};
export const TARGET_METRIC: Record<string, string> = {
  NEW_LEADS: "New leads", QUALIFIED: "Qualified leads", CONVERSIONS: "Conversions", REVENUE: "Revenue won (₹)", MEETINGS: "Meetings held",
  CALLS: "Calls made", FOLLOW_UPS: "Follow-ups completed", ADMISSIONS: "Paid admissions", FEE_COLLECTION: "Fee collection (₹)",
};
export const MONEY_METRICS = new Set(["REVENUE", "FEE_COLLECTION"]);
export const METHOD: Record<string, string> = { ROUND_ROBIN: "Round robin", LOAD: "Lowest workload", FIXED: "Fixed person" };

// ------------------------------------------------------------------ hooks
export function useCrmMeta(enabled = true) {
  return useQuery({ queryKey: ["crm-meta"], queryFn: () => api.get<CrmMeta>("/crm/meta"), staleTime: 5 * 60_000, enabled });
}

export function useAcademies(enabled = true) {
  return useQuery({ queryKey: ["academies"], queryFn: () => api.get<Academy[]>("/academy/academies"), staleTime: 5 * 60_000, enabled });
}
