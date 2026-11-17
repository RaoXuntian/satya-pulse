import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminPanel } from "@/components/dashboard/admin-panel";
import { adminCookie, validAdminSession } from "@/lib/http/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export default async function AdminPage() {
  if (!validAdminSession((await cookies()).get(adminCookie)?.value)) redirect("/admin/login");
  return <AdminPanel />;
}
