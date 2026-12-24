"use client";

/** IT delivery views on a project: milestones, client deliverables and bugs (SRS Module 7). */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BugBeetleIcon, CheckCircleIcon, DotsThreeIcon, FlagBannerIcon, PackageIcon, PencilSimpleIcon, PlusIcon, TrashIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtRelative, fmtShortDate } from "@/lib/format";
import { useOnChange } from "@/lib/hooks";
import {
  DELIVERABLE_STATUS, HEALTH, ISSUE_ACTION, ISSUE_SOURCE, ISSUE_STATUS, MILESTONE_STATUS, SEVERITY,
  type DeliveryStats, type Deliverable, type Health, type Issue, type IssueAction, type Milestone, type Severity,
} from "@/lib/it";
import { useMe } from "@/lib/session";
import type { Paginated, Project } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, EmptyState, FilterSelect, Segmented, Skeleton, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { errorsOf, Figure, Figures, Money, Stars, type Errors } from "@/features/it/common";

const people = (p: Project) => [p.manager, ...p.members.filter((m) => m.id !== p.manager.id)];

function useRefresh(projectId: number) {
  const qc = useQueryClient();
  return () => {
    for (const k of ["milestones", "deliverables", "issues", "delivery", "project-payments"]) qc.invalidateQueries({ queryKey: [k, projectId] });
    qc.invalidateQueries({ queryKey: ["project", projectId] });
    qc.invalidateQueries({ queryKey: ["tasks", "project", projectId] });
  };
}

/** Health line shown above the delivery views. */
export function DeliveryStrip({ project }: { project: Project }) {
  const q = useQuery({ queryKey: ["delivery", project.id], queryFn: () => api.get<DeliveryStats & { health: Health }>(`/projects/${project.id}/delivery`) });
  if (!q.data) return <Skeleton className="h-[74px]" />;
  const d = q.data;
  return (
    <Figures className="mb-5">
      <Figure label="Health" value={<Badge tone={HEALTH[d.health].tone} className="align-middle text-[13px]">{HEALTH[d.health].label}</Badge>} hint={d.milestones.overdue ? `${d.milestones.overdue} milestone${d.milestones.overdue === 1 ? "" : "s"} overdue` : "No overdue milestones"} />
      <Figure label="Milestones done" value={`${d.milestones.completed}/${d.milestones.total}`} hint={d.milestones.on_time_rate != null ? `${d.milestones.on_time_rate}% on time` : undefined} />
      <Figure label="Open bugs" value={d.issues.open} tone={d.issues.critical_open ? "danger" : undefined} hint={d.issues.critical_open ? `${d.issues.critical_open} critical` : `${d.issues.closed} closed`} />
      <Figure label="Client sign-off" value={`${d.deliverables.approved}/${d.deliverables.total}`} hint={d.client_rating ? <span>Rating <Stars value={d.client_rating} /></span> : d.deliverables.awaiting_client ? `${d.deliverables.awaiting_client} with the client` : undefined} />
    </Figures>
  );
}

