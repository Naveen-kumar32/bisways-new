import AdminShell from "@/components/admin/AdminShell"
import BlogForm from "@/components/admin/BlogForm"
import { isAdminRequest } from "@/lib/adminAuth"
import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

export default function NewBlog() {
	if (!isAdminRequest()) redirect("/admin/login")
	return (
		<AdminShell>
			<BlogForm />
		</AdminShell>
	)
}
