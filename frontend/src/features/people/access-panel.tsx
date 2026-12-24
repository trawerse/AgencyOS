"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BuildingsIcon, DesktopIcon, DeviceMobileIcon, KeyIcon, LockOpenIcon, PlusIcon, ShieldCheckIcon, SignOutIcon, TrashIcon, XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { fmtDate, fmtRelative } from "@/lib/format";
import { useBusinessUnits, useDepartments, useOnChange, useRoles, useTeams } from "@/lib/hooks";
import { roleTone } from "@/lib/meta";
import { useMe } from "@/lib/session";
import type { DepartmentGrant, LoginEvent, RoleAssignment, User, UserSession } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, Skeleton } from "@/components/ui/misc";

const OUTCOME: Record<LoginEvent["outcome"], { label: string; tone: "green" | "red" | "amber" | "slate" }> = {
  SUCCESS: { label: "Signed in", tone: "green" }, FAILED: { label: "Wrong password", tone: "red" },
  LOCKED: { label: "Locked out", tone: "red" }, INACTIVE: { label: "Deactivated", tone: "amber" },
  MFA_FAILED: { label: "Wrong code", tone: "amber" }, LOGOUT: { label: "Signed out", tone: "slate" },
};

function Section({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-end justify-between gap-3 border-b border-[var(--border)] pb-2">
        <div>
          <h2 className="text-[16px] font-semibold">{title}</h2>
          {description && <p className="text-[13px] text-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Roles (with their department / business unit / team anchors), extra department access and account security. */
export function AccessPanel({ user }: { user: User }) {
  const me = useMe();
  const qc = useQueryClient();
  const base = `/users/${user.id}`;
  const canEditRoles = me.capabilities.manage_roles || me.capabilities.manage_users;
  const canGrantDepts = me.capabilities.manage_roles;
  const canSecure = me.capabilities.manage_users;

  const roles = useQuery({ queryKey: ["user", user.id, "roles"], queryFn: () => api.get<RoleAssignment[]>(`${base}/roles`) });
  const grants = useQuery({ queryKey: ["user", user.id, "dept-access"], queryFn: () => api.get<DepartmentGrant[]>(`${base}/department-access`) });
  const sessions = useQuery({ queryKey: ["user", user.id, "sessions"], queryFn: () => api.get<UserSession[]>(`${base}/sessions`), enabled: canSecure, retry: false });
  const history = useQuery({ queryKey: ["user", user.id, "logins"], queryFn: () => api.get<LoginEvent[]>(`${base}/login-history`), enabled: canSecure, retry: false });

  const [editing, setEditing] = useState(false);
  const [granting, setGranting] = useState(false);
  const [confirm, setConfirm] = useState<null | "unlock" | "mfa" | "sessions">(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["user", user.id] });

  const revokeGrant = useMutation({
    mutationFn: (id: number) => api.del(`${base}/department-access/${id}`),
    onSuccess: () => { toast.success("Access removed"); refresh(); },
  });
  const action = useMutation({
    mutationFn: (kind: "unlock" | "mfa" | "sessions") =>
      api.post(kind === "unlock" ? `${base}/unlock` : kind === "mfa" ? `${base}/reset-mfa` : `${base}/revoke-sessions`),
    onSuccess: (_d, kind) => {
      toast.success(kind === "unlock" ? "Account unlocked" : kind === "mfa" ? "Two-factor reset; they'll set it up again at next sign-in" : "Signed out everywhere");
      setConfirm(null); refresh(); qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => { toast.error(errorMessage(e)); setConfirm(null); },
  });

  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <Section title="Roles" description="What they can do, and over which department, business unit or team."
        action={canEditRoles && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit roles</Button>}>
        {!roles.data ? <Skeleton className="h-16" /> : roles.data.length === 0 ? <EmptyState title="No roles" description="They can sign in but see almost nothing." /> : (
          <div className="rows">
            {roles.data.map((a) => (
              <div key={a.id} className="flex min-h-[37px] flex-wrap items-center gap-2 px-1 py-1.5 text-[14px]">
                <Badge tone={roleTone(a.role.code)}>{a.role.name}</Badge>
                {a.role.is_privileged && <span title="Privileged: requires two-factor authentication" className="text-subtle"><ShieldCheckIcon className="size-4" /></span>}
                <span className="text-[13px] text-muted">
                  {[a.department?.name, a.business_unit?.name, a.team?.name].filter(Boolean).join(" · ") || "Anchored to their own department"}
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Additional department access" description="Explicit, optionally time-limited access to another department's records."
        action={canGrantDepts && <Button size="sm" variant="ghost" onClick={() => setGranting(true)}><PlusIcon /> Grant</Button>}>
        {!grants.data ? <Skeleton className="h-12" /> : grants.data.length === 0 ? <p className="px-1 py-2 text-[14px] text-subtle">None. They see only what their roles allow.</p> : (
          <div className="rows">
            {grants.data.map((g) => (
              <div key={g.id} className="flex min-h-[37px] items-center gap-2 px-1 py-1.5 text-[14px]">
                <BuildingsIcon className="size-4 shrink-0 text-subtle" />
                <span className="min-w-0 flex-1 truncate">{g.department.name}{g.business_unit && ` · ${g.business_unit.name}`}
                  {g.reason && <span className="text-[13px] text-muted"> · {g.reason}</span>}</span>
                <span className="shrink-0 text-[12px] text-muted">{g.expires_at ? `Until ${fmtDate(g.expires_at)}` : "No expiry"}</span>
                {canGrantDepts && <Button size="icon" variant="ghost" aria-label="Remove access" onClick={() => revokeGrant.mutate(g.id)}><XIcon /></Button>}
              </div>
            ))}
          </div>
        )}
      </Section>

      {canSecure && (
        <Section title="Account security" description="Sign-in protection, devices and history.">
          {user.is_locked && (
            <Callout tone="red" icon={<LockOpenIcon />} className="mb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Locked after repeated failed sign-ins.</span>
                <Button size="sm" onClick={() => setConfirm("unlock")}>Unlock now</Button>
              </div>
            </Callout>
          )}
          <div className="mb-4 flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" onClick={() => setConfirm("mfa")}><KeyIcon /> Reset two-factor</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm("sessions")}><SignOutIcon /> Sign out everywhere</Button>
          </div>
          <p className="mb-1 text-[12px] font-medium text-subtle">Active sessions</p>
          {!sessions.data ? <Skeleton className="h-12" /> : sessions.data.length === 0 ? <p className="px-1 py-2 text-[14px] text-subtle">Not signed in anywhere.</p> : (
            <div className="rows mb-6">
              {sessions.data.map((s) => (
                <div key={s.id} className="flex min-h-[37px] items-center gap-2 px-1 py-1.5 text-[14px]">
                  {s.kind === "MOBILE" ? <DeviceMobileIcon className="size-4 text-subtle" /> : <DesktopIcon className="size-4 text-subtle" />}
                  <span className="min-w-0 flex-1 truncate">{s.device_name || "Unknown device"}</span>
                  <span className="text-[12px] text-muted tabular">{s.ip}</span>
                  <span className="w-24 text-right text-[12px] text-muted">{fmtRelative(s.last_seen_at)}</span>
                </div>
              ))}
            </div>
          )}
          <p className="mb-1 text-[12px] font-medium text-subtle">Recent sign-ins</p>
          {!history.data ? <Skeleton className="h-24" /> : <LoginHistory events={history.data.slice(0, 15)} />}
        </Section>
      )}

      <RolesDialog open={editing} onOpenChange={setEditing} user={user} current={roles.data ?? []} onSaved={refresh} />
      <GrantDialog open={granting} onOpenChange={setGranting} user={user} onSaved={refresh} />
      <ConfirmDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)} loading={action.isPending}
        title={confirm === "unlock" ? `Unlock ${user.full_name}?` : confirm === "mfa" ? "Reset two-factor authentication?" : "Sign out of every device?"}
        description={confirm === "mfa" ? "Their authenticator and recovery codes stop working, and every session ends. Do this only after confirming who's asking." : confirm === "sessions" ? "Every browser and mobile app they use is signed out immediately." : "They can try signing in again straight away."}
        confirmLabel={confirm === "unlock" ? "Unlock" : confirm === "mfa" ? "Reset" : "Sign out"} danger={confirm !== "unlock"}
        onConfirm={() => confirm && action.mutate(confirm)} />
    </div>
  );
}

export function LoginHistory({ events }: { events: LoginEvent[] }) {
  if (events.length === 0) return <p className="px-1 py-2 text-[14px] text-subtle">No sign-ins yet.</p>;
  return (
    <div className="rows">
      {events.map((e) => (
        <div key={e.id} className="flex min-h-[37px] items-center gap-3 px-1 py-1.5 text-[14px]">
          <span className="w-32 shrink-0 text-[12px] text-muted tabular">{fmtDate(e.created_at, "d MMM, HH:mm")}</span>
          <Badge tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].label}</Badge>
          <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{e.channel === "MOBILE" ? "Mobile app" : "Web"} · {e.ip ?? "unknown IP"}</span>
        </div>
      ))}
    </div>
  );
}

interface Row { role_id: string; department_id: string; business_unit_id: string; team_id: string }

function RolesDialog({ open, onOpenChange, user, current, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; user: User; current: RoleAssignment[]; onSaved: () => void;
}) {
  const roles = useRoles(open);
  const depts = useDepartments();
  const bus = useBusinessUnits();
  const teams = useTeams();
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  useOnChange(open, () => {
    setError(null);
    setRows(current.map((a) => ({
      role_id: String(a.role.id), department_id: a.department ? String(a.department.id) : "",
      business_unit_id: a.business_unit ? String(a.business_unit.id) : "", team_id: a.team ? String(a.team.id) : "",
    })));
  });
  const save = useMutation({
    mutationFn: () => api.put(`/users/${user.id}/roles`, {
      assignments: rows.filter((r) => r.role_id).map((r) => ({
        role_id: Number(r.role_id), department_id: r.department_id ? Number(r.department_id) : null,
        business_unit_id: r.business_unit_id ? Number(r.business_unit_id) : null, team_id: r.team_id ? Number(r.team_id) : null,
      })),
    }),
    onSuccess: () => { toast.success("Roles updated"); onSaved(); onOpenChange(false); },
    onError: (e) => setError(e instanceof ApiError ? e.field("assignments") ?? e.field("roles") ?? e.message : errorMessage(e)),
  });
  const set = (i: number, k: keyof Row, v: string) => setRows((rs) => rs.map((r, j) => {
    if (j !== i) return r;
    const next = { ...r, [k]: v };
    if (k === "department_id") { next.business_unit_id = ""; next.team_id = ""; }
    return next;
  }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={`Roles for ${user.full_name}`}
      description="Anchor a role to scope it: a Department Head anchored to FyndAds sees FyndAds and its business units only."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="flex flex-col gap-3">
        {rows.map((r, i) => {
          const dept = Number(r.department_id) || null;
          return (
            <div key={i} className="grid gap-2 rounded-lg border border-[var(--border)] p-3 sm:grid-cols-[1.3fr_1fr_1fr_1fr_auto]">
              <Select aria-label="Role" value={r.role_id} onChange={(e) => set(i, "role_id", e.target.value)}>
                <option value="">Choose a role…</option>
                {roles.data?.filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
              <Select aria-label="Department" value={r.department_id} onChange={(e) => set(i, "department_id", e.target.value)}>
                <option value="">Own department</option>
                {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <Select aria-label="Business unit" value={r.business_unit_id} onChange={(e) => set(i, "business_unit_id", e.target.value)}>
                <option value="">Any unit</option>
                {bus.data?.filter((b) => !dept || b.department_id === dept).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select aria-label="Team" value={r.team_id} onChange={(e) => set(i, "team_id", e.target.value)}>
                <option value="">Any team</option>
                {teams.data?.filter((t) => !dept || t.department_id === dept).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
              <Button size="icon" variant="ghost" aria-label="Remove role" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><TrashIcon /></Button>
            </div>
          );
        })}
        <Button size="sm" variant="ghost" className="w-fit" onClick={() => setRows((rs) => [...rs, { role_id: "", department_id: "", business_unit_id: "", team_id: "" }])}><PlusIcon /> Add a role</Button>
        {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
        <p className="text-[12px] text-subtle">You can only grant roles whose access you already have. Changes are recorded in the audit log and the person is notified.</p>
      </div>
    </Dialog>
  );
}

function GrantDialog({ open, onOpenChange, user, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; user: User; onSaved: () => void }) {
  const depts = useDepartments();
  const bus = useBusinessUnits();
  const blank = { department_id: "", business_unit_id: "", expires_at: "", reason: "" };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useOnChange(open, () => { setF(blank); setErrors({}); });
  const save = useMutation({
    mutationFn: () => api.post(`/users/${user.id}/department-access`, {
      department_id: Number(f.department_id) || null, business_unit_id: f.business_unit_id ? Number(f.business_unit_id) : null,
      expires_at: f.expires_at ? new Date(`${f.expires_at}T23:59:00`).toISOString() : null, reason: f.reason,
    }),
    meta: { form: true },
    onSuccess: () => { toast.success("Access granted"); onSaved(); onOpenChange(false); },
    onError: (e) => e instanceof ApiError && setErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]]))),
  });
  const dept = Number(f.department_id) || null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Grant department access" description={`${user.full_name} will see this department's records as their roles allow.`}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" missing={!f.department_id && "Choose a department"} loading={save.isPending} onClick={() => save.mutate()}>Grant</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Department" required error={errors.department_id}>
          <Select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value, business_unit_id: "" })}>
            <option value="">Choose…</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <Field label="Business unit" hint="Leave empty for the whole department" error={errors.business_unit_id}>
          <Select value={f.business_unit_id} onChange={(e) => setF({ ...f, business_unit_id: e.target.value })} disabled={!dept}>
            <option value="">Whole department</option>{bus.data?.filter((b) => b.department_id === dept).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
        <Field label="Expires on" hint="Recommended for temporary work" error={errors.expires_at}><Input type="date" value={f.expires_at} onChange={(e) => setF({ ...f, expires_at: e.target.value })} /></Field>
        <Field label="Reason" error={errors.reason}><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Covering for a colleague" /></Field>
      </div>
    </Dialog>
  );
}
