"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatINR, isoDate } from "@/lib/format";
import { useBusinessUnits, useDebounced, useDepartments, useOnChange } from "@/lib/hooks";
import { type Invoice, MANUAL_KINDS, ENTRY_KIND, RECEIPT_MODE, type Vendor, type Bill, num } from "@/lib/finance";
import type { Client, Paginated } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { errorsOf, type Errors } from "@/features/it/common";
import { AccountSelect } from "./ui";

const GST_RATES = ["0", "5", "12", "18", "28"];
export const STATES: Record<string, string> = {
  "32": "Kerala", "33": "Tamil Nadu", "29": "Karnataka", "27": "Maharashtra", "07": "Delhi", "36": "Telangana",
  "37": "Andhra Pradesh", "24": "Gujarat", "09": "Uttar Pradesh", "19": "West Bengal", "06": "Haryana", "08": "Rajasthan",
  "23": "Madhya Pradesh", "21": "Odisha", "10": "Bihar", "03": "Punjab", "30": "Goa", "34": "Puducherry", "96": "Outside India",
};
export function StateSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">From the customer</option>
      {Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
    </Select>
  );
}

function usePlacement(open: boolean) {
  const depts = useDepartments();
  const bus = useBusinessUnits();
  return { depts: open ? depts.data ?? [] : [], bus: open ? bus.data ?? [] : [] };
}

