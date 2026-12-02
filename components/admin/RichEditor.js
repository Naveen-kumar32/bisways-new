"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import {
	AlignCenter, AlignJustify, AlignLeft, AlignRight, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd,
	BetweenVerticalStart, Bold, Code, Highlighter, ImagePlus, IndentDecrease, IndentIncrease, Italic, Link, ListChecks,
	List, ListOrdered, Maximize2, Minimize2, Minus, PaintBucket, Palette, Redo2, RemoveFormatting, Sheet, Strikethrough,
	Subscript, Superscript, Table, TableProperties, Trash2, Underline, Undo2, Unlink,
} from "lucide-react"
import Modal from "./Modal"
import ToolbarDropdown from "./ToolbarDropdown"
import { useDismiss, useFitInViewport } from "./popover"
import TableSheetDialog from "./TableSheetDialog"
import {
	applyGridToTable, closestIn, deleteColumn, deleteRow, emptyGrid, gridToTableHtml, insertColumn, insertRow, nodeFromPath,
	nodePath, parseTsv, placeCaret, removeTable, sanitizePastedHtml, tableToGrid, toggleHeaderRow,
} from "./editorUtils"

// `style` previews each option inside the dropdown menu.
const BLOCK_OPTIONS = [
	{ value: "p", label: "Paragraph" },
	{ value: "h2", label: "Heading 2", style: { fontSize: 20, fontWeight: 700 } },
	{ value: "h3", label: "Heading 3", style: { fontSize: 18, fontWeight: 700 } },
	{ value: "h4", label: "Heading 4", style: { fontSize: 16, fontWeight: 700 } },
	{ value: "h5", label: "Heading 5", style: { fontSize: 14, fontWeight: 700 } },
	{ value: "h6", label: "Heading 6", style: { fontSize: 13, fontWeight: 700 } },
	{ value: "blockquote", label: "Quote", style: { fontStyle: "italic" } },
]
const SIZE_OPTIONS = [
	{ value: "", label: "Default" },
	...[14, 16, 18, 20, 24, 28, 32, 40].map((px) => ({ value: `${px}px`, label: String(px), style: { fontSize: Math.min(px, 22) } })),
]
const TEXT_COLORS = ["#0b1972", "#e6ac41", "#ba1616", "#000000", "#444444", "#888888", "#1e7b34", "#1565c0", "#ffffff"]
const HIGHLIGHTS = ["#fff59d", "#ffe0b2", "#c8e6c9", "#bbdefb", "#f8bbd0", "#e1e4f2"]
const CELL_COLORS = ["#0b1972", "#e6ac41", "#f6f7fb", "#e1e4f2", "#fff8e1", "#e8f5e9", "#fdecea", "#ffffff"]
const CHECK_ICON = '<div class="icon"><i class="icon-check"></i></div>'

function Btn({ title, onClick, active, disabled, children }) {
	return (
		<button
			type="button"
			title={title}
			aria-label={title}
			aria-pressed={active || undefined}
			className={`rte-btn${active ? " on" : ""}`}
			disabled={disabled}
			onMouseDown={(e) => e.preventDefault()}
			onClick={onClick}
		>
			{children}
		</button>
	)
}

function ColorMenu({ title, icon, colors, onPick, clearLabel }) {
	const [open, setOpen] = useState(false)
	const wrapRef = useRef(null)
	const popRef = useRef(null)
	const close = useCallback(() => setOpen(false), [])
	useDismiss(wrapRef, open, close)
	const fitStyle = useFitInViewport(popRef, open)
	return (
		<span className="adm-pop-wrap" ref={wrapRef}>
			<Btn title={title} onClick={() => setOpen((o) => !o)} active={open}>{icon}</Btn>
			{open && (
				<span ref={popRef} className="adm-pop rte-pop" style={fitStyle} onMouseDown={(e) => e.target.tagName !== "INPUT" && e.preventDefault()}>
					<span className="rte-swatches">
						{colors.map((c) => (
							<button type="button" key={c} title={c} aria-label={c} className="rte-swatch" style={{ background: c }} onClick={() => { onPick(c); setOpen(false) }} />
						))}
					</span>
					<label className="rte-custom-color">
						Custom colour <input type="color" onChange={(e) => onPick(e.target.value)} />
					</label>
					{clearLabel && (
						<button type="button" className="rte-clear" onClick={() => { onPick(null); setOpen(false) }}>{clearLabel}</button>
					)}
				</span>
			)}
		</span>
	)
}

