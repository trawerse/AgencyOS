"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useAcademies, type Batch, type Course, type Enrolment, type Student } from "@/lib/crm";
import { useOnChange, usePeoplePicker } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import type { Paginated } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";

export const PAY_MODE: Record<string, string> = { UPI: "UPI", CASH: "Cash", CARD: "Card", BANK: "Bank transfer", CHEQUE: "Cheque", ONLINE: "Online gateway" };

type Errors = Record<string, string>;
function errorsOf(e: unknown): Errors {
  if (e instanceof ApiError && e.body && typeof e.body === "object" && !Array.isArray(e.body)) {
    return Object.fromEntries(Object.entries(e.body as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.join(" ") : String(v)]));
  }
  return { detail: errorMessage(e) };
}

function useInvalidateAcademy() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["students", "student", "batch", "batches", "academy-report", "dashboard"]) qc.invalidateQueries({ queryKey: [k] });
  };
}

/** Admit a student: matches an existing contact by phone/email, creates the enrolment and its fee schedule. */
export function AdmitDialog({ open, onOpenChange, academyId, defaults }: {
  open: boolean; onOpenChange: (o: boolean) => void; academyId?: number;
  defaults?: { lead_id?: number; name?: string; phone?: string; email?: string; city?: string; interest?: string };
}) {
  const me = useMe();
  const router = useRouter();
  const invalidate = useInvalidateAcademy();
  const academies = useAcademies(open);
  const people = usePeoplePicker("academy.edit");
  const canFees = me.fields_access["academy.fees"] === "edit";
  const blank = { academy_id: "", course_id: "", batch_id: "", name: "", phone: "", email: "", city: "", qualification: "", discount: "", discount_reason: "", installment_count: "1", first_due: format(new Date(), "yyyy-MM-dd"), owner_id: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? "admit" : null, () => {
    setErrors({});
    setF({ ...blank, academy_id: academyId ? String(academyId) : "", name: defaults?.name ?? "", phone: defaults?.phone ?? "", email: defaults?.email ?? "", city: defaults?.city ?? "" });
  });
  const aid = f.academy_id || String(academies.data?.[0]?.id ?? "");
  const courses = useQuery({ queryKey: ["courses", aid, "active"], queryFn: () => api.get<Paginated<Course>>("/academy/courses", { academy: aid, active: 1, page_size: 200 }), enabled: open && !!aid });
  const batches = useQuery({ queryKey: ["batches", "open", f.course_id], queryFn: () => api.get<Paginated<Batch>>("/academy/batches", { course: f.course_id, status: "PLANNED,ONGOING", page_size: 100 }), enabled: open && !!f.course_id });
  const course = courses.data?.results.find((c) => String(c.id) === f.course_id);
  useOnChange(courses.data && defaults?.interest && !f.course_id ? courses.data.results.length : null, () => {
    const hit = courses.data?.results.find((c) => defaults!.interest!.toLowerCase().includes(c.name.toLowerCase()) || c.name.toLowerCase().includes(defaults!.interest!.toLowerCase()));
    if (hit) setF((s) => ({ ...s, course_id: String(hit.id) }));
  });

  const save = useMutation({
    mutationFn: () => api.post<Student>("/academy/admissions", {
      course_id: Number(f.course_id), batch_id: f.batch_id ? Number(f.batch_id) : null, lead_id: defaults?.lead_id ?? null,
      name: f.name, phone: f.phone, email: f.email, city: f.city, qualification: f.qualification,
      discount: f.discount || 0, discount_reason: f.discount_reason, installment_count: Number(f.installment_count) || 1, first_due: f.first_due || null,
      owner_id: f.owner_id ? Number(f.owner_id) : null,
    }),
    onSuccess: (s) => { toast.success(`${s.name} admitted · ${s.code}`); invalidate(); onOpenChange(false); router.push(`/academy/students/${s.id}`); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const net = course ? Math.max(0, Number(course.fee) - (Number(f.discount) || 0)) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Admit student" size="lg" description={defaults?.lead_id ? "The lead is marked won once the first payment is received." : undefined}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="admit-form" loading={save.isPending} missing={[!defaults?.lead_id && !f.name.trim() && "Enter the student's name", !f.course_id && "Choose a course"]}>Admit</Button></>}>
      <form id="admit-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(academies.data?.length ?? 0) > 1 && !academyId && (
          <Field label="Academy" className="sm:col-span-2"><Select value={aid} onChange={(e) => setF((s) => ({ ...s, academy_id: e.target.value, course_id: "", batch_id: "" }))}>{academies.data!.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
        )}
        {!defaults?.lead_id && (
          <>
            <Field label="Student name" required error={errors.name}><Input autoFocus value={f.name} onChange={set("name")} /></Field>
            <Field label="Phone" error={errors.phone}><Input type="tel" value={f.phone} onChange={set("phone")} /></Field>
            <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} /></Field>
            <Field label="City"><Input value={f.city} onChange={set("city")} /></Field>
          </>
        )}
        <Field label="Course" required error={errors.course_id}>
          <Select value={f.course_id} onChange={(e) => setF((s) => ({ ...s, course_id: e.target.value, batch_id: "" }))}>
            <option value="">Choose…</option>{(courses.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Batch" hint="You can allocate later" error={errors.batch_id}>
          <Select value={f.batch_id} onChange={set("batch_id")} disabled={!f.course_id}>
            <option value="">Not yet</option>{(batches.data?.results ?? []).map((b) => <option key={b.id} value={b.id} disabled={b.enrolled >= b.capacity}>{b.code} · {format(new Date(b.start_date), "d MMM")} · {b.enrolled}/{b.capacity}</option>)}
          </Select>
        </Field>
        <Field label="Qualification"><Input value={f.qualification} onChange={set("qualification")} /></Field>
        {people.data && hasPermission(me, "academy.assign") && (
          <Field label="Counsellor"><Select value={f.owner_id} onChange={set("owner_id")}><option value="">Me</option>{people.data.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>
        )}
        {course && (
          <>
            <p className="pt-2 text-[12px] font-medium text-subtle sm:col-span-2">Fees · course fee {formatINR(course.fee)}</p>
            {canFees && <Field label="Discount (₹)" error={errors.discount} hint="Above your limit it goes for approval"><Input type="number" min="0" value={f.discount} onChange={set("discount")} /></Field>}
            {canFees && Number(f.discount) > 0 && <Field label="Why the discount" error={errors.discount_reason}><Input value={f.discount_reason} onChange={set("discount_reason")} /></Field>}
            <Field label="Instalments" error={errors.installment_count}><Select value={f.installment_count} onChange={set("installment_count")}>{[1, 2, 3, 4, 6].map((n) => <option key={n} value={n}>{n === 1 ? "Pay in full" : `${n} monthly`}</option>)}</Select></Field>
            <Field label="First due" error={errors.first_due}><Input type="date" value={f.first_due} onChange={set("first_due")} /></Field>
            {canFees && <p className="text-[13px] text-muted sm:col-span-2">Net fee {formatINR(net)}{Number(f.installment_count) > 1 && ` · about ${formatINR(Math.round(net / Number(f.installment_count)))} a month`}</p>}
          </>
        )}
        {(errors.detail || errors.non_field_errors) && <Callout tone="red" className="sm:col-span-2">{errors.detail || errors.non_field_errors}</Callout>}
      </form>
    </Dialog>
  );
}

export function PaymentDialog({ enrolment, open, onOpenChange }: { enrolment: Enrolment | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const invalidate = useInvalidateAcademy();
  const [f, setF] = useState({ amount: "", mode: "UPI", paid_on: format(new Date(), "yyyy-MM-dd"), reference: "", notes: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? enrolment?.id : null, () => {
    setErrors({});
    const next = enrolment?.installments?.find((i) => i.status !== "PAID" && i.status !== "WAIVED");
    setF({ amount: next ? String(Number(next.amount) - Number(next.paid_amount)) : enrolment?.balance ?? "", mode: "UPI", paid_on: format(new Date(), "yyyy-MM-dd"), reference: "", notes: "" });
  });
  const save = useMutation({
    mutationFn: () => api.post<Enrolment & { receipt_no: string }>(`/academy/enrolments/${enrolment!.id}/pay`, f),
    onSuccess: (r) => { toast.success(`Payment recorded · receipt ${r.receipt_no}`); invalidate(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Record payment" description={enrolment ? `${enrolment.course.name} · balance ${formatINR(enrolment.balance ?? 0)}` : undefined}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="pay-form" loading={save.isPending}>Record</Button></>}>
      <form id="pay-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Amount (₹)" required error={errors.amount}><Input autoFocus type="number" min="1" step="0.01" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Paid on" error={errors.paid_on}><Input type="date" value={f.paid_on} onChange={set("paid_on")} /></Field>
        <Field label="Mode" error={errors.mode}><Select value={f.mode} onChange={set("mode")}>{Object.entries(PAY_MODE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Reference" hint="UTR, cheque no…"><Input value={f.reference} onChange={set("reference")} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
        {(errors.detail || errors.non_field_errors) && <Callout tone="red" className="sm:col-span-2">{errors.detail || errors.non_field_errors}</Callout>}
      </form>
    </Dialog>
  );
}

/** Discount or refund request: both go through the approval engine. */
export function MoneyRequestDialog({ kind, enrolment, open, onOpenChange }: { kind: "discount" | "refund"; enrolment: Enrolment | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const invalidate = useInvalidateAcademy();
  const [f, setF] = useState({ amount: "", reason: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open ? `${kind}-${enrolment?.id}` : null, () => { setErrors({}); setF({ amount: "", reason: "" }); });
  const save = useMutation({
    mutationFn: () => api.post<Enrolment & { approval_status?: string }>(`/academy/enrolments/${enrolment!.id}/${kind}`, f),
    onSuccess: (r) => { toast.success(r.approval_status === "APPROVED" ? "Discount applied" : "Sent for approval"); invalidate(); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={kind === "discount" ? "Request a discount" : "Request a refund"}
      description={kind === "discount" ? "Small discounts within your limit apply at once; larger ones need approval." : `Paid so far ${formatINR(enrolment?.paid ?? 0)}. Refunds need department head and finance approval.`}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="money-form" loading={save.isPending}>Send</Button></>}>
      <form id="money-form" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Amount (₹)" required error={errors.amount}><Input autoFocus type="number" min="1" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Reason" required error={errors.reason}><Textarea rows={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {(errors.detail || errors.non_field_errors) && <Callout tone="red">{errors.detail || errors.non_field_errors}</Callout>}
      </form>
    </Dialog>
  );
}
