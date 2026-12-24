"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, ArchiveIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { COLOR_TONE, useCrmMeta, type LeadSource, type LostReason, type Pipeline, type Stage, type Tag, type TagColor } from "@/lib/crm";
import { useBusinessUnits, useDepartments, useOnChange } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, FilterSelect, Skeleton } from "@/components/ui/misc";
import { Section } from "@/features/settings/section";

const COLORS: TagColor[] = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
const SOURCE_KIND: Record<string, string> = { WEBSITE: "Website", PAID_ADS: "Paid ads", SOCIAL: "Social media", REFERRAL: "Referral", WALK_IN: "Walk-in", PHONE: "Phone enquiry", EMAIL: "Email", EVENT: "Event", PARTNER: "Partner", IMPORT: "Import", OTHER: "Other" };
const errText = (e: unknown) => (e instanceof ApiError && e.body && typeof e.body === "object" ? Object.values(e.body as Record<string, unknown>).flat().join(" ") : errorMessage(e));

export default function SalesSettingsPage() {
  const me = useMe();
  if (!me.capabilities.view_pipelines && !hasPermission(me, "settings.view")) return <EmptyState title="Not available" description="You don't manage sales settings." />;
  return (
    <div className="flex flex-col gap-12">
      <Pipelines />
      <References />
    </div>
  );
}

