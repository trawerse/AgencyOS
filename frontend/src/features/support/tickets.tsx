"use client";

/** Support tickets: the queue table, SLA clocks and the "raise a ticket" dialog (SRS Module 7, Module 12). */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HeadsetIcon, PauseIcon, TimerIcon, WarningIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtRelative } from "@/lib/format";
import { useMyProjects, useOnChange } from "@/lib/hooks";
import {
  slaText, slaTone, TICKET_CATEGORY, TICKET_CHANNEL, TICKET_PRIORITY, TICKET_STATUS,
  type SlaClock, type Ticket, type TicketPriority,
} from "@/lib/it";
import type { Client, Paginated } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorsOf, type Errors } from "@/features/it/common";

export function SlaBadge({ clock, label }: { clock: SlaClock; label?: string }) {
  if (clock.state === "none") return <span className="text-subtle">—</span>;
  const icon = clock.state === "breached" ? <WarningIcon className="size-3.5" /> : clock.state === "paused" ? <PauseIcon className="size-3.5" /> : clock.state === "running" ? <TimerIcon className="size-3.5" /> : null;
  return <Badge tone={slaTone(clock)} className="whitespace-nowrap">{icon}{label && `${label} `}{slaText(clock)}</Badge>;
}

/** The clock that matters now: the response one until someone replies, then resolution. */
export function currentClock(t: Ticket): { clock: SlaClock; label: string } {
  if (["RESOLVED", "CLOSED"].includes(t.status)) return { clock: t.sla.resolution, label: "Fix" };
  if (!t.first_responded_at && t.sla.response.state !== "met") return { clock: t.sla.response, label: "Reply" };
  return { clock: t.sla.resolution, label: "Fix" };
}

export function TicketTable({ tickets, showProject = true }: { tickets: Ticket[]; showProject?: boolean }) {
  const router = useRouter();
  if (!tickets.length) return <EmptyState icon={<HeadsetIcon />} title="No tickets" description="Nothing in this view." />;
  return (
    <Table hide={{ sm: [2, 3, 5], md: [5] }}>
      <thead><tr><Th>Ticket</Th><Th>Priority</Th><Th>{showProject ? "Client / project" : "Category"}</Th><Th>Status</Th><Th>SLA</Th><Th>Assignee</Th></tr></thead>
      <tbody>
        {tickets.map((t) => {
          const { clock, label } = currentClock(t);
          return (
            <Tr key={t.id} onClick={() => router.push(`/support/${t.id}`)}>
              <Td>
                <span className="mr-1.5 font-mono text-[12px] text-muted">{t.number}</span><span className="font-medium">{t.subject}</span>
                <span className="block text-[12px] text-muted">{fmtRelative(t.created_at)}{t.requester_name && ` · ${t.requester_name}`}{t.issue && ` · ${t.issue.code}`}</span>
              </Td>
              <Td><Badge tone={TICKET_PRIORITY[t.priority].tone}>{TICKET_PRIORITY[t.priority].code} · {TICKET_PRIORITY[t.priority].label}</Badge></Td>
              <Td className="text-muted">{showProject ? <>{t.client?.name}{t.project && <span className="block text-[12px]">{t.project.name}</span>}</> : TICKET_CATEGORY[t.category] ?? t.category}</Td>
              <Td><Badge tone={TICKET_STATUS[t.status].tone}>{TICKET_STATUS[t.status].label}</Badge></Td>
              <Td><SlaBadge clock={clock} label={label} /></Td>
              <Td>{t.assignee ? <span className="flex items-center gap-1.5 whitespace-nowrap"><Avatar user={t.assignee} size="xs" />{t.assignee.full_name}</span> : <span className="text-subtle">Unassigned</span>}</Td>
            </Tr>
          );
        })}
      </tbody>
    </Table>
  );
}

export function NewTicketDialog({ open, onOpenChange, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; defaults?: { project_id?: number; client_id?: number } }) {
  const router = useRouter();
  const qc = useQueryClient();
  const projects = useMyProjects(open && !defaults?.project_id);
  const clients = useQuery({ queryKey: ["clients", "picker"], queryFn: () => api.get<Paginated<Client>>("/clients", { page_size: 300 }), enabled: open && !defaults?.project_id });
  const blank = { subject: "", description: "", project_id: defaults?.project_id ? String(defaults.project_id) : "", client_id: defaults?.client_id ? String(defaults.client_id) : "", priority: "MEDIUM", category: "BUG", channel: "EMAIL", requester_name: "", requester_email: "", requester_phone: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF(blank); });
  const save = useMutation({
    mutationFn: () => api.post<Ticket>("/support/tickets", { ...f, project_id: f.project_id ? Number(f.project_id) : null, client_id: f.client_id ? Number(f.client_id) : null }),
    onSuccess: (t) => {
      toast.success(`${t.number} raised · ${t.sla_policy?.name ?? "default SLA"}`);
      qc.invalidateQueries({ queryKey: ["tickets"] });
      onOpenChange(false);
      router.push(`/support/${t.id}`);
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Raise a support ticket" size="lg" description="The SLA clock starts now; the project manager is assigned unless you choose someone."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="tkt-form" loading={save.isPending} missing={[!f.subject.trim() && "Enter a subject", !f.project_id && !f.client_id && "Choose a project or a client"]}>Raise ticket</Button></>}>
      <form id="tkt-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Field label="Subject" required error={errors.subject}><Input autoFocus value={f.subject} onChange={set("subject")} placeholder="e.g. Contact form emails not arriving" /></Field>
        <Field label="What the client reported"><Textarea rows={3} value={f.description} onChange={set("description")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {!defaults?.project_id && (
            <>
              <Field label="Project" error={errors.project_id}><Select value={f.project_id} onChange={set("project_id")}><option value="">No project</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
              {!f.project_id && <Field label="Client" required error={errors.client_id}><Select value={f.client_id} onChange={set("client_id")}><option value="">Choose…</option>{(clients.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
            </>
          )}
          <Field label="Priority"><Select value={f.priority} onChange={set("priority")}>{(Object.keys(TICKET_PRIORITY) as TicketPriority[]).map((p) => <option key={p} value={p}>{TICKET_PRIORITY[p].code} · {TICKET_PRIORITY[p].label}</option>)}</Select></Field>
          <Field label="Category"><Select value={f.category} onChange={set("category")}>{Object.entries(TICKET_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Received by"><Select value={f.channel} onChange={set("channel")}>{Object.entries(TICKET_CHANNEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Requester"><Input value={f.requester_name} onChange={set("requester_name")} placeholder="Who at the client" /></Field>
          <Field label="Requester email" error={errors.requester_email}><Input type="email" value={f.requester_email} onChange={set("requester_email")} /></Field>
          <Field label="Requester phone"><Input value={f.requester_phone} onChange={set("requester_phone")} /></Field>
        </div>
      </form>
    </Dialog>
  );
}
