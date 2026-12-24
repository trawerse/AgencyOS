"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRightIcon, BugBeetleIcon, CalendarDotsIcon, FlagBannerIcon, SealCheckIcon, CalendarIcon, CaretDoubleRightIcon, CheckIcon, CircleHalfIcon, ClockIcon, DotsThreeIcon, FlagIcon, FolderSimpleIcon, HashIcon, LinkSimpleIcon, PaperPlaneTiltIcon, PlusIcon, TagIcon, TimerIcon, TrashIcon, UserIcon, XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useOnChange } from "@/lib/hooks";
import { cn } from "@/lib/cn";
import { fmtDate, fmtMinutes, fmtRelative, isoDate, parseDuration } from "@/lib/format";
import { PRIORITY, TASK_STATUS } from "@/lib/meta";
import { useMe } from "@/lib/session";
import type { Activity, ChecklistItem, Comment, Priority, TaskDetail, TaskStatus, UserMini } from "@/lib/types";
import type { Milestone } from "@/lib/it";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, Skeleton, Tabs } from "@/components/ui/misc";
import { DueDate, PriorityIcon, StatusBadge, transitionLabel } from "./bits";
import { useInvalidateTasks, useTaskPeek, useTransition } from "./hooks";

export function TaskPeek() {
  const { taskId, close } = useTaskPeek();
  return (
    <Sheet open={taskId != null} onOpenChange={(o) => !o && close()} label="Task details">
      {taskId != null && <TaskPeekBody id={taskId} onClose={close} />}
    </Sheet>
  );
}

function TaskPeekBody({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["task", id], queryFn: () => api.get<TaskDetail>(`/tasks/${id}`) });
  if (q.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-[15px] font-medium">{q.error instanceof ApiError && q.error.status === 404 ? "This task doesn't exist or you don't have access." : "Couldn't load this task."}</p>
        <Button onClick={onClose}>Close</Button>
      </div>
    );
  }
  if (!q.data) {
    return (
      <div className="space-y-4 p-10">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-9 w-3/4" />
        <Skeleton className="h-14" />
        <Skeleton className="h-72" />
      </div>
    );
  }
  return <TaskView task={q.data} onClose={onClose} />;
}

function useUpdateTask(id: number) {
  const qc = useQueryClient();
  const invalidate = useInvalidateTasks();
  return useMutation({
    mutationFn: (body: Partial<Record<string, unknown>>) => api.patch<TaskDetail>(`/tasks/${id}`, body),
    onSuccess: (t) => {
      qc.setQueryData(["task", id], t);
      invalidate();
    },
  });
}

