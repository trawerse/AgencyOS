"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowCounterClockwiseIcon, BriefcaseIcon, BuildingsIcon, CalendarIcon, CheckIcon, CircleHalfIcon, FileArrowDownIcon,
  FileTextIcon, FolderSimpleIcon, PaperPlaneTiltIcon, PlusIcon, RocketLaunchIcon, StampIcon, TrashIcon, UserIcon, XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, downloadUrl } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useOnChange, usePeoplePicker } from "@/lib/hooks";
import { PAYMENT_KIND, QUOTATION_STATUS, type PlanRow, type Quotation, type QuotationLine } from "@/lib/it";
import { hasPermission, useMe } from "@/lib/session";
import { Crumb } from "@/components/shell/crumb";
import { RequireCapability } from "@/components/shell/guard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, Prop, Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorsOf, Money, type Errors } from "@/features/it/common";
import { ContractDialog } from "@/features/sales/sales";
import { Section } from "@/features/settings/section";
import { useRouteParam } from "@/lib/route-param";

export default function QuotationPage() {
  const id = useRouteParam();
  return <RequireCapability cap="view_sales"><QuotationView id={Number(id)} /></RequireCapability>;
}

const num = (v: string | number) => Number(v) || 0;

function QuotationView({ id }: { id: number }) {
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["quotation", id], queryFn: () => api.get<Quotation>(`/sales/quotations/${id}`) });
  const [deciding, setDeciding] = useState<"ACCEPTED" | "DECLINED" | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [starting, setStarting] = useState(false);
  const [contracting, setContracting] = useState(false);
  const refresh = (data?: Quotation) => {
    if (data) qc.setQueryData(["quotation", id], data);
    qc.invalidateQueries({ queryKey: ["quotations"] });
  };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) => api.post<Quotation>(`/sales/quotations/${id}/${path}`, body),
    onSuccess: (data, v) => {
      if (v.path === "revise") { toast.success(`Revision ${data.number} created`); refresh(); router.push(`/quotations/${data.id}`); return; }
      refresh(data);
      toast.success({ submit: "Sent for approval", send: "Marked as sent to the client", decide: "Decision recorded", cancel: "Quotation cancelled" }[v.path] ?? "Done");
    },
    onError: (e) => toast.error(errorsOf(e).detail),
  });

  if (q.isError) return <EmptyState className="py-24" icon={<FileTextIcon />} title="Quotation not found" action={<Link href="/quotations"><Button>Back to quotations</Button></Link>} />;
  const d = q.data;
  if (!d) return <Skeleton className="h-96" />;
  const s = d.status;
  const edit = d.can_edit;
  const party = d.client?.name ?? (d.lead ? d.lead.company || d.lead.name : d.contact?.name) ?? "—";

  return (
    <div className="max-w-5xl">
      <Crumb label={d.number} />
      <p className="font-mono text-[13px] text-muted">{d.number}{d.previous && <> · revises <Link href={`/quotations/${d.previous.id}`} className="underline underline-offset-2">{d.previous.number}</Link></>}</p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 text-[28px] leading-tight font-bold sm:text-[32px]">{d.title}</h1>
        <div className="flex flex-wrap gap-1">
          <a href={downloadUrl(`/sales/quotations/${id}/pdf`)} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost"><FileArrowDownIcon /> PDF</Button></a>
          {edit && s === "DRAFT" && <Button size="sm" variant="primary" loading={act.isPending && act.variables?.path === "submit"} onClick={() => act.mutate({ path: "submit" })}><StampIcon /> Send for approval</Button>}
          {edit && s === "APPROVED" && <Button size="sm" variant="primary" loading={act.isPending && act.variables?.path === "send"} onClick={() => act.mutate({ path: "send" })}><PaperPlaneTiltIcon /> Mark as sent</Button>}
          {edit && (s === "SENT" || s === "APPROVED") && <><Button size="sm" onClick={() => setDeciding("ACCEPTED")}><CheckIcon /> Accepted</Button><Button size="sm" variant="ghost" onClick={() => setDeciding("DECLINED")}><XIcon /> Declined</Button></>}
          {edit && ["APPROVED", "SENT", "DECLINED", "EXPIRED"].includes(s) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: "revise" })}><ArrowCounterClockwiseIcon /> Revise</Button>}
          {edit && s === "ACCEPTED" && !d.project && hasPermission(me, "projects.create") && <Button size="sm" variant="primary" onClick={() => setStarting(true)}><RocketLaunchIcon /> Start project</Button>}
          {s === "ACCEPTED" && hasPermission(me, "sales.create") && <Button size="sm" variant="ghost" onClick={() => setContracting(true)}><FileTextIcon /> New contract</Button>}
          {edit && ["DRAFT", "APPROVED", "SENT"].includes(s) && <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}><TrashIcon /> Cancel</Button>}
        </div>
      </div>

      <div className="mt-4 flex max-w-2xl flex-col">
        <Prop icon={<CircleHalfIcon />} label="Status">
          <span className="flex items-center gap-2"><Badge tone={QUOTATION_STATUS[s].tone}>{QUOTATION_STATUS[s].label}</Badge>
            {s === "PENDING_APPROVAL" && d.approval_id && <Link href="/approvals" className="text-[13px] text-muted underline underline-offset-2">View approval</Link>}
            {d.is_expired && s !== "EXPIRED" && <Badge tone="brown">Past validity</Badge>}</span>
        </Prop>
        <Prop icon={<BriefcaseIcon />} label="For">{d.lead ? <Link href={`/leads/${d.lead.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{party}</Link> : d.client ? <Link href={`/clients/${d.client.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{party}</Link> : party}</Prop>
        <Prop icon={<UserIcon />} label="Owner">{d.owner && <span className="flex items-center gap-1.5"><Avatar user={d.owner} size="xs" />{d.owner.full_name}</span>}</Prop>
        <Prop icon={<BuildingsIcon />} label="Department"><span className="text-muted">{d.department?.name}{d.business_unit && ` · ${d.business_unit.name}`}</span></Prop>
        <Prop icon={<CalendarIcon />} label="Issued">{fmtDate(d.issue_date)}{d.valid_until && <span className="ml-2 text-muted">· valid till {fmtDate(d.valid_until)}</span>}</Prop>
        {d.project && <Prop icon={<FolderSimpleIcon />} label="Project"><Link href={`/projects/${d.project.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{d.project.name}</Link></Prop>}
      </div>
      {d.decision_note && <Callout className="mt-4 max-w-2xl">{d.decision_note}</Callout>}

      <div className="mt-10">
        {edit && s === "DRAFT" ? <Editor q={d} onSaved={refresh} /> : <ReadOnly q={d} />}
      </div>

      <DecideDialog decision={deciding} onClose={() => setDeciding(null)} loading={act.isPending} onSubmit={(note) => act.mutate({ path: "decide", body: { decision: deciding, note } }, { onSuccess: () => setDeciding(null) })} />
      <ConfirmDialog open={cancelling} onOpenChange={setCancelling} title={`Cancel ${d.number}?`} description="It stays on record but can't be sent or accepted." confirmLabel="Cancel quotation" danger
        loading={act.isPending} onConfirm={() => act.mutate({ path: "cancel" }, { onSuccess: () => setCancelling(false) })} />
      <StartProjectDialog open={starting} onOpenChange={setStarting} q={d} />
      <ContractDialog open={contracting} onOpenChange={setContracting} defaults={{ client_id: d.client_id ?? undefined, project_id: d.project?.id, quotation_id: d.id, title: d.title }} />
    </div>
  );
}

function Totals({ subtotal, discount, taxRate, taxable, tax, total }: { subtotal: number; discount: number; taxRate: number; taxable: number; tax: number; total: number }) {
  return (
    <dl className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-[14px]">
      <dt className="text-muted">Subtotal</dt><dd className="text-right"><Money value={subtotal} decimals={2} /></dd>
      {discount > 0 && <><dt className="text-muted">Discount</dt><dd className="text-right">− <Money value={discount} decimals={2} /></dd></>}
      <dt className="text-muted">Taxable value</dt><dd className="text-right"><Money value={taxable} decimals={2} /></dd>
      <dt className="text-muted">GST @ {taxRate}%</dt><dd className="text-right"><Money value={tax} decimals={2} /></dd>
      <dt className="pt-1 font-medium shadow-[inset_0_1px_0_var(--border)]">Total</dt><dd className="pt-1 text-right font-semibold shadow-[inset_0_1px_0_var(--border)]"><Money value={total} decimals={2} /></dd>
    </dl>
  );
}

function ReadOnly({ q }: { q: Quotation }) {
  return (
    <div className="flex flex-col gap-10">
      <Section title="Lines">
        <Table>
          <thead><tr><Th>Description</Th><Th>SAC</Th><Th align="right">Qty</Th><Th align="right">Rate</Th><Th align="right">Amount</Th></tr></thead>
          <tbody>{q.lines.map((l) => <Tr key={l.id}><Td>{l.description}</Td><Td className="text-muted">{l.sac_code}</Td><Td align="right" className="tabular">{num(l.quantity)} {l.unit}</Td><Td align="right"><Money value={l.rate} decimals={2} /></Td><Td align="right"><Money value={l.amount} decimals={2} /></Td></Tr>)}</tbody>
        </Table>
        <div className="mt-4 flex"><Totals subtotal={num(q.subtotal)} discount={num(q.discount)} taxRate={num(q.tax_rate)} taxable={num(q.taxable)} tax={num(q.tax_amount)} total={num(q.total)} /></div>
      </Section>
      <Section title="Payment plan">
        <ul className="text-[14px]">{q.payment_plan.map((p, i) => <li key={i} className="flex justify-between py-1"><span>{p.label} <span className="text-muted">· {PAYMENT_KIND[p.kind] ?? p.kind} · {num(p.percent)}%</span></span><Money value={(num(q.taxable) * num(p.percent)) / 100} /></li>)}</ul>
      </Section>
      {q.terms && <Section title="Terms"><p className="text-[14px] whitespace-pre-wrap">{q.terms}</p></Section>}
      {q.notes && <Section title="Internal notes"><p className="text-[14px] whitespace-pre-wrap text-muted">{q.notes}</p></Section>}
    </div>
  );
}

const blankLine = (): QuotationLine => ({ description: "", sac_code: "998314", quantity: "1", unit: "Nos", rate: "" });

function Editor({ q, onSaved }: { q: Quotation; onSaved: (q: Quotation) => void }) {
  const [f, setF] = useState({ title: q.title, discount: q.discount, tax_rate: q.tax_rate, valid_until: q.valid_until ?? "", terms: q.terms, notes: q.notes });
  const [lines, setLines] = useState<QuotationLine[]>(q.lines.length ? q.lines : [blankLine()]);
  const [plan, setPlan] = useState<PlanRow[]>(q.payment_plan);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(q.version, () => {
    setF({ title: q.title, discount: q.discount, tax_rate: q.tax_rate, valid_until: q.valid_until ?? "", terms: q.terms, notes: q.notes });
    setLines(q.lines.length ? q.lines : [blankLine()]); setPlan(q.payment_plan);
  });
  const save = useMutation({
    mutationFn: () => api.patch<Quotation>(`/sales/quotations/${q.id}`, {
      ...f, valid_until: f.valid_until || null, discount: f.discount || 0, version: q.version,
      lines: lines.filter((l) => l.description.trim()).map(({ description, sac_code, quantity, unit, rate }) => ({ description, sac_code, quantity, unit, rate: rate || 0 })),
      payment_plan: plan,
    }),
    onSuccess: (data) => { setErrors({}); onSaved(data); toast.success("Quotation saved"); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const subtotal = lines.reduce((a, l) => a + num(l.quantity) * num(l.rate), 0);
  const taxable = Math.max(0, subtotal - num(f.discount));
  const tax = (taxable * num(f.tax_rate)) / 100;
  const planTotal = plan.reduce((a, p) => a + num(p.percent), 0);
  const setLine = (i: number, k: keyof QuotationLine) => (e: React.ChangeEvent<HTMLInputElement>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: e.target.value } : l)));
  const setRow = (i: number, k: keyof PlanRow) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setPlan((ps) => ps.map((p, j) => (j === i ? { ...p, [k]: e.target.value } : p)));

  return (
    <form className="flex flex-col gap-10" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {errors.detail && <Callout tone="red">{errors.detail}</Callout>}
      <Section title="Lines" description="Prices exclude GST. The SAC code for IT services is usually 998314.">
        <Field label="Title" error={errors.title} className="mb-4 max-w-xl"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[14px]">
            <thead><tr className="text-left text-[12px] text-muted"><th className="pb-1 font-normal">Description</th><th className="w-24 pb-1 font-normal">SAC</th><th className="w-20 pb-1 font-normal">Qty</th><th className="w-20 pb-1 font-normal">Unit</th><th className="w-32 pb-1 font-normal">Rate (₹)</th><th className="w-32 pb-1 text-right font-normal">Amount</th><th className="w-8" /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2"><Input value={l.description} onChange={setLine(i, "description")} placeholder="What's being delivered" aria-label={`Line ${i + 1} description`} /></td>
                  <td className="py-1 pr-2"><Input value={l.sac_code} onChange={setLine(i, "sac_code")} aria-label={`Line ${i + 1} SAC`} /></td>
                  <td className="py-1 pr-2"><Input inputMode="decimal" value={l.quantity} onChange={setLine(i, "quantity")} aria-label={`Line ${i + 1} quantity`} /></td>
                  <td className="py-1 pr-2"><Input value={l.unit} onChange={setLine(i, "unit")} aria-label={`Line ${i + 1} unit`} /></td>
                  <td className="py-1 pr-2"><Input inputMode="decimal" value={l.rate} onChange={setLine(i, "rate")} aria-label={`Line ${i + 1} rate`} /></td>
                  <td className="py-1 text-right leading-8"><Money value={num(l.quantity) * num(l.rate)} decimals={2} /></td>
                  <td className="py-1 pl-1"><Button size="icon" variant="ghost" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [blankLine()]))}><XIcon /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {errors.lines && <p className="mt-1 text-[12px] text-danger-fg">{errors.lines}</p>}
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setLines((ls) => [...ls, blankLine()])}><PlusIcon /> Add line</Button>
        <div className="mt-4 flex flex-wrap items-start gap-6">
          <div className="grid w-full max-w-xs grid-cols-2 gap-3">
            <Field label="Discount (₹)" error={errors.discount}><Input inputMode="decimal" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></Field>
            <Field label="GST %" error={errors.tax_rate}><Select value={String(num(f.tax_rate))} onChange={(e) => setF({ ...f, tax_rate: e.target.value })}>{[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}</Select></Field>
          </div>
          <Totals subtotal={subtotal} discount={num(f.discount)} taxRate={num(f.tax_rate)} taxable={taxable} tax={tax} total={taxable + tax} />
        </div>
      </Section>

      <Section title="Payment plan" description={`Becomes the project's payment schedule when the quotation is accepted. ${planTotal === 100 ? "Adds up to 100%." : `Adds up to ${planTotal}%; it must be 100%.`}`}>
        <div className="flex flex-col gap-1.5">
          {plan.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_9rem_6rem_auto_2rem] items-center gap-2 text-[14px]">
              <Input value={p.label} onChange={setRow(i, "label")} placeholder="e.g. On beta release" aria-label={`Instalment ${i + 1} label`} />
              <Select value={p.kind} onChange={setRow(i, "kind")} aria-label={`Instalment ${i + 1} type`}>{["ADVANCE", "MILESTONE", "FINAL", "OTHER"].map((k) => <option key={k} value={k}>{PAYMENT_KIND[k]}</option>)}</Select>
              <Input inputMode="decimal" value={p.percent} onChange={setRow(i, "percent")} aria-label={`Instalment ${i + 1} percent`} />
              <span className="w-28 text-right text-muted"><Money value={(taxable * num(p.percent)) / 100} /></span>
              <Button size="icon" variant="ghost" aria-label={`Remove instalment ${i + 1}`} onClick={() => setPlan((ps) => ps.filter((_, j) => j !== i))}><XIcon /></Button>
            </div>
          ))}
        </div>
        {errors.payment_plan && <p className="mt-1 text-[12px] text-danger-fg">{errors.payment_plan}</p>}
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setPlan((ps) => [...ps, { label: "", kind: "MILESTONE", percent: String(Math.max(0, 100 - planTotal)) }])}><PlusIcon /> Add instalment</Button>
      </Section>

      <Section title="Terms & notes">
        <div className="grid gap-3">
          <Field label="Valid until" hint="Defaults to 30 days after it's sent" error={errors.valid_until} className="max-w-48"><Input type="date" value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></Field>
          <Field label="Terms (printed on the quotation)"><Textarea rows={3} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
          <Field label="Internal notes"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </Section>
      <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 bg-[var(--background)] px-1 py-3 shadow-[inset_0_1px_0_var(--border)]">
        <Button variant="primary" type="submit" loading={save.isPending}>Save draft</Button>
      </div>
    </form>
  );
}