function Pipelines() {
  const me = useMe();
  const qc = useQueryClient();
  const depts = useDepartments();
  const list = useQuery({ queryKey: ["pipelines", "settings"], queryFn: () => api.get<Pipeline[]>("/crm/pipelines", { archived: 1 }) });
  const [pid, setPid] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [stage, setStage] = useState<Stage | "new" | null>(null);
  const p = list.data?.find((x) => x.id === pid) ?? list.data?.[0];
  const refresh = () => { qc.invalidateQueries({ queryKey: ["pipelines"] }); qc.invalidateQueries({ queryKey: ["crm-meta"] }); qc.invalidateQueries({ queryKey: ["leads", "board"] }); };
  const reorder = useMutation({
    mutationFn: (ids: number[]) => api.post(`/crm/pipelines/${p!.id}/reorder`, { ids }),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e)),
  });
  const canCreate = hasPermission(me, "pipelines.edit");
  const stages = (p?.stages ?? []).slice().sort((a, b) => a.position - b.position);
  const move = (i: number, d: -1 | 1) => {
    const ids = stages.map((s) => s.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    reorder.mutate(ids);
  };

  return (
    <Section title="Pipelines" description="Each division works its leads through its own stages. Won and lost stages close a lead."
      action={canCreate && <Button size="sm" variant="ghost" onClick={() => setCreating(true)}><PlusIcon /> New pipeline</Button>}>
      {!list.data ? <Skeleton className="h-64" /> : !p ? <EmptyState title="No pipelines yet" /> : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <FilterSelect label="Pipeline" value={String(p.id)} onChange={(v) => setPid(Number(v))}>
              {(depts.data ?? []).map((d) => {
                const ps = list.data!.filter((x) => x.department?.id === d.id);
                return ps.length ? <optgroup key={d.id} label={d.name}>{ps.map((x) => <option key={x.id} value={x.id}>{x.name}{x.business_unit ? ` (${x.business_unit.name})` : ""}</option>)}</optgroup> : null;
              })}
            </FilterSelect>
            {p.is_default && <Badge tone="blue">Default</Badge>}
            {p.can_edit && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setStage("new")}><PlusIcon /> Add stage</Button>}
          </div>
          <div className="rows">
            {stages.map((s, i) => (
              <div key={s.id} className="flex min-h-[44px] items-center gap-3 px-1 py-1.5 text-[14px]">
                <span className="w-5 text-[12px] text-subtle tabular">{i + 1}</span>
                <button type="button" disabled={!p.can_edit} onClick={() => setStage(s)} className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default">
                  <Badge tone={COLOR_TONE[s.color]}>{s.name}</Badge>
                  {s.kind !== "OPEN" && <span className="text-[12px] text-muted">{s.kind === "WON" ? "closes as won" : "closes as lost"}</span>}
                  {s.is_archived && <Badge tone="slate">Archived</Badge>}
                  {s.required_fields.length > 0 && <span className="truncate text-[12px] text-subtle">needs {s.required_fields.join(", ").replaceAll("_", " ")}</span>}
                </button>
                <span className="w-12 text-right text-[13px] text-muted tabular">{s.probability}%</span>
                {p.can_edit && (
                  <span className="flex">
                    <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}><ArrowUpIcon /></Button>
                    <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === stages.length - 1 || reorder.isPending} onClick={() => move(i, 1)}><ArrowDownIcon /></Button>
                  </span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      <NewPipelineDialog open={creating} onOpenChange={setCreating} onCreated={(id) => { refresh(); setPid(id); }} />
      {p && <StageDialog pipeline={p} stage={stage === "new" ? undefined : stage ?? undefined} open={!!stage} onOpenChange={(o) => !o && setStage(null)} onSaved={refresh} />}
    </Section>
  );
}

function NewPipelineDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: number) => void }) {
  const meta = useCrmMeta();
  const depts = useDepartments();
  const units = useBusinessUnits();
  const [f, setF] = useState({ name: "", template: "", department_id: "", business_unit_id: "", is_default: false });
  const [err, setErr] = useState<string | null>(null);
  useOnChange(open, () => { setErr(null); setF({ name: "", template: "", department_id: "", business_unit_id: "", is_default: false }); });
  const save = useMutation({
    mutationFn: () => api.post<Pipeline>("/crm/pipelines", { ...f, department_id: Number(f.department_id), business_unit_id: f.business_unit_id ? Number(f.business_unit_id) : null }),
    onSuccess: (p) => { toast.success("Pipeline created"); onCreated(p.id); onOpenChange(false); },
    onError: (e) => setErr(errText(e)),
  });
  const tpl = meta.data?.templates.find((t) => t.key === f.template);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New pipeline"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={[!f.name.trim() && "Enter a name", !f.department_id && "Choose a department"]} onClick={() => save.mutate()}>Create</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start from" className="sm:col-span-2">
          <Select value={f.template} onChange={(e) => { const t = meta.data?.templates.find((x) => x.key === e.target.value); setF({ ...f, template: e.target.value, name: f.name || t?.name || "" }); }}>
            <option value="">Blank (New → Contacted → Qualified → Won / Lost)</option>
            {(meta.data?.templates ?? []).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
          </Select>
        </Field>
        {tpl && <p className="text-[13px] text-muted sm:col-span-2">{tpl.stages.join(" → ")}</p>}
        <Field label="Name" required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Department" required><Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value, business_unit_id: "" })}><option value="">Choose…</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Unit"><Select value={f.business_unit_id} onChange={(e) => setF({ ...f, business_unit_id: e.target.value })}><option value="">Whole department</option>{(units.data ?? []).filter((u) => String(u.department_id) === f.department_id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        <label className="flex items-center gap-2 text-[14px] sm:col-span-2"><input type="checkbox" checked={f.is_default} onChange={(e) => setF({ ...f, is_default: e.target.checked })} /> New leads in this division use it by default</label>
        {err && <Callout tone="red" className="sm:col-span-2">{err}</Callout>}
      </div>
    </Dialog>
  );
}

function StageDialog({ pipeline, stage, open, onOpenChange, onSaved }: { pipeline: Pipeline; stage?: Stage; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const meta = useCrmMeta();
  const blank = { name: "", kind: "OPEN", probability: "50", color: "blue" as TagColor, required_fields: [] as string[] };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useOnChange(open ? `s-${stage?.id ?? "new"}` : null, () => {
    setErr(null);
    setF(stage ? { name: stage.name, kind: stage.kind, probability: String(stage.probability), color: stage.color, required_fields: stage.required_fields } : blank);
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, probability: Number(f.probability) };
      return stage ? api.patch(`/crm/stages/${stage.id}`, body) : api.post(`/crm/pipelines/${pipeline.id}/stages`, body);
    },
    onSuccess: () => { toast.success("Saved"); onSaved(); onOpenChange(false); },
    onError: (e) => setErr(errText(e)),
  });
  const archive = useMutation({
    // Restore an archived stage; otherwise delete it, falling back to archiving when it has history.
    mutationFn: () => (stage!.is_archived ? api.patch(`/crm/stages/${stage!.id}`, { is_archived: false }) : api.del(`/crm/stages/${stage!.id}`).catch(() => api.patch(`/crm/stages/${stage!.id}`, { is_archived: true }))),
    onSuccess: () => { toast.success(stage?.is_archived ? "Restored" : "Removed"); onSaved(); setConfirm(false); onOpenChange(false); },
    onError: (e) => { setConfirm(false); setErr(errText(e)); },
  });
  const toggleReq = (k: string) => setF((s) => ({ ...s, required_fields: s.required_fields.includes(k) ? s.required_fields.filter((x) => x !== k) : [...s.required_fields, k] }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={stage ? `Stage · ${stage.name}` : `New stage in ${pipeline.name}`}
      footer={<>
        {stage && <Button variant="ghost" className="mr-auto" onClick={() => (stage.is_archived ? archive.mutate() : setConfirm(true))}>{stage.is_archived ? <><ArchiveIcon /> Restore</> : <><TrashIcon /> Remove</>}</Button>}
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={!f.name.trim() && "Enter a name"} onClick={() => save.mutate()}>Save</Button>
      </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, probability: e.target.value === "WON" ? "100" : e.target.value === "LOST" ? "0" : f.probability })}><option value="OPEN">Open</option><option value="WON">Won (closes the lead)</option><option value="LOST">Lost (closes the lead)</option></Select></Field>
        <Field label="Win probability (%)"><Input type="number" min="0" max="100" value={f.probability} onChange={(e) => setF({ ...f, probability: e.target.value })} /></Field>
        <div>
          <p className="mb-1 text-[12px] text-muted">Colour</p>
          <div className="flex flex-wrap gap-1">{COLORS.map((c) => <button key={c} type="button" aria-pressed={f.color === c} aria-label={c} onClick={() => setF({ ...f, color: c })} className="size-6 rounded-md ring-offset-2 ring-offset-background aria-pressed:ring-2 aria-pressed:ring-[var(--c-blue)]" style={{ background: `var(--c-${c}-bg)` }} />)}</div>
        </div>
        <div className="sm:col-span-2">
          <p className="mb-1 text-[12px] text-muted">Required before a lead can enter this stage</p>
          <div className="flex flex-wrap gap-1.5">
            {(meta.data?.requirable_fields ?? []).map((r) => <button key={r.value} type="button" aria-pressed={f.required_fields.includes(r.value)} onClick={() => toggleReq(r.value)} className="rounded-md px-2 py-0.5 text-[13px] shadow-[inset_0_0_0_1px_var(--border)] aria-pressed:bg-[var(--c-blue-bg)] aria-pressed:text-[var(--c-blue)] aria-pressed:shadow-none">{r.label}</button>)}
          </div>
        </div>
        {err && <Callout tone="red" className="sm:col-span-2">{err}</Callout>}
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} danger title={`Remove ${stage?.name}?`} description="Stages that have held leads are archived instead, so history stays intact." confirmLabel="Remove" loading={archive.isPending} onConfirm={() => archive.mutate()} />
    </Dialog>
  );
}

