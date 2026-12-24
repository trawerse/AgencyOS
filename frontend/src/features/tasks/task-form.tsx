"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useMyProjects, useOnChange } from "@/lib/hooks";
import { PRIORITY, TASK_STATUS } from "@/lib/meta";
import { useMe } from "@/lib/session";
import type { Priority, Project, TaskDetail, TaskStatus } from "@/lib/types";
import type { Milestone } from "@/lib/it";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useInvalidateTasks, useTaskPeek } from "./hooks";

const AUTO = "auto";

export function NewTaskDialog({
  open, onOpenChange, projectId, status = "TODO", assignToMe = false,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; projectId?: number; status?: TaskStatus;
  /** Default the assignee to the current user when they can take tasks on the project (used by My work, which only lists your tasks). */
  assignToMe?: boolean;
}) {
  const me = useMe();
  const projects = useMyProjects(open && !projectId);
  const invalidate = useInvalidateTasks();
  const { open: openTask } = useTaskPeek();
  // "auto" = "me if I can take tasks on the selected project, otherwise unassigned" until the user picks someone explicitly.
  const defaultAssignee = assignToMe ? AUTO : "";
  const [form, setForm] = useState({
    project_id: projectId ? String(projectId) : "", title: "", description: "", priority: "MEDIUM" as Priority,
    assignee_id: defaultAssignee, due_date: "", estimate_hours: "", status, milestone_id: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useOnChange(open ? `t:${projectId ?? ""}:${status}` : null, () => {
      setForm((f) => ({
        ...f, project_id: projectId ? String(projectId) : f.project_id, status, title: "", description: "",
        assignee_id: defaultAssignee, due_date: "", estimate_hours: "", milestone_id: "",
      }));
      setErrors({});
    });

  const pid = Number(form.project_id) || null;
  const project = useQuery({
    queryKey: ["project", pid],
    queryFn: () => api.get<Project>(`/projects/${pid}`),
    enabled: open && !!pid,
  });
  const canAssignOthers = project.data?.can_manage ?? false;
  const milestones = useQuery({
    queryKey: ["milestones", pid],
    queryFn: () => api.get<Milestone[]>("/milestones", { project: pid! }),
    enabled: open && !!pid && !!me.features?.["it-projects"] && canAssignOthers,
  });
  const openMilestones = (milestones.data ?? []).filter((m) => m.status !== "COMPLETED" && m.status !== "CANCELLED");
  const onProject = project.data ? [project.data.manager, ...project.data.members.filter((m) => m.id !== project.data!.manager.id)] : [];
  // Someone who manages the project without being on it (an administrator, a department head) can take tasks too.
  const people = canAssignOthers && !onProject.some((p) => p.id === me.id) ? [...onProject, me] : onProject;
  const allowedStatuses: TaskStatus[] = ["BACKLOG", "TODO", "IN_PROGRESS"];
  const canTakeIt = people.some((p) => p.id === me.id);
  const assigneeValue = form.assignee_id === AUTO ? (canTakeIt && canAssignOthers ? String(me.id) : "") : form.assignee_id;
  const noProjects = !projectId && projects.isSuccess && projects.data.length === 0;

  const create = useMutation({
    mutationFn: () =>
      api.post<TaskDetail>("/tasks", {
        project_id: pid, title: form.title, description: form.description, priority: form.priority,
        assignee_id: assigneeValue ? Number(assigneeValue) : canAssignOthers ? null : me.id,
        due_date: form.due_date || null, estimate_hours: form.estimate_hours || null,
        status: allowedStatuses.includes(form.status) ? form.status : "TODO",
        ...(form.milestone_id ? { milestone_id: Number(form.milestone_id) } : {}),
      }),
    meta: { form: true },
    onSuccess: (t) => {
      const elsewhere = assignToMe && t.assignee?.id !== me.id;
      toast.success(`${t.code} created`, {
        description: elsewhere ? "It isn't assigned to you, so it won't appear in My work." : undefined,
        action: { label: "Open", onClick: () => openTask(t.id) },
      });
      invalidate();
      onOpenChange(false);
    },
    onError: (e) => {
      if (e instanceof ApiError) setErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]])));
    },
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New task"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" form="new-task" type="submit" loading={create.isPending} missing={[!form.title.trim() && "Enter a task title", !pid && "Choose a project"]}>Create task</Button>
        </>
      }
    >
      <form id="new-task" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Field label="Task title" required error={errors.title}>
          <Input autoFocus value={form.title} onChange={set("title")} placeholder="What needs to be done?" className="h-10 text-[16px] font-semibold" />
        </Field>
        <Textarea value={form.description} onChange={set("description")} placeholder="Add details (optional)" rows={3} />
        <div className="grid gap-3 sm:grid-cols-2">
          {!projectId && (
            <Field
              label="Project"
              required
              error={errors.project_id}
              hint={noProjects ? "You aren't on any open project yet. Ask a project manager to add you, then create tasks here." : undefined}
            >
              <Select value={form.project_id} onChange={set("project_id")} disabled={noProjects}>
                <option value="">Select a project…</option>
                {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Assignee" error={errors.assignee_id} hint={pid && !canAssignOthers ? "You can only assign tasks to yourself" : undefined}>
            <Select value={assigneeValue} onChange={set("assignee_id")} disabled={!pid}>
              <option value="">{canAssignOthers ? "Unassigned" : "Me"}</option>
              {(canAssignOthers ? people : people.filter((p) => p.id === me.id)).map((u) => (
                <option key={u.id} value={u.id}>{u.full_name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={form.status} onChange={set("status")}>
              {allowedStatuses.map((s) => <option key={s} value={s}>{TASK_STATUS[s].label}</option>)}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={set("priority")}>
              {(Object.keys(PRIORITY) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY[p].label}</option>)}
            </Select>
          </Field>
          <Field label="Due date" error={errors.due_date}>
            <Input type="date" value={form.due_date} onChange={set("due_date")} />
          </Field>
          <Field label="Estimate (hours)" error={errors.estimate_hours}>
            <Input type="number" min="0" step="0.1" inputMode="decimal" value={form.estimate_hours} onChange={set("estimate_hours")} placeholder="e.g. 4" />
          </Field>
          {openMilestones.length > 0 && (
            <Field label="Milestone" error={errors.milestone_id}>
              <Select value={form.milestone_id} onChange={set("milestone_id")}>
                <option value="">No milestone</option>
                {openMilestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
      </form>
    </Dialog>
  );
}
