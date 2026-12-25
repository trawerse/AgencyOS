"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { CaretDoubleRightIcon, ListIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { CheckInPill } from "./check-in";
import { CommandPalette } from "./command";
import { Crumb, useCrumb } from "./crumb";
import { canOpen, itemForPath } from "./nav";
import { Notifications } from "./notifications";
import { Sidebar } from "./sidebar";
import { TaskPeek } from "@/features/tasks/task-peek";
import { EmptyState } from "@/components/ui/misc";
import { useMe } from "@/lib/session";
import { LockSimpleIcon } from "@phosphor-icons/react";

export { Crumb };

export function AppShell({ children }: { children: React.ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const openSearch = () => { setMobileNav(false); setPaletteOpen(true); };

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <aside
        className={cn(
          "hidden shrink-0 overflow-hidden shadow-[inset_-1px_0_0_var(--border)] transition-[width] duration-200 ease-out lg:block",
          collapsed ? "w-0" : "w-[240px]",
        )}
      >
        <div className="h-full w-[240px]">
          <Sidebar onSearch={openSearch} onCollapse={() => setCollapsed(true)} />
        </div>
      </aside>

      <D.Root open={mobileNav} onOpenChange={setMobileNav}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-[rgba(15,15,15,0.4)] animate-fade lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 w-[min(280px,85vw)] overflow-hidden shadow-pop animate-slide-left focus:outline-none lg:hidden">
            <D.Title className="sr-only">Navigation</D.Title>
            <D.Description className="sr-only">Main navigation</D.Description>
            <Sidebar onNavigate={() => setMobileNav(false)} onSearch={openSearch} />
          </D.Content>
        </D.Portal>
      </D.Root>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center gap-1 bg-background px-3">
          <button
            type="button"
            onClick={() => setMobileNav(true)}
            aria-label="Open sidebar"
            className="flex size-7 items-center justify-center rounded-md text-muted transition-colors duration-[20ms] hover:bg-hover lg:hidden"
          >
            <ListIcon className="size-[18px]" />
          </button>
          {collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="Open sidebar"
              className="hidden size-7 items-center justify-center rounded-md text-muted transition-colors duration-[20ms] hover:bg-hover lg:flex"
            >
              <CaretDoubleRightIcon className="size-[18px]" />
            </button>
          )}
          <div className={cn(!collapsed && "lg:hidden")}><Notifications /></div>
          <Breadcrumb />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <CheckInPill />
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
          <Suspense>
            <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 pb-24 sm:px-12 sm:pt-12 xl:px-24 [@media(max-height:520px)]:pt-5 [@media(max-height:520px)]:pb-12"><Guard>{children}</Guard></div>
          </Suspense>
        </div>
      </main>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <Suspense>
        <TaskPeek />
      </Suspense>
    </div>
  );
}

/** Notion-style breadcrumb: section icon + name, then the open record. */
function Breadcrumb() {
  const pathname = usePathname();
  const crumb = useCrumb();
  const item = itemForPath(pathname);
  if (!item) return null;
  const detail = crumb && crumb.path === pathname && pathname !== item.href ? crumb.label : null;
  const Icon = item.icon;
  const seg = "flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[14px] transition-colors duration-[20ms] hover:bg-hover";
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-foreground">
      <Link href={item.href} className={cn(seg, "shrink-0")}>
        <Icon className="size-4 shrink-0 text-muted" />
        <span className="truncate">{item.label}</span>
      </Link>
      {detail && (
        <>
          <span className="px-0.5 text-subtle">/</span>
          <span className={cn(seg, "hover:bg-transparent")}><span className="truncate">{detail}</span></span>
        </>
      )}
    </nav>
  );
}

export function ShellSkeleton() {
  return (
    <div className="flex h-dvh bg-background">
      <aside className="hidden w-[240px] bg-sidebar lg:block" />
      <div className="flex flex-1 items-center justify-center">
        <div className="size-5 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-muted" />
      </div>
    </div>
  );
}

/** A page outside this person's modules or access shows a plain explanation instead of failed requests. */
function Guard({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const pathname = usePathname();
  if (canOpen(me, pathname)) return children;
  return (
    <EmptyState icon={<LockSimpleIcon />} title="Not available to you"
      description="This page belongs to a module that isn't switched on for your department, or that your role can't open. Ask an administrator if you need it."
      action={<Link href="/dashboard" className="text-[14px] text-primary hover:underline">Go to Home</Link>} />
  );
}