// ------------------------------------------------------------------ milestones
export function MilestonesView({ project }: { project: Project }) {
  const refresh = useRefresh(project.id);
  const q = useQuery({ queryKey: ["milestones", project.id], queryFn: () => api.get<Milestone[]>("/milestones", { project: project.id }) });
  const [editing, setEditing] = useState<Milestone | "new" | null>(null);
  const [removing, setRemoving] = useState<Milestone | null>(null);
  const act = useMutation({
    mutationFn: ({ m, action }: { m: Milestone; action: "complete" | "reopen" }) => api.post<Milestone>(`/milestones/${m.id}/${action}`),
    onSuccess: (m, v) => { toast.success(v.action === "complete" ? `${m.name} completed` : `${m.name} reopened`); refresh(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const del = useMutation({
    mutationFn: (m: Milestone) => api.del(`/milestones/${m.id}`),
    onSuccess: () => { toast.success("Milestone deleted"); setRemoving(null); refresh(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const rows = q.data ?? [];
  const showMoney = rows.some((m) => m.amount !== undefined);
  return (
    <div>
      <DeliveryStrip project={project} />
      <ViewBar className="mb-3">
        <span className="text-[13px] text-muted">Plan the work in stages; a milestone that needs client approval closes once its deliverables are signed off.</span>
        {project.can_manage && <Button size="sm" variant="primary" className="ml-auto" onClick={() => setEditing("new")}><PlusIcon /> Milestone</Button>}
      </ViewBar>
      {!q.data ? <Skeleton className="h-48" /> : !rows.length ? (
        <EmptyState icon={<FlagBannerIcon />} title="No milestones yet" description="Break the project into stages with dates, deliverables and payments." />
      ) : (
        <Table hide={{ sm: [2, 4, 5], md: [5] }}>
          <thead><tr><Th>Milestone</Th><Th>Status</Th><Th>Dates</Th><Th>Tasks</Th><Th>Sign-off</Th>{showMoney && <Th align="right">Amount</Th>}<Th /></tr></thead>
          <tbody>
            {rows.map((m) => (
              <Tr key={m.id}>
                <Td>
                  <span className="font-medium">{m.name}</span>
                  {m.open_issues > 0 && <span className="ml-2 inline-flex items-center gap-0.5 text-[12px] text-danger-fg"><BugBeetleIcon className="size-3.5" />{m.open_issues}</span>}
                  {m.description && <span className="block max-w-md truncate text-[12px] text-muted">{m.description}</span>}
                </Td>
                <Td><Badge tone={MILESTONE_STATUS[m.status].tone}>{MILESTONE_STATUS[m.status].label}</Badge></Td>
                <Td className="whitespace-nowrap text-[13px]">
                  <span className="text-muted">{m.start_date ? `${fmtShortDate(m.start_date)} → ` : ""}</span>
                  <span className={cn(m.is_overdue && "font-medium text-danger-fg")}>{fmtShortDate(m.due_date) || "No date"}</span>
                  {m.completed_on && <span className={cn("block text-[12px]", m.on_time === false ? "text-warning" : "text-muted")}>Done {fmtShortDate(m.completed_on)}{m.on_time === false && " · late"}</span>}
                </Td>
                <Td><span className="flex items-center gap-2"><Progress value={m.task_total ? (m.task_done / m.task_total) * 100 : 0} className="w-20" /><span className="text-[12px] text-muted tabular">{m.task_done}/{m.task_total}</span></span></Td>
                <Td className="text-[13px] text-muted">{m.requires_client_approval ? `${m.deliverable_approved}/${m.deliverable_total} approved` : "Not needed"}</Td>
                {showMoney && <Td align="right"><Money value={m.amount} /></Td>}
                <Td align="right">
                  {project.can_manage && (
                    <Menu>
                      <MenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`Actions for ${m.name}`}><DotsThreeIcon /></Button></MenuTrigger>
                      <MenuContent>
                        {m.status !== "COMPLETED" && m.status !== "CANCELLED" && <MenuItem onSelect={() => act.mutate({ m, action: "complete" })}><CheckCircleIcon /> Mark complete</MenuItem>}
                        {m.status === "COMPLETED" && <MenuItem onSelect={() => act.mutate({ m, action: "reopen" })}><FlagBannerIcon /> Reopen</MenuItem>}
                        <MenuItem onSelect={() => setEditing(m)}><PencilSimpleIcon /> Edit</MenuItem>
                        {m.status !== "COMPLETED" && <MenuItem danger onSelect={() => setRemoving(m)}><TrashIcon /> Delete</MenuItem>}
                      </MenuContent>
                    </Menu>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <MilestoneDialog project={project} milestone={editing} onClose={() => setEditing(null)} onSaved={refresh} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Delete ${removing?.name}?`} description="Its tasks, deliverables and payments stay on the project without a milestone."
        confirmLabel="Delete" danger loading={del.isPending} onConfirm={() => removing && del.mutate(removing)} />
    </div>
  );
}

function MilestoneDialog({ project, milestone, onClose, onSaved }: { project: Project; milestone: Milestone | "new" | null; onClose: () => void; onSaved: () => void }) {
  const me = useMe();
  const open = milestone != null;
  const m = milestone && milestone !== "new" ? milestone : null;
  const moneyEdit = me.fields_access["projects.revenue"] === "edit";
  const [f, setF] = useState({ name: "", description: "", start_date: "", due_date: "", amount: "", requires_client_approval: true });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? m?.id ?? "new" : null, () => {
    setErrors({});
    setF(m ? { name: m.name, description: m.description, start_date: m.start_date ?? "", due_date: m.due_date ?? "", amount: m.amount ?? "", requires_client_approval: m.requires_client_approval }
      : { name: "", description: "", start_date: "", due_date: "", amount: "", requires_client_approval: true });
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { project_id: project.id, name: f.name, description: f.description, start_date: f.start_date || null, due_date: f.due_date || null,
        requires_client_approval: f.requires_client_approval, ...(moneyEdit ? { amount: f.amount || null } : {}) };
      return m ? api.patch(`/milestones/${m.id}`, body) : api.post("/milestones", body);
    },
    onSuccess: () => { toast.success("Milestone saved"); onSaved(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={m ? "Edit milestone" : "New milestone"}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="ms-form" loading={save.isPending} missing={!f.name.trim() && "Enter a name"}>Save</Button></>}>
      <form id="ms-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Field label="Name" required error={errors.name}><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Beta release" /></Field>
        <Field label="What's included"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Start"><Input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
          <Field label="Due" error={errors.due_date}><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        </div>
        {moneyEdit && <Field label="Value (₹, excl. GST)" error={errors.amount} hint="For reporting; payments are planned on the Finance view."><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>}
        <label className="flex items-center gap-2 text-[14px]"><Checkbox checked={f.requires_client_approval} onChange={(e) => setF({ ...f, requires_client_approval: e.target.checked })} /> Needs the client&apos;s sign-off on its deliverables</label>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ deliverables
export function DeliverablesView({ project }: { project: Project }) {
  const refresh = useRefresh(project.id);
  const q = useQuery({ queryKey: ["deliverables", project.id], queryFn: () => api.get<Deliverable[]>("/deliverables", { project: project.id }) });
  const ms = useQuery({ queryKey: ["milestones", project.id], queryFn: () => api.get<Milestone[]>("/milestones", { project: project.id }) });
  const [creating, setCreating] = useState(false);
  const [deciding, setDeciding] = useState<Deliverable | null>(null);
  const submit = useMutation({
    mutationFn: (d: Deliverable) => api.post<Deliverable>(`/deliverables/${d.id}/submit`),
    onSuccess: (d) => { toast.success(`${d.title} sent to the client`); refresh(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const rows = q.data ?? [];
  return (
    <div>
      <ViewBar className="mb-3">
        <span className="text-[13px] text-muted">What the client signs off: designs, builds, documents. Record their decision here.</span>
        {project.can_manage && <Button size="sm" variant="primary" className="ml-auto" onClick={() => setCreating(true)}><PlusIcon /> Deliverable</Button>}
      </ViewBar>
      {!q.data ? <Skeleton className="h-48" /> : !rows.length ? (
        <EmptyState icon={<PackageIcon />} title="No deliverables yet" description="Add what the client needs to approve for each milestone." />
      ) : (
        <Table hide={{ sm: [2, 4, 5] }}>
          <thead><tr><Th>Deliverable</Th><Th>Milestone</Th><Th>Status</Th><Th>Due</Th><Th>Client decision</Th><Th /></tr></thead>
          <tbody>
            {rows.map((d) => (
              <Tr key={d.id}>
                <Td><span className="font-medium">{d.title}</span>{d.round > 1 && <span className="ml-2 text-[12px] text-muted">Round {d.round}</span>}</Td>
                <Td className="text-muted">{d.milestone?.name ?? "—"}</Td>
                <Td><Badge tone={DELIVERABLE_STATUS[d.status].tone}>{DELIVERABLE_STATUS[d.status].label}</Badge></Td>
                <Td className="text-muted whitespace-nowrap">{fmtShortDate(d.due_date) || "—"}</Td>
                <Td className="max-w-xs text-[13px]">
                  {d.decided_on ? (
                    <>
                      <span>{d.decided_by_name} · {fmtShortDate(d.decided_on)}</span> {d.rating && <Stars value={d.rating} />}
                      {d.decision_note && <span className="block truncate text-muted" title={d.decision_note}>{d.decision_note}</span>}
                    </>
                  ) : d.submitted_at ? <span className="text-muted">Sent {fmtRelative(d.submitted_at)}</span> : <span className="text-subtle">—</span>}
                </Td>
                <Td align="right" className="whitespace-nowrap">
                  {project.can_manage && d.status === "SUBMITTED" && <Button size="sm" onClick={() => setDeciding(d)}>Record decision</Button>}
                  {project.can_manage && ["PENDING", "IN_PROGRESS", "CHANGES_REQUESTED"].includes(d.status) && (
                    <Button size="sm" variant="ghost" loading={submit.isPending && submit.variables?.id === d.id} onClick={() => submit.mutate(d)}>{d.status === "CHANGES_REQUESTED" ? "Resubmit" : "Send to client"}</Button>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <NewDeliverableDialog open={creating} onOpenChange={setCreating} project={project} milestones={ms.data ?? []} onSaved={refresh} />
      <DecisionDialog deliverable={deciding} onClose={() => setDeciding(null)} onSaved={refresh} />
    </div>
  );
}

function NewDeliverableDialog({ open, onOpenChange, project, milestones, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; milestones: Milestone[]; onSaved: () => void }) {
  const [f, setF] = useState({ title: "", description: "", milestone_id: "", due_date: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF({ title: "", description: "", milestone_id: "", due_date: "" }); });
  const save = useMutation({
    mutationFn: () => api.post("/deliverables", { project_id: project.id, title: f.title, description: f.description, milestone_id: f.milestone_id ? Number(f.milestone_id) : null, due_date: f.due_date || null }),
    onSuccess: () => { toast.success("Deliverable added"); onSaved(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New deliverable"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="dl-form" loading={save.isPending} missing={!f.title.trim() && "Enter a title"}>Add</Button></>}>
      <form id="dl-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Field label="Title" required error={errors.title}><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Checkout UX prototype" /></Field>
        <Field label="Description"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Milestone" error={errors.milestone_id}><Select value={f.milestone_id} onChange={(e) => setF({ ...f, milestone_id: e.target.value })}><option value="">None</option>{milestones.filter((m) => m.status !== "COMPLETED").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
          <Field label="Due"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        </div>
      </form>
    </Dialog>
  );
}

function DecisionDialog({ deliverable, onClose, onSaved }: { deliverable: Deliverable | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ decision: "APPROVED", client_name: "", note: "", rating: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(deliverable?.id ?? null, () => { setErrors({}); setF({ decision: "APPROVED", client_name: "", note: "", rating: "" }); });
  const save = useMutation({
    mutationFn: () => api.post(`/deliverables/${deliverable!.id}/decide`, { ...f, rating: f.rating ? Number(f.rating) : null }),
    onSuccess: () => { toast.success("Client decision recorded"); onSaved(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={!!deliverable} onOpenChange={(o) => !o && onClose()} title="Client decision" description={deliverable?.title}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="dec-form" loading={save.isPending} missing={[!f.client_name.trim() && "Say who decided at the client", f.decision !== "APPROVED" && !f.note.trim() && "Say what changes they asked for"]}>Save</Button></>}>
      <form id="dec-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Segmented value={f.decision} onChange={(v) => setF({ ...f, decision: v })} options={[{ value: "APPROVED", label: "Approved" }, { value: "CHANGES_REQUESTED", label: "Changes requested" }]} />
        <Field label="Who decided at the client" required error={errors.client_name}><Input value={f.client_name} onChange={(e) => setF({ ...f, client_name: e.target.value })} placeholder="Name and role" /></Field>
        <Field label={f.decision === "APPROVED" ? "Note" : "Changes asked for"} required={f.decision !== "APPROVED"} error={errors.note}><Textarea rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {f.decision === "APPROVED" && (
          <Field label="Client's rating" error={errors.rating}><Select value={f.rating} onChange={(e) => setF({ ...f, rating: e.target.value })}><option value="">Not given</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)} ({n})</option>)}</Select></Field>
        )}
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ bugs
export function BugsView({ project }: { project: Project }) {
  const refresh = useRefresh(project.id);
  const [status, setStatus] = useState("OPEN,IN_PROGRESS,FIXED");
  const [severity, setSeverity] = useState("");
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<{ issue: Issue; action: IssueAction } | null>(null);
  const q = useQuery({
    queryKey: ["issues", project.id, status, severity],
    queryFn: () => api.get<Paginated<Issue>>("/issues", { project: project.id, status: status || undefined, severity: severity || undefined, page_size: 200 }),
  });
  const move = useMutation({
    mutationFn: ({ issue, action, note }: { issue: Issue; action: IssueAction; note?: string }) => api.post<Issue>(`/issues/${issue.id}/move`, { action, note: note ?? "" }),
    onSuccess: (i, v) => { toast.success(`${i.code}: ${ISSUE_ACTION[v.action].toLowerCase()}`); setPending(null); refresh(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const run = (issue: Issue, action: IssueAction) => (action === "reopen" || action === "wont_fix" ? setPending({ issue, action }) : move.mutate({ issue, action }));
  const rows = q.data?.results ?? [];
  return (
    <div>
      <ViewBar className="mb-3">
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="OPEN,IN_PROGRESS,FIXED">Not closed</option><option value="OPEN,IN_PROGRESS">Open & fixing</option><option value="FIXED">Waiting to verify</option><option value="CLOSED,WONT_FIX">Closed</option><option value="">All</option>
        </FilterSelect>
        <FilterSelect label="Severity" value={severity} onChange={setSeverity}><option value="">Any severity</option>{(Object.keys(SEVERITY) as Severity[]).map((s) => <option key={s} value={s}>{SEVERITY[s].label}</option>)}</FilterSelect>
        <Button size="sm" variant="primary" className="ml-auto" onClick={() => setCreating(true)}><PlusIcon /> Report bug</Button>
      </ViewBar>
      {!q.data ? <Skeleton className="h-48" /> : !rows.length ? (
        <EmptyState icon={<BugBeetleIcon />} title="No bugs here" description="Bugs found in testing, by the client or in production show up here." />
      ) : (
        <Table hide={{ sm: [2, 4], md: [4] }}>
          <thead><tr><Th>Bug</Th><Th>Severity</Th><Th>Assignee</Th><Th>Status</Th><Th>Reported</Th><Th /></tr></thead>
          <tbody>
            {rows.map((i) => (
              <Tr key={i.id}>
                <Td>
                  <span className="mr-1.5 font-mono text-[12px] text-muted">{i.code}</span><span className="font-medium">{i.title}</span>
                  <span className="block text-[12px] text-muted">
                    {ISSUE_SOURCE[i.source] ?? i.source}{i.environment && ` · ${i.environment}`}{i.milestone && ` · ${i.milestone.name}`}{i.task && ` · ${i.task.code}`}
                    {i.ticket_count > 0 && ` · ${i.ticket_count} ticket${i.ticket_count === 1 ? "" : "s"}`}{i.reopen_count > 0 && ` · reopened ${i.reopen_count}×`}
                  </span>
                </Td>
                <Td><Badge tone={SEVERITY[i.severity].tone}>{SEVERITY[i.severity].label}</Badge></Td>
                <Td>{i.assignee ? <span className="flex items-center gap-1.5 whitespace-nowrap"><Avatar user={i.assignee} size="xs" />{i.assignee.full_name}</span> : <span className="text-subtle">Unassigned</span>}</Td>
                <Td><Badge tone={ISSUE_STATUS[i.status].tone}>{ISSUE_STATUS[i.status].label}</Badge>{i.fixed_by && i.status === "FIXED" && <span className="block text-[12px] text-muted">by {i.fixed_by.full_name}</span>}</Td>
                <Td className="whitespace-nowrap text-[13px] text-muted">{i.reported_by?.full_name} · {fmtShortDate(i.created_at)}</Td>
                <Td align="right" className="whitespace-nowrap">
                  {i.permissions.actions.length > 0 && (() => {
                    const late = (a: IssueAction) => a === "reopen" || a === "wont_fix";
                    const [first, ...more]: IssueAction[] = [...i.permissions.actions.filter((a) => !late(a)), ...i.permissions.actions.filter(late)];
                    return (
                      <span className="inline-flex items-center gap-0.5">
                        <Button size="sm" variant="ghost" onClick={() => run(i, first)} loading={move.isPending && move.variables?.issue.id === i.id}>{ISSUE_ACTION[first]}</Button>
                        {more.length > 0 && (
                          <Menu>
                            <MenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`More actions for ${i.code}`}><DotsThreeIcon /></Button></MenuTrigger>
                            <MenuContent>{more.map((a) => <MenuItem key={a} onSelect={() => run(i, a)}>{ISSUE_ACTION[a]}</MenuItem>)}</MenuContent>
                          </Menu>
                        )}
                      </span>
                    );
                  })()}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <BugDialog open={creating} onOpenChange={setCreating} project={project} onSaved={refresh} />
      <NoteDialog pending={pending} onClose={() => setPending(null)} loading={move.isPending} onSubmit={(note) => pending && move.mutate({ ...pending, note })} />
    </div>
  );
}

function NoteDialog({ pending, onClose, onSubmit, loading }: { pending: { issue: Issue; action: IssueAction } | null; onClose: () => void; onSubmit: (note: string) => void; loading: boolean }) {
  const [note, setNote] = useState("");
  useOnChange(pending ? `${pending.issue.id}${pending.action}` : null, () => setNote(""));
  return (
    <Dialog open={!!pending} onOpenChange={(o) => !o && onClose()} title={pending ? `${ISSUE_ACTION[pending.action]}: ${pending.issue.code}` : ""}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" missing={!note.trim() && "Give a reason"} loading={loading} onClick={() => onSubmit(note)}>{pending ? ISSUE_ACTION[pending.action] : ""}</Button></>}>
      <Field label={pending?.action === "reopen" ? "Why is it reopened?" : "Why won't it be fixed?"} required><Textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

export function BugDialog({ open, onOpenChange, project, onSaved, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; onSaved?: () => void; defaults?: { task_id?: number; milestone_id?: number } }) {
  const ms = useQuery({ queryKey: ["milestones", project.id], queryFn: () => api.get<Milestone[]>("/milestones", { project: project.id }), enabled: open });
  const blank = { title: "", description: "", steps: "", severity: "MAJOR", source: "QA", environment: "", assignee_id: "", milestone_id: defaults?.milestone_id ? String(defaults.milestone_id) : "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF(blank); });
  const save = useMutation({
    mutationFn: () => api.post<Issue>("/issues", { ...f, project_id: project.id, assignee_id: f.assignee_id ? Number(f.assignee_id) : null, milestone_id: f.milestone_id ? Number(f.milestone_id) : null, task_id: defaults?.task_id ?? null }),
    onSuccess: (i) => { toast.success(`${i.code} reported`); onSaved?.(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Report a bug" size="lg"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="bug-form" loading={save.isPending} missing={!f.title.trim() && "Say what's wrong"}>Report</Button></>}>
      <form id="bug-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Field label="What's wrong" required error={errors.title}><Input autoFocus value={f.title} onChange={set("title")} placeholder="e.g. Cart total ignores the coupon" /></Field>
        <Field label="Steps to reproduce"><Textarea rows={3} value={f.steps} onChange={set("steps")} placeholder={"1. …\n2. …\n3. See …"} /></Field>
        <Field label="Details"><Textarea rows={2} value={f.description} onChange={set("description")} placeholder="Expected vs actual, logs, links" /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Severity"><Select value={f.severity} onChange={set("severity")}>{(Object.keys(SEVERITY) as Severity[]).map((s) => <option key={s} value={s}>{SEVERITY[s].label}</option>)}</Select></Field>
          <Field label="Found in"><Select value={f.source} onChange={set("source")}>{Object.entries(ISSUE_SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Environment"><Input value={f.environment} onChange={set("environment")} placeholder="staging, iOS 18…" /></Field>
          <Field label="Assignee" error={errors.assignee_id} hint={!project.can_manage ? "Only the project manager can assign others, except from QA" : undefined}>
            <Select value={f.assignee_id} onChange={set("assignee_id")}><option value="">Unassigned</option>{people(project).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select>
          </Field>
          <Field label="Milestone" error={errors.milestone_id}><Select value={f.milestone_id} onChange={set("milestone_id")}><option value="">None</option>{(ms.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
        </div>
      </form>
    </Dialog>
  );
}
