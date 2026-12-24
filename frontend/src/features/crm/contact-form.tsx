"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { Contact } from "@/lib/crm";
import { useBusinessUnits, useDepartments, useOnChange } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";

export const CONTACT_KIND: Record<string, string> = {
  PROSPECT: "Prospect", CUSTOMER: "Customer", STUDENT: "Student", ALUMNI: "Alumni", CANDIDATE: "Candidate", EMPLOYER: "Employer", PARTNER: "Partner",
};

const blank = { name: "", phone: "", email: "", whatsapp: "", company: "", occupation: "", city: "", state: "", address: "", notes: "", marketing_consent: false, department_id: "", business_unit_id: "", kind: "PROSPECT" };
type Form = typeof blank;

/** New or edit contact. Creating someone who already exists (same phone/email) links them to your division instead. */
export function ContactFormDialog({ open, onOpenChange, contact }: { open: boolean; onOpenChange: (o: boolean) => void; contact?: Contact }) {
  const me = useMe();
  const qc = useQueryClient();
  const router = useRouter();
  const depts = useDepartments();
  const units = useBusinessUnits();
  const [f, setF] = useState<Form>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const central = hasPermission(me, "leads.transfer", "all") || !!me.permissions["marketing.view"];

  useOnChange(open ? `open-${contact?.id ?? "new"}` : null, () => {
    setErrors({});
    setF(contact
      ? { ...blank, ...Object.fromEntries(Object.keys(blank).filter((k) => k in contact).map((k) => [k, (contact as unknown as Record<string, unknown>)[k] ?? ""])) as Partial<Form>, marketing_consent: contact.marketing_consent }
      : { ...blank, department_id: me.department ? String(me.department.id) : "", business_unit_id: me.business_unit ? String(me.business_unit.id) : "" });
  });

  const save = useMutation({
    mutationFn: () => {
      const { department_id, business_unit_id, kind, ...rest } = f;
      return contact
        ? api.patch<Contact>(`/crm/contacts/${contact.id}`, { ...rest, version: contact.version })
        : api.post<Contact>("/crm/contacts", { ...rest, kind, department_id: department_id ? Number(department_id) : null, business_unit_id: business_unit_id ? Number(business_unit_id) : null });
    },
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["contacts"] });
      qc.invalidateQueries({ queryKey: ["contact", c.id] });
      toast.success(contact ? "Saved" : c.matched_existing ? `${c.name} already existed — linked to your division` : "Contact added");
      onOpenChange(false);
      if (!contact) router.push(`/contacts/${c.id}`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.body && typeof e.body === "object") {
        setErrors(Object.fromEntries(Object.entries(e.body as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.join(" ") : String(v)])));
      }
      toast.error(errorMessage(e));
    },
  });

  const deptUnits = (units.data ?? []).filter((u) => String(u.department_id) === f.department_id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={contact ? "Edit contact" : "New contact"} size="md"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" missing={!f.name.trim() && "Enter a name"} disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required error={errors.name} className="sm:col-span-2"><Input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label="Phone" error={errors.phone}><Input type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label="Email" error={errors.email}><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
        <Field label="WhatsApp"><Input type="tel" value={f.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} /></Field>
        <Field label="Company"><Input value={f.company} onChange={(e) => set("company", e.target.value)} /></Field>
        <Field label="Occupation"><Input value={f.occupation} onChange={(e) => set("occupation", e.target.value)} /></Field>
        <Field label="City"><Input value={f.city} onChange={(e) => set("city", e.target.value)} /></Field>
        {!contact && (
          <>
            <Field label="Department" error={errors.department_id}>
              <Select value={f.department_id} onChange={(e) => { set("department_id", e.target.value); set("business_unit_id", ""); }}>
                {(depts.data ?? []).filter((d) => central || d.id === me.department?.id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label="Business unit">
              <Select value={f.business_unit_id} onChange={(e) => set("business_unit_id", e.target.value)}>
                <option value="">Whole department</option>
                {deptUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </Field>
            <Field label="Relationship">
              <Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
                {Object.entries(CONTACT_KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
          </>
        )}
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-[14px] sm:col-span-2">
          <Checkbox checked={f.marketing_consent} onChange={(e) => set("marketing_consent", e.target.checked)} /> Agreed to receive marketing messages
        </label>
      </div>
    </Dialog>
  );
}