function PlacementFields({ f, set, errors }: { f: { department_id: string; business_unit_id: string }; set: (k: "department_id" | "business_unit_id", v: string) => void; errors: Errors }) {
  const { depts, bus } = usePlacement(true);
  return (
    <>
      <Field label="Department" error={errors.department_id} hint="Income is booked to this division">
        <Select value={f.department_id} onChange={(e) => { set("department_id", e.target.value); set("business_unit_id", ""); }}>
          <option value="">My department</option>
          {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </Field>
      <Field label="Business unit" error={errors.business_unit_id}>
        <Select value={f.business_unit_id} onChange={(e) => set("business_unit_id", e.target.value)} disabled={!f.department_id}>
          <option value="">—</option>
          {bus.filter((b) => String(b.department_id) === f.department_id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </Field>
    </>
  );
}

type Line = { description: string; hsn_sac: string; quantity: string; rate: string; discount: string; tax_rate: string };
const blankLine = (): Line => ({ description: "", hsn_sac: "", quantity: "1", rate: "", discount: "", tax_rate: "18" });

/** New or draft invoice / credit note. Totals shown here are a preview; the server computes GST. */
export function InvoiceDialog({ open, onOpenChange, invoice, against }: { open: boolean; onOpenChange: (o: boolean) => void; invoice?: Invoice; against?: Invoice }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [party, setParty] = useState<"client" | "contact">("client");
  const [contactSearch, setContactSearch] = useState("");
  const blank = { client_id: "", contact_id: "", date: isoDate(new Date()), due_date: "", place_of_supply: "", department_id: "", business_unit_id: "", bill_to_email: "", notes: "", terms: "" };
  const [f, setF] = useState(blank);
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? invoice?.id ?? against?.id ?? "new" : null, () => {
    setErrors({});
    if (invoice) {
      setParty(invoice.client ? "client" : "contact");
      setF({ client_id: invoice.client ? String(invoice.client.id) : "", contact_id: invoice.contact ? String(invoice.contact.id) : "", date: invoice.date,
        due_date: invoice.due_date ?? "", place_of_supply: invoice.place_of_supply, department_id: invoice.department ? String(invoice.department.id) : "",
        business_unit_id: invoice.business_unit ? String(invoice.business_unit.id) : "", bill_to_email: invoice.bill_to_email, notes: invoice.notes, terms: invoice.terms });
      setLines((invoice.lines ?? []).map((l) => ({ description: l.description, hsn_sac: l.hsn_sac, quantity: String(num(l.quantity)), rate: l.rate, discount: num(l.discount) ? l.discount : "", tax_rate: String(num(l.tax_rate)) })));
    } else {
      setF(blank);
      setLines([blankLine()]);
    }
  });
  const cs = useDebounced(contactSearch);
  const clients = useQuery({ queryKey: ["clients", "picker"], queryFn: () => api.get<Paginated<Client>>("/clients", { page_size: 300 }), enabled: open && !against && party === "client" });
  const contacts = useQuery({ queryKey: ["contacts", "pick", cs], queryFn: () => api.get<Paginated<{ id: number; name: string; phone: string }>>("/crm/contacts", { search: cs || undefined, page_size: 20 }), enabled: open && !against && party === "contact" });
  const preview = useMemo(() => lines.reduce((acc, l) => {
    const taxable = num(l.quantity) * num(l.rate) - num(l.discount);
    return { taxable: acc.taxable + taxable, tax: acc.tax + taxable * num(l.tax_rate) / 100 };
  }, { taxable: 0, tax: 0 }), [lines]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...(against ? { kind: "CREDIT_NOTE", against_id: against.id } : {}),
        client_id: party === "client" && f.client_id ? Number(f.client_id) : null, contact_id: party === "contact" && f.contact_id ? Number(f.contact_id) : null,
        date: f.date, due_date: f.due_date || null, place_of_supply: f.place_of_supply || undefined, bill_to_email: f.bill_to_email || undefined,
        department_id: f.department_id ? Number(f.department_id) : null, business_unit_id: f.business_unit_id ? Number(f.business_unit_id) : null,
        notes: f.notes, terms: f.terms,
        lines: lines.filter((l) => l.description.trim() || num(l.rate)).map((l) => ({ ...l, quantity: l.quantity || "1", discount: l.discount || "0", tax_rate: Number(l.tax_rate) })),
      };
      return invoice ? api.put<Invoice>(`/finance/invoices/${invoice.id}`, body) : api.post<Invoice>("/finance/invoices", body);
    },
    meta: { form: true },
    onSuccess: (inv) => {
      toast.success(invoice ? "Draft saved" : "Draft created");
      qc.invalidateQueries({ queryKey: ["fin-invoices"] }); qc.invalidateQueries({ queryKey: ["fin-invoice"] });
      onOpenChange(false);
      if (!invoice) router.push(`/finance/invoices/${inv.id}`);
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const setLine = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, [k]: v } : l)));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg"
      title={invoice ? `Edit draft ${invoice.number || ""}`.trim() : against ? `Credit note against ${against.number}` : "New invoice"}
      description={against ? "Reduces what the customer owes and reverses the GST on the amount credited." : "Saved as a draft. Issuing it numbers it, posts it to the ledger and locks it."}
      footer={<>
        <span className="mr-auto self-center text-[13px] text-muted tabular">Taxable {formatINR(preview.taxable)} · GST {formatINR(preview.tax)} · <b className="text-foreground">{formatINR(preview.taxable + preview.tax)}</b></span>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" type="submit" form="inv-form" loading={save.isPending}>Save draft</Button>
      </>}>
      <form id="inv-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
        {!against && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex gap-4 text-[14px] sm:col-span-2">
              {(["client", "contact"] as const).map((k) => <label key={k} className="flex items-center gap-1.5"><input type="radio" checked={party === k} onChange={() => setParty(k)} /> {k === "client" ? "A client company" : "A person (student, candidate…)"}</label>)}
            </div>
            {party === "client" ? (
              <Field label="Client" required error={errors.client_id} className="sm:col-span-2">
                <Select value={f.client_id} onChange={(e) => set("client_id", e.target.value)}>
                  <option value="">Choose…</option>{(clients.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            ) : (
              <Field label="Contact" required error={errors.client_id ?? errors.contact_id} className="sm:col-span-2">
                <Input value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} placeholder="Search by name or phone" />
                <Select value={f.contact_id} onChange={(e) => set("contact_id", e.target.value)} className="mt-1.5">
                  <option value="">Choose…</option>{(contacts.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone && ` · ${c.phone}`}</option>)}
                </Select>
              </Field>
            )}
            <PlacementFields f={f} set={set} errors={errors} />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date" error={errors.date}><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
          {!against && <Field label="Due date" error={errors.due_date} hint="Default: the payment terms in settings"><Input type="date" value={f.due_date} onChange={(e) => set("due_date", e.target.value)} /></Field>}
          {!against && <Field label="Place of supply" error={errors.place_of_supply}><StateSelect value={f.place_of_supply} onChange={(v) => set("place_of_supply", v)} /></Field>}
        </div>
        <div className="mt-1">
          <p className="mb-1.5 text-[12px] text-muted">Lines {errors.lines && <span className="text-danger-fg">· {errors.lines}</span>}</p>
          <div className="flex flex-col gap-2">
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-6 gap-1.5 sm:grid-cols-[1fr_80px_56px_96px_80px_64px_28px]">
                <Input className="col-span-6 sm:col-span-1" placeholder="Description" value={l.description} onChange={(e) => setLine(i, "description", e.target.value)} />
                <Input className="col-span-2 sm:col-span-1" placeholder="HSN/SAC" value={l.hsn_sac} onChange={(e) => setLine(i, "hsn_sac", e.target.value)} />
                <Input className="col-span-1" inputMode="decimal" placeholder="Qty" value={l.quantity} onChange={(e) => setLine(i, "quantity", e.target.value)} />
                <Input className="col-span-3 sm:col-span-1" inputMode="decimal" placeholder="Rate ₹" value={l.rate} onChange={(e) => setLine(i, "rate", e.target.value)} />
                <Input className="col-span-2 sm:col-span-1" inputMode="decimal" placeholder="Discount" value={l.discount} onChange={(e) => setLine(i, "discount", e.target.value)} />
                <Select className="col-span-3 sm:col-span-1" value={l.tax_rate} onChange={(e) => setLine(i, "tax_rate", e.target.value)} aria-label="GST rate">
                  {GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
                </Select>
                <Button variant="ghost" size="icon" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}><TrashIcon /></Button>
              </div>
            ))}
          </div>
          <Button variant="ghost" size="sm" className="mt-1.5" onClick={() => setLines((ls) => [...ls, blankLine()])}><PlusIcon /> Add a line</Button>
        </div>
        {!against && <Field label="Send to (email)" error={errors.bill_to_email} hint="Reminders and the payment link go here"><Input type="email" value={f.bill_to_email} onChange={(e) => set("bill_to_email", e.target.value)} placeholder="From the customer record" /></Field>}
        <Field label="Notes" error={errors.notes}><Textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </form>
    </Dialog>
  );
}