function LinkDialog({ initial, onApply, onRemove, onClose }) {
	const [url, setUrl] = useState(initial.url || "")
	const [text, setText] = useState(initial.text || "")
	const [newTab, setNewTab] = useState(initial.newTab ?? true)
	const apply = () => url.trim() && onApply({ url: url.trim(), text, newTab })
	return (
		<Modal
			title={initial.editing ? "Edit link" : "Insert link"}
			onClose={onClose}
			onSubmit={apply}
			footer={
				<>
					{initial.editing && <button type="button" className="adm-btn adm-btn-danger adm-foot-start" onClick={onRemove}>Remove link</button>}
					<button type="button" className="adm-btn" onClick={onClose}>Cancel</button>
					<button type="button" className="adm-btn adm-btn-primary" onClick={apply} disabled={!url.trim()}>Apply</button>
				</>
			}
		>
			<label className="adm-field">
				<span>Link address</span>
				<input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com or /contact" />
			</label>
			{initial.askText && (
				<label className="adm-field">
					<span>Text to show</span>
					<input value={text} onChange={(e) => setText(e.target.value)} placeholder="Leave empty to show the address" />
				</label>
			)}
			<label className="adm-check">
				<input type="checkbox" checked={newTab} onChange={(e) => setNewTab(e.target.checked)} />
				<span>Open in a new tab</span>
			</label>
		</Modal>
	)
}

function ImageDialog({ onUpload, onApply, onClose }) {
	const [url, setUrl] = useState("")
	const [alt, setAlt] = useState("")
	const [width, setWidth] = useState("100%")
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState("")
	const upload = async (file) => {
		if (!file) return
		setBusy(true)
		setError("")
		try {
			setUrl(await onUpload(file))
		} catch (err) {
			setError(err.message || "Upload failed.")
		} finally {
			setBusy(false)
		}
	}
	const apply = () => url && !busy && onApply({ url, alt, width })
	return (
		<Modal
			title="Insert image"
			onClose={onClose}
			onSubmit={apply}
			footer={
				<>
					<button type="button" className="adm-btn" onClick={onClose}>Cancel</button>
					<button type="button" className="adm-btn adm-btn-primary" onClick={apply} disabled={!url || busy}>Insert image</button>
				</>
			}
		>
			<label className="adm-field">
				<span>Upload from computer <em>(PNG, JPG, WEBP, GIF — max 5 MB)</em></span>
				<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => upload(e.target.files?.[0])} disabled={busy} />
			</label>
			<label className="adm-field">
				<span>…or image address</span>
				<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… or /images/…" />
			</label>
			<label className="adm-field">
				<span>Description <em>(alt text, helps SEO)</em></span>
				<input value={alt} onChange={(e) => setAlt(e.target.value)} />
			</label>
			<label className="adm-field">
				<span>Width</span>
				<select value={width} onChange={(e) => setWidth(e.target.value)}>
					{["100%", "75%", "50%", "25%"].map((w) => <option key={w}>{w}</option>)}
				</select>
			</label>
			{busy && <p className="adm-muted">Uploading…</p>}
			{error && <p className="adm-error">{error}</p>}
			{url && !busy && <img src={url} alt="" className="adm-img-preview" />}
		</Modal>
	)
}

// The editor marks the clicked image with a class; it must never be saved.
const cleanHtml = (html) => html.replace(/ class="rte-img-selected"/g, "").replace(/ rte-img-selected/g, "")

const prettyHtml = (html) =>
	html.replace(/(<\/(?:p|h[1-6]|ul|ol|li|table|thead|tbody|tr|blockquote|div)>)(?!\n)/g, "$1\n").replace(/(<br>)(?!\n)/g, "$1\n")

