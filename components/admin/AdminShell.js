"use client"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ExternalLink, LogOut } from "lucide-react"

export default function AdminShell({ children }) {
	const router = useRouter()
	const logout = async () => {
		await fetch("/api/admin/logout", { method: "POST" })
		router.push("/admin/login")
		router.refresh()
	}
	return (
		<div className="adm">
			<header className="adm-top">
				<Link href="/admin" className="adm-brand">
					<img src="/images/section/header-logo.svg" alt="Bisways" />
					<span>Blog admin</span>
				</Link>
				<nav>
					<Link href="/admin">All blogs</Link>
					<Link href="/admin/blogs/new">New blog</Link>
					<a href="/blog-standard" target="_blank" rel="noreferrer" title="View site"><span className="adm-nav-label">View site</span> <ExternalLink size={15} /></a>
					<button type="button" onClick={logout} title="Log out"><LogOut size={15} /> <span className="adm-nav-label">Log out</span></button>
				</nav>
			</header>
			<main className="adm-content">{children}</main>
		</div>
	)
}
