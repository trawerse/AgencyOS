"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CaretDoubleLeftIcon, CaretDownIcon, GearIcon, MagnifyingGlassIcon, MonitorIcon, MoonIcon, SignOutIcon, SunIcon,
} from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useMe } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Notifications } from "./notifications";
import { itemForPath, navFor, type NavItem } from "./nav";

interface DashboardCounts { approvals: { reviews: number; timesheets: number; leave: number; requests?: number } }

/** Trawerse ERP mark: small dark rounded square with a "T" whose crossbar runs on into an arrow (traverse). */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-[22px] shrink-0 items-center justify-center rounded-[7px] bg-foreground text-background", className)}>
      <svg viewBox="0 0 24 24" className="size-[14px]" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4.5 7h14" /><path d="M15.5 4l3 3-3 3" /><path d="M11 7v12.5" />
      </svg>
    </span>
  );
}

/** One sidebar row: 30px, 14px medium text, gray icon. */
export const rowCls = (active?: boolean) =>
  cn(
    "group flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left text-[14px] font-medium transition-colors duration-[20ms]",
    active ? "bg-[var(--sidebar-hover)] text-foreground" : "text-[rgb(95,94,91)] hover:bg-[var(--sidebar-hover)] dark:text-[rgba(255,255,255,0.6)]",
  );

function NavLink({ item, active, onNavigate, count }: { item: NavItem; active: boolean; onNavigate?: () => void; count?: number }) {
  const Icon = item.icon;
  return (
    <Link href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={rowCls(active)}>
      <Icon className={cn("size-[18px] shrink-0", active ? "text-foreground" : "text-[rgb(145,145,142)]")} />
      <span className="flex-1 truncate">{item.label}</span>
      {!!count && <span className="text-[12px] font-normal text-subtle tabular">{count}</span>}
    </Link>
  );
}

export function Sidebar({ onNavigate, onSearch, onCollapse }: { onNavigate?: () => void; onSearch: () => void; onCollapse?: () => void }) {
  const me = useMe();
  const pathname = usePathname();
  const sections = navFor(me);
  const { data } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.get<DashboardCounts>("/dashboard"),
    staleTime: 60_000,
  });
  const approvals = data ? data.approvals.reviews + data.approvals.timesheets + data.approvals.leave + (data.approvals.requests ?? 0) : 0;
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className="group/ws flex items-center gap-1 px-2 pt-2 pb-1">
        <WorkspaceMenu />
        <Notifications onNavigate={onNavigate} />
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Close sidebar"
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-subtle opacity-0 transition-opacity duration-150 group-hover/ws:opacity-100 hover:bg-[var(--sidebar-hover)] focus-visible:opacity-100"
          >
            <CaretDoubleLeftIcon className="size-[18px]" />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-px px-2 pb-2">
        <button type="button" onClick={onSearch} className={rowCls()}>
          <MagnifyingGlassIcon className="size-[18px] shrink-0 text-[rgb(145,145,142)]" />
          <span className="flex-1">Search</span>
          <span className="text-[12px] font-normal text-subtle opacity-0 group-hover:opacity-100">Ctrl K</span>
        </button>
        <NavLink item={itemForPath("/dashboard")!} active={isActive("/dashboard")} onNavigate={onNavigate} />
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-3 scrollbar-thin">
        {sections.map((s) => (
          <div key={s.section} className="mt-3">
            <p className="flex h-[30px] items-center px-2 text-[12px] font-medium text-subtle">{s.section}</p>
            <ul className="flex flex-col gap-px">
              {s.items.map((item) => (
                <li key={item.href}>
                  <NavLink
                    item={item}
                    active={isActive(item.href)}
                    onNavigate={onNavigate}
                    count={item.badge === "approvals" ? approvals : undefined}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="px-2 py-2 shadow-[inset_0_1px_0_var(--border)]">
        <NavLink item={itemForPath("/settings")!} active={isActive("/settings")} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

function WorkspaceMenu() {
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const { theme, setTheme } = useTheme();

  async function logout() {
    await api.post("/auth/logout").catch(() => undefined);
    qc.clear();
    router.replace("/login");
  }

  return (
    <Menu>
      <MenuTrigger className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left transition-colors duration-[20ms] hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]">
        <Logo />
        <span className="truncate text-[14px] font-medium">{me.organisation?.name ?? "Trawerse ERP"}</span>
        <CaretDownIcon className="size-3.5 shrink-0 text-subtle" />
      </MenuTrigger>
      <MenuContent align="start" className="w-[280px]">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <Avatar user={me} size="md" />
          <div className="min-w-0">
            <p className="truncate text-[14px] font-medium">{me.full_name}</p>
            <p className="truncate text-[12px] text-muted">{me.email} · {me.role_name}</p>
          </div>
        </div>
        <MenuSeparator />
        <MenuItem onSelect={() => router.push("/settings")}><GearIcon /> Settings</MenuItem>
        <MenuSeparator />
        <MenuLabel>Appearance</MenuLabel>
        {([["light", SunIcon, "Light"], ["dark", MoonIcon, "Dark"], ["system", MonitorIcon, "Use system setting"]] as const).map(([v, Icon, l]) => (
          <MenuItem key={v} onSelect={() => setTheme(v)}>
            <Icon /> <span className="flex-1">{l}</span> {theme === v && <span className="text-[13px] text-muted">✓</span>}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={logout}><SignOutIcon /> Log out</MenuItem>
      </MenuContent>
    </Menu>
  );
}
