"use client"
import { useEffect, useRef, useState } from "react"
import { Plus, Minus, X } from "lucide-react"
import { parseTsv } from "./editorUtils"

const MAX_ROWS = 100
const MAX_COLS = 20
const colName = (i) => {
	let s = ""
	for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s
	return s
}
const blank = () => ({ text: "", html: null })

function resize(rows, nRows, nCols) {
	const out = rows.slice(0, nRows).map((r) => {
		const row = r.slice(0, nCols)
		while (row.length < nCols) row.push(blank())
		return row
	})
	while (out.length < nRows) out.push(Array.from({ length: nCols }, blank))
	return out
}

// A small spreadsheet used to create a table, or to edit an existing one cell-by-cell.
export default function TableSheetDialog({ initial, isNew, onApply, onClose }) {
	const [rows, setRows] = useState(initial.rows)
	const [header, setHeader] = useState(initial.header)
	const [active, setActive] = useState({ r: 0, c: 0 })
	const gridRef = useRef(null)
	const nRows = rows.length
	const nCols = rows[0]?.length || 0

	useEffect(() => {
		const el = gridRef.current?.querySelector(`[data-cell="${active.r}-${active.c}"]`)
		if (el && document.activeElement !== el) el.focus()
	}, [active])

	useEffect(() => {
		const onKey = (e) => e.key === "Escape" && onClose()
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [onClose])

	const setSize = (r, c) => {
		r = Math.max(1, Math.min(MAX_ROWS, r || 1))
		c = Math.max(1, Math.min(MAX_COLS, c || 1))
		setRows((prev) => resize(prev, r, c))
		setActive((a) => ({ r: Math.min(a.r, r - 1), c: Math.min(a.c, c - 1) }))
	}

	const setCell = (r, c, text) =>
		setRows((prev) => prev.map((row, ri) => (ri !== r ? row : row.map((cell, ci) => (ci !== c ? cell : { text, html: null })))))

	const insertRowAt = (at) => setRows((prev) => [...prev.slice(0, at), Array.from({ length: nCols }, blank), ...prev.slice(at)])
	const insertColAt = (at) => setRows((prev) => prev.map((row) => [...row.slice(0, at), blank(), ...row.slice(at)]))
	const removeRowAt = (at) => nRows > 1 && (setRows((prev) => prev.filter((_, i) => i !== at)), setActive((a) => ({ ...a, r: Math.min(a.r, nRows - 2) })))
	const removeColAt = (at) => nCols > 1 && (setRows((prev) => prev.map((row) => row.filter((_, i) => i !== at))), setActive((a) => ({ ...a, c: Math.min(a.c, nCols - 2) })))

	const onPaste = (e, r, c) => {
		const data = parseTsv(e.clipboardData.getData("text/plain"))
		if (!data) return // plain text: let the input handle it
		e.preventDefault()
		setRows((prev) => {
			const needR = Math.min(MAX_ROWS, Math.max(prev.length, r + data.length))
			const needC = Math.min(MAX_COLS, Math.max(prev[0].length, c + Math.max(...data.map((l) => l.length))))
			const next = resize(prev, needR, needC).map((row) => row.slice())
			data.forEach((line, i) =>
				line.forEach((val, j) => {
					if (next[r + i] && next[r + i][c + j] !== undefined) next[r + i][c + j] = { text: val.trim(), html: null }
				})
			)
			return next
		})
	}

	const onKeyDown = (e, r, c) => {
		const move = (dr, dc) => {
			e.preventDefault()
			setActive({ r: Math.max(0, Math.min(nRows - 1, r + dr)), c: Math.max(0, Math.min(nCols - 1, c + dc)) })
		}
		if (e.key === "Enter" && !e.shiftKey) {
			if (r === nRows - 1) {
				e.preventDefault()
				insertRowAt(nRows)
				setActive({ r: r + 1, c })
			} else move(1, 0)
		} else if (e.key === "ArrowDown") move(1, 0)
		else if (e.key === "ArrowUp") move(-1, 0)
		else if (e.key === "ArrowLeft" && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) move(0, -1)
		else if (e.key === "ArrowRight" && e.currentTarget.selectionStart === e.currentTarget.value.length) move(0, 1)
	}

	return (
		<div className="adm-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
			<div className="adm-modal adm-modal-wide" role="dialog" aria-label="Table editor">
				<div className="adm-modal-head">
					<h3>{isNew ? "Insert table" : "Edit table as spreadsheet"}</h3>
					<button type="button" className="adm-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
				</div>

				<div className="sheet-controls">
					<label>
						Rows
						<input type="number" min={1} max={MAX_ROWS} value={nRows} onChange={(e) => setSize(Number(e.target.value), nCols)} />
					</label>
					<label>
						Columns
						<input type="number" min={1} max={MAX_COLS} value={nCols} onChange={(e) => setSize(nRows, Number(e.target.value))} />
					</label>
					<label className="sheet-check">
						<input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
						First row is a header
					</label>
					<span className="sheet-sep" />
					<button type="button" className="adm-btn adm-btn-sm" onClick={() => { insertRowAt(active.r + 1); setActive({ r: active.r + 1, c: active.c }) }}><Plus size={14} /> Row below</button>
					<button type="button" className="adm-btn adm-btn-sm" onClick={() => { insertColAt(active.c + 1); setActive({ r: active.r, c: active.c + 1 }) }}><Plus size={14} /> Column right</button>
					<button type="button" className="adm-btn adm-btn-sm" disabled={nRows <= 1} onClick={() => removeRowAt(active.r)}><Minus size={14} /> Delete row {active.r + 1}</button>
					<button type="button" className="adm-btn adm-btn-sm" disabled={nCols <= 1} onClick={() => removeColAt(active.c)}><Minus size={14} /> Delete column {colName(active.c)}</button>
				</div>

				<p className="sheet-hint">
					Type in the cells like Excel: <b>Enter</b> / arrow keys move between cells. Copy a range of cells from Excel or Google Sheets and paste it into any cell to fill the grid.
				</p>

				<div className="sheet-scroll">
					<table className="sheet-grid" ref={gridRef}>
						<thead>
							<tr>
								<th className="sheet-corner" />
								{rows[0].map((_, c) => (
									<th key={c} className={active.c === c ? "on" : ""}>{colName(c)}</th>
								))}
							</tr>
						</thead>
						<tbody>
							{rows.map((row, r) => (
								<tr key={r} className={header && r === 0 ? "sheet-header-row" : ""}>
									<th className={active.r === r ? "on" : ""}>{r + 1}</th>
									{row.map((cell, c) => (
										<td key={c} className={active.r === r && active.c === c ? "active" : ""}>
											<input
												data-cell={`${r}-${c}`}
												value={cell.text}
												onFocus={() => (active.r !== r || active.c !== c) && setActive({ r, c })}
												onChange={(e) => setCell(r, c, e.target.value)}
												onKeyDown={(e) => onKeyDown(e, r, c)}
												onPaste={(e) => onPaste(e, r, c)}
												title={cell.html && cell.html !== cell.text ? "This cell has formatting. Editing its text replaces the formatting." : undefined}
											/>
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>

				<div className="adm-modal-foot">
					<button type="button" className="adm-btn" onClick={onClose}>Cancel</button>
					<button type="button" className="adm-btn adm-btn-primary" onClick={() => onApply({ header, rows })}>
						{isNew ? "Insert table" : "Update table"}
					</button>
				</div>
			</div>
		</div>
	)
}
