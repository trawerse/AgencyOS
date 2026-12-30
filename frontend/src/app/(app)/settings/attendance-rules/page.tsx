"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClockIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, isoDate } from "@/lib/format";
import type { Employee } from "@/lib/hr";
import type { Paginated } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Section } from "@/features/settings/section";
import { errorsOf, type Errors } from "@/features/it/common";

interface Rules {
  starts_on: string | null; in_by: string; out_by: string; out_by_female: string; late: "HALF_DAY" | "LATE"; early: "HALF_DAY" | "ABSENT" | "NONE";
  late_half_after: number; half_day_by: string; half_day_min: number;
  no_punch_out: "ABSENT" | "HALF_DAY" | "NONE"; overtime_after: number;
}
const KEY = ["attendance-rules"];

export default function AttendanceRulesPage() {
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<Rules>("/attendance/rules") });
  if (q.isError) return <EmptyState icon={<ClockIcon />} title="Couldn't load the attendance rules" description={errorMessage(q.error)} />;
  if (!q.data) return <Skeleton className="h-60" />;
  return (
    <div className="flex flex-col gap-10">
      <RulesForm key={JSON.stringify(q.data)} rules={q.data} />
      <Genders />
    </div>
  );
}

function RulesForm({ rules }: { rules: Rules }) {
  const qc = useQueryClient();
  const [f, setF] = useState(rules);
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof Rules) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => api.put<Rules>("/attendance/rules", {
      ...f, overtime_after: Number(f.overtime_after), late_half_after: Number(f.late_half_after), half_day_min: Number(f.half_day_min),
    }),
    meta: { form: true },
    onSuccess: (r) => { toast.success("Attendance rules saved"); setErrors({}); qc.setQueryData(KEY, r); qc.invalidateQueries({ queryKey: ["attendance"] }); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const on = f.starts_on !== null;
  return (
    <Section title="Working day" description="For everyone on the default shift. Other shifts keep their own hours (HR → Shifts)."
      action={<Button variant="primary" size="sm" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <Callout icon={<ClockIcon />} className="mb-4">
        <p>{rules.starts_on ? `These rules are on for days from ${fmtDate(rules.starts_on, "d MMMM yyyy")}.` : "These rules are off. Until they're on, only the shift's own late time counts."}</p>
        <p className="mt-1 text-[13px] text-muted">Payroll takes half a day&apos;s pay for a half day and a full day&apos;s pay for an absent day. Saving works out days from the start date again, except days HR has corrected.</p>
      </Callout>
      <label className="mb-4 flex items-center gap-2 text-[14px]"><Checkbox checked={on} onChange={(e) => setF({ ...f, starts_on: e.target.checked ? (rules.starts_on ?? isoDate(new Date())) : null })} /> Use these rules</label>
      <div className="grid gap-3 sm:grid-cols-2">
        {on && <Field label="Start from" error={errors.starts_on}><Input type="date" required value={f.starts_on ?? ""} onChange={(e) => e.target.value && setF({ ...f, starts_on: e.target.value })} /></Field>}
        <Field label="Check in by" error={errors.in_by} hint="A minute later is late"><Input type="time" value={f.in_by} onChange={set("in_by")} /></Field>
        <Field label="Check out from: women" error={errors.out_by_female}><Input type="time" value={f.out_by_female} onChange={set("out_by_female")} /></Field>
        <Field label="Check out from: men and everyone else" error={errors.out_by}><Input type="time" value={f.out_by} onChange={set("out_by")} /></Field>
        <Field label="Late, with no pay cut, for up to (minutes)" error={errors.late_half_after} hint="Also covers the queue at the machine"><Input type="number" min={0} max={240} value={f.late_half_after} onChange={set("late_half_after")} /></Field>
        <Field label="Later than that" error={errors.late}><Select value={f.late} onChange={set("late")}><option value="HALF_DAY">Half day, if they stay to the end</option><option value="LATE">Mark late only</option></Select></Field>
        <Field label="Last check-in for a half day" error={errors.half_day_by} hint="Anyone whose first scan is later is absent"><Input type="time" value={f.half_day_by} onChange={set("half_day_by")} /></Field>
        <Field label="Came on time but left early" error={errors.early} hint="Decided once their check-out time has passed, so lunch scans don't count"><Select value={f.early} onChange={set("early")}><option value="HALF_DAY">Half day</option><option value="ABSENT">Absent</option><option value="NONE">Show the minutes only</option></Select></Field>
        <Field label="Leaving early needs at least (minutes worked)" error={errors.half_day_min} hint="Less than this is absent. 240 = 4 hours"><Input type="number" min={0} max={720} value={f.half_day_min} onChange={set("half_day_min")} /></Field>
        <Field label="No check-out by the end of the day" error={errors.no_punch_out} hint="Applies to late and half days too"><Select value={f.no_punch_out} onChange={set("no_punch_out")}><option value="ABSENT">Absent</option><option value="HALF_DAY">Half day</option><option value="NONE">Do nothing</option></Select></Field>
        <Field label="Overtime counts after (minutes)" error={errors.overtime_after} hint="Shown and totalled, not paid automatically"><Input type="number" min={0} max={480} value={f.overtime_after} onChange={set("overtime_after")} /></Field>
      </div>
      {errors.form && <p className="mt-3 text-[12px] text-danger-fg">{errors.form}</p>}
    </Section>
  );
}

function Genders() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const key = ["hr-employees", "genders"];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Paginated<Employee>>("/hr/employees", { page_size: 500 }) });
  const save = useMutation({
    mutationFn: ({ id, gender }: { id: number; gender: string }) => api.patch<Employee>(`/hr/employees/${id}`, { gender }),
    onSuccess: () => { toast.success("Saved"); qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["attendance"] }); },
  });
  const people = q.data?.results ?? [];
  const missing = people.filter((e) => !e.gender).length;
  const shown = people.filter((e) => e.person.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Section title="Male or female" description={missing ? `Decides each person's check-out time. ${missing} not set: they use the men's time.` : "Decides each person's check-out time."}
      action={<Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people" aria-label="Search people" className="h-7 w-52" />}>
      {q.isError ? <EmptyState title="Couldn't load people" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-40" /> : shown.length === 0 ? <EmptyState title="Nobody matches" /> : (
        <Table>
          <thead><tr><Th>Person</Th><Th>Shift</Th><Th>Gender</Th></tr></thead>
          <tbody>{shown.map((e) => (
            <Tr key={e.id}>
              <Td className="font-medium">{e.person.name}</Td>
              <Td className="text-muted">{e.shift?.name ?? "—"}</Td>
              <Td><Select aria-label={`Gender of ${e.person.name}`} className="w-36" value={e.gender} disabled={!e.can_edit || (save.isPending && save.variables.id === e.person.id)} onChange={(x) => save.mutate({ id: e.person.id, gender: x.target.value })}>
                <option value="">Not set</option><option>Male</option><option>Female</option><option>Other</option>
              </Select></Td>
            </Tr>
          ))}</tbody>
        </Table>
      )}
    </Section>
  );
}
