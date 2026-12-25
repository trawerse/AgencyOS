"use client";

import { usePathname, useRouter } from "next/navigation";
import { GearIcon, LockSimpleIcon } from "@phosphor-icons/react";
import { hasPermission, useMe } from "@/lib/session";
import { EmptyState, PageHeader, Tabs } from "@/components/ui/misc";

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const tabs = [
    { value: "/settings", label: "My account" },
    { value: "/settings/security", label: "Security" },
    ...(me.capabilities.view_org ? [{ value: "/settings/organisation", label: "Organisation" }] : []),
    ...(me.capabilities.view_roles ? [{ value: "/settings/roles", label: "Roles & permissions" }] : []),
    ...(hasPermission(me, "settings.view") ? [{ value: "/settings/fields", label: "Custom fields" }, { value: "/settings/features", label: "Features" }] : []),
    ...(me.capabilities.manage_pipelines || hasPermission(me, "settings.edit") ? [{ value: "/settings/sales", label: "Sales" }] : []),
    ...(me.features?.["it-projects"] && me.capabilities.view_support ? [{ value: "/settings/support", label: "Support SLAs" }] : []),
    ...((me.features?.recruitment && me.capabilities.view_recruitment) || (me.features?.admissions && me.capabilities.view_admissions)
      ? [{ value: "/settings/documents", label: "Document checklists" }] : []),
    ...(me.features?.["integrations.biometric"] && hasPermission(me, "attendance.edit", "all") ? [{ value: "/settings/attendance", label: "Attendance devices" }] : []),
    ...(hasPermission(me, "attendance.edit", "all") ? [{ value: "/settings/attendance-rules", label: "Attendance rules" }] : []),
    ...(hasPermission(me, "automation.view") ? [{ value: "/settings/automation", label: "Automation" }] : []),
    { value: "/settings/approvals", label: hasPermission(me, "approvals.view") ? "Approvals" : "Delegation" },
  ];
  const owner = [...tabs].reverse().find((t) => pathname === t.value || pathname.startsWith(`${t.value}/`))?.value;
  const active = owner ?? "/settings";
  // "/settings" matches only itself; any other path needs a tab this person has.
  const allowed = owner !== undefined && (owner !== "/settings" || pathname === "/settings");
  return (
    <div className="max-w-5xl">
      <PageHeader icon={<GearIcon />} title="Settings" description="Your account, and how Trawerse ERP is set up for everyone.">
        <Tabs value={active} onValueChange={(v) => router.push(v)} items={tabs} />
      </PageHeader>
      {allowed ? children : <EmptyState icon={<LockSimpleIcon />} title="Not available to you" description="This part of settings isn't open to your role. Ask an administrator if you need it." />}
    </div>
  );
}
