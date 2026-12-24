"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HandshakeIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, formatINR } from "@/lib/format";
import { CHECKIN_OUTCOME, PLACEMENT_FEE_STATUS, PLACEMENT_STATUS, type CheckIn, type Placement } from "@/lib/recruitment";
import type { Paginated } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, FilterSelect, PageHeader, Skeleton, ViewBar } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { errorsOf } from "@/features/it/common";
import { SectionTabs } from "@/features/recruitment/nav";

export default function PlacementsPage() {
  return <RequireCapability cap="view_recruitment"><Suspense fallback={<Skeleton className="h-96" />}><Placements /></Suspense></RequireCapability>;
}

function Placements() {
  const params = useSearchParams();
  const focus = Number(params.get("focus")) || null;
  const [filter, setFilter] = useState(params.get("due") ? "due" : "");
  const q = useQuery({
    queryKey: ["placements", filter],
    queryFn: () => api.get<Paginated<Placement>>("/recruitment/placements", {
      page_size: 100, ...(filter === "due" ? { check_ins_due: "1" } : filter === "replacement" ? { replacement_due: "1" } : filter ? { status: filter } : {}),
    }),
  });
  return (
    <div>
      <PageHeader icon={<HandshakeIcon />} title="Placements" description="Candidates who joined, with follow-up check-ins through the replacement guarantee.">
        <SectionTabs section="recruitment" />
      </PageHeader>
      <ViewBar className="mb-3">
        <FilterSelect label="Show" value={filter} onChange={setFilter}>
          <option value="">All placements</option><option value="due">Check-ins due</option><option value="ACTIVE">In guarantee</option>
          <option value="COMPLETED">Guarantee completed</option><option value="LEFT">Left early</option><option value="replacement">Replacement owed</option>
        </FilterSelect>
      </ViewBar>
      {q.isError ? <EmptyState title="Couldn't load placements" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-64" /> : q.data.results.length === 0 ? (
        <EmptyState icon={<HandshakeIcon />} title="No placements" description="Joining a candidate creates one." />
      ) : (
        <div className="flex flex-col gap-3">{q.data.results.map((p) => <PlacementCard key={p.id} p={p} focused={focus === p.id} />)}</div>
      )}
    </div>
  );
}

function PlacementCard({ p, focused }: { p: Placement; focused: boolean }) {
  const qc = useQueryClient();
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null);
  const [leaving, setLeaving] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["placements"] });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: Record<string, unknown> }) => api.post(`/recruitment/placements/${p.id}/${path}`, body),
    onSuccess: () => { refresh(); setLeaving(false); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const today = new Date().toISOString().slice(0, 10);
  const st = PLACEMENT_STATUS[p.status];
  return (
    <div className={cn("rounded-lg px-4 py-3 shadow-[inset_0_0_0_1px_var(--border)]", focused && "shadow-[inset_0_0_0_2px_var(--color-primary)]")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_14rem]">
          <p className="truncate"><Link href={`/recruitment/candidates/${p.candidate.id}`} className="font-medium hover:underline">{p.candidate.name}</Link> <span className="text-muted">joined {p.employer.name} as {p.vacancy.title}</span></p>
          <p className="text-[12px] text-muted">
            {fmtDate(p.joined_on)} · {p.salary_currency} {Number(p.salary).toLocaleString("en-IN")} / {p.salary_period === "MONTH" ? "month" : "year"}
            {p.guarantee_until && ` · guarantee to ${fmtDate(p.guarantee_until)}`}
            {p.placement_fee !== undefined && ` · fee ${formatINR(p.placement_fee)} (${PLACEMENT_FEE_STATUS[p.fee_status ?? "NONE"]?.toLowerCase()})`}
          </p>
          {p.left_reason && <p className="text-[12px] text-danger-fg">Left {fmtDate(p.left_on)}: {p.left_reason}{p.replacement_due && " · replacement owed"}</p>}
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.can_edit && p.status === "ACTIVE" && <Button size="sm" variant="ghost" onClick={() => setLeaving(true)}>Left early…</Button>}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {p.check_ins.map((ci) => {
          const due = !ci.done_at && ci.due_on <= today;
          return (
            <button key={ci.id} type="button" disabled={!p.can_edit || !!ci.done_at || p.status === "LEFT"} onClick={() => setCheckIn(ci)}
              className={cn("rounded-md px-2 py-1 text-left text-[12px] shadow-[inset_0_0_0_1px_var(--border)] enabled:hover:bg-hover", due && "shadow-[inset_0_0_0_1px_var(--color-danger)]")}>
              <span className="font-medium">{ci.label}</span> <span className="text-muted">{fmtDate(ci.due_on, "d MMM")}</span>
              <span className={cn("ml-1", ci.outcome === "SETTLED" ? "text-success" : ci.outcome ? "text-danger-fg" : due ? "text-danger-fg" : "text-subtle")}>{ci.done_at ? CHECKIN_OUTCOME[ci.outcome] : due ? "due" : "upcoming"}</span>
            </button>
          );
        })}
      </div>
      {checkIn && <CheckInDialog p={p} ci={checkIn} onClose={() => setCheckIn(null)} onDone={refresh} />}
      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title={`${p.candidate.name} left ${p.employer.name}`} description={p.guarantee_until && p.guarantee_until >= today ? "Within the guarantee: a free replacement is owed and the vacancy reopens." : undefined}
        noteLabel="Why did they leave?" noteRequired danger confirmLabel="Record" loading={act.isPending} onConfirm={(reason) => act.mutate({ path: "left", body: { reason } })} />
    </div>
  );
}

function CheckInDialog({ p, ci, onClose, onDone }: { p: Placement; ci: CheckIn; onClose: () => void; onDone: () => void }) {
  const [outcome, setOutcome] = useState("SETTLED");
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => api.post(`/recruitment/placements/${p.id}/check-ins/${ci.id}`, { outcome, note }),
    onSuccess: () => { toast.success("Check-in recorded"); onDone(); onClose(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${ci.label} check-in: ${p.candidate.name}`} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" missing={outcome !== "SETTLED" && !note.trim() && "Add a note"} loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="How are they doing?"><Select value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="SETTLED">Settled in</option><option value="CONCERN">Concern raised</option><option value="LEFT">Has left</option></Select></Field>
        <Field label="Note" required={outcome !== "SETTLED"}><Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
