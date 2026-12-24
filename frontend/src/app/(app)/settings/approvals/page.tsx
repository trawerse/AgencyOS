"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { APPROVAL_KIND, type ApprovalPolicy } from "@/lib/crm";
import { fmtShortDate, formatINR } from "@/lib/format";
import { useDepartments, useOnChange, usePeoplePicker, useRoles } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import type { UserMini } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Switch } from "@/components/ui/input";
import { ConfirmDialog, Skeleton } from "@/components/ui/misc";
import { Section } from "@/features/settings/section";

interface Catalogue { kinds: { value: string; label: string; manual: boolean }[]; approver_types: { value: string; label: string }[] }
interface Delegation { id: number; user: UserMini; delegate: UserMini; start_date: string; end_date: string; kinds: string[]; reason: string; is_active: boolean }
type Step = ApprovalPolicy["steps"][number];
const errText = (e: unknown) => (e instanceof ApiError && e.body && typeof e.body === "object" ? Object.values(e.body as Record<string, unknown>).flat().map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v))).join(" ") : errorMessage(e));

export default function ApprovalSettingsPage() {
  const me = useMe();
  return (
    <div className="flex flex-col gap-12">
      {(hasPermission(me, "approvals.view") || hasPermission(me, "approvals.edit")) && <Policies />}
      <Delegations />
    </div>
  );
}