export default function RichEditor({ initialHtml, onChange, onUploadImage }) {
	const editorRef = useRef(null)
	const savedRange = useRef(null)
	const selectedImg = useRef(null)
	const history = useRef({ stack: [], index: -1, timer: null })
	const [mode, setMode] = useState("visual")
	const [source, setSource] = useState("")
	const [ui, setUi] = useState({ formats: {}, block: "p", inTable: false, inChecklist: false, image: false, link: false })
	const [dialog, setDialog] = useState(null)
	const [fullscreen, setFullscreen] = useState(false)
	const [words, setWords] = useState(0)

	const el = () => editorRef.current

	const emit = useCallback(() => {
		const node = editorRef.current
		if (!node) return
		onChange?.(cleanHtml(node.innerHTML))
		setWords((node.innerText.match(/\S+/g) || []).length)
	}, [onChange])

	// ---------- history (own undo stack, so table and list tools can be undone too) ----------
	const snapshot = () => {
		const node = el()
		const sel = window.getSelection()
		let caret = null
		if (sel.rangeCount && node.contains(sel.anchorNode)) {
			const r = sel.getRangeAt(0)
			caret = { path: nodePath(node, r.startContainer), offset: r.startOffset }
		}
		return { html: node.innerHTML, caret }
	}
	const record = () => {
		const h = history.current
		clearTimeout(h.timer)
		h.timer = null
		const snap = snapshot()
		const cur = h.stack[h.index]
		if (cur && cur.html === snap.html) {
			cur.caret = snap.caret
			return
		}
		h.stack = h.stack.slice(0, h.index + 1)
		h.stack.push(snap)
		if (h.stack.length > 300) h.stack.shift()
		h.index = h.stack.length - 1
	}
	const scheduleRecord = () => {
		const h = history.current
		clearTimeout(h.timer)
		h.timer = setTimeout(record, 600)
	}
	const applySnap = (snap) => {
		const node = el()
		node.innerHTML = snap.html
		node.focus()
		const target = snap.caret && nodeFromPath(node, snap.caret.path)
		if (target) {
			const max = target.nodeType === 3 ? target.length : target.childNodes.length
			const range = document.createRange()
			range.setStart(target, Math.min(snap.caret.offset, max))
			range.collapse(true)
			const sel = window.getSelection()
			sel.removeAllRanges()
			sel.addRange(range)
		} else placeCaret(node, true)
		emit()
	}
	const undo = () => {
		if (history.current.timer) record()
		const h = history.current
		if (h.index > 0) applySnap(h.stack[--h.index])
	}
	const redo = () => {
		const h = history.current
		if (h.index < h.stack.length - 1) applySnap(h.stack[++h.index])
	}

	// ---------- selection ----------
	const refreshUi = () => {
		const node = el()
		const sel = window.getSelection()
		if (!node || !sel.rangeCount || !node.contains(sel.anchorNode)) return
		const q = (c) => {
			try { return document.queryCommandState(c) } catch { return false }
		}
		let block = ""
		try { block = String(document.queryCommandValue("formatBlock") || "").toLowerCase() } catch {}
		setUi({
			formats: {
				bold: q("bold"), italic: q("italic"), underline: q("underline"), strikeThrough: q("strikeThrough"),
				subscript: q("subscript"), superscript: q("superscript"),
				ul: q("insertUnorderedList"), ol: q("insertOrderedList"),
				left: q("justifyLeft"), center: q("justifyCenter"), right: q("justifyRight"), full: q("justifyFull"),
			},
			block: block || "p",
			inTable: Boolean(closestIn(sel.anchorNode, "td,th", node)),
			inChecklist: Boolean(closestIn(sel.anchorNode, "ul.benefit-list", node)),
			link: Boolean(closestIn(sel.anchorNode, "a", node)),
			image: Boolean(selectedImg.current && node.contains(selectedImg.current)),
		})
	}

	const restoreSelection = () => {
		const node = el()
		node.focus()
		const r = savedRange.current
		if (r && node.contains(r.startContainer)) {
			const sel = window.getSelection()
			sel.removeAllRanges()
			sel.addRange(r)
		} else if (!node.contains(window.getSelection().anchorNode)) {
			placeCaret(node, true)
		}
	}

	useEffect(() => {
		const node = editorRef.current
		node.innerHTML = initialHtml && initialHtml.trim() ? initialHtml : "<p><br></p>"
		try { document.execCommand("defaultParagraphSeparator", false, "p") } catch {}
		try { document.execCommand("styleWithCSS", false, false) } catch {}
		record()
		setWords((node.innerText.match(/\S+/g) || []).length)

		const onSel = () => {
			const sel = window.getSelection()
			if (!sel.rangeCount) return
			const r = sel.getRangeAt(0)
			if (!editorRef.current?.contains(r.commonAncestorContainer)) return
			savedRange.current = r.cloneRange()
			refreshUi()
		}
		document.addEventListener("selectionchange", onSel)
		return () => document.removeEventListener("selectionchange", onSel)
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	// Run a change as one undoable step.
	const run = (fn) => {
		restoreSelection()
		record()
		fn()
		record()
		emit()
		refreshUi()
	}
	const exec = (cmd, val = null) => run(() => document.execCommand(cmd, false, val))

	const currentCell = () => {
		const r = savedRange.current
		return r ? closestIn(r.startContainer, "td,th", el()) : null
	}

	// Insert block-level HTML (tables, rules) after the block holding the caret.
	const insertBlockHtml = (html) => {
		const node = el()
		const r = savedRange.current
		let block = null
		if (r && node.contains(r.startContainer)) {
			block = r.startContainer === node ? node.childNodes[r.startOffset] || node.lastChild : r.startContainer
			while (block && block.parentNode !== node) block = block.parentNode
		}
		const tpl = document.createElement("template")
		tpl.innerHTML = html
		const nodes = Array.from(tpl.content.childNodes)
		const isEmptyBlock = block && block.nodeType === 1 && /^(P|H\d|DIV)$/.test(block.tagName) && !block.textContent.trim() && !block.querySelector("img,table")
		if (!block) nodes.forEach((n) => node.appendChild(n))
		else if (isEmptyBlock) block.replaceWith(...nodes)
		else block.after(...nodes)
		const last = nodes[nodes.length - 1]
		if (!last.nextSibling) {
			const p = document.createElement("p")
			p.innerHTML = "<br>"
			last.after(p)
		}
		return nodes
	}

	// ---------- toolbar actions ----------
	const setBlock = (tag) => exec("formatBlock", `<${tag}>`)

	const setFontSize = (size) =>
		run(() => {
			document.execCommand("fontSize", false, "7")
			el().querySelectorAll('font[size="7"]').forEach((f) => {
				f.querySelectorAll("[style]").forEach((s) => s.style.removeProperty("font-size"))
				if (size) {
					const span = document.createElement("span")
					span.style.fontSize = size
					span.append(...f.childNodes)
					f.replaceWith(span)
				} else f.replaceWith(...f.childNodes)
			})
		})

	const toggleChecklist = () =>
		run(() => {
			const node = el()
			let li = closestIn(window.getSelection().anchorNode, "li", node)
			if (!li) {
				document.execCommand("insertUnorderedList")
				li = closestIn(window.getSelection().anchorNode, "li", node)
			}
			const list = li?.parentElement
			if (!list) return
			const ul = document.createElement("ul")
			if (list.classList.contains("benefit-list")) {
				for (const item of Array.from(list.children)) {
					const n = document.createElement("li")
					item.querySelector(":scope > .icon")?.remove()
					const p = item.querySelector(":scope > p")
					n.innerHTML = p ? p.innerHTML : item.innerHTML
					ul.appendChild(n)
				}
			} else {
				ul.className = "benefit-list style-2"
				for (const item of Array.from(list.children)) {
					const n = document.createElement("li")
					n.innerHTML = `${CHECK_ICON}<p>${item.innerHTML || "<br>"}</p>`
					ul.appendChild(n)
				}
			}
			list.replaceWith(ul)
			placeCaret(ul.querySelector("li:last-child p") || ul.lastElementChild, true)
		})

	const tableAction = (fn) => {
		const cell = currentCell()
		if (!cell) return
		run(() => {
			const focus = fn(cell)
			if (focus) placeCaret(focus)
		})
	}

	const openTableSheet = (isNew) => {
		const cell = currentCell()
		const table = !isNew && cell ? cell.closest("table") : null
		setDialog({ type: "table", isNew: !table, table, grid: table ? tableToGrid(table) : emptyGrid(4, 3, true) })
	}

	const applyTableSheet = (grid) => {
		const { table } = dialog
		setDialog(null)
		run(() => {
			if (table && el().contains(table)) {
				const t = applyGridToTable(table, grid)
				placeCaret(t.querySelector("td,th"))
			} else {
				// Never nest a table inside another table: insert after it instead.
				const cell = currentCell()
				if (cell) {
					const wrap = cell.closest(".blog-table-wrap") || cell.closest("table")
					const p = document.createElement("p")
					p.innerHTML = "<br>"
					wrap.after(p)
					savedRange.current = document.createRange()
					savedRange.current.selectNodeContents(p)
				}
				const [wrap] = insertBlockHtml(gridToTableHtml(grid))
				placeCaret(wrap.querySelector("td,th") || wrap)
			}
		})
	}

	const openLinkDialog = () => {
		const r = savedRange.current
		const a = r ? closestIn(r.startContainer, "a", el()) : null
		setDialog({
			type: "link",
			initial: a
				? { editing: true, url: a.getAttribute("href") || "", newTab: a.target === "_blank" }
				: { askText: !r || r.collapsed, newTab: true },
		})
	}

	const applyLink = ({ url, text, newTab }) => {
		setDialog(null)
		run(() => {
			const node = el()
			const sel = window.getSelection()
			const r = sel.rangeCount ? sel.getRangeAt(0) : null
			const existing = r ? closestIn(r.startContainer, "a", node) : null
			const setTarget = (a) => (newTab ? (a.target = "_blank", a.rel = "noopener noreferrer") : (a.removeAttribute("target"), a.removeAttribute("rel")))
			if (existing) {
				existing.setAttribute("href", url)
				setTarget(existing)
			} else if (!r || r.collapsed) {
				const a = document.createElement("a")
				a.href = url
				a.textContent = text || url
				setTarget(a)
				r.insertNode(a)
				const after = document.createRange()
				after.setStartAfter(a)
				sel.removeAllRanges()
				sel.addRange(after)
			} else {
				const marker = `__link_${Date.now()}`
				document.execCommand("createLink", false, marker)
				node.querySelectorAll(`a[href="${marker}"]`).forEach((a) => {
					a.setAttribute("href", url)
					setTarget(a)
				})
			}
		})
	}

	const removeLink = () => {
		setDialog(null)
		run(() => {
			const r = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0) : null
			const a = r ? closestIn(r.startContainer, "a", el()) : null
			if (a) a.replaceWith(...a.childNodes)
			else document.execCommand("unlink")
		})
	}

	const applyImage = ({ url, alt, width }) => {
		setDialog(null)
		run(() => {
			const img = document.createElement("img")
			img.src = url
			img.alt = alt
			img.style.width = width
			img.style.height = "auto"
			const sel = window.getSelection()
			const r = sel.rangeCount ? sel.getRangeAt(0) : null
			if (r && el().contains(r.startContainer)) {
				r.deleteContents()
				r.insertNode(img)
				const after = document.createRange()
				after.setStartAfter(img)
				sel.removeAllRanges()
				sel.addRange(after)
			} else el().appendChild(img)
		})
	}

	const imageAction = (fn) => {
		const img = selectedImg.current
		if (!img || !el().contains(img)) return
		record()
		fn(img)
		record()
		emit()
		refreshUi()
	}

	// ---------- editor events ----------
	const onKeyDown = (e) => {
		const mod = e.metaKey || e.ctrlKey
		const key = e.key.toLowerCase()
		if (mod && key === "z") {
			e.preventDefault()
			return e.shiftKey ? redo() : undo()
		}
		if (mod && key === "y") {
			e.preventDefault()
			return redo()
		}
		if (mod && key === "k") {
			e.preventDefault()
			return openLinkDialog()
		}

		const node = el()
		const sel = window.getSelection()
		if (!sel.rangeCount) return

		// Tab / Shift+Tab moves between table cells (Tab in the last cell adds a row), like a spreadsheet.
		if (e.key === "Tab") {
			const cell = closestIn(sel.anchorNode, "td,th", node)
			if (!cell) return
			e.preventDefault()
			const table = cell.closest("table")
			const cells = Array.from(table.querySelectorAll("td,th")).filter((c) => c.closest("table") === table)
			const i = cells.indexOf(cell)
			if (e.shiftKey) return i > 0 && placeCaret(cells[i - 1], true)
			if (i < cells.length - 1) return placeCaret(cells[i + 1], true)
			record()
			const lastRow = table.rows[table.rows.length - 1]
			const newCell = insertRow(lastRow.cells[0], "after")
			placeCaret(newCell)
			record()
			emit()
			return
		}

		// Enter inside a check-icon list adds a new check item (Enter on an empty item leaves the list).
		if (e.key === "Enter" && !e.shiftKey) {
			const li = closestIn(sel.anchorNode, "li", node)
			const list = li?.parentElement
			if (!li || !list?.classList.contains("benefit-list")) return
			e.preventDefault()
			record()
			const holder = li.querySelector(":scope > p") || li
			if (!holder.textContent.trim()) {
				const p = document.createElement("p")
				p.innerHTML = "<br>"
				list.after(p)
				li.remove()
				if (!list.children.length) list.remove()
				placeCaret(p)
			} else {
				const range = sel.getRangeAt(0)
				range.deleteContents()
				const tail = document.createRange()
				tail.setStart(range.endContainer, range.endOffset)
				tail.setEnd(holder, holder.childNodes.length)
				const rest = tail.extractContents()
				const nli = document.createElement("li")
				nli.innerHTML = `${li.querySelector(":scope > .icon") ? CHECK_ICON : ""}<p></p>`
				const np = nli.querySelector("p")
				np.appendChild(rest)
				if (!np.textContent) np.innerHTML = "<br>"
				if (!holder.textContent && !holder.querySelector("img")) holder.innerHTML = "<br>"
				li.after(nli)
				placeCaret(np)
			}
			record()
			emit()
		}
	}

	const onBeforeInput = (e) => {
		if (e.nativeEvent.inputType === "historyUndo") { e.preventDefault(); undo() }
		if (e.nativeEvent.inputType === "historyRedo") { e.preventDefault(); redo() }
	}

	const onPaste = (e) => {
		const html = e.clipboardData.getData("text/html")
		const text = e.clipboardData.getData("text/plain")
		const node = el()
		const inCell = closestIn(window.getSelection().anchorNode, "td,th", node)
		e.preventDefault()
		record()
		const tsv = parseTsv(text)
		if (inCell && !(html && /<table/i.test(html))) {
			document.execCommand("insertText", false, text)
		} else if (html) {
			document.execCommand("insertHTML", false, sanitizePastedHtml(html))
		} else if (tsv && tsv.length > 1 && !inCell) {
			const width = Math.max(...tsv.map((r) => r.length))
			const grid = { header: true, rows: tsv.map((r) => Array.from({ length: width }, (_, i) => ({ text: (r[i] || "").trim(), html: null }))) }
			savedRange.current = window.getSelection().getRangeAt(0).cloneRange()
			insertBlockHtml(gridToTableHtml(grid))
		} else {
			document.execCommand("insertText", false, text)
		}
		record()
		emit()
	}

	const onClick = (e) => {
		const img = e.target.tagName === "IMG" ? e.target : null
		if (selectedImg.current && selectedImg.current !== img) selectedImg.current.classList.remove("rte-img-selected")
		selectedImg.current = img
		if (img) img.classList.add("rte-img-selected")
		refreshUi()
	}

	const switchMode = () => {
		if (mode === "visual") {
			selectedImg.current?.classList.remove("rte-img-selected")
			selectedImg.current = null
			setSource(prettyHtml(cleanHtml(el().innerHTML)))
			setMode("html")
		} else {
			el().innerHTML = source.trim() ? source : "<p><br></p>"
			setMode("visual")
			record()
			emit()
		}
	}

	const v = mode === "visual"
	const f = ui.formats

	return (
		<div className={`rte${fullscreen ? " rte-full" : ""}`}>
			<div className="rte-toolbar">
				<div className="rte-row">
					<div className="rte-tools">
						<span className="rte-group">
							<Btn title="Undo (Ctrl+Z)" onClick={undo} disabled={!v}><Undo2 size={17} /></Btn>
							<Btn title="Redo (Ctrl+Y)" onClick={redo} disabled={!v}><Redo2 size={17} /></Btn>
						</span>
						<span className="rte-group">
							<ToolbarDropdown
								label="Text style"
								options={BLOCK_OPTIONS}
								value={BLOCK_OPTIONS.some((o) => o.value === ui.block) ? ui.block : "p"}
								onChange={setBlock}
								width={122}
								menuWidth={190}
								disabled={!v}
							/>
							<ToolbarDropdown label="Font size" placeholder="Size" options={SIZE_OPTIONS} onChange={setFontSize} width={70} menuWidth={120} disabled={!v} />
						</span>
						<span className="rte-group">
							<Btn title="Bold (Ctrl+B)" active={f.bold} onClick={() => exec("bold")} disabled={!v}><Bold size={17} /></Btn>
							<Btn title="Italic (Ctrl+I)" active={f.italic} onClick={() => exec("italic")} disabled={!v}><Italic size={17} /></Btn>
							<Btn title="Underline (Ctrl+U)" active={f.underline} onClick={() => exec("underline")} disabled={!v}><Underline size={17} /></Btn>
							<Btn title="Strikethrough" active={f.strikeThrough} onClick={() => exec("strikeThrough")} disabled={!v}><Strikethrough size={17} /></Btn>
							<Btn title="Superscript" active={f.superscript} onClick={() => exec("superscript")} disabled={!v}><Superscript size={17} /></Btn>
							<Btn title="Subscript" active={f.subscript} onClick={() => exec("subscript")} disabled={!v}><Subscript size={17} /></Btn>
							{v && <ColorMenu title="Text colour" icon={<Palette size={17} />} colors={TEXT_COLORS} onPick={(c) => exec("foreColor", c || "#000000")} />}
							{v && <ColorMenu title="Highlight" icon={<Highlighter size={17} />} colors={HIGHLIGHTS} clearLabel="No highlight" onPick={(c) => exec("hiliteColor", c || "transparent")} />}
							<Btn title="Clear formatting" onClick={() => exec("removeFormat")} disabled={!v}><RemoveFormatting size={17} /></Btn>
						</span>
						<span className="rte-group">
							<Btn title="Align left" active={f.left} onClick={() => exec("justifyLeft")} disabled={!v}><AlignLeft size={17} /></Btn>
							<Btn title="Align centre" active={f.center} onClick={() => exec("justifyCenter")} disabled={!v}><AlignCenter size={17} /></Btn>
							<Btn title="Align right" active={f.right} onClick={() => exec("justifyRight")} disabled={!v}><AlignRight size={17} /></Btn>
							<Btn title="Justify" active={f.full} onClick={() => exec("justifyFull")} disabled={!v}><AlignJustify size={17} /></Btn>
						</span>
						<span className="rte-group">
							<Btn title="Bulleted list" active={f.ul && !ui.inChecklist} onClick={() => exec("insertUnorderedList")} disabled={!v}><List size={17} /></Btn>
							<Btn title="Numbered list" active={f.ol} onClick={() => exec("insertOrderedList")} disabled={!v}><ListOrdered size={17} /></Btn>
							<Btn title="Check-mark list (site style)" active={ui.inChecklist} onClick={toggleChecklist} disabled={!v}><ListChecks size={17} /></Btn>
							<Btn title="Decrease indent" onClick={() => exec("outdent")} disabled={!v}><IndentDecrease size={17} /></Btn>
							<Btn title="Increase indent" onClick={() => exec("indent")} disabled={!v}><IndentIncrease size={17} /></Btn>
						</span>
						<span className="rte-group">
							<Btn title="Insert / edit link (Ctrl+K)" active={ui.link} onClick={openLinkDialog} disabled={!v}><Link size={17} /></Btn>
							<Btn title="Remove link" onClick={() => exec("unlink")} disabled={!v || !ui.link}><Unlink size={17} /></Btn>
							<Btn title="Insert image" onClick={() => setDialog({ type: "image" })} disabled={!v}><ImagePlus size={17} /></Btn>
							<Btn title="Insert table (spreadsheet)" onClick={() => openTableSheet(true)} disabled={!v}><Table size={17} /></Btn>
							<Btn title="Horizontal line" onClick={() => run(() => insertBlockHtml("<hr>"))} disabled={!v}><Minus size={17} /></Btn>
						</span>
					</div>
					<span className="rte-group rte-view">
						<Btn title={v ? "Edit HTML source" : "Back to visual editor"} active={!v} onClick={switchMode}><Code size={17} /></Btn>
						<Btn title={fullscreen ? "Exit full screen" : "Full screen"} onClick={() => setFullscreen((x) => !x)}>
							{fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
						</Btn>
					</span>
				</div>

				{v && ui.inTable && (
					<div className="rte-row rte-context">
						<div className="rte-tools">
							<span className="rte-group rte-context-label"><TableProperties size={15} /> Table</span>
							<span className="rte-group">
								<Btn title="Insert row above" onClick={() => tableAction((c) => insertRow(c, "before"))}><BetweenHorizontalStart size={17} /></Btn>
								<Btn title="Insert row below" onClick={() => tableAction((c) => insertRow(c, "after"))}><BetweenHorizontalEnd size={17} /></Btn>
								<Btn title="Insert column left" onClick={() => tableAction((c) => insertColumn(c, "before"))}><BetweenVerticalStart size={17} /></Btn>
								<Btn title="Insert column right" onClick={() => tableAction((c) => insertColumn(c, "after"))}><BetweenVerticalEnd size={17} /></Btn>
							</span>
							<span className="rte-group">
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => tableAction((c) => deleteRow(c).focus)}>Delete row</button>
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => tableAction((c) => deleteColumn(c).focus)}>Delete column</button>
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => tableAction((c) => { toggleHeaderRow(c.closest("table")); return null })}>Header row on/off</button>
								<ColorMenu
									title="Cell background"
									icon={<PaintBucket size={17} />}
									colors={CELL_COLORS}
									clearLabel="No colour"
									onPick={(color) => tableAction((c) => {
										c.style.backgroundColor = color || ""
										if (!c.getAttribute("style")) c.removeAttribute("style")
										return c
									})}
								/>
							</span>
							<span className="rte-group">
								<button type="button" className="rte-text-btn rte-text-btn-strong" onMouseDown={(e) => e.preventDefault()} onClick={() => openTableSheet(false)}>
									<Sheet size={15} /> Edit as spreadsheet
								</button>
								<Btn title="Delete table" onClick={() => tableAction((c) => removeTable(c.closest("table")))}><Trash2 size={17} /></Btn>
							</span>
							<span className="rte-hint">Tab / Shift+Tab moves between cells</span>
						</div>
					</div>
				)}

				{v && ui.image && (
					<div className="rte-row rte-context">
						<div className="rte-tools">
							<span className="rte-group rte-context-label"><ImagePlus size={15} /> Image</span>
							<span className="rte-group">
								{["25%", "50%", "75%", "100%"].map((w) => (
									<button key={w} type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => imageAction((img) => { img.style.width = w; img.style.height = "auto" })}>{w}</button>
								))}
							</span>
							<span className="rte-group">
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => imageAction((img) => { img.style.display = "block"; img.style.marginLeft = "0"; img.style.marginRight = "auto" })}>Left</button>
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => imageAction((img) => { img.style.display = "block"; img.style.marginLeft = "auto"; img.style.marginRight = "auto" })}>Centre</button>
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => imageAction((img) => { img.style.display = "block"; img.style.marginLeft = "auto"; img.style.marginRight = "0" })}>Right</button>
							</span>
							<span className="rte-group">
								<button type="button" className="rte-text-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => imageAction((img) => { const alt = window.prompt("Image description (alt text)", img.alt || ""); if (alt !== null) img.alt = alt })}>Alt text…</button>
								<Btn title="Remove image" onClick={() => imageAction((img) => { img.remove(); selectedImg.current = null })}><Trash2 size={17} /></Btn>
							</span>
						</div>
					</div>
				)}
			</div>

			<div className="rte-body s-blog-details" style={{ display: v ? "block" : "none" }}>
				<div className="content">
					<div
						ref={editorRef}
						className="blog-rich-content rte-area"
						contentEditable
						suppressContentEditableWarning
						spellCheck
						onInput={() => { emit(); scheduleRecord() }}
						onKeyDown={onKeyDown}
						onBeforeInput={onBeforeInput}
						onPaste={onPaste}
						onClick={onClick}
					/>
				</div>
			</div>
			{!v && (
				<textarea
					className="rte-source"
					value={source}
					spellCheck={false}
					onChange={(e) => { setSource(e.target.value); onChange?.(e.target.value) }}
				/>
			)}
			<div className="rte-status">
				<span>{words} words</span>
				<span>{v ? "Visual editor" : "HTML source — switch back to see the result"}</span>
			</div>

			{dialog?.type === "table" && (
				<TableSheetDialog initial={dialog.grid} isNew={dialog.isNew} onApply={applyTableSheet} onClose={() => setDialog(null)} />
			)}
			{dialog?.type === "link" && (
				<LinkDialog initial={dialog.initial} onApply={applyLink} onRemove={removeLink} onClose={() => setDialog(null)} />
			)}
			{dialog?.type === "image" && (
				<ImageDialog onUpload={onUploadImage} onApply={applyImage} onClose={() => setDialog(null)} />
			)}
		</div>
	)
}
