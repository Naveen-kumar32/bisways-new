import AdminShell from "@/components/admin/AdminShell"
import BlogForm from "@/components/admin/BlogForm"
import { isAdminRequest } from "@/lib/adminAuth"
import { getBlogById, getBlogByOldSlug, getBlogBySlug } from "@/lib/blogStore"
import { notFound, redirect } from "next/navigation"

export const dynamic = "force-dynamic"

// The edit page lives at the blog's own address: /admin/blogs/<page-address>.
export default async function EditBlog({ params }) {
	if (!isAdminRequest()) redirect("/admin/login")
	const blog = await getBlogBySlug(params.slug, { includeDrafts: true })
	if (!blog) {
		// Bookmarks made with the internal id, or with an address the blog had earlier.
		const moved = (await getBlogById(params.slug)) || (await getBlogByOldSlug(params.slug, { includeDrafts: true }))
		if (moved) redirect(`/admin/blogs/${moved.slug}`)
		notFound()
	}
	return (
		<AdminShell>
			{/* key: remount the editor when switching between blogs */}
			<BlogForm key={blog.id} blog={blog} />
		</AdminShell>
	)
}
