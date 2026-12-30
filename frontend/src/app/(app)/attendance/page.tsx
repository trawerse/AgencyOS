"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, format, startOfMonth, endOfMonth, addMonths } from "date-fns";
import {
  CalendarCheckIcon, CaretLeftIcon, CaretRightIcon, LaptopIcon, PencilSimpleIcon, PlusIcon, SignInIcon, SignOutIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { fmtDate, fmtMinutes, fmtTime, isoDate, toDate } from "@/lib/format";
import { ATTENDANCE_STATUS, LEAVE_TYPE } from "@/lib/meta";
import { hasPermission, useMe } from "@/lib/session";
import type { AttendanceRecord, AttendanceStatus, LeaveType, Paginated, User } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, StatCard } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyState, FilterSelect, PageHeader, Segmented, Skeleton, ViewBar } from "@/components/ui/misc";
import { SortTh, Table, Td, Th, Tr } from "@/components/ui/table";
import { useCheckInOut, useTodayAttendance } from "@/components/shell/check-in";
import { PersonLog } from "@/features/attendance/person-log";
import { UserFormDialog } from "@/features/people/user-form";

export default function AttendancePage() {
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const canTeam = me.capabilities.view_team_attendance;
  const view = canTeam && params.get("view") !== "mine" ? "team" : "mine";
  return (
    <div>
      <PageHeader icon={<CalendarCheckIcon />} title="Attendance" description={view === "team" ? "Who's in, who's late and who's away." : "Your check-ins and working hours."}>
        {canTeam && (
          <ViewBar views={<Segmented value={view} onChange={(v) => router.replace(`${pathname}?view=${v}`, { scroll: false })}
            options={[{ value: "mine", label: "My attendance" }, { value: "team", label: hasPermission(me, "attendance.view", "all") ? "Everyone" : "My team" }]} />} />
        )}
      </PageHeader>
      <div key={view} className="animate-fade">{view === "team" ? <TeamBoard /> : <Mine />}</div>
    </div>
  );
}

