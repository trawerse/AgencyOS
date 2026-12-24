"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, UserCircleGearIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, fmtRelative } from "@/lib/format";
import { useDebounced, useOnChange } from "@/lib/hooks";
import type { Client, Paginated } from "@/lib/types";
import { RequireCapability } from "@/components/shell/guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { ConfirmDialog, EmptyState, FilterSelect, PageHeader, SearchInput, Skeleton, ViewBar } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { errorsOf, type Errors } from "@/features/it/common";

interface Account { id: number; contact: { id: number; name: string }; client: { id: number; name: string } | null; email: string; status: "INVITED" | "ACTIVE" | "DISABLED"; status_label: string; invite_expires_at: string | null; last_login_at: string | null; locked_until: string | null; created_at: string }
const TONE = { INVITED: "amber", ACTIVE: "green", DISABLED: "neutral" } as const;

/** Staff page: who can sign in to the customer portal, invitations and switching access off. */
export default function PortalAccessPage() {
  return <RequireCapability cap={["view_contacts", "view_academy", "view_recruitment", "view_admissions"]}><PortalAccess /></RequireCapability>;
}

function PortalAccess() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [inviting, setInviting] = useState(false);
  const [disabling, setDisabling] = useState<Account | null>(null);
  const s = useDebounced(search);
  const q = useQuery({ queryKey: ["portal-accounts", s, status], queryFn: () => api.get<Paginated<Account>>("/portal-accounts", { search: s || undefined, status: status || undefined, page_size: 200 }) });
  const done = (msg: string) => () => { toast.success(msg); setDisabling(null); qc.invalidateQueries({ queryKey: ["portal-accounts"] }); };
  const resend = useMutation({ mutationFn: (id: number) => api.post(`/portal-accounts/${id}/resend`), onSuccess: done("Invitation sent again") });
  const disable = useMutation({ mutationFn: (id: number) => api.post(`/portal-accounts/${id}/disable`), onSuccess: done("Portal access switched off") });
  const rows = q.data?.results ?? [];
  const [now] = useState(() => Date.now());
  return (
    <div>
      <PageHeader icon={<UserCircleGearIcon />} title="Portal access" description="Customers sign in to see their invoices, fees, certificates, applications and requested documents, and to pay online."
        actions={<Button variant="primary" onClick={() => setInviting(true)}><PlusIcon /> Invite</Button>} />
      <ViewBar className="mb-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name or email" />
        <FilterSelect label="Status" value={status} onChange={setStatus}><option value="">Any status</option><option value="INVITED">Invited</option><option value="ACTIVE">Active</option><option value="DISABLED">Switched off</option></FilterSelect>
      </ViewBar>
      {q.isError ? <EmptyState title="Couldn't load portal accounts" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-48" /> : rows.length === 0 ? <EmptyState icon={<UserCircleGearIcon />} title="No one has portal access yet" /> : (
        <Table hide={{ sm: [2, 4] }}>
          <thead><tr><Th>Person</Th><Th>Client</Th><Th>Status</Th><Th>Last sign-in</Th><Th /></tr></thead>
          <tbody>{rows.map((a) => {
            const expired = a.status === "INVITED" && a.invite_expires_at && new Date(a.invite_expires_at).getTime() < now;
            const locked = a.locked_until && new Date(a.locked_until).getTime() > now;
            return (
              <Tr key={a.id}>
                <Td className="font-medium">{a.contact.name}<div className="text-[12px] font-normal text-subtle">{a.email}</div></Td>
                <Td className="text-muted">{a.client?.name ?? "—"}</Td>
                <Td><Badge tone={expired ? "red" : TONE[a.status]}>{expired ? "Invite expired" : a.status_label}</Badge>{locked && <Badge tone="red" className="ml-1">Locked</Badge>}
                  {a.status === "INVITED" && !expired && a.invite_expires_at && <div className="text-[12px] text-subtle">until {fmtDate(a.invite_expires_at, "d MMM")}</div>}</Td>
                <Td className="text-muted">{a.last_login_at ? fmtRelative(a.last_login_at) : "Never"}</Td>
                <Td align="right"><div className="flex justify-end gap-1">
                  {a.status !== "ACTIVE" && <Button size="sm" loading={resend.isPending && resend.variables === a.id} onClick={() => resend.mutate(a.id)}>{a.status === "DISABLED" ? "Re-invite" : "Resend"}</Button>}
                  {a.status !== "DISABLED" && <Button size="sm" variant="ghost" onClick={() => setDisabling(a)}>Switch off</Button>}
                </div></Td>
              </Tr>
            );
          })}</tbody>
        </Table>
      )}
      <InviteDialog open={inviting} onOpenChange={setInviting} />
      <ConfirmDialog open={!!disabling} onOpenChange={(o) => !o && setDisabling(null)} title={`Switch off portal access for ${disabling?.contact.name ?? ""}?`} description="They're signed out everywhere and can't sign in until invited again." danger confirmLabel="Switch off" loading={disable.isPending} onConfirm={() => disabling && disable.mutate(disabling.id)} />
    </div>
  );
}

function InviteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [cs, setCs] = useState("");
  const [f, setF] = useState({ contact_id: "", email: "", client_id: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(open, () => { if (open) { setCs(""); setF({ contact_id: "", email: "", client_id: "" }); setErrors({}); } });
  const search = useDebounced(cs);
  const contacts = useQuery({ queryKey: ["contacts", "pick", search], queryFn: () => api.get<Paginated<{ id: number; name: string; email: string; phone: string }>>("/crm/contacts", { search: search || undefined, page_size: 20 }), enabled: open });
  const clients = useQuery({ queryKey: ["clients", "pick"], queryFn: () => api.get<Paginated<Client>>("/clients", { page_size: 200 }), enabled: open });
  const invite = useMutation({
    mutationFn: () => api.post("/portal-accounts", { contact_id: Number(f.contact_id), email: f.email, client_id: f.client_id ? Number(f.client_id) : null }),
    meta: { form: true },
    onSuccess: () => { toast.success("Invitation sent"); qc.invalidateQueries({ queryKey: ["portal-accounts"] }); onOpenChange(false); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Invite to the portal" description="They get an email with a link to set a password; it's valid for 7 days."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={invite.isPending} missing={!f.contact_id && "Choose the person to invite"} onClick={() => invite.mutate()}>Send invitation</Button></>}>
      <div className="grid gap-3">
        <Field label="Find the person" hint="Their CRM contact, student, candidate or applicant record"><Input value={cs} onChange={(e) => setCs(e.target.value)} placeholder="Name, email or phone" /></Field>
        <Field label="Person" required error={errors.contact_id}>
          <Select value={f.contact_id} onChange={(e) => { const c = contacts.data?.results.find((x) => String(x.id) === e.target.value); setF((x) => ({ ...x, contact_id: e.target.value, email: c?.email ?? x.email })); }}>
            <option value="">Choose…</option>{(contacts.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.email ? ` · ${c.email}` : c.phone ? ` · ${c.phone}` : ""}</option>)}
          </Select>
        </Field>
        <Field label="Email" error={errors.email} hint="Blank uses the email on their record"><Input type="email" value={f.email} onChange={(e) => setF((x) => ({ ...x, email: e.target.value }))} /></Field>
        <Field label="Client company" error={errors.client_id} hint="Optional: also show this company's invoices"><Select value={f.client_id} onChange={(e) => setF((x) => ({ ...x, client_id: e.target.value }))}><option value="">None</option>{(clients.data?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        {errors.detail && <p className="text-[13px] text-danger-fg">{errors.detail}</p>}
      </div>
    </Dialog>
  );
}
