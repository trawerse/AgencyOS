"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookmarkSimpleIcon, BuildingsIcon, CalendarIcon, CircleHalfIcon, DownloadSimpleIcon, FlagIcon, FunnelIcon, GlobeIcon, KanbanIcon, PlusIcon, SealCheckIcon, TagIcon, TextTIcon, TrashIcon, UploadSimpleIcon, UserIcon, XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, downloadUrl, errorMessage } from "@/lib/api";
import { LEAD_PRIORITY, LEAD_STATUS, useCrmMeta, type LeadPriority, type LeadRow, type LeadStatus, type Stage } from "@/lib/crm";
import { fmtShortDate } from "@/lib/format";
import { useDebounced, usePeoplePicker } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import type { Paginated } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, EmptyState, FilterSelect, PageHeader, SearchInput, Skeleton, Tabs, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { FollowUp, LeadStatusBadge, Money, PriorityBadge, StageBadge } from "@/features/crm/bits";
import { FilterBuilder, parseConditions } from "@/features/crm/filter-builder";
import { LeadFormDialog } from "@/features/crm/lead-form";

type Filters = Record<string, string>;
interface SavedView { id: number; name: string; filters: Filters; sort: string; is_shared: boolean; is_mine: boolean }

const VIEWS: { value: string; label: string; filters: Filters }[] = [
  { value: "open", label: "Open", filters: { open: "1" } },
  { value: "mine", label: "My leads", filters: { mine: "1", open: "1" } },
  { value: "today", label: "Follow up today", filters: { follow_up: "today" } },
  { value: "overdue", label: "Overdue", filters: { follow_up: "overdue" } },
  { value: "unassigned", label: "Unassigned", filters: { owner: "none", open: "1" } },
  { value: "all", label: "All", filters: {} },
];

export default function LeadsPage() {
  return <RequireCapability cap="view_leads"><Suspense fallback={<Skeleton className="h-96" />}><Leads /></Suspense></RequireCapability>;
}

