"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { ACTIVITY_KIND, OUTCOME, useCrmMeta, type Activity, type ActivityKind, type Lead, type LeadRow, type Stage } from "@/lib/crm";
import { useBusinessUnits, useDepartments, useOnChange, usePeoplePicker } from "@/lib/hooks";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { defaultNextFollowUp, fromLocalInput } from "./bits";

type Errors = Record<string, string>;
const errorsOf = (e: unknown): Errors => e instanceof ApiError ? Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]])) : {};

function useInvalidateLead(id?: number) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["leads"] });
    qc.invalidateQueries({ queryKey: ["planner"] });
    qc.invalidateQueries({ queryKey: ["activities"] });
    if (id) { qc.invalidateQueries({ queryKey: ["lead", id] }); qc.invalidateQueries({ queryKey: ["lead-timeline", id] }); }
  };
}

const LOGGABLE: ActivityKind[] = ["CALL", "MEETING", "VISIT", "WHATSAPP", "EMAIL", "SMS", "NOTE", "FEEDBACK"];

/** Record an interaction that already happened, and (for open leads) set the next step in the same breath. */
export function LogActivityDialog({ lead, open, onOpenChange, kind: initialKind = "CALL" }: { lead: Lead; open: boolean; onOpenChange: (o: boolean) => void; kind?: ActivityKind }) {
  const invalidate = useInvalidateLead(lead.id);
  const [f, setF] = useState({ kind: initialKind, outcome: "", direction: "OUT", location: "", subject: "", body: "", duration_minutes: "", rating: "", next_action: lead.next_action, next_follow_up_at: defaultNextFollowUp() });
  const [errors, setErrors] = useState<Errors>({});
  const isOpen = lead.status !== "WON" && lead.status !== "LOST";
  useOnChange(open ? `log:${initialKind}` : null, () => {
    setErrors({});
    setF({ kind: initialKind, outcome: "", direction: "OUT", location: "", subject: "", body: "", duration_minutes: "", rating: "", next_action: lead.next_action || "Follow up", next_follow_up_at: defaultNextFollowUp() });
  });
  const save = useMutation({
    mutationFn: () => api.post<Activity>(`/crm/leads/${lead.id}/log`, {
      kind: f.kind, outcome: f.outcome, subject: f.subject, body: f.body,
      duration_minutes: f.duration_minutes ? Number(f.duration_minutes) : null,
      ...(f.kind === "CALL" ? { direction: f.direction } : {}),
      ...(f.kind === "MEETING" || f.kind === "VISIT" ? { location: f.location } : {}),
      ...(f.kind === "FEEDBACK" && f.rating ? { rating: Number(f.rating) } : {}),
      ...(isOpen && f.next_follow_up_at ? { next_follow_up_at: fromLocalInput(f.next_follow_up_at), next_action: f.next_action } : {}),
    }),
    meta: { form: true },
    onSuccess: () => { toast.success(`${ACTIVITY_KIND[f.kind]} logged`); invalidate(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const contactKind = ["CALL", "MEETING", "VISIT", "WHATSAPP", "SMS", "EMAIL"].includes(f.kind);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Log activity · ${lead.name}`}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="log-form" loading={save.isPending}>Save</Button></>}>
      <form id="log-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Type" error={errors.kind}>
          <Select value={f.kind} onChange={set("kind")}>{LOGGABLE.map((k) => <option key={k} value={k}>{ACTIVITY_KIND[k]}</option>)}</Select>
        </Field>
        {contactKind ? (
          <Field label="Outcome" error={errors.outcome}>
            <Select value={f.outcome} onChange={set("outcome")}><option value="">—</option>{Object.entries(OUTCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
        ) : f.kind === "FEEDBACK" ? (
          <Field label="Rating (1–5)" error={errors.rating}><Select value={f.rating} onChange={set("rating")}><option value="">—</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)}</option>)}</Select></Field>
        ) : <div />}
        <Field label="Summary" className="sm:col-span-2" error={errors.subject}><Input value={f.subject} onChange={set("subject")} placeholder={f.kind === "CALL" ? "Discussed pricing" : ""} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} value={f.body} onChange={set("body")} /></Field>
        {f.kind === "CALL" && <Field label="Direction"><Select value={f.direction} onChange={set("direction")}><option value="OUT">Outgoing</option><option value="IN">Incoming</option></Select></Field>}
        {(f.kind === "MEETING" || f.kind === "VISIT") && <Field label="Location" error={errors.location}><Input maxLength={200} value={f.location} onChange={set("location")} placeholder={f.kind === "VISIT" ? "Our office, client site…" : ""} /></Field>}
        {(f.kind === "CALL" || f.kind === "MEETING" || f.kind === "VISIT") && <Field label="Duration (minutes)" error={errors.duration_minutes}><Input type="number" min="0" inputMode="numeric" value={f.duration_minutes} onChange={set("duration_minutes")} /></Field>}
        {isOpen && (
          <>
            <p className="pt-1 text-[12px] font-medium text-subtle sm:col-span-2">Next step</p>
            <Field label="Next action" error={errors.next_action}><Input value={f.next_action} onChange={set("next_action")} /></Field>
            <Field label="When" error={errors.next_follow_up_at}><Input type="datetime-local" value={f.next_follow_up_at} onChange={set("next_follow_up_at")} /></Field>
          </>
        )}
      </form>
    </Dialog>
  );
}

/** Close a planned follow-up. Open leads must get their next follow-up here (SRS Module 3). */
export function CompleteActivityDialog({ activity, open, onOpenChange }: { activity: Activity | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const invalidate = useInvalidateLead(activity?.lead?.id);
  const [f, setF] = useState({ outcome: "", notes: "", next_action: "", next_follow_up_at: defaultNextFollowUp() });
  const [errors, setErrors] = useState<Errors>({});
  const needsNext = !!activity?.lead && activity.lead.status !== "WON" && activity.lead.status !== "LOST";
  useOnChange(open ? activity?.id : null, () => { setErrors({}); setF({ outcome: "", notes: "", next_action: "Follow up", next_follow_up_at: defaultNextFollowUp() }); });
  const save = useMutation({
    mutationFn: () => api.post(`/crm/activities/${activity!.id}/complete`, {
      outcome: f.outcome, notes: f.notes, ...(needsNext ? { next_follow_up_at: fromLocalInput(f.next_follow_up_at), next_action: f.next_action } : {}),
    }),
    meta: { form: true },
    onSuccess: () => { toast.success("Marked done"); invalidate(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={activity ? `Done: ${activity.subject}` : "Done"} description={activity?.lead ? `${activity.lead.code} ${activity.lead.name}` : undefined}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="done-form" loading={save.isPending}>Mark done</Button></>}>
      <form id="done-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Outcome" error={errors.outcome}>
          <Select value={f.outcome} onChange={set("outcome")}><option value="">—</option>{Object.entries(OUTCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <div />
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} value={f.notes} onChange={set("notes")} /></Field>
        {needsNext && (
          <>
            <p className="pt-1 text-[12px] font-medium text-subtle sm:col-span-2">Next follow-up (required while the lead is open)</p>
            <Field label="Next action" error={errors.next_action}><Input value={f.next_action} onChange={set("next_action")} /></Field>
            <Field label="When" error={errors.next_follow_up_at}><Input type="datetime-local" value={f.next_follow_up_at} onChange={set("next_follow_up_at")} /></Field>
          </>
        )}
      </form>
    </Dialog>
  );
}

/** Schedule a call, meeting or task on a lead (or a personal one with no lead). */
export function ScheduleDialog({ lead, open, onOpenChange }: { lead?: Lead; open: boolean; onOpenChange: (o: boolean) => void }) {
  const invalidate = useInvalidateLead(lead?.id);
  const [f, setF] = useState({ kind: "CALL" as ActivityKind, subject: "", body: "", due_at: defaultNextFollowUp(), location: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? "s" : null, () => { setErrors({}); setF({ kind: "CALL", subject: "", body: "", due_at: defaultNextFollowUp(), location: "" }); });
  const save = useMutation({
    mutationFn: () => api.post("/crm/activities", { ...f, due_at: fromLocalInput(f.due_at), lead_id: lead?.id ?? null }),
    meta: { form: true },
    onSuccess: () => { toast.success("Scheduled"); invalidate(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={lead ? `Schedule · ${lead.name}` : "New task"}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="sched-form" loading={save.isPending}>Schedule</Button></>}>
      <form id="sched-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Type"><Select value={f.kind} onChange={set("kind")}>{(["CALL", "MEETING", "VISIT", "FOLLOW_UP", "WHATSAPP", "EMAIL", "TASK"] as ActivityKind[]).map((k) => <option key={k} value={k}>{ACTIVITY_KIND[k]}</option>)}</Select></Field>
        <Field label="When" error={errors.due_at}><Input type="datetime-local" value={f.due_at} onChange={set("due_at")} /></Field>
        <Field label="Subject" required className="sm:col-span-2" error={errors.subject}><Input autoFocus value={f.subject} onChange={set("subject")} /></Field>
        {(f.kind === "MEETING" || f.kind === "VISIT") && <Field label="Location" className="sm:col-span-2"><Input maxLength={200} value={f.location} onChange={set("location")} placeholder="Office, Google Meet link…" /></Field>}
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.body} onChange={set("body")} /></Field>
      </form>
    </Dialog>
  );
}

/** Reassign within the division, or transfer to another department. Without authority it becomes an approval request. */
export function AssignDialog({ lead, mode, open, onOpenChange }: { lead: Lead; mode: "assign" | "transfer"; open: boolean; onOpenChange: (o: boolean) => void }) {
  const invalidate = useInvalidateLead(lead.id);
  const people = usePeoplePicker("leads.view");
  const depts = useDepartments();
  const units = useBusinessUnits();
  const [f, setF] = useState({ owner_id: "", department_id: "", business_unit_id: "", reason: "" });
  const [errors, setErrors] = useState<Errors>({});
  const direct = mode === "assign" ? lead.permissions.assign : lead.permissions.transfer;
  useOnChange(open ? mode : null, () => { setErrors({}); setF({ owner_id: "", department_id: "", business_unit_id: "", reason: "" }); });
  const save = useMutation({
    mutationFn: () => api.post<{ approval_request?: number }>(`/crm/leads/${lead.id}/${mode}`, {
      owner_id: f.owner_id ? Number(f.owner_id) : null, reason: f.reason,
      ...(mode === "transfer" ? { department_id: Number(f.department_id) || null, business_unit_id: Number(f.business_unit_id) || null } : {}),
    }),
    meta: { form: true },
    onSuccess: (r) => {
      toast.success(r && "approval_request" in r && r.approval_request ? "Sent for approval" : mode === "assign" ? "Lead reassigned" : "Lead transferred");
      invalidate(); onOpenChange(false);
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const deptUnits = (units.data ?? []).filter((u) => String(u.department_id) === f.department_id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={mode === "assign" ? "Reassign lead" : "Transfer to another department"}
      description={direct ? undefined : "You can't do this directly, so it will go to your manager for approval."}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="assign-form" loading={save.isPending}>{direct ? (mode === "assign" ? "Reassign" : "Transfer") : "Request approval"}</Button></>}>
      <form id="assign-form" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {mode === "transfer" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Department" required error={errors.department_id}>
              <Select value={f.department_id} onChange={(e) => setF((s) => ({ ...s, department_id: e.target.value, business_unit_id: "" }))}>
                <option value="">Choose…</option>
                {depts.data?.filter((d) => d.id !== lead.department_id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label="Business unit" error={errors.business_unit_id}>
              <Select value={f.business_unit_id} onChange={set("business_unit_id")} disabled={!deptUnits.length}>
                <option value="">{deptUnits.length ? "Department-wide" : "—"}</option>
                {deptUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </Field>
          </div>
        )}
        <Field label={mode === "transfer" ? "New owner (optional)" : "New owner"} error={errors.owner_id}>
          <Select value={f.owner_id} onChange={set("owner_id")}>
            <option value="">{mode === "transfer" ? "Let the department assign it" : "Unassigned"}</option>
            {people.data?.filter((p) => p.id !== lead.owner?.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.role_name ? ` · ${p.role_name}` : ""}</option>)}
          </Select>
        </Field>
        <Field label="Reason" required={!!lead.owner || mode === "transfer"} error={errors.reason}><Textarea rows={2} value={f.reason} onChange={set("reason")} placeholder="Recorded in the lead's history" /></Field>
      </form>
    </Dialog>
  );
}

/** Moving to a Lost stage needs a reason. */
export function LostDialog({ lead, stage, open, onOpenChange, onDone }: { lead: LeadRow; stage: Stage | null; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const invalidate = useInvalidateLead(lead.id);
  const meta = useCrmMeta(open);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/crm/leads/${lead.id}/move`, { stage_id: stage!.id, lost_reason_id: Number(reason), lost_note: note, version: lead.version }),
    onSuccess: () => { toast.success("Marked as lost"); invalidate(); onDone?.(); onOpenChange(false); },
  });
  const reasons = (meta.data?.lost_reasons ?? []).filter((r) => !r.department_id || r.department_id === lead.department?.id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Mark ${lead.code} as lost`} size="sm"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" missing={!reason && "Choose a reason"} loading={save.isPending} onClick={() => save.mutate()}>Mark lost</Button></>}>
      <div className="grid gap-4">
        <Field label="Reason" required><Select value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Choose…</option>{reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Note"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
