import { createFileRoute, Outlet } from "@tanstack/react-router";
import { SupabaseGate } from "@/components/SupabaseGate";
import { OfflineSalesProvider } from "@/components/OfflineSalesProvider";

export const Route = createFileRoute("/admin")({
  component: AdminAccess,
});

function AdminAccess() {
  return <SupabaseGate requireCompany={false}><OfflineSalesProvider><Outlet /></OfflineSalesProvider></SupabaseGate>;
}