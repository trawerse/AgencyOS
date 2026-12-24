"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BriefcaseIcon, CalendarIcon, CertificateIcon, DotsThreeIcon, EnvelopeIcon, FileArrowDownIcon, FunnelIcon, GraduationCapIcon, PhoneIcon, UserIcon, UsersIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, downloadUrl, errorMessage } from "@/lib/api";
import { BATCH_STATUS, ENROLMENT_STATUS, INSTALLMENT_STATUS, type Batch, type Enrolment, type Student } from "@/lib/crm";
import { fmtDate, fmtShortDate, formatINR } from "@/lib/format";
import type { Paginated } from "@/lib/types";
import { Crumb } from "@/components/shell/crumb";
import { RequireCapability } from "@/components/shell/guard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, Progress } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, EmptyState, Prop, Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { MoneyRequestDialog, PAY_MODE, PaymentDialog } from "@/features/academy/dialogs";
import { useRouteParam } from "@/lib/route-param";

const ACTIVE = ["REGISTERED", "PAYMENT_PENDING", "CONFIRMED", "IN_TRAINING"];

export default function StudentPage() {
  const id = useRouteParam();
  return <RequireCapability cap="view_academy"><StudentView id={Number(id)} /></RequireCapability>;
}

function StudentView({ id }: { id: number }) {
  const q = useQuery({ queryKey: ["student", id], queryFn: () => api.get<Student>(`/academy/students/${id}`) });
  if (q.isError) return <EmptyState icon={<GraduationCapIcon />} title="Student not found" description="They may belong to an academy or batch you can't see." />;
  const s = q.data;
  if (!s) return <Skeleton className="h-96" />;
  return (
    <div>
      <Crumb label={`${s.code} ${s.name}`} />
      <header>
        <p className="font-mono text-[13px] text-muted">{s.code}</p>
        <h1 className="mt-1 text-[32px] leading-[1.2] font-bold sm:text-[40px]">{s.name}</h1>
      </header>
      <div className="mt-6 grid gap-10 xl:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
        <div className="-ml-1.5 flex flex-col">
          <Prop icon={<GraduationCapIcon />} label="Academy">{s.academy}</Prop>
          <Prop icon={<FunnelIcon />} label="Status"><Badge tone={s.status === "ACTIVE" ? "blue" : s.status === "DROPPED" ? "red" : "green"}>{s.status.charAt(0) + s.status.slice(1).toLowerCase()}</Badge></Prop>
          <Prop icon={<PhoneIcon />} label="Phone">{s.phone ? <a href={`tel:${s.phone}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{s.phone}</a> : <span className="text-subtle">Empty</span>}</Prop>
          <Prop icon={<EnvelopeIcon />} label="Email">{s.email || <span className="text-subtle">Empty</span>}</Prop>
          <Prop icon={<UserIcon />} label="Counsellor">{s.owner ? <span className="flex items-center gap-1.5"><Avatar user={s.owner} size="xs" />{s.owner.full_name}</span> : <span className="text-subtle">Nobody</span>}</Prop>
          {s.qualification && <Prop icon={<GraduationCapIcon />} label="Qualification">{s.qualification}{s.institution && `, ${s.institution}`}</Prop>}
          {s.guardian_name && <Prop icon={<UsersIcon />} label="Guardian">{s.guardian_name}{s.guardian_phone && ` · ${s.guardian_phone}`}</Prop>}
          <Prop icon={<CalendarIcon />} label="Registered">{fmtDate(s.registered_on, "d MMM yyyy")}</Prop>
          <Prop icon={<UserIcon />} label="Contact"><Link href={`/contacts/${s.contact_id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">Full history</Link>{s.lead && <> · <Link href={`/leads/${s.lead.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{s.lead.code}</Link></>}</Prop>
          {s.placements.length > 0 && (
            <>
              <h2 className="mt-8 mb-1 px-1.5 text-[16px] font-semibold">Placement</h2>
              {s.placements.map((p) => <Prop key={p.id} icon={<BriefcaseIcon />} label={p.status.replace("_", " ").toLowerCase()}>{[p.role_title, p.company].filter(Boolean).join(" at ") || "—"}{p.annual_package && <span className="ml-1 text-muted">· {formatINR(p.annual_package, { decimals: 0 })} p.a.</span>}</Prop>)}
            </>
          )}
          {s.notes && <Callout className="mt-4"><p className="whitespace-pre-wrap">{s.notes}</p></Callout>}
        </div>
        <div className="flex flex-col gap-8">
          {s.enrolments.map((e) => <EnrolmentCard key={e.id} e={e} canEdit={s.can_edit} />)}
        </div>
      </div>
    </div>
  );
}

function EnrolmentCard({ e, canEdit }: { e: Enrolment; canEdit: boolean }) {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<"pay" | "discount" | "refund" | "allocate" | "drop" | "complete" | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["student"] }); qc.invalidateQueries({ queryKey: ["batch"] }); };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post(`/academy/enrolments/${e.id}/${path}`, body ?? {}),
    onSuccess: (_d, v) => { toast.success(v.path === "certificate" ? "Certificate issued" : v.path === "complete" ? "Marked completed" : v.path === "drop" ? "Enrolment closed" : "Saved"); refresh(); setDialog(null); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const st = ENROLMENT_STATUS[e.status];
  const open = ACTIVE.includes(e.status);
  const fees = e.net_fee !== undefined;
  const paidPct = fees && Number(e.net_fee) > 0 ? (Number(e.paid) / Number(e.net_fee)) * 100 : 0;

  return (
    <section className="rounded-xl p-4 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold">{e.course.name}</h2>
          <p className="text-[13px] text-muted">
            {e.batch ? <Link href={`/academy/batches/${e.batch.id}`} className="hover:underline">{e.batch.code}</Link> : "No batch yet"}
            {e.batch && <Badge tone={BATCH_STATUS[e.batch.status]?.tone ?? "neutral"} className="ml-1.5">{BATCH_STATUS[e.batch.status]?.label}</Badge>}
            {" · "}enrolled {fmtShortDate(e.enrolled_on)}{e.owner && ` by ${e.owner.full_name}`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge tone={st?.tone ?? "neutral"}>{st?.label ?? e.status}</Badge>
          {e.can_collect && open && <Button size="sm" variant="primary" onClick={() => setDialog("pay")}>Record payment</Button>}
          {(canEdit || e.can_collect) && (
            <Menu>
              <MenuTrigger asChild><Button size="icon" variant="ghost" aria-label="More"><DotsThreeIcon /></Button></MenuTrigger>
              <MenuContent>
                {canEdit && open && <MenuItem onSelect={() => setDialog("allocate")}>{e.batch ? "Move to another batch…" : "Allocate a batch…"}</MenuItem>}
                {canEdit && open && fees && <MenuItem onSelect={() => setDialog("discount")}>Request discount…</MenuItem>}
                {e.can_collect && Number(e.paid) > 0 && <MenuItem onSelect={() => setDialog("refund")}>Request refund…</MenuItem>}
                {canEdit && e.status === "IN_TRAINING" && <MenuItem onSelect={() => setDialog("complete")}>Mark course completed</MenuItem>}
                {canEdit && e.status === "COMPLETED" && !e.certificate && <MenuItem onSelect={() => act.mutate({ path: "certificate" })}>Issue certificate</MenuItem>}
                {canEdit && open && <><MenuSeparator /><MenuItem danger onSelect={() => setDialog("drop")}>Drop out…</MenuItem></>}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-[14px] sm:grid-cols-4">
        <div><p className="text-[12px] text-muted">Attendance</p><p className="tabular">{e.attendance_rate === null ? "—" : `${e.attendance_rate}%`}</p></div>
        <div><p className="text-[12px] text-muted">Score</p><p className="tabular">{e.final_score ?? e.current_score ?? "—"}{(e.final_score ?? e.current_score) && <span className="text-[12px] text-muted"> / pass {e.course.pass_percentage}</span>}</p></div>
        {fees && <div><p className="text-[12px] text-muted">Net fee</p><p className="tabular">{formatINR(e.net_fee, { decimals: 0 })}{Number(e.discount) > 0 && <span className="text-[12px] text-muted"> (−{formatINR(e.discount, { decimals: 0 })})</span>}</p></div>}
        {fees && <div><p className="text-[12px] text-muted">Balance</p><p className={Number(e.balance) > 0 ? "font-medium text-warning tabular" : "tabular"}>{formatINR(e.balance, { decimals: 0 })}</p></div>}
      </div>
      {fees && <Progress value={paidPct} tone="good" className="mt-3" />}
      {e.discount_status === "PENDING" && <Callout tone="yellow" className="mt-3">Discount of {formatINR(e.requested_discount ?? 0, { decimals: 0 })} is waiting for approval.</Callout>}
      {e.certificate && (
        <Callout tone="green" icon={<CertificateIcon />} className="mt-3">
          Certificate <span className="font-mono">{e.certificate.number}</span>{e.certificate.grade && ` · grade ${e.certificate.grade}`} · issued {fmtShortDate(e.certificate.issued_on)}
          <span className="mt-1 flex gap-3 text-[13px]">
            <a href={downloadUrl(`/academy/certificates/${e.certificate.id}/pdf`)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2"><FileArrowDownIcon className="size-4" /> PDF</a>
            <Link href={`/verify/${e.certificate.verification_code}`} target="_blank" className="underline underline-offset-2">Public verification</Link>
          </span>
        </Callout>
      )}

      {fees && (e.installments?.length ?? 0) > 0 && (
        <>
          <h3 className="mt-5 mb-1 text-[13px] font-semibold text-muted">Instalments</h3>
          <Table>
            <thead><tr><Th>#</Th><Th>Due</Th><Th align="right">Amount</Th><Th align="right">Paid</Th><Th>Status</Th></tr></thead>
            <tbody>
              {e.installments!.map((i) => (
                <Tr key={i.id}>
                  <Td className="text-muted tabular">{i.number}</Td>
                  <Td>{fmtShortDate(i.due_date)}</Td>
                  <Td align="right" className="tabular">{formatINR(i.amount, { decimals: 0 })}</Td>
                  <Td align="right" className="tabular">{formatINR(i.paid_amount, { decimals: 0 })}</Td>
                  <Td><Badge tone={INSTALLMENT_STATUS[i.status]?.tone ?? "neutral"}>{INSTALLMENT_STATUS[i.status]?.label ?? i.status}</Badge></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
      {fees && (e.payments?.length ?? 0) > 0 && (
        <>
          <h3 className="mt-5 mb-1 text-[13px] font-semibold text-muted">Payments</h3>
          <Table hide={{ sm: [4] }}>
            <thead><tr><Th>Receipt</Th><Th>Date</Th><Th align="right">Amount</Th><Th>Mode</Th></tr></thead>
            <tbody>
              {e.payments!.map((p) => (
                <Tr key={p.id}>
                  <Td className="font-mono text-[13px]">{p.receipt_no}</Td>
                  <Td>{fmtShortDate(p.paid_on)}</Td>
                  <Td align="right" className="tabular">{formatINR(p.amount, { decimals: 0 })}</Td>
                  <Td className="text-muted">{PAY_MODE[p.mode] ?? p.mode}{p.reference && ` · ${p.reference}`}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
      {fees && (e.refunds?.length ?? 0) > 0 && (
        <>
          <h3 className="mt-5 mb-1 text-[13px] font-semibold text-muted">Refunds</h3>
          <ul className="flex flex-col gap-1 text-[14px]">
            {e.refunds!.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span className="tabular">{formatINR(r.amount, { decimals: 0 })}</span>
                <Badge tone={r.status === "PAID" ? "green" : r.status === "REJECTED" ? "red" : r.status === "APPROVED" ? "blue" : "amber"}>{r.status === "REQUESTED" ? "Awaiting approval" : r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                <span className="text-muted">{r.reason}</span>
                {r.status === "APPROVED" && e.can_collect && <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: `refunds/${r.id}/pay`, body: { mode: "BANK" } })}>Mark paid out</Button>}
              </li>
            ))}
          </ul>
        </>
      )}

      <PaymentDialog enrolment={e} open={dialog === "pay"} onOpenChange={(o) => !o && setDialog(null)} />
      <MoneyRequestDialog kind="discount" enrolment={e} open={dialog === "discount"} onOpenChange={(o) => !o && setDialog(null)} />
      <MoneyRequestDialog kind="refund" enrolment={e} open={dialog === "refund"} onOpenChange={(o) => !o && setDialog(null)} />
      <AllocateDialog e={e} open={dialog === "allocate"} onOpenChange={(o) => !o && setDialog(null)} onSave={(batch_id) => act.mutate({ path: "allocate", body: { batch_id } })} saving={act.isPending} />
      <ConfirmDialog open={dialog === "complete"} onOpenChange={(o) => !o && setDialog(null)} title="Mark the course completed?" description="Their final score and attendance are recorded. You can then issue the certificate."
        confirmLabel="Complete" loading={act.isPending} onConfirm={() => act.mutate({ path: "complete" })} />
      <ConfirmDialog open={dialog === "drop"} onOpenChange={(o) => !o && setDialog(null)} title="Drop out of this course?" description="Unpaid instalments are waived. Refunds are requested separately."
        noteLabel="Reason" noteRequired danger confirmLabel="Drop out" loading={act.isPending} onConfirm={(reason) => act.mutate({ path: "drop", body: { reason } })} />
    </section>
  );
}

function AllocateDialog({ e, open, onOpenChange, onSave, saving }: { e: Enrolment; open: boolean; onOpenChange: (o: boolean) => void; onSave: (id: number | null) => void; saving: boolean }) {
  const [batch, setBatch] = useState("");
  const list = useQuery({ queryKey: ["batches", "open", String(e.course.id)], queryFn: () => api.get<Paginated<Batch>>("/academy/batches", { course: e.course.id, status: "PLANNED,ONGOING", page_size: 100 }), enabled: open });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={e.batch ? "Move to another batch" : "Allocate a batch"}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={saving} missing={!batch && "Choose a batch"} onClick={() => onSave(Number(batch))}>Save</Button></>}>
      <Field label="Batch" required>
        <Select value={batch} onChange={(ev) => setBatch(ev.target.value)}>
          <option value="">Choose…</option>
          {(list.data?.results ?? []).filter((b) => b.id !== e.batch?.id).map((b) => <option key={b.id} value={b.id} disabled={b.enrolled >= b.capacity}>{b.code} · starts {fmtShortDate(b.start_date)} · {b.enrolled}/{b.capacity}{b.enrolled >= b.capacity ? " (full)" : ""}</option>)}
        </Select>
      </Field>
    </Dialog>
  );
}
