"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalculatorIcon, HandshakeIcon, PlusIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, isoDate } from "@/lib/format";
import { useBusinessUnits, useDebounced, useDepartments, useOnChange } from "@/lib/hooks";
import {
  COMMISSION_STATUS, PARTNER_KIND, PLAN_BASIS, type Commission, type CommissionPlan, type CommissionStatus, type Partner, type Referral,
} from "@/lib/finance";
import { hasPermission, useMe } from "@/lib/session";
import type { Paginated } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, FilterSelect, PageHeader, Skeleton, Tabs, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorsOf, type Errors } from "@/features/it/common";
import { AccountSelect, FinanceTabs, Money } from "@/features/finance/ui";

type Tab = "commissions" | "plans" | "partners";

export default function CommissionsPage() {
  const me = useMe();
  const fin = hasPermission(me, "finance.view");
  const sales = hasPermission(me, "leads.view");
  const tabs: { value: Tab; label: string }[] = [
    { value: "commissions", label: fin ? "Commissions" : "My commissions" },
    ...(fin ? [{ value: "plans" as Tab, label: "Plans" }] : []),
    ...(sales ? [{ value: "partners" as Tab, label: "Partners & referrals" }] : []),
  ];
  const [tab, setTab] = useState<Tab>("commissions");
  return (
    <div>
      <PageHeader icon={<HandshakeIcon />} title="Commissions" description="Earned on money collected, never on money invoiced. Finance approves them into the books and pays them.">
        {fin ? <FinanceTabs /> : null}
      </PageHeader>
      <Tabs className="-mt-2 mb-5" value={tab} onValueChange={(v) => setTab(v as Tab)} items={tabs} />
      {tab === "commissions" && <Commissions finance={fin} />}
      {tab === "plans" && <Plans />}
      {tab === "partners" && <Partners />}
    </div>
  );
}

