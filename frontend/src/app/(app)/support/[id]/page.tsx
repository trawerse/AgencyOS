"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BriefcaseIcon, BugBeetleIcon, CircleHalfIcon, FileTextIcon, FlagIcon, FolderSimpleIcon, HeadsetIcon, LockSimpleIcon,
  PaperPlaneTiltIcon, StarIcon, TimerIcon, UserIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtDate, fmtRelative } from "@/lib/format";
import { useOnChange } from "@/lib/hooks";
import {
  ISSUE_STATUS, SEVERITY, TICKET_CATEGORY, TICKET_CHANNEL, TICKET_PRIORITY, TICKET_STATUS,
  type Severity, type Ticket, type TicketPriority, type TicketReply, type TicketStatus,
} from "@/lib/it";
import type { Project } from "@/lib/types";
import { Crumb } from "@/components/shell/crumb";
import { RequireCapability } from "@/components/shell/guard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { EmptyState, Prop, Segmented, Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { errorsOf, Stars } from "@/features/it/common";
import { SlaBadge } from "@/features/support/tickets";
import { useRouteParam } from "@/lib/route-param";

export default function TicketPage() {
  const id = useRouteParam();
  return <RequireCapability cap="view_support"><TicketView id={Number(id)} /></RequireCapability>;
}

/** Where a ticket can go from each status (the server checks the same). */
const NEXT: Record<TicketStatus, TicketStatus[]> = {
  NEW: ["IN_PROGRESS", "WAITING", "RESOLVED"], IN_PROGRESS: ["WAITING", "RESOLVED"], WAITING: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"], CLOSED: ["IN_PROGRESS"],
};
const VERB: Partial<Record<TicketStatus, string>> = { IN_PROGRESS: "Start work", WAITING: "Wait on client", RESOLVED: "Resolve", CLOSED: "Close" };