function Mine() {
  const today = useTodayAttendance();
  const { checkIn, checkOut } = useCheckInOut();
  const [month, setMonth] = useState(startOfMonth(new Date()));
  const q = useQuery({
    queryKey: ["attendance", "mine", isoDate(month)],
    queryFn: () => api.get<Paginated<AttendanceRecord>>("/attendance", { date_from: isoDate(month), date_to: isoDate(endOfMonth(month)), page_size: 62 }),
  });
  const rows = q.data?.results ?? [];
  const worked = rows.reduce((s, r) => s + r.worked_minutes, 0);
  const late = rows.filter((r) => r.status === "LATE" || r.late_minutes > 0).length;
  const remote = rows.filter((r) => r.mode === "REMOTE").length;
  const r = today.data?.record;

  return (
    <div className="flex flex-col gap-8">
      <Callout icon={<CalendarCheckIcon />}>
       <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_14rem]">
          <p className="text-[12px] text-muted">{format(new Date(), "EEEE, d MMMM")}</p>
          {!today.data ? <Skeleton className="mt-1 h-6 w-40" /> : today.data.on_leave ? (
            <p className="font-semibold">You&apos;re on leave today</p>
          ) : !r ? (
            <p className="font-semibold">Not checked in <span className="font-normal text-muted">· workday starts {fmtTime(today.data.workday_start)}</span></p>
          ) : (
            <p className="font-semibold tabular">
              {fmtTime(r.check_in)} {r.check_out ? `– ${fmtTime(r.check_out)}` : <span className="text-[14px] font-normal text-muted">· checked in</span>}
              <Badge tone={ATTENDANCE_STATUS[r.status].tone} className="ml-2 align-middle">{ATTENDANCE_STATUS[r.status].label}</Badge>
            </p>
          )}
        </div>
        {today.data && !today.data.on_leave && (!r ? (
          <div className="flex gap-2">
            <Button variant="primary" size="sm" loading={checkIn.isPending && checkIn.variables === "OFFICE"} onClick={() => checkIn.mutate("OFFICE")}><SignInIcon /> Check in · Office</Button>
            <Button size="sm" className="bg-background" loading={checkIn.isPending && checkIn.variables === "REMOTE"} onClick={() => checkIn.mutate("REMOTE")}><LaptopIcon /> Remote</Button>
          </div>
        ) : !r.check_out && <Button size="sm" className="bg-background" loading={checkOut.isPending} onClick={() => checkOut.mutate()}><SignOutIcon /> Check out</Button>)}
       </div>
      </Callout>

      <div className="-mb-4 flex items-center gap-1">
        <h2 className="mr-1 text-[20px] font-semibold">{format(month, "MMMM yyyy")}</h2>
        <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><CaretLeftIcon /></Button>
        <Button variant="ghost" size="icon" aria-label="Next month" disabled={month >= startOfMonth(new Date())} onClick={() => setMonth(addMonths(month, 1))}><CaretRightIcon /></Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard hue="green" label="Days present" value={rows.length} />
        <StatCard hue="blue" label="Hours at work" value={fmtMinutes(worked)} />
        <StatCard hue="orange" label="Late arrivals" value={late} tone={late ? "warn" : "default"} />
        <StatCard hue="purple" label="Remote days" value={remote} />
      </div>

      <div>
        {q.isLoading ? <Skeleton className="h-40" /> : rows.length === 0 ? <EmptyState title="No attendance recorded this month" /> : (
          <Table hide={{ sm: [4, 5, 6], md: [8, 9] }}>
            <thead><tr><Th>Date</Th><Th>Check in</Th><Th>Check out</Th><Th align="right">Worked</Th><Th align="right">Late</Th><Th align="right">Overtime</Th><Th>Status</Th><Th>Mode</Th><Th>Note</Th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <Tr key={a.id}>
                  <Td className="whitespace-nowrap font-medium">{fmtDate(a.date, "EEE, d MMM")}</Td>
                  <Td className="tabular">{fmtTime(a.check_in)}</Td>
                  <Td className="tabular">{fmtTime(a.check_out)}</Td>
                  <Td align="right">{a.worked_minutes ? fmtMinutes(a.worked_minutes) : "—"}</Td>
                  <Td align="right">{a.late_minutes ? fmtMinutes(a.late_minutes) : "—"}</Td>
                  <Td align="right">{a.overtime_minutes ? fmtMinutes(a.overtime_minutes) : "—"}</Td>
                  <Td><Badge tone={ATTENDANCE_STATUS[a.status].tone}>{ATTENDANCE_STATUS[a.status].label}</Badge></Td>
                  <Td className="text-muted">{a.source === "DEVICE" ? "Biometric" : a.mode === "REMOTE" ? "Remote" : "Office"}</Td>
                  <Td className="max-w-56 truncate text-muted">{a.note || (a.edited_by ? `Corrected by ${a.edited_by.full_name}` : "")}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
    </div>
  );
}

interface BoardRow { user: { id: number; full_name: string; initials: string; job_title: string; department: string | null }; state: AttendanceStatus | "NOT_IN"; record: AttendanceRecord | null; leave_type: LeaveType | null; missing: "IN" | "OUT" | null }
interface Board { date: string; summary: { present: number; late: number; on_leave: number; not_in: number; remote: number }; rows: BoardRow[] }

const here = (r: BoardRow) => r.state !== "ON_LEAVE" && r.state !== "ABSENT" && !!r.record;
const isLate = (r: BoardRow) => here(r) && (r.state === "LATE" || r.record!.late_minutes > 0);

/** Present, Late, Remote, On leave and Not in match the totals in the cards above the list. */
const FILTERS: { value: string; label: string; test: (r: BoardRow) => boolean }[] = [
  { value: "present", label: "Present", test: (r) => here(r) && !isLate(r) },
  { value: "late", label: "Late", test: isLate },
  { value: "half_day", label: "Half day", test: (r) => r.state === "HALF_DAY" },
  { value: "overtime", label: "Overtime", test: (r) => here(r) && r.record!.overtime_minutes > 0 },
  { value: "no_out", label: "Not punched out", test: (r) => here(r) && !!r.record!.check_in && !r.record!.check_out },
  { value: "missing", label: "Check scans", test: (r) => !!r.missing },
  { value: "absent", label: "Absent", test: (r) => r.state === "ABSENT" },
  { value: "remote", label: "Remote", test: (r) => r.state !== "ON_LEAVE" && r.record?.mode === "REMOTE" },
  { value: "on_leave", label: "On leave", test: (r) => r.state === "ON_LEAVE" },
  { value: "not_in", label: "Not in", test: (r) => r.state === "NOT_IN" || r.state === "ABSENT" },
];

const time = (iso?: string | null) => (iso ? toDate(iso).getTime() : null);
/** What each column sorts by. Empty values (null) always go last. */
const SORTS = {
  name: (r: BoardRow) => r.user.full_name,
  department: (r: BoardRow) => r.user.department,
  status: (r: BoardRow) => ATTENDANCE_STATUS[r.state].label,
  in: (r: BoardRow) => time(r.record?.check_in),
  out: (r: BoardRow) => time(r.record?.check_out),
  late: (r: BoardRow) => r.record?.late_minutes || null,
  overtime: (r: BoardRow) => r.record?.overtime_minutes || null,
  worked: (r: BoardRow) => r.record?.worked_minutes || null,
};
type SortKey = keyof typeof SORTS;
type Sort = { key: SortKey; dir: "asc" | "desc" };
const BIGGEST_FIRST: SortKey[] = ["late", "overtime", "worked"];

function sortRows(rows: BoardRow[], sort: Sort | null) {
  if (!sort) return rows;
  const value = SORTS[sort.key];
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sign * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
  });
}

