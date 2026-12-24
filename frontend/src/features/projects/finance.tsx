"use client";

/** Project money: profitability, the client payment schedule with receipts, and expense claims (SRS 5.7, 4.18). */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DotsThreeIcon, PlusIcon, ReceiptIcon, WalletIcon, XCircleIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtShortDate, isoDate } from "@/lib/format";
import { useOnChange } from "@/lib/hooks";
import {
  BILLING_TYPE, EXPENSE_CATEGORY, EXPENSE_STATUS, PAYMENT_KIND, PAYMENT_STATUS, RECEIPT_MODE,
  type Expense, type Milestone, type Payment, type Profitability,
} from "@/lib/it";
import { useMe } from "@/lib/session";
import type { Project } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, Progress } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { Section } from "@/features/settings/section";
import { errorsOf, Figure, Figures, Money, type Errors } from "@/features/it/common";

function useRefresh(projectId: number) {
  const qc = useQueryClient();
  return () => {
    for (const k of ["project-payments", "project-expenses", "profitability", "delivery"]) qc.invalidateQueries({ queryKey: [k, projectId] });
  };
}

export function FinanceView({ project }: { project: Project }) {
  const me = useMe();
  const seesMoney = !!me.fields_access["projects.revenue"];
  return (
    <div className="flex flex-col gap-10">
      {seesMoney ? <><Profit project={project} /><Schedule project={project} /></> : (
        <Callout>Revenue, payments and margins on this project are visible to finance, accounts and the department head. You can still claim expenses below.</Callout>
      )}
      <Expenses project={project} />
    </div>
  );
}

