"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowCounterClockwiseIcon, TrashIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import type { DeletedLead } from "@/lib/crm";
import { fmtDate } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import type { Paginated } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, PageHeader, SearchInput, Skeleton, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { StageBadge } from "@/features/crm/bits";

export default function LeadBinPage() {
  return <RequireCapability cap="view_leads"><LeadBin /></RequireCapability>;
}

interface Skipped { id: number; code: string; reason: string; duplicate: boolean }

function LeadBin() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const q = useDebounced(search);
  const bin = useQuery({ queryKey: ["leads", "bin", q, page], queryFn: () => api.get<Paginated<DeletedLead>>("/crm/leads/bin", { q, page, page_size: 50 }), placeholderData: (p) => p });
  const [duplicates, setDuplicates] = useState<Skipped[]>([]);
  const restore = useMutation({
    mutationFn: (v: { ids: number[]; allow_duplicate?: boolean }) => api.post<{ done: number; skipped: Skipped[] }>("/crm/leads/restore", v),
    onSuccess: (r) => {
      const why = r.skipped.slice(0, 3).map((s) => `${s.code}: ${s.reason}`).join("\n") || undefined;
      if (r.done) toast.success(`${r.done} lead${r.done === 1 ? "" : "s"} restored${r.skipped.length ? ` · ${r.skipped.length} skipped` : ""}`, { description: why });
      else if (r.skipped.some((s) => !s.duplicate) || !r.skipped.length) toast.error("Nothing was restored", { description: why });
      setDuplicates(r.skipped.filter((s) => s.duplicate));
      setSelected(new Set());
      setPage(1);
      for (const key of ["leads", "lead", "planner"]) qc.invalidateQueries({ queryKey: [key] });
    },
  });
  const rows = bin.data?.results ?? [];
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div>
      <PageHeader icon={<TrashIcon />} title="Lead bin" description="Deleted leads. Restoring one brings it back to the stage it was in."
        actions={<>
          <Link href="/leads"><Button size="sm" variant="ghost">Back to leads</Button></Link>
          {selected.size > 0 && <Button size="sm" variant="primary" loading={restore.isPending} onClick={() => restore.mutate({ ids: [...selected] })}><ArrowCounterClockwiseIcon /> Restore {selected.size}</Button>}
        </>}>
        <ViewBar><SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); setSelected(new Set()); }} placeholder="Name, ID, phone, email" className="sm:w-60" /></ViewBar>
      </PageHeader>
      {bin.isError ? <EmptyState icon={<TrashIcon />} title="Couldn't load the bin" description={errorMessage(bin.error)} /> : !bin.data ? <Skeleton className="h-64" /> : !rows.length ? (
        <EmptyState icon={<TrashIcon />} title={q ? "No deleted lead matches" : "The bin is empty"} description={q ? "Try a different search." : "Leads you delete will appear here."} />
      ) : (
        <>
          <Table hide={{ sm: [3, 4, 5], lg: [4] }}>
            <thead><tr>
              <Th className="w-8"><Checkbox aria-label="Select all" checked={all} onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))} /></Th>
              <Th>Lead</Th><Th>Stage</Th><Th>Owner</Th><Th>Deleted</Th><Th />
            </tr></thead>
            <tbody>
              {rows.map((l) => (
                <Tr key={l.id}>
                  <Td><Checkbox aria-label={`Select ${l.code}`} checked={selected.has(l.id)} onChange={() => toggle(l.id)} /></Td>
                  <Td><span className="block truncate font-medium">{l.name}</span><span className="block truncate text-[12px] text-muted"><span className="font-mono">{l.code}</span>{l.phone && ` · ${l.phone}`}</span></Td>
                  <Td><StageBadge stage={l.stage} /></Td>
                  <Td className="whitespace-nowrap">{l.owner?.full_name ?? <span className="text-subtle">Unassigned</span>}</Td>
                  <Td className="whitespace-nowrap text-muted">{fmtDate(l.deleted_at, "d MMM yyyy")}{l.deleted_by && ` by ${l.deleted_by.full_name}`}</Td>
                  <Td align="right"><Button size="sm" variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate({ ids: [l.id] })}><ArrowCounterClockwiseIcon /> Restore</Button></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          {bin.data.pages > 1 && (
            <div className="mt-3 flex items-center justify-end gap-1 text-[13px] text-muted">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => { setPage(page - 1); setSelected(new Set()); }}>Previous</Button>
              <span className="tabular">{page} / {bin.data.pages}</span>
              <Button size="sm" variant="ghost" disabled={page >= bin.data.pages} onClick={() => { setPage(page + 1); setSelected(new Set()); }}>Next</Button>
            </div>
          )}
        </>
      )}
      <ConfirmDialog open={duplicates.length > 0} onOpenChange={(o) => !o && setDuplicates([])}
        title={duplicates.length === 1 ? `Restore ${duplicates[0].code} as a duplicate?` : `Restore ${duplicates.length} leads as duplicates?`}
        description="An open lead with the same phone or email already exists in the department."
        confirmLabel="Restore anyway" reversible loading={restore.isPending} onConfirm={() => restore.mutate({ ids: duplicates.map((s) => s.id), allow_duplicate: true })} />
    </div>
  );
}
