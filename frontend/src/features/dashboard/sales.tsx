"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format, startOfMonth, subDays } from "date-fns";
import { CalendarIcon, CheckCircleIcon, FunnelIcon, GraduationCapIcon, PhoneCallIcon, TargetIcon, UsersIcon, WarningIcon } from "@phosphor-icons/react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { ATTENDANCE_STATUS } from "@/lib/meta";
import { ACTIVITY_KIND, COLOR_TONE, MONEY_METRICS, type Activity, type LeadRow, type TagColor } from "@/lib/crm";
import { fmtDate, fmtRelative, formatINR } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Callout, Progress, StatCard } from "@/components/ui/card";
import { EmptyState, FilterSelect, Segmented, Skeleton, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { FollowUp, StageBadge } from "@/features/crm/bits";
import { DeliveryBlock } from "@/features/projects/portfolio";
import { useMe } from "@/lib/session";

interface Target { id: number; metric: string; metric_label: string; period: string; target: string; for: string; level: string; actual: string; achievement: number | null }

function Block({ title, icon, href, children, className }: { title: string; icon?: React.ReactNode; href?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0", className)}>
      <div className="mb-2 flex h-7 items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-[12px] font-medium text-subtle [&_svg]:size-3.5">{icon}{title}</h2>
        {href && <Link href={href} className="rounded-md px-1.5 py-0.5 text-[12px] text-subtle hover:bg-hover hover:text-muted">See all</Link>}
      </div>
      {children}
    </section>
  );
}

function ActivityList({ items, empty, showDay }: { items: Activity[]; empty: string; showDay?: boolean }) {
  if (!items.length) return <p className="py-2 text-[14px] text-subtle">{empty}</p>;
  return (
    <ul className="flex flex-col">
      {items.map((a) => (
        <li key={a.id} className="flex items-center gap-3 border-b border-border py-2 text-[14px] last:border-0">
          <span className="w-16 shrink-0 text-[13px] text-muted tabular">{a.due_at ? fmtDate(a.due_at, showDay ? "d MMM" : "h:mm a") : ""}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate">{a.subject}</p>
            <p className="truncate text-[12px] text-muted">{ACTIVITY_KIND[a.kind]}{a.lead && <> · <Link href={`/leads/${a.lead.id}`} className="hover:underline">{a.lead.code} {a.lead.name}</Link></>}{a.owner && showDay && ` · ${a.owner.full_name}`}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Targets({ items }: { items: Target[] }) {
  if (!items.length) return <p className="py-2 text-[14px] text-subtle">No targets set for this period.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map((t) => {
        const money = MONEY_METRICS.has(t.metric);
        const fmt = (v: string) => (money ? formatINR(v, { decimals: 0 }) : Number(v).toLocaleString("en-IN"));
        return (
          <li key={t.id} className="text-[14px]">
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="truncate">{t.metric_label}{t.level !== "user" && <span className="text-muted"> · {t.for}</span>}{t.period === "QUARTER" && <span className="text-muted"> · quarter</span>}</span>
              <span className="shrink-0 text-[13px] text-muted tabular">{fmt(t.actual)} / {fmt(t.target)}</span>
            </div>
            <Progress value={t.achievement ?? 0} tone={(t.achievement ?? 0) >= 100 ? "good" : "primary"} />
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------------ My day (SRS 7.5)
interface MyDay {
  leads: { open: number; new_today: number; by_status: Record<string, number>; sla_at_risk: LeadRow[] };
  follow_ups: { today: Activity[]; overdue_count: number; overdue: Activity[] };
  meetings: Activity[]; tasks_open: number; activity_today: Record<string, number>;
  performance: { assigned_30d: number; converted_30d: number; conversion_rate: number | null; follow_up_completion: number | null; avg_first_response_minutes: number | null };
  targets: Target[];
  academy?: { my_students: number; my_batches: number; fees_overdue: number | null };
}

export function MyDayView() {
  const q = useQuery({ queryKey: ["dashboard", "me"], queryFn: () => api.get<MyDay>("/dashboards/me") });
  if (q.isError) return <Callout tone="orange">{errorMessage(q.error)}</Callout>;
  const d = q.data;
  if (!d) return <Skeleton className="h-96" />;
  const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
  const done = Object.entries(d.activity_today);
  return (
    <div className="flex flex-col gap-10">
      {d.follow_ups.overdue_count > 0 && (
        <Callout tone="red" icon={<WarningIcon />}>
          <span className="font-semibold">{d.follow_ups.overdue_count} overdue follow-up{d.follow_ups.overdue_count === 1 ? "" : "s"}</span>
          <Link href="/follow-ups" className="ml-2 text-muted underline underline-offset-2">Catch up</Link>
        </Callout>
      )}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard label="My open leads" value={d.leads.open} hint={d.leads.new_today ? `${d.leads.new_today} new today` : undefined} href="/leads?view=mine" icon={<FunnelIcon />} />
        <StatCard label="Follow-ups today" value={d.follow_ups.today.length} href="/follow-ups" icon={<PhoneCallIcon />} />
        <StatCard label="Conversion (30 days)" value={pct(d.performance.conversion_rate)} hint={`${d.performance.converted_30d} won of ${d.performance.assigned_30d} assigned`} icon={<CheckCircleIcon />} hue="green" />
        <StatCard label="First response" value={d.performance.avg_first_response_minutes === null ? "—" : `${d.performance.avg_first_response_minutes} min`} hint={`Follow-up completion ${pct(d.performance.follow_up_completion)}`} icon={<CalendarIcon />} hue="purple" />
      </div>
      {d.academy && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard label="My active students" value={d.academy.my_students} href="/academy" icon={<GraduationCapIcon />} hue="purple" />
          <StatCard label="Batches I teach" value={d.academy.my_batches} href="/academy?tab=batches" />
          {d.academy.fees_overdue !== null && <StatCard label="Overdue fee instalments" value={d.academy.fees_overdue} tone={d.academy.fees_overdue ? "warn" : "default"} />}
        </div>
      )}
      <div className="grid gap-10 xl:grid-cols-2">
        <Block title="Due today" icon={<PhoneCallIcon />} href="/follow-ups"><ActivityList items={d.follow_ups.today} empty="Nothing scheduled for today." /></Block>
        <Block title="Overdue" icon={<WarningIcon />} href="/follow-ups"><ActivityList items={d.follow_ups.overdue} empty="You're all caught up." showDay /></Block>
        <Block title="New leads waiting for first contact" icon={<FunnelIcon />}>
          {!d.leads.sla_at_risk.length ? <p className="py-2 text-[14px] text-subtle">None waiting.</p> : (
            <ul className="flex flex-col">
              {d.leads.sla_at_risk.map((l) => (
                <li key={l.id} className="flex items-center gap-3 border-b border-border py-2 text-[14px] last:border-0">
                  <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 truncate hover:underline">{l.name} <span className="font-mono text-[12px] text-muted">{l.code}</span></Link>
                  <span className={cn("text-[12px]", l.sla_breached_at ? "text-danger-fg" : "text-muted")}>{l.first_contact_due_at ? (l.sla_breached_at ? `due ${fmtRelative(l.first_contact_due_at)}` : `due ${fmtRelative(l.first_contact_due_at)}`) : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block title="Meetings this week" icon={<CalendarIcon />}><ActivityList items={d.meetings} empty="No meetings booked." showDay /></Block>
        <Block title="My targets" icon={<TargetIcon />}><Targets items={d.targets} /></Block>
        <Block title="Done today" icon={<CheckCircleIcon />}>
          {!done.length ? <p className="py-2 text-[14px] text-subtle">Nothing logged yet today.</p> : (
            <div className="flex flex-wrap gap-2">{done.map(([k, n]) => <Badge key={k} tone="green">{n} {ACTIVITY_KIND[k as keyof typeof ACTIVITY_KIND]?.toLowerCase() ?? k}</Badge>)}</div>
          )}
        </Block>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Department (SRS 7.4)
interface Dept {
  department: { id: number; name: string }; business_unit: { id: number; name: string } | null;
  departments: { id: number; name: string; units: { id: number; name: string }[] }[];
  overview: { new_leads: number; open_leads: number; unassigned: number; won: number; lost: number; conversion_rate: number | null; revenue: string | null; pipeline_value: string | null; collections: string | null; sla_breached: number; team_size: number };
  units: { id: number; name: string; new: number; open: number; won: number; revenue?: string; collections?: string }[];
  members: { id: number; full_name: string; initials: string; team: string | null; open: number; assigned: number; won: number; calls: number; meetings: number; overdue: number; follow_up_completion: number | null; attendance: string | null; revenue?: string }[];
  pipelines: { id: number; name: string; stages: { id: number; name: string; kind: string; color: TagColor; count: number; value?: string }[] }[];
  follow_ups: { due_today: number; overdue: number; completed: number; due: number; completion: number | null };
  meetings: Activity[]; pending_tasks: number; pending_approvals: number; new_leads: LeadRow[]; targets: Target[];
  sources: { name: string; leads: number; won: number }[];
  services: { name: string; leads: number; won: number; conversion_rate: number | null }[];
}

type Member = Dept["members"][number];
const RANKINGS = [
  { value: "won", label: "Won" }, { value: "revenue", label: "Revenue" }, { value: "calls", label: "Calls" },
  { value: "meetings", label: "Meetings" }, { value: "assigned", label: "New leads" },
] as const;

/** Top five people by the chosen measure. Revenue only shows to people who may see it. */
function TopPerformers({ members }: { members: Member[] }) {
  const [by, setBy] = useState<(typeof RANKINGS)[number]["value"]>("won");
  const options = RANKINGS.filter((r) => r.value !== "revenue" || members.some((m) => m.revenue !== undefined));
  const score = (m: Member) => Number(m[by] ?? 0);
  const top = members.filter((m) => score(m) > 0).sort((a, b) => score(b) - score(a)).slice(0, 5);
  return (
    <div>
      <Segmented size="sm" value={by} onChange={setBy} options={[...options]} />
      {!top.length ? <p className="py-3 text-[14px] text-subtle">Nothing to rank in this period.</p> : (
        <ol className="mt-3 flex flex-col gap-2">
          {top.map((m) => (
            <li key={m.id} className="text-[14px]">
              <div className="mb-0.5 flex justify-between gap-3"><span className="truncate">{m.full_name}</span><span className="text-[13px] text-muted tabular">{by === "revenue" ? formatINR(score(m), { decimals: 0 }) : score(m)}</span></div>
              <div className="h-1.5 rounded-full bg-[var(--c-green-bg)]"><div className="h-full rounded-full bg-[var(--c-green)]" style={{ width: `${(score(m) / score(top[0])) * 100}%` }} /></div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function DepartmentView() {
  const me = useMe();
  const it = !!me.features?.["it-projects"] && me.capabilities.view_projects;
  const [dept, setDept] = useState("");
  const [bu, setBu] = useState("");
  const [periods] = useState(() => {
    const iso = (d: Date) => format(d, "yyyy-MM-dd");
    const today = new Date();
    return { month: iso(startOfMonth(today)), d30: iso(subDays(today, 29)), d90: iso(subDays(today, 89)), end: iso(today) };
  });
  const [start, setStart] = useState(periods.month);
  const end = periods.end;
  const q = useQuery({
    queryKey: ["dashboard", "department", dept, bu, start],
    queryFn: () => api.get<Dept>("/dashboards/department", { department: dept || undefined, business_unit: bu || undefined, start, end }),
    placeholderData: (p) => p,
  });
  if (q.isError) return <Callout tone="orange">{errorMessage(q.error)}</Callout>;
  const d = q.data;
  if (!d) return <Skeleton className="h-96" />;
  const o = d.overview;
  const units = d.departments.find((x) => x.id === d.department.id)?.units ?? [];
  const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
  const money = (v: string | null | undefined) => (v == null ? "—" : formatINR(v, { decimals: 0 }));

  return (
    <div className="flex flex-col gap-10">
      <ViewBar>
        {d.departments.length > 1 && <FilterSelect label="Department" value={String(d.department.id)} onChange={(v) => { setDept(v); setBu(""); }}>{d.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FilterSelect>}
        {units.length > 0 && <FilterSelect label="Unit" value={bu} onChange={setBu}><option value="">All units</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</FilterSelect>}
        <FilterSelect label="Period" value={start} onChange={setStart}>
          <option value={periods.month}>This month</option>
          <option value={periods.d30}>Last 30 days</option>
          <option value={periods.d90}>Last 90 days</option>
        </FilterSelect>
      </ViewBar>
      {o.sla_breached > 0 && <Callout tone="red" icon={<WarningIcon />}><span className="font-semibold">{o.sla_breached} new lead{o.sla_breached === 1 ? "" : "s"}</span> missed the first-contact SLA. {o.unassigned > 0 && `${o.unassigned} open leads have no owner.`}</Callout>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="New leads" value={o.new_leads} hint={`${o.open_leads} open · ${o.unassigned} unassigned`} icon={<FunnelIcon />} href="/leads" />
        <StatCard label="Won" value={o.won} hint={`${o.lost} lost · conversion ${pct(o.conversion_rate)}`} icon={<CheckCircleIcon />} hue="green" />
        <StatCard label={o.collections !== null ? "Fee collections" : "Revenue won"} value={money(o.collections ?? o.revenue)} hint={o.pipeline_value !== null ? `Pipeline ${money(o.pipeline_value)}` : undefined} icon={<TargetIcon />} hue="purple" />
        <StatCard label="Follow-up completion" value={pct(d.follow_ups.completion)} hint={`${d.follow_ups.overdue} overdue · ${d.follow_ups.due_today} due today`} tone={d.follow_ups.overdue ? "warn" : "default"} icon={<PhoneCallIcon />} />
      </div>

      {d.pipelines.map((p) => (
        <Block key={p.id} title={p.name} icon={<FunnelIcon />} href={`/pipeline?pipeline=${p.id}`}>
          <div className="flex gap-1 overflow-x-auto pb-1 scrollbar-none">
            {p.stages.map((s) => (
              <div key={s.id} className="min-w-[110px] flex-1 rounded-lg px-3 py-2" style={{ background: `var(--c-${s.color}-bg)` }}>
                <p className="truncate text-[12px] font-medium" style={{ color: `var(--c-${s.color})` }}>{s.name}</p>
                <p className="text-[20px] font-semibold tabular">{s.count}</p>
                {s.value !== undefined && Number(s.value) > 0 && <p className="text-[12px] text-muted tabular">{formatINR(s.value, { decimals: 0 })}</p>}
              </div>
            ))}
          </div>
        </Block>
      ))}

      <Block title="Team" icon={<UsersIcon />}>
        {!d.members.length ? <EmptyState title="No team members" /> : (
          <Table hide={{ sm: [2, 5, 6, 7], lg: [6] }}>
            <thead><tr><Th>Person</Th><Th>Today</Th><Th align="right">Assigned</Th><Th align="right">Open</Th><Th align="right">Won</Th><Th align="right">Calls</Th><Th align="right">Meetings</Th><Th align="right">Overdue</Th><Th>Follow-ups</Th></tr></thead>
            <tbody>
              {d.members.map((m) => (
                <Tr key={m.id}>
                  <Td><span className="flex items-center gap-2"><Avatar user={m} size="xs" /><span className="truncate">{m.full_name}</span></span></Td>
                  <Td><AttendanceTag status={m.attendance} /></Td>
                  <Td align="right" className="tabular">{m.assigned}</Td>
                  <Td align="right" className="tabular">{m.open}</Td>
                  <Td align="right" className="tabular">{m.won}{m.revenue !== undefined && Number(m.revenue) > 0 && <span className="block text-[11px] text-muted">{formatINR(m.revenue, { decimals: 0 })}</span>}</Td>
                  <Td align="right" className="tabular">{m.calls}</Td>
                  <Td align="right" className="tabular">{m.meetings}</Td>
                  <Td align="right" className={cn("tabular", m.overdue > 0 && "text-danger-fg")}>{m.overdue}</Td>
                  <Td className="w-32"><span className="flex items-center gap-2"><Progress value={m.follow_up_completion ?? 0} tone={(m.follow_up_completion ?? 100) < 70 ? "warn" : "good"} className="flex-1" /><span className="w-9 text-right text-[12px] tabular">{m.follow_up_completion ?? "—"}</span></span></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Block>

      <div className="grid gap-10 xl:grid-cols-2">
        {d.units.length > 1 && (
          <Block title="Business units" icon={<UsersIcon />}>
            <Table>
              <thead><tr><Th>Unit</Th><Th align="right">New</Th><Th align="right">Open</Th><Th align="right">Won</Th>{d.units[0].collections !== undefined ? <Th align="right">Collections</Th> : d.units[0].revenue !== undefined && <Th align="right">Revenue</Th>}</tr></thead>
              <tbody>
                {d.units.map((u) => (
                  <Tr key={u.id}><Td>{u.name}</Td><Td align="right" className="tabular">{u.new}</Td><Td align="right" className="tabular">{u.open}</Td><Td align="right" className="tabular">{u.won}</Td>
                    {u.collections !== undefined ? <Td align="right" className="tabular">{formatINR(u.collections, { decimals: 0 })}</Td> : u.revenue !== undefined && <Td align="right" className="tabular">{formatINR(u.revenue, { decimals: 0 })}</Td>}</Tr>
                ))}
              </tbody>
            </Table>
          </Block>
        )}
        <Block title="Targets" icon={<TargetIcon />}><Targets items={d.targets} /></Block>
        <Block title="Lead sources" icon={<FunnelIcon />}>
          {!d.sources.length ? <p className="py-2 text-[14px] text-subtle">No new leads in this period.</p> : (
            <ul className="flex flex-col gap-2">
              {d.sources.map((s) => {
                const max = d.sources[0].leads || 1;
                return (
                  <li key={s.name} className="text-[14px]">
                    <div className="mb-0.5 flex justify-between"><span>{s.name}</span><span className="text-[13px] text-muted tabular">{s.leads}{s.won > 0 && ` · ${s.won} won`}</span></div>
                    <div className="h-1.5 rounded-full bg-[var(--c-blue-bg)]"><div className="h-full rounded-full bg-[var(--c-blue)]" style={{ width: `${(s.leads / max) * 100}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </Block>
        <Block title="Meetings this week" icon={<CalendarIcon />}><ActivityList items={d.meetings} empty="No meetings booked." showDay /></Block>
        <Block title="By service" icon={<FunnelIcon />}>
          {!d.services.length ? <p className="py-2 text-[14px] text-subtle">No new leads in this period.</p> : (
            <Table>
              <thead><tr><Th>Interested in</Th><Th align="right">Leads</Th><Th align="right">Won</Th><Th align="right">Conversion</Th></tr></thead>
              <tbody>{d.services.map((s) => <Tr key={s.name}><Td>{s.name}</Td><Td align="right" className="tabular">{s.leads}</Td><Td align="right" className="tabular">{s.won}</Td><Td align="right" className="tabular">{s.conversion_rate ?? 0}%</Td></Tr>)}</tbody>
            </Table>
          )}
        </Block>
        <Block title="Top performers" icon={<UsersIcon />}><TopPerformers members={d.members} /></Block>
        <Block title="Latest leads" icon={<FunnelIcon />} href="/leads">
          {!d.new_leads.length ? <p className="py-2 text-[14px] text-subtle">No new leads.</p> : (
            <ul className="flex flex-col">
              {d.new_leads.map((l) => (
                <li key={l.id} className="flex items-center gap-3 border-b border-border py-2 text-[14px] last:border-0">
                  <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 truncate hover:underline">{l.name}</Link>
                  <StageBadge stage={l.stage} />
                  <span className="hidden w-28 text-[12px] sm:block"><FollowUp at={l.next_follow_up_at} state={l.follow_up_state} /></span>
                  {l.owner ? <Avatar user={l.owner} size="xs" /> : <Badge tone={COLOR_TONE.orange}>Unassigned</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Block>
      </div>
      {it && <DeliveryBlock department={d.department.id} />}
    </div>
  );
}

/** Today's attendance as a tag; no record yet reads "Not checked in". */
function AttendanceTag({ status }: { status: string | null }) {
  const meta = ATTENDANCE_STATUS[(status ?? "NOT_IN") as keyof typeof ATTENDANCE_STATUS] ?? ATTENDANCE_STATUS.NOT_IN;
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}
