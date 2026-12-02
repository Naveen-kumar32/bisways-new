"use client"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { useDismiss, useFitInViewport } from "./popover"

const TYPEAHEAD_RESET_MS = 700

/**
 * Compact dropdown for toolbars: a button showing the current value and a listbox popover.
 *
 * It never takes focus on mouse use (mousedown is cancelled, like the other toolbar buttons), so a text
 * selection in the editor survives and `onChange` can act on it. While the menu is open the arrow keys,
 * Home/End, Enter/Space, Escape and type-ahead are handled at document level, which makes the keyboard
 * work both when the button has focus and when focus is still in the editor.
 *
 * options: [{ value, label, style?, hint?, disabled? }] — `style` previews the option (e.g. a heading size).
 * Leave `value` undefined for a menu of actions that has no "current" option; the button then shows `placeholder`.
 */
export default function ToolbarDropdown({ label, options, value, onChange, placeholder = "", width, menuWidth, disabled = false, className = "" }) {
	const [open, setOpen] = useState(false)
	const [active, setActive] = useState(0)
	const wrapRef = useRef(null)
	const buttonRef = useRef(null)
	const menuRef = useRef(null)
	const typed = useRef({ text: "", at: 0 })
	const spaceHeld = useRef(false)
	const id = useId()

	// Without a `value` the dropdown is a plain action menu (no check-mark column).
	const hasValue = value !== undefined
	const selectedIndex = hasValue ? options.findIndex((o) => o.value === value) : -1
	const selected = options[selectedIndex]

	const close = useCallback(() => setOpen(false), [])
	useDismiss(wrapRef, open, close)
	const fitStyle = useFitInViewport(menuRef, open)

	const toggle = () => {
		if (!open) setActive(Math.max(selectedIndex, 0))
		setOpen(!open)
	}

	const choose = (option) => {
		if (!option || option.disabled) return
		setOpen(false)
		onChange(option.value, option)
	}

	useEffect(() => {
		if (disabled) setOpen(false)
	}, [disabled])

	// The key handler is attached once per opening; it reads the latest props and state from here.
	const latest = useRef(null)
	latest.current = { options, active, choose }

	useEffect(() => {
		if (!open) return
		const step = (from, dir) => {
			const { options: list } = latest.current
			for (let n = 1; n <= list.length; n++) {
				const i = (from + dir * n + list.length * n) % list.length
				if (!list[i].disabled) return i
			}
			return from
		}
		const onKeyDown = (e) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return
			const { options: list, active: current, choose: pick } = latest.current
			let handled = true
			if (e.key === "ArrowDown") setActive(step(current, 1))
			else if (e.key === "ArrowUp") setActive(step(current, -1))
			else if (e.key === "Home") setActive(step(-1, 1))
			else if (e.key === "End") setActive(step(list.length, -1))
			else if (e.key === "Enter" || e.key === " ") {
				// A focused button "clicks" when Space is released, which would reopen the menu.
				spaceHeld.current = e.key === " " && document.activeElement === buttonRef.current
				pick(list[current])
			} else if (e.key === "Tab") {
				setOpen(false)
				handled = false
			} else if (e.key.length === 1) {
				const now = Date.now()
				const text = (now - typed.current.at > TYPEAHEAD_RESET_MS ? "" : typed.current.text) + e.key.toLowerCase()
				typed.current = { text, at: now }
				const match = list.findIndex((o) => !o.disabled && String(o.label).toLowerCase().startsWith(text))
				if (match >= 0) setActive(match)
			} else handled = false
			if (handled) {
				e.preventDefault()
				e.stopPropagation()
			}
		}
		document.addEventListener("keydown", onKeyDown, true)
		return () => document.removeEventListener("keydown", onKeyDown, true)
	}, [open])

	// Keep the keyboard-highlighted option visible in a scrolling menu (without scrolling the page).
	useEffect(() => {
		const menu = menuRef.current
		const item = open && menu?.children[active]
		if (!item) return
		if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop - 4
		else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight + 4
	}, [open, active])

	return (
		<span className={`adm-pop-wrap${className ? ` ${className}` : ""}`} ref={wrapRef}>
			<button
				ref={buttonRef}
				type="button"
				className="adm-dd-btn"
				style={width ? { width } : undefined}
				title={label}
				aria-label={`${label}: ${selected ? selected.label : placeholder}`}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={open ? `${id}-list` : undefined}
				aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
				disabled={disabled}
				onMouseDown={(e) => e.preventDefault()}
				onClick={toggle}
				onKeyDown={(e) => {
					if (open || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return
					e.preventDefault()
					toggle()
				}}
				onKeyUp={(e) => {
					if (e.key !== " " || !spaceHeld.current) return
					spaceHeld.current = false
					e.preventDefault()
				}}
			>
				<span className="adm-dd-value">{selected ? selected.label : placeholder}</span>
				<ChevronDown size={14} className="adm-dd-chevron" aria-hidden="true" />
			</button>
			{open && (
				<div
					ref={menuRef}
					id={`${id}-list`}
					role="listbox"
					aria-label={label}
					className="adm-pop adm-menu"
					style={{ ...fitStyle, width: menuWidth }}
					onMouseDown={(e) => e.preventDefault()}
				>
					{options.map((o, i) => (
						<div
							key={o.value}
							id={`${id}-opt-${i}`}
							role="option"
							aria-selected={i === selectedIndex}
							aria-disabled={o.disabled || undefined}
							className={`adm-menu-item${i === active ? " is-active" : ""}${i === selectedIndex ? " is-selected" : ""}`}
							onMouseMove={() => !o.disabled && i !== active && setActive(i)}
							onClick={() => choose(o)}
						>
							{hasValue && <Check size={16} strokeWidth={2.5} className="adm-menu-check" aria-hidden="true" />}
							<span className="adm-menu-label" style={o.style}>{o.label}</span>
							{o.hint && <span className="adm-menu-hint">{o.hint}</span>}
						</div>
					))}
				</div>
			)}
		</span>
	)
}
