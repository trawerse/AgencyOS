"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import { PhoneCallIcon } from "@phosphor-icons/react";
import { api, errorMessage } from "@/lib/api";
import { useDepartments } from "@/lib/hooks";
import { StatCard } from "@/components/ui/card";
import { EmptyState, FilterSelect, Skeleton, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";

interface Split { name: string; calls: number; connected: number }
interface Report {
  totals: {
    calls: number; connected: number; leads: number; minutes: number; whatsapp: number;
    outgoing_connected: number; outgoing_missed: number; incoming_connected: number; incoming_missed: number;
  };
  by_outcome: Split[]; by_source: Split[]; by_stage: Split[];
  people: { owner_id: number | null; name: string; calls: number; connected: number; leads: number; minutes: number }[];
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const time = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

export function CallReport() {
  const depts = useDepartments();
  const [range, setRange] = useState("30");
  const [dept, setDept] = useState("");
  const report = useQuery({
    queryKey: ["call-report", range, dept],
    queryFn: () => {
      const end = new Date();
      return api.get<Report>("/crm/reports/calls", { start: format(subDays(end, Number(range) - 1), "yyyy-MM-dd"), end: format(end, "yyyy-MM-dd"), department: dept || undefined });
    },
  });
  const r = report.data;
  const t = r?.totals;
  return (
    <div className="flex flex-col gap-6">
      <ViewBar>
        <FilterSelect label="Period" value={range} onChange={setRange}><option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></FilterSelect>
        <FilterSelect label="Department" value={dept} onChange={setDept}><option value="">Everyone I can see</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FilterSelect>
      </ViewBar>
      {report.isError ? <EmptyState icon={<PhoneCallIcon />} title="Couldn't load the call report" description={errorMessage(report.error)} /> : !r || !t ? <Skeleton className="h-64" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Calls" value={t.calls} hint={`${t.leads} lead${t.leads === 1 ? "" : "s"} called`} />
            <StatCard label="Connected" value={t.connected} hint={`${pct(t.connected, t.calls)} of calls`} />
            <StatCard label="Time on calls" value={time(t.minutes)} hint={t.connected ? `${Math.round(t.minutes / t.connected)}m per connected call` : undefined} />
            <StatCard label="WhatsApp logged" value={t.whatsapp} />
            <StatCard label="Outgoing connected" value={t.outgoing_connected} />
            <StatCard label="Outgoing not connected" value={t.outgoing_missed} />
            <StatCard label="Incoming connected" value={t.incoming_connected} />
            <StatCard label="Incoming not connected" value={t.incoming_missed} />
          </div>
          {t.calls === 0 ? <EmptyState icon={<PhoneCallIcon />} title="No calls in this period" description="Calls appear here as people log them on leads." /> : (
            <>
              <Table hide={{ sm: [4, 5] }}>
                <thead><tr><Th>Person</Th><Th align="right">Calls</Th><Th align="right">Connected</Th><Th align="right">Leads</Th><Th align="right">Time</Th></tr></thead>
                <tbody>
                  {r.people.map((p) => (
                    <Tr key={p.owner_id ?? 0}>
                      <Td className="font-medium">{p.name || "Unassigned"}</Td>
                      <Td align="right" className="tabular">{p.calls}</Td>
                      <Td align="right" className="tabular">{p.connected} <span className="text-muted">({pct(p.connected, p.calls)})</span></Td>
                      <Td align="right" className="tabular">{p.leads}</Td>
                      <Td align="right" className="tabular">{time(p.minutes)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <div className="grid gap-8 lg:grid-cols-3">
                <Bars title="By result" rows={r.by_outcome} />
                <Bars title="By lead source" rows={r.by_source} />
                <Bars title="By lead stage" rows={r.by_stage} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Bars({ title, rows }: { title: string; rows: Split[] }) {
  const max = rows[0]?.calls || 1;
  return (
    <section>
      <h2 className="mb-2 text-[14px] font-semibold">{title}</h2>
      <ul className="flex flex-col gap-2">
        {rows.map((s) => (
          <li key={s.name} className="text-[14px]">
            <div className="mb-0.5 flex justify-between gap-3"><span className="truncate">{s.name}</span><span className="text-[13px] text-muted tabular">{s.calls}</span></div>
            <div className="h-1.5 rounded-full bg-[var(--c-blue-bg)]"><div className="h-full rounded-full bg-[var(--c-blue)]" style={{ width: `${(s.calls / max) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}