function Commissions({ finance }: { finance: boolean }) {
  const me = useMe();
  const qc = useQueryClient();
  const approver = hasPermission(me, "finance.approve");
  const canAccrue = hasPermission(me, "finance.create");
  const [status, setStatus] = useState("");
  const [earner, setEarner] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [accruing, setAccruing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState<Commission | null>(null);
  const q = useQuery({
    queryKey: ["commissions", status, earner],
    queryFn: () => api.get<Paginated<Commission> & { totals: Record<string, string> }>("/commissions", { status: status || undefined, earner: earner || undefined, page_size: 300 }),
  });
  const refresh = () => { setPicked([]); qc.invalidateQueries({ queryKey: ["commissions"] }); };
  const approve = useMutation({ mutationFn: () => api.post<{ approved: number }>("/commissions/approve", { ids: picked }), onSuccess: (r) => { toast.success(`${r.approved} approved and booked`); refresh(); } });
  const cancel = useMutation({ mutationFn: ({ c, reason }: { c: Commission; reason: string }) => api.post(`/commissions/${c.id}/cancel`, { reason }), onSuccess: () => { toast.success("Cancelled"); setCancelling(null); refresh(); } });
  const rows = q.data?.results ?? [];
  const pickedRows = rows.filter((r) => picked.includes(r.id));
  const allAccrued = pickedRows.length > 0 && pickedRows.every((r) => r.status === "ACCRUED");
  const allApproved = pickedRows.length > 0 && pickedRows.every((r) => r.status === "APPROVED");
  const selectable = (c: Commission) => approver && (c.status === "ACCRUED" || c.status === "APPROVED") && c.user !== me.id;
  return (
    <>
      <ViewBar className="mb-3">
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="">Any status</option>{(Object.keys(COMMISSION_STATUS) as CommissionStatus[]).map((k) => <option key={k} value={k}>{COMMISSION_STATUS[k].label}</option>)}
        </FilterSelect>
        {finance && <FilterSelect label="Earner" value={earner} onChange={setEarner}><option value="">Staff and partners</option><option value="STAFF">Salespeople</option><option value="PARTNER">Partners</option></FilterSelect>}
        <div className="ml-auto flex flex-wrap gap-1.5">
          {picked.length > 0 && allAccrued && <Button variant="primary" size="sm" loading={approve.isPending} onClick={() => approve.mutate()}>Approve {picked.length}</Button>}
          {picked.length > 0 && allApproved && <Button variant="primary" size="sm" onClick={() => setPaying(true)}>Pay {picked.length}</Button>}
          {canAccrue && finance && <Button size="sm" onClick={() => setAccruing(true)}><CalculatorIcon /> Calculate</Button>}
        </div>
      </ViewBar>
      {q.data && Object.keys(q.data.totals).length > 0 && (
        <div className="mb-4 flex flex-wrap gap-6 text-[14px]">
          {(Object.keys(COMMISSION_STATUS) as CommissionStatus[]).filter((k) => q.data.totals[k]).map((k) => (
            <div key={k}><p className="text-muted">{COMMISSION_STATUS[k].label}</p><p className="text-[20px] font-semibold"><Money value={q.data.totals[k]} decimals={0} /></p></div>
          ))}
        </div>
      )}
      {q.isError ? <EmptyState title="Couldn't load commissions" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-64" /> : rows.length === 0 ? (
        <EmptyState icon={<HandshakeIcon />} title="No commissions yet" description={finance ? "Calculate them for a period once collections are in." : "They appear here once finance calculates the period's collections."} />
      ) : (
        <Table hide={{ sm: [3, 4, 5, 6] }}>
          <thead><tr>{approver && <Th className="w-8" />}<Th>Earner</Th><Th>On</Th><Th>Date</Th><Th align="right">Collected</Th><Th align="right">Rate</Th><Th align="right">Commission</Th><Th>Status</Th>{approver && <Th />}</tr></thead>
          <tbody>
            {rows.map((c) => (
              <Tr key={c.id}>
                {approver && <Td>{selectable(c) && <Checkbox checked={picked.includes(c.id)} onChange={(e) => setPicked((p) => e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id))} aria-label="Select" />}</Td>}
                <Td className="font-medium">{c.earner_name}<div className="text-[12px] text-subtle">{c.earner === "PARTNER" ? "Partner" : c.plan_name ?? "Salesperson"}</div></Td>
                <Td className="max-w-[240px] truncate">{c.source_link ? <Link href={c.source_link} className="hover:underline">{c.source_label}</Link> : c.source_label}</Td>
                <Td className="text-muted">{fmtDate(c.date, "d MMM yy")}</Td>
                <Td align="right"><Money value={c.base_amount} decimals={0} /></Td>
                <Td align="right" className="tabular text-muted">{Number(c.rate)}%</Td>
                <Td align="right"><Money value={c.amount} strong /></Td>
                <Td><Badge tone={COMMISSION_STATUS[c.status].tone}>{COMMISSION_STATUS[c.status].label}</Badge>{c.note && <div className="max-w-[160px] truncate text-[12px] text-subtle">{c.note}</div>}</Td>
                {approver && <Td align="right">{(c.status === "ACCRUED" || c.status === "APPROVED") && <Button variant="ghost" size="sm" onClick={() => setCancelling(c)}>Cancel</Button>}</Td>}
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <AccrueDialog open={accruing} onOpenChange={setAccruing} />
      <PayDialog open={paying} onOpenChange={setPaying} ids={picked} onDone={refresh} />
      <ConfirmDialog open={!!cancelling} onOpenChange={(o) => !o && setCancelling(null)} title="Cancel this commission?" danger confirmLabel="Cancel commission"
        description={cancelling?.status === "APPROVED" ? "Its posting is reversed." : undefined} noteLabel="Reason" noteRequired loading={cancel.isPending}
        onConfirm={(reason) => cancelling && cancel.mutate({ c: cancelling, reason })} />
    </>
  );
}

function AccrueDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const today = new Date();
  const [f, setF] = useState({ from: isoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: isoDate(today) });
  const run = useMutation({
    mutationFn: () => api.post<{ staff: number; partner: number; cancelled: number }>("/commissions/accrue", f),
    onSuccess: (r) => { toast.success(`${r.staff} salesperson and ${r.partner} partner commissions added${r.cancelled ? `, ${r.cancelled} cancelled` : ""}`); qc.invalidateQueries({ queryKey: ["commissions"] }); onOpenChange(false); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title="Calculate commissions" description="Every receipt and fee collected in the period earns its salesperson a commission under the matching plan, and the referring partner their fee. Running it again never double-counts."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={run.isPending} onClick={() => run.mutate()}>Calculate</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="To"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function PayDialog({ open, onOpenChange, ids, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; ids: number[]; onDone: () => void }) {
  const [f, setF] = useState({ pay_from_id: null as number | null, paid_on: isoDate(new Date()), reference: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => setErrors({}));
  const pay = useMutation({
    mutationFn: () => api.post<{ paid: number }>("/commissions/pay", { ids, ...f }),
    meta: { form: true },
    onSuccess: (r) => { toast.success(`${r.paid} paid`); onOpenChange(false); onDone(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title={`Pay ${ids.length} commission${ids.length === 1 ? "" : "s"}`}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={pay.isPending} missing={!f.pay_from_id && "Choose the account it's paid from"} onClick={() => pay.mutate()}>Record payment</Button></>}>
      <div className="grid gap-3">
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        <Field label="Paid from" required error={errors.pay_from_id}><AccountSelect money value={f.pay_from_id} onChange={(v) => setF({ ...f, pay_from_id: v })} /></Field>
        <Field label="Date"><Input type="date" value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></Field>
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="NEFT batch, cheque no." /></Field>
      </div>
    </Dialog>
  );
}

function Plans() {
  const me = useMe();
  const approver = hasPermission(me, "finance.approve");
  const [editing, setEditing] = useState<CommissionPlan | "new" | null>(null);
  const q = useQuery({ queryKey: ["commission-plans"], queryFn: () => api.get<Paginated<CommissionPlan>>("/commissions/plans", { page_size: 200 }) });
  const rows = q.data?.results ?? [];
  return (
    <>
      <ViewBar className="mb-3">
        <p className="text-[14px] text-muted">The most specific active plan applies: business unit, then department, then company-wide.</p>
        {approver && <Button variant="primary" size="sm" className="ml-auto" onClick={() => setEditing("new")}><PlusIcon /> New plan</Button>}
      </ViewBar>
      {q.isError ? <EmptyState title="Couldn't load plans" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-48" /> : rows.length === 0 ? (
        <EmptyState title="No plans yet" description="Without a plan, no salesperson commission is earned." />
      ) : (
        <Table hide={{ sm: [3, 5] }}>
          <thead><tr><Th>Plan</Th><Th>Applies to</Th><Th>On</Th><Th align="right">Rate</Th><Th>From</Th><Th /></tr></thead>
          <tbody>
            {rows.map((p) => (
              <Tr key={p.id}>
                <Td className={p.is_active ? "font-medium" : "text-subtle line-through"}>{p.name}</Td>
                <Td className="text-muted">{p.business_unit_name ?? p.department_name ?? "Whole company"}</Td>
                <Td className="text-muted">{PLAN_BASIS[p.basis]}</Td>
                <Td align="right" className="tabular">{Number(p.rate)}%{Number(p.min_amount) > 0 && <div className="text-[12px] text-subtle">over <Money value={p.min_amount} decimals={0} /></div>}</Td>
                <Td className="text-muted">{fmtDate(p.effective_from, "d MMM yy")}{p.effective_to && ` – ${fmtDate(p.effective_to, "d MMM yy")}`}</Td>
                <Td align="right">{approver && <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>Edit</Button>}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <PlanDialog value={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function PlanDialog({ value, onClose }: { value: CommissionPlan | "new" | null; onClose: () => void }) {
  const qc = useQueryClient();
  const depts = useDepartments();
  const bus = useBusinessUnits();
  const p = value && value !== "new" ? value : null;
  const blank = { name: "", department: "", business_unit: "", basis: "ALL", rate: "", min_amount: "0", effective_from: isoDate(new Date()), effective_to: "", is_active: true };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(value, () => {
    setErrors({});
    setF(p ? { name: p.name, department: p.department ? String(p.department) : "", business_unit: p.business_unit ? String(p.business_unit) : "", basis: p.basis, rate: String(Number(p.rate)),
      min_amount: String(Number(p.min_amount)), effective_from: p.effective_from, effective_to: p.effective_to ?? "", is_active: p.is_active } : blank);
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, department: f.department ? Number(f.department) : null, business_unit: f.business_unit ? Number(f.business_unit) : null, effective_to: f.effective_to || null };
      return p ? api.patch(`/commissions/plans/${p.id}`, body) : api.post("/commissions/plans", body);
    },
    meta: { form: true },
    onSuccess: () => { toast.success("Plan saved"); qc.invalidateQueries({ queryKey: ["commission-plans"] }); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()} size="sm" title={p ? "Edit plan" : "New commission plan"}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={[!f.name.trim() && "Enter a name", !f.rate && "Enter a rate"]} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Name" required error={errors.name} className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Department" error={errors.department}><Select value={f.department} onChange={(e) => setF({ ...f, department: e.target.value, business_unit: "" })}><option value="">Whole company</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Business unit" error={errors.business_unit}><Select value={f.business_unit} disabled={!f.department} onChange={(e) => setF({ ...f, business_unit: e.target.value })}><option value="">Any</option>{(bus.data ?? []).filter((b) => String(b.department_id) === f.department).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <Field label="Earned on" error={errors.basis}><Select value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>{Object.entries(PLAN_BASIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Rate %" required error={errors.rate}><Input inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
        <Field label="Minimum collection" error={errors.min_amount} hint="Smaller collections earn nothing"><Input inputMode="decimal" value={f.min_amount} onChange={(e) => setF({ ...f, min_amount: e.target.value })} /></Field>
        <Field label="Active" error={errors.is_active}><Select value={f.is_active ? "1" : "0"} onChange={(e) => setF({ ...f, is_active: e.target.value === "1" })}><option value="1">Active</option><option value="0">Switched off</option></Select></Field>
        <Field label="From" error={errors.effective_from}><Input type="date" value={f.effective_from} onChange={(e) => setF({ ...f, effective_from: e.target.value })} /></Field>
        <Field label="Until" error={errors.effective_to}><Input type="date" value={f.effective_to} onChange={(e) => setF({ ...f, effective_to: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function Partners() {
  const me = useMe();
  const canAdd = hasPermission(me, "leads.create");
  const [adding, setAdding] = useState(false);
  const [referring, setReferring] = useState<Partner | null>(null);
  const partners = useQuery({ queryKey: ["partners"], queryFn: () => api.get<Paginated<Partner>>("/commissions/partners", { page_size: 200 }) });
  const refs = useQuery({ queryKey: ["referrals"], queryFn: () => api.get<Paginated<Referral>>("/commissions/referrals", { page_size: 200 }) });
  const rows = partners.data?.results ?? [];
  return (
    <>
      <ViewBar className="mb-3">
        <p className="text-[14px] text-muted">Referrers, agents and alumni who send us customers. Finance sets their referral fee.</p>
        {canAdd && <Button variant="primary" size="sm" className="ml-auto" onClick={() => setAdding(true)}><PlusIcon /> New partner</Button>}
      </ViewBar>
      {partners.isError ? <EmptyState title="Couldn't load partners" description={errorMessage(partners.error)} /> : !partners.data ? <Skeleton className="h-48" /> : rows.length === 0 ? (
        <EmptyState icon={<HandshakeIcon />} title="No partners yet" />
      ) : (
        <Table hide={{ sm: [2, 5] }}>
          <thead><tr><Th>Partner</Th><Th>Kind</Th><Th align="right">Referral fee</Th><Th align="right">Referrals</Th><Th>Owner</Th><Th /></tr></thead>
          <tbody>
            {rows.map((p) => (
              <Tr key={p.id}>
                <Td className={p.is_active ? "font-medium" : "text-subtle line-through"}>{p.name}<div className="text-[12px] text-subtle">{[p.phone, p.email].filter(Boolean).join(" · ")}</div></Td>
                <Td className="text-muted">{PARTNER_KIND[p.kind] ?? p.kind}</Td>
                <Td align="right" className="tabular">{Number(p.rate) ? `${Number(p.rate)}%` : "—"}</Td>
                <Td align="right" className="tabular">{p.referrals}</Td>
                <Td className="text-muted">{p.owner_name ?? "—"}</Td>
                <Td align="right"><Button variant="ghost" size="sm" onClick={() => setReferring(p)}>Credit a customer</Button></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {(refs.data?.results.length ?? 0) > 0 && (
        <>
          <h2 className="mt-8 mb-2 text-[18px] font-semibold">Referred customers</h2>
          <Table>
            <thead><tr><Th>Customer</Th><Th>Referred by</Th><Th>Since</Th></tr></thead>
            <tbody>{refs.data!.results.map((r) => <Tr key={r.id}><Td className="font-medium">{r.contact_name}</Td><Td className="text-muted">{r.partner_name}</Td><Td className="text-muted">{fmtDate(r.created_at, "d MMM yy")}</Td></Tr>)}</tbody>
          </Table>
        </>
      )}
      <PartnerDialog open={adding} onOpenChange={setAdding} />
      <ReferralDialog partner={referring} onClose={() => setReferring(null)} />
    </>
  );
}

function PartnerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const approver = hasPermission(useMe(), "finance.approve");
  const blank = { name: "", kind: "REFERRER", phone: "", email: "", rate: "", notes: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setF(blank); setErrors({}); });
  const save = useMutation({
    mutationFn: () => api.post("/commissions/partners", { ...f, rate: approver && f.rate ? f.rate : undefined }),
    meta: { form: true },
    onSuccess: () => { toast.success("Partner added"); qc.invalidateQueries({ queryKey: ["partners"] }); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title="New partner"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={!f.name.trim() && "Enter a name"} onClick={() => save.mutate()}>Add</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Name" required error={errors.name} className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Kind"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(PARTNER_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Phone" error={errors.phone}><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email" error={errors.email} className="sm:col-span-2"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        {approver && <Field label="Referral fee %" error={errors.rate}><Input inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>}
      </div>
    </Dialog>
  );
}

function ReferralDialog({ partner, onClose }: { partner: Partner | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [contact, setContact] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(partner, () => { setSearch(""); setContact(""); setErrors({}); });
  const s = useDebounced(search);
  const contacts = useQuery({ queryKey: ["contacts", "pick", s], queryFn: () => api.get<Paginated<{ id: number; name: string; phone: string }>>("/crm/contacts", { search: s || undefined, page_size: 20 }), enabled: !!partner });
  const save = useMutation({
    mutationFn: () => api.post("/commissions/referrals", { partner: partner!.id, contact: Number(contact) }),
    meta: { form: true },
    onSuccess: () => { toast.success("Referral recorded"); qc.invalidateQueries({ queryKey: ["referrals"] }); qc.invalidateQueries({ queryKey: ["partners"] }); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={!!partner} onOpenChange={(o) => !o && onClose()} size="sm" title={`Credit a customer to ${partner?.name ?? ""}`} description="Their future payments earn this partner the referral fee. A customer can be credited to one partner only."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={!contact && "Choose a customer"} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Customer" required error={errors.contact ?? errors.detail}>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search contacts by name or phone" />
        <Select value={contact} onChange={(e) => setContact(e.target.value)} className="mt-1.5"><option value="">Choose…</option>{(contacts.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone && ` · ${c.phone}`}</option>)}</Select>
      </Field>
    </Dialog>
  );
}
