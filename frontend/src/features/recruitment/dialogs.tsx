"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import {
  FEE_BASIS, FEE_KIND, PAY_MODE, QUALIFICATION, type Application, type Candidate, type CandidateFee, type Employer,
  type FeePolicy, type MatchResult, type Named, type Requirement, type Vacancy,
} from "@/lib/recruitment";
import type { Paginated } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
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

export function useSkills() {
  return useQuery({ queryKey: ["recruitment", "skills"], queryFn: () => api.get<Named[]>("/recruitment/skills"), staleTime: 60_000 });
}
export function useCategories() {
  return useQuery({ queryKey: ["recruitment", "categories"], queryFn: () => api.get<(Named & { is_active: boolean })[]>("/recruitment/categories"), staleTime: 60_000 });
}

/** Pick skills from the shared list; type a new one to add it. */
function SkillPicker({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const qc = useQueryClient();
  const skills = useSkills();
  const [adding, setAdding] = useState("");
  const add = useMutation({
    mutationFn: (name: string) => api.post<Named>("/recruitment/skills", { name }),
    onSuccess: (s) => { qc.invalidateQueries({ queryKey: ["recruitment", "skills"] }); onChange([...new Set([...value, s.id])]); setAdding(""); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  return (
    <div>
      <div className="flex flex-wrap gap-1">
        {(skills.data ?? []).map((s) => {
          const on = value.includes(s.id);
          return (
            <button key={s.id} type="button" onClick={() => onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id])}
              className={on ? "rounded-md bg-primary-soft px-2 py-0.5 text-[13px] text-primary" : "rounded-md px-2 py-0.5 text-[13px] text-muted shadow-[inset_0_0_0_1px_var(--border)] hover:bg-hover"}>
              {s.name}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1">
        <Input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="New skill" className="h-7 max-w-48" onKeyDown={(e) => { if (e.key === "Enter" && adding.trim()) { e.preventDefault(); add.mutate(adding.trim()); } }} />
        <Button size="sm" variant="ghost" disabled={!adding.trim()} loading={add.isPending} onClick={() => add.mutate(adding.trim())}>Add</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ candidates
type CandidateForm = {
  name: string; phone: string; email: string; headline: string; current_title: string; current_employer: string;
  experience_years: string; highest_qualification: string; preferred_locations: string; languages: string;
  expected_salary: string; current_salary: string; notice_period_days: string; skill_ids: number[]; category_ids: number[];
  next_follow_up_on: string; notes: string; share_consent: boolean;
};
const blank: CandidateForm = {
  name: "", phone: "", email: "", headline: "", current_title: "", current_employer: "", experience_years: "0",
  highest_qualification: "GRADUATE", preferred_locations: "", languages: "", expected_salary: "", current_salary: "",
  notice_period_days: "0", skill_ids: [], category_ids: [], next_follow_up_on: "", notes: "", share_consent: false,
};

/** Register a candidate (new details, or from a lead), or edit one. */
export function CandidateDialog({ open, onOpenChange, candidate, lead, departmentId }: {
  open: boolean; onOpenChange: (o: boolean) => void; candidate?: Candidate; lead?: { id: number; name: string }; departmentId?: number;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const cats = useCategories();
  const [f, setF] = useState<CandidateForm>(() => candidate ? {
    ...blank, headline: candidate.headline, current_title: candidate.current_title, current_employer: candidate.current_employer,
    experience_years: candidate.experience_years, highest_qualification: candidate.highest_qualification,
    preferred_locations: candidate.preferred_locations.join(", "), languages: candidate.languages.join(", "),
    expected_salary: candidate.expected_salary ?? "", current_salary: candidate.current_salary ?? "",
    notice_period_days: String(candidate.notice_period_days), skill_ids: candidate.skills.map((s) => s.id),
    category_ids: candidate.categories.map((c) => c.id), next_follow_up_on: candidate.next_follow_up_on ?? "", notes: candidate.notes,
  } : blank);
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof CandidateForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        headline: f.headline, current_title: f.current_title, current_employer: f.current_employer,
        experience_years: f.experience_years || "0", highest_qualification: f.highest_qualification,
        preferred_locations: list(f.preferred_locations), languages: list(f.languages),
        expected_salary: f.expected_salary || null, current_salary: f.current_salary || null,
        notice_period_days: Number(f.notice_period_days) || 0, skill_ids: f.skill_ids, category_ids: f.category_ids,
        next_follow_up_on: f.next_follow_up_on || null, notes: f.notes,
      };
      if (candidate) return api.patch<Candidate>(`/recruitment/candidates/${candidate.id}`, { ...body, version: candidate.version });
      return api.post<Candidate>("/recruitment/candidates", {
        ...body, share_consent: f.share_consent, department_id: departmentId,
        ...(lead ? { lead_id: lead.id } : { name: f.name, phone: f.phone, email: f.email }),
      });
    },
    meta: { form: true },
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["candidates"] });
      qc.setQueryData(["candidate", c.id], c);
      onOpenChange(false);
      if (!candidate) { toast.success(`${c.contact.name} registered as ${c.code}`); router.push(`/recruitment/candidates/${c.id}`); }
      else toast.success("Profile saved");
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const known = ["name", "phone", "email", "headline", "experience_years", "expected_salary", "current_salary", "contact_id", "lead_id", "department_id"];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg"
      title={candidate ? `Edit ${candidate.contact.name}` : lead ? `Register ${lead.name} as a candidate` : "Register a candidate"}
      description={candidate ? undefined : "The division's document checklist is added automatically."}
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{candidate ? "Save" : "Register"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!candidate && !lead && <>
          <Field label="Full name" required error={errors.name}><Input autoFocus value={f.name} onChange={set("name")} /></Field>
          <Field label="Phone" error={errors.phone}><Input value={f.phone} onChange={set("phone")} placeholder="+91 98…" /></Field>
          <Field label="Email" error={errors.email} className="sm:col-span-2"><Input type="email" value={f.email} onChange={set("email")} /></Field>
        </>}
        <Field label="Headline" error={errors.headline} className="sm:col-span-2" hint="e.g. Electrician · 6 years in the Gulf"><Input value={f.headline} onChange={set("headline")} /></Field>
        <Field label="Current title"><Input value={f.current_title} onChange={set("current_title")} /></Field>
        <Field label="Current employer"><Input value={f.current_employer} onChange={set("current_employer")} /></Field>
        <Field label="Experience (years)" error={errors.experience_years}><Input type="number" min="0" step="0.5" value={f.experience_years} onChange={set("experience_years")} /></Field>
        <Field label="Highest qualification"><Select value={f.highest_qualification} onChange={set("highest_qualification")}>{Object.entries(QUALIFICATION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Preferred locations" hint="Cities or countries, comma separated"><Input value={f.preferred_locations} onChange={set("preferred_locations")} /></Field>
        <Field label="Languages" hint="Comma separated"><Input value={f.languages} onChange={set("languages")} /></Field>
        <Field label="Current salary (yearly)" error={errors.current_salary}><Input type="number" min="0" value={f.current_salary} onChange={set("current_salary")} /></Field>
        <Field label="Expected salary (yearly)" error={errors.expected_salary}><Input type="number" min="0" value={f.expected_salary} onChange={set("expected_salary")} /></Field>
        <Field label="Notice period (days)"><Input type="number" min="0" value={f.notice_period_days} onChange={set("notice_period_days")} /></Field>
        <Field label="Next follow-up"><Input type="date" value={f.next_follow_up_on} onChange={set("next_follow_up_on")} /></Field>
        <div className="sm:col-span-2">
          <p className="mb-1 text-[12px] text-muted">Job categories</p>
          <div className="flex flex-wrap gap-1">
            {(cats.data ?? []).filter((c) => c.is_active).map((c) => {
              const on = f.category_ids.includes(c.id);
              return <button key={c.id} type="button" onClick={() => setF({ ...f, category_ids: on ? f.category_ids.filter((x) => x !== c.id) : [...f.category_ids, c.id] })}
                className={on ? "rounded-md bg-primary-soft px-2 py-0.5 text-[13px] text-primary" : "rounded-md px-2 py-0.5 text-[13px] text-muted shadow-[inset_0_0_0_1px_var(--border)] hover:bg-hover"}>{c.name}</button>;
            })}
          </div>
        </div>
        <div className="sm:col-span-2"><p className="mb-1 text-[12px] text-muted">Skills</p><SkillPicker value={f.skill_ids} onChange={(ids) => setF({ ...f, skill_ids: ids })} /></div>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
        {!candidate && <label className="flex items-center gap-2 text-[14px] sm:col-span-2"><input type="checkbox" checked={f.share_consent} onChange={(e) => setF({ ...f, share_consent: e.target.checked })} /> The candidate agrees to share their profile with employers</label>}
      </div>
      <FormError errors={errors} known={known} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ employers
export function EmployerDialog({ open, onOpenChange, employer, departmentId }: { open: boolean; onOpenChange: (o: boolean) => void; employer?: Employer; departmentId?: number }) {
  const qc = useQueryClient();
  const e0 = employer;
  const [f, setF] = useState({
    name: e0?.name ?? "", industry: e0?.industry ?? "", country: e0?.country ?? "India", city: e0?.city ?? "", website: e0?.website ?? "",
    contact_name: e0?.contact_name ?? "", contact_email: e0?.contact_email ?? "", contact_phone: e0?.contact_phone ?? "",
    fee_basis: e0?.fee_basis ?? "PERCENT", fee_value: e0?.fee_value ?? "8.33", replacement_days: String(e0?.replacement_days ?? 90),
    payment_terms_days: String(e0?.payment_terms_days ?? 30), notes: e0?.notes ?? "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const feeVisible = !e0 || e0.fee_basis !== undefined;
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { ...f, replacement_days: Number(f.replacement_days) || 0, payment_terms_days: Number(f.payment_terms_days) || 0 };
      if (!feeVisible) { delete body.fee_basis; delete body.fee_value; }
      return e0 ? api.patch<Employer>(`/recruitment/employers/${e0.id}`, { ...body, version: e0.version })
        : api.post<Employer>("/recruitment/employers", { ...body, department_id: departmentId });
    },
    meta: { form: true },
    onSuccess: (e) => { qc.invalidateQueries({ queryKey: ["employers"] }); toast.success(e0 ? "Employer saved" : `${e.name} added`); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={e0 ? `Edit ${e0.name}` : "Add an employer"}
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Company name" required error={errors.name} className="sm:col-span-2"><Input autoFocus value={f.name} onChange={set("name")} /></Field>
        <Field label="Industry"><Input value={f.industry} onChange={set("industry")} /></Field>
        <Field label="Website" error={errors.website}><Input value={f.website} onChange={set("website")} placeholder="https://" /></Field>
        <Field label="Country"><Input value={f.country} onChange={set("country")} /></Field>
        <Field label="City"><Input value={f.city} onChange={set("city")} /></Field>
        <Field label="HR contact"><Input value={f.contact_name} onChange={set("contact_name")} /></Field>
        <Field label="Contact email" error={errors.contact_email}><Input type="email" value={f.contact_email} onChange={set("contact_email")} /></Field>
        <Field label="Contact phone"><Input value={f.contact_phone} onChange={set("contact_phone")} /></Field>
        <Field label="Free replacement (days)" hint="If the hire leaves in this time"><Input type="number" min="0" value={f.replacement_days} onChange={set("replacement_days")} /></Field>
        {feeVisible && <>
          <Field label="Placement fee" error={errors.fee_basis}><Select value={f.fee_basis} onChange={set("fee_basis")}>{Object.entries(FEE_BASIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          {f.fee_basis !== "NONE" && <Field label={f.fee_basis === "PERCENT" ? "Percent" : "Amount (₹)"} error={errors.fee_value}><Input type="number" min="0" step="0.01" value={f.fee_value} onChange={set("fee_value")} /></Field>}
        </>}
        <Field label="Payment terms (days)"><Input type="number" min="0" value={f.payment_terms_days} onChange={set("payment_terms_days")} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
      </div>
      <FormError errors={errors} known={["name", "website", "contact_email", "fee_basis", "fee_value"]} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ vacancies
export function VacancyDialog({ open, onOpenChange, vacancy }: { open: boolean; onOpenChange: (o: boolean) => void; vacancy?: Vacancy }) {
  const qc = useQueryClient();
  const router = useRouter();
  const cats = useCategories();
  const skills = useSkills();
  const employers = useQuery({ queryKey: ["employers", "pick"], queryFn: () => api.get<Paginated<Employer>>("/recruitment/employers", { page_size: 200 }), enabled: open && !vacancy });
  const v = vacancy;
  const [f, setF] = useState({
    employer_id: v ? String(v.employer_id) : "", title: v?.title ?? "", category_id: v?.category_id ? String(v.category_id) : "",
    location: v?.location ?? "", country: v?.country ?? "India", openings: String(v?.openings ?? 1), employment_type: v?.employment_type ?? "FULL_TIME",
    experience_min: v?.experience_min ?? "0", experience_max: v?.experience_max ?? "", qualification_min: v?.qualification_min ?? "",
    salary_min: v?.salary_min ?? "", salary_max: v?.salary_max ?? "", salary_currency: v?.salary_currency ?? "INR",
    salary_period: v?.salary_period ?? "YEAR", benefits: v?.benefits ?? "", description: v?.description ?? "", closes_on: v?.closes_on ?? "",
  });
  const [reqs, setReqs] = useState<Requirement[]>(v?.requirements ?? []);
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: (draft: boolean) => {
      const body = {
        ...f, draft, employer_id: Number(f.employer_id) || null, category_id: f.category_id ? Number(f.category_id) : null, openings: Number(f.openings) || 1,
        experience_max: f.experience_max || null, salary_min: f.salary_min || null, salary_max: f.salary_max || null, closes_on: f.closes_on || null,
        requirements: reqs.map((r) => ({ kind: r.kind, skill_id: r.skill_id, value: r.value, is_mandatory: r.is_mandatory, weight: r.weight })),
      };
      return v ? api.patch<Vacancy>(`/recruitment/vacancies/${v.id}`, { ...body, version: v.version }) : api.post<Vacancy>("/recruitment/vacancies", body);
    },
    meta: { form: true },
    onSuccess: (x) => {
      qc.invalidateQueries({ queryKey: ["vacancies"] });
      qc.setQueryData(["vacancy", x.id], x);
      onOpenChange(false);
      if (!v) { toast.success(`${x.code} created`); router.push(`/recruitment/vacancies/${x.id}`); } else toast.success("Vacancy saved");
    },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={v ? `Edit ${v.code}` : "New vacancy"}
      footer={<>
        <Button onClick={() => onOpenChange(false)}>Cancel</Button>
        {!v && <Button loading={save.isPending && save.variables} onClick={() => save.mutate(true)}>Save as draft</Button>}
        <Button variant="primary" loading={save.isPending && !save.variables} onClick={() => save.mutate(false)}>{v ? "Save" : "Open vacancy"}</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!v && (
          <Field label="Employer" required error={errors.employer_id} className="sm:col-span-2">
            <Select value={f.employer_id} onChange={set("employer_id")}>
              <option value="">Choose…</option>
              {(employers.data?.results ?? []).filter((e) => e.status !== "INACTIVE").map((e) => <option key={e.id} value={e.id}>{e.name}{e.city ? ` · ${e.city}` : ""}{e.department ? ` (${e.department.code})` : ""}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Job title" required error={errors.title} className="sm:col-span-2"><Input value={f.title} onChange={set("title")} /></Field>
        <Field label="Category"><Select value={f.category_id} onChange={set("category_id")}><option value="">—</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Openings" error={errors.openings}><Input type="number" min="1" value={f.openings} onChange={set("openings")} /></Field>
        <Field label="City"><Input value={f.location} onChange={set("location")} /></Field>
        <Field label="Country"><Input value={f.country} onChange={set("country")} /></Field>
        <Field label="Experience from (years)" error={errors.experience_min}><Input type="number" min="0" step="0.5" value={f.experience_min} onChange={set("experience_min")} /></Field>
        <Field label="Experience to (years)" error={errors.experience_max}><Input type="number" min="0" step="0.5" value={f.experience_max} onChange={set("experience_max")} /></Field>
        <Field label="Minimum qualification"><Select value={f.qualification_min} onChange={set("qualification_min")}><option value="">Any</option>{Object.entries(QUALIFICATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Closes on"><Input type="date" value={f.closes_on} onChange={set("closes_on")} /></Field>
        <Field label="Salary from" error={errors.salary_min}><Input type="number" min="0" value={f.salary_min} onChange={set("salary_min")} /></Field>
        <Field label="Salary to" error={errors.salary_max}><Input type="number" min="0" value={f.salary_max} onChange={set("salary_max")} /></Field>
        <Field label="Currency"><Input value={f.salary_currency} maxLength={3} onChange={(e) => setF({ ...f, salary_currency: e.target.value.toUpperCase() })} /></Field>
        <Field label="Per"><Select value={f.salary_period} onChange={set("salary_period")}><option value="YEAR">Year</option><option value="MONTH">Month</option></Select></Field>
        <Field label="Benefits" className="sm:col-span-2" hint="Accommodation, food, air ticket, insurance"><Input value={f.benefits} onChange={set("benefits")} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea rows={3} value={f.description} onChange={set("description")} /></Field>
        <div className="sm:col-span-2">
          <p className="mb-1 text-[12px] text-muted">Skills required (used for matching)</p>
          {reqs.map((r, i) => (
            <div key={i} className="mb-1 flex flex-wrap items-center gap-2 text-[14px]">
              <span className="min-w-32">{r.kind === "SKILL" ? skills.data?.find((s) => s.id === r.skill_id)?.name ?? r.label : r.value}</span>
              <label className="flex items-center gap-1 text-[13px] text-muted"><input type="checkbox" checked={r.is_mandatory} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, is_mandatory: e.target.checked } : x)))} /> must have</label>
              <Select className="h-7 w-28" value={r.weight} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))}>{[1, 2, 3, 4, 5].map((w) => <option key={w} value={w}>weight {w}</option>)}</Select>
              <Button size="sm" variant="ghost" onClick={() => setReqs(reqs.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <Select className="mt-1 h-7 max-w-64" value="" onChange={(e) => e.target.value && setReqs([...reqs, { kind: "SKILL", skill_id: Number(e.target.value), value: "", is_mandatory: false, weight: 3 }])}>
            <option value="">Add a skill…</option>
            {(skills.data ?? []).filter((s) => !reqs.some((r) => r.skill_id === s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
      </div>
      <FormError errors={errors} known={["employer_id", "title", "openings", "experience_min", "experience_max", "salary_min", "salary_max"]} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ shortlisting
/** Put a candidate forward for a vacancy. Shows the match; a shortfall needs a reason. */
export function ShortlistDialog({ candidate, vacancy, match, onClose, onDone }: {
  candidate: { id: number; name: string }; vacancy: { id: number; title: string }; match: MatchResult; onClose: () => void; onDone: (a: Application) => void;
}) {
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<Application>("/recruitment/applications", { candidate_id: candidate.id, vacancy_id: vacancy.id, override_reason: reason }),
    onSuccess: (a) => { toast.success(`${candidate.name} shortlisted`); onDone(a); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Shortlist ${candidate.name}`} description={`For ${vacancy.title}`} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} missing={match.missing.length > 0 && !reason.trim() && "Say why you're putting them forward anyway"} onClick={() => m.mutate()}>Shortlist</Button></>}>
      <MatchBreakdown match={match} />
      {match.missing.length > 0 && (
        <Field label="Why put them forward anyway?" required error={errors.override_reason} className="mt-3">
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      <FormError errors={errors} known={["override_reason"]} />
    </Dialog>
  );
}

export function MatchBreakdown({ match }: { match: MatchResult }) {
  return (
    <div>
      <p className="mb-2 text-[14px]"><span className="text-[20px] font-semibold tabular">{match.score}%</span> <span className="text-muted">match</span>{!match.eligible && <Badge tone="red" className="ml-2">Misses a must-have</Badge>}</p>
      <ul className="flex flex-col gap-1 text-[13px]">
        {match.criteria.map((c) => (
          <li key={c.key} className="flex items-baseline gap-2">
            <span className={c.met ? "text-success" : c.mandatory ? "text-danger-fg" : "text-subtle"}>{c.met ? "✓" : "✗"}</span>
            <span className="min-w-0 flex-1">{c.label}{c.mandatory && <span className="text-subtle"> · must have</span>}</span>
            {c.detail && <span className="truncate text-muted">{c.detail}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ pipeline steps
export function InterviewDialog({ app, onClose, onDone }: { app: Application; onClose: () => void; onDone: (a: Application) => void }) {
  const [f, setF] = useState({ scheduled_at: "", duration_minutes: "60", title: "", mode: "VIDEO", location: "", interviewer: "" });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<Application>(`/recruitment/applications/${app.id}/interviews`, { ...f, duration_minutes: Number(f.duration_minutes) || 60 }),
    onSuccess: (a) => { toast.success("Interview scheduled"); onDone(a); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Schedule an interview" description={`${app.candidate.name} · ${app.vacancy.title}, ${app.vacancy.employer.name}`} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Schedule</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="When" required error={errors.scheduled_at} className="sm:col-span-2"><Input type="datetime-local" value={f.scheduled_at} onChange={set("scheduled_at")} /></Field>
        <Field label="Round" hint="e.g. Technical round"><Input value={f.title} onChange={set("title")} /></Field>
        <Field label="Minutes"><Input type="number" min="15" step="15" value={f.duration_minutes} onChange={set("duration_minutes")} /></Field>
        <Field label="Mode"><Select value={f.mode} onChange={set("mode")}><option value="VIDEO">Video call</option><option value="IN_PERSON">In person</option><option value="PHONE">Phone</option></Select></Field>
        <Field label="Interviewer"><Input value={f.interviewer} onChange={set("interviewer")} /></Field>
        <Field label="Where / link" className="sm:col-span-2"><Input value={f.location} onChange={set("location")} /></Field>
      </div>
      <FormError errors={errors} known={["scheduled_at"]} />
    </Dialog>
  );
}

export function OfferDialog({ app, salaryCurrency, onClose, onDone }: { app: Application; salaryCurrency: string; onClose: () => void; onDone: (a: Application) => void }) {
  const [f, setF] = useState({ salary: "", salary_currency: salaryCurrency, salary_period: "YEAR", position: app.vacancy.title, offered_on: "", respond_by: "", joining_date: "" });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<Application>(`/recruitment/applications/${app.id}/offer`, { ...f, offered_on: f.offered_on || null, respond_by: f.respond_by || null, joining_date: f.joining_date || null }),
    onSuccess: (a) => { toast.success("Offer recorded"); onDone(a); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record the offer" description={`${app.candidate.name} · ${app.vacancy.employer.name}`} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Save offer</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Position" className="sm:col-span-2"><Input value={f.position} onChange={set("position")} /></Field>
        <Field label="Salary" required error={errors.salary}><Input type="number" min="0" value={f.salary} onChange={set("salary")} /></Field>
        <Field label="Currency / per"><div className="flex gap-1"><Input value={f.salary_currency} maxLength={3} onChange={(e) => setF({ ...f, salary_currency: e.target.value.toUpperCase() })} /><Select value={f.salary_period} onChange={set("salary_period")}><option value="YEAR">Year</option><option value="MONTH">Month</option></Select></div></Field>
        <Field label="Offered on" error={errors.offered_on}><Input type="date" value={f.offered_on} onChange={set("offered_on")} /></Field>
        <Field label="Reply by"><Input type="date" value={f.respond_by} onChange={set("respond_by")} /></Field>
        <Field label="Joining date" error={errors.joining_date}><Input type="date" value={f.joining_date} onChange={set("joining_date")} /></Field>
      </div>
      <FormError errors={errors} known={["salary", "offered_on", "joining_date"]} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ candidate fees
export function CandidateFeeDialog({ candidate, onClose, onDone }: { candidate: { id: number; name: string }; onClose: () => void; onDone: () => void }) {
  const policy = useQuery({ queryKey: ["recruitment", "fee-policy"], queryFn: () => api.get<FeePolicy>("/recruitment/candidates/fee-policy") });
  const [f, setF] = useState({ kind: "REGISTRATION", description: "", amount: "", due_on: "", acknowledged: false, paid: false, mode: "UPI", reference: "" });
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<CandidateFee>(`/recruitment/candidates/${candidate.id}/fees`, { ...f, due_on: f.due_on || null }),
    onSuccess: (fee) => { toast.success(fee.receipt_number ? `Receipt ${fee.receipt_number}` : "Charge recorded"); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Charge ${candidate.name}`} size="md"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} missing={[!f.amount && "Enter an amount", !!policy.data?.require_acknowledgement && !f.acknowledged && "Confirm the candidate accepted the terms"]} onClick={() => m.mutate()}>Record</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Charge"><Select value={f.kind} onChange={set("kind")}>{Object.entries(FEE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Amount (₹)" required error={errors.amount}><Input type="number" min="0" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Description" className="sm:col-span-2"><Input value={f.description} onChange={set("description")} /></Field>
        <Field label="Due on"><Input type="date" value={f.due_on} onChange={set("due_on")} /></Field>
        <label className="flex items-center gap-2 self-end pb-1.5 text-[14px]"><input type="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /> Paid now</label>
        {f.paid && <>
          <Field label="Mode" error={errors.mode}><Select value={f.mode} onChange={set("mode")}>{Object.entries(PAY_MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Reference"><Input value={f.reference} onChange={set("reference")} /></Field>
        </>}
      </div>
      {policy.data && (
        <div className="mt-4 rounded-md bg-callout px-3 py-2 text-[13px]">
          <p className="whitespace-pre-wrap text-muted">{policy.data.legal_note}</p>
          <label className="mt-2 flex items-start gap-2 text-foreground"><input type="checkbox" aria-required={policy.data.require_acknowledgement} className="mt-0.5" checked={f.acknowledged} onChange={(e) => setF({ ...f, acknowledged: e.target.checked })} /> The candidate has read and accepted these terms in writing.</label>
          {errors.acknowledged && <p className="mt-1 text-danger-fg">{errors.acknowledged}</p>}
        </div>
      )}
      <FormError errors={errors} known={["amount", "mode", "acknowledged"]} />
    </Dialog>
  );
}

export function PayCandidateFeeDialog({ fee, onClose, onDone }: { fee: CandidateFee; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ mode: "UPI", reference: "", paid_on: "" });
  const [key] = useState(() => crypto.randomUUID());
  const [errors, setErrors] = useState<Errors>({});
  const m = useMutation({
    mutationFn: () => api.post<CandidateFee>(`/recruitment/fees/${fee.id}/pay`, { ...f, paid_on: f.paid_on || null }, { idempotencyKey: key }),
    onSuccess: (x) => { toast.success(`Receipt ${x.receipt_number}`); onDone(); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record payment" description={`${FEE_KIND[fee.kind]} · ${fee.candidate.name}${fee.due_on ? ` · due ${fmtDate(fee.due_on)}` : ""}`} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Record payment</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Mode" error={errors.mode}><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{Object.entries(PAY_MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Paid on" error={errors.paid_on}><Input type="date" value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></Field>
      </div>
      <FormError errors={errors} known={["mode", "paid_on"]} />
    </Dialog>
  );
}
