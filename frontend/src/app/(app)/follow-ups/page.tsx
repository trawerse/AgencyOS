"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { CaretLeftIcon, CaretRightIcon, CheckCircleIcon, ListChecksIcon, PlusIcon, WarningIcon } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { ACTIVITY_KIND, OUTCOME, type Activity } from "@/lib/crm";
import { fmtDate } from "@/lib/format";
import { useDepartments } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import { RequireCapability } from "@/components/shell/guard";
import { Button } from "@/components/ui/button";
import { Progress, StatCard } from "@/components/ui/card";
import { EmptyState, FilterSelect, PageHeader, Skeleton, Tabs, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { CallReport } from "@/features/crm/call-report";
import { CompleteActivityDialog, ScheduleDialog } from "@/features/crm/lead-actions";

interface Planner { date: string; overdue: Activity[]; today: Activity[]; unscheduled: Activity[]; done: Activity[]; counts: Record<string, number> }
interface Report {
  start: string; end: string; due: number; completed: number; completion: number | null;
  people: { owner_id: number; name: string; due: number; completed: number; on_time: number; open_overdue: number; completion: number | null }[];
}

export default function FollowUpsPage() {
  return <RequireCapability cap="view_activities"><FollowUps /></RequireCapability>;
}

function FollowUps() {
  const me = useMe();
  const team = hasPermission(me, "activities.view", "team");
  const [tab, setTab] = useState("day");
  const [scheduling, setScheduling] = useState(false);
  return (
    <div>
      <PageHeader icon={<ListChecksIcon />} title="Follow-ups" description="Your calls, meetings and tasks for the day. Every open lead should always have a next step."
        actions={<Button variant="primary" size="sm" onClick={() => setScheduling(true)}><PlusIcon /> New task</Button>}>
        {team && <Tabs value={tab} onValueChange={setTab} items={[{ value: "day", label: "My day" }, { value: "team", label: "Completion" }, { value: "calls", label: "Calls" }]} />}
      </PageHeader>
      {tab === "day" || !team ? <MyDay /> : tab === "calls" ? <CallReport /> : <Completion />}
      <ScheduleDialog open={scheduling} onOpenChange={setScheduling} />
    </div>
  );
}

function MyDay() {
  const [day, setDay] = useState(() => new Date());
  const iso = format(day, "yyyy-MM-dd");
  const isToday = iso === format(new Date(), "yyyy-MM-dd");
  const [completing, setCompleting] = useState<Activity | null>(null);
  const plan = useQuery({ queryKey: ["planner", iso], queryFn: () => api.get<Planner>("/crm/planner", { date: iso }), placeholderData: (p) => p });
  const p = plan.data;
  const doneCount = Object.values(p?.counts ?? {}).reduce((a, b) => a + b, 0);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-2">
        <Button size="icon" variant="ghost" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}><CaretLeftIcon /></Button>
        <span className="min-w-40 text-center text-[15px] font-medium">{isToday ? "Today" : format(day, "EEE d MMM")}</span>
        <Button size="icon" variant="ghost" aria-label="Next day" onClick={() => setDay(addDays(day, 1))}><CaretRightIcon /></Button>
        {!isToday && <Button size="sm" variant="ghost" onClick={() => setDay(new Date())}>Today</Button>}
        {p && doneCount > 0 && <span className="ml-auto text-[13px] text-muted">{Object.entries(p.counts).map(([k, n]) => `${n} ${ACTIVITY_KIND[k as keyof typeof ACTIVITY_KIND]?.toLowerCase() ?? k}`).join(" · ")} done</span>}
      </div>
      {!p ? <Skeleton className="h-64" /> : (
        <>
          {p.overdue.length > 0 && <Group title="Overdue" tone="red" icon={<WarningIcon />} items={p.overdue} onDone={setCompleting} showDate />}
          <Group title={isToday ? "Due today" : `Due ${format(day, "d MMM")}`} items={p.today} onDone={setCompleting} empty="Nothing scheduled." />
          {p.unscheduled.length > 0 && <Group title="No date set" items={p.unscheduled} onDone={setCompleting} />}
          {p.done.length > 0 && <Group title="Done" items={p.done} done />}
        </>
      )}
      <CompleteActivityDialog activity={completing} open={!!completing} onOpenChange={(o) => !o && setCompleting(null)} />
    </div>
  );
}

