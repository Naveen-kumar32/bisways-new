"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, ExternalLink, Save, Trash2 } from "lucide-react"
import RichEditor from "./RichEditor"

const DEFAULT_CTA = {
	title: "Need expert help with your compliance?",
	text: "Connect with Bisways Consulting Group — your trusted partner for Taxation, Audit, Compliance and Business Advisory solutions.",
	buttonLabel: "Schedule a Free Consultation",
	buttonLink: "https://bisways.zohobookings.com/#/booking",
}

const slugify = (t) =>
	String(t || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
		.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^(.{0,80})(?:-.*)?$/, "$1").slice(0, 80).replace(/-+$/g, "")

// Stored dates look like "December 5, 2022"; the date picker needs "2022-12-05".
function toInputDate(display) {
	const d = new Date(display)
	if (!display || Number.isNaN(d.getTime())) return ""
	const pad = (n) => String(n).padStart(2, "0")
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function toDisplayDate(input) {
	if (!input) return ""
	const [y, m, d] = input.split("-").map(Number)
	return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
}

async function uploadImage(file) {
	const body = new FormData()
	body.append("file", file)
	const res = await fetch("/api/admin/upload", { method: "POST", body })
	const data = await res.json().catch(() => ({}))
	if (!res.ok) throw new Error(data.error || "Upload failed.")
	return data.url
}

export default function BlogForm({ blog }) {
	const router = useRouter()
	const isNew = !blog
	const [form, setForm] = useState(() => ({
		title: blog?.title || "",
		slug: blog?.slug || "",
		heroTitle: blog?.heroTitle || "",
		category: blog?.category || "",
		date: blog?.date || toDisplayDate(toInputDate(new Date().toDateString())),
		excerpt: blog?.excerpt || "",
		tags: (blog?.tags || []).join(", "),
		published: blog?.published ?? true,
		cta: { ...DEFAULT_CTA, ...(blog?.cta || {}) },
	}))
	const contentRef = useRef(blog?.contentHtml || "")
	const [slugTouched, setSlugTouched] = useState(!isNew)
	const [dirty, setDirty] = useState(false)
	const [saving, setSaving] = useState(false)
	const [message, setMessage] = useState(null)

	const set = (key, value) => {
		setForm((f) => {
			const next = { ...f, [key]: value }
			if (key === "title" && !slugTouched) next.slug = slugify(value)
			return next
		})
		setDirty(true)
	}
	const setCta = (key, value) => {
		setForm((f) => ({ ...f, cta: { ...f.cta, [key]: value } }))
		setDirty(true)
	}
	const onContentChange = useCallback((html) => {
		contentRef.current = html
		setDirty(true)
	}, [])

	const save = useCallback(
		async (thenView = false) => {
			if (saving) return
			setSaving(true)
			setMessage(null)
			const payload = {
				...form,
				tags: form.tags.split(/[,|]/).map((t) => t.trim()).filter(Boolean),
				contentHtml: contentRef.current,
			}
			try {
				const res = await fetch(isNew ? "/api/admin/blogs" : `/api/admin/blogs/${blog.id}`, {
					method: isNew ? "POST" : "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(payload),
				})
				const data = await res.json().catch(() => ({}))
				if (res.status === 401) throw new Error("Your login has expired. Open /admin/login in a new tab, sign in, then press Save again.")
				if (!res.ok) throw new Error(data.error || "Could not save.")
				setDirty(false)
				setMessage({ ok: true, text: `Saved at ${new Date().toLocaleTimeString()}` })
				if (thenView) window.open(`/${data.blog.slug}`, "_blank")
				// The edit page's own URL is the blog's address, so follow it when the address changes.
				if (isNew || data.blog.slug !== blog.slug) router.replace(`/admin/blogs/${data.blog.slug}`)
				else router.refresh()
			} catch (err) {
				setMessage({ ok: false, text: err.message })
			} finally {
				setSaving(false)
			}
		},
		[form, isNew, blog, router, saving]
	)

	// Ctrl/Cmd+S saves; warn before leaving with unsaved changes.
	useEffect(() => {
		const onKey = (e) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
				e.preventDefault()
				save()
			}
		}
		const onLeave = (e) => {
			if (!dirty) return
			e.preventDefault()
			e.returnValue = ""
		}
		window.addEventListener("keydown", onKey)
		window.addEventListener("beforeunload", onLeave)
		return () => {
			window.removeEventListener("keydown", onKey)
			window.removeEventListener("beforeunload", onLeave)
		}
	}, [save, dirty])

	const remove = async () => {
		if (!window.confirm(`Delete "${blog.title}"? This cannot be undone.`)) return
		const res = await fetch(`/api/admin/blogs/${blog.id}`, { method: "DELETE" })
		if (res.ok) {
			setDirty(false)
			router.push("/admin")
			router.refresh()
		} else setMessage({ ok: false, text: "Could not delete the blog." })
	}

	return (
		<form className="adm-editor-page" onSubmit={(e) => { e.preventDefault(); save() }}>
			<div className="adm-editor-bar">
				<Link href="/admin" className="adm-btn" onClick={(e) => dirty && !window.confirm("Leave without saving your changes?") && e.preventDefault()}>
					<ArrowLeft size={16} /> All blogs
				</Link>
				<h1>{isNew ? "New blog" : "Edit blog"}</h1>
				<span className="adm-grow" />
				{message && <span className={`adm-bar-msg ${message.ok ? "adm-ok" : "adm-error"}`} title={message.text}>{message.text}</span>}
				{dirty && !message && <span className="adm-bar-msg adm-muted">Unsaved changes</span>}
				{!isNew && (
					<a className="adm-btn" href={`/${blog.slug}`} target="_blank" rel="noreferrer">
						<ExternalLink size={16} /> View
					</a>
				)}
				<button type="button" className="adm-btn" disabled={saving} onClick={() => save(true)}>Save &amp; view</button>
				<button type="submit" className="adm-btn adm-btn-primary" disabled={saving}>
					<Save size={16} /> {saving ? "Saving…" : "Save"}
				</button>
			</div>

			<div className="adm-editor-grid">
				<div className="adm-main-col">
					<label className="adm-field">
						<span>Title <em>(shown on the blog list)</em></span>
						<input className="adm-title-input" value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. GST Registration – Who Needs It and How to Apply" required />
					</label>

					<div className="adm-field">
						<span>Article</span>
						<RichEditor initialHtml={blog?.contentHtml || ""} onChange={onContentChange} onUploadImage={uploadImage} />
					</div>
				</div>

				<aside className="adm-side-col">
					<section className="adm-card">
						<h2>Publishing</h2>
						<label className="adm-switch">
							<input type="checkbox" checked={form.published} onChange={(e) => set("published", e.target.checked)} />
							<span>{form.published ? "Published — visible on the website" : "Draft — hidden from visitors"}</span>
						</label>
						<label className="adm-field">
							<span>Published date</span>
							<input type="date" value={toInputDate(form.date)} onChange={(e) => set("date", toDisplayDate(e.target.value))} />
						</label>
						<label className="adm-field">
							<span>Page address</span>
							<div className="adm-slug">
								<span>/</span>
								<input
									value={form.slug}
									onChange={(e) => { setSlugTouched(true); set("slug", slugify(e.target.value) || e.target.value.toLowerCase()) }}
									placeholder="gst-registration-guide"
								/>
							</div>
							<small className="adm-muted">Use words from the title. If you change it later, the old address redirects here automatically.</small>
						</label>
						{!isNew && (
							<button type="button" className="adm-btn adm-btn-danger adm-btn-block" onClick={remove}>
								<Trash2 size={16} /> Delete blog
							</button>
						)}
					</section>

					<section className="adm-card">
						<h2>Listing &amp; banner</h2>
						<label className="adm-field">
							<span>Short description <em>(blog list &amp; Google)</em></span>
							<textarea rows={4} value={form.excerpt} onChange={(e) => set("excerpt", e.target.value)} />
						</label>
						<label className="adm-field">
							<span>Banner heading <em>(top of the article; defaults to the title)</em></span>
							<input value={form.heroTitle} onChange={(e) => set("heroTitle", e.target.value)} placeholder={form.title} />
						</label>
						<label className="adm-field">
							<span>Category <em>(shown in the banner)</em></span>
							<input value={form.category} onChange={(e) => set("category", e.target.value)} placeholder="e.g. GST Compliance" />
						</label>
						<label className="adm-field">
							<span>Tags <em>(comma separated)</em></span>
							<input value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="GST, Input Tax Credit, Compliance" />
						</label>
					</section>

					<section className="adm-card">
						<h2>Call-to-action box</h2>
						<p className="adm-muted">The dark blue box shown below the article. Leave the heading and text empty to hide it.</p>
						<label className="adm-field">
							<span>Heading</span>
							<input value={form.cta.title} onChange={(e) => setCta("title", e.target.value)} />
						</label>
						<label className="adm-field">
							<span>Text</span>
							<textarea rows={3} value={form.cta.text} onChange={(e) => setCta("text", e.target.value)} />
						</label>
						<label className="adm-field">
							<span>Button label</span>
							<input value={form.cta.buttonLabel} onChange={(e) => setCta("buttonLabel", e.target.value)} />
						</label>
						<label className="adm-field">
							<span>Button link</span>
							<input value={form.cta.buttonLink} onChange={(e) => setCta("buttonLink", e.target.value)} />
						</label>
					</section>
				</aside>
			</div>
		</form>
	)
}
