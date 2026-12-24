"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarIcon, ChalkboardTeacherIcon, ClockIcon, GraduationCapIcon, MapPinIcon, PencilSimpleIcon, PlusIcon, UsersIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { BATCH_STATUS, ENROLMENT_STATUS, type Batch, type Enrolment, type Session } from "@/lib/crm";
import { fmtDate, fmtShortDate, formatINR } from "@/lib/format";
import { useOnChange } from "@/lib/hooks";
import { Crumb } from "@/components/shell/crumb";
import { RequireCapability } from "@/components/shell/guard";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyState, Prop, Skeleton, Tabs } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { BatchDialog } from "@/features/academy/catalogue";
import { useRouteParam } from "@/lib/route-param";

type BatchStudent = Enrolment & { student: { id: number; code: string; name: string; phone: string } };
interface Assessment { id: number; title: string; kind: string; max_marks: string; weight: string; due_date: string | null; description: string; graded: number }
const ATT = [["PRESENT", "P", "green"], ["LATE", "L", "amber"], ["ABSENT", "A", "red"], ["EXCUSED", "E", "slate"]] as const;
const KIND: Record<string, string> = { ASSIGNMENT: "Assignment", QUIZ: "Quiz", EXAM: "Examination", PROJECT: "Project" };

export default function BatchPage() {
  const id = useRouteParam();
  return <RequireCapability cap="view_academy"><BatchView id={Number(id)} /></RequireCapability>;
}

function BatchView({ id }: { id: number }) {
  const batch = useQuery({ queryKey: ["batch", id], queryFn: () => api.get<Batch>(`/academy/batches/${id}`) });
  const students = useQuery({ queryKey: ["batch", id, "students"], queryFn: () => api.get<BatchStudent[]>(`/academy/batches/${id}/students`) });
  const [tab, setTab] = useState("students");
  const [editing, setEditing] = useState(false);
  if (batch.isError) return <EmptyState icon={<GraduationCapIcon />} title="Batch not found" description="It may belong to an academy you can't see." />;
  const b = batch.data;
  if (!b) return <Skeleton className="h-96" />;
  const active = (students.data ?? []).filter((s) => !["DROPPED", "CANCELLED"].includes(s.status));

  return (
    <div>
      <Crumb label={b.code} />
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="font-mono text-[13px] text-muted">{b.code}</p>
          <h1 className="mt-1 text-[32px] leading-[1.2] font-bold sm:text-[40px]">{b.name && b.name.toLowerCase().includes(b.course.name.toLowerCase()) ? b.name : <>{b.course.name}{b.name && <span className="text-muted"> · {b.name}</span>}</>}</h1>
        </div>
        {b.can_edit && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><PencilSimpleIcon /> Edit</Button>}
      </header>
      <div className="mt-4 -ml-1.5 grid max-w-3xl sm:grid-cols-2">
        <Prop icon={<GraduationCapIcon />} label="Status"><Badge tone={BATCH_STATUS[b.status].tone}>{BATCH_STATUS[b.status].label}</Badge></Prop>
        <Prop icon={<ChalkboardTeacherIcon />} label="Trainer">{b.trainer ? <span className="flex items-center gap-1.5"><Avatar user={b.trainer} size="xs" />{b.trainer.full_name}</span> : <span className="text-subtle">Not assigned</span>}</Prop>
        <Prop icon={<CalendarIcon />} label="Dates">{fmtShortDate(b.start_date)}{b.end_date && ` – ${fmtShortDate(b.end_date)}`}</Prop>
        <Prop icon={<ClockIcon />} label="Schedule"><span className="capitalize">{b.days.join(", ")}</span>{b.start_time && ` · ${b.start_time.slice(0, 5)}–${b.end_time?.slice(0, 5) ?? ""}`}</Prop>
        <Prop icon={<UsersIcon />} label="Seats">{b.enrolled} of {b.capacity}</Prop>
        <Prop icon={<MapPinIcon />} label="Where">{b.mode.charAt(0) + b.mode.slice(1).toLowerCase()}{b.location && ` · ${b.location}`}</Prop>
      </div>
      <Tabs className="mt-6 mb-4" value={tab} onValueChange={setTab} items={[{ value: "students", label: "Students", count: active.length }, { value: "sessions", label: "Classes & attendance" }, { value: "assessments", label: "Assessments" }]} />
      {tab === "students" && (!students.data ? <Skeleton className="h-48" /> : !students.data.length ? <EmptyState icon={<UsersIcon />} title="No students allocated" /> : (
        <Table hide={{ sm: [2, 5] }}>
          <thead><tr><Th>Student</Th><Th>Phone</Th><Th>Status</Th><Th align="right">Attendance</Th><Th align="right">Score</Th>{students.data[0].balance !== undefined && <Th align="right">Balance</Th>}</tr></thead>
          <tbody>
            {students.data.map((s) => (
              <Tr key={s.id}>
                <Td><Link href={`/academy/students/${s.student.id}`} className="font-medium hover:underline">{s.student.name}</Link><span className="ml-1.5 font-mono text-[12px] text-muted">{s.student.code}</span></Td>
                <Td className="tabular">{s.student.phone}</Td>
                <Td><Badge tone={ENROLMENT_STATUS[s.status]?.tone ?? "neutral"}>{ENROLMENT_STATUS[s.status]?.label ?? s.status}</Badge></Td>
                <Td align="right" className={cn("tabular", s.attendance_rate !== null && s.attendance_rate < 75 && "text-warning")}>{s.attendance_rate === null ? "—" : `${s.attendance_rate}%`}</Td>
                <Td align="right" className="tabular">{s.final_score ?? s.current_score ?? "—"}</Td>
                {s.balance !== undefined && <Td align="right" className={cn("tabular", Number(s.balance) > 0 && "text-warning")}>{formatINR(s.balance, { decimals: 0 })}</Td>}
              </Tr>
            ))}
          </tbody>
        </Table>
      ))}
      {tab === "sessions" && <Sessions batch={b} students={active} />}
      {tab === "assessments" && <Assessments batch={b} students={active} />}
      <BatchDialog academyId={b.academy_id} batch={b} open={editing} onOpenChange={setEditing} />
    </div>
  );
}

