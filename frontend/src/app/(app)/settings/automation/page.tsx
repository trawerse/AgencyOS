"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LightningIcon, PlusIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { AutomationRule } from "@/lib/crm";
import { fmtRelative } from "@/lib/format";
import { useDepartments, useOnChange } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, Skeleton } from "@/components/ui/misc";
import { Section } from "@/features/settings/section";

interface Catalogue {
  triggers: { value: string; label: string; scheduled: boolean; params: string[]; fields: string[] }[];
  recipients: { value: string; label: string }[];
  actions: string[]; ops: string[]; settable: string[];
}
type Cond = AutomationRule["conditions"][number];
type Act = AutomationRule["actions"][number];

const ACTION_LABEL: Record<string, string> = { notify: "Notify", escalate: "Escalate", create_task: "Create a follow-up task", set_field: "Set a field", send_message: "Send a message" };
const OP_LABEL: Record<string, string> = { eq: "is", neq: "is not", in: "is one of", not_in: "is none of", contains: "contains", gte: "≥", lte: "≤", empty: "is empty", not_empty: "is not empty" };
const PARAM_LABEL: Record<string, string> = { minutes_before: "Minutes before", hours_overdue: "Hours overdue", days_before: "Days before", grace_days: "Grace days" };
const LIST_OPS = new Set(["in", "not_in"]);
const NO_VALUE = new Set(["empty", "not_empty"]);

