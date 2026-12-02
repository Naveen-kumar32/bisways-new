import Layout from "@/components/layout/Layout"
import BlogDetail from "@/components/blog/BlogDetail"
import BlogList from "@/components/blog/BlogList"
import { getBlogByOldSlug, getBlogBySlug, getBlogPage, listBlogs } from "@/lib/blogStore"
import { isAdminRequest } from "@/lib/adminAuth"
import { notFound, permanentRedirect } from "next/navigation"
import { cache } from "react"

// Blog posts are edited from /admin, so always read the latest saved data.
export const dynamic = "force-dynamic"

// "/blog-2", "/blog-3", ... are the listing pages after page 1 ("/blog-standard").
function listingPageNumber(slug) {
	const m = /^blog-(\d+)$/.exec(slug)
	return m && Number(m[1]) >= 2 ? Number(m[1]) : null
}

// What lives at this address: a listing page, a blog, an old blog address that moved, or nothing.
// cache() shares the lookup between generateMetadata and the page within one request.
const resolveSlug = cache(async (slug) => {
	const pageNumber = listingPageNumber(slug)
	if (pageNumber) {
		const listing = await getBlogPage(pageNumber)
		return listing.items.length ? { listing } : {}
	}
	// Signed-in admins can preview drafts at their real URL.
	const includeDrafts = isAdminRequest()
	const blog = await getBlogBySlug(slug, { includeDrafts })
	if (blog) return { blog }
	const moved = await getBlogByOldSlug(slug, { includeDrafts })
	return moved ? { movedTo: `/${moved.slug}` } : {}
})

// Redirects and 404s are raised here (not only in the page) because metadata is resolved before
// the response starts streaming, so the browser and search engines get a real 308 / 404 status.
export async function generateMetadata({ params }) {
	const { listing, blog, movedTo } = await resolveSlug(params.slug)
	if (movedTo) permanentRedirect(movedTo)
	if (listing) return { title: `Blogs – Page ${listing.page} | Bisways Consulting Group` }
	if (!blog) notFound()
	return {
		title: `${blog.title} | Bisways Consulting Group`,
		description: blog.excerpt || undefined,
		keywords: blog.tags?.length ? blog.tags : undefined,
	}
}

export default async function SlugPage({ params }) {
	const { listing, blog, movedTo } = await resolveSlug(params.slug)
	if (movedTo) permanentRedirect(movedTo)

	if (listing) {
		return (
			<Layout breadcrumbTitle="Bisways Blogs" mainCls="padding-0" breadcrumbImage="/images/section/blog-index.svg">
				<BlogList items={listing.items} page={listing.page} totalPages={listing.totalPages} />
			</Layout>
		)
	}

	if (!blog) notFound()
	const recent = (await listBlogs()).filter((b) => b.id !== blog.id).slice(0, 4)

	return (
		<Layout breadcrumbAlt={1} date={blog.date} category={blog.category} breadcrumbText={blog.heroTitle || blog.title}>
			{!blog.published && (
				<div style={{ background: "#fff3cd", color: "#7a5a00", padding: "12px 20px", textAlign: "center", fontWeight: 600 }}>
					Draft preview — only signed-in admins can see this page.
				</div>
			)}
			<BlogDetail blog={blog} recent={recent} />
		</Layout>
	)
}
