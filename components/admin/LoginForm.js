"use client"
import { useState } from "react"
import { useRouter } from "next/navigation"

export default function LoginForm({ configured }) {
	const router = useRouter()
	const [password, setPassword] = useState("")
	const [error, setError] = useState("")
	const [busy, setBusy] = useState(false)

	const submit = async (e) => {
		e.preventDefault()
		setBusy(true)
		setError("")
		const res = await fetch("/api/admin/login", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ password }),
		})
		const data = await res.json().catch(() => ({}))
		setBusy(false)
		if (!res.ok) return setError(data.error || "Could not sign in.")
		router.replace("/admin")
		router.refresh()
	}

	return (
		<div className="adm adm-login">
			<form className="adm-card adm-login-card" onSubmit={submit}>
				<img src="/images/section/header-logo.svg" alt="Bisways" className="adm-login-logo" />
				<h1>Blog admin</h1>
				{!configured ? (
					<p className="adm-error">
						Admin login is not set up yet. Add a line <code>ADMIN_PASSWORD=your-password</code> to the <code>.env</code> file and restart the server.
					</p>
				) : (
					<>
						<label className="adm-field">
							<span>Password</span>
							<input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
						</label>
						{error && <p className="adm-error">{error}</p>}
						<button type="submit" className="adm-btn adm-btn-primary adm-btn-block" disabled={busy}>
							{busy ? "Signing in…" : "Sign in"}
						</button>
					</>
				)}
			</form>
		</div>
	)
}
