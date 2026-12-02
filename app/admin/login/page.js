import LoginForm from "@/components/admin/LoginForm"
import { isAdminConfigured, isAdminRequest } from "@/lib/adminAuth"
import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

export default function AdminLogin() {
	if (isAdminRequest()) redirect("/admin")
	return <LoginForm configured={isAdminConfigured()} />
}
