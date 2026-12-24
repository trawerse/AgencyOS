"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import {
  ADMISSION_STATUS, EDU_QUALIFICATION, INSTITUTION_KIND, LEVEL, type Admission, type AdmissionStatus, type Institution,
  type Program, type ServiceFee, type Student,
} from "@/lib/admissions";
import { PAY_MODE } from "@/lib/recruitment";
import type { Paginated } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { errorsOf, type Errors } from "@/features/it/common";

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const FormError = ({ errors, known }: { errors: Errors; known: string[] }) => {
  const other = Object.entries(errors).filter(([k]) => k !== "detail" && !known.includes(k));
  const msg = other.length ? other.map(([, v]) => v).join(" ") : Object.keys(errors).length === 1 ? errors.detail : "";
  return msg ? <p className="mt-3 text-[13px] text-danger-fg">{msg}</p> : null;
};
type Change = React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;

// ------------------------------------------------------------------ students
export function StudentDialog({ open, onOpenChange, student, lead, departmentId }: {
  open: boolean; onOpenChange: (o: boolean) => void; student?: Student; lead?: { id: number; name: string }; departmentId?: number;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const s0 = student;
  const [f, setF] = useState({
    name: "", phone: "", email: "", level_sought: s0?.level_sought ?? "UG", preferred_countries: s0?.preferred_countries.join(", ") ?? "",
    preferred_fields: s0?.preferred_fields.join(", ") ?? "", target_intake: s0?.target_intake ?? "", budget: s0?.budget ?? "",
    highest_qualification: s0?.highest_qualification ?? "CLASS_12", academic_score: s0?.academic_score ?? "", graduation_year: s0?.graduation_year ? String(s0.graduation_year) : "",
    english_test: s0?.english_test ?? "", english_score: s0?.english_score ?? "", entrance_exam: s0?.entrance_exam ?? "", entrance_score: s0?.entrance_score ?? "",
    guardian_name: s0?.guardian_name ?? "", guardian_phone: s0?.guardian_phone ?? "", next_follow_up_on: s0?.next_follow_up_on ?? "", notes: s0?.notes ?? "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof typeof f) => (e: Change) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const { name, phone, email, ...rest } = f;
      const body: Record<string, unknown> = {
        ...rest, preferred_countries: list(f.preferred_countries), preferred_fields: list(f.preferred_fields), budget: f.budget || null,
        graduation_year: f.graduation_year ? Number(f.graduation_year) : null, next_follow_up_on: f.next_follow_up_on || null,
      };
      if (s0) return api.patch<Student>(`/admissions/students/${s0.id}`, { ...body, version: s0.version });
      return api.post<Student>("/admissions/students", { ...body, department_id: departmentId, ...(lead ? { lead_id: lead.id } : { name, phone, email }) });
    },
    meta: { form: true },
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ["students"] });
      qc.setQueryData(["student", s.id], s);
      onOpenChange(false);
      if (!s0) { toast.success(`${s.contact.name} registered as ${s.code}`); router.push(`/admissions/students/${s.id}`); } else toast.success("Profile saved");
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={s0 ? `Edit ${s0.contact.name}` : lead ? `Register ${lead.name} as a student` : "Register a student"}
      description={s0 ? undefined : "The division's document checklist is added automatically."}
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{s0 ? "Save" : "Register"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!s0 && !lead && <>
          <Field label="Full name" required error={errors.name}><Input autoFocus value={f.name} onChange={set("name")} /></Field>
          <Field label="Phone" error={errors.phone}><Input value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Email" error={errors.email} className="sm:col-span-2"><Input type="email" value={f.email} onChange={set("email")} /></Field>
        </>}
        <Field label="Level sought"><Select value={f.level_sought} onChange={set("level_sought")}>{Object.entries(LEVEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Target intake" hint="e.g. Sep 2027"><Input value={f.target_intake} onChange={set("target_intake")} /></Field>
        <Field label="Preferred countries" hint="Comma separated"><Input value={f.preferred_countries} onChange={set("preferred_countries")} /></Field>
        <Field label="Courses of interest" hint="Comma separated"><Input value={f.preferred_fields} onChange={set("preferred_fields")} /></Field>
        <Field label="Highest qualification"><Select value={f.highest_qualification} onChange={set("highest_qualification")}>{Object.entries(EDU_QUALIFICATION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Score" hint="e.g. 82% or CGPA 8.1"><Input value={f.academic_score} onChange={set("academic_score")} /></Field>
        <Field label="English test"><Input value={f.english_test} onChange={set("english_test")} placeholder="IELTS, TOEFL, PTE" /></Field>
        <Field label="English score"><Input value={f.english_score} onChange={set("english_score")} /></Field>
        <Field label="Entrance exam"><Input value={f.entrance_exam} onChange={set("entrance_exam")} placeholder="NEET, JEE, CAT, GRE…" /></Field>
        <Field label="Entrance score"><Input value={f.entrance_score} onChange={set("entrance_score")} /></Field>
        <Field label="Budget (₹)" error={errors.budget}><Input type="number" min="0" value={f.budget} onChange={set("budget")} /></Field>
        <Field label="Next follow-up"><Input type="date" value={f.next_follow_up_on} onChange={set("next_follow_up_on")} /></Field>
        <Field label="Parent / guardian"><Input value={f.guardian_name} onChange={set("guardian_name")} /></Field>
        <Field label="Guardian phone"><Input value={f.guardian_phone} onChange={set("guardian_phone")} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
      </div>
      <FormError errors={errors} known={["name", "phone", "email", "budget"]} />
    </Dialog>
  );
}

export function SessionDialog({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ summary: "", recommendations: "", next_steps: "", mode: "IN_PERSON", duration_minutes: "30", next_follow_up_on: "" });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post(`/admissions/students/${student.id}/sessions`, { ...f, duration_minutes: Number(f.duration_minutes) || 30, next_follow_up_on: f.next_follow_up_on || null }),
    onSuccess: () => { toast.success("Session logged"); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: Change) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Log a counselling session"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Log session</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mode"><Select value={f.mode} onChange={set("mode")}><option value="IN_PERSON">In person</option><option value="VIDEO">Video call</option><option value="PHONE">Phone</option></Select></Field>
        <Field label="Minutes"><Input type="number" min="5" step="5" value={f.duration_minutes} onChange={set("duration_minutes")} /></Field>
        <Field label="What was discussed" required error={errors.summary} className="sm:col-span-2"><Textarea autoFocus rows={3} value={f.summary} onChange={set("summary")} /></Field>
        <Field label="Recommended courses / institutions" className="sm:col-span-2"><Textarea rows={2} value={f.recommendations} onChange={set("recommendations")} /></Field>
        <Field label="Next steps"><Input value={f.next_steps} onChange={set("next_steps")} /></Field>
        <Field label="Follow up on" error={errors.next_follow_up_on}><Input type="date" value={f.next_follow_up_on} onChange={set("next_follow_up_on")} /></Field>
      </div>
      <FormError errors={errors} known={["summary", "next_follow_up_on"]} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ catalogue
export function InstitutionDialog({ open, onOpenChange, institution }: { open: boolean; onOpenChange: (o: boolean) => void; institution?: Institution }) {
  const qc = useQueryClient();
  const i = institution;
  const [f, setF] = useState({
    name: i?.name ?? "", kind: i?.kind ?? "UNIVERSITY", country: i?.country ?? "", city: i?.city ?? "", website: i?.website ?? "",
    is_partner: i?.is_partner ?? false, commission_percent: i?.commission_percent ?? "0", contact_name: i?.contact_name ?? "",
    contact_email: i?.contact_email ?? "", contact_phone: i?.contact_phone ?? "", notes: i?.notes ?? "", is_active: i?.is_active ?? true,
  });
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof typeof f) => (e: Change) => setF({ ...f, [k]: e.target.value });
  const showCommission = !i || i.commission_percent !== undefined;
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { ...f };
      if (!showCommission) delete body.commission_percent;
      return i ? api.patch<Institution>(`/admissions/institutions/${i.id}`, { ...body, version: i.version }) : api.post<Institution>("/admissions/institutions", body);
    },
    meta: { form: true },
    onSuccess: (x) => { qc.invalidateQueries({ queryKey: ["institutions"] }); toast.success(i ? "Saved" : `${x.name} added`); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={i ? `Edit ${i.name}` : "Add an institution"}
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required error={errors.name} className="sm:col-span-2"><Input autoFocus value={f.name} onChange={set("name")} /></Field>
        <Field label="Type"><Select value={f.kind} onChange={set("kind")}>{Object.entries(INSTITUTION_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Website" error={errors.website}><Input value={f.website} onChange={set("website")} placeholder="https://" /></Field>
        <Field label="Country" required error={errors.country}><Input value={f.country} onChange={set("country")} /></Field>
        <Field label="City"><Input value={f.city} onChange={set("city")} /></Field>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.is_partner} onChange={(e) => setF({ ...f, is_partner: e.target.checked })} /> Partner (representation agreement)</label>
        {showCommission && <Field label="Commission %" error={errors.commission_percent}><Input type="number" min="0" step="0.5" value={f.commission_percent} onChange={set("commission_percent")} /></Field>}
        <Field label="Admissions contact"><Input value={f.contact_name} onChange={set("contact_name")} /></Field>
        <Field label="Contact email" error={errors.contact_email}><Input type="email" value={f.contact_email} onChange={set("contact_email")} /></Field>
        {i && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Accepting applications</label>}
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
      </div>
      <FormError errors={errors} known={["name", "website", "country", "commission_percent", "contact_email"]} />
    </Dialog>
  );
}

export function ProgramDialog({ institution, program, onClose }: { institution: Institution; program?: Program; onClose: () => void }) {
  const qc = useQueryClient();
  const p = program;
  const [f, setF] = useState({
    name: p?.name ?? "", level: p?.level ?? "PG", discipline: p?.discipline ?? "", duration_months: String(p?.duration_months ?? 12),
    intakes: p?.intakes.join(", ") ?? "", tuition_fee: p?.tuition_fee ?? "", currency: p?.currency ?? (institution.country.toLowerCase() === "india" ? "INR" : ""),
    application_fee: p?.application_fee ?? "", english_requirement: p?.english_requirement ?? "", entry_requirements: p?.entry_requirements ?? "", is_active: p?.is_active ?? true,
  });
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof typeof f) => (e: Change) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, institution_id: institution.id, duration_months: Number(f.duration_months) || 12, intakes: list(f.intakes), tuition_fee: f.tuition_fee || null, application_fee: f.application_fee || null };
      return p ? api.patch<Program>(`/admissions/programs/${p.id}`, body) : api.post<Program>("/admissions/programs", body);
    },
    meta: { form: true },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["programs"] }); qc.invalidateQueries({ queryKey: ["institutions"] }); toast.success("Programme saved"); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="lg" title={p ? `Edit ${p.name}` : `New programme at ${institution.name}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Programme" required error={errors.name} className="sm:col-span-2"><Input autoFocus value={f.name} onChange={set("name")} /></Field>
        <Field label="Level"><Select value={f.level} onChange={set("level")}>{Object.entries(LEVEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Discipline"><Input value={f.discipline} onChange={set("discipline")} /></Field>
        <Field label="Intakes" hint="e.g. Sep 2027, Jan 2028" error={errors.intakes}><Input value={f.intakes} onChange={set("intakes")} /></Field>
        <Field label="Duration (months)"><Input type="number" min="1" value={f.duration_months} onChange={set("duration_months")} /></Field>
        <Field label="Tuition per year" error={errors.tuition_fee}><Input type="number" min="0" value={f.tuition_fee} onChange={set("tuition_fee")} /></Field>
        <Field label="Currency"><Input value={f.currency} maxLength={3} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></Field>
        <Field label="Application fee"><Input type="number" min="0" value={f.application_fee} onChange={set("application_fee")} /></Field>
        <Field label="English requirement"><Input value={f.english_requirement} onChange={set("english_requirement")} placeholder="IELTS 6.5 (no band < 6)" /></Field>
        <Field label="Entry requirements" className="sm:col-span-2"><Textarea rows={2} value={f.entry_requirements} onChange={set("entry_requirements")} /></Field>
        {p && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Open for applications</label>}
      </div>
      <FormError errors={errors} known={["name", "intakes", "tuition_fee"]} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ applications
export function ApplyDialog({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: () => void }) {
  const programs = useQuery({ queryKey: ["programs", "pick", student.department?.id], queryFn: () => api.get<Paginated<Program>>("/admissions/programs", { active: "1", department: student.department?.id, page_size: 200 }) });
  const [pid, setPid] = useState("");
  const [intake, setIntake] = useState(student.target_intake);
  const [errors, setErrors] = useState<Errors>({});
  const program = programs.data?.results.find((p) => String(p.id) === pid);
  const m = useMutation({
    mutationFn: () => api.post<Admission>("/admissions/applications", { applicant_id: student.id, program_id: Number(pid), intake }),
    onSuccess: () => { toast.success("Application added"); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Apply for ${student.contact.name}`} size="md" description="Country-specific documents are added to the checklist."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" missing={[!pid && "Choose a programme", !intake.trim() && "Enter an intake"]} loading={m.isPending} onClick={() => m.mutate()}>Add application</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Programme" required error={errors.program_id}>
          <Select value={pid} onChange={(e) => { setPid(e.target.value); const p = programs.data?.results.find((x) => String(x.id) === e.target.value); if (p?.intakes.length && !p.intakes.includes(intake)) setIntake(p.intakes[0]); }}>
            <option value="">Choose…</option>
            {(programs.data?.results ?? []).map((p) => <option key={p.id} value={p.id}>{p.institution.name} — {p.name} ({LEVEL[p.level] ?? p.level}, {p.institution.country})</option>)}
          </Select>
        </Field>
        <Field label="Intake" required error={errors.intake}>
          {program?.intakes.length ? <Select value={intake} onChange={(e) => setIntake(e.target.value)}>{program.intakes.map((x) => <option key={x}>{x}</option>)}</Select> : <Input value={intake} onChange={(e) => setIntake(e.target.value)} placeholder="Sep 2027" />}
        </Field>
        {program && <p className="text-[13px] text-muted">{program.tuition_fee ? `${program.currency} ${Number(program.tuition_fee).toLocaleString("en-IN")} a year · ` : ""}{program.english_requirement}</p>}
      </div>
      <FormError errors={errors} known={["program_id", "intake"]} />
    </Dialog>
  );
}