function Policies() {
  const me = useMe();
  const qc = useQueryClient();
  const canEdit = hasPermission(me, "approvals.edit", "all");
  const list = useQuery({ queryKey: ["approval-policies"], queryFn: () => api.get<ApprovalPolicy[]>("/approvals/policies") });
  const cat = useQuery({ queryKey: ["approval-catalogue"], queryFn: () => api.get<Catalogue>("/approvals/policies/catalogue"), staleTime: Infinity });
  const [editing, setEditing] = useState<ApprovalPolicy | "new" | null>(null);
  const toggle = useMutation({
    mutationFn: (p: ApprovalPolicy) => api.patch(`/approvals/policies/${p.id}`, { is_active: !p.is_active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["approval-policies"] }),
    onError: (e) => toast.error(errText(e)),
  });
  const range = (p: ApprovalPolicy) => (Number(p.min_amount) === 0 && p.max_amount === null ? "Any amount" : p.max_amount === null ? `Above ${formatINR(p.min_amount, { decimals: 0 })}` : `${formatINR(p.min_amount, { decimals: 0 })} – ${formatINR(p.max_amount, { decimals: 0 })}`);
  const stepText = (s: Step) => s.user_name ?? s.role_name ?? cat.data?.approver_types.find((t) => t.value === s.approver_type)?.label ?? s.approver_type;
  const byKind = Object.entries((list.data ?? []).reduce<Record<string, ApprovalPolicy[]>>((acc, p) => ((acc[p.kind] ??= []).push(p), acc), {}));

  return (
    <Section title="Approval policies" description="Delegation of authority: who approves what, by amount and department. The most specific matching policy wins."
      action={canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing("new")}><PlusIcon /> New policy</Button>}>
      {!list.data ? <Skeleton className="h-80" /> : (
        <div className="flex flex-col gap-6">
          {byKind.map(([kind, ps]) => (
            <div key={kind}>
              <h3 className="mb-1 text-[13px] font-semibold text-muted">{APPROVAL_KIND[kind] ?? kind}</h3>
              <div className="rows">
                {ps!.sort((a, b) => a.position - b.position || Number(a.min_amount) - Number(b.min_amount)).map((p) => (
                  <div key={p.id} className="flex min-h-[48px] items-center gap-3 px-1 py-2 text-[14px]">
                    <button type="button" onClick={() => setEditing(p)} className="min-w-0 flex-1 text-left">
                      <p className="truncate font-medium">{p.name}{p.department_name && <Badge tone="blue" className="ml-1.5">{p.department_name}</Badge>}</p>
                      <p className="truncate text-[12px] text-muted">{range(p)} · {p.auto_approve ? "approved automatically" : p.steps.map(stepText).join(" → ")}</p>
                    </button>
                    <Switch checked={p.is_active} disabled={!canEdit || toggle.isPending} onCheckedChange={() => toggle.mutate(p)} label={`${p.name} active`} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {cat.data && <PolicyDialog cat={cat.data} policy={editing === "new" ? undefined : editing ?? undefined} canEdit={canEdit} open={!!editing} onOpenChange={(o) => !o && setEditing(null)} />}
    </Section>
  );
}

function PolicyDialog({ cat, policy, canEdit, open, onOpenChange }: { cat: Catalogue; policy?: ApprovalPolicy; canEdit: boolean; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const depts = useDepartments();
  const roles = useRoles(open);
  const people = usePeoplePicker();
  const blank = { kind: "EXPENSE", name: "", department_id: "", min_amount: "0", max_amount: "", auto_approve: false, is_active: true, position: 0, steps: [{ level: 1, approver_type: "MANAGER", role_id: null, role_name: null, user_id: null, user_name: null, role_in_department: true }] as Step[] };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  useOnChange(open ? `p-${policy?.id ?? "new"}` : null, () => {
    setErr(null);
    setF(policy ? { kind: policy.kind, name: policy.name, department_id: String(policy.department_id ?? ""), min_amount: policy.min_amount, max_amount: policy.max_amount ?? "", auto_approve: policy.auto_approve, is_active: policy.is_active, position: policy.position, steps: policy.steps } : blank);
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, department_id: f.department_id ? Number(f.department_id) : null, max_amount: f.max_amount === "" ? null : f.max_amount,
        steps: f.auto_approve ? [] : f.steps.map((s) => ({ approver_type: s.approver_type, role_id: s.approver_type === "ROLE" ? s.role_id : null, user_id: s.approver_type === "USER" ? s.user_id : null, role_in_department: s.role_in_department })) };
      return policy ? api.put(`/approvals/policies/${policy.id}`, body) : api.post("/approvals/policies", body);
    },
    onSuccess: () => { toast.success("Saved"); qc.invalidateQueries({ queryKey: ["approval-policies"] }); onOpenChange(false); },
    onError: (e) => setErr(errText(e)),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/approvals/policies/${policy!.id}`),
    onSuccess: () => { toast.success("Deleted"); qc.invalidateQueries({ queryKey: ["approval-policies"] }); setDeleting(false); onOpenChange(false); },
    onError: (e) => toast.error(errText(e)),
  });
  const setStep = (i: number, patch: Partial<Step>) => setF((s) => ({ ...s, steps: s.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={policy ? policy.name : "New approval policy"} size="lg"
      footer={<>
        {policy && canEdit && <Button variant="ghost" className="mr-auto" onClick={() => setDeleting(true)}><TrashIcon /> Delete</Button>}
        <Button variant="ghost" onClick={() => onOpenChange(false)}>{canEdit ? "Cancel" : "Close"}</Button>
        {canEdit && <Button variant="primary" loading={save.isPending} missing={!f.name.trim() && "Enter a name"} onClick={() => save.mutate()}>Save</Button>}
      </>}>
      <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Applies to"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{cat.kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</Select></Field>
        <Field label="Department"><Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}><option value="">Every department</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Order" hint="Lower is checked first among equals"><Input type="number" value={f.position} onChange={(e) => setF({ ...f, position: Number(e.target.value) })} /></Field>
        <Field label="From amount (₹)"><Input type="number" min="0" value={f.min_amount} onChange={(e) => setF({ ...f, min_amount: e.target.value })} /></Field>
        <Field label="Up to amount (₹)" hint="Empty for no upper limit"><Input type="number" min="0" value={f.max_amount} onChange={(e) => setF({ ...f, max_amount: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-[14px] sm:col-span-2"><Checkbox checked={f.auto_approve} onChange={(e) => setF({ ...f, auto_approve: e.target.checked })} /> Approve automatically (no steps)</label>
        {!f.auto_approve && (
          <div className="flex flex-col gap-2 sm:col-span-2">
            <p className="text-[12px] font-medium text-subtle">Approved in order by</p>
            {f.steps.map((s, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <span className="w-14 text-[12px] text-muted">Level {i + 1}</span>
                <Select className="w-48" value={s.approver_type} onChange={(e) => setStep(i, { approver_type: e.target.value })}>{cat.approver_types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>
                {s.approver_type === "ROLE" && (
                  <>
                    <Select className="w-44" value={s.role_id ?? ""} onChange={(e) => setStep(i, { role_id: e.target.value ? Number(e.target.value) : null })}><option value="">Role…</option>{(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
                    <label className="flex items-center gap-1.5 text-[13px]"><Checkbox checked={s.role_in_department} onChange={(e) => setStep(i, { role_in_department: e.target.checked })} /> in the requester&apos;s department</label>
                  </>
                )}
                {s.approver_type === "USER" && <Select className="w-48" value={s.user_id ?? ""} onChange={(e) => setStep(i, { user_id: e.target.value ? Number(e.target.value) : null })}><option value="">Person…</option>{(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select>}
                {f.steps.length > 1 && <Button size="icon" variant="ghost" aria-label="Remove level" onClick={() => setF((x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) }))}><XIcon /></Button>}
              </div>
            ))}
            {canEdit && <Button size="sm" variant="ghost" className="self-start" onClick={() => setF((x) => ({ ...x, steps: [...x.steps, { level: x.steps.length + 1, approver_type: "DEPT_HEAD", role_id: null, role_name: null, user_id: null, user_name: null, role_in_department: true }] }))}><PlusIcon /> Level</Button>}
          </div>
        )}
        {err && <Callout tone="red" className="sm:col-span-2">{err}</Callout>}
      </fieldset>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} danger title="Delete this policy?" description="Requests already in progress keep their approvers." confirmLabel="Delete" loading={del.isPending} onConfirm={() => del.mutate()} />
    </Dialog>
  );
}

function Delegations() {
  const me = useMe();
  const qc = useQueryClient();
  const people = usePeoplePicker();
  const list = useQuery({ queryKey: ["approval-delegations"], queryFn: () => api.get<Delegation[]>("/approvals/delegations") });
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ delegate_id: "", start_date: today, end_date: today, reason: "" });
  const [adding, setAdding] = useState(false);
  const create = useMutation({
    mutationFn: () => api.post("/approvals/delegations", { ...f, delegate_id: Number(f.delegate_id), kinds: [] }),
    onSuccess: () => { toast.success("Delegation saved"); qc.invalidateQueries({ queryKey: ["approval-delegations"] }); setAdding(false); },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/approvals/delegations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["approval-delegations"] }),
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Section title="Delegate my approvals" description="Away? Approvals that would come to you go to someone else for those dates. Both of you are recorded on each decision."
      action={<Button size="sm" variant="ghost" onClick={() => setAdding(true)}><PlusIcon /> Delegate</Button>}>
      {!list.data ? <Skeleton className="h-20" /> : !list.data.length ? <p className="text-[14px] text-subtle">No delegations.</p> : (
        <div className="rows">
          {list.data.map((d) => (
            <div key={d.id} className="flex min-h-[44px] items-center gap-3 px-1 text-[14px]">
              <span className="min-w-0 flex-1 truncate">{d.user.id === me.id ? "My approvals" : `${d.user.full_name}'s approvals`} → <span className="font-medium">{d.delegate.id === me.id ? "me" : d.delegate.full_name}</span>{d.reason && <span className="text-muted"> · {d.reason}</span>}</span>
              <span className="text-[13px] text-muted">{fmtShortDate(d.start_date)} – {fmtShortDate(d.end_date)}</span>
              {d.user.id === me.id && <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => remove.mutate(d.id)}><TrashIcon /></Button>}
            </div>
          ))}
        </div>
      )}
      <Dialog open={adding} onOpenChange={setAdding} title="Delegate my approvals"
        footer={<><Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" loading={create.isPending} missing={!f.delegate_id && "Choose who to delegate to"} onClick={() => create.mutate()}>Save</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="To" required className="sm:col-span-2"><Select value={f.delegate_id} onChange={(e) => setF({ ...f, delegate_id: e.target.value })}><option value="">Choose…</option>{(people.data ?? []).filter((p) => p.id !== me.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>
          <Field label="From"><Input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
          <Field label="Until"><Input type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
          <Field label="Reason" className="sm:col-span-2"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="On leave" /></Field>
        </div>
      </Dialog>
    </Section>
  );
}