function Sessions({ batch, students }: { batch: Batch; students: BatchStudent[] }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["batch", batch.id, "sessions"], queryFn: () => api.get<Session[]>(`/academy/batches/${batch.id}/sessions`) });
  const [marking, setMarking] = useState<Session | null>(null);
  const gen = useMutation({
    mutationFn: () => api.post<{ created: number }>(`/academy/batches/${batch.id}/generate-sessions`),
    onSuccess: (r) => { toast.success(`${r.created} classes added`); qc.invalidateQueries({ queryKey: ["batch", batch.id, "sessions"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const today = format(new Date(), "yyyy-MM-dd");
  if (!list.data) return <Skeleton className="h-48" />;
  return (
    <div>
      {batch.can_edit && <div className="mb-3 flex justify-end"><Button size="sm" variant="ghost" loading={gen.isPending} onClick={() => gen.mutate()}><PlusIcon /> {list.data.length ? "Add missing classes" : "Generate timetable"}</Button></div>}
      {!list.data.length ? <EmptyState icon={<CalendarIcon />} title="No classes scheduled" description="Generate the timetable from the batch's days and dates." /> : (
        <Table hide={{ sm: [3] }}>
          <thead><tr><Th>Date</Th><Th>Topic</Th><Th>Trainer</Th><Th>Attendance</Th></tr></thead>
          <tbody>
            {list.data.map((s) => (
              <Tr key={s.id}>
                <Td className={cn("whitespace-nowrap", s.date === today && "font-medium")}>{fmtDate(s.date, "EEE d MMM")}{s.start_time && <span className="ml-1 text-muted">{s.start_time.slice(0, 5)}</span>}</Td>
                <Td className={s.is_cancelled ? "text-subtle line-through" : ""}>{s.topic || s.module || "—"}</Td>
                <Td className="text-muted">{s.trainer?.full_name ?? ""}</Td>
                <Td>
                  {s.is_cancelled ? <Badge tone="slate">Cancelled</Badge>
                    : s.attendance_taken ? <button type="button" disabled={!batch.can_edit} onClick={() => setMarking(s)} className="text-[13px] tabular hover:underline">{s.present} / {students.length} present</button>
                    : s.date <= today && batch.can_edit ? <Button size="sm" variant="secondary" onClick={() => setMarking(s)}>Take attendance</Button>
                    : <span className="text-[13px] text-subtle">Upcoming</span>}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <AttendanceDialog batchId={batch.id} session={marking} students={students} onOpenChange={(o) => !o && setMarking(null)} />
    </div>
  );
}

function AttendanceDialog({ batchId, session, students, onOpenChange }: { batchId: number; session: Session | null; students: BatchStudent[]; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const existing = useQuery({ queryKey: ["batch", batchId, "marks", session?.id], queryFn: () => api.get<Record<string, string>>(`/academy/batches/${batchId}/sessions/${session!.id}/marks`), enabled: !!session });
  const [marks, setMarks] = useState<Record<string, string>>({});
  useOnChange(session && existing.data ? `${session.id}-${existing.dataUpdatedAt}` : null, () => {
    setMarks(Object.fromEntries(students.map((s) => [String(s.id), existing.data?.[String(s.id)] ?? "PRESENT"])));
  });
  const save = useMutation({
    mutationFn: () => api.post<{ marked: number }>(`/academy/batches/${batchId}/sessions/${session!.id}/attendance`, { marks }),
    onSuccess: (r) => { toast.success(`Attendance saved for ${r.marked}`); qc.invalidateQueries({ queryKey: ["batch", batchId] }); qc.invalidateQueries({ queryKey: ["student"] }); onOpenChange(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={!!session} onOpenChange={onOpenChange} title={session ? `Attendance · ${fmtDate(session.date, "EEE d MMM")}` : ""} size="md"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!existing.data} onClick={() => save.mutate()}>Save</Button></>}>
      {!existing.data ? <Skeleton className="h-40" /> : (
        <ul className="flex flex-col">
          {students.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-b border-border py-1.5 last:border-0">
              <span className="min-w-0 flex-1 truncate text-[14px]">{s.student.name}</span>
              <div className="flex gap-1">
                {ATT.map(([v, l, tone]) => (
                  <button key={v} type="button" title={v.charAt(0) + v.slice(1).toLowerCase()} aria-pressed={marks[String(s.id)] === v} onClick={() => setMarks((m) => ({ ...m, [String(s.id)]: v }))}
                    className="size-7 rounded-md text-[12px] font-medium text-muted shadow-[inset_0_0_0_1px_var(--border)] aria-pressed:shadow-none"
                    style={marks[String(s.id)] === v ? { background: `var(--c-${tone === "amber" ? "yellow" : tone === "slate" ? "gray" : tone}-bg)`, color: `var(--c-${tone === "amber" ? "yellow" : tone === "slate" ? "gray" : tone})` } : undefined}>{l}</button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function Assessments({ batch, students }: { batch: Batch; students: BatchStudent[] }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["batch", batch.id, "assessments"], queryFn: () => api.get<Assessment[]>(`/academy/batches/${batch.id}/assessments`) });
  const [creating, setCreating] = useState(false);
  const [grading, setGrading] = useState<Assessment | null>(null);
  const [f, setF] = useState({ title: "", kind: "ASSIGNMENT", max_marks: "100", weight: "1", due_date: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => api.post(`/academy/batches/${batch.id}/assessments`, { ...f, due_date: f.due_date || null }),
    onSuccess: () => { toast.success("Assessment added"); qc.invalidateQueries({ queryKey: ["batch", batch.id, "assessments"] }); setCreating(false); setF({ title: "", kind: "ASSIGNMENT", max_marks: "100", weight: "1", due_date: "" }); },
    onError: (e) => setErr(e instanceof ApiError && e.body && typeof e.body === "object" ? Object.fromEntries(Object.entries(e.body as Record<string, unknown>).map(([k, v]) => [k, String(v)])) : { detail: errorMessage(e) }),
  });
  if (!list.data) return <Skeleton className="h-48" />;
  return (
    <div>
      {batch.can_edit && <div className="mb-3 flex justify-end"><Button size="sm" variant="ghost" onClick={() => setCreating(true)}><PlusIcon /> New assessment</Button></div>}
      {!list.data.length ? <EmptyState icon={<PencilSimpleIcon />} title="No assessments yet" description="Assignments, quizzes, exams and projects feed the final score." /> : (
        <Table>
          <thead><tr><Th>Assessment</Th><Th>Due</Th><Th align="right">Max</Th><Th align="right">Weight</Th><Th>Graded</Th></tr></thead>
          <tbody>
            {list.data.map((a) => (
              <Tr key={a.id} onClick={batch.can_edit ? () => setGrading(a) : undefined}>
                <Td><span className="font-medium">{a.title}</span><span className="ml-1.5 text-[12px] text-muted">{KIND[a.kind] ?? a.kind}</span></Td>
                <Td className="text-muted">{a.due_date ? fmtShortDate(a.due_date) : "—"}</Td>
                <Td align="right" className="tabular">{Number(a.max_marks)}</Td>
                <Td align="right" className="tabular">{Number(a.weight)}</Td>
                <Td className="tabular">{a.graded} / {students.length}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <Dialog open={creating} onOpenChange={setCreating} title="New assessment"
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" loading={create.isPending} missing={!f.title.trim() && "Enter a title"} onClick={() => create.mutate()}>Add</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" required className="sm:col-span-2" error={err.title}><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Kind"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Due"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
          <Field label="Maximum marks" error={err.max_marks}><Input type="number" min="1" value={f.max_marks} onChange={(e) => setF({ ...f, max_marks: e.target.value })} /></Field>
          <Field label="Weight" hint="Relative weight in the final score" error={err.weight}><Input type="number" min="0" step="0.1" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} /></Field>
        </div>
      </Dialog>
      <ResultsDialog batchId={batch.id} assessment={grading} students={students} onOpenChange={(o) => !o && setGrading(null)} />
    </div>
  );
}

function ResultsDialog({ batchId, assessment, students, onOpenChange }: { batchId: number; assessment: Assessment | null; students: BatchStudent[]; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const path = assessment ? `/academy/batches/${batchId}/assessments/${assessment.id}/results` : "";
  const existing = useQuery({ queryKey: ["batch", batchId, "results", assessment?.id], queryFn: () => api.get<{ enrolment_id: number; marks: string | null; status: string }[]>(path), enabled: !!assessment });
  const [rows, setRows] = useState<Record<string, { marks: string; status: string }>>({});
  useOnChange(assessment && existing.data ? `${assessment.id}-${existing.dataUpdatedAt}` : null, () => {
    const byId = new Map(existing.data!.map((r) => [r.enrolment_id, r]));
    setRows(Object.fromEntries(students.map((s) => [String(s.id), { marks: byId.get(s.id)?.marks ?? "", status: byId.get(s.id)?.status ?? "SUBMITTED" }])));
  });
  const save = useMutation({
    mutationFn: () => api.post(path, { results: Object.entries(rows).filter(([, r]) => r.marks !== "" || r.status !== "SUBMITTED").map(([id, r]) => ({ enrolment_id: Number(id), marks: r.marks === "" ? null : r.marks, status: r.status })) }),
    onSuccess: () => { toast.success("Marks saved"); qc.invalidateQueries({ queryKey: ["batch", batchId] }); qc.invalidateQueries({ queryKey: ["student"] }); onOpenChange(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={!!assessment} onOpenChange={onOpenChange} title={assessment ? `Marks · ${assessment.title}` : ""} description={assessment ? `Out of ${Number(assessment.max_marks)}` : undefined} size="md"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!existing.data} onClick={() => save.mutate()}>Save</Button></>}>
      {!existing.data ? <Skeleton className="h-40" /> : (
        <ul className="flex flex-col">
          {students.map((s) => {
            const r = rows[String(s.id)] ?? { marks: "", status: "SUBMITTED" };
            const set = (patch: Partial<typeof r>) => setRows((m) => ({ ...m, [String(s.id)]: { ...r, ...patch } }));
            return (
              <li key={s.id} className="flex items-center gap-3 border-b border-border py-1.5 last:border-0">
                <span className="min-w-0 flex-1 truncate text-[14px]">{s.student.name}</span>
                <Select value={r.status} onChange={(e) => set({ status: e.target.value })} className="w-36"><option value="SUBMITTED">Submitted</option><option value="MISSING">Not submitted</option><option value="EXEMPT">Exempt</option></Select>
                <Input type="number" min="0" max={assessment ? Number(assessment.max_marks) : undefined} step="0.5" value={r.marks} disabled={r.status !== "SUBMITTED"} onChange={(e) => set({ marks: e.target.value })} className="w-20 text-right" aria-label={`Marks for ${s.student.name}`} />
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
