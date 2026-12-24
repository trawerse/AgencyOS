"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BuildingsIcon, ShareNetworkIcon, UsersThreeIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useDepartments, usePeoplePicker, useTeams } from "@/lib/hooks";
import type { Share } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Segmented, Skeleton } from "@/components/ui/misc";

/** Notion-style Share button: explicit, optionally expiring access for a person, team or department (SRS §4.4). */
export function ShareButton({ entity, objectId, label }: { entity: string; objectId: number; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><ShareNetworkIcon /> Share</Button>
      {open && <ShareDialog entity={entity} objectId={objectId} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}

type Target = "user" | "team" | "department";

function ShareDialog({ entity, objectId, label, onClose }: { entity: string; objectId: number; label: string; onClose: () => void }) {
  const qc = useQueryClient();
  const key = ["shares", entity, objectId];
  const data = useQuery({ queryKey: key, queryFn: () => api.get<{ can_share: boolean; shares: Share[] }>("/shares", { entity, object_id: objectId }) });
  const people = usePeoplePicker();
  const teams = useTeams();
  const depts = useDepartments();
  const [target, setTarget] = useState<Target>("user");
  const [who, setWho] = useState("");
  const [access, setAccess] = useState<"READ" | "EDIT">("READ");
  const [expires, setExpires] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: () => api.post<{ can_share: boolean; shares: Share[] }>("/shares", {
      entity, object_id: objectId, access, reason, [`${target}_id`]: Number(who),
      expires_at: expires ? new Date(`${expires}T23:59:00`).toISOString() : null,
    }),
    onSuccess: (d) => { qc.setQueryData(key, d); setWho(""); setReason(""); setError(null); toast.success("Shared"); },
    onError: (e) => setError(e instanceof ApiError ? Object.values(e.fieldErrors)[0]?.[0] ?? e.message : errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del<{ can_share: boolean; shares: Share[] }>("/shares", { entity, object_id: objectId, share_id: id }),
    onSuccess: (d) => qc.setQueryData(key, d),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const options = target === "user" ? people.data?.map((p) => ({ id: p.id, name: p.full_name }))
    : target === "team" ? teams.data?.map((t) => ({ id: t.id, name: t.name })) : depts.data?.map((d) => ({ id: d.id, name: d.name }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Share ${label}`} size="md"
      description="People you share with get access to this record only, not the rest of your department.">
      {data.data?.can_share && (
        <div className="mb-5 flex flex-col gap-3">
          <Segmented<Target> size="sm" value={target} onChange={(v) => { setTarget(v); setWho(""); }} options={[
            { value: "user", label: "Person" }, { value: "team", label: "Team" }, { value: "department", label: "Department" },
          ]} />
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <Select aria-label="Share with" aria-required value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Choose…</option>{options?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
            <Select aria-label="Access" value={access} onChange={(e) => setAccess(e.target.value as "READ" | "EDIT")}>
              <option value="READ">Can view</option><option value="EDIT">Can edit</option>
            </Select>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Expires on" hint="Optional"><Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
            <Field label="Reason" hint="Shown in the audit log"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          </div>
          {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
          <Button variant="primary" size="sm" className="w-fit" missing={!who && "Choose who to share with"} loading={add.isPending} onClick={() => add.mutate()}>Share</Button>
        </div>
      )}
      <p className="mb-1 text-[12px] font-medium text-subtle">Shared with</p>
      {!data.data ? <Skeleton className="h-16" /> : data.data.shares.length === 0 ? <p className="py-2 text-[14px] text-subtle">Only people whose role covers this record.</p> : (
        <div className="rows">
          {data.data.shares.map((s) => (
            <div key={s.id} className="flex min-h-[40px] items-center gap-2 px-1 py-1.5 text-[14px]">
              {s.target.type === "user" ? <Avatar user={{ id: s.target.id, initials: s.target.initials ?? "?", full_name: s.target.name }} size="sm" />
                : s.target.type === "team" ? <UsersThreeIcon className="size-5 text-subtle" /> : <BuildingsIcon className="size-5 text-subtle" />}
              <div className="min-w-0 flex-1">
                <p className="truncate">{s.target.name}</p>
                <p className="truncate text-[12px] text-muted">by {s.shared_by ?? "someone"}{s.expires_at && ` · until ${fmtDate(s.expires_at)}`}{s.reason && ` · ${s.reason}`}</p>
              </div>
              <Badge tone={s.access === "EDIT" ? "blue" : "neutral"}>{s.access === "EDIT" ? "Can edit" : "Can view"}</Badge>
              <Button size="icon-sm" variant="ghost" aria-label={`Stop sharing with ${s.target.name}`} onClick={() => remove.mutate(s.id)}><XIcon /></Button>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