/** Record money received, optionally settling open invoices of the same customer. */
export function ReceiptDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (o: boolean) => void; invoice?: Invoice }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ date: isoDate(new Date()), amount: "", tds_deducted: "", mode: "BANK", deposit_to_id: null as number | null, reference: "", notes: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [key, setKey] = useState("");
  useOnChange(open ? invoice?.id ?? "x" : null, () => {
    setErrors({});
    setKey(crypto.randomUUID());
    setF({ date: isoDate(new Date()), amount: invoice ? String(num(invoice.balance)) : "", tds_deducted: "", mode: "BANK", deposit_to_id: null, reference: "", notes: "" });
  });
  const save = useMutation({
    mutationFn: () => api.post("/finance/receipts", {
      ...f, tds_deducted: f.tds_deducted || "0", client_id: invoice?.client?.id ?? null, contact_id: invoice?.client ? null : invoice?.contact?.id ?? null,
      allocations: invoice ? [{ invoice_id: invoice.id, amount: String(Math.min(num(f.amount) + num(f.tds_deducted), num(invoice.balance))) }] : [],
    }, { idempotencyKey: key }),
    meta: { form: true },
    onSuccess: () => {
      toast.success("Receipt recorded");
      for (const k of ["fin-invoices", "fin-invoice", "fin-receipts", "fin-summary"]) qc.invalidateQueries({ queryKey: [k] });
      onOpenChange(false);
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f, v: string | number | null) => setF((s) => ({ ...s, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title="Record a receipt"
      description={invoice ? `${invoice.bill_to_name} · ${invoice.number} · ${formatINR(invoice.balance)} due` : undefined}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="rc-form" loading={save.isPending} missing={!num(f.amount) && "Enter an amount"}>Record</Button></>}>
      <form id="rc-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(errors.detail || errors.allocations) && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.allocations ?? errors.detail}</p>}
        <Field label="Amount received" required error={errors.amount}><Input inputMode="decimal" autoFocus value={f.amount} onChange={(e) => set("amount", e.target.value)} /></Field>
        <Field label="TDS deducted by customer" error={errors.tds_deducted}><Input inputMode="decimal" value={f.tds_deducted} onChange={(e) => set("tds_deducted", e.target.value)} placeholder="0" /></Field>
        <Field label="Date" error={errors.date}><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
        <Field label="Mode" error={errors.mode}>
          <Select value={f.mode} onChange={(e) => set("mode", e.target.value)}>{Object.entries(RECEIPT_MODE).filter(([k]) => k !== "ONLINE").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label="Deposited to" error={errors.deposit_to_id} className="sm:col-span-2" hint="Default: the account for this mode">
          <AccountSelect money allowEmpty value={f.deposit_to_id} onChange={(v) => set("deposit_to_id", v)} placeholder="Default account" />
        </Field>
        <Field label="Reference" error={errors.reference} className="sm:col-span-2"><Input value={f.reference} onChange={(e) => set("reference", e.target.value)} placeholder="UTR, cheque no." /></Field>
      </form>
    </Dialog>
  );
}

/** A supplier bill: GST input credit and TDS are worked out on save; it goes for approval before it's payable. */
export function BillDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const vendors = useQuery({ queryKey: ["fin-vendors"], queryFn: () => api.get<Paginated<Vendor>>("/finance/vendors", { page_size: 300 }), enabled: open });
  const [f, setF] = useState({ vendor_id: "", vendor_ref: "", date: isoDate(new Date()), due_date: "", department_id: "", business_unit_id: "", notes: "" });
  const [lines, setLines] = useState([{ description: "", account_id: null as number | null, amount: "", tax_rate: "18" }]);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => {
    setErrors({});
    setF({ vendor_id: "", vendor_ref: "", date: isoDate(new Date()), due_date: "", department_id: "", business_unit_id: "", notes: "" });
    setLines([{ description: "", account_id: null, amount: "", tax_rate: "18" }]);
  });
  const save = useMutation({
    mutationFn: () => api.post<Bill>("/finance/bills", {
      ...f, vendor_id: Number(f.vendor_id) || null, due_date: f.due_date || null,
      department_id: f.department_id ? Number(f.department_id) : null, business_unit_id: f.business_unit_id ? Number(f.business_unit_id) : null,
      lines: lines.filter((l) => num(l.amount)).map((l) => ({ ...l, tax_rate: Number(l.tax_rate) })),
    }),
    meta: { form: true },
    onSuccess: () => { toast.success("Bill saved as a draft. Submit it for approval when ready."); qc.invalidateQueries({ queryKey: ["fin-bills"] }); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title="New supplier bill" description="TDS is deducted at the supplier's section and rate. Bills go for approval before they can be paid."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="bill-form" loading={save.isPending} missing={!f.vendor_id && "Choose a supplier"}>Save draft</Button></>}>
      <form id="bill-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Supplier" required error={errors.vendor_id}>
          <Select value={f.vendor_id} onChange={(e) => set("vendor_id", e.target.value)}><option value="">Choose…</option>{(vendors.data?.results ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>
        </Field>
        <Field label="Supplier's bill number" error={errors.vendor_ref}><Input value={f.vendor_ref} onChange={(e) => set("vendor_ref", e.target.value)} /></Field>
        <Field label="Bill date" error={errors.date}><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
        <Field label="Due date" error={errors.due_date}><Input type="date" value={f.due_date} onChange={(e) => set("due_date", e.target.value)} /></Field>
        <PlacementFields f={f} set={set} errors={errors} />
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-[12px] text-muted">Lines {errors.lines && <span className="text-danger-fg">· {errors.lines}</span>}</p>
          {lines.map((l, i) => (
            <div key={i} className="mb-1.5 grid grid-cols-[1fr_1fr_96px_72px_28px] gap-1.5 max-sm:grid-cols-2">
              <Input placeholder="Description" value={l.description} onChange={(e) => setLines((ls) => ls.map((x, n) => (n === i ? { ...x, description: e.target.value } : x)))} />
              <AccountSelect types={["EXPENSE", "ASSET"]} value={l.account_id} onChange={(v) => setLines((ls) => ls.map((x, n) => (n === i ? { ...x, account_id: v } : x)))} placeholder="Expense account" />
              <Input inputMode="decimal" placeholder="Amount ₹" value={l.amount} onChange={(e) => setLines((ls) => ls.map((x, n) => (n === i ? { ...x, amount: e.target.value } : x)))} />
              <Select value={l.tax_rate} onChange={(e) => setLines((ls) => ls.map((x, n) => (n === i ? { ...x, tax_rate: e.target.value } : x)))} aria-label="GST">{GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}</Select>
              <Button variant="ghost" size="icon" aria-label="Remove" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}><TrashIcon /></Button>
            </div>
          ))}
          <Button variant="ghost" size="sm" onClick={() => setLines((ls) => [...ls, { description: "", account_id: null, amount: "", tax_rate: "18" }])}><PlusIcon /> Add a line</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Pay a supplier's open bills, or record a direct expense / refund / transfer. */
export function PaymentDialog({ open, onOpenChange, bill }: { open: boolean; onOpenChange: (o: boolean) => void; bill?: Bill }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: "VENDOR", amount: "", date: isoDate(new Date()), mode: "BANK", pay_from_id: null as number | null, expense_account_id: null as number | null, payee: "", reference: "", notes: "", department_id: "", business_unit_id: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [key, setKey] = useState("");
  useOnChange(open ? bill?.id ?? "x" : null, () => {
    setErrors({}); setKey(crypto.randomUUID());
    setF({ kind: bill ? "VENDOR" : "EXPENSE", amount: bill ? String(num(bill.balance)) : "", date: isoDate(new Date()), mode: "BANK", pay_from_id: null, expense_account_id: null, payee: "", reference: "", notes: "", department_id: "", business_unit_id: "" });
  });
  const save = useMutation({
    mutationFn: () => api.post("/finance/payments", {
      ...f, vendor_id: bill?.vendor.id, department_id: f.department_id ? Number(f.department_id) : null, business_unit_id: f.business_unit_id ? Number(f.business_unit_id) : null,
      allocations: bill ? [{ bill_id: bill.id, amount: f.amount }] : [],
    }, { idempotencyKey: key }),
    meta: { form: true },
    onSuccess: () => {
      toast.success("Payment recorded");
      for (const k of ["fin-bills", "fin-bill", "fin-payments", "fin-summary"]) qc.invalidateQueries({ queryKey: [k] });
      onOpenChange(false);
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f, v: string | number | null) => setF((s) => ({ ...s, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title={bill ? `Pay ${bill.vendor.name}` : "Record a payment"}
      description={bill ? `${bill.number} · ${formatINR(bill.balance)} to pay` : "Large direct expenses go for approval first. Customer refunds are paid from the credit note."}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="pay-form" loading={save.isPending} missing={!num(f.amount) && "Enter an amount"}>Record</Button></>}>
      <form id="pay-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(errors.detail || errors.allocations) && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.allocations ?? errors.detail}</p>}
        {!bill && (
          <Field label="Type" className="sm:col-span-2">
            <Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
              <option value="EXPENSE">Direct expense</option><option value="TRANSFER">Transfer between accounts</option>
            </Select>
          </Field>
        )}
        <Field label="Amount" required error={errors.amount}><Input inputMode="decimal" value={f.amount} onChange={(e) => set("amount", e.target.value)} /></Field>
        <Field label="Date" error={errors.date}><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
        <Field label="Paid from" error={errors.pay_from_id} className="sm:col-span-2"><AccountSelect money allowEmpty value={f.pay_from_id} onChange={(v) => set("pay_from_id", v)} placeholder="Default bank account" /></Field>
        {!bill && (
          <Field label={f.kind === "TRANSFER" ? "To account" : "Expense account"} error={errors.expense_account_id} className="sm:col-span-2">
            <AccountSelect types={f.kind === "TRANSFER" ? ["ASSET"] : ["EXPENSE"]} money={f.kind === "TRANSFER"} value={f.expense_account_id} onChange={(v) => set("expense_account_id", v)} />
          </Field>
        )}
        {!bill && f.kind === "EXPENSE" && <Field label="Paid to" error={errors.payee} className="sm:col-span-2"><Input value={f.payee} onChange={(e) => set("payee", e.target.value)} /></Field>}
        {!bill && <PlacementFields f={f} set={(k, v) => set(k, v)} errors={errors} />}
        <Field label="Reference" error={errors.reference} className="sm:col-span-2"><Input value={f.reference} onChange={(e) => set("reference", e.target.value)} placeholder="UTR, cheque no." /></Field>
      </form>
    </Dialog>
  );
}

/** A manual journal. Accountants submit it for approval; finance approvers post it directly. */
export function JournalDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ date: isoDate(new Date()), kind: "JOURNAL", narration: "", department_id: "", business_unit_id: "" });
  const blank = () => ({ account_id: null as number | null, debit: "", credit: "", description: "" });
  const [lines, setLines] = useState([blank(), blank()]);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setErrors({}); setF({ date: isoDate(new Date()), kind: "JOURNAL", narration: "", department_id: "", business_unit_id: "" }); setLines([blank(), blank()]); });
  const dr = lines.reduce((a, l) => a + num(l.debit), 0);
  const cr = lines.reduce((a, l) => a + num(l.credit), 0);
  const save = useMutation({
    mutationFn: () => api.post("/finance/journals", {
      ...f, department_id: f.department_id ? Number(f.department_id) : null, business_unit_id: f.business_unit_id ? Number(f.business_unit_id) : null,
      lines: lines.filter((l) => l.account_id).map((l) => ({ ...l, debit: l.debit || "0", credit: l.credit || "0" })),
    }),
    meta: { form: true },
    onSuccess: () => { toast.success("Draft journal saved. Post it from the list."); qc.invalidateQueries({ queryKey: ["fin-journals"] }); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const setLine = (i: number, k: string, v: string | number | null) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, [k]: v } : l)));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title="New journal" description="Debits must equal credits. Posted entries can't be edited; they're corrected with a reversal."
      footer={<>
        <span className={`mr-auto self-center text-[13px] tabular ${dr === cr && dr > 0 ? "text-muted" : "text-danger-fg"}`}>Dr {formatINR(dr)} · Cr {formatINR(cr)}</span>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" type="submit" form="jv-form" loading={save.isPending} missing={[!f.narration.trim() && "Say why this entry is needed", dr === 0 && cr === 0 && "Enter the debit and credit amounts", dr !== cr && "Debits and credits must match"]}>Save draft</Button>
      </>}>
      <form id="jv-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(errors.detail || errors.lines) && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.lines ?? errors.detail}</p>}
        <Field label="Date" error={errors.date}><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
        <Field label="Type" error={errors.kind}><Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>{MANUAL_KINDS.map((k) => <option key={k} value={k}>{ENTRY_KIND[k]}</option>)}</Select></Field>
        <Field label="Narration" required error={errors.narration} className="sm:col-span-2"><Input value={f.narration} onChange={(e) => set("narration", e.target.value)} placeholder="Why this entry is needed" /></Field>
        <PlacementFields f={f} set={set} errors={errors} />
        <div className="sm:col-span-2">
          {lines.map((l, i) => (
            <div key={i} className="mb-1.5 grid grid-cols-[1fr_100px_100px_28px] gap-1.5">
              <AccountSelect value={l.account_id} onChange={(v) => setLine(i, "account_id", v)} />
              <Input inputMode="decimal" placeholder="Debit" value={l.debit} onChange={(e) => setLine(i, "debit", e.target.value)} />
              <Input inputMode="decimal" placeholder="Credit" value={l.credit} onChange={(e) => setLine(i, "credit", e.target.value)} />
              <Button variant="ghost" size="icon" aria-label="Remove" disabled={lines.length <= 2} onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}><TrashIcon /></Button>
            </div>
          ))}
          <Button variant="ghost" size="sm" onClick={() => setLines((ls) => [...ls, blank()])}><PlusIcon /> Add a line</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A supplier, with GSTIN, PAN and the TDS section deducted on its bills. */
export function VendorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const blank = { name: "", gstin: "", pan: "", email: "", phone: "", address: "", tds_section: "", tds_rate: "", expense_account_id: null as number | null, bank_details: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { setF(blank); setErrors({}); });
  const save = useMutation({
    mutationFn: () => api.post("/finance/vendors", { ...f, tds_rate: f.tds_rate || 0 }),
    meta: { form: true },
    onSuccess: () => { toast.success("Supplier added"); qc.invalidateQueries({ queryKey: ["fin-vendors"] }); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New supplier"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={!f.name.trim() && "Enter a name"} onClick={() => save.mutate()}>Add</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {errors.detail && <p className="text-[13px] text-danger-fg sm:col-span-2">{errors.detail}</p>}
        <Field label="Name" required error={errors.name} className="sm:col-span-2"><Input value={f.name} onChange={set("name")} /></Field>
        <Field label="GSTIN" error={errors.gstin}><Input value={f.gstin} onChange={set("gstin")} /></Field>
        <Field label="PAN" error={errors.pan}><Input value={f.pan} onChange={set("pan")} /></Field>
        <Field label="Email" error={errors.email}><Input type="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="Phone" error={errors.phone}><Input value={f.phone} onChange={set("phone")} /></Field>
        <Field label="TDS section" error={errors.tds_section} hint="e.g. 194C, 194J"><Input value={f.tds_section} onChange={set("tds_section")} /></Field>
        <Field label="TDS rate %" error={errors.tds_rate}><Input inputMode="decimal" value={f.tds_rate} onChange={set("tds_rate")} /></Field>
        <Field label="Usual expense account" error={errors.expense_account_id} className="sm:col-span-2"><AccountSelect types={["EXPENSE"]} allowEmpty value={f.expense_account_id} onChange={(v) => setF((s) => ({ ...s, expense_account_id: v }))} placeholder="None" /></Field>
        <Field label="Bank details" error={errors.bank_details} className="sm:col-span-2" hint="Stored encrypted"><Textarea rows={2} value={f.bank_details} onChange={set("bank_details")} /></Field>
      </div>
    </Dialog>
  );
}
