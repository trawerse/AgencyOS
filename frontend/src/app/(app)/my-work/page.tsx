"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CaretRightIcon, CheckCircleIcon, KanbanIcon, ListBulletsIcon, ListChecksIcon, PlusIcon } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { TASK_STATUS_ORDER } from "@/lib/meta";
import { useMyProjects } from "@/lib/hooks";
import { hasPermission, useMe } from "@/lib/session";
import { RequireCapability } from "@/components/shell/guard";
import type { Paginated, Task, TaskStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { EmptyState, FilterSelect, PageHeader, Segmented, Skeleton, ViewBar } from "@/components/ui/misc";
import { TaskTable } from "@/features/tasks/task-list";
import { StatusBadge } from "@/features/tasks/bits";
import { NewTaskDialog } from "@/features/tasks/task-form";
import { TaskBoard } from "@/features/tasks/task-board";

type Due = "all" | "overdue" | "today" | "week";
type View = "list" | "board";

export default function MyWorkPage() {
  return <RequireCapability cap="view_projects"><MyWork /></RequireCapability>;
}

function MyWork() {
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: View = params.get("view") === "board" ? "board" : "list";
  const setView = (v: View) => router.replace(v === "list" ? pathname : `${pathname}?view=${v}`, { scroll: false });
  const [due, setDue] = useState<Due>("all");
  const [showDone, setShowDone] = useState(false);
  const [creating, setCreating] = useState<TaskStatus | null>(null);
  const projects = useMyProjects(view === "board" && !hasPermission(me, "projects.edit", "all"));
  const managed = useMemo(() => new Set((projects.data ?? []).filter((p) => p.can_manage).map((p) => p.id)), [projects.data]);
  const queryKey = ["tasks", "mine", due];
  const q = useQuery({
    queryKey,
    queryFn: () => api.get<Paginated<Task>>("/tasks", { assignee: "me", due: due === "all" ? undefined : due, page_size: 300, ordering: "due_date" }),
  });
  const tasks = q.data?.results ?? [];
  const groups = TASK_STATUS_ORDER.filter((s) => s !== "DONE" || showDone).map((s) => ({ status: s, items: tasks.filter((t) => t.status === s) }));
  const order: TaskStatus[] = ["CHANGES_REQUESTED", "IN_PROGRESS", "TODO", "IN_REVIEW", "BACKLOG", "DONE"];
  groups.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const open = tasks.filter((t) => t.status !== "DONE").length;

  return (
    <div>
      <PageHeader
        icon={<ListChecksIcon />}
        title="My workKKKK"
        description={q.data ? `${open} open task${open === 1 ? "" : "s"} assigned to you` : "Everything assigned to you, across projects"}
      >
        <ViewBar views={<Segmented<View> value={view} onChange={setView} options={[
          { value: "list", label: "List", icon: <ListBulletsIcon /> },
          { value: "board", label: "Board", icon: <KanbanIcon /> },
        ]} />}>
          <FilterSelect label="Due" value={due} onChange={(v) => setDue(v as Due)}>
            <option value="all">Any due date</option>
            <option value="overdue">Overdue</option>
            <option value="today">Due today</option>
            <option value="week">Next 7 days</option>
          </FilterSelect>
          {view === "list" && (
            <Button variant="ghost" size="sm" className={showDone ? "text-primary" : undefined} onClick={() => setShowDone((v) => !v)}>
              <CheckCircleIcon /> {showDone ? "Hide completed" : "Show completed"}
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={() => setCreating("TODO")}><PlusIcon /> New</Button>
        </ViewBar>
      </PageHeader>

      {q.isLoading ? <Skeleton className="h-80" /> : view === "board" ? (
        <div className="-mt-3">
          <TaskBoard
            tasks={tasks}
            queryKey={queryKey}
            canManage={hasPermission(me, "projects.edit", "all") ? true : (t) => managed.has(t.project.id)}
            onAdd={setCreating}
            showProject
          />
        </div>
      ) : !groups.some((g) => g.items.length) ? (
        <EmptyState icon={<CheckCircleIcon />} title="Nothing here" description={tasks.length ? "Everything here is done — show completed to see it." : due === "all" ? "No tasks are assigned to you yet." : "No tasks match this filter."} />
      ) : (
        <div className="flex flex-col gap-6">
          {groups.filter((g) => g.items.length).map((g) => <Group key={g.status} status={g.status} tasks={g.items} />)}
        </div>
      )}
      <NewTaskDialog open={creating != null} onOpenChange={(o) => !o && setCreating(null)} status={creating ?? "TODO"} assignToMe />
    </div>
  );
}

function Group({ status, tasks }: { status: TaskStatus; tasks: Task[] }) {
  const [collapsed, setCollapsed] = useState(status === "DONE" || status === "BACKLOG");
  return (
    <section>
      <button type="button" onClick={() => setCollapsed((c) => !c)} className="mb-1 flex h-8 items-center gap-2 rounded-md pr-2 pl-1 transition-colors duration-[20ms] hover:bg-hover">
        <CaretRightIcon className={cn("size-4 text-muted transition-transform duration-150", !collapsed && "rotate-90")} />
        <StatusBadge status={status} />
        <span className="text-[14px] text-subtle tabular">{tasks.length}</span>
      </button>
      {!collapsed && <div className="animate-fade"><TaskTable tasks={tasks} /></div>}
    </section>
  );
}