function Profit({ project }: { project: Project }) {
  const q = useQuery({ queryKey: ["profitability", project.id], queryFn: () => api.get<Profitability>(`/projects/${project.id}/profitability`) });
  if (!q.data) return <Skeleton className="h-40" />;
  const f = q.data;
  const marginBad = Number(f.margin) < 0;
  return (
    <Section title="Profitability" description={`${BILLING_TYPE[f.billing_type]} · revenue is ${f.basis.toLowerCase()}; cost is logged hours × each person's cost rate plus approved expenses.`}>
      <Figures>
        <Figure label="Revenue" value={<Money value={f.revenue} />} hint={Number(f.scheduled) ? <>Scheduled <Money value={f.scheduled} /></> : "No payment plan yet"} />
        <Figure label="Cost so far" value={<Money value={f.total_cost} />} hint={<>Labour <Money value={f.labour_cost} /> · expenses <Money value={f.expenses} /></>} />
        <Figure label="Margin" tone={marginBad ? "danger" : undefined} value={<Money value={f.margin} />} hint={f.margin_pct != null ? `${f.margin_pct}% of revenue` : undefined} />
        <Figure label="Received" value={<Money value={f.received} />} tone={Number(f.overdue) > 0 ? "danger" : undefined}
          hint={Number(f.overdue) > 0 ? <span className="text-danger-fg"><Money value={f.overdue} /> overdue</span> : <><Money value={f.outstanding} /> to collect</>} />
      </Figures>
      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Hours</p>
          <div className="flex items-center gap-3 text-[13px]">
            <Progress value={Math.min(100, f.hours.burn_pct ?? 0)} tone={(f.hours.burn_pct ?? 0) > 100 ? "danger" : (f.hours.burn_pct ?? 0) > 85 ? "warn" : "primary"} className="max-w-60" />
            <span className="tabular text-muted">{f.hours.logged}h logged{Number(f.hours.budget) ? ` of ${f.hours.budget}h` : ""} · {f.hours.billable}h billable</span>
          </div>
          {Number(f.pending_expenses) > 0 && <p className="mt-2 text-[12px] text-muted"><Money value={f.pending_expenses} /> of expenses waiting for approval aren&apos;t counted yet.</p>}
        </div>
        {f.people.length > 0 && (
          <div>
            <p className="mb-1.5 text-[13px] font-medium">Who worked on it</p>
            <ul className="text-[13px]">
              {f.people.slice(0, 6).map((r) => (
                <li key={r.user.id} className="flex items-center gap-2 py-0.5">
                  <Avatar user={r.user} size="xs" /><span className="flex-1 truncate">{r.user.full_name}</span>
                  <span className="tabular text-muted">{r.hours}h</span>{r.cost !== undefined && <Money value={r.cost} className="w-24 text-right text-muted" />}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Section>
  );
}

function Schedule({ project }: { project: Project }) {
  const me = useMe();
  const refresh = useRefresh(project.id);
  const canPlan = project.can_manage && me.fields_access["projects.revenue"] === "edit";
  const q = useQuery({ queryKey: ["project-payments", project.id], queryFn: () => api.get<Payment[]>("/project-payments", { project: project.id }) });
  const [adding, setAdding] = useState(false);
  const [receiving, setReceiving] = useState<Payment | null>(null);
  const cancel = useMutation({
    mutationFn: (p: Payment) => api.post(`/project-payments/${p.id}/cancel`),
    onSuccess: () => { toast.success("Payment cancelled"); refresh(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const rows = q.data ?? [];
  return (
    <Section title="Payment schedule" description="Advance, milestone and final payments, excluding GST. A milestone payment falls due when its milestone is completed."
      action={canPlan && <Button size="sm" variant="primary" onClick={() => setAdding(true)}><PlusIcon /> Payment</Button>}>
      {!q.data ? <Skeleton className="h-32" /> : !rows.length ? <EmptyState icon={<WalletIcon />} title="No payment schedule" description="Accepted quotations bring their plan with them; you can also add payments here." /> : (
        <Table hide={{ sm: [2, 5] }}>
          <thead><tr><Th>Payment</Th><Th>Due</Th><Th>Status</Th><Th align="right">Amount</Th><Th align="right">Received</Th><Th /></tr></thead>
          <tbody>
            {rows.map((p) => (
              <Tr key={p.id}>
                <Td>
                  <span className="font-medium">{p.label}</span>
                  <span className="block text-[12px] text-muted">{PAYMENT_KIND[p.kind] ?? p.kind}{p.milestone && ` · ${p.milestone.name}`}</span>
                  {p.receipts.map((r) => <span key={r.id} className="block text-[12px] text-subtle"><span className="font-mono">{r.number}</span> · <Money value={r.amount} /> · {RECEIPT_MODE[r.mode] ?? r.mode} · {fmtShortDate(r.received_on)}</span>)}
                </Td>
                <Td className={cn("whitespace-nowrap", p.status === "OVERDUE" && "font-medium text-danger-fg")}>{p.due_date ? fmtShortDate(p.due_date) : <span className="text-subtle">{p.milestone ? "On completion" : "—"}</span>}</Td>
                <Td><Badge tone={PAYMENT_STATUS[p.status].tone}>{PAYMENT_STATUS[p.status].label}</Badge></Td>
                <Td align="right"><Money value={p.amount} /></Td>
                <Td align="right"><Money value={p.received_amount} className={Number(p.received_amount) ? "" : "text-subtle"} /></Td>
                <Td align="right" className="whitespace-nowrap">
                  {["PENDING", "PARTIAL", "OVERDUE"].includes(p.status) && <Button size="sm" variant="ghost" onClick={() => setReceiving(p)}><ReceiptIcon /> Record receipt</Button>}
                  {canPlan && !p.receipts.length && p.status !== "CANCELLED" && (
                    <Menu>
                      <MenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`Actions for ${p.label}`}><DotsThreeIcon /></Button></MenuTrigger>
                      <MenuContent><MenuItem danger onSelect={() => cancel.mutate(p)}><XCircleIcon /> Cancel payment</MenuItem></MenuContent>
                    </Menu>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <PaymentDialog open={adding} onOpenChange={setAdding} project={project} onSaved={refresh} />
      <ReceiptDialog payment={receiving} onClose={() => setReceiving(null)} onSaved={refresh} />
    </Section>
  );
}

function PaymentDialog({ open, onOpenChange, project, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; onSaved: () => void }) {
  const ms = useQuery({ queryKey: ["milestones", project.id], queryFn: () => api.get<Milestone[]>("/milestones", { project: project.id }), enabled: open });
  const [f, setF] = useState({ label: "", kind: "MILESTONE", amount: "", due_date: "", milestone_id: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF({ label: "", kind: "MILESTONE", amount: "", due_date: "", milestone_id: "" }); });
  const save = useMutation({
    mutationFn: () => api.post("/project-payments", { project_id: project.id, label: f.label, kind: f.kind, amount: f.amount, due_date: f.due_date || null, milestone_id: f.milestone_id ? Number(f.milestone_id) : null }),
    onSuccess: () => { toast.success("Payment added"); onSaved(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a payment"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="pay-form" loading={save.isPending} missing={[!f.label.trim() && "Enter a label", !f.amount && "Enter an amount"]}>Add</Button></>}>
      <form id="pay-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Label" required error={errors.label} className="sm:col-span-2"><Input autoFocus value={f.label} onChange={set("label")} placeholder="e.g. Beta release (40%)" /></Field>
        <Field label="Type"><Select value={f.kind} onChange={set("kind")}>{Object.entries(PAYMENT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Amount (₹, excl. GST)" required error={errors.amount}><Input inputMode="decimal" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Milestone" error={errors.milestone_id}><Select value={f.milestone_id} onChange={set("milestone_id")}><option value="">None</option>{(ms.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
        <Field label="Due" hint={f.milestone_id ? "Leave empty to fall due when the milestone completes" : undefined}><Input type="date" value={f.due_date} onChange={set("due_date")} /></Field>
      </form>
    </Dialog>
  );
}

function ReceiptDialog({ payment, onClose, onSaved }: { payment: Payment | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ amount: "", received_on: isoDate(new Date()), mode: "BANK", reference: "" });
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(payment?.id ?? null, () => {
    setErrors({});
    setKey(crypto.randomUUID());  // one key per attempt: a double click or a retry after a timeout can't record twice
    setF({ amount: payment?.outstanding ?? "", received_on: isoDate(new Date()), mode: "BANK", reference: "" });
  });
  const save = useMutation({
    mutationFn: () => api.post<{ number: string }>(`/project-payments/${payment!.id}/receive`, f, { idempotencyKey: key }),
    onSuccess: (r) => { toast.success(`Receipt ${r.number} recorded`); onSaved(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={!!payment} onOpenChange={(o) => !o && onClose()} title="Record a receipt" description={payment ? `${payment.label} · outstanding ₹${Number(payment.outstanding).toLocaleString("en-IN")}` : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="rcpt-form" loading={save.isPending} missing={!f.amount && "Enter an amount"}>Record</Button></>}>
      <form id="rcpt-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Amount (₹)" required error={errors.amount}><Input autoFocus inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Received on" error={errors.received_on}><Input type="date" value={f.received_on} onChange={(e) => setF({ ...f, received_on: e.target.value })} /></Field>
        <Field label="Mode" error={errors.mode}><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{Object.entries(RECEIPT_MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="UTR, cheque no." /></Field>
      </form>
    </Dialog>
  );
}

function Expenses({ project }: { project: Project }) {
  const refresh = useRefresh(project.id);
  const q = useQuery({ queryKey: ["project-expenses", project.id], queryFn: () => api.get<Expense[]>("/project-expenses", { project: project.id }) });
  const [claiming, setClaiming] = useState(false);
  const rows = q.data ?? [];
  return (
    <Section title="Expenses" description="Software, hosting, devices and other costs charged to this project. Claims go to your manager for approval."
      action={<Button size="sm" onClick={() => setClaiming(true)}><PlusIcon /> Claim expense</Button>}>
      {!q.data ? <Skeleton className="h-24" /> : !rows.length ? <p className="text-[14px] text-subtle">No expenses yet.</p> : (
        <Table hide={{ sm: [2, 4] }}>
          <thead><tr><Th>Expense</Th><Th>Category</Th><Th>Status</Th><Th>Claimed by</Th><Th align="right">Amount</Th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <Tr key={x.id}>
                <Td><span className="font-medium">{x.description}</span><span className="block text-[12px] text-muted">{fmtShortDate(x.date)}{x.vendor && ` · ${x.vendor}`}</span></Td>
                <Td className="text-muted">{EXPENSE_CATEGORY[x.category] ?? x.category}</Td>
                <Td><Badge tone={EXPENSE_STATUS[x.status].tone}>{EXPENSE_STATUS[x.status].label}</Badge></Td>
                <Td>{x.submitted_by && <span className="flex items-center gap-1.5 text-muted"><Avatar user={x.submitted_by} size="xs" />{x.submitted_by.full_name}</span>}</Td>
                <Td align="right"><Money value={x.amount} decimals={2} /></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <ExpenseDialog open={claiming} onOpenChange={setClaiming} project={project} onSaved={refresh} />
    </Section>
  );
}

function ExpenseDialog({ open, onOpenChange, project, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; onSaved: () => void }) {
  const [f, setF] = useState({ description: "", category: "SOFTWARE", vendor: "", amount: "", date: isoDate(new Date()) });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF({ description: "", category: "SOFTWARE", vendor: "", amount: "", date: isoDate(new Date()) }); });
  const save = useMutation({
    mutationFn: () => api.post("/project-expenses", { ...f, project_id: project.id }),
    onSuccess: () => { toast.success("Expense sent for approval"); onSaved(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Claim an expense" description={project.name}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="exp-form" loading={save.isPending} missing={[!f.description.trim() && "Say what it was for", !f.amount && "Enter an amount"]}>Send for approval</Button></>}>
      <form id="exp-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="What for" required error={errors.description} className="sm:col-span-2"><Input autoFocus value={f.description} onChange={set("description")} placeholder="e.g. Test device for Android QA" /></Field>
        <Field label="Category"><Select value={f.category} onChange={set("category")}>{Object.entries(EXPENSE_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Vendor"><Input value={f.vendor} onChange={set("vendor")} /></Field>
        <Field label="Amount (₹)" required error={errors.amount}><Input inputMode="decimal" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Date" error={errors.date}><Input type="date" value={f.date} onChange={set("date")} /></Field>
      </form>
    </Dialog>
  );
}
