"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PencilSimpleIcon, PlusIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDepartments, useOnChange } from "@/lib/hooks";
import { fmtSla, TICKET_PRIORITY, type SlaPolicy, type TicketPriority } from "@/lib/it";
import { hasPermission, useMe } from "@/lib/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Section } from "@/features/settings/section";
import { errorsOf, type Errors } from "@/features/it/common";

const PRIORITIES = Object.keys(TICKET_PRIORITY) as TicketPriority[];

export default function SupportSettingsPage() {
  const me = useMe();
  const list = useQuery({ queryKey: ["sla-policies"], queryFn: () => api.get<SlaPolicy[]>("/support/sla-policies"), enabled: me.capabilities.view_support });
  const [editing, setEditing] = useState<SlaPolicy | "new" | null>(null);
  if (!me.capabilities.view_support) return <EmptyState title="Not available" description="You don't work with support tickets." />;
  const canEdit = hasPermission(me, "support.edit", "department");
  return (
    <Section title="Support SLA policies" description="Response and resolution targets per priority. A ticket uses its maintenance or support contract's policy, otherwise its department's default, otherwise the organisation default."
      action={canEdit && <Button size="sm" variant="primary" onClick={() => setEditing("new")}><PlusIcon /> New policy</Button>}>
      {!list.data ? <Skeleton className="h-48" /> : (
        <Table hide={{ sm: [2] }}>
          <thead><tr><Th>Policy</Th><Th>Applies to</Th>{PRIORITIES.map((p) => <Th key={p}>{TICKET_PRIORITY[p].code} {TICKET_PRIORITY[p].label}</Th>)}<Th /></tr></thead>
          <tbody>
            {list.data.map((p) => (
              <Tr key={p.id}>
                <Td>
                  <span className="font-medium">{p.name}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    {p.is_default && <Badge tone="blue">Default</Badge>}
                    <Badge tone="neutral">{p.working_hours_only ? "Working hours" : "24×7"}</Badge>
                    {!p.is_active && <Badge tone="slate">Off</Badge>}
                  </span>
                </Td>
                <Td className="text-muted">{p.department?.name ?? "Whole organisation"}</Td>
                {PRIORITIES.map((k) => (
                  <Td key={k} className="tabular text-[13px]">
                    <span className="block">{fmtSla(p.targets[k].response)} <span className="text-subtle">reply</span></span>
                    <span className="block text-muted">{fmtSla(p.targets[k].resolution)} <span className="text-subtle">fix</span></span>
                  </Td>
                ))}
                <Td align="right">{canEdit && <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><PencilSimpleIcon /></Button>}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <PolicyDialog policy={editing} onClose={() => setEditing(null)} />
    </Section>
  );
}

function PolicyDialog({ policy, onClose }: { policy: SlaPolicy | "new" | null; onClose: () => void }) {
  const me = useMe();
  const qc = useQueryClient();
  const depts = useDepartments();
  const open = policy != null;
  const existing = policy && policy !== "new" ? policy : null;
  const orgWide = hasPermission(me, "support.edit", "all");
  const blankTargets = { CRITICAL: { response: "60", resolution: "480" }, HIGH: { response: "240", resolution: "1080" }, MEDIUM: { response: "540", resolution: "2700" }, LOW: { response: "1080", resolution: "5400" } };
  const [f, setF] = useState({ name: "", description: "", department_id: "", is_default: false, working_hours_only: true, is_active: true, targets: blankTargets as Record<TicketPriority, { response: string; resolution: string }> });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? existing?.id ?? "new" : null, () => {
    setErrors({});
    if (existing) {
      setF({ name: existing.name, description: existing.description, department_id: existing.department_id ? String(existing.department_id) : "", is_default: existing.is_default, working_hours_only: existing.working_hours_only, is_active: existing.is_active,
        targets: Object.fromEntries(PRIORITIES.map((k) => [k, { response: String(existing.targets[k].response), resolution: String(existing.targets[k].resolution) }])) as typeof f.targets });
    } else {
      setF({ name: "", description: "", department_id: orgWide ? "" : String(me.department?.id ?? ""), is_default: false, working_hours_only: true, is_active: true, targets: blankTargets });
    }
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, department_id: f.department_id ? Number(f.department_id) : null, targets: Object.fromEntries(PRIORITIES.map((k) => [k, { response: Number(f.targets[k].response), resolution: Number(f.targets[k].resolution) }])) };
      return existing ? api.patch(`/support/sla-policies/${existing.id}`, body) : api.post("/support/sla-policies", body);
    },
    onSuccess: () => { toast.success("SLA policy saved"); qc.invalidateQueries({ queryKey: ["sla-policies"] }); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const setT = (k: TicketPriority, which: "response" | "resolution") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, targets: { ...s.targets, [k]: { ...s.targets[k], [which]: e.target.value } } }));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={existing ? `Edit ${existing.name}` : "New SLA policy"} size="lg"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="sla-form" loading={save.isPending} missing={!f.name.trim() && "Enter a name"}>Save</Button></>}>
      <form id="sla-form" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required error={errors.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Applies to" error={errors.department_id}>
            <Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}>
              {orgWide && <option value="">Whole organisation</option>}
              {(depts.data ?? []).filter((d) => orgWide || d.id === me.department?.id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Description"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Targets, in minutes {errors.targets && <span className="ml-2 font-normal text-danger-fg">{errors.targets}</span>}</p>
          <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
            <span /><span className="text-muted">First response</span><span className="text-muted">Resolution</span>
            {PRIORITIES.map((k) => (
              <div key={k} className="contents">
                <Badge tone={TICKET_PRIORITY[k].tone}>{TICKET_PRIORITY[k].code} {TICKET_PRIORITY[k].label}</Badge>
                <Input inputMode="numeric" value={f.targets[k].response} onChange={setT(k, "response")} aria-label={`${k} response minutes`} />
                <Input inputMode="numeric" value={f.targets[k].resolution} onChange={setT(k, "resolution")} aria-label={`${k} resolution minutes`} />
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2 text-[14px]">
          <label className="flex items-center gap-2"><Checkbox checked={f.working_hours_only} onChange={(e) => setF({ ...f, working_hours_only: e.target.checked })} /> Count working hours only (pauses outside office hours and on holidays)</label>
          <label className="flex items-center gap-2"><Checkbox checked={f.is_default} onChange={(e) => setF({ ...f, is_default: e.target.checked })} /> Default for {f.department_id ? "this department" : "the organisation"}</label>
          <label className="flex items-center gap-2"><Checkbox checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active</label>
        </div>
      </form>
    </Dialog>
  );
}