function TicketView({ id }: { id: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["ticket", id], queryFn: () => api.get<Ticket>(`/support/tickets/${id}`) });
  const replies = useQuery({ queryKey: ["ticket", id, "replies"], queryFn: () => api.get<TicketReply[]>(`/support/tickets/${id}/replies`) });
  const [statusTo, setStatusTo] = useState<TicketStatus | null>(null);
  const [rating, setRating] = useState(false);
  const [raising, setRaising] = useState(false);
  const refresh = (t?: Ticket) => {
    if (t) qc.setQueryData(["ticket", id], t);
    qc.invalidateQueries({ queryKey: ["ticket", id] });
    qc.invalidateQueries({ queryKey: ["tickets"] });
  };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: Record<string, unknown> }) => api.post<Ticket>(`/support/tickets/${id}/${path}`, body),
    onSuccess: (t) => refresh(t),
    onError: (e) => toast.error(errorsOf(e).detail),
  });

  if (q.isError) return <EmptyState className="py-24" icon={<HeadsetIcon />} title="Ticket not found" description="It may belong to a project you can't see." action={<Link href="/support"><Button>Back to support</Button></Link>} />;
  const t = q.data;
  if (!t) return <Skeleton className="h-96" />;
  const can = t.permissions;
  const reopen = t.status === "RESOLVED" || t.status === "CLOSED";

  return (
    <div className="max-w-4xl">
      <Crumb label={t.number} />
      <p className="font-mono text-[13px] text-muted">{t.number}</p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 text-[28px] leading-tight font-bold sm:text-[32px]">{t.subject}</h1>
        {can.edit && (
          <div className="flex flex-wrap gap-1">
            {NEXT[t.status].map((s) => (
              <Button key={s} size="sm" variant={s === "RESOLVED" ? "primary" : "ghost"} loading={act.isPending && act.variables?.body.status === s}
                onClick={() => (s === "RESOLVED" || (reopen && s === "IN_PROGRESS") ? setStatusTo(s) : act.mutate({ path: "status", body: { status: s } }))}>
                {reopen && s === "IN_PROGRESS" ? "Reopen" : VERB[s]}
              </Button>
            ))}
            {t.status === "RESOLVED" && t.csat == null && <Button size="sm" variant="ghost" onClick={() => setRating(true)}><StarIcon /> Client rating</Button>}
            {can.raise_bug && <Button size="sm" variant="ghost" onClick={() => setRaising(true)}><BugBeetleIcon /> Raise bug</Button>}
          </div>
        )}
      </div>

      <div className="mt-4 flex max-w-2xl flex-col">
        <Prop icon={<CircleHalfIcon />} label="Status"><Badge tone={TICKET_STATUS[t.status].tone}>{TICKET_STATUS[t.status].label}</Badge></Prop>
        <Prop icon={<FlagIcon />} label="Priority">
          {can.edit && !reopen ? (
            <Menu>
              <MenuTrigger className="-mx-1.5 rounded-md px-1.5 py-1 hover-fill"><Badge tone={TICKET_PRIORITY[t.priority].tone}>{TICKET_PRIORITY[t.priority].code} · {TICKET_PRIORITY[t.priority].label}</Badge></MenuTrigger>
              <MenuContent align="start">
                {(Object.keys(TICKET_PRIORITY) as TicketPriority[]).map((p) => <MenuItem key={p} onSelect={() => act.mutate({ path: "priority", body: { priority: p } })}>{TICKET_PRIORITY[p].code} · {TICKET_PRIORITY[p].label}</MenuItem>)}
              </MenuContent>
            </Menu>
          ) : <Badge tone={TICKET_PRIORITY[t.priority].tone}>{TICKET_PRIORITY[t.priority].code} · {TICKET_PRIORITY[t.priority].label}</Badge>}
        </Prop>
        <Prop icon={<TimerIcon />} label="First reply">
          <span className="flex flex-wrap items-center gap-2"><SlaBadge clock={t.sla.response} /><span className="text-[12px] text-muted">{t.first_responded_at ? `replied ${fmtDate(t.first_responded_at, "d MMM, h:mm a")}` : `due ${fmtDate(t.first_response_due_at, "d MMM, h:mm a")}`}</span></span>
        </Prop>
        <Prop icon={<TimerIcon />} label="Resolution">
          <span className="flex flex-wrap items-center gap-2"><SlaBadge clock={t.sla.resolution} /><span className="text-[12px] text-muted">{t.resolved_at ? `resolved ${fmtDate(t.resolved_at, "d MMM, h:mm a")}` : `due ${fmtDate(t.resolution_due_at, "d MMM, h:mm a")}`}{t.paused_minutes > 0 && ` · paused ${Math.round(t.paused_minutes / 60)}h so far`}</span></span>
        </Prop>
        <Prop icon={<UserIcon />} label="Assignee"><AssigneePicker ticket={t} onPick={(uid) => act.mutate({ path: "assign", body: { assignee_id: uid } })} /></Prop>
        <Prop icon={<BriefcaseIcon />} label="Client">{t.client ? <Link href={`/clients/${t.client.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{t.client.name}</Link> : "—"}</Prop>
        {t.project && <Prop icon={<FolderSimpleIcon />} label="Project"><Link href={`/projects/${t.project.id}?view=support`} className="underline decoration-[var(--border-strong)] underline-offset-2">{t.project.name}</Link></Prop>}
        <Prop icon={<FileTextIcon />} label="Contract & SLA"><span className="text-muted">{t.contract ? `${t.contract.number} · ` : "No support contract · "}{t.sla_policy?.name ?? "—"}</span></Prop>
        <Prop icon={<HeadsetIcon />} label="Reported">
          <span className="text-muted">{TICKET_CATEGORY[t.category]} via {TICKET_CHANNEL[t.channel]?.toLowerCase()}{t.requester_name && ` by ${t.requester_name}`}{t.requester_email && ` (${t.requester_email})`} · {fmtRelative(t.created_at)}</span>
        </Prop>
        {t.issue && <Prop icon={<BugBeetleIcon />} label="Bug"><Link href={`/projects/${t.issue.project_id}?view=bugs`} className="flex items-center gap-2"><span className="font-mono text-[13px]">{t.issue.code}</span><Badge tone={ISSUE_STATUS[t.issue.status].tone}>{ISSUE_STATUS[t.issue.status].label}</Badge></Link></Prop>}
        {t.csat != null && <Prop icon={<StarIcon />} label="Client rating"><span className="flex items-center gap-2"><Stars value={t.csat} />{t.csat_comment && <span className="text-muted">“{t.csat_comment}”</span>}</span></Prop>}
      </div>

      {t.description && <p className="mt-5 max-w-3xl pt-5 text-[15px] leading-relaxed whitespace-pre-wrap shadow-[inset_0_1px_0_var(--border)]">{t.description}</p>}

      <h2 className="mt-10 mb-3 text-[16px] font-medium">Conversation</h2>
      <Thread replies={replies.data} />
      {can.edit && t.status !== "CLOSED" && <ReplyBox ticketId={id} onSent={() => refresh()} />}

      <StatusDialog to={statusTo} onClose={() => setStatusTo(null)} loading={act.isPending} onSubmit={(note) => act.mutate({ path: "status", body: { status: statusTo, note } }, { onSuccess: () => setStatusTo(null) })} />
      <RateDialog open={rating} onOpenChange={setRating} loading={act.isPending} onSubmit={(csat, comment) => act.mutate({ path: "rate", body: { csat, comment } }, { onSuccess: () => setRating(false) })} />
      <RaiseBugDialog open={raising} onOpenChange={setRaising} loading={act.isPending} onSubmit={(severity) => act.mutate({ path: "raise-bug", body: { severity } }, { onSuccess: () => { setRaising(false); toast.success("Bug raised on the project"); } })} />
    </div>
  );
}

function AssigneePicker({ ticket, onPick }: { ticket: Ticket; onPick: (id: number | null) => void }) {
  const project = useQuery({ queryKey: ["project", ticket.project?.id], queryFn: () => api.get<Project>(`/projects/${ticket.project!.id}`), enabled: ticket.permissions.assign && !!ticket.project });
  const chip = ticket.assignee ? <span className="flex items-center gap-1.5"><Avatar user={ticket.assignee} size="xs" />{ticket.assignee.full_name}</span> : <span className="text-subtle">Unassigned</span>;
  if (!ticket.permissions.assign || !project.data) return chip;
  const p = project.data;
  const people = [p.manager, ...p.members.filter((m) => m.id !== p.manager.id)];
  return (
    <Menu>
      <MenuTrigger className="-mx-1.5 rounded-md px-1.5 py-1 hover-fill">{chip}</MenuTrigger>
      <MenuContent align="start">
        {people.map((u) => <MenuItem key={u.id} onSelect={() => onPick(u.id)}><Avatar user={u} size="xs" /> {u.full_name}</MenuItem>)}
      </MenuContent>
    </Menu>
  );
}

function Thread({ replies }: { replies?: TicketReply[] }) {
  if (!replies) return <Skeleton className="h-24" />;
  if (!replies.length) return <p className="text-[14px] text-subtle">No replies yet. The first public reply stops the response clock.</p>;
  return (
    <ol className="flex flex-col gap-1">
      {replies.map((r) => r.kind === "EVENT" ? (
        <li key={r.id} className="px-1 py-1 text-[13px] text-muted"><span className="font-medium text-foreground">{r.author?.full_name ?? "System"}</span> {r.body} · {fmtRelative(r.created_at)}</li>
      ) : (
        <li key={r.id} className={cn("flex gap-2.5 rounded-lg px-3 py-2.5", r.kind === "INTERNAL" && "bg-[var(--c-yellow-bg)]")}>
          <Avatar user={r.author} size="sm" className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px]"><span className="font-medium">{r.author?.full_name}</span> <span className="text-muted">{fmtRelative(r.created_at)}</span>
              {r.kind === "INTERNAL" && <span className="ml-2 inline-flex items-center gap-1 text-[12px] text-[var(--c-yellow)]"><LockSimpleIcon className="size-3" /> Internal note</span>}</p>
            <p className="mt-0.5 text-[14px] whitespace-pre-wrap">{r.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function ReplyBox({ ticketId, onSent }: { ticketId: number; onSent: () => void }) {
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<"public" | "internal">("public");
  const send = useMutation({
    mutationFn: () => api.post(`/support/tickets/${ticketId}/replies`, { body, internal: kind === "internal" }),
    onSuccess: () => { setBody(""); onSent(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  return (
    <form className="mt-4 rounded-lg p-3 shadow-[inset_0_0_0_1px_var(--border-strong)]" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
      <Textarea aria-required rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={kind === "public" ? "Reply to the client (logged as the response)" : "Note for the team; the client never sees it"} className="border-0 shadow-none" />
      <div className="mt-2 flex items-center justify-between gap-2">
        <Segmented value={kind} onChange={setKind} options={[{ value: "public", label: "Reply" }, { value: "internal", label: "Internal note" }]} />
        <Button size="sm" variant="primary" type="submit" missing={!body.trim() && (kind === "public" ? "Write a reply first" : "Write a note first")} loading={send.isPending}><PaperPlaneTiltIcon /> {kind === "public" ? "Send" : "Add note"}</Button>
      </div>
    </form>
  );
}

function StatusDialog({ to, onClose, onSubmit, loading }: { to: TicketStatus | null; onClose: () => void; onSubmit: (note: string) => void; loading: boolean }) {
  const [note, setNote] = useState("");
  useOnChange(to, () => setNote(""));
  const resolving = to === "RESOLVED";
  return (
    <Dialog open={!!to} onOpenChange={(o) => !o && onClose()} title={resolving ? "Resolve ticket" : "Reopen ticket"}
      description={resolving ? "Resolved tickets close by themselves after a few days unless the client comes back." : "The resolution clock restarts from where it stopped."}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" missing={resolving && !note.trim() && "Say what fixed it"} loading={loading} onClick={() => onSubmit(note)}>{resolving ? "Resolve" : "Reopen"}</Button></>}>
      <Field label={resolving ? "What fixed it" : "Why (optional)"} required={resolving}><Textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

function RateDialog({ open, onOpenChange, onSubmit, loading }: { open: boolean; onOpenChange: (o: boolean) => void; onSubmit: (csat: number, comment: string) => void; loading: boolean }) {
  const [score, setScore] = useState("5");
  const [comment, setComment] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Client satisfaction" description="Record how the client rated the support they got."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={loading} onClick={() => onSubmit(Number(score), comment)}>Save</Button></>}>
      <div className="grid gap-3">
        <Field label="Score"><Select value={score} onChange={(e) => setScore(e.target.value)}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)} ({n})</option>)}</Select></Field>
        <Field label="Comment"><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function RaiseBugDialog({ open, onOpenChange, onSubmit, loading }: { open: boolean; onOpenChange: (o: boolean) => void; onSubmit: (severity: Severity) => void; loading: boolean }) {
  const [severity, setSeverity] = useState<Severity>("MAJOR");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Raise a bug from this ticket" description="Creates a production bug on the project, linked to this ticket, and assigns it to the ticket's assignee."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={loading} onClick={() => onSubmit(severity)}>Raise bug</Button></>}>
      <Field label="Severity"><Select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>{(Object.keys(SEVERITY) as Severity[]).map((s) => <option key={s} value={s}>{SEVERITY[s].label}</option>)}</Select></Field>
    </Dialog>
  );
}
