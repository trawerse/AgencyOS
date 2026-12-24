"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DownloadSimpleIcon, LockKeyIcon, PlusIcon, WarningIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, fmtRelative } from "@/lib/format";
import { useDebounced, useOnChange } from "@/lib/hooks";
import {
  BREACH_SEVERITY, BREACH_STATUS, REQUEST_KIND, REQUEST_STATUS, SECTION_LABEL,
  type Breach, type DataRequest, type ErasurePreview, type Notice, type PrivacySummary, type RequestKind, type RetentionRow,
} from "@/lib/privacy";
import { useMe } from "@/lib/session";
import type { Paginated } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, StatCard } from "@/components/ui/card";
import { Dialog, Sheet } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, FilterSelect, PageHeader, Prop, Skeleton, Tabs, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorsOf, type Errors } from "@/features/it/common";

const TABS = [
  { value: "requests", label: "Requests" },
  { value: "breaches", label: "Breaches" },
  { value: "retention", label: "Retention" },
  { value: "notice", label: "Privacy notice" },
];

export default function PrivacyPage() {
  return <RequireCapability cap="view_privacy"><Privacy /></RequireCapability>;
}

function Privacy() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab")! : "requests";
  const summary = useQuery({ queryKey: ["privacy-summary"], queryFn: () => api.get<PrivacySummary>("/privacy/summary") });
  const s = summary.data;
  return (
    <div>
      <PageHeader icon={<LockKeyIcon />} title="Data protection"
        description="Requests from the people whose data we hold, breaches, how long records are kept, and the privacy notice (DPDP Act 2023).">
        <Tabs value={tab} onValueChange={(v) => router.replace(`${pathname}?tab=${v}`, { scroll: false })} items={TABS} />
      </PageHeader>
      {s && !s.notice_version && (
        <Callout icon={<WarningIcon />} className="mb-6">
          No privacy notice is published yet. Public forms, the portal and payment pages link to it. <button type="button" className="text-primary hover:underline" onClick={() => router.replace(`${pathname}?tab=notice`)}>Write one</button>
        </Callout>
      )}
      {tab === "requests" && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Open requests" value={s ? s.open_requests : "—"} hue="blue" />
          <StatCard label="Past due" value={s ? s.overdue_requests : "—"} tone={s?.overdue_requests ? "danger" : "default"} hint="Answer within 30 days" />
          <StatCard label="Open breaches" value={s ? s.open_breaches : "—"} tone={s?.open_breaches ? "warn" : "default"}
            hint={s?.board_overdue ? `${s.board_overdue} not reported to the Board in 72 hours` : undefined} />
          <StatCard label="Consents recorded" value={s ? s.consents_30d : "—"} hint="Last 30 days" />
        </div>
      )}
      <div key={tab} className="animate-fade">
        {tab === "requests" && <Requests linked={Number(params.get("request")) || null} />}
        {tab === "breaches" && <Breaches />}
        {tab === "retention" && <Retention />}
        {tab === "notice" && <NoticeTab />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ requests
function Requests({ linked }: { linked: number | null }) {
  const me = useMe();
  const canEdit = me.capabilities.manage_privacy;
  const [status, setStatus] = useState("OPEN,IN_PROGRESS");
  const [kind, setKind] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(linked);
  const q = useQuery({
    queryKey: ["privacy-requests", status, kind],
    queryFn: () => api.get<Paginated<DataRequest>>("/privacy/requests", { status: status || undefined, kind: kind || undefined, page_size: 200 }),
  });
  const rows = q.data?.results ?? [];
  return (
    <>
      <ViewBar className="mb-3">
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="OPEN,IN_PROGRESS">Open</option><option value="">Any status</option>
          {Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </FilterSelect>
        <FilterSelect label="Kind" value={kind} onChange={setKind}>
          <option value="">Any kind</option>{Object.entries(REQUEST_KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </FilterSelect>
        {canEdit && <Button variant="primary" size="sm" className="ml-auto" onClick={() => setCreating(true)}><PlusIcon /> Log a request</Button>}
      </ViewBar>
      {q.isError ? <EmptyState title="Couldn't load requests" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-48" /> : rows.length === 0 ? (
        <EmptyState icon={<LockKeyIcon />} title="No requests" description="When someone asks for a copy of their data, a correction or erasure, log it here. Each one is due within 30 days." />
      ) : (
        <Table hide={{ sm: [2, 4] }}>
          <thead><tr><Th>Request</Th><Th>Kind</Th><Th>Status</Th><Th>Received</Th><Th>Due</Th></tr></thead>
          <tbody>{rows.map((r) => (
            <Tr key={r.id} onClick={() => setOpenId(r.id)}>
              <Td><span className="font-medium">{r.requester_name}</span><div className="font-mono text-[12px] text-subtle">{r.number}</div></Td>
              <Td className="text-muted">{REQUEST_KIND[r.kind].label}</Td>
              <Td><Badge tone={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</Badge></Td>
              <Td className="text-muted">{fmtDate(r.received_at)}</Td>
              <Td className={r.overdue ? "font-medium text-danger-fg" : "text-muted"}>{fmtDate(r.due_on)}{r.overdue && " · overdue"}</Td>
            </Tr>
          ))}</tbody>
        </Table>
      )}
      <NewRequestDialog open={creating} onOpenChange={setCreating} onCreated={(r) => setOpenId(r.id)} />
      <RequestSheet id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

interface Person { id: number; name: string; email: string; phone: string; anonymised: boolean }

function PersonPicker({ value, onChange, initialSearch = "" }: { value: string; onChange: (v: string) => void; initialSearch?: string }) {
  const [search, setSearch] = useState(initialSearch);
  const s = useDebounced(search);
  const people = useQuery({ queryKey: ["privacy-people", s], queryFn: () => api.get<Person[]>("/privacy/people", { search: s }), enabled: s.trim().length >= 2 });
  return (
    <>
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, email or phone" />
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1.5" aria-label="Person">
        <option value="">{s.trim().length < 2 ? "Type at least two letters…" : people.data?.length ? "Choose…" : "No match"}</option>
        {(people.data ?? []).map((p) => <option key={p.id} value={p.id} disabled={p.anonymised}>{p.name}{p.email && ` · ${p.email}`}{p.phone && ` · ${p.phone}`}{p.anonymised && " (erased)"}</option>)}
      </Select>
    </>
  );
}

function NewRequestDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (r: DataRequest) => void }) {
  const qc = useQueryClient();
  const blank = { kind: "ACCESS" as RequestKind, requester_name: "", requester_email: "", requester_phone: "", details: "", contact: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setF(blank); setErrors({}); });
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => api.post<DataRequest>("/privacy/requests", { ...f, contact: f.contact ? Number(f.contact) : null }),
    meta: { form: true },
    onSuccess: (r) => { toast.success(`Logged ${r.number}`); qc.invalidateQueries({ queryKey: ["privacy-requests"] }); qc.invalidateQueries({ queryKey: ["privacy-summary"] }); onOpenChange(false); onCreated(r); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Log a data request" description="Anyone whose data we hold can ask for a copy, a correction or erasure. It's due in 30 days." size="md"
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Log request</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What they asked for" error={errors.kind} className="sm:col-span-2" hint={REQUEST_KIND[f.kind].hint}>
          <Select value={f.kind} onChange={set("kind")}>{Object.entries(REQUEST_KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
        </Field>
        <Field label="Name" required error={errors.requester_name} className="sm:col-span-2"><Input value={f.requester_name} onChange={set("requester_name")} /></Field>
        <Field label="Email" error={errors.requester_email}><Input type="email" value={f.requester_email} onChange={set("requester_email")} /></Field>
        <Field label="Phone" error={errors.requester_phone}><Input type="tel" value={f.requester_phone} onChange={set("requester_phone")} /></Field>
        <Field label="Their record" error={errors.contact} hint="You can link it later" className="sm:col-span-2">
          <PersonPicker value={f.contact} onChange={(v) => setF((s) => ({ ...s, contact: v }))} />
        </Field>
        <Field label="Details" error={errors.details} className="sm:col-span-2"><Textarea rows={3} value={f.details} onChange={set("details")} placeholder="What they asked, how it reached us" /></Field>
      </div>
    </Dialog>
  );
}

function RequestSheet({ id, onClose }: { id: number | null; onClose: () => void }) {
  const me = useMe();
  const qc = useQueryClient();
  const canEdit = me.capabilities.manage_privacy;
  const one = useQuery({ queryKey: ["privacy-request", id], queryFn: () => api.get<DataRequest>(`/privacy/requests/${id}`), enabled: !!id });
  const r = one.data;
  const preview = useQuery({ queryKey: ["privacy-request", id, "preview"], queryFn: () => api.get<ErasurePreview>(`/privacy/requests/${id}/preview`), enabled: !!r?.contact });
  const [closing, setClosing] = useState<"COMPLETED" | "REJECTED" | null>(null);
  const [erasing, setErasing] = useState(false);
  const [linking, setLinking] = useState("");
  const refresh = (d: DataRequest) => {
    qc.setQueryData(["privacy-request", d.id], d);
    qc.invalidateQueries({ queryKey: ["privacy-requests"] }); qc.invalidateQueries({ queryKey: ["privacy-summary"] });
    qc.invalidateQueries({ queryKey: ["privacy-request", d.id, "preview"] });
  };
  const patch = useMutation({ mutationFn: (body: Record<string, unknown>) => api.patch<DataRequest>(`/privacy/requests/${id}`, body), onSuccess: (d) => { refresh(d); setLinking(""); } });
  const build = useMutation({ mutationFn: () => api.post<DataRequest>(`/privacy/requests/${id}/export`), onSuccess: (d) => { refresh(d); toast.success("Copy of their data is ready"); } });
  const erase = useMutation({ mutationFn: () => api.post<DataRequest>(`/privacy/requests/${id}/erase`), onSuccess: (d) => { refresh(d); setErasing(false); toast.success("Personal details erased"); } });
  const close = useMutation({
    mutationFn: ({ outcome, resolution }: { outcome: string; resolution: string }) => api.post<DataRequest>(`/privacy/requests/${id}/close`, { outcome, resolution }),
    onSuccess: (d) => { refresh(d); setClosing(null); toast.success(d.status === "COMPLETED" ? "Request completed" : "Request rejected"); },
  });
  const open = r && (r.status === "OPEN" || r.status === "IN_PROGRESS");
  const notReady = r && [!r.contact && "Link this request to a contact first", !r.identity_verified && "Confirm their identity first"];
  const err = [patch, build, erase].find((m) => m.isError)?.error;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()} label="Data request">
      {one.isError ? <EmptyState title="Couldn't load the request" description={errorMessage(one.error)} /> : !r ? <Skeleton className="m-6 h-64" /> : (
        <div className="overflow-y-auto p-6 scrollbar-thin">
          <p className="font-mono text-[12px] text-subtle">{r.number}</p>
          <h2 className="mt-1 text-[24px] font-bold">{r.requester_name}</h2>
          <p className="mt-1 text-muted">{REQUEST_KIND[r.kind].label} <Badge tone={REQUEST_STATUS[r.status].tone} className="ml-1 align-middle">{REQUEST_STATUS[r.status].label}</Badge></p>
          {canEdit && open && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {r.kind === "ACCESS" && <Button variant={r.has_export ? "secondary" : "primary"} loading={build.isPending} missing={notReady} onClick={() => build.mutate()}>{r.has_export ? "Rebuild copy" : "Build copy of their data"}</Button>}
              {r.kind === "ERASURE" && <Button variant="primary" missing={notReady} onClick={() => setErasing(true)}>Erase their details…</Button>}
              {r.kind !== "ERASURE" && <Button variant={r.kind === "ACCESS" ? "secondary" : "primary"} onClick={() => setClosing("COMPLETED")}>Complete</Button>}
              <Button variant="ghost" onClick={() => setClosing("REJECTED")}>Reject</Button>
            </div>
          )}
          {err && <p className="mt-2 text-[13px] text-danger-fg">{errorMessage(err)}</p>}
          {r.has_export && (
            <a href={`/api/privacy/requests/${r.id}/download`} className="mt-3 inline-flex items-center gap-1.5 text-[14px] text-primary hover:underline"><DownloadSimpleIcon /> Download their data (JSON)</a>
          )}
          <div className="mt-5 grid gap-1 text-[14px]">
            <Prop label="Received">{fmtDate(r.received_at)}</Prop>
            <Prop label="Due">{fmtDate(r.due_on)}{r.overdue && <span className="ml-1.5 text-danger-fg">overdue</span>}</Prop>
            <Prop label="Email">{r.requester_email || "—"}</Prop>
            <Prop label="Phone">{r.requester_phone || "—"}</Prop>
            <Prop label="Identity">
              {canEdit && open ? (
                <label className="flex items-center gap-2"><Checkbox checked={r.identity_verified} disabled={patch.isPending} onChange={(e) => patch.mutate({ identity_verified: e.target.checked })} /> Verified</label>
              ) : r.identity_verified ? "Verified" : "Not verified"}
            </Prop>
            <Prop label="Their record">{r.contact_name ?? "Not linked"}</Prop>
            {r.completed_at && <Prop label={r.status === "REJECTED" ? "Rejected" : "Completed"}>{fmtDate(r.completed_at)}{r.completed_by && ` by ${r.completed_by.full_name}`}</Prop>}
          </div>
          {canEdit && open && (
            <div className="mt-3">
              <Field label={r.contact ? "Link a different record" : "Link their record"} hint="Needed before building a copy or erasing">
                <PersonPicker value={linking} onChange={setLinking} initialSearch={r.requester_email || r.requester_name} />
              </Field>
              {linking && <Button size="sm" className="mt-2" loading={patch.isPending} onClick={() => patch.mutate({ contact: Number(linking) })}>Link</Button>}
            </div>
          )}
          {r.details && <section className="mt-6"><h3 className="mb-1 text-[14px] font-semibold">Details</h3><p className="text-[14px] whitespace-pre-wrap">{r.details}</p></section>}
          {r.resolution && <section className="mt-6"><h3 className="mb-1 text-[14px] font-semibold">Outcome</h3><p className="text-[14px] whitespace-pre-wrap">{r.resolution}</p></section>}
          {r.kind === "ERASURE" && preview.data && "anonymised" in preview.data && (
            <section className="mt-6">
              <h3 className="mb-1 text-[14px] font-semibold">What erasure changes</h3>
              <ul className="text-[14px] text-muted">
                {Object.entries(preview.data.anonymised).filter(([, n]) => n > 0).map(([k, n]) => <li key={k}>{SECTION_LABEL[k] ?? k}: {n}</li>)}
                <li>Their name, phone, email, address and uploaded documents</li>
              </ul>
              {preview.data.retained.invoices > 0 && <p className="mt-2 text-[13px] text-subtle">Kept: {preview.data.retained.invoices} invoice(s). {preview.data.retained_reason}</p>}
            </section>
          )}
        </div>
      )}
      <ConfirmDialog open={erasing} onOpenChange={setErasing} danger title="Erase this person's details?" confirmLabel="Erase"
        description="Names, phone numbers, emails, notes and uploaded documents are removed from every division. Records stay for counts and reports but no longer identify them. This can't be undone."
        loading={erase.isPending} onConfirm={() => erase.mutate()} />
      <ConfirmDialog open={!!closing} onOpenChange={(o) => !o && setClosing(null)} title={closing === "REJECTED" ? "Reject the request" : "Complete the request"}
        noteLabel={closing === "REJECTED" ? "Why it was rejected" : "What was done"} noteRequired confirmLabel={closing === "REJECTED" ? "Reject" : "Complete"}
        loading={close.isPending} onConfirm={(note) => closing && close.mutate({ outcome: closing, resolution: note })} />
    </Sheet>
  );
}

// ------------------------------------------------------------------ breaches
function Breaches() {
  const me = useMe();
  const canEdit = me.capabilities.manage_privacy;
  const [status, setStatus] = useState("OPEN,CONTAINED");
  const [editing, setEditing] = useState<Breach | "new" | null>(null);
  const q = useQuery({ queryKey: ["privacy-breaches", status], queryFn: () => api.get<Paginated<Breach>>("/privacy/breaches", { status: status || undefined, page_size: 200 }) });
  const rows = q.data?.results ?? [];
  const [now] = useState(() => Date.now());
  return (
    <>
      <ViewBar className="mb-3">
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="OPEN,CONTAINED">Open</option><option value="">Any status</option>
          {Object.entries(BREACH_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </FilterSelect>
        {canEdit && <Button variant="primary" size="sm" className="ml-auto" onClick={() => setEditing("new")}><PlusIcon /> Log a breach</Button>}
      </ViewBar>
      {q.isError ? <EmptyState title="Couldn't load breaches" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-48" /> : rows.length === 0 ? (
        <EmptyState icon={<LockKeyIcon />} title="No breaches" description="If personal data is lost, stolen or exposed, log it here. The Data Protection Board must be told within 72 hours." />
      ) : (
        <Table hide={{ sm: [2, 4] }}>
          <thead><tr><Th>Breach</Th><Th>Severity</Th><Th>Status</Th><Th>Detected</Th><Th>Board</Th></tr></thead>
          <tbody>{rows.map((b) => {
            const late = !b.board_notified_at && b.status !== "CLOSED" && new Date(b.board_due_at).getTime() < now;
            return (
              <Tr key={b.id} onClick={canEdit ? () => setEditing(b) : undefined}>
                <Td><span className="font-medium">{b.title}</span><div className="font-mono text-[12px] text-subtle">{b.number}</div></Td>
                <Td><Badge tone={BREACH_SEVERITY[b.severity].tone}>{BREACH_SEVERITY[b.severity].label}</Badge></Td>
                <Td><Badge tone={BREACH_STATUS[b.status].tone}>{BREACH_STATUS[b.status].label}</Badge></Td>
                <Td className="text-muted">{fmtDate(b.detected_at)}</Td>
                <Td className={late ? "font-medium text-danger-fg" : "text-muted"}>{b.board_notified_at ? `Told ${fmtDate(b.board_notified_at)}` : late ? "Overdue" : `Due ${fmtRelative(b.board_due_at)}`}</Td>
              </Tr>
            );
          })}</tbody>
        </Table>
      )}
      <BreachDialog breach={editing} onClose={() => setEditing(null)} />
    </>
  );
}

const toLocal = (v: string | null) => (v ? v.slice(0, 16) : "");

function BreachDialog({ breach, onClose }: { breach: Breach | "new" | null; onClose: () => void }) {
  const qc = useQueryClient();
  const b = breach && breach !== "new" ? breach : null;
  const init = () => ({
    title: b?.title ?? "", description: b?.description ?? "", severity: b?.severity ?? "MEDIUM", status: b?.status ?? "OPEN",
    occurred_at: toLocal(b?.occurred_at ?? null), detected_at: toLocal(b?.detected_at ?? null), data_categories: b?.data_categories ?? "",
    affected_count: b?.affected_count != null ? String(b.affected_count) : "", actions_taken: b?.actions_taken ?? "",
    board_notified_at: toLocal(b?.board_notified_at ?? null), principals_notified_at: toLocal(b?.principals_notified_at ?? null),
  });
  const [f, setF] = useState(init);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(breach === null ? null : b?.id ?? "new", () => { setF(init()); setErrors({}); });
  const set = (k: keyof ReturnType<typeof init>) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const iso = (v: string) => (v ? new Date(v).toISOString() : null);
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, affected_count: f.affected_count === "" ? null : Number(f.affected_count), occurred_at: iso(f.occurred_at),
        detected_at: iso(f.detected_at) ?? undefined, board_notified_at: iso(f.board_notified_at), principals_notified_at: iso(f.principals_notified_at) };
      return b ? api.patch<Breach>(`/privacy/breaches/${b.id}`, body) : api.post<Breach>("/privacy/breaches", body);
    },
    meta: { form: true },
    onSuccess: () => { toast.success(b ? "Saved" : "Breach logged"); qc.invalidateQueries({ queryKey: ["privacy-breaches"] }); qc.invalidateQueries({ queryKey: ["privacy-summary"] }); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={breach !== null} onOpenChange={(o) => !o && onClose()} title={b ? b.number : "Log a breach"} size="lg"
      description={b ? undefined : "Record what happened as soon as you know. You can fill in the rest as the investigation goes on."}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{b ? "Save" : "Log breach"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What happened" required error={errors.title} className="sm:col-span-2"><Input value={f.title} onChange={set("title")} placeholder="e.g. Laptop with candidate files stolen" /></Field>
        <Field label="Severity" error={errors.severity}><Select value={f.severity} onChange={set("severity")}>{Object.entries(BREACH_SEVERITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
        <Field label="Status" error={errors.status}><Select value={f.status} onChange={set("status")}>{Object.entries(BREACH_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
        <Field label="Happened" error={errors.occurred_at}><Input type="datetime-local" value={f.occurred_at} onChange={set("occurred_at")} /></Field>
        <Field label="Detected" error={errors.detected_at} hint={b ? undefined : "Blank means now"}><Input type="datetime-local" value={f.detected_at} onChange={set("detected_at")} /></Field>
        <Field label="Data involved" error={errors.data_categories}><Input value={f.data_categories} onChange={set("data_categories")} placeholder="Names, phones, passports…" /></Field>
        <Field label="People affected" error={errors.affected_count}><Input type="number" min={0} value={f.affected_count} onChange={set("affected_count")} /></Field>
        <Field label="Description" error={errors.description} className="sm:col-span-2"><Textarea rows={3} value={f.description} onChange={set("description")} /></Field>
        <Field label="Actions taken" error={errors.actions_taken} className="sm:col-span-2"><Textarea rows={2} value={f.actions_taken} onChange={set("actions_taken")} /></Field>
        <Field label="Board told" error={errors.board_notified_at} hint="Within 72 hours of detection"><Input type="datetime-local" value={f.board_notified_at} onChange={set("board_notified_at")} /></Field>
        <Field label="People told" error={errors.principals_notified_at}><Input type="datetime-local" value={f.principals_notified_at} onChange={set("principals_notified_at")} /></Field>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ retention
function Retention() {
  const me = useMe();
  const qc = useQueryClient();
  const canEdit = me.capabilities.manage_privacy;
  const q = useQuery({ queryKey: ["privacy-retention"], queryFn: () => api.get<RetentionRow[]>("/privacy/retention") });
  const [running, setRunning] = useState<RetentionRow | null>(null);
  const [days, setDays] = useState<Record<string, string>>({});
  const update = useMutation({
    mutationFn: (body: { key: string; keep_days?: number; active?: boolean }) => api.patch<RetentionRow[]>("/privacy/retention", body),
    onSuccess: (rows, v) => { qc.setQueryData(["privacy-retention"], rows); setDays((d) => { const n = { ...d }; delete n[v.key]; return n; }); toast.success("Saved"); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = useMutation({
    mutationFn: (key: string) => api.post<{ count: number }>("/privacy/retention", { key }),
    onSuccess: (r) => { toast.success(r.count ? `${r.count} record(s) handled` : "Nothing was due"); setRunning(null); qc.invalidateQueries({ queryKey: ["privacy-retention"] }); },
  });
  if (q.isError) return <EmptyState title="Couldn't load retention policies" description={errorMessage(q.error)} />;
  if (!q.data) return <Skeleton className="h-64" />;
  return (
    <>
      <p className="mb-4 max-w-2xl text-[14px] text-muted">Personal data is kept only as long as it&apos;s needed. Active policies run every night; records that reach their period are erased or deleted. Tax and accounting records are never touched.</p>
      <div className="flex flex-col divide-y divide-border">
        {q.data.map((r) => (
          <div key={r.key} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
            <div className="min-w-0 flex-[1_1_18rem]">
              <p className="font-medium">{r.label}</p>
              <p className="mt-0.5 text-[13px] text-muted">{r.description}</p>
              <p className="mt-1 text-[12px] text-subtle">
                {r.due ? `${r.due} due now` : "Nothing due"} · {r.last_run_at ? `last run ${fmtRelative(r.last_run_at)}, ${r.last_count} handled` : "not run yet"}
              </p>
            </div>
            <label className="flex items-center gap-2 text-[14px]">
              <span className="text-muted">Keep</span>
              <Input type="number" min={7} className="w-24" aria-label={`Days to keep: ${r.label}`} disabled={!canEdit}
                value={days[r.key] ?? String(r.keep_days)} onChange={(e) => setDays((d) => ({ ...d, [r.key]: e.target.value }))}
                onBlur={() => { const v = days[r.key]; if (v !== undefined && Number(v) !== r.keep_days) update.mutate({ key: r.key, keep_days: Number(v) }); }} />
              <span className="text-muted">days, then {r.action}</span>
            </label>
            <div className="flex items-center gap-3">
              <Switch checked={r.active} disabled={!canEdit || update.isPending} onCheckedChange={(v) => update.mutate({ key: r.key, active: v })} label={`Run automatically: ${r.label}`} />
              {canEdit && <Button size="sm" variant="ghost" disabled={!r.due} onClick={() => setRunning(r)}>Run now</Button>}
            </div>
          </div>
        ))}
      </div>
      <ConfirmDialog open={!!running} onOpenChange={(o) => !o && setRunning(null)} danger title={`Run "${running?.label ?? ""}" now?`} confirmLabel="Run"
        description={running ? `${running.due} record(s) will be ${running.action === "anonymise" ? "erased" : "deleted"}. This can't be undone.` : undefined}
        loading={run.isPending} onConfirm={() => running && run.mutate(running.key)} />
    </>
  );
}

// ------------------------------------------------------------------ notice
function NoticeTab() {
  const me = useMe();
  const qc = useQueryClient();
  const canEdit = me.capabilities.manage_privacy;
  const q = useQuery({ queryKey: ["privacy-notices"], queryFn: () => api.get<Paginated<Notice>>("/privacy/notices", { page_size: 50 }) });
  const [editing, setEditing] = useState<Notice | "new" | null>(null);
  const [publishing, setPublishing] = useState<Notice | null>(null);
  const publish = useMutation({
    mutationFn: (id: number) => api.post<Notice>(`/privacy/notices/${id}/publish`),
    onSuccess: () => { toast.success("Published"); setPublishing(null); qc.invalidateQueries({ queryKey: ["privacy-notices"] }); qc.invalidateQueries({ queryKey: ["privacy-summary"] }); },
  });
  if (q.isError) return <EmptyState title="Couldn't load the notice" description={errorMessage(q.error)} />;
  if (!q.data) return <Skeleton className="h-64" />;
  const rows = q.data.results;
  const current = rows.find((n) => n.published_at);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-[1_1_18rem] text-[14px] text-muted">
          {current ? <>Version {current.version} is live at <a href="/privacy-notice" target="_blank" rel="noreferrer" className="text-primary hover:underline">/privacy-notice</a>, published {fmtDate(current.published_at)}.</> : "Nothing is published yet."}
          {" "}Consents record the version the person saw. A published version can&apos;t change: write a new one.
        </p>
        {canEdit && <Button variant="primary" size="sm" onClick={() => setEditing("new")}><PlusIcon /> New version</Button>}
      </div>
      {rows.length === 0 ? <EmptyState icon={<LockKeyIcon />} title="No notice yet" description="Tell people what you collect, why, how long you keep it, their rights and whom to contact." /> : (
        <Table>
          <thead><tr><Th>Version</Th><Th>Status</Th><Th>Created</Th><Th /></tr></thead>
          <tbody>{rows.map((n) => (
            <Tr key={n.id} onClick={!n.published_at && canEdit ? () => setEditing(n) : undefined}>
              <Td className="font-medium">{n.version}</Td>
              <Td>{n.published_at ? <Badge tone={n.id === current?.id ? "green" : "neutral"}>{n.id === current?.id ? "Live" : "Replaced"}</Badge> : <Badge>Draft</Badge>}</Td>
              <Td className="text-muted">{fmtDate(n.created_at)}</Td>
              <Td align="right">{!n.published_at && canEdit && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setPublishing(n); }}>Publish</Button>}</Td>
            </Tr>
          ))}</tbody>
        </Table>
      )}
      <NoticeDialog notice={editing} latest={current} onClose={() => setEditing(null)} />
      <ConfirmDialog open={!!publishing} onOpenChange={(o) => !o && setPublishing(null)} title={`Publish version ${publishing?.version ?? ""}?`} confirmLabel="Publish"
        description="It replaces the live notice everywhere, and can't be edited afterwards." loading={publish.isPending} onConfirm={() => publishing && publish.mutate(publishing.id)} />
    </>
  );
}

const TEMPLATE = `## Who we are
FyndBiz Global and its divisions (FyndAds, Fynd Tech, FyndBiz Job Consultancy, FyndBiz Abroad, Study Abroad and India Education).

## What we collect and why
Your name and contact details to answer your enquiry and provide the service you ask for. Education and work history, and identity documents, only where a course, admission or job application needs them. Payment details for fees and invoices.

## How long we keep it
Until the purpose is served, then as long as the law requires (tax records: 8 years). Enquiries that don't go further are erased after 3 years.

## Your rights
You can ask for a copy of your data, correct it, have it erased, withdraw consent, nominate someone to act for you, or raise a grievance.

## Contact
Write to our grievance officer at the address below.`;

function NoticeDialog({ notice, latest, onClose }: { notice: Notice | "new" | null; latest?: Notice; onClose: () => void }) {
  const qc = useQueryClient();
  const n = notice && notice !== "new" ? notice : null;
  const init = () => ({
    version: n?.version ?? "", body: n?.body ?? latest?.body ?? TEMPLATE,
    grievance_officer: n?.grievance_officer ?? latest?.grievance_officer ?? "", grievance_email: n?.grievance_email ?? latest?.grievance_email ?? "",
  });
  const [f, setF] = useState(init);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(notice === null ? null : n?.id ?? "new", () => { setF(init()); setErrors({}); });
  const set = (k: keyof ReturnType<typeof init>) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => (n ? api.patch<Notice>(`/privacy/notices/${n.id}`, f) : api.post<Notice>("/privacy/notices", f)),
    meta: { form: true },
    onSuccess: () => { toast.success("Draft saved"); qc.invalidateQueries({ queryKey: ["privacy-notices"] }); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={notice !== null} onOpenChange={(o) => !o && onClose()} title={n ? `Privacy notice ${n.version}` : "New privacy notice"} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save draft</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Version" required error={errors.version}><Input value={f.version} onChange={set("version")} placeholder="e.g. 1.0" /></Field>
        <div />
        <Field label="Grievance officer" error={errors.grievance_officer}><Input value={f.grievance_officer} onChange={set("grievance_officer")} /></Field>
        <Field label="Grievance email" error={errors.grievance_email}><Input type="email" value={f.grievance_email} onChange={set("grievance_email")} /></Field>
        <Field label="Notice" required error={errors.body} hint="Markdown: ## for headings" className="sm:col-span-2"><Textarea rows={14} value={f.body} onChange={set("body")} className="font-mono text-[13px]" /></Field>
      </div>
    </Dialog>
  );
}
