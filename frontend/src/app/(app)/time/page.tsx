"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, format, isAfter, startOfWeek } from "date-fns";
import {
  ArrowUUpLeftIcon, CaretLeftIcon, CaretRightIcon, ChatTextIcon, CheckCircleIcon, ClockIcon, DotsThreeIcon, LockIcon, PaperPlaneTiltIcon, PencilSimpleIcon, PlusIcon, TrashIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtDate, fmtDayLabel, fmtMinutes, isoDate, toDate } from "@/lib/format";
import { TIMESHEET_STATUS } from "@/lib/meta";
import type { TimeEntry, TimesheetWeek } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout as CalloutBlock, Card, Progress } from "@/components/ui/card";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, EmptyState, PageHeader, Skeleton, ViewBar } from "@/components/ui/misc";
import { TimeEntryDialog } from "@/features/time/entry-form";

export default function TimePage() {
  return <RequireCapability cap="log_time"><Time /></RequireCapability>;
}

function Time() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const qc = useQueryClient();
  const ref = params.get("week") ?? isoDate(new Date());
  const weekStart = startOfWeek(toDate(ref), { weekStartsOn: 1 });
  const goto = (d: Date) => router.replace(`${pathname}?week=${isoDate(d)}`, { scroll: false });

  const q = useQuery({ queryKey: ["timesheet", "week", isoDate(weekStart)], queryFn: () => api.get<TimesheetWeek>("/timesheets/week", { date: isoDate(weekStart) }) });
  const [dialog, setDialog] = useState<{ entry?: TimeEntry | null; date?: string } | null>(null);
  const [deleting, setDeleting] = useState<TimeEntry | null>(null);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["timesheet"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); };
  const submit = useMutation({ mutationFn: (id: number) => api.post(`/timesheets/${id}/submit`), onSuccess: () => { toast.success("Timesheet submitted for approval"); refresh(); } });
  const recall = useMutation({ mutationFn: (id: number) => api.post(`/timesheets/${id}/recall`), onSuccess: () => { toast.success("Timesheet recalled — you can edit it again"); refresh(); } });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/time-entries/${id}`), onSuccess: () => { toast.success("Entry deleted"); setDeleting(null); refresh(); } });

  const d = q.data;
  const ts = d?.timesheet;
  const total = ts?.total_minutes ?? 0;
  const isFuture = isAfter(weekStart, new Date());

  return (
    <div>
      <PageHeader
        icon={<ClockIcon />}
        title="Time"
        description="Log hours against your projects and submit your week for approval."
      >
        <ViewBar
          views={
            <div className="flex items-center gap-1">
              <span className="mr-1 text-[14px] font-medium tabular">{format(weekStart, "d MMM")} – {format(addDays(weekStart, 6), "d MMM yyyy")}</span>
              <Button variant="ghost" size="icon" aria-label="Previous week" onClick={() => goto(addDays(weekStart, -7))}><CaretLeftIcon /></Button>
              <Button variant="ghost" size="sm" onClick={() => goto(new Date())}>Today</Button>
              <Button variant="ghost" size="icon" aria-label="Next week" onClick={() => goto(addDays(weekStart, 7))} disabled={isFuture}><CaretRightIcon /></Button>
              {ts && <Badge tone={TIMESHEET_STATUS[ts.status].tone} className="ml-1">{TIMESHEET_STATUS[ts.status].label}</Badge>}
            </div>
          }
        >
          {ts && (ts.status === "DRAFT" || ts.status === "REJECTED") && (
            <Button size="sm" missing={[isFuture && "This week hasn't started yet", !d?.entries.length && "Log some time before submitting the week"]} loading={submit.isPending} onClick={() => submit.mutate(ts.id)}>
              <PaperPlaneTiltIcon /> {ts.status === "REJECTED" ? "Resubmit week" : "Submit week"}
            </Button>
          )}
          {ts?.status === "SUBMITTED" && <Button size="sm" loading={recall.isPending} onClick={() => recall.mutate(ts.id)}><ArrowUUpLeftIcon /> Recall</Button>}
          {d?.can_edit && <Button variant="primary" size="sm" onClick={() => setDialog({})}><PlusIcon /> Log time</Button>}
        </ViewBar>
      </PageHeader>

      {!d ? <Skeleton className="h-96" /> : (
        <div className="flex flex-col gap-8">
          {ts?.status === "REJECTED" && ts.review_note && (
            <Callout tone="warn" title={`Returned by ${ts.reviewer?.full_name ?? "your manager"}`}>{ts.review_note}</Callout>
          )}
          {ts?.status === "APPROVED" && (
            <Callout tone="ok" title="Approved" icon={<LockIcon />}>
              Approved by {ts.reviewer?.full_name} on {fmtDate(ts.reviewed_at)}. This week is locked.
            </Callout>
          )}
          {ts?.status === "SUBMITTED" && (
            <Callout tone="info" title="Waiting for approval" icon={<LockIcon />}>
              Submitted {fmtDate(ts.submitted_at, "d MMM, h:mm a")}. Recall it if you need to make changes.
            </Callout>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-5">
              <p className="text-[13px] font-medium text-muted">Total this week</p>
              <p className="mt-2 text-[28px] leading-none font-semibold tabular">{fmtMinutes(total)}</p>
              <Progress className="mt-4 h-2" value={(total / d.capacity_minutes) * 100} tone={total > d.capacity_minutes * 1.1 ? "warn" : "primary"} />
              <p className="mt-1.5 text-[12px] text-muted">of {fmtMinutes(d.capacity_minutes)} capacity</p>
            </Card>
            <Card className="p-5">
              <p className="text-[13px] font-medium text-muted">Billable</p>
              <p className="mt-2 text-[28px] leading-none font-semibold tabular">{fmtMinutes(ts?.billable_minutes)}</p>
              <p className="mt-4 text-[12px] text-muted">{total ? Math.round(((ts?.billable_minutes ?? 0) / total) * 100) : 0}% of logged time</p>
            </Card>
            <Card className="p-5">
              <p className="text-[13px] font-medium text-muted">Entries</p>
              <p className="mt-2 text-[28px] leading-none font-semibold tabular">{d.entries.length}</p>
              <p className="mt-4 text-[12px] text-muted">across {d.projects.length} project{d.projects.length === 1 ? "" : "s"}</p>
            </Card>
          </div>

          <WeekGrid d={d} weekStart={weekStart} onAdd={(date) => d.can_edit && setDialog({ date })} />

          <section>
            <h2 className="mb-2 text-[20px] font-semibold">Entries</h2>
            {d.entries.length === 0 ? (
              <EmptyState icon={<ClockIcon />} title="No time logged this week" description={d.can_edit ? "Log time against your projects and tasks." : undefined}
                action={d.can_edit && <Button variant="primary" onClick={() => setDialog({})}><PlusIcon /> Log time</Button>} />
            ) : (
              <div className="flex flex-col gap-5">
                {d.days.filter((day) => day.minutes > 0).map((day) => (
                  <div key={day.date}>
                    <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-subtle">
                      <span>{fmtDayLabel(day.date)}</span>
                      <span className="tabular">{fmtMinutes(day.minutes)}</span>
                    </div>
                    <div className="rows">
                      {d.entries.filter((e) => e.date === day.date).map((e) => (
                        <div key={e.id} className="group flex min-h-[44px] items-center gap-3 px-1 py-1.5 text-[14px] hover-fill">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{e.description}</p>
                            <p className="truncate text-[12px] text-muted">{e.project.name}{e.task && <> · {e.task.code} {e.task.title}</>}</p>
                          </div>
                          {!e.billable && <Badge tone="neutral">Non-billable</Badge>}
                          <span className="w-16 text-right tabular">{fmtMinutes(e.minutes)}</span>
                          {d.can_edit ? (
                            <Menu>
                              <MenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Entry actions" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 max-lg:opacity-100"><DotsThreeIcon /></Button></MenuTrigger>
                              <MenuContent>
                                <MenuItem onSelect={() => setDialog({ entry: e })}><PencilSimpleIcon /> Edit</MenuItem>
                                <MenuItem danger onSelect={() => setDeleting(e)}><TrashIcon /> Delete</MenuItem>
                              </MenuContent>
                            </Menu>
                          ) : <LockIcon className="size-3.5 text-subtle" />}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <TimeEntryDialog open={dialog != null} onOpenChange={(o) => !o && setDialog(null)} entry={dialog?.entry} defaultDate={dialog?.date} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title="Delete this entry?" description={deleting ? `${fmtMinutes(deleting.minutes)} on ${deleting.project.name}` : undefined}
        confirmLabel="Delete" danger loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </div>
  );
}

function Callout({ tone, title, children, icon }: { tone: "warn" | "ok" | "info"; title: string; children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <CalloutBlock icon={icon ?? (tone === "ok" ? <CheckCircleIcon /> : <ChatTextIcon />)} tone={tone === "warn" ? "orange" : tone === "ok" ? "green" : "blue"}>
      <p className="font-semibold">{title}</p>
      <p className="mt-0.5">{children}</p>
    </CalloutBlock>
  );
}

function WeekGrid({ d, weekStart, onAdd }: { d: TimesheetWeek; weekStart: Date; onAdd: (date: string) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const today = isoDate(new Date());
  const cell = "bg-background shadow-[inset_0_-1px_0_var(--border)]";
  const corners = "[tr:first-child>&:first-child]:rounded-tl-lg [tr:first-child>&:last-child]:rounded-tr-lg";
  return (
    <div className="overflow-x-auto rounded-xl bg-card px-1.5 pb-1.5 scrollbar-thin">
      <table className="w-full min-w-[560px] border-separate border-spacing-0 text-[14px]">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 h-14 w-[26%] min-w-[120px] bg-card px-3 text-left text-[12px] font-medium text-muted">Project</th>
            {days.map((day) => (
              <th key={day.toISOString()} className="h-14 px-2 text-center font-normal">
                <div className="text-[12px] font-medium text-muted">{format(day, "EEE")}</div>
                <div className={cn("mx-auto mt-0.5 flex size-6 items-center justify-center rounded-full text-[13px] tabular", isoDate(day) === today ? "bg-danger font-medium text-white" : "text-foreground")}>{format(day, "d")}</div>
              </th>
            ))}
            <th className="h-14 px-3 text-right text-[12px] font-medium text-muted">Total</th>
          </tr>
        </thead>
        <tbody>
          {d.projects.length === 0 && (
            <tr><td colSpan={9} className={cn("px-3 py-8 text-center text-subtle", cell, "rounded-t-lg")}>No hours yet. Click a day below to log time.</td></tr>
          )}
          {d.projects.map((p) => (
            <tr key={p.project.id}>
              <td className={cn("sticky left-0 z-10 h-11 max-w-[160px] px-3", cell, corners)}><span className="block truncate font-medium">{p.project.name}</span></td>
              {days.map((day) => {
                const m = p.days[isoDate(day)] ?? 0;
                return <td key={day.toISOString()} className={cn("text-center tabular", cell, corners, m ? "" : "text-subtle")}>{m ? fmtMinutes(m, true) : ""}</td>;
              })}
              <td className={cn("px-3 text-right font-medium tabular", cell, corners)}>{fmtMinutes(p.minutes, true)}</td>
            </tr>
          ))}
          <tr>
            <td className="sticky left-0 z-10 h-11 rounded-bl-lg bg-background px-3 whitespace-nowrap text-muted">Daily total</td>
            {d.days.map((day) => {
              const future = day.date > today;
              return (
                <td key={day.date} className="bg-background p-1 text-center">
                  <button type="button" disabled={!d.can_edit || future} onClick={() => onAdd(day.date)}
                    className={cn("group/cell flex h-8 w-full items-center justify-center rounded-lg tabular transition-colors duration-[20ms]",
                      d.can_edit && !future && "hover:bg-hover", day.minutes > 0 ? "font-medium text-foreground" : "text-subtle")}>
                    <span className={cn(d.can_edit && !future && "group-hover/cell:hidden")}>{day.minutes ? fmtMinutes(day.minutes, true) : "–"}</span>
                    {d.can_edit && !future && <PlusIcon className="hidden size-4 text-muted group-hover/cell:block" />}
                  </button>
                </td>
              );
            })}
            <td className="rounded-br-lg bg-background px-3 text-right font-semibold tabular">{fmtMinutes(d.timesheet.total_minutes, true)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