export default function AutomationSettingsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const canEdit = hasPermission(me, "automation.edit");
  const rules = useQuery({ queryKey: ["automation-rules"], queryFn: () => api.get<AutomationRule[]>("/automation/rules"), enabled: hasPermission(me, "automation.view") || canEdit });
  const cat = useQuery({ queryKey: ["automation-catalogue"], queryFn: () => api.get<Catalogue>("/automation/rules/catalogue"), staleTime: Infinity, enabled: rules.isSuccess });
  const depts = useDepartments();
  const [editing, setEditing] = useState<AutomationRule | "new" | null>(null);
  const toggle = useMutation({
    mutationFn: (r: AutomationRule) => api.patch(`/automation/rules/${r.id}`, { is_active: !r.is_active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["automation-rules"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!hasPermission(me, "automation.view") && !canEdit) return <EmptyState title="Not available" description="You don't manage automation." />;
  const label = (t: string) => cat.data?.triggers.find((x) => x.value === t)?.label ?? t;

  return (
    <Section title="Automation" description="When something happens, notify people, create follow-ups or escalate. Built-in rules can be switched off or tuned; add your own for a department."
      action={canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing("new")}><PlusIcon /> New rule</Button>}>
      {!rules.data ? <Skeleton className="h-80" /> : (
        <div className="rows">
          {rules.data.map((r) => (
            <div key={r.id} className="flex min-h-[52px] items-center gap-3 px-1 py-2 text-[14px]">
              <LightningIcon className="size-4 shrink-0 text-muted" />
              <button type="button" onClick={() => setEditing(r)} className="min-w-0 flex-1 text-left">
                <p className="truncate font-medium">{r.name}{r.is_system && <Badge tone="neutral" className="ml-1.5">Built in</Badge>}{r.department_id && <Badge tone="blue" className="ml-1.5">{depts.data?.find((d) => d.id === r.department_id)?.code}</Badge>}</p>
                <p className="truncate text-[12px] text-muted">
                  When: {label(r.trigger)}{r.conditions.length > 0 && ` · ${r.conditions.length} condition${r.conditions.length === 1 ? "" : "s"}`} · {r.actions.map((a) => ACTION_LABEL[a.type]?.toLowerCase() ?? a.type).join(", ")}
                  {r.last_run && <> · last ran {fmtRelative(r.last_run.at)}{r.last_run.status === "FAILED" && <span className="text-danger-fg"> (failed)</span>}</>}
                </p>
              </button>
              <Switch checked={r.is_active} disabled={!canEdit || toggle.isPending} onCheckedChange={() => toggle.mutate(r)} label={`${r.name} active`} />
            </div>
          ))}
        </div>
      )}
      {cat.data && <RuleDialog cat={cat.data} rule={editing === "new" ? undefined : editing ?? undefined} canEdit={canEdit} open={!!editing} onOpenChange={(o) => !o && setEditing(null)} />}
    </Section>
  );
}

function RuleDialog({ cat, rule, canEdit, open, onOpenChange }: { cat: Catalogue; rule?: AutomationRule; canEdit: boolean; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const depts = useDepartments();
  const runs = useQuery({ queryKey: ["automation-runs", rule?.id], queryFn: () => api.get<{ id: number; status: string; detail: string; target_type: string; target_id: number; created_at: string }[]>(`/automation/rules/${rule!.id}/runs`), enabled: open && !!rule });
  const blank = { name: "", description: "", trigger: "lead.created", department_id: "", is_active: true, params: {} as Record<string, number>, conditions: [] as Cond[], actions: [{ type: "notify", to: ["assignee"], title: "", body: "" }] as Act[] };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  useOnChange(open ? `r-${rule?.id ?? "new"}` : null, () => {
    setErr(null);
    setF(rule ? { name: rule.name, description: rule.description, trigger: rule.trigger, department_id: String(rule.department_id ?? ""), is_active: rule.is_active, params: rule.params, conditions: rule.conditions, actions: rule.actions } : blank);
  });
  const trig = cat.triggers.find((t) => t.value === f.trigger);
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, department_id: f.department_id ? Number(f.department_id) : null };
      return rule ? api.patch(`/automation/rules/${rule.id}`, body) : api.post("/automation/rules", body);
    },
    onSuccess: () => { toast.success("Saved"); qc.invalidateQueries({ queryKey: ["automation-rules"] }); onOpenChange(false); },
    onError: (e) => setErr(e instanceof ApiError && e.body && typeof e.body === "object" ? Object.values(e.body as Record<string, unknown>).flat().join(" ") : errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/automation/rules/${rule!.id}`),
    onSuccess: () => { toast.success("Deleted"); qc.invalidateQueries({ queryKey: ["automation-rules"] }); setDeleting(false); onOpenChange(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setCond = (i: number, patch: Partial<Cond>) => setF((s) => ({ ...s, conditions: s.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const setAct = (i: number, patch: Partial<Act>) => setF((s) => ({ ...s, actions: s.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const ro = !canEdit;
  const chip = "rounded-md px-2 py-0.5 text-[12px] shadow-[inset_0_0_0_1px_var(--border)] aria-pressed:bg-[var(--c-blue-bg)] aria-pressed:text-[var(--c-blue)] aria-pressed:shadow-none disabled:opacity-60";

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={rule ? rule.name : "New automation rule"} size="lg"
      footer={<>
        {rule && !rule.is_system && canEdit && <Button variant="ghost" className="mr-auto" onClick={() => setDeleting(true)}><TrashIcon /> Delete</Button>}
        <Button variant="ghost" onClick={() => onOpenChange(false)}>{ro ? "Close" : "Cancel"}</Button>
        {!ro && <Button variant="primary" loading={save.isPending} missing={!f.name.trim() && "Enter a name"} onClick={() => save.mutate()}>Save</Button>}
      </>}>
      <fieldset disabled={ro} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="When"><Select value={f.trigger} disabled={!!rule?.is_system} onChange={(e) => setF({ ...f, trigger: e.target.value, params: {}, conditions: [] })}>{cat.triggers.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
        <Field label="Only for department"><Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}><option value="">Every department</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        {trig?.params.map((p) => (
          <Field key={p} label={PARAM_LABEL[p] ?? p}><Input type="number" min="0" value={f.params[p] ?? ""} onChange={(e) => setF({ ...f, params: { ...f.params, [p]: Number(e.target.value) } })} /></Field>
        ))}

        <div className="sm:col-span-2">
          <p className="mb-1.5 text-[12px] font-medium text-subtle">Only if (all must hold)</p>
          {f.conditions.map((c, i) => (
            <div key={i} className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <Select className="w-52" value={c.field} onChange={(e) => setCond(i, { field: e.target.value })}>{[...new Set([c.field, ...(trig?.fields ?? [])])].filter(Boolean).map((x) => <option key={x} value={x}>{x}</option>)}</Select>
              <Select className="w-32" value={c.op} onChange={(e) => setCond(i, { op: e.target.value })}>{cat.ops.map((o) => <option key={o} value={o}>{OP_LABEL[o] ?? o}</option>)}</Select>
              {!NO_VALUE.has(c.op) && (
                <Input className="w-44" placeholder={LIST_OPS.has(c.op) ? "HIGH, URGENT" : "value"} value={Array.isArray(c.value) ? c.value.join(", ") : String(c.value ?? "")}
                  onChange={(e) => setCond(i, { value: LIST_OPS.has(c.op) ? e.target.value.split(",").map((x) => x.trim()).filter(Boolean) : e.target.value })} />
              )}
              <Button size="icon" variant="ghost" aria-label="Remove condition" onClick={() => setF((s) => ({ ...s, conditions: s.conditions.filter((_, j) => j !== i) }))}><XIcon /></Button>
            </div>
          ))}
          {(trig?.fields.length ?? 0) > 0 && !ro && <Button size="sm" variant="ghost" onClick={() => setF((s) => ({ ...s, conditions: [...s.conditions, { field: trig!.fields[0], op: "eq", value: "" }] }))}><PlusIcon /> Condition</Button>}
          {!trig?.fields.length && <p className="text-[12px] text-subtle">This trigger has no conditions.</p>}
        </div>

        <div className="flex flex-col gap-3 sm:col-span-2">
          <p className="text-[12px] font-medium text-subtle">Then</p>
          {f.actions.map((a, i) => (
            <div key={i} className="rounded-lg p-3 shadow-[inset_0_0_0_1px_var(--border)]">
              <div className="mb-2 flex items-center gap-2">
                <Select className="w-56" value={a.type} onChange={(e) => setAct(i, { type: e.target.value })}>{cat.actions.map((t) => <option key={t} value={t}>{ACTION_LABEL[t] ?? t}</option>)}</Select>
                {f.actions.length > 1 && <Button size="icon" variant="ghost" className="ml-auto" aria-label="Remove action" onClick={() => setF((s) => ({ ...s, actions: s.actions.filter((_, j) => j !== i) }))}><XIcon /></Button>}
              </div>
              {["notify", "escalate", "create_task"].includes(a.type) && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {cat.recipients.map((r) => {
                    const on = (a.to ?? []).includes(r.value);
                    return <button key={r.value} type="button" aria-pressed={on} className={chip} onClick={() => setAct(i, { to: on ? (a.to ?? []).filter((x) => x !== r.value) : [...(a.to ?? []), r.value] })}>{r.label}</button>;
                  })}
                </div>
              )}
              {a.type === "set_field" ? (
                <div className="flex gap-2">
                  <Select className="w-44" value={String(a.field ?? "")} onChange={(e) => setAct(i, { field: e.target.value })}><option value="">Field…</option>{cat.settable.map((s) => <option key={s} value={s}>{s}</option>)}</Select>
                  <Input placeholder="New value" value={String(a.value ?? "")} onChange={(e) => setAct(i, { value: e.target.value })} />
                </div>
              ) : (
                <div className="grid gap-2">
                  {a.type === "send_message" && <Select className="w-40" value={String(a.channel ?? "email")} onChange={(e) => setAct(i, { channel: e.target.value })}><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option></Select>}
                  <Input placeholder="Title, e.g. New lead {lead.code} · {lead.name}" value={a.title ?? ""} onChange={(e) => setAct(i, { title: e.target.value })} />
                  <Textarea rows={2} placeholder="Message (optional). Use {lead.name}, {lead.owner}, {activity.due_at}…" value={a.body ?? ""} onChange={(e) => setAct(i, { body: e.target.value })} />
                  {a.type === "create_task" && <Field label="Due in (hours)"><Input type="number" min="0" className="w-28" value={String(a.due_in_hours ?? 24)} onChange={(e) => setAct(i, { due_in_hours: Number(e.target.value) })} /></Field>}
                </div>
              )}
            </div>
          ))}
          {!ro && <Button size="sm" variant="ghost" className="self-start" onClick={() => setF((s) => ({ ...s, actions: [...s.actions, { type: "notify", to: ["assignee"], title: "", body: "" }] }))}><PlusIcon /> Action</Button>}
        </div>
        {err && <Callout tone="red" className="sm:col-span-2">{err}</Callout>}
      </fieldset>
      {rule && (
        <div className="mt-6">
          <p className="mb-1.5 text-[12px] font-medium text-subtle">Recent runs</p>
          {!runs.data ? <Skeleton className="h-16" /> : !runs.data.length ? <p className="text-[13px] text-subtle">Hasn&apos;t run yet.</p> : (
            <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-[13px]">
              {runs.data.slice(0, 20).map((r) => (
                <li key={r.id} className="flex gap-2"><span className="w-24 shrink-0 text-muted">{fmtRelative(r.created_at)}</span><Badge tone={r.status === "FAILED" ? "red" : r.status === "SKIPPED" ? "slate" : "green"}>{r.status.toLowerCase()}</Badge><span className="truncate text-muted">{r.detail}</span></li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} danger title="Delete this rule?" confirmLabel="Delete" loading={del.isPending} onConfirm={() => del.mutate()} />
    </Dialog>
  );
}
