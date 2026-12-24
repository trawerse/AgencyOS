"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecksIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { ChecklistItem, ChecklistTemplate, DocumentType } from "@/lib/documents";
import { useDepartments } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Section } from "@/features/settings/section";
import { errorsOf, type Errors } from "@/features/it/common";

const TRACK: Record<string, string> = { "": "Everyone", DOMESTIC: "Domestic", ABROAD: "Overseas / abroad", INDIA: "India" };
type Preset = { key: string; name: string; applies_to: string; track: string; items: number };

/** Document checklists per division (Part C): what to collect from candidates and students, with validity rules. */
export default function DocumentSettingsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const allowed = me.capabilities.view_recruitment || me.capabilities.view_admissions || hasPermission(me, "settings.edit");
  const list = useQuery({ queryKey: ["checklists"], queryFn: () => api.get<ChecklistTemplate[]>("/documents/checklists"), enabled: allowed });
  const [editing, setEditing] = useState<ChecklistTemplate | null>(null);
  const [loading, setLoading] = useState(false);
  const canEdit = hasPermission(me, "settings.edit") || hasPermission(me, "recruitment.edit", "department") || hasPermission(me, "admissions.edit", "department");
  if (!allowed) return <EmptyState title="Not available" description="You don't work with recruitment or admissions." />;
  return (
    <Section title="Document checklists" description="Added to every new candidate or student in the division. A country checklist adds its documents when a student applies to that country."
      action={canEdit && <Button size="sm" variant="primary" onClick={() => setLoading(true)}><PlusIcon /> Load a recommended checklist</Button>}>
      {!list.data ? <Skeleton className="h-48" /> : list.data.length === 0 ? <EmptyState icon={<ListChecksIcon />} title="No checklists yet" /> : (
        <ul className="divide-y divide-[var(--border)] rounded-lg shadow-[inset_0_0_0_1px_var(--border)]">
          {list.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-[1_1_14rem]">
                <p className="font-medium">{t.name} {!t.is_active && <Badge className="ml-1">Off</Badge>}</p>
                <p className="text-[13px] text-muted">
                  {t.department?.name} · {t.applies_to === "CANDIDATE" ? "Candidates" : "Students"} · {TRACK[t.track]}{t.country && ` · ${t.country}`} ·{" "}
                  {t.items.filter((i) => i.is_required).length} required of {t.items.length}
                </p>
              </div>
              {canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>Edit</Button>}
            </li>
          ))}
        </ul>
      )}
      {editing && <ChecklistDialog template={editing} onClose={() => setEditing(null)} onSaved={() => qc.invalidateQueries({ queryKey: ["checklists"] })} />}
      {loading && <PresetDialog onClose={() => setLoading(false)} onSaved={() => qc.invalidateQueries({ queryKey: ["checklists"] })} />}
    </Section>
  );
}

function PresetDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const presets = useQuery({ queryKey: ["checklist-presets"], queryFn: () => api.get<Preset[]>("/documents/checklists/recommended") });
  const depts = useDepartments();
  const [f, setF] = useState({ preset: "", department_id: "" });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<ChecklistTemplate>("/documents/checklists/recommended", { preset: f.preset, department_id: Number(f.department_id) }),
    onSuccess: (t) => { toast.success(`${t.name} added`); onSaved(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Load a recommended checklist" size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" missing={[!f.preset && "Choose a checklist", !f.department_id && "Choose a division"]} loading={m.isPending} onClick={() => m.mutate()}>Load</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Checklist" required error={errors.preset}><Select value={f.preset} onChange={(e) => setF({ ...f, preset: e.target.value })}><option value="">Choose…</option>{(presets.data ?? []).map((p) => <option key={p.key} value={p.key}>{p.name} ({p.items} documents)</option>)}</Select></Field>
        <Field label="For division" required error={errors.department_id}><Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}><option value="">Choose…</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        {errors.detail && Object.keys(errors).length === 1 && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
      </div>
    </Dialog>
  );
}

function ChecklistDialog({ template: t, onClose, onSaved }: { template: ChecklistTemplate; onClose: () => void; onSaved: () => void }) {
  const types = useQuery({ queryKey: ["document-types"], queryFn: () => api.get<DocumentType[]>("/documents/types", { active: "1" }) });
  const [f, setF] = useState({ name: t.name, description: t.description, country: t.country, is_active: t.is_active });
  const [items, setItems] = useState<ChecklistItem[]>(t.items);
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.patch<ChecklistTemplate>(`/documents/checklists/${t.id}`, {
      ...f, items: items.map((i, n) => ({ document_type_id: i.document_type.id, is_required: i.is_required, min_validity_months: i.min_validity_months, instructions: i.instructions, position: n })),
    }),
    onSuccess: () => { toast.success("Checklist saved"); onSaved(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const patch = (n: number, p: Partial<ChecklistItem>) => setItems(items.map((x, i) => (i === n ? { ...x, ...p } : x)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="lg" title={t.name} description={`${t.department?.name} · ${t.applies_to === "CANDIDATE" ? "candidates" : "students"} · ${TRACK[t.track].toLowerCase()}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" error={errors.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Only for country" hint="Leave empty for everyone" error={errors.country}><Input value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> In use</label>
      </div>
      <h3 className="mt-5 mb-2 text-[14px] font-medium">Documents</h3>
      <ul className="flex flex-col gap-1">
        {items.map((i, n) => (
          <li key={i.document_type.id} className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="min-w-40 flex-1">{i.document_type.name}</span>
            <label className="flex items-center gap-1 text-[13px] text-muted"><input type="checkbox" checked={i.is_required} onChange={(e) => patch(n, { is_required: e.target.checked })} /> required</label>
            {i.document_type.has_expiry && (
              <label className="flex items-center gap-1 text-[13px] text-muted">valid for
                <Input type="number" min="0" className="h-7 w-14" value={i.min_validity_months} onChange={(e) => patch(n, { min_validity_months: Number(e.target.value) || 0 })} /> months
              </label>
            )}
            <Button size="icon-sm" variant="ghost" aria-label={`Remove ${i.document_type.name}`} onClick={() => setItems(items.filter((_, k) => k !== n))}><TrashIcon /></Button>
          </li>
        ))}
      </ul>
      <Select className="mt-2 h-7 max-w-72" value="" onChange={(e) => {
        const dt = types.data?.find((x) => String(x.id) === e.target.value);
        if (dt) setItems([...items, { document_type: dt, is_required: true, min_validity_months: 0, instructions: "", position: items.length }]);
      }}>
        <option value="">Add a document…</option>
        {(types.data ?? []).filter((x) => !items.some((i) => i.document_type.id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </Select>
      {(errors.items || (errors.detail && Object.keys(errors).length === 1)) && <p className="mt-3 text-[13px] text-danger-fg">{errors.items || errors.detail}</p>}
    </Dialog>
  );
}