function Leads() {
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const meta = useCrmMeta();
  // Deep links (board columns, dashboards) arrive as ?view=mine&pipeline=3&stage=12.
  const params = useSearchParams();
  const [view, setView] = useState(() => (VIEWS.some((v) => v.value === params.get("view")) ? params.get("view")! : "open"));
  const [extra, setExtra] = useState<Filters>(() => Object.fromEntries(["pipeline", "stage", "status", "priority", "source"].filter((k) => params.get(k)).map((k) => [k, params.get(k)!])));
  const [sort, setSort] = useState("-created");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const q = useDebounced(search);
  const saved = useQuery({ queryKey: ["saved-views", "crm.lead"], queryFn: () => api.get<SavedView[]>("/saved-views", { entity: "crm.lead" }) });
  const savedView = saved.data?.find((v) => `saved:${v.id}` === view);
  const base: Filters = savedView?.filters ?? VIEWS.find((v) => v.value === view)?.filters ?? {};
  const filters: Filters = { ...base, ...extra };
  const query = { ...filters, q, sort, page, page_size: 50 };
  const leads = useQuery({ queryKey: ["leads", "list", query], queryFn: () => api.get<Paginated<LeadRow>>("/crm/leads", query), placeholderData: (p) => p });
  const rows = leads.data?.results ?? [];
  const seeRevenue = !!meta.data?.can.see_revenue;
  // Clearing a filter the current view sets has to override it: dropping the key would bring the view's value back.
  const setFilter = (k: string, v: string) => { setPage(1); setSelected(new Set()); setExtra((s) => { const n = { ...s }; if (v || base[k]) n[k] = v; else delete n[k]; return n; }); };
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));

  const pipelines = meta.data?.pipelines ?? [];
  const pipeline = pipelines.find((p) => String(p.id) === filters.pipeline);

  return (
    <div>
      <PageHeader icon={<FunnelIcon />} title="Leads"
        description={hasPermission(me, "leads.view", "all") ? "Every division's enquiries" : hasPermission(me, "leads.view", "business_unit") ? "Enquiries in your department or unit" : hasPermission(me, "leads.view", "team") ? "Your team's enquiries" : "Enquiries assigned to you"}
        actions={<>
          <Link href={pipeline ? `/pipeline?pipeline=${pipeline.id}` : "/pipeline"}><Button variant="ghost" size="sm"><KanbanIcon /> Board</Button></Link>
          {meta.data?.can.import && <Link href="/leads/import"><Button variant="ghost" size="sm"><UploadSimpleIcon /> Import</Button></Link>}
          {meta.data?.can.delete && <Link href="/leads/bin"><Button variant="ghost" size="sm"><TrashIcon /> Bin</Button></Link>}
          {meta.data?.can.export && <a href={downloadUrl("/crm/leads/export", { ...filters, q, sort })}><Button variant="ghost" size="sm"><DownloadSimpleIcon /> Export</Button></a>}
          {meta.data?.can.create && <Button variant="primary" size="sm" onClick={() => setCreating(true)}><PlusIcon /> New</Button>}
        </>}>
        <Tabs value={view} onValueChange={(v) => { setView(v); setExtra({}); setPage(1); setSelected(new Set()); const sv = saved.data?.find((x) => `saved:${x.id}` === v); setSort(sv?.sort || "-created"); }}
          items={[...VIEWS.map((v) => ({ value: v.value, label: v.label })), ...(saved.data ?? []).map((v) => ({ value: `saved:${v.id}`, label: <span className="flex items-center gap-1"><BookmarkSimpleIcon className="size-3.5" />{v.name}</span> }))]} />
        <ViewBar className="-mt-2">
          <FilterSelect label="Pipeline" value={filters.pipeline ?? ""} onChange={(v) => { setFilter("pipeline", v); setFilter("stage", ""); }}>
            <option value="">All pipelines</option>
            {pipelines.map((p) => <option key={p.id} value={p.id}>{p.business_unit?.name ?? p.department?.name}</option>)}
          </FilterSelect>
          {pipeline && (
            <FilterSelect label="Stage" value={filters.stage ?? ""} onChange={(v) => setFilter("stage", v)}>
              <option value="">Any stage</option>
              {pipeline.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </FilterSelect>
          )}
          <FilterSelect label="Status" value={filters.status ?? ""} onChange={(v) => setFilter("status", v)}>
            <option value="">Any status</option>
            {(Object.keys(LEAD_STATUS) as LeadStatus[]).map((s) => <option key={s} value={s}>{LEAD_STATUS[s].label}</option>)}
          </FilterSelect>
          <FilterSelect label="Priority" value={filters.priority ?? ""} onChange={(v) => setFilter("priority", v)}>
            <option value="">Any priority</option>
            {(Object.keys(LEAD_PRIORITY) as LeadPriority[]).map((s) => <option key={s} value={s}>{LEAD_PRIORITY[s].label}</option>)}
          </FilterSelect>
          <FilterSelect label="Source" value={filters.source ?? ""} onChange={(v) => setFilter("source", v)}>
            <option value="">Any source</option>
            {meta.data?.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FilterSelect>
          <FilterBuilder conditions={parseConditions(filters.conditions)} onChange={(c) => setFilter("conditions", c.length ? JSON.stringify(c) : "")} />
          <FilterSelect label="Sort" value={sort} onChange={(v) => { setSort(v); setPage(1); }}>
            <option value="-created">Newest</option><option value="created">Oldest</option><option value="follow_up">Next follow-up</option>
            <option value="priority">Priority</option><option value="updated">Recently updated</option><option value="stage">Stage</option>
            {seeRevenue && <option value="value">Expected value</option>}
          </FilterSelect>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Name, ID, phone, email" className="sm:w-52" />
          <Menu>
            <MenuTrigger asChild><Button variant="ghost" size="sm" aria-label="Views"><BookmarkSimpleIcon /></Button></MenuTrigger>
            <MenuContent>
              <MenuItem onSelect={() => setSaving(true)}><BookmarkSimpleIcon /> Save this view…</MenuItem>
              {savedView?.is_mine && <MenuItem onSelect={() => api.del(`/saved-views/${savedView.id}`).then(() => { setView("open"); qc.invalidateQueries({ queryKey: ["saved-views"] }); })}><TrashIcon /> Delete “{savedView.name}”</MenuItem>}
            </MenuContent>
          </Menu>
        </ViewBar>
      </PageHeader>

      {selected.size > 0 && <BulkBar ids={[...selected]} stages={(pipeline?.stages ?? []).filter((s) => s.kind !== "LOST" && !s.is_archived)} onDone={() => { setSelected(new Set()); qc.invalidateQueries({ queryKey: ["leads"] }); }} />}

      {leads.isError ? <EmptyState icon={<FunnelIcon />} title="Couldn't load the leads" description={errorMessage(leads.error)} /> : !leads.data ? <Skeleton className="h-96" /> : rows.length === 0 ? (
        <EmptyState icon={<FunnelIcon />} title="No leads here" description={filters.conditions ? "No lead matches these filters." : search ? "Try a different search." : "New enquiries will appear here as they come in."}
          action={meta.data?.can.create && <Button variant="primary" onClick={() => setCreating(true)}><PlusIcon /> New lead</Button>} />
      ) : (
        <>
          <Table hide={{ sm: [3, 5, 6, 7, 8], md: [6, 7, 8], xl: [8] }}>
            <thead><tr>
              <Th className="w-8"><Checkbox aria-label="Select all" checked={allOnPage} onChange={() => setSelected(allOnPage ? new Set() : new Set(rows.map((r) => r.id)))} /></Th>
              <Th icon={<TextTIcon />}>Lead</Th><Th icon={<CircleHalfIcon />}>Stage</Th><Th icon={<UserIcon />}>Owner</Th>
              <Th icon={<CalendarIcon />}>Next follow-up</Th><Th icon={<FlagIcon />}>Priority</Th><Th icon={<BuildingsIcon />}>Division</Th>
              <Th icon={<TagIcon />}>Source</Th>{seeRevenue && <Th align="right">Value</Th>}
            </tr></thead>
            <tbody>
              {rows.map((l) => (
                <Tr key={l.id} onClick={() => router.push(`/leads/${l.id}`)}>
                  <Td onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${l.code}`} checked={selected.has(l.id)} onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })} /></Td>
                  <Td>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{l.name}</span>
                      <span className="truncate text-[12px] text-muted"><span className="font-mono">{l.code}</span>{l.company && ` · ${l.company}`}{l.sla_breached_at && !l.first_contacted_at && <Badge tone="red" className="ml-1.5">SLA missed</Badge>}</span>
                    </span>
                  </Td>
                  <Td>{l.status === "WON" || l.status === "LOST" ? <LeadStatusBadge status={l.status} /> : <StageBadge stage={l.stage} />}</Td>
                  <Td>{l.owner ? <span className="flex items-center gap-1.5 whitespace-nowrap"><Avatar user={l.owner} size="xs" />{l.owner.full_name}</span> : <span className="text-subtle">Unassigned</span>}</Td>
                  <Td><FollowUp at={l.next_follow_up_at} state={l.follow_up_state} action={l.next_action} /></Td>
                  <Td><PriorityBadge priority={l.priority} /></Td>
                  <Td className="whitespace-nowrap text-muted">{l.business_unit?.name ?? l.department?.name}</Td>
                  <Td className="whitespace-nowrap text-muted">{l.source?.name ?? "—"}<span className="block text-[12px] text-subtle">{fmtShortDate(l.created_at)}</span></Td>
                  {seeRevenue && <Td align="right"><Money value={l.expected_revenue} /></Td>}
                </Tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-3 flex items-center justify-between text-[13px] text-muted">
            <span>{leads.data.count} lead{leads.data.count === 1 ? "" : "s"}</span>
            {leads.data.pages > 1 && (
              <span className="flex items-center gap-1">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <span className="tabular">{page} / {leads.data.pages}</span>
                <Button size="sm" variant="ghost" disabled={page >= leads.data.pages} onClick={() => setPage(page + 1)}>Next</Button>
              </span>
            )}
          </div>
        </>
      )}
      <LeadFormDialog open={creating} onOpenChange={setCreating} />
      <SaveViewDialog open={saving} onOpenChange={setSaving} filters={filters} sort={sort} canShare={me.capabilities.manage_settings}
        onSaved={(id) => { qc.invalidateQueries({ queryKey: ["saved-views"] }); setView(`saved:${id}`); setExtra({}); }} />
    </div>
  );
}

function BulkBar({ ids, stages, onDone }: { ids: number[]; stages: Stage[]; onDone: () => void }) {
  const meta = useCrmMeta();
  const people = usePeoplePicker("leads.view");
  const [deleting, setDeleting] = useState(false);
  const [interest, setInterest] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ done: number; skipped: { code: string; reason: string }[] }>("/crm/leads/bulk", { ids, ...body }),
    onSuccess: (r) => {
      toast.success(`${r.done} updated${r.skipped.length ? ` · ${r.skipped.length} skipped` : ""}`, { description: r.skipped.slice(0, 3).map((s) => `${s.code}: ${s.reason}`).join("\n") || undefined });
      setDeleting(false);
      setInterest(null);
      onDone();
    },
  });
  const owners = useMemo(() => people.data ?? [], [people.data]);
  return (
    <div className="sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-1.5 rounded-lg bg-card px-3 py-1.5 text-[14px] shadow-[var(--shadow-menu)] animate-fade">
      <span className="font-medium">{ids.length} selected</span>
      <span className="mx-1 h-4 w-px bg-[var(--border)]" />
      {meta.data?.can.assign && (
        <Menu>
          <MenuTrigger asChild><Button size="sm" variant="ghost"><UserIcon /> Assign</Button></MenuTrigger>
          <MenuContent align="start" className="max-h-80 overflow-y-auto">
            <MenuItem onSelect={() => run.mutate({ action: "distribute" })}>Distribute by the routing rules</MenuItem>
            <MenuSeparator />
            {owners.map((p) => <MenuItem key={p.id} onSelect={() => run.mutate({ action: "assign", owner_id: p.id, reason: "Bulk reassignment" })}>{p.full_name}</MenuItem>)}
          </MenuContent>
        </Menu>
      )}
      <Menu>
        <MenuTrigger asChild><Button size="sm" variant="ghost"><FlagIcon /> Priority</Button></MenuTrigger>
        <MenuContent align="start">{(Object.keys(LEAD_PRIORITY) as LeadPriority[]).map((p) => <MenuItem key={p} onSelect={() => run.mutate({ action: "priority", priority: p })}>{LEAD_PRIORITY[p].label}</MenuItem>)}</MenuContent>
      </Menu>
      <Menu>
        <MenuTrigger asChild><Button size="sm" variant="ghost"><CircleHalfIcon /> Stage</Button></MenuTrigger>
        <MenuContent align="start" className="max-h-80 overflow-y-auto">
          {!stages.length && <p className="max-w-56 px-2 py-1.5 text-[13px] text-muted">Pick a pipeline in the filters first. Stages differ between pipelines.</p>}
          {stages.map((s) => <MenuItem key={s.id} onSelect={() => run.mutate({ action: "move", stage_id: s.id })}>{s.name}</MenuItem>)}
        </MenuContent>
      </Menu>
      <Menu>
        <MenuTrigger asChild><Button size="sm" variant="ghost"><GlobeIcon /> Source</Button></MenuTrigger>
        <MenuContent align="start" className="max-h-80 overflow-y-auto">{meta.data?.sources.map((s) => <MenuItem key={s.id} onSelect={() => run.mutate({ action: "source", source_id: s.id })}>{s.name}</MenuItem>)}</MenuContent>
      </Menu>
      <Button size="sm" variant="ghost" onClick={() => setInterest("")}><SealCheckIcon /> Interest</Button>
      {!!meta.data?.tags.length && (
        <Menu>
          <MenuTrigger asChild><Button size="sm" variant="ghost"><TagIcon /> Tag</Button></MenuTrigger>
          <MenuContent align="start">{meta.data.tags.map((t) => <MenuItem key={t.id} onSelect={() => run.mutate({ action: "tag", tag_ids: [t.id] })}>{t.name}</MenuItem>)}</MenuContent>
        </Menu>
      )}
      <Button size="sm" variant="ghost" className="text-danger-fg" onClick={() => setDeleting(true)}><TrashIcon /> Delete</Button>
      <Button size="icon" variant="ghost" className="ml-auto" aria-label="Clear selection" onClick={onDone}><XIcon /></Button>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete ${ids.length} lead${ids.length > 1 ? "s" : ""}?`} description="They move to the lead bin, where they can be restored. Their planned follow-ups are cancelled."
        confirmLabel="Delete" danger reversible loading={run.isPending} onConfirm={() => run.mutate({ action: "delete" })} />
      <Dialog open={interest !== null} onOpenChange={(o) => !o && setInterest(null)} title="Change what they're interested in" size="sm"
        footer={<><Button variant="ghost" onClick={() => setInterest(null)}>Cancel</Button><Button variant="primary" disabled={!interest?.trim()} loading={run.isPending} onClick={() => run.mutate({ action: "interest", interest })}>Change</Button></>}>
        <Field label="Interested in"><Input autoFocus maxLength={200} value={interest ?? ""} onChange={(e) => setInterest(e.target.value)} placeholder="Course, service or job" /></Field>
      </Dialog>
    </div>
  );
}

function SaveViewDialog({ open, onOpenChange, filters, sort, canShare, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; filters: Filters; sort: string; canShare: boolean; onSaved: (id: number) => void }) {
  const [name, setName] = useState("");
  const [shared, setShared] = useState("0");
  const save = useMutation({
    mutationFn: () => api.post<{ id: number }>("/saved-views", { entity: "crm.lead", name, filters, sort, is_shared: shared === "1" }),
    onSuccess: (v) => { toast.success("View saved"); onOpenChange(false); setName(""); onSaved(v.id); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save view" size="sm"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" missing={!name.trim() && "Name this view"} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4">
        <Field label="Name" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Hot leads in Kochi" /></Field>
        {canShare && <Field label="Who sees it"><Select value={shared} onChange={(e) => setShared(e.target.value)}><option value="0">Only me</option><option value="1">Everyone who can open leads</option></Select></Field>}
      </div>
    </Dialog>
  );
}