function Group({ title, items, onDone, empty, tone, icon, showDate, done }: {
  title: string; items: Activity[]; onDone?: (a: Activity) => void; empty?: string; tone?: "red"; icon?: React.ReactNode; showDate?: boolean; done?: boolean;
}) {
  return (
    <section>
      <h2 className={cn("mb-1 flex items-center gap-1.5 text-[14px] font-semibold [&_svg]:size-4", tone === "red" && "text-danger-fg")}>{icon}{title}<span className="font-normal text-subtle tabular">{items.length || ""}</span></h2>
      {!items.length ? <p className="py-2 text-[14px] text-subtle">{empty}</p> : (
        <ul className="flex flex-col">
          {items.map((a) => (
            <li key={a.id} className="group flex items-center gap-3 border-b border-border py-2 text-[14px] last:border-0">
              {done ? <CheckCircleIcon weight="fill" className="size-[18px] shrink-0 text-[var(--c-green)]" /> : (
                <button type="button" aria-label="Mark done" onClick={() => onDone?.(a)} disabled={!a.can_edit}
                  className="size-[18px] shrink-0 rounded-full border-[1.5px] border-[var(--border-strong)] transition-colors duration-[20ms] hover:border-foreground hover:bg-hover" />
              )}
              <span className="w-16 shrink-0 text-[13px] text-muted tabular">{a.due_at ? (showDate ? fmtDate(a.due_at, "d MMM") : fmtDate(a.due_at, "h:mm a")) : ""}</span>
              <span className="w-20 shrink-0 text-[12px] text-muted max-sm:hidden">{ACTIVITY_KIND[a.kind]}</span>
              <div className="min-w-0 flex-1">
                <p className={cn("truncate", done && "text-muted")}>{a.subject}{done && a.outcome && <span className="ml-1.5">· {OUTCOME[a.outcome] ?? a.outcome}</span>}</p>
                {a.lead && <Link href={`/leads/${a.lead.id}`} className="text-[12px] text-muted hover:underline">{a.lead.code} · {a.lead.name}</Link>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Completion() {
  const depts = useDepartments();
  const [range, setRange] = useState("30");
  const [dept, setDept] = useState("");
  const end = new Date();
  const start = addDays(end, -(Number(range) - 1));
  const report = useQuery({
    queryKey: ["follow-up-report", range, dept],
    queryFn: () => api.get<Report>("/crm/reports/follow-ups", { start: format(start, "yyyy-MM-dd"), end: format(end, "yyyy-MM-dd"), department: dept || undefined }),
  });
  const r = report.data;
  return (
    <div className="flex flex-col gap-5">
      <ViewBar>
        <FilterSelect label="Period" value={range} onChange={setRange}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></FilterSelect>
        <FilterSelect label="Department" value={dept} onChange={setDept}><option value="">Everyone I can see</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FilterSelect>
      </ViewBar>
      {!r ? <Skeleton className="h-64" /> : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Due" value={r.due} />
            <StatCard label="Completed" value={r.completed} />
            <StatCard label="Completion" value={r.completion === null ? "—" : `${r.completion}%`} tone={r.completion !== null && r.completion < 70 ? "warn" : "good"} hint="Completed ÷ due" />
          </div>
          {!r.people.length ? <EmptyState icon={<ListChecksIcon />} title="No follow-ups in this period" /> : (
            <Table hide={{ sm: [3, 4] }}>
              <thead><tr><Th>Person</Th><Th align="right">Due</Th><Th align="right">Completed</Th><Th align="right">On time</Th><Th align="right">Overdue now</Th><Th>Completion</Th></tr></thead>
              <tbody>
                {r.people.map((p) => (
                  <Tr key={p.owner_id ?? 0}>
                    <Td className="font-medium">{p.name || "Unassigned"}</Td>
                    <Td align="right" className="tabular">{p.due}</Td>
                    <Td align="right" className="tabular">{p.completed}</Td>
                    <Td align="right" className="tabular">{p.on_time}</Td>
                    <Td align="right" className={cn("tabular", p.open_overdue > 0 && "text-danger-fg")}>{p.open_overdue}</Td>
                    <Td className="w-48"><span className="flex items-center gap-2"><Progress value={p.completion ?? 0} tone={p.completion !== null && p.completion < 70 ? "warn" : "good"} className="flex-1" /><span className="w-12 text-right text-[13px] tabular">{p.completion ?? "—"}{p.completion !== null && "%"}</span></span></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </>
      )}
    </div>
  );
}
