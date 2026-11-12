import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminLogin } from "@/components/dashboard/admin-login";
import { adminCookie, validAdminSession } from "@/lib/http/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export default async function AdminLoginPage() {
  if (validAdminSession((await cookies()).get(adminCookie)?.value)) redirect("/admin");
  return <AdminLogin />;
}