function TaskView({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const p = task.permissions;
  const update = useUpdateTask(task.id);
  const invalidate = useInvalidateTasks();
  const [tab, setTab] = useState("comments");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useMutation({
    mutationFn: () => api.del(`/tasks/${task.id}`),
    onSuccess: () => { toast.success(`${task.code} deleted`); invalidate(); onClose(); },
  });

  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-1 px-3">
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><CaretDoubleRightIcon className="!size-[18px]" /></Button>
        <div className="flex min-w-0 items-center gap-0.5 text-[14px]">
          <Link href={`/projects/${task.project.id}`} className="truncate rounded-md px-1.5 py-0.5 hover-fill">
            {task.project.name}
          </Link>
          <span className="text-subtle">/</span>
          <span className="px-1.5 text-muted">{task.code}</span>
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label="Copy link" onClick={() => { navigator.clipboard?.writeText(`${location.origin}/projects/${task.project.id}?task=${task.id}`); toast.success("Copied link to clipboard"); }}>
            <LinkSimpleIcon />
          </Button>
          {p.delete && (
            <Menu>
              <MenuTrigger asChild><Button variant="ghost" size="icon" aria-label="More"><DotsThreeIcon /></Button></MenuTrigger>
              <MenuContent>
                <MenuItem danger onSelect={() => setConfirmDelete(true)}><TrashIcon /> Delete task</MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin">
        <div className="px-5 pt-8 pb-16 sm:px-14">
          <EditableTitle value={task.title} editable={p.edit_all} onSave={(title) => update.mutate({ title })} />

          <div className="mt-3 -ml-1.5 flex flex-col">
            <Prop icon={<CircleHalfIcon />} label="Status"><StatusBadge status={task.status} /></Prop>
            <Prop icon={<UserIcon />} label="Assignee">
              {p.edit_all ? <AssigneeSelect task={task} onChange={(assignee_id) => update.mutate({ assignee_id })} /> :
                task.assignee ? <PersonChip user={task.assignee} /> : <Empty>Unassigned</Empty>}
            </Prop>
            <Prop icon={<FlagIcon />} label="Priority">
              {p.edit_all ? (
                <Menu>
                  <MenuTrigger className="-mx-1.5 rounded-md px-1.5 py-1 hover-fill"><PriorityIcon priority={task.priority} withLabel /></MenuTrigger>
                  <MenuContent align="start">
                    {(Object.keys(PRIORITY) as Priority[]).map((k) => (
                      <MenuItem key={k} onSelect={() => update.mutate({ priority: k })}><PriorityIcon priority={k} withLabel /></MenuItem>
                    ))}
                  </MenuContent>
                </Menu>
              ) : <PriorityIcon priority={task.priority} withLabel />}
            </Prop>
            <Prop icon={<CalendarIcon />} label="Due date">
              {p.edit_all ? (
                <DateInput value={task.due_date} onChange={(due_date) => update.mutate({ due_date })} render={<DueDate date={task.due_date} done={task.status === "DONE"} />} />
              ) : <DueDate date={task.due_date} done={task.status === "DONE"} />}
            </Prop>
            <Prop icon={<CalendarDotsIcon />} label="Start date">
              {p.edit ? <DateInput value={task.start_date} onChange={(start_date) => update.mutate({ start_date })} render={<span>{fmtDate(task.start_date, "d MMM yyyy")}</span>} /> : fmtDate(task.start_date)}
            </Prop>
            <Prop icon={<TimerIcon />} label="Estimate">
              <InlineNumber value={task.estimate_hours} editable={p.edit} suffix="h" onSave={(v) => update.mutate({ estimate_hours: v })} />
            </Prop>
            <Prop icon={<ClockIcon />} label="Time logged">
              <span className="tabular">{fmtMinutes(task.logged_minutes)}</span>
              {task.estimate_hours && Number(task.estimate_hours) > 0 && (
                <span className="ml-2 text-[12px] text-muted">of {task.estimate_hours}h estimated</span>
              )}
            </Prop>
            <Prop icon={<TagIcon />} label="Labels">
              <LabelsEditor labels={task.labels} editable={p.edit} onChange={(labels) => update.mutate({ labels })} />
            </Prop>
            <Prop icon={<FolderSimpleIcon />} label="Project">
              <Link href={`/projects/${task.project.id}`} className="-mx-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 underline decoration-[var(--border-strong)] underline-offset-2 hover-fill">
                {task.project.name} <ArrowUpRightIcon className="size-3.5 text-subtle" />
              </Link>
            </Prop>
            {(task.milestone || task.qa_required) && (
              <Prop icon={<FlagBannerIcon />} label="Milestone">
                <MilestoneSelect task={task} editable={p.edit_all} onChange={(milestone_id) => update.mutate({ milestone_id })} />
              </Prop>
            )}
            <Prop icon={<HashIcon />} label="Created">
              <span className="text-muted">{fmtDate(task.created_at, "d MMM yyyy, h:mm a")}{task.reporter && ` by ${task.reporter.full_name}`}</span>
            </Prop>
          </div>

          <WorkflowBar task={task} />
          {(task.qa_required || (task.qa_status && task.qa_status !== "NOT_TESTED")) && <QaPanel task={task} />}

          <div className="mt-5 pt-5 shadow-[inset_0_1px_0_var(--border)]">
            <Description task={task} onSave={(description) => update.mutate({ description })} />
          </div>
          <Checklist task={task} />
          {p.log_time && <QuickLog task={task} />}

          <div className="mt-10">
            <Tabs value={tab} onValueChange={setTab} items={[{ value: "comments", label: "Comments" }, { value: "activity", label: "Activity" }]} />
            <div className="pt-4">{tab === "comments" ? <Comments task={task} /> : <ActivityFeed taskId={task.id} />}</div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${task.code}?`}
        description="The task, its checklist and comments will be removed."
        confirmLabel="Delete"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate()}
      />
    </>
  );
}

/* ---------- Milestone & QA (IT projects) ---------- */

function MilestoneSelect({ task, editable, onChange }: { task: TaskDetail; editable: boolean; onChange: (id: number | null) => void }) {
  const list = useQuery({
    queryKey: ["milestones", task.project.id],
    queryFn: () => api.get<Milestone[]>("/milestones", { project: task.project.id }),
    enabled: editable,
  });
  if (!editable) return task.milestone ? <span>{task.milestone.name}</span> : <Empty>None</Empty>;
  return (
    <select
      value={task.milestone?.id ?? ""}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      className="-mx-1.5 max-w-full cursor-pointer rounded-md bg-transparent px-1.5 py-1 outline-none hover-fill"
      aria-label="Milestone"
    >
      <option value="">No milestone</option>
      {(list.data ?? []).filter((m) => m.status !== "CANCELLED" && (m.status !== "COMPLETED" || m.id === task.milestone?.id)).map((m) => (
        <option key={m.id} value={m.id}>{m.name}</option>
      ))}
    </select>
  );
}

const QA_LABEL = { NOT_TESTED: { label: "Not tested", tone: "slate" }, PASSED: { label: "QA passed", tone: "green" }, FAILED: { label: "QA failed", tone: "red" } } as const;

/** Testing sign-off: someone other than the assignee passes or fails the work; a pass is needed before Done. */
function QaPanel({ task }: { task: TaskDetail }) {
  const me = useMe();
  const qc = useQueryClient();
  const invalidate = useInvalidateTasks();
  const [failing, setFailing] = useState(false);
  const [note, setNote] = useState("");
  const [bug, setBug] = useState(true);
  const status = task.qa_status ?? "NOT_TESTED";
  const testable = ["IN_PROGRESS", "IN_REVIEW", "DONE", "CHANGES_REQUESTED"].includes(task.status);
  const canTest = testable && (task.assignee?.id !== me.id || task.permissions.edit_all);
  const record = useMutation({
    mutationFn: (passed: boolean) => api.post<TaskDetail>(`/tasks/${task.id}/qa`, { result: passed ? "PASSED" : "FAILED", note, raise_bug: !passed && bug }),
    onSuccess: (t, passed) => {
      qc.setQueryData(["task", task.id], t);
      invalidate();
      qc.invalidateQueries({ queryKey: ["issues"] });
      toast.success(passed ? "QA passed" : bug ? "QA failed · bug raised" : "QA failed");
      setFailing(false); setNote("");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't record the result"),
  });
  return (
    <div className="mt-4 rounded-lg bg-[var(--callout)] px-3 py-2.5 text-[14px]">
      <div className="flex flex-wrap items-center gap-2">
        <SealCheckIcon className="size-4 text-muted" />
        <span className="font-medium">Testing</span>
        <Badge tone={QA_LABEL[status].tone}>{QA_LABEL[status].label}</Badge>
        {task.qa_by && <span className="text-[12px] text-muted">by {task.qa_by.full_name}{task.qa_at && ` · ${fmtRelative(task.qa_at)}`}</span>}
        {canTest && !failing && (
          <span className="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setFailing(true)}><BugBeetleIcon /> Fail</Button>
            <Button size="sm" onClick={() => record.mutate(true)} loading={record.isPending && !failing}><CheckIcon /> Pass</Button>
          </span>
        )}
      </div>
      {task.qa_note && !failing && <p className="mt-1.5 text-[13px] text-muted whitespace-pre-wrap">{task.qa_note}</p>}
      {task.qa_required && status !== "PASSED" && !failing && <p className="mt-1 text-[12px] text-subtle">This project needs a QA pass before the task can be marked done.</p>}
      {failing && (
        <form className="mt-2 grid gap-2" onSubmit={(e) => { e.preventDefault(); record.mutate(false); }}>
          <Textarea autoFocus aria-required rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What failed? Steps, device, expected vs actual" />
          <label className="flex items-center gap-2 text-[13px] text-muted"><Checkbox checked={bug} onChange={(e) => setBug(e.target.checked)} /> Log it as a bug too</label>
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="ghost" type="button" onClick={() => setFailing(false)}>Cancel</Button>
            <Button size="sm" variant="danger" type="submit" missing={!note.trim() && "Describe what failed"} loading={record.isPending}>Record failure</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/* ---------- Properties ---------- */

function Prop({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[34px] items-center gap-1 text-[14px]">
      <div className="flex h-[34px] w-[120px] shrink-0 items-center gap-1.5 px-1.5 text-muted sm:w-[160px] [&_svg]:size-4 [&_svg]:shrink-0">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="flex min-w-0 flex-1 items-center px-1.5">{children}</div>
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <span className="text-subtle">{children}</span>;

function PersonChip({ user }: { user: UserMini }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Avatar user={user} size="xs" /> {user.full_name}
    </span>
  );
}

function EditableTitle({ value, editable, onSave }: { value: string; editable: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useOnChange(value, () => setV(value));
  if (!editable) return <h2 className="text-[32px] leading-[1.2] font-bold break-words sm:text-[40px]">{value}</h2>;
  return (
    <textarea
      value={v}
      rows={1}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() && v.trim() !== value && onSave(v.trim())}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
      className="field-sizing-content w-full resize-none bg-transparent text-[32px] leading-[1.2] font-bold outline-none placeholder:text-[var(--border-strong)] sm:text-[40px]"
      placeholder="Untitled"
    />
  );
}

function AssigneeSelect({ task, onChange }: { task: TaskDetail; onChange: (id: number | null) => void }) {
  const me = useMe();
  const q = useQuery({
    queryKey: ["project", task.project.id, "people"],
    queryFn: () => api.get<{ manager: UserMini; members: UserMini[] }>(`/projects/${task.project.id}`),
    select: (p) => [p.manager, ...p.members.filter((m) => m.id !== p.manager.id)],
  });
  // Only people who manage the project get this menu, and they can take the task without being on the project.
  const people = q.data && !q.data.some((u) => u.id === me.id) ? [...q.data, me] : q.data ?? [];
  return (
    <Menu>
      <MenuTrigger className="-mx-1.5 rounded-md px-1.5 py-1 hover-fill">
        {task.assignee ? <PersonChip user={task.assignee} /> : <Empty>Unassigned</Empty>}
      </MenuTrigger>
      <MenuContent align="start" className="max-h-72 overflow-y-auto">
        <MenuLabel>Assign to</MenuLabel>
        {people.map((u) => (
          <MenuItem key={u.id} onSelect={() => onChange(u.id)}>
            <Avatar user={u} size="xs" /> <span className="flex-1">{u.full_name}</span>
            {task.assignee?.id === u.id && <CheckIcon className="!text-foreground" />}
          </MenuItem>
        ))}
        <MenuItem onSelect={() => onChange(null)}><XIcon /> Unassign</MenuItem>
      </MenuContent>
    </Menu>
  );
}

function DateInput({ value, onChange, render }: { value: string | null; onChange: (v: string | null) => void; render: React.ReactNode }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className="relative inline-flex items-center gap-1">
      <button type="button" className="-mx-1.5 rounded-md px-1.5 py-1 hover-fill" onClick={() => ref.current?.showPicker?.()}>
        {value ? render : <Empty>Empty</Empty>}
      </button>
      <input
        ref={ref}
        type="date"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        className="pointer-events-none absolute inset-0 opacity-0"
        tabIndex={-1}
        aria-hidden
      />
      {value && (
        <button type="button" aria-label="Clear date" onClick={() => onChange(null)} className="ml-1 rounded-md p-1 text-subtle hover-fill">
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}

function InlineNumber({ value, editable, suffix, onSave }: { value: string | null; editable: boolean; suffix: string; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value ?? "");
  useOnChange(value, () => setV(value ?? ""));
  if (!editable) return value ? <span>{value}{suffix}</span> : <Empty>Empty</Empty>;
  return (
    <span className="inline-flex items-center gap-1">
      <input
        value={v}
        inputMode="decimal"
        placeholder="Empty"
        onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ""))}
        onBlur={() => { const n = v === "" ? null : Number(v); if (String(n ?? "") !== String(value ?? "")) onSave(n); }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="-mx-1.5 w-16 rounded-md bg-transparent px-1.5 py-1 outline-none hover-fill placeholder:text-subtle focus:bg-input focus:shadow-input"
      />
      {v && <span className="-ml-1 text-muted">{suffix}</span>}
    </span>
  );
}

function LabelsEditor({ labels, editable, onChange }: { labels: string[]; editable: boolean; onChange: (l: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-1">
      {labels.length === 0 && !adding && !editable && <Empty>Empty</Empty>}
      {labels.map((l) => (
        <Badge key={l} tone="neutral">
          {l}
          {editable && (
            <button type="button" aria-label={`Remove ${l}`} onClick={() => onChange(labels.filter((x) => x !== l))} className="-mr-0.5 opacity-60 hover:opacity-100">
              <XIcon className="size-3" />
            </button>
          )}
        </Badge>
      ))}
      {editable && (adding ? (
        <input
          autoFocus
          value={v}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => { setAdding(false); setV(""); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && v.trim()) { onChange([...new Set([...labels, v.trim().toLowerCase()])]); setV(""); }
            if (e.key === "Escape") setAdding(false);
          }}
          placeholder="Label…"
          className="h-6 w-28 rounded-md bg-input px-1.5 text-[12px] shadow-input outline-none"
        />
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="-ml-1.5 rounded-md px-1.5 py-1 text-[14px] text-subtle hover-fill">
          {labels.length ? <PlusIcon className="size-3.5" /> : "Empty"}
        </button>
      ))}
    </div>
  );
}

/* ---------- Workflow ---------- */

function WorkflowBar({ task }: { task: TaskDetail }) {
  const me = useMe();
  const transition = useTransition();
  const [changes, setChanges] = useState(false);
  const isReviewer = task.permissions.edit_all;
  const allowed = task.permissions.transitions;
  if (!allowed.length) return null;

  // Pick the meaningful "next step" buttons; the rest go in "Move to…"
  const primary: TaskStatus[] = [];
  const s = task.status;
  if (isReviewer && s === "IN_REVIEW") primary.push("DONE", "CHANGES_REQUESTED");
  else if (s === "BACKLOG" || s === "TODO") primary.push("IN_PROGRESS");
  else if (s === "IN_PROGRESS") primary.push("IN_REVIEW");
  else if (s === "CHANGES_REQUESTED") primary.push("IN_PROGRESS", "IN_REVIEW");
  else if (s === "IN_REVIEW" && !isReviewer) primary.push("IN_PROGRESS");
  else if (s === "DONE" && isReviewer) primary.push("IN_PROGRESS");
  const main = primary.filter((x) => allowed.includes(x));
  const rest = allowed.filter((x) => !main.includes(x));

  const run = (to: TaskStatus) => {
    if (to === "CHANGES_REQUESTED") return setChanges(true);
    transition.mutate({ id: task.id, status: to });
  };

  const hint =
    s === "IN_REVIEW" && isReviewer ? "Waiting for your review" :
    s === "IN_REVIEW" ? "Submitted — waiting for the project manager" :
    s === "CHANGES_REQUESTED" && task.assignee?.id === me.id ? "Your reviewer asked for changes — see comments" :
    s === "IN_PROGRESS" && task.checklist.some((c) => !c.is_done) && task.assignee?.id === me.id ? "Finish the checklist before submitting" : null;

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md bg-callout px-3 py-2">
      <div className="mr-auto flex min-w-0 items-center gap-2 text-[14px] text-muted">
        <StatusBadge status={s} />
        {hint && <span className="hidden sm:inline">{hint}</span>}
      </div>
      {main.map((to) => (
        <Button
          key={to}
          size="sm"
          variant={to === "DONE" || to === "IN_REVIEW" ? "primary" : to === "CHANGES_REQUESTED" ? "danger" : "secondary"}
          className={to !== "DONE" && to !== "IN_REVIEW" ? "bg-background" : undefined}
          loading={transition.isPending && transition.variables?.status === to}
          onClick={() => run(to)}
        >
          {to === "IN_REVIEW" && <PaperPlaneTiltIcon />}
          {to === "DONE" && <CheckIcon />}
          {transitionLabel(s, to, isReviewer)}
        </Button>
      ))}
      {rest.length > 0 && (
        <Menu>
          <MenuTrigger asChild><Button size="sm" variant="ghost">Move to…</Button></MenuTrigger>
          <MenuContent>
            {rest.map((to) => (
              <MenuItem key={to} onSelect={() => run(to)}><StatusBadge status={to} /></MenuItem>
            ))}
          </MenuContent>
        </Menu>
      )}
      <ConfirmDialog
        open={changes}
        onOpenChange={setChanges}
        title="Request changes"
        description={`${task.assignee?.full_name ?? "The assignee"} will be notified with your note.`}
        noteLabel="What needs to change?"
        noteRequired
        confirmLabel="Request changes"
        loading={transition.isPending}
        onConfirm={(note) => transition.mutate({ id: task.id, status: "CHANGES_REQUESTED", note }, { onSuccess: () => setChanges(false) })}
      />
    </div>
  );
}

/* ---------- Body sections ---------- */

function Description({ task, onSave }: { task: TaskDetail; onSave: (v: string) => void }) {
  const [v, setV] = useState(task.description);
  useOnChange(task.description, () => setV(task.description));
  if (!task.permissions.edit) {
    return task.description ? <p className="text-[16px] leading-[1.5] whitespace-pre-wrap">{task.description}</p> : <p className="text-[16px] text-subtle">No description.</p>;
  }
  return (
    <textarea
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== task.description && onSave(v)}
      placeholder="Add a description, acceptance criteria, links…"
      className="field-sizing-content min-h-12 w-full resize-none bg-transparent text-[16px] leading-[1.5] outline-none placeholder:text-subtle"
    />
  );
}

function Checklist({ task }: { task: TaskDetail }) {
  const qc = useQueryClient();
  const invalidate = useInvalidateTasks();
  const [title, setTitle] = useState("");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["task", task.id] }); invalidate(); };
  const add = useMutation({ mutationFn: (t: string) => api.post(`/tasks/${task.id}/checklist`, { title: t }), onSuccess: () => { setTitle(""); refresh(); } });
  const toggle = useMutation({
    mutationFn: (i: ChecklistItem) => api.patch(`/checklist/${i.id}`, { is_done: !i.is_done }),
    onMutate: (i) => {
      qc.setQueryData<TaskDetail>(["task", task.id], (t) => t && { ...t, checklist: t.checklist.map((c) => c.id === i.id ? { ...c, is_done: !c.is_done } : c) });
    },
    onSettled: refresh,
  });
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/checklist/${id}`), onSuccess: refresh });
  const done = task.checklist.filter((c) => c.is_done).length;
  const editable = task.permissions.edit;
  if (!editable && task.checklist.length === 0) return null;

  return (
    <section className="mt-8">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-[20px] font-semibold">Checklist</h3>
        {task.checklist.length > 0 && <span className="text-[14px] text-subtle tabular">{done}/{task.checklist.length}</span>}
        {task.checklist.length > 0 && (
          <div className="ml-auto h-1 w-24 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(done / task.checklist.length) * 100}%` }} />
          </div>
        )}
      </div>
      <ul className="flex flex-col">
        {task.checklist.map((i) => (
          <li key={i.id} className="group flex min-h-[30px] items-center gap-2 rounded-md px-0.5 py-[3px]">
            <Checkbox checked={i.is_done} disabled={!editable} onChange={() => toggle.mutate(i)} />
            <span className={cn("flex-1 text-[16px] leading-[1.5]", i.is_done && "text-subtle line-through decoration-[var(--border-strong)]")}>{i.title}</span>
            {editable && (
              <button type="button" onClick={() => remove.mutate(i.id)} aria-label="Remove item" className="rounded-md p-1 text-subtle opacity-0 group-hover:opacity-100 hover:bg-hover focus-visible:opacity-100">
                <XIcon className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <form onSubmit={(e) => { e.preventDefault(); if (title.trim()) add.mutate(title.trim()); }} className="flex items-center gap-2 px-0.5">
          <PlusIcon className="size-4 text-subtle" />
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add an item" className="h-[30px] flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle" />
        </form>
      )}
    </section>
  );
}

function QuickLog({ task }: { task: TaskDetail }) {
  const invalidate = useInvalidateTasks();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [dur, setDur] = useState("");
  const [desc, setDesc] = useState("");
  const [date, setDate] = useState(isoDate(new Date()));
  const [error, setError] = useState<string | null>(null);
  const log = useMutation({
    mutationFn: (minutes: number) => api.post("/time-entries", { project_id: task.project.id, task_id: task.id, date, minutes, description: desc || `Worked on ${task.title}` }),
    meta: { form: true },
    onSuccess: () => {
      toast.success("Time logged");
      setDur(""); setDesc(""); setOpen(false);
      invalidate();
      qc.invalidateQueries({ queryKey: ["timesheet"] });
    },
    onError: (e) => setError(e instanceof ApiError ? (e.field("date") ?? e.field("minutes") ?? e.field("project_id") ?? e.message) : "Couldn't log time"),
  });
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-5 -ml-1.5 flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[14px] text-muted transition-colors duration-[20ms] hover:bg-hover">
        <ClockIcon className="size-4" /> Log time on this task
      </button>
    );
  }
  return (
    <form
      className="mt-5 rounded-md bg-callout p-3 animate-fade"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const m = parseDuration(dur);
        if (!m) return setError("Enter a duration like 1h 30m, 1:30 or 1.5");
        log.mutate(m);
      }}
    >
      <div className="grid gap-2 sm:grid-cols-[110px_140px_1fr]">
        <Input autoFocus value={dur} onChange={(e) => setDur(e.target.value)} placeholder="1h 30m" aria-label="Duration" />
        <Input type="date" value={date} max={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
        <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What did you do?" aria-label="Description" />
      </div>
      {error && <p className="mt-2 text-[12px] text-danger-fg">{error}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <Button size="sm" variant="primary" type="submit" loading={log.isPending}>Log time</Button>
      </div>
    </form>
  );
}

function Comments({ task }: { task: TaskDetail }) {
  const me = useMe();
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const q = useQuery({ queryKey: ["task", task.id, "comments"], queryFn: () => api.get<Comment[]>(`/tasks/${task.id}/comments`) });
  const post = useMutation({
    mutationFn: () => api.post<Comment>(`/tasks/${task.id}/comments`, { body }),
    onSuccess: () => { setBody(""); qc.invalidateQueries({ queryKey: ["task", task.id, "comments"] }); qc.invalidateQueries({ queryKey: ["tasks"] }); },
  });
  return (
    <div className="flex flex-col gap-4">
      {q.data?.length === 0 && <p className="text-[14px] text-subtle">No comments yet. Start the conversation.</p>}
      {q.data?.map((c) => (
        <div key={c.id} className="flex gap-2.5">
          <Avatar user={c.author} size="sm" className="mt-px" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-medium">{c.author.full_name}</span>
              <span className="text-[12px] text-subtle">{fmtRelative(c.created_at)}</span>
              {c.kind === "REVIEW" && <Badge tone="violet">Review</Badge>}
            </div>
            <p className="mt-0.5 text-[14px] leading-[1.5] whitespace-pre-wrap">{c.body}</p>
          </div>
        </div>
      ))}
      {task.permissions.comment && (
        <form
          className="flex gap-2.5"
          onSubmit={(e) => { e.preventDefault(); if (body.trim()) post.mutate(); }}
        >
          <Avatar user={me} size="sm" className="mt-1.5" />
          <div className="flex-1">
            <Textarea
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && body.trim()) post.mutate(); }}
              placeholder="Add a comment…"
            />
            {body.trim() && (
              <div className="mt-2 flex justify-end animate-fade">
                <Button size="sm" variant="primary" type="submit" loading={post.isPending}>Comment</Button>
              </div>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

const VERBS: Record<string, string> = {
  "task.created": "created this task",
  "task.updated": "updated",
  "task.status_changed": "moved this task",
  "task.deleted": "deleted this task",
};

function ActivityFeed({ taskId }: { taskId: number }) {
  const q = useQuery({ queryKey: ["task", taskId, "activity"], queryFn: () => api.get<Activity[]>(`/tasks/${taskId}/activity`) });
  if (!q.data) return <Skeleton className="h-16" />;
  if (!q.data.length) return <p className="text-[14px] text-subtle">No activity yet.</p>;
  return (
    <ol className="flex flex-col">
      {q.data.map((a) => (
        <li key={a.id} className="py-1.5 text-[14px]">
          <span className="font-medium">{a.actor?.full_name ?? "System"}</span>{" "}
          <span className="text-muted">{VERBS[a.verb] ?? a.verb}</span>
          {a.verb === "task.status_changed" && (
            <span className="text-muted"> from <b className="font-medium text-foreground">{TASK_STATUS[a.meta.from as TaskStatus]?.label}</b> to <b className="font-medium text-foreground">{TASK_STATUS[a.meta.to as TaskStatus]?.label}</b></span>
          )}
          {a.verb === "task.updated" && Array.isArray(a.meta.fields) && (
            <span className="text-muted"> {(a.meta.fields as string[]).map((f) => f.replace(/_/g, " ")).join(", ")}</span>
          )}
          <div className="mt-0.5 text-[12px] text-subtle">{fmtRelative(a.created_at)}</div>
        </li>
      ))}
    </ol>
  );
}
