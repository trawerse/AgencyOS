"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, LockIcon, PlusIcon, ShieldCheckIcon, TextTIcon, UsersIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useOnChange, useRoles } from "@/lib/hooks";
import { roleTone } from "@/lib/meta";
import { useMe } from "@/lib/session";
import type { RoleDef } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Section } from "@/features/settings/section";

export default function RolesPage() {
  return <RequireCapability cap="view_roles"><Roles /></RequireCapability>;
}

function Roles() {
  const me = useMe();
  const router = useRouter();
  const roles = useRoles();
  const [creating, setCreating] = useState<RoleDef | "new" | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Section title="Roles" description="Each role grants actions per module, with a scope: own records, team, business unit, department or the whole organisation."
        action={me.capabilities.manage_roles && <Button size="sm" variant="primary" onClick={() => setCreating("new")}><PlusIcon /> New role</Button>}>
        {!roles.data ? <Skeleton className="h-80" /> : (
          <Table hide={{ sm: [2, 3] }}>
            <thead><tr><Th icon={<TextTIcon />}>Role</Th><Th>Level</Th><Th icon={<ShieldCheckIcon />}>Type</Th><Th icon={<UsersIcon />} align="right">People</Th><Th /></tr></thead>
            <tbody>
              {roles.data.map((r) => (
                <Tr key={r.id} onClick={() => router.push(`/settings/roles/${r.id}`)}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <Badge tone={roleTone(r.code)}>{r.name}</Badge>
                      {!r.is_active && <Badge tone="slate">Archived</Badge>}
                    </div>
                    {r.description && <p className="mt-0.5 line-clamp-1 text-[12px] text-muted">{r.description}</p>}
                  </Td>
                  <Td className="whitespace-nowrap text-muted">{r.level_label}</Td>
                  <Td className="whitespace-nowrap text-[13px] text-muted">
                    {r.is_system ? <span className="flex items-center gap-1"><LockIcon className="size-3.5" />Built-in</span> : "Custom"}
                    {r.is_privileged && " · MFA"}
                  </Td>
                  <Td align="right" className="tabular">{r.member_count}</Td>
                  <Td align="right">{me.capabilities.manage_roles && (
                    <Button size="icon-sm" variant="ghost" aria-label={`Duplicate ${r.name}`} onClick={(e) => { e.stopPropagation(); setCreating(r); }}><CopyIcon /></Button>
                  )}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
      <NewRoleDialog source={creating} onClose={() => setCreating(null)} onCreated={(id) => router.push(`/settings/roles/${id}`)} />
    </div>
  );
}

function NewRoleDialog({ source, onClose, onCreated }: { source: RoleDef | "new" | null; onClose: () => void; onCreated: (id: number) => void }) {
  const qc = useQueryClient();
  const copy = source && source !== "new" ? source : null;
  const [f, setF] = useState({ name: "", code: "", description: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useOnChange(source, () => {
    setErrors({});
    setF(copy ? { name: `${copy.name} (copy)`, code: `${copy.code}_copy`, description: copy.description } : { name: "", code: "", description: "" });
  });
  const save = useMutation({
    mutationFn: () => copy ? api.post<RoleDef>(`/roles/${copy.id}/duplicate`, f) : api.post<RoleDef>("/roles", { ...f, level: 70 }),
    meta: { form: true },
    onSuccess: (r) => { toast.success("Role created"); qc.invalidateQueries({ queryKey: ["roles"] }); onClose(); onCreated(r.id); },
    onError: (e) => e instanceof ApiError && setErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]]))),
  });
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  return (
    <Dialog open={!!source} onOpenChange={(o) => !o && onClose()} title={copy ? `Duplicate ${copy.name}` : "New role"}
      description={copy ? "Starts with the same permissions; adjust them next." : "Starts with no permissions; grant them next."}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" missing={[!f.name && "Enter a name", !f.code && "Enter a code"]} loading={save.isPending} onClick={() => save.mutate()}>Create</Button></>}>
      <div className="grid gap-4">
        <Field label="Name" required error={errors.name}><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, code: copy ? f.code : slug(e.target.value) })} /></Field>
        <Field label="Code" required error={errors.code} hint="Lowercase identifier used in exports"><Input value={f.code} onChange={(e) => setF({ ...f, code: slug(e.target.value) })} className="font-mono" /></Field>
        <Field label="Description" error={errors.description}><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
