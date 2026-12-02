import Layout from "@/components/layout/Layout"
import BlogList from "@/components/blog/BlogList"
import { getBlogPage, listBlogs } from "@/lib/blogStore"

export const dynamic = "force-dynamic"

export const metadata = {
	title: "Blogs | Bisways Consulting Group",
}

export default async function BlogStandardPage({ searchParams }) {
	const query = typeof searchParams?.q === "string" ? searchParams.q.trim() : ""
	let data
	if (query) {
		const q = query.toLowerCase()
		const items = (await listBlogs()).filter((b) =>
			[b.title, b.excerpt, b.category, ...(b.tags || [])].some((v) => String(v || "").toLowerCase().includes(q))
		)
		data = { items, page: 1, totalPages: 1 }
	} else {
		data = await getBlogPage(1)
	}
	return (
		<Layout breadcrumbTitle="Bisways Blogs" mainCls="padding-0" breadcrumbImage="/images/section/blog-index.svg">
			<BlogList {...data} query={query} />
		</Layout>
	)
}
