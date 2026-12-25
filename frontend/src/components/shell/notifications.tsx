"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellIcon } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtRelative } from "@/lib/format";
import type { Notification, Paginated } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { EmptyState, Skeleton } from "@/components/ui/misc";

/** Notification bell with the unread count; opens the list below it. */
export function Notifications({ onNavigate }: { onNavigate?: () => void }) {
  const qc = useQueryClient();
  const count = useQuery({
    queryKey: ["notifications", "count"],
    queryFn: () => api.get<{ count: number }>("/notifications/unread-count"),
    refetchInterval: 60_000,
  });
  const list = useQuery({
    queryKey: ["notifications", "list"],
    queryFn: () => api.get<Paginated<Notification>>("/notifications", { page_size: 30 }),
    enabled: false,
  });
  const readAll = useMutation({
    mutationFn: () => api.post("/notifications/read-all"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const readOne = useMutation({
    mutationFn: (id: number) => api.post(`/notifications/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
    meta: { silent: true },
  });
  const unread = count.data?.count ?? 0;

  return (
    <Popover onOpenChange={(o) => o && list.refetch()}>
      <PopoverTrigger className="relative flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-[20ms] hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}>
        <BellIcon className="size-[18px]" />
        {unread > 0 && (
          <span className="absolute top-0 right-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white tabular">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[400px] max-w-[calc(100vw-1rem)] overflow-hidden p-0 lg:data-[side=bottom]:ml-0">
        <div className="flex h-11 items-center justify-between px-3 shadow-[inset_0_-1px_0_var(--border)]">
          <p className="text-[14px] font-semibold">Notifications</p>
          <Button variant="ghost" size="sm" disabled={!unread} onClick={() => readAll.mutate()}>
            Mark all as read
          </Button>
        </div>
        <div className="max-h-[440px] overflow-y-auto p-1 scrollbar-thin">
          {list.isLoading || !list.data ? (
            <div className="space-y-2 p-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : list.data.results.length === 0 ? (
            <EmptyState icon={<BellIcon />} title="You're all caught up" description="Assignments, reviews and approvals will show up here." />
          ) : (
            <ul>
              {list.data.results.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.link || "#"}
                    onClick={() => { if (!n.is_read) readOne.mutate(n.id); onNavigate?.(); }}
                    className="flex gap-2.5 rounded-md px-2 py-2 transition-colors duration-[20ms] hover:bg-hover"
                  >
                    <Avatar user={n.actor} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-[14px] leading-snug", !n.is_read ? "font-medium" : "text-muted")}>{n.title}</p>
                      {n.body && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{n.body}</p>}
                      <p className="mt-0.5 text-[12px] text-subtle">{fmtRelative(n.created_at)}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Link href="/notifications" onClick={() => onNavigate?.()} className="flex h-10 items-center justify-center text-[13px] text-muted shadow-[inset_0_1px_0_var(--border)] transition-colors duration-[20ms] hover:bg-hover hover:text-foreground">
          See all and delivery settings
        </Link>
      </PopoverContent>
    </Popover>
  );
}