function References() {
  const me = useMe();
  const qc = useQueryClient();
  const depts = useDepartments();
  const canEdit = hasPermission(me, "settings.edit");
  const sources = useQuery({ queryKey: ["lead-sources"], queryFn: () => api.get<LeadSource[]>("/crm/sources") });
  const reasons = useQuery({ queryKey: ["lost-reasons"], queryFn: () => api.get<LostReason[]>("/crm/lost-reasons") });
  const tags = useQuery({ queryKey: ["tags"], queryFn: () => api.get<Tag[]>("/crm/tags") });
  const [src, setSrc] = useState({ name: "", kind: "OTHER" });
  const [reason, setReason] = useState({ name: "", department_id: "" });
  const [tag, setTag] = useState({ name: "", color: "blue" as TagColor });
  const mut = useMutation({
    mutationFn: ({ method, path, body }: { method: "post" | "patch" | "del"; path: string; body?: unknown }) => (method === "del" ? api.del(path) : api[method](path, body ?? {})),
    onSuccess: () => { for (const k of ["lead-sources", "lost-reasons", "tags", "crm-meta"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => toast.error(errText(e)),
  });
  const add = (path: string, body: unknown, reset: () => void) => mut.mutate({ method: "post", path, body }, { onSuccess: () => { toast.success("Added"); reset(); } });

  return (
    <>
      <Section title="Lead sources" description="Where enquiries come from. Sources in use are hidden rather than deleted.">
        {!sources.data ? <Skeleton className="h-32" /> : (
          <div className="rows">
            {sources.data.map((s) => (
              <div key={s.id} className="flex min-h-[40px] items-center gap-3 px-1 text-[14px]">
                <span className={s.is_active ? "flex-1" : "flex-1 text-subtle line-through"}>{s.name}</span>
                <span className="text-[12px] text-muted">{SOURCE_KIND[s.kind] ?? s.kind}</span>
                {canEdit && <Button size="sm" variant="ghost" onClick={() => (s.is_active ? mut.mutate({ method: "del", path: `/crm/sources/${s.id}` }) : mut.mutate({ method: "patch", path: `/crm/sources/${s.id}`, body: { is_active: true } }))}>{s.is_active ? "Remove" : "Restore"}</Button>}
              </div>
            ))}
          </div>
        )}
        {canEdit && (
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add("/crm/sources", src, () => setSrc({ name: "", kind: "OTHER" })); }}>
            <Input className="w-56" placeholder="New source" aria-required value={src.name} onChange={(e) => setSrc({ ...src, name: e.target.value })} />
            <Select className="w-40" value={src.kind} onChange={(e) => setSrc({ ...src, kind: e.target.value })}>{Object.entries(SOURCE_KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
            <Button size="sm" type="submit" missing={!src.name.trim() && "Enter a source name"}>Add</Button>
          </form>
        )}
      </Section>

      <Section title="Lost reasons" description="Asked for whenever a lead is marked lost. Department-specific reasons only show for that department.">
        {!reasons.data ? <Skeleton className="h-32" /> : (
          <div className="rows">
            {reasons.data.map((r) => (
              <div key={r.id} className="flex min-h-[40px] items-center gap-3 px-1 text-[14px]">
                <span className={r.is_active ? "flex-1" : "flex-1 text-subtle line-through"}>{r.name}</span>
                <span className="text-[12px] text-muted">{r.department_id ? depts.data?.find((d) => d.id === r.department_id)?.name : "All departments"}</span>
                {canEdit && <Button size="sm" variant="ghost" onClick={() => (r.is_active ? mut.mutate({ method: "del", path: `/crm/lost-reasons/${r.id}` }) : mut.mutate({ method: "patch", path: `/crm/lost-reasons/${r.id}`, body: { is_active: true } }))}>{r.is_active ? "Remove" : "Restore"}</Button>}
              </div>
            ))}
          </div>
        )}
        {canEdit && (
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add("/crm/lost-reasons", { name: reason.name, department_id: reason.department_id ? Number(reason.department_id) : null }, () => setReason({ name: "", department_id: "" })); }}>
            <Input className="w-56" placeholder="New reason" aria-required value={reason.name} onChange={(e) => setReason({ ...reason, name: e.target.value })} />
            <Select className="w-48" value={reason.department_id} onChange={(e) => setReason({ ...reason, department_id: e.target.value })}><option value="">All departments</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
            <Button size="sm" type="submit" missing={!reason.name.trim() && "Enter a reason"}>Add</Button>
          </form>
        )}
      </Section>

      <Section title="Tags">
        {!tags.data ? <Skeleton className="h-20" /> : (
          <div className="flex flex-wrap gap-1.5">
            {tags.data.map((t) => (
              <span key={t.id} className="group inline-flex items-center gap-1">
                <Badge tone={COLOR_TONE[t.color]}>{t.name}</Badge>
                {canEdit && <button type="button" aria-label={`Delete ${t.name}`} onClick={() => mut.mutate({ method: "del", path: `/crm/tags/${t.id}` })} className="text-subtle opacity-0 group-hover:opacity-100 hover:text-danger-fg"><TrashIcon className="size-3.5" /></button>}
              </span>
            ))}
          </div>
        )}
        {canEdit && (
          <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); add("/crm/tags", tag, () => setTag({ name: "", color: "blue" })); }}>
            <Input className="w-48" placeholder="New tag" aria-required value={tag.name} onChange={(e) => setTag({ ...tag, name: e.target.value })} />
            <div className="flex gap-1">{COLORS.map((c) => <button key={c} type="button" aria-pressed={tag.color === c} aria-label={c} onClick={() => setTag({ ...tag, color: c })} className="size-5 rounded ring-offset-1 ring-offset-background aria-pressed:ring-2 aria-pressed:ring-[var(--c-blue)]" style={{ background: `var(--c-${c}-bg)` }} />)}</div>
            <Button size="sm" type="submit" missing={!tag.name.trim() && "Enter a tag name"}>Add</Button>
          </form>
        )}
      </Section>
    </>
  );
}
