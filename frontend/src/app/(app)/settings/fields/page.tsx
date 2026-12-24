"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, PencilSimpleIcon, PlusIcon, TextboxIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useDepartments, useOnChange } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import type { CustomFieldDef, CustomFieldType } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Section } from "@/features/settings/section";

const TYPES: Record<CustomFieldType, string> = {
  TEXT: "Text", LONG_TEXT: "Long text", NUMBER: "Number", DECIMAL: "Decimal", DATE: "Date", BOOLEAN: "Checkbox",
  SELECT: "Select", MULTI_SELECT: "Multi-select", EMAIL: "Email", PHONE: "Phone", URL: "URL",
};

export default function CustomFieldsPage() {
  const me = useMe();
  const canEdit = hasPermission(me, "settings.edit");
  const entities = useQuery({ queryKey: ["cf-entities"], queryFn: () => api.get<{ key: string; label: string }[]>("/settings/custom-fields/entities") });
  const defs = useQuery({ queryKey: ["custom-fields"], queryFn: () => api.get<CustomFieldDef[]>("/settings/custom-fields") });
  const depts = useDepartments();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<CustomFieldDef | { entity: string } | null>(null);
  const archive = useMutation({
    mutationFn: (id: number) => api.del(`/settings/custom-fields/${id}`),
    onSuccess: () => { toast.success("Field archived. Existing values are kept."); qc.invalidateQueries({ queryKey: ["custom-fields"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!entities.data || !defs.data) return <Skeleton className="h-80" />;
  return (
    <div className="flex flex-col gap-10">
      {entities.data.map((en) => {
        const rows = defs.data.filter((d) => d.entity === en.key);
        return (
          <Section key={en.key} title={en.label} description={`Extra fields on every ${en.label.toLowerCase()}, optionally for one department only.`}
            action={canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing({ entity: en.key })}><PlusIcon /> Add field</Button>}>
            {rows.length === 0 ? <EmptyState className="py-6" icon={<TextboxIcon />} title="No custom fields" /> : (
              <div className="rows">
                {rows.map((d) => (
                  <div key={d.id} className="group flex min-h-[37px] items-center gap-3 px-1 py-1 text-[14px]">
                    <span className="min-w-0 flex-1 truncate">{d.label}{d.required && <span className="text-danger-fg"> *</span>} <span className="font-mono text-[12px] text-subtle">{d.key}</span></span>
                    <Badge tone="neutral">{TYPES[d.type]}</Badge>
                    <span className="w-40 truncate text-right text-[12px] text-muted">{d.department_id ? depts.data?.find((x) => x.id === d.department_id)?.name : "All departments"}</span>
                    {!d.is_active && <Badge tone="slate">Archived</Badge>}
                    {canEdit && <Button size="icon-sm" variant="ghost" aria-label={`Edit ${d.label}`} onClick={() => setEditing(d)}><PencilSimpleIcon /></Button>}
                    {canEdit && d.is_active && <Button size="icon-sm" variant="ghost" aria-label={`Archive ${d.label}`} onClick={() => archive.mutate(d.id)}><ArchiveIcon /></Button>}
                  </div>
                ))}
              </div>
            )}
          </Section>
        );
      })}
      <FieldDialog state={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function FieldDialog({ state, onClose }: { state: CustomFieldDef | { entity: string } | null; onClose: () => void }) {
  const qc = useQueryClient();
  const depts = useDepartments();
  const rec = state && "id" in state ? state : null;
  const blank = { entity: "", key: "", label: "", type: "TEXT" as CustomFieldType, options: "", required: false, help_text: "", department_id: "", is_active: true };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useOnChange(state, () => {
    setErrors({});
    setF(rec ? { entity: rec.entity, key: rec.key, label: rec.label, type: rec.type, options: rec.options.join("\n"), required: rec.required,
      help_text: rec.help_text, department_id: rec.department_id ? String(rec.department_id) : "", is_active: rec.is_active }
      : { ...blank, entity: state?.entity ?? "" });
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, options: f.options.split("\n").map((s) => s.trim()).filter(Boolean), department_id: f.department_id ? Number(f.department_id) : null };
      return rec ? api.patch(`/settings/custom-fields/${rec.id}`, body) : api.post("/settings/custom-fields", body);
    },
    meta: { form: true },
    onSuccess: () => { toast.success("Field saved"); qc.invalidateQueries({ queryKey: ["custom-fields"] }); onClose(); },
    onError: (e) => e instanceof ApiError && setErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]]))),
  });
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  const isSelect = f.type === "SELECT" || f.type === "MULTI_SELECT";
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()} title={rec ? `Edit ${rec.label}` : "New custom field"}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={[!f.label && "Enter a label", !f.key && "Enter a key", isSelect && !f.options.trim() && "Add at least one option"]} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Label" required error={errors.label}><Input autoFocus value={f.label} onChange={(e) => setF({ ...f, label: e.target.value, key: rec ? f.key : slug(e.target.value) })} /></Field>
        <Field label="Key" required error={errors.key} hint={rec ? "Can't change once created" : "Used in API and exports"}><Input value={f.key} disabled={!!rec} onChange={(e) => setF({ ...f, key: slug(e.target.value) })} className="font-mono" /></Field>
        <Field label="Type" error={errors.type}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as CustomFieldType })}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Department" error={errors.department_id}><Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}><option value="">All departments</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        {isSelect && <Field label="Options" required error={errors.options} hint="One per line" className="sm:col-span-2"><Textarea rows={4} value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} /></Field>}
        <Field label="Help text" className="sm:col-span-2" error={errors.help_text}><Input value={f.help_text} onChange={(e) => setF({ ...f, help_text: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-[14px]"><Checkbox checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} /> Required</label>
        {rec && <label className="flex items-center gap-2 text-[14px]"><Checkbox checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active</label>}
      </div>
    </Dialog>
  );
}
