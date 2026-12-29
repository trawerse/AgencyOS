"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useDepartments, usePeoplePicker, useOnChange, useRoles } from "@/lib/hooks";
import { EMPLOYMENT_TYPE } from "@/lib/meta";
import type { User } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";

export function UserFormDialog({ open, onOpenChange, user }: { open: boolean; onOpenChange: (o: boolean) => void; user?: User }) {
  const qc = useQueryClient();
  const depts = useDepartments();
  const managers = usePeoplePicker();
  const roleList = useRoles(open && !user);
  const blank = {
    email: "", first_name: "", last_name: "", role: "employee", employee_code: "", job_title: "", phone: "",
    department_id: "", manager_id: "", employment_type: "FULL_TIME", hourly_cost: "0", weekly_capacity_hours: "40",
    joined_on: new Date().toISOString().slice(0, 10), password: "",
  };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useOnChange(open ? `u:${user?.id ?? "new"}` : null, () => {
    setErrors({});
    setF(user ? {
      email: user.email, first_name: user.first_name, last_name: user.last_name, role: user.role ?? "", employee_code: user.employee_code ?? "",
      job_title: user.job_title, phone: user.phone, department_id: user.department ? String(user.department.id) : "",
      manager_id: user.manager ? String(user.manager.id) : "", employment_type: user.employment_type, hourly_cost: user.hourly_cost ?? "0",
      weekly_capacity_hours: String(user.weekly_capacity_hours), joined_on: user.joined_on, password: "",
    } : blank);
  });

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        ...f, department_id: f.department_id ? Number(f.department_id) : null, manager_id: f.manager_id ? Number(f.manager_id) : null,
        employee_code: f.employee_code || null, weekly_capacity_hours: Number(f.weekly_capacity_hours) || 40,
      };
      if (!f.password) delete body.password;
      if (user) delete body.role; // roles change from the person's Access tab
      return user ? api.patch<User>(`/users/${user.id}`, body) : api.post<User>("/users", body);
    },
    meta: { form: true },
    onSuccess: () => {
      toast.success(user ? "Profile updated" : "Person added");
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["user"] });
      qc.invalidateQueries({ queryKey: ["people-picker"] });
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["departments"] });
      onOpenChange(false);
    },
    onError: (e) => e instanceof ApiError && setErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]]))),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={user ? `Edit ${user.full_name}` : "Add person"} size="lg"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="user-form" loading={save.isPending}>{user ? "Save changes" : "Add person"}</Button></>}>
      <form id="user-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="First name" required error={errors.first_name}><Input value={f.first_name} onChange={set("first_name")} autoFocus /></Field>
        <Field label="Last name" error={errors.last_name}><Input value={f.last_name} onChange={set("last_name")} /></Field>
        <Field label="Work email" required error={errors.email}><Input type="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="Phone" error={errors.phone}><Input value={f.phone} onChange={set("phone")} /></Field>
        <Field label="Job title" error={errors.job_title}><Input value={f.job_title} onChange={set("job_title")} placeholder="Senior Designer" /></Field>
        <Field label="Employee ID" error={errors.employee_code}><Input value={f.employee_code} onChange={set("employee_code")} placeholder="FBG-013" /></Field>
        {user ? (
          <Field label="Role" hint="Change roles and their scope from the Access tab">
            <Input value={user.role_name} disabled />
          </Field>
        ) : (
          <Field label="Role" required error={errors.role} hint="You can only grant roles within your own access">
            <Select value={f.role} onChange={set("role")}>
              {(roleList.data ?? []).filter((r) => r.is_active).map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
              {!roleList.data && <option value="employee">Employee</option>}
            </Select>
          </Field>
        )}
        <Field label="Department" error={errors.department_id}>
          <Select value={f.department_id} onChange={set("department_id")}><option value="">None</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
        </Field>
        <Field label="Reports to" error={errors.manager_id} hint="Approves their timesheets and leave">
          <Select value={f.manager_id} onChange={set("manager_id")}><option value="">No manager</option>{managers.data?.filter((m) => m.id !== user?.id).map((m) => <option key={m.id} value={m.id}>{m.full_name}{m.role_name ? ` · ${m.role_name}` : ""}</option>)}</Select>
        </Field>
        <Field label="Employment type">
          <Select value={f.employment_type} onChange={set("employment_type")}>{Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label="Joined on" error={errors.joined_on}><Input type="date" value={f.joined_on} onChange={set("joined_on")} /></Field>
        <Field label="Weekly capacity (hours)" error={errors.weekly_capacity_hours}><Input inputMode="numeric" value={f.weekly_capacity_hours} onChange={set("weekly_capacity_hours")} /></Field>
        <Field label="Hourly cost (₹)" error={errors.hourly_cost} hint="Private to HR and admins"><Input inputMode="decimal" value={f.hourly_cost} onChange={set("hourly_cost")} /></Field>
        <Field label={user ? "Reset password" : "Initial password"} required={!user} error={errors.password} hint={user ? "Leave blank to keep the current password" : "At least 8 characters; share it securely"}>
          <Input type="password" autoComplete="new-password" value={f.password} onChange={set("password")} />
        </Field>
      </form>
    </Dialog>
  );
}
