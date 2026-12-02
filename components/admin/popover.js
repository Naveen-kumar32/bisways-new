"use client"
import { useEffect, useLayoutEffect, useState } from "react"

const EDGE = 8

// Closes a popover on a click outside `wrapRef` or on Escape. Escape is consumed, so a dialog or the
// full-screen editor underneath does not react to the same key press.
export function useDismiss(wrapRef, open, onClose) {
	useEffect(() => {
		if (!open) return
		const onMouseDown = (e) => !wrapRef.current?.contains(e.target) && onClose()
		const onKeyDown = (e) => {
			if (e.key !== "Escape") return
			e.preventDefault()
			e.stopPropagation()
			onClose()
		}
		document.addEventListener("mousedown", onMouseDown)
		document.addEventListener("keydown", onKeyDown, true)
		return () => {
			document.removeEventListener("mousedown", onMouseDown)
			document.removeEventListener("keydown", onKeyDown, true)
		}
	}, [wrapRef, open, onClose])
}

// Keeps an absolutely positioned popover inside the viewport. Returns a style for the popover element:
// a horizontal shift when it would cross the right/left edge, and a max-height when it would cross the bottom.
export function useFitInViewport(popRef, open) {
	const [fit, setFit] = useState(null)
	useLayoutEffect(() => {
		if (!open) return setFit(null)
		const measure = () => {
			const node = popRef.current
			if (!node) return
			// Measure the natural position (without the previous shift) so repeated calls are stable.
			const prev = node.style.transform
			node.style.transform = "none"
			const r = node.getBoundingClientRect()
			node.style.transform = prev
			const width = document.documentElement.clientWidth
			const over = r.right - (width - EDGE)
			const shift = over > 0 ? -Math.min(over, Math.max(0, r.left - EDGE)) : 0
			const room = Math.floor(window.innerHeight - r.top - EDGE)
			setFit({ shift, maxHeight: room < r.height ? Math.max(room, 140) : null })
		}
		measure()
		window.addEventListener("resize", measure)
		return () => window.removeEventListener("resize", measure)
	}, [popRef, open])
	if (!fit) return undefined
	return {
		transform: fit.shift ? `translateX(${fit.shift}px)` : undefined,
		maxHeight: fit.maxHeight ?? undefined,
		overflowY: fit.maxHeight ? "auto" : undefined,
	}
}
