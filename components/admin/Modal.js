"use client"
import { useEffect, useId, useRef } from "react"
import { X } from "lucide-react"

/**
 * Admin dialog. It is rendered inside the blog <form>, so it must not be a <form> itself: a nested form is
 * invalid HTML and its submit would also save the blog. Enter in a single-line field calls `onSubmit` instead.
 */
export default function Modal({ title, onClose, onSubmit, wide = false, footer, children }) {
	const panelRef = useRef(null)
	const titleId = useId()

	// Give the dialog keyboard focus unless a field inside it asked for it (autoFocus).
	useEffect(() => {
		const panel = panelRef.current
		if (panel && !panel.contains(document.activeElement)) panel.focus()
	}, [])

	const onKeyDown = (e) => {
		if (e.key === "Escape") {
			e.stopPropagation()
			onClose()
		} else if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type !== "file") {
			// Also keeps Enter from submitting the surrounding blog form.
			e.preventDefault()
			onSubmit?.()
		}
	}

	return (
		<div className="adm-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
			<div
				ref={panelRef}
				className={`adm-modal${wide ? " adm-modal-wide" : ""}`}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
				onKeyDown={onKeyDown}
			>
				<div className="adm-modal-head">
					<h3 id={titleId}>{title}</h3>
					<button type="button" className="adm-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
				</div>
				{children}
				{footer && <div className="adm-modal-foot">{footer}</div>}
			</div>
		</div>
	)
}
