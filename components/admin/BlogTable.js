"use client"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowDown, ArrowUp, ExternalLink, Pencil, Plus, Search, Trash2 } from "lucide-react"

export default function BlogTable({ blogs }) {
	const router = useRouter()
	const [query, setQuery] = useState("")
	const [status, setStatus] = useState("all")
	const [busy, setBusy] = useState(null)

	const rows = useMemo(() => {
		const q = query.trim().toLowerCase()
		return blogs
			.map((b, position) => ({ ...b, position }))
			.filter((b) => status === "all" || (status === "published" ? b.published : !b.published))
			.filter((b) => !q || [b.title, b.slug, b.category, ...(b.tags || [])].some((v) => String(v || "").toLowerCase().includes(q)))
	}, [blogs, query, status])

	const call = async (id, init) => {
		setBusy(id)
		const res = await fetch(`/api/admin/blogs/${id}`, { headers: { "Content-Type": "application/json" }, ...init })
		setBusy(null)
		if (res.status === 401) return router.push("/admin/login")
		if (!res.ok) return window.alert("Something went wrong. Please try again.")
		router.refresh()
	}

	const remove = (b) => window.confirm(`Delete "${b.title}"? This cannot be undone.`) && call(b.id, { method: "DELETE" })
	const move = (b, dir) => call(b.id, { method: "PATCH", body: JSON.stringify({ move: dir }) })
	const togglePublish = (b) => call(b.id, { method: "PUT", body: JSON.stringify({ published: !b.published }) })

	const publishedCount = blogs.filter((b) => b.published).length
	const canReorder = !query && status === "all"

	return (
		<div className="adm-page">
			<div className="adm-page-head">
				<div>
					<h1>Blogs</h1>
					<p className="adm-muted">{blogs.length} blogs · {publishedCount} published · {blogs.length - publishedCount} drafts. The order here is the order on the website.</p>
				</div>
				<Link href="/admin/blogs/new" className="adm-btn adm-btn-primary"><Plus size={16} /> New blog</Link>
			</div>

			<div className="adm-filters">
				<label className="adm-search">
					<Search size={16} />
					<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title, URL, category or tag" aria-label="Search blogs" />
				</label>
				<select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
					<option value="all">All blogs</option>
					<option value="published">Published</option>
					<option value="draft">Drafts</option>
				</select>
			</div>

			<div className="adm-table-wrap">
				<table className="adm-table">
					<thead>
						<tr>
							<th className="adm-fit">Order</th>
							<th>Title</th>
							<th>Category</th>
							<th className="adm-fit">Date</th>
							<th className="adm-fit">Status</th>
							<th className="adm-fit" aria-label="Actions" />
						</tr>
					</thead>
					<tbody>
						{rows.map((b) => (
							<tr key={b.id} className={busy === b.id ? "is-busy" : ""}>
								<td>
									<div className="adm-order">
										<button type="button" className="adm-icon-btn" title="Move up" disabled={!canReorder || b.position === 0} onClick={() => move(b, "up")}><ArrowUp size={15} /></button>
										<button type="button" className="adm-icon-btn" title="Move down" disabled={!canReorder || b.position === blogs.length - 1} onClick={() => move(b, "down")}><ArrowDown size={15} /></button>
									</div>
								</td>
								<td className="adm-col-title">
									<Link href={`/admin/blogs/${b.slug}`} className="adm-row-title">{b.title || "(untitled)"}</Link>
									<div className="adm-muted adm-small">/{b.slug}</div>
								</td>
								<td className="adm-small">{b.category}</td>
								<td className="adm-small adm-nowrap">{b.date}</td>
								<td>
									<button type="button" className={`adm-badge ${b.published ? "is-on" : ""}`} title="Click to switch" onClick={() => togglePublish(b)}>
										{b.published ? "Published" : "Draft"}
									</button>
								</td>
								<td>
									<div className="adm-actions">
										<Link href={`/admin/blogs/${b.slug}`} className="adm-icon-btn" title="Edit"><Pencil size={16} /></Link>
										<a href={`/${b.slug}`} target="_blank" rel="noreferrer" className="adm-icon-btn" title="View on site"><ExternalLink size={16} /></a>
										<button type="button" className="adm-icon-btn adm-danger" title="Delete" onClick={() => remove(b)}><Trash2 size={16} /></button>
									</div>
								</td>
							</tr>
						))}
						{!rows.length && (
							<tr>
								<td colSpan={6} className="adm-empty">No blogs match.</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
		</div>
	)
}