function TeamBoard() {
  const me = useMe();
  const [date, setDate] = useState(isoDate(new Date()));
  const [editing, setEditing] = useState<AttendanceRecord | null>(null);
  const [open, setOpen] = useState<BoardRow["user"] | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [dept, setDept] = useState("");
  const [sort, setSort] = useState<Sort | null>(null);
  const [adding, setAdding] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const person = useQuery({ queryKey: ["user", editId], queryFn: () => api.get<User>(`/users/${editId}`), enabled: editId !== null });
  const q = useQuery({ queryKey: ["attendance", "board", date], queryFn: () => api.get<Board>("/attendance/board", { date }) });
  const s = q.data?.summary;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const all = q.data?.rows ?? [];
  const depts = [...new Set(all.flatMap((r) => r.user.department ?? []))].sort((a, b) => a.localeCompare(b));
  if (dept && dept !== "none" && !depts.includes(dept.slice(2))) depts.push(dept.slice(2));
  // Everyone matching the search and department; the status counts are worked out from these.
  const matching = all.filter((r) => {
    const text = `${r.user.full_name} ${r.user.job_title} ${r.user.department ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w)) && (!dept || (dept === "none" ? !r.user.department : r.user.department === dept.slice(2)));
  });
  const test = FILTERS.find((f) => f.value === status)?.test;
  const rows = sortRows(test ? matching.filter(test) : matching, sort);
  const filtered = !!(status || dept || search.trim());
  const clear = () => { setStatus(""); setDept(""); setSearch(""); };
  // First click sorts, second reverses, third goes back to the usual order.
  const sortBy = (key: SortKey) => setSort((cur) => {
    const first = BIGGEST_FIRST.includes(key) ? "desc" : "asc";
    if (cur?.key !== key) return { key, dir: first };
    return cur.dir === first ? { key, dir: first === "asc" ? "desc" : "asc" } : null;
  });
  const sortProps = (key: SortKey) => ({ dir: sort?.key === key ? sort.dir : null, onSort: () => sortBy(key) });
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="Previous day" onClick={() => setDate(isoDate(addDays(toDate(date), -1)))}><CaretLeftIcon /></Button>
        <Input type="date" value={date} max={isoDate(new Date())} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40 h-7" />
        <Button variant="ghost" size="icon" aria-label="Next day" disabled={date >= isoDate(new Date())} onClick={() => setDate(isoDate(addDays(toDate(date), 1)))}><CaretRightIcon /></Button>
        <Button variant="ghost" size="sm" onClick={() => setDate(isoDate(new Date()))}>Today</Button>
        <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or department" aria-label="Search people" className="ml-auto h-7 w-64" />
        {hasPermission(me, "people.create") && <Button variant="primary" size="sm" onClick={() => setAdding(true)}><PlusIcon /> Add employee</Button>}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1">
        <StatCard hue="green" label="Present" value={s?.present ?? "–"} tone="good" />
        <StatCard hue="orange" label="Late" value={s?.late ?? "–"} tone={s?.late ? "warn" : "default"} />
        <StatCard hue="purple" label="Remote" value={s?.remote ?? "–"} />
        <StatCard hue="blue" label="On leave" value={s?.on_leave ?? "–"} />
        <StatCard hue="gray" label="Not in" value={s?.not_in ?? "–"} />
      </div>
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-1">
          <FilterSelect label="Status" value={status} onChange={setStatus}>
            <option value="">All statuses ({matching.length})</option>
            {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label} ({matching.filter(f.test).length})</option>)}
          </FilterSelect>
          <FilterSelect label="Department" value={dept} onChange={setDept}>
            <option value="">All departments</option>
            {depts.map((d) => <option key={d} value={`d:${d}`}>{d}</option>)}
            <option value="none">No department</option>
          </FilterSelect>
          {filtered && <Button variant="ghost" size="sm" onClick={clear}>Clear filters</Button>}
          {q.data && <span className="ml-auto text-[12px] text-muted tabular" aria-live="polite">{filtered ? `${rows.length} of ${all.length} people` : `${all.length} people`}</span>}
        </div>
        {!q.data ? <Skeleton className="h-60" /> : rows.length === 0 ? <EmptyState title="Nobody matches" description="Try another filter, name or department." /> : (
          <Table hide={{ sm: [7, 8], md: [3, 9, 10], xl: [3] }}>
            <thead><tr><Th>No.</Th><SortTh {...sortProps("name")}>Person</SortTh><SortTh {...sortProps("department")}>Department</SortTh><SortTh {...sortProps("status")}>Status</SortTh><SortTh {...sortProps("in")}>In</SortTh><SortTh {...sortProps("out")}>Out</SortTh><SortTh align="right" {...sortProps("late")}>Late</SortTh><SortTh align="right" {...sortProps("overtime")}>Overtime</SortTh><SortTh align="right" {...sortProps("worked")}>Worked</SortTh><Th>Mode</Th>{me.capabilities.edit_attendance && <Th />}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <Tr key={r.user.id}>
                  <Td className="text-muted tabular">{i + 1}</Td>
                  <Td><button type="button" onClick={() => setOpen(r.user)} aria-label={`Show the attendance log for ${r.user.full_name}`} className="group flex items-center gap-2 text-left whitespace-nowrap"><Avatar user={r.user} size="sm" /><span className="font-medium group-hover:underline">{r.user.full_name}</span><span className="hidden text-[12px] text-muted xl:inline">{r.user.job_title}</span></button></Td>
                  <Td className="text-muted">{r.user.department ?? "—"}</Td>
                  <Td><Badge tone={ATTENDANCE_STATUS[r.state].tone}>{r.state === "ON_LEAVE" && r.leave_type ? `${LEAVE_TYPE[r.leave_type]} leave` : ATTENDANCE_STATUS[r.state].label}</Badge>{r.missing && <span className="ml-1.5 text-[12px] whitespace-nowrap text-muted">{r.missing === "IN" ? "Missed check-in?" : "No check-out"}</span>}</Td>
                  <Td className="tabular">{fmtTime(r.record?.check_in)}</Td>
                  <Td className="tabular">{fmtTime(r.record?.check_out)}</Td>
                  <Td align="right">{r.record?.late_minutes ? fmtMinutes(r.record.late_minutes) : "—"}</Td>
                  <Td align="right">{r.record?.overtime_minutes ? fmtMinutes(r.record.overtime_minutes) : "—"}</Td>
                  <Td align="right">{r.record?.worked_minutes ? fmtMinutes(r.record.worked_minutes) : "—"}</Td>
                  <Td className="text-muted">{r.record ? (r.record.source === "DEVICE" ? "Biometric" : r.record.mode === "REMOTE" ? "Remote" : "Office") : "—"}</Td>
                  {me.capabilities.edit_attendance && (
                    <Td align="right">{r.record && <Button variant="ghost" size="icon-sm" aria-label="Correct attendance" onClick={() => setEditing(r.record)}><PencilSimpleIcon /></Button>}</Td>
                  )}
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
      {open && <PersonLog key={open.id} person={open} date={date} onClose={() => setOpen(null)}
        onEdit={hasPermission(me, "people.edit") ? () => { setEditId(open.id); setOpen(null); } : undefined} />}
      <UserFormDialog open={adding} onOpenChange={setAdding} />
      <UserFormDialog open={editId !== null && !!person.data} onOpenChange={(o) => !o && setEditId(null)} user={person.data} />
      <CorrectionDialog record={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function toLocalInput(iso: string | null) {
  return iso ? format(toDate(iso), "HH:mm") : "";
}

function CorrectionDialog({ record, onClose }: { record: AttendanceRecord | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ in: "", out: "", status: "PRESENT", note: "" });
  const [error, setError] = useState<string | null>(null);
  const [lastId, setLastId] = useState<number | null>(null);
  if (record && record.id !== lastId) {
    setLastId(record.id);
    setF({ in: toLocalInput(record.check_in), out: toLocalInput(record.check_out), status: record.status, note: "" });
    setError(null);
  }
  const save = useMutation({
    mutationFn: () => {
      const at = (t: string) => (t ? new Date(`${record!.date}T${t}:00`).toISOString() : null);
      return api.patch(`/attendance/${record!.id}`, { check_in: at(f.in), check_out: at(f.out), status: f.status, note: f.note });
    },
    meta: { form: true },
    onSuccess: () => { toast.success("Attendance corrected"); qc.invalidateQueries({ queryKey: ["attendance"] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? (Object.values(e.fieldErrors)[0]?.[0] ?? e.message) : "Failed"),
  });
  return (
    <Dialog open={!!record} onOpenChange={(o) => !o && onClose()} title="Correct attendance" description={record ? `${record.user.full_name} · ${fmtDate(record.date, "EEE, d MMM")}` : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={!f.note.trim() && "Give a reason for the correction"} onClick={() => save.mutate()}>Save correction</Button></>}>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Check in"><Input type="time" value={f.in} onChange={(e) => setF({ ...f, in: e.target.value })} /></Field>
          <Field label="Check out"><Input type="time" value={f.out} onChange={(e) => setF({ ...f, out: e.target.value })} /></Field>
        </div>
        <Field label="Status">
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            {(["PRESENT", "LATE", "HALF_DAY", "ABSENT"] as const).map((s) => <option key={s} value={s}>{ATTENDANCE_STATUS[s].label}</option>)}
          </Select>
        </Field>
        <Field label="Reason for correction" required hint="Visible to the employee and recorded in the audit log">
          <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Forgot to check out" />
        </Field>
        {error && <p className="text-[12px] text-danger-fg">{error}</p>}
      </div>
    </Dialog>
  );
}
