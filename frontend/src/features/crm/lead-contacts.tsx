"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { LeadContact } from "@/lib/crm";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/misc";

const blank = { name: "", phone: "", email: "", note: "" };
const link = "underline decoration-[var(--border-strong)] underline-offset-2";

/** Other people to reach about a lead: a parent, a colleague, the accounts desk. */
export function LeadContacts({ leadId, canEdit }: { leadId: number; canEdit: boolean }) {
  const qc = useQueryClient();
  const key = ["lead-contacts", leadId];
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState(blank);
  const [removing, setRemoving] = useState<LeadContact | null>(null);
  const contacts = useQuery({ queryKey: key, queryFn: () => api.get<LeadContact[]>(`/crm/leads/${leadId}/contacts`) });
  const add = useMutation({
    mutationFn: () => api.post<LeadContact>(`/crm/leads/${leadId}/contacts`, f),
    meta: { form: true },
    onSuccess: () => { toast.success("Contact added"); setAdding(false); setF(blank); qc.invalidateQueries({ queryKey: key }); },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/crm/leads/${leadId}/contacts/${id}`),
    onSuccess: () => { setRemoving(null); qc.invalidateQueries({ queryKey: key }); },
  });
  const err = (k: string) => (add.error instanceof ApiError ? add.error.field(k) : undefined);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const rows = contacts.data ?? [];
  if (!rows.length && !canEdit) return null;
  return (
    <section className="mt-8 px-1.5">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-[12px] font-medium text-subtle">Other contacts</h2>
        {canEdit && <Button size="sm" variant="ghost" onClick={() => { add.reset(); setF(blank); setAdding(true); }}><PlusIcon /> Add</Button>}
      </div>
      {!rows.length ? <p className="text-[14px] text-subtle">{contacts.isError ? "Couldn't load the contacts." : "Nobody else yet."}</p> : (
        <ul className="rows">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-2 text-[14px]">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c.name}{c.note && <span className="ml-1.5 font-normal text-muted">{c.note}</span>}</span>
                <span className="flex flex-wrap gap-x-3 text-[13px] text-muted">
                  {c.phone && <a className={link} href={`tel:${c.phone}`}>{c.phone}</a>}
                  {c.email && <a className={link} href={`mailto:${c.email}`}>{c.email}</a>}
                </span>
              </span>
              {canEdit && <Button size="icon" variant="ghost" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)}><TrashIcon /></Button>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Remove ${removing?.name ?? "contact"}?`} description="Their details are deleted for good."
        confirmLabel="Remove" danger loading={remove.isPending} onConfirm={() => removing && remove.mutate(removing.id)} />
      <Dialog open={adding} onOpenChange={setAdding} title="Add a contact" size="sm"
        footer={<><Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" type="submit" form="lead-contact-form" loading={add.isPending}>Add</Button></>}>
        <form id="lead-contact-form" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label="Name" required error={err("name")}><Input autoFocus maxLength={160} value={f.name} onChange={set("name")} /></Field>
          <Field label="Phone" error={err("phone")}><Input type="tel" maxLength={32} value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Email" error={err("email")}><Input type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Who they are" error={err("note")}><Input maxLength={200} value={f.note} onChange={set("note")} placeholder="Father, purchase manager…" /></Field>
        </form>
      </Dialog>
    </section>
  );
}