/** Move an admission application on; asks for what each step needs (conditions, deposit…). */
export function AdmissionMoveDialog({ app, to, onClose, onDone }: { app: Admission; to: AdmissionStatus; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Record<string, string>>({ fee_currency: app.program.currency });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<Admission>(`/admissions/applications/${app.id}/status`, { status: to, ...f }),
    onSuccess: () => { toast.success(ADMISSION_STATUS[to].label); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const input = (k: string, label: string, type = "text", required = false) => <Field label={label} required={required} error={errors[k]}><Input type={type} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="sm" title={`${app.institution.name}: ${ADMISSION_STATUS[to].label.toLowerCase()}`} description={`${app.applicant.name} · ${app.program.name}, ${app.intake}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={["REJECTED", "WITHDRAWN"].includes(to) ? "danger" : "primary"} loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="flex flex-col gap-3">
        {to === "SUBMITTED" && <>{input("reference", "Application reference")}{input("submitted_on", "Applied on", "date")}</>}
        {(to === "CONDITIONAL_OFFER" || to === "OFFER") && <>{input("offer_on", "Offer date", "date")}{input("offer_expires_on", "Accept by", "date")}</>}
        {to === "CONDITIONAL_OFFER" && <Field label="Conditions" required error={errors.offer_conditions}><Textarea rows={3} value={f.offer_conditions ?? ""} onChange={(e) => setF({ ...f, offer_conditions: e.target.value })} /></Field>}
        {to === "ACCEPTED" && input("accepted_on", "Accepted on", "date")}
        {to === "FEE_PAID" && <>{input("fee_amount", "Deposit / fee paid to the institution", "number", true)}{input("fee_currency", "Currency")}{input("fee_paid_on", "Paid on", "date")}</>}
        {to === "CONFIRMED" && <p className="text-[14px] text-muted">Other open applications are withdrawn.{app.applicant.destination === "ABROAD" && " Needs an approved student visa for this country."}</p>}
        {["REJECTED", "WITHDRAWN", "DEFERRED"].includes(to) && <Field label="Why?" required error={errors.note}><Textarea rows={2} value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>}
      </div>
      <FormError errors={errors} known={["reference", "submitted_on", "offer_on", "offer_expires_on", "offer_conditions", "accepted_on", "fee_amount", "fee_paid_on", "note"]} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ fees
export function ServiceFeeDialog({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ description: student.destination === "ABROAD" ? "Study abroad service package" : "Admission counselling package", amount: "", due_on: "" });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<ServiceFee>(`/admissions/students/${student.id}/fees`, { ...f, due_on: f.due_on || null }),
    onSuccess: () => { toast.success("Fee added"); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Add a service fee" size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Add</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="For" required error={errors.description}><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Amount (₹)" required error={errors.amount}><Input type="number" min="0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Due on"><Input type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></Field>
      </div>
      <FormError errors={errors} known={["description", "amount"]} />
    </Dialog>
  );
}

export function PayServiceFeeDialog({ fee, onClose, onDone }: { fee: ServiceFee; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ amount: fee.balance ?? "", mode: "UPI", reference: "", paid_on: "" });
  const [key] = useState(() => crypto.randomUUID());
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<ServiceFee>(`/admissions/fees/${fee.id}/pay`, { ...f, paid_on: f.paid_on || null }, { idempotencyKey: key }),
    onSuccess: (x) => { toast.success(x.status === "PAID" ? "Paid in full" : "Part payment recorded"); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record payment" description={`${fee.description} · ${fee.applicant.name}`} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Record payment</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Amount (₹)" hint={fee.balance ? `Balance ₹${Number(fee.balance).toLocaleString("en-IN")}` : undefined} error={errors.amount}><Input type="number" min="0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Mode" error={errors.mode}><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{Object.entries(PAY_MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Paid on" error={errors.paid_on}><Input type="date" value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></Field>
      </div>
      <FormError errors={errors} known={["amount", "mode", "paid_on"]} />
    </Dialog>
  );
}
