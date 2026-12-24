"use client";

import { useState } from "react";
import { FunnelSimpleIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCrmMeta, type Campaign, type Condition, type FilterField, type ImportJob } from "@/lib/crm";
import { fmtShortDate } from "@/lib/format";
import { useOnChange, usePeoplePicker } from "@/lib/hooks";
import { useMe } from "@/lib/session";
import type { Paginated } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";

const OP: Record<string, string> = {
  is: "is", is_not: "is not", empty: "is empty", not_empty: "is not empty", contains: "contains", not_contains: "doesn't contain",
  on: "on", before: "before", after: "after", gte: "at least", lte: "at most", eq: "exactly",
};
const NO_VALUE = new Set(["empty", "not_empty"]);
const complete = (c: Condition) => !!c.field && !!c.op && (NO_VALUE.has(c.op) || (c.value !== undefined && c.value !== ""));

export function parseConditions(raw?: string): Condition[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((c): c is Condition => typeof c?.field === "string" && typeof c?.op === "string") : [];
  } catch { return []; }
}

/** "Filters" button and dialog: any number of conditions, all of which must match. */
export function FilterBuilder({ conditions, onChange }: { conditions: Condition[]; onChange: (c: Condition[]) => void }) {
  const meta = useCrmMeta();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Condition[]>([]);
  const fields = meta.data?.filters ?? [];
  const blank = (): Condition => ({ field: "", op: "", value: "" });
  useOnChange(open ? "open" : null, () => setRows(conditions.length ? conditions : [blank()]));
  const patch = (i: number, p: Partial<Condition>) => setRows((r) => r.map((c, n) => (n === i ? { ...c, ...p } : c)));
  const pickField = (i: number, key: string) => {
    const f = fields.find((x) => x.key === key);
    patch(i, { field: key, op: f?.ops[0] ?? "", value: f?.type === "bool" ? "true" : "" });
  };
  const ready = rows.filter((c) => c.field);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><FunnelSimpleIcon /> Filters{conditions.length > 0 && ` · ${conditions.length}`}</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Filter leads" description="Shows leads that match every condition." size="lg"
        footer={<>
          {conditions.length > 0 && <Button variant="ghost" className="mr-auto" onClick={() => { onChange([]); setOpen(false); }}>Clear all</Button>}
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" disabled={!ready.every(complete)} onClick={() => { onChange(ready); setOpen(false); }}>Apply</Button>
        </>}>
        <div className="flex flex-col gap-3">
          {rows.map((c, i) => {
            const f = fields.find((x) => x.key === c.field);
            return (
              <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1.1fr_0.9fr_1.3fr_auto]">
                <Select aria-label="Field" value={c.field} onChange={(e) => pickField(i, e.target.value)}>
                  <option value="">Choose a field</option>
                  {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </Select>
                <Button size="icon" variant="ghost" aria-label="Remove condition" className="sm:order-last" onClick={() => setRows((r) => r.filter((_, n) => n !== i))}><TrashIcon /></Button>
                <Select aria-label="Condition" disabled={!f} value={c.op} onChange={(e) => patch(i, { op: e.target.value })}>
                  {(f?.ops ?? []).map((o) => <option key={o} value={o}>{OP[o] ?? o}</option>)}
                </Select>
                {f && !NO_VALUE.has(c.op) ? <Value field={f} value={String(c.value ?? "")} onChange={(value) => patch(i, { value })} /> : <span className="max-sm:hidden" />}
              </div>
            );
          })}
          <div><Button size="sm" variant="ghost" disabled={rows.length >= 12} onClick={() => setRows((r) => [...r, blank()])}><PlusIcon /> Add condition</Button></div>
        </div>
      </Dialog>
    </>
  );
}

function Value({ field, value, onChange }: { field: FilterField; value: string; onChange: (v: string) => void }) {
  if (field.type === "choice") return <Choice field={field.key} value={value} onChange={onChange} />;
  if (field.type === "bool") return <Select aria-label="Value" value={value} onChange={(e) => onChange(e.target.value)}><option value="true">Yes</option><option value="false">No</option></Select>;
  return <Input aria-label="Value" type={field.type === "date" ? "date" : field.type === "number" ? "number" : "text"} min={field.type === "number" ? 0 : undefined} value={value} onChange={(e) => onChange(e.target.value)} />;
}

function Choice({ field, value, onChange }: { field: string; value: string; onChange: (v: string) => void }) {
  const me = useMe();
  const meta = useCrmMeta();
  const people = usePeoplePicker("leads.view");
  const campaigns = useQuery({
    queryKey: ["campaigns", "filter"], enabled: field === "campaign" && !!me.features?.["central-sales"] && me.capabilities.view_marketing,
    queryFn: () => api.get<Paginated<Campaign> | Campaign[]>("/marketing/campaigns", { page_size: 200 }),
  });
  const imports = useQuery({
    queryKey: ["lead-imports", "filter"], enabled: field === "import_job" && !!meta.data?.can.import,
    queryFn: () => api.get<Paginated<ImportJob> | ImportJob[]>("/crm/imports", { page_size: 200 }),
  });
  const list = <T,>(d?: Paginated<T> | T[]) => (Array.isArray(d) ? d : d?.results ?? []);
  const m = meta.data;
  const options: { id: number; name: string }[] =
    field === "stage" ? (m?.pipelines ?? []).flatMap((p) => p.stages.map((s) => ({ id: s.id, name: `${p.business_unit?.name ?? p.department?.name ?? p.name} · ${s.name}` })))
    : field === "source" ? m?.sources ?? []
    : field === "lost_reason" ? m?.lost_reasons ?? []
    : field === "tag" ? m?.tags ?? []
    : field === "campaign" ? list(campaigns.data)
    : field === "import_job" ? list(imports.data).map((j) => ({ id: j.id, name: `${j.original_name} · ${fmtShortDate(j.created_at)}` }))
    : (people.data ?? []).map((p) => ({ id: p.id, name: p.full_name }));
  return (
    <Select aria-label="Value" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{options.length ? "Choose…" : "Nothing to choose from"}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </Select>
  );
}
