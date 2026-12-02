import AdminShell from "@/components/admin/AdminShell"
import BlogTable from "@/components/admin/BlogTable"
import { isAdminRequest } from "@/lib/adminAuth"
import { listBlogs } from "@/lib/blogStore"
import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

export default async function AdminHome() {
	if (!isAdminRequest()) redirect("/admin/login")
	const blogs = (await listBlogs({ includeDrafts: true })).map(({ contentHtml, ...rest }) => rest)
	return (
		<AdminShell>
			<BlogTable blogs={blogs} />
		</AdminShell>
	)
}