function DecideDialog({ decision, onClose, onSubmit, loading }: { decision: "ACCEPTED" | "DECLINED" | null; onClose: () => void; onSubmit: (note: string) => void; loading: boolean }) {
  const [note, setNote] = useState("");
  useOnChange(decision, () => setNote(""));
  const declined = decision === "DECLINED";
  return (
    <Dialog open={!!decision} onOpenChange={(o) => !o && onClose()} title={declined ? "Client declined" : "Client accepted"}
      description={declined ? undefined : "Next: start the project (payment schedule included) and draw up the contract."}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" missing={declined && !note.trim() && "Say why they declined"} loading={loading} onClick={() => onSubmit(note)}>Save</Button></>}>
      <Field label={declined ? "Why they declined" : "Note"} required={declined}><Textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

function StartProjectDialog({ open, onOpenChange, q }: { open: boolean; onOpenChange: (o: boolean) => void; q: Quotation }) {
  const me = useMe();
  const router = useRouter();
  const managers = usePeoplePicker("projects.edit");
  const [f, setF] = useState({ name: q.title, key: "", manager_id: String(me.id), start_date: "", due_date: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF({ name: q.title, key: "", manager_id: String(me.id), start_date: "", due_date: "" }); });
  const save = useMutation({
    mutationFn: () => api.post<{ project_id: number }>(`/sales/quotations/${q.id}/start-project`, { ...f, manager_id: Number(f.manager_id), start_date: f.start_date || null, due_date: f.due_date || null }),
    onSuccess: (r) => { toast.success("Project created with its payment schedule"); router.push(`/projects/${r.project_id}?view=finance`); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Start the project" description={`Contract value ₹${num(q.taxable).toLocaleString("en-IN")} (excl. GST) and ${q.payment_plan.length} scheduled payments carry over. QA sign-off is switched on.`}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="sp-form" loading={save.isPending} missing={!f.key.trim() && "Enter a project key"}>Create project</Button></>}>
      <form id="sp-form" className="grid gap-3 sm:grid-cols-[1fr_7rem]" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Project name" error={errors.name}><Input value={f.name} onChange={set("name")} /></Field>
        <Field label="Key" required error={errors.key}><Input value={f.key} onChange={(e) => setF({ ...f, key: e.target.value.toUpperCase().slice(0, 6) })} className="font-mono uppercase" placeholder="WEB" /></Field>
        <Field label="Project manager" error={errors.manager_id} className="sm:col-span-2"><Select value={f.manager_id} onChange={set("manager_id")} disabled={!hasPermission(me, "projects.assign")}>{managers.data?.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select></Field>
        <Field label="Start" hint="The advance falls due on this date"><Input type="date" value={f.start_date} onChange={set("start_date")} /></Field>
        <Field label="Due"><Input type="date" value={f.due_date} onChange={set("due_date")} /></Field>
      </form>
    </Dialog>
  );
}
