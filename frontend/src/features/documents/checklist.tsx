"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, DotsThreeIcon, FileArrowUpIcon, FileIcon, ListChecksIcon, LockSimpleIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { DOC_STATUS, type DocumentsOut, type DocumentType, type PersonDocument } from "@/lib/documents";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, EmptyState, Skeleton } from "@/components/ui/misc";
import { errorsOf, type Errors } from "@/features/it/common";

/**
 * The document checklist of a candidate or student (Part C: checklist per pipeline with expiry tracking).
 * `base` is the record's API path, e.g. `/recruitment/candidates/12`; `entity` the attachment entity for scans.
 */
export function DocumentsPanel({ base, entity, canEdit, onChange }: { base: string; entity: string; canEdit: boolean; onChange?: () => void }) {
  const qc = useQueryClient();
  const key = ["documents", base];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<DocumentsOut>(`${base}/documents`) });
  const [recording, setRecording] = useState<PersonDocument | null>(null);
  const [closing, setClosing] = useState<{ doc: PersonDocument; verb: "reject" | "waive" } | null>(null);
  const [adding, setAdding] = useState(false);
  const [{ today, soon }] = useState(() => ({ today: new Date().toISOString().slice(0, 10), soon: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10) }));
  const done = (d: DocumentsOut) => { qc.setQueryData(key, d); onChange?.(); };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) => api.post<DocumentsOut>(`${base}/documents${path}`, body),
    onSuccess: (d) => { done(d); setClosing(null); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });
  const remove = useMutation({
    mutationFn: (doc: PersonDocument) => api.del<DocumentsOut>(`${base}/documents/${doc.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: key }); onChange?.(); },
    onError: (e) => toast.error(errorsOf(e).detail),
  });

  if (q.isError) return <EmptyState title="Couldn't load documents" description={errorsOf(q.error).detail} />;
  if (!q.data) return <Skeleton className="h-48" />;
  const { summary: s, results } = q.data;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted">
          <span className={cn("font-medium", s.complete ? "text-success" : "text-foreground")}>{s.verified} of {s.required} required verified</span>
          {s.outstanding.length > 0 && <> · still needed: {s.outstanding.join(", ")}</>}
          {s.expiring_soon > 0 && <> · <span className="text-warning">{s.expiring_soon} expiring within 30 days</span></>}
          {s.expired > 0 && <> · <span className="text-danger-fg">{s.expired} expired</span></>}
        </p>
        {canEdit && (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" loading={act.isPending && act.variables?.path === "/apply-checklist"} onClick={() => act.mutate({ path: "/apply-checklist" })}><ListChecksIcon /> Apply checklist</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(true)}><PlusIcon /> Add document</Button>
          </div>
        )}
      </div>
      {results.length === 0 ? (
        <EmptyState title="No documents yet" description="Apply the division's checklist to list what to collect." />
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-lg shadow-[inset_0_0_0_1px_var(--border)]">
          {results.map((d) => {
            const st = DOC_STATUS[d.status];
            const expiring = d.expires_on && d.status !== "EXPIRED" && d.expires_on >= today && d.expires_on <= soon;
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="truncate text-[14px]">
                    {d.document_type.name}
                    {d.is_required ? <span className="ml-1 text-danger-fg" title="Required">*</span> : <span className="ml-1.5 text-[12px] text-subtle">optional</span>}
                  </p>
                  <p className="truncate text-[12px] text-muted">
                    {d.restricted ? <span className="inline-flex items-center gap-1"><LockSimpleIcon className="size-3" /> ID details hidden</span> : (
                      [d.number && `No. ${d.number}`, d.issuing_country, d.expires_on && `expires ${fmtDate(d.expires_on)}`,
                        d.min_validity_months > 0 && !d.expires_on && `needs ${d.min_validity_months}+ months validity`].filter(Boolean).join(" · ") || "—"
                    )}
                    {d.status === "REJECTED" && d.rejection_reason && <span className="text-danger-fg"> · {d.rejection_reason}</span>}
                    {d.status === "WAIVED" && d.note && <> · {d.note}</>}
                  </p>
                </div>
                {d.has_attachment && <AttachmentLink doc={d} />}
                {expiring && <Badge tone="orange">Expiring soon</Badge>}
                <Badge tone={st.tone}>{st.label}</Badge>
                {canEdit && (
                  <Menu>
                    <MenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`Actions for ${d.document_type.name}`}><DotsThreeIcon /></Button></MenuTrigger>
                    <MenuContent>
                      {d.status !== "WAIVED" && <MenuItem onSelect={() => setRecording(d)}><FileArrowUpIcon /> {d.status === "PENDING" ? "Record received…" : "Edit details…"}</MenuItem>}
                      {d.status === "RECEIVED" && <MenuItem onSelect={() => act.mutate({ path: `/${d.id}/verify` })}><CheckIcon /> Verify</MenuItem>}
                      {(d.status === "RECEIVED" || d.status === "VERIFIED") && <MenuItem onSelect={() => setClosing({ doc: d, verb: "reject" })}><XIcon /> Reject…</MenuItem>}
                      {d.status === "WAIVED"
                        ? <MenuItem onSelect={() => api.patch<DocumentsOut>(`${base}/documents/${d.id}`, { reopen: true }).then(done, (e) => toast.error(errorsOf(e).detail))}>Reopen</MenuItem>
                        : d.status !== "VERIFIED" && <MenuItem onSelect={() => setClosing({ doc: d, verb: "waive" })}>Not needed…</MenuItem>}
                      {!d.is_required && d.status === "PENDING" && !d.has_attachment && <><MenuSeparator /><MenuItem danger onSelect={() => remove.mutate(d)}>Remove</MenuItem></>}
                    </MenuContent>
                  </Menu>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {recording && <RecordDialog base={base} entity={entity} doc={recording} onClose={() => setRecording(null)} onSaved={done} />}
      <ConfirmDialog open={!!closing} onOpenChange={(o) => !o && setClosing(null)}
        title={closing?.verb === "reject" ? `Reject ${closing.doc.document_type.name}?` : `Mark ${closing?.doc.document_type.name} as not needed?`}
        noteLabel={closing?.verb === "reject" ? "What's wrong with it?" : "Why isn't it needed?"}
        noteRequired={closing?.verb === "reject" || closing?.doc.is_required}
        confirmLabel={closing?.verb === "reject" ? "Reject" : "Not needed"} danger={closing?.verb === "reject"} loading={act.isPending}
        onConfirm={(reason) => closing && act.mutate({ path: `/${closing.doc.id}/${closing.verb}`, body: { reason } })} />
      <AddDocumentDialog open={adding} onOpenChange={setAdding} existing={results.map((d) => d.document_type.id)}
        onAdd={(id, required) => api.post<DocumentsOut>(`${base}/documents`, { document_type_id: id, is_required: required }).then((d) => { done(d); setAdding(false); }, (e) => toast.error(errorsOf(e).detail))} />
    </div>
  );
}

function AttachmentLink({ doc }: { doc: PersonDocument }) {
  if (!doc.attachment) return <span title="A scan is on file" className="text-subtle"><FileIcon className="size-4" /></span>;
  const open = async () => {
    try {
      const { url } = await api.get<{ url: string }>(`/attachments/${doc.attachment!.id}/download`);
      window.open(url, "_blank", "noopener");
    } catch (e) { toast.error(errorsOf(e).detail); }
  };
  return <Button size="icon-sm" variant="ghost" onClick={open} aria-label={`Open ${doc.attachment.name}`} title={doc.attachment.name}><FileIcon /></Button>;
}

function RecordDialog({ base, entity, doc, onClose, onSaved }: { base: string; entity: string; doc: PersonDocument; onClose: () => void; onSaved: (d: DocumentsOut) => void }) {
  const t = doc.document_type;
  const [f, setF] = useState({ number: doc.number ?? "", issuing_country: doc.issuing_country, issued_on: doc.issued_on ?? "", expires_on: doc.expires_on ?? "", note: doc.note });
  const [errors, setErrors] = useState<Errors>({});
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { received: true, issuing_country: f.issuing_country, note: f.note };
      if (t.has_number && !doc.restricted) body.number = f.number;
      if (f.issued_on || doc.issued_on) body.issued_on = f.issued_on || null;
      if (t.has_expiry) body.expires_on = f.expires_on || null;
      if (file) {
        const att = await api.upload<{ id: number }>("/attachments", { entity, object_id: doc.id }, file);
        body.attachment_id = att.id;
      }
      return api.patch<DocumentsOut>(`${base}/documents/${doc.id}`, body);
    },
    meta: { form: true },
    onSuccess: (d) => { onSaved(d); toast.success(`${t.name} recorded`); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.name} description={doc.min_validity_months ? `Must stay valid for at least ${doc.min_validity_months} months.` : t.description || undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save as received</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {t.has_number && !doc.restricted && <Field label="Number" error={errors.number}><Input value={f.number} onChange={set("number")} /></Field>}
        <Field label="Issuing country" error={errors.issuing_country}><Input value={f.issuing_country} onChange={set("issuing_country")} placeholder="India" /></Field>
        <Field label="Issued on" error={errors.issued_on}><Input type="date" value={f.issued_on} onChange={set("issued_on")} /></Field>
        {t.has_expiry && <Field label="Expires on" error={errors.expires_on}><Input type="date" value={f.expires_on} onChange={set("expires_on")} /></Field>}
        <Field label="Note" className="sm:col-span-2" error={errors.note}><Textarea rows={2} value={f.note} onChange={set("note")} /></Field>
        {!doc.restricted && (
          <div className="sm:col-span-2">
            <input ref={input} type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Button size="sm" variant="ghost" onClick={() => input.current?.click()}><FileArrowUpIcon /> {file ? file.name : doc.attachment ? `Replace ${doc.attachment.name}` : "Attach a scan"}</Button>
            {errors.attachment_id && <p className="mt-1 text-[12px] text-danger-fg">{errors.attachment_id}</p>}
          </div>
        )}
      </div>
      {errors.detail && !Object.keys(errors).some((k) => k !== "detail") && <p className="mt-3 text-[13px] text-danger-fg">{errors.detail}</p>}
    </Dialog>
  );
}

function AddDocumentDialog({ open, onOpenChange, existing, onAdd }: { open: boolean; onOpenChange: (o: boolean) => void; existing: number[]; onAdd: (id: number, required: boolean) => void }) {
  const types = useQuery({ queryKey: ["document-types"], queryFn: () => api.get<DocumentType[]>("/documents/types", { active: "1" }), enabled: open });
  const [id, setId] = useState("");
  const [required, setRequired] = useState(false);
  const options = (types.data ?? []).filter((t) => !existing.includes(t.id));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a document" size="sm"
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" missing={!id && "Choose a document"} onClick={() => onAdd(Number(id), required)}>Add</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Document" required><Select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose…</option>{options.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required before submission</label>
      </div>
    </Dialog>
  );
}
