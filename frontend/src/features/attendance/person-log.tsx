"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { addMonths, endOfMonth, format, startOfMonth } from "date-fns";
import { CaretLeftIcon, CaretRightIcon, PencilSimpleIcon } from "@phosphor-icons/react";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, fmtMinutes, fmtTime, isoDate, toDate } from "@/lib/format";
import { ATTENDANCE_STATUS } from "@/lib/meta";
import type { AttendanceRecord, Paginated } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, Skeleton } from "@/components/ui/misc";

interface Scan { id: number; date: string; at: string; device: string }

/** One person's month: each day's in, out, lateness and overtime, with every scan behind it. */
export function PersonLog({ person, date, onClose, onEdit }: { person: { id: number; full_name: string }; date: string; onClose: () => void; onEdit?: () => void }) {
  const [month, setMonth] = useState(startOfMonth(toDate(date)));
  const range = { date_from: isoDate(month), date_to: isoDate(endOfMonth(month)) };
  const days = useQuery({
    queryKey: ["attendance", "person", person.id, range.date_from],
    queryFn: () => api.get<Paginated<AttendanceRecord>>("/attendance", { scope: "team", user: person.id, ...range, page_size: 62 }),
  });
  const scans = useQuery({
    queryKey: ["attendance", "logs", person.id, range.date_from],
    queryFn: () => api.get<Scan[]>("/attendance/logs", { user: person.id, ...range }),
  });
  const error = days.error ?? scans.error;
  const records = new Map((days.data?.results ?? []).map((r) => [r.date, r]));
  const byDay = new Map<string, Scan[]>();
  for (const s of scans.data ?? []) byDay.set(s.date, [s, ...(byDay.get(s.date) ?? [])]);
  const dates = [...new Set([...records.keys(), ...byDay.keys()])].sort().reverse();
  const overtime = [...records.values()].reduce((n, r) => n + r.overtime_minutes, 0);
  const late = [...records.values()].filter((r) => r.late_minutes > 0).length;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={person.full_name} description="Attendance and every scan from the machine"
      footer={onEdit && <Button onClick={onEdit}><PencilSimpleIcon /> Edit employee</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><CaretLeftIcon /></Button>
        <span className="min-w-32 text-center font-medium">{format(month, "MMMM yyyy")}</span>
        <Button variant="ghost" size="icon" aria-label="Next month" disabled={month >= startOfMonth(new Date())} onClick={() => setMonth(addMonths(month, 1))}><CaretRightIcon /></Button>
        <span className="ml-auto text-[13px] text-muted">Late {late} {late === 1 ? "day" : "days"} · Overtime {overtime ? fmtMinutes(overtime) : "none"}</span>
      </div>
      {error ? <EmptyState title="Couldn't load the log" description={errorMessage(error)} /> : !days.data || !scans.data ? <Skeleton className="h-60" /> : dates.length === 0 ? <EmptyState title="Nothing recorded this month" /> : (
        <ul className="flex flex-col">
          {dates.map((d) => {
            const r = records.get(d);
            return (
              <li key={d} className="py-3 shadow-[inset_0_-1px_0_var(--border)]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="w-24 font-medium">{fmtDate(d, "EEE, d MMM")}</span>
                  <span className="tabular">In {fmtTime(r?.check_in)} · Out {fmtTime(r?.check_out)}</span>
                  {r && <Badge tone={ATTENDANCE_STATUS[r.status].tone}>{ATTENDANCE_STATUS[r.status].label}</Badge>}
                  <span className="ml-auto text-[13px] text-muted">{r?.worked_minutes ? fmtMinutes(r.worked_minutes) : ""}</span>
                </div>
                {r && (r.late_minutes > 0 || r.early_minutes > 0 || r.overtime_minutes > 0 || r.note) && (
                  <p className="mt-1 text-[13px] text-muted">{[
                    r.late_minutes > 0 && `Late by ${fmtMinutes(r.late_minutes)}`, r.early_minutes > 0 && `Left ${fmtMinutes(r.early_minutes)} early`,
                    r.overtime_minutes > 0 && `Overtime ${fmtMinutes(r.overtime_minutes)}`, r.note,
                  ].filter(Boolean).join(" · ")}</p>
                )}
                <p className="mt-1 text-[13px] text-muted tabular">
                  {byDay.has(d) ? `Scans: ${byDay.get(d)!.map((s) => fmtTime(s.at)).join(", ")} (${[...new Set(byDay.get(d)!.map((s) => s.device))].join(", ")})` : "No machine scans"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
