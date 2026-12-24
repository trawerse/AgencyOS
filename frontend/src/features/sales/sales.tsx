"use client";

/** Quotations and contracts: lists and the create dialogs (SRS 5.7 quotation & contract details). */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileTextIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtShortDate } from "@/lib/format";
import { useDebounced, useOnChange } from "@/lib/hooks";
import type { LeadRow } from "@/lib/crm";
import {
  CONTRACT_KIND, CONTRACT_STATUS, QUOTATION_STATUS, type Contract, type QuotationRow, type SlaPolicy,
} from "@/lib/it";
import type { Client, Paginated, Project } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorsOf, Money, type Errors } from "@/features/it/common";

export function QuotationTable({ rows, showParty = true }: { rows: QuotationRow[]; showParty?: boolean }) {
  const router = useRouter();
  if (!rows.length) return <EmptyState icon={<FileTextIcon />} title="No quotations" />;
  return (
    <Table hide={{ sm: [2, 5], md: [5] }}>
      <thead><tr><Th>Quotation</Th>{showParty && <Th>For</Th>}<Th>Status</Th><Th align="right">Total</Th><Th>Owner</Th></tr></thead>
      <tbody>
        {rows.map((q) => (
          <Tr key={q.id} onClick={() => router.push(`/quotations/${q.id}`)}>
            <Td><span className="mr-1.5 font-mono text-[12px] text-muted">{q.number}</span><span className="font-medium">{q.title}</span>
              <span className="block text-[12px] text-muted">Issued {fmtShortDate(q.issue_date)}{q.valid_until && ` · valid till ${fmtShortDate(q.valid_until)}`}{q.project && ` · ${q.project.name}`}</span></Td>
            {showParty && <Td className="text-muted">{q.client?.name ?? (q.lead ? q.lead.company || q.lead.name : q.contact?.name) ?? "—"}</Td>}
            <Td><Badge tone={QUOTATION_STATUS[q.status].tone}>{QUOTATION_STATUS[q.status].label}</Badge></Td>
            <Td align="right"><Money value={q.total} /><span className="block text-[12px] text-subtle">incl. GST</span></Td>
            <Td>{q.owner && <span className="flex items-center gap-1.5 whitespace-nowrap text-muted"><Avatar user={q.owner} size="xs" />{q.owner.full_name}</span>}</Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

export function ContractTable({ rows }: { rows: Contract[] }) {
  const router = useRouter();
  if (!rows.length) return <EmptyState icon={<FileTextIcon />} title="No contracts" />;
  return (
    <Table hide={{ sm: [2, 5], md: [5] }}>
      <thead><tr><Th>Contract</Th><Th>Client</Th><Th>Status</Th><Th align="right">Value</Th><Th>Term</Th></tr></thead>
      <tbody>
        {rows.map((c) => (
          <Tr key={c.id} onClick={() => router.push(`/contracts/${c.id}`)}>
            <Td><span className="mr-1.5 font-mono text-[12px] text-muted">{c.number}</span><span className="font-medium">{c.title}</span>
              <span className="block text-[12px] text-muted">{CONTRACT_KIND[c.kind]}{c.sla_policy && ` · ${c.sla_policy.name}`}{c.project && ` · ${c.project.name}`}</span></Td>
            <Td className="text-muted">{c.client?.name}</Td>
            <Td><Badge tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Badge></Td>
            <Td align="right"><Money value={c.value} /></Td>
            <Td className="whitespace-nowrap text-[13px] text-muted">{c.start_date ? `${fmtShortDate(c.start_date)} → ${c.end_date ? fmtShortDate(c.end_date) : "open"}` : "—"}</Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

/** Start a quotation: who it's for and a title; lines and the plan are edited on the quotation page. */
export function NewQuotationDialog({ open, onOpenChange, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; defaults?: { lead?: { id: number; name: string }; client?: { id: number; name: string } } }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: "", party: "lead", lead_id: "", client_id: "" });
  const [leadSearch, setLeadSearch] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => {
    setErrors({}); setLeadSearch("");
    setF({ title: "", party: defaults?.client ? "client" : "lead", lead_id: defaults?.lead ? String(defaults.lead.id) : "", client_id: defaults?.client ? String(defaults.client.id) : "" });
  });
  const ls = useDebounced(leadSearch);
  const leads = useQuery({ queryKey: ["leads", "pick", ls], queryFn: () => api.get<Paginated<LeadRow>>("/crm/leads", { q: ls || undefined, page_size: 20 }), enabled: open && !defaults && f.party === "lead" });
  const clients = useQuery({ queryKey: ["clients", "picker"], queryFn: () => api.get<Paginated<Client>>("/clients", { page_size: 300 }), enabled: open && !defaults && f.party === "client" });
  const save = useMutation({
    mutationFn: () => api.post<QuotationRow>("/sales/quotations", {
      title: f.title, lead_id: f.party === "lead" && f.lead_id ? Number(f.lead_id) : null, client_id: f.party === "client" && f.client_id ? Number(f.client_id) : null,
      payment_plan: [{ label: "Advance", kind: "ADVANCE", percent: 40 }, { label: "On delivery", kind: "MILESTONE", percent: 40 }, { label: "Go-live", kind: "FINAL", percent: 20 }],
    }),
    onSuccess: (q) => { toast.success(`${q.number} created`); qc.invalidateQueries({ queryKey: ["quotations"] }); onOpenChange(false); router.push(`/quotations/${q.id}`); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New quotation" description="You'll add the lines and payment plan next. It's numbered for your department and goes to the department head for approval before it's sent."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="q-form" loading={save.isPending} missing={[!f.title.trim() && "Enter a title", !(f.lead_id || f.client_id) && (f.party === "lead" ? "Choose a lead" : "Choose a client")]}>Create</Button></>}>
      <form id="q-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Field label="Title" required error={errors.title}><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Booking website with payments" /></Field>
        {defaults ? (
          <p className="text-[14px] text-muted">For {defaults.lead?.name ?? defaults.client?.name}</p>
        ) : (
          <>
            <div className="flex gap-4 text-[14px]">
              {(["lead", "client"] as const).map((k) => <label key={k} className="flex items-center gap-1.5"><input type="radio" checked={f.party === k} onChange={() => setF({ ...f, party: k })} /> {k === "lead" ? "A lead" : "An existing client"}</label>)}
            </div>
            {f.party === "lead" ? (
              <Field label="Lead" required error={errors.lead_id}>
                <Input value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} placeholder="Search by name, company or phone" />
                <Select value={f.lead_id} onChange={(e) => setF({ ...f, lead_id: e.target.value })} className="mt-1.5">
                  <option value="">Choose…</option>{(leads.data?.results ?? []).map((l) => <option key={l.id} value={l.id}>{l.code} · {l.company || l.name}{l.company && ` (${l.name})`}</option>)}
                </Select>
              </Field>
            ) : (
              <Field label="Client" required error={errors.client_id}><Select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}><option value="">Choose…</option>{(clients.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}

export function ContractDialog({ open, onOpenChange, contract, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; contract?: Contract; defaults?: { client_id?: number; project_id?: number; quotation_id?: number; title?: string } }) {
  const router = useRouter();
  const qc = useQueryClient();
  const clients = useQuery({ queryKey: ["clients", "picker"], queryFn: () => api.get<Paginated<Client>>("/clients", { page_size: 300 }), enabled: open });
  const policies = useQuery({ queryKey: ["sla-policies"], queryFn: () => api.get<SlaPolicy[]>("/support/sla-policies"), enabled: open });
  const blank = { title: defaults?.title ?? "", kind: "DEVELOPMENT", client_id: defaults?.client_id ? String(defaults.client_id) : "", project_id: defaults?.project_id ? String(defaults.project_id) : "",
    value: "", start_date: "", end_date: "", sla_policy_id: "", support_hours_per_month: "", payment_terms: "", scope: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? contract?.id ?? "new" : null, () => {
    setErrors({});
    setF(contract ? { title: contract.title, kind: contract.kind, client_id: String(contract.client_id), project_id: contract.project_id ? String(contract.project_id) : "", value: contract.value,
      start_date: contract.start_date ?? "", end_date: contract.end_date ?? "", sla_policy_id: contract.sla_policy_id ? String(contract.sla_policy_id) : "",
      support_hours_per_month: contract.support_hours_per_month ?? "", payment_terms: contract.payment_terms, scope: contract.scope } : blank);
  });
  const projects = useQuery({ queryKey: ["projects", "client", f.client_id], queryFn: () => api.get<Paginated<Project>>("/projects", { client: f.client_id, page_size: 100 }), enabled: open && !!f.client_id });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, client_id: Number(f.client_id), project_id: f.project_id ? Number(f.project_id) : null, sla_policy_id: f.sla_policy_id ? Number(f.sla_policy_id) : null,
        start_date: f.start_date || null, end_date: f.end_date || null, support_hours_per_month: f.support_hours_per_month || null, value: f.value || 0,
        ...(defaults?.quotation_id && !contract ? { quotation_id: defaults.quotation_id } : {}), ...(contract ? { version: contract.version } : {}) };
      return contract ? api.patch<Contract>(`/sales/contracts/${contract.id}`, body) : api.post<Contract>("/sales/contracts", body);
    },
    onSuccess: (c) => {
      toast.success(contract ? "Contract saved" : `${c.number} created`);
      qc.invalidateQueries({ queryKey: ["contracts"] }); qc.invalidateQueries({ queryKey: ["contract"] });
      onOpenChange(false);
      if (!contract) router.push(`/contracts/${c.id}`);
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const support = f.kind !== "DEVELOPMENT";
  const locked = !!contract && contract.status !== "DRAFT";
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={contract ? `Edit ${contract.number}` : "New contract"} size="lg"
      description={locked ? "Signed or approved contracts keep their value, client and dates; you can extend the end date or change the SLA." : "Contracts go to the department head and then the COO for approval."}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="c-form" loading={save.isPending} missing={[!f.title.trim() && "Enter a title", !f.client_id && "Choose a client"]}>Save</Button></>}>
      <form id="c-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Title" required error={errors.title} className="sm:col-span-2"><Input autoFocus value={f.title} onChange={set("title")} disabled={locked} /></Field>
        <Field label="Type"><Select value={f.kind} onChange={set("kind")} disabled={locked}>{Object.entries(CONTRACT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Value (₹, excl. GST)" error={errors.value}><Input inputMode="decimal" value={f.value} onChange={set("value")} disabled={locked} /></Field>
        <Field label="Client" required error={errors.client_id}><Select value={f.client_id} onChange={set("client_id")} disabled={locked || !!defaults?.client_id}><option value="">Choose…</option>{(clients.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Project" error={errors.project_id}><Select value={f.project_id} onChange={set("project_id")}><option value="">None</option>{(projects.data?.results ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Starts" error={errors.start_date}><Input type="date" value={f.start_date} onChange={set("start_date")} disabled={locked} /></Field>
        <Field label="Ends" error={errors.end_date}><Input type="date" value={f.end_date} onChange={set("end_date")} /></Field>
        {support && <Field label="Support SLA" error={errors.sla_policy_id}><Select value={f.sla_policy_id} onChange={set("sla_policy_id")}><option value="">Department default</option>{(policies.data ?? []).filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
        {support && <Field label="Support hours / month" error={errors.support_hours_per_month}><Input inputMode="decimal" value={f.support_hours_per_month} onChange={set("support_hours_per_month")} /></Field>}
        <Field label="Payment terms" className="sm:col-span-2"><Input value={f.payment_terms} onChange={set("payment_terms")} placeholder="e.g. Quarterly in advance" /></Field>
        <Field label="Scope" className="sm:col-span-2"><Textarea rows={3} value={f.scope} onChange={set("scope")} placeholder="Services covered, exclusions" /></Field>
      </form>
    </Dialog>
  );
}
