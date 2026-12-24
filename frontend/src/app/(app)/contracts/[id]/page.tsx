"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BriefcaseIcon, BuildingsIcon, CalendarIcon, CircleHalfIcon, CurrencyInrIcon, FileTextIcon, FolderSimpleIcon, HeadsetIcon,
  PencilSimpleIcon, SignatureIcon, StampIcon, UserIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtDate, isoDate } from "@/lib/format";
import { useOnChange } from "@/lib/hooks";
import { CONTRACT_KIND, CONTRACT_STATUS, type Contract } from "@/lib/it";
import { Crumb } from "@/components/shell/crumb";
import { RequireCapability } from "@/components/shell/guard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { EmptyState, Prop, Segmented, Skeleton } from "@/components/ui/misc";
import { errorsOf, Money } from "@/features/it/common";
import { ContractDialog } from "@/features/sales/sales";
import { Section } from "@/features/settings/section";
import { useRouteParam } from "@/lib/route-param";

export default function ContractPage() {
  const id = useRouteParam();
  return <RequireCapability cap="view_sales"><ContractView id={Number(id)} /></RequireCapability>;
}

function ContractView({ id }: { id: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["contract", id], queryFn: () => api.get<Contract>(`/sales/contracts/${id}`) });
  const [editing, setEditing] = useState(false);
  const [signing, setSigning] = useState(false);
  const [ending, setEnding] = useState(false);
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) => api.post<Contract>(`/sales/contracts/${id}/${path}`, body),
    onSuccess: (c, v) => {
      qc.setQueryData(["contract", id], c); qc.invalidateQueries({ queryKey: ["contracts"] });
      toast.success({ submit: "Sent for approval", sign: "Contract signed and active", end: "Contract closed" }[v.path] ?? "Done");
      setSigning(false); setEnding(false);
    },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  if (q.isError) return <EmptyState className="py-24" icon={<FileTextIcon />} title="Contract not found" action={<Link href="/quotations?tab=contracts"><Button>Back to contracts</Button></Link>} />;
  const c = q.data;
  if (!c) return <Skeleton className="h-96" />;
  const edit = c.can_edit;
  return (
    <div className="max-w-4xl">
      <Crumb label={c.number} />
      <p className="font-mono text-[13px] text-muted">{c.number}</p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 text-[28px] leading-tight font-bold sm:text-[32px]">{c.title}</h1>
        {edit && (
          <div className="flex flex-wrap gap-1">
            {c.status === "DRAFT" && <Button size="sm" variant="primary" loading={act.isPending} onClick={() => act.mutate({ path: "submit" })}><StampIcon /> Send for approval</Button>}
            {c.status === "APPROVED" && <Button size="sm" variant="primary" onClick={() => setSigning(true)}><SignatureIcon /> Record signature</Button>}
            {c.status === "ACTIVE" && <Button size="sm" variant="ghost" onClick={() => setEnding(true)}>End contract</Button>}
            {["DRAFT", "APPROVED", "ACTIVE"].includes(c.status) && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><PencilSimpleIcon /> Edit</Button>}
          </div>
        )}
      </div>
      <div className="mt-4 flex max-w-2xl flex-col">
        <Prop icon={<CircleHalfIcon />} label="Status">
          <span className="flex items-center gap-2"><Badge tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Badge>
            {c.status === "PENDING_APPROVAL" && <Link href="/approvals" className="text-[13px] text-muted underline underline-offset-2">View approval</Link>}
            {c.is_current && <Badge tone="green">In force</Badge>}</span>
        </Prop>
        <Prop icon={<FileTextIcon />} label="Type">{CONTRACT_KIND[c.kind]}</Prop>
        <Prop icon={<BriefcaseIcon />} label="Client">{c.client && <Link href={`/clients/${c.client.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{c.client.name}</Link>}</Prop>
        {c.project && <Prop icon={<FolderSimpleIcon />} label="Project"><Link href={`/projects/${c.project.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{c.project.name}</Link></Prop>}
        {c.quotation && <Prop icon={<FileTextIcon />} label="Quotation"><Link href={`/quotations/${c.quotation.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{c.quotation.number}</Link></Prop>}
        <Prop icon={<CurrencyInrIcon />} label="Value"><Money value={c.value} /><span className="ml-1 text-[12px] text-muted">excl. GST</span></Prop>
        <Prop icon={<CalendarIcon />} label="Term">{c.start_date ? `${fmtDate(c.start_date)} → ${c.end_date ? fmtDate(c.end_date) : "open-ended"}` : "—"}</Prop>
        {c.signed_on && <Prop icon={<SignatureIcon />} label="Signed">{fmtDate(c.signed_on)}{c.client_signatory && <span className="ml-2 text-muted">by {c.client_signatory}</span>}</Prop>}
        {c.kind !== "DEVELOPMENT" && <Prop icon={<HeadsetIcon />} label="Support">{c.sla_policy?.name ?? "Department default SLA"}{c.support_hours_per_month && <span className="ml-2 text-muted">· {Number(c.support_hours_per_month)}h / month</span>}{c.ticket_count > 0 && <Link href={`/support?q=open`} className="ml-2 text-[13px] text-muted underline underline-offset-2">{c.ticket_count} tickets</Link>}</Prop>}
        <Prop icon={<UserIcon />} label="Owner">{c.owner && <span className="flex items-center gap-1.5"><Avatar user={c.owner} size="xs" />{c.owner.full_name}</span>}</Prop>
        <Prop icon={<BuildingsIcon />} label="Department"><span className="text-muted">{c.department?.name}{c.business_unit && ` · ${c.business_unit.name}`}</span></Prop>
      </div>
      {c.end_reason && <Callout className="mt-4">{c.status === "TERMINATED" ? "Terminated: " : ""}{c.end_reason}</Callout>}
      <div className="mt-10 flex flex-col gap-10">
        {c.scope && <Section title="Scope"><p className="text-[14px] whitespace-pre-wrap">{c.scope}</p></Section>}
        {c.payment_terms && <Section title="Payment terms"><p className="text-[14px] whitespace-pre-wrap">{c.payment_terms}</p></Section>}
      </div>
      <ContractDialog open={editing} onOpenChange={setEditing} contract={c} />
      <SignDialog open={signing} onOpenChange={setSigning} loading={act.isPending} onSubmit={(body) => act.mutate({ path: "sign", body })} />
      <EndDialog open={ending} onOpenChange={setEnding} loading={act.isPending} onSubmit={(body) => act.mutate({ path: "end", body })} />
    </div>
  );
}

function SignDialog({ open, onOpenChange, onSubmit, loading }: { open: boolean; onOpenChange: (o: boolean) => void; onSubmit: (b: Record<string, string>) => void; loading: boolean }) {
  const [f, setF] = useState({ signed_on: isoDate(new Date()), signatory: "" });
  useOnChange(open, () => setF({ signed_on: isoDate(new Date()), signatory: "" }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Record the client's signature" description="The contract becomes active. A maintenance contract also sets the project's maintenance period."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={loading} onClick={() => onSubmit(f)}>Mark signed</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Signed on"><Input type="date" value={f.signed_on} onChange={(e) => setF({ ...f, signed_on: e.target.value })} /></Field>
        <Field label="Signed by (client)"><Input value={f.signatory} onChange={(e) => setF({ ...f, signatory: e.target.value })} placeholder="Name, designation" /></Field>
      </div>
    </Dialog>
  );
}

function EndDialog({ open, onOpenChange, onSubmit, loading }: { open: boolean; onOpenChange: (o: boolean) => void; onSubmit: (b: Record<string, string>) => void; loading: boolean }) {
  const [outcome, setOutcome] = useState<"COMPLETED" | "TERMINATED">("COMPLETED");
  const [reason, setReason] = useState("");
  useOnChange(open, () => { setOutcome("COMPLETED"); setReason(""); });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="End the contract"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant={outcome === "TERMINATED" ? "danger" : "primary"} missing={outcome === "TERMINATED" && !reason.trim() && "Say why it's being terminated"} loading={loading} onClick={() => onSubmit({ outcome, reason })}>{outcome === "TERMINATED" ? "Terminate" : "Mark completed"}</Button></>}>
      <div className="grid gap-3">
        <Segmented value={outcome} onChange={setOutcome} options={[{ value: "COMPLETED", label: "Completed" }, { value: "TERMINATED", label: "Terminated early" }]} />
        <Field label={outcome === "TERMINATED" ? "Why" : "Note"} required={outcome === "TERMINATED"}><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
