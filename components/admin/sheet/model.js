/*
 * Spreadsheet grid model for the blog admin table editor: the data shape of one table and every operation on
 * it. Pure JavaScript on top of ./formula.js: no DOM, runs in the browser bundle and under plain Node.
 *
 * Sheet = { rows, cols, cells: Cell[][], colWidths: (px | null)[], merges: [{ r, c, rs, cs }],
 *           headerRows: 0 | 1, style: { preset, striped, bordered, compact } }
 * Cell  = { raw, html, s, fmt, attrs }
 *     raw    what is stored: text, a number, or a formula starting with "="
 *     html   rich HTML of a cell loaded from an existing table, kept only until its content is edited
 *     s      { b, i, u, st, al, va, fg, bg, wrap, fs }, every key optional; absent = default
 *     fmt    null | { type, decimals? } as understood by formula.js formatValue
 *     attrs  null | { style?, class? } left over from the <td> / <th> the cell was loaded from. It is the look
 *            of the POSITION: pasting, filling and cutting never carry it along, inserted rows / columns copy
 *            it from their neighbour, and sorting moves it with the row.
 * Range = { r1, c1, r2, c2 } inclusive. All indexes are 0-based.
 *
 * Every operation is immutable: it returns a new Sheet that shares untouched rows and cells with the old one
 * (or the very same Sheet when nothing changed), so an undo stack of snapshots stays cheap.
 *
 * Deliberate deviations from Excel
 *   - Typed numbers are only reformatted when that is lossless: "₹1,200" becomes raw "1200" + fmt inr, but
 *     "Rs. 1,200" and "(1,200)" stay exactly as typed (and still count as numbers in formulas).
 *   - Typing a currency symbol or % into a cell that has another number format switches the format.
 *   - Fill: numbers without a constant step repeat instead of following a regression trend, and only a
 *     number at the END of a text increments ("Item 1", "GSTR-1"; "194C" is copied).
 *   - Cut and paste: formulas pointing at cells that get overwritten by the move do not turn into #REF!.
 *   - Sorting compares text case-insensitively AND naturally ("Item 2" before "Item 10").
 *   - Deleting every row / column keeps the last one; the limits are MAX_ROWS x MAX_COLS.
 *   - A total directly below (right of) its range includes rows (columns) inserted just above (left of) it;
 *     Excel only extends such a range later, when a value is typed into the new row.
 */

import {
	adjustFormula,
	cellName,
	createCalc,
	extractRefs,
	formatValue,
	inferFormat,
	isFormula,
	moveFormula,
	parseLiteral,
	shiftFormula,
	valueToRaw,
} from "./formula.js"

export const MAX_ROWS = 200
export const MAX_COLS = 26
export const DEFAULT_COL_WIDTH = 140
export const MIN_COL_WIDTH = 40
export const MAX_COL_WIDTH = 640
export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 72
export const TABLE_PRESETS = Object.freeze(["brand", "plain", "minimal"])
export const DEFAULT_TABLE_STYLE = Object.freeze({ preset: "brand", striped: true, bordered: true, compact: false })
export const FORMAT_TYPES = Object.freeze(["general", "fixed", "number", "indian", "inr", "usd", "eur", "gbp", "percent", "date", "text"])

const EMPTY_STYLE = Object.freeze({})
export const EMPTY_CELL = Object.freeze({ raw: "", html: null, s: EMPTY_STYLE, fmt: null, attrs: null })

const MAX_DECIMALS = 10
const DECIMAL_TYPES = new Set(["fixed", "number", "indian", "inr", "usd", "eur", "gbp", "percent"])
// A typed "₹" / "$" / "%" says which format is meant; typed thousands separators do not.
const SYMBOL_TYPES = new Set(["inr", "usd", "eur", "gbp", "percent"])

function clampInt(value, min, max) {
	const n = Math.trunc(Number(value))
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min
}

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

export const rangeOf = (r, c) => ({ r1: r, c1: c, r2: r, c2: c })

export const normaliseRange = (range) => ({
	r1: Math.min(range.r1, range.r2),
	c1: Math.min(range.c1, range.c2),
	r2: Math.max(range.r1, range.r2),
	c2: Math.max(range.c1, range.c2),
})

// The part of a range that lies inside the sheet, or null when there is none.
export function clampRange(sheet, range) {
	const n = normaliseRange(range)
	const out = { r1: Math.max(0, n.r1), c1: Math.max(0, n.c1), r2: Math.min(sheet.rows - 1, n.r2), c2: Math.min(sheet.cols - 1, n.c2) }
	return out.r1 <= out.r2 && out.c1 <= out.c2 ? out : null
}

export function rangeSize(range) {
	const rows = Math.abs(range.r2 - range.r1) + 1
	const cols = Math.abs(range.c2 - range.c1) + 1
	return { rows, cols, count: rows * cols }
}

// Row-major visit of a normalised range.
export function forEachCell(range, fn) {
	for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) fn(r, c)
}

export const rangeContains = (range, r, c) => r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2
export const rangesIntersect = (a, b) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2
export const rangeEquals = (a, b) => a.r1 === b.r1 && a.c1 === b.c1 && a.r2 === b.r2 && a.c2 === b.c2

const rangeInside = (outer, inner) => inner.r1 >= outer.r1 && inner.r2 <= outer.r2 && inner.c1 >= outer.c1 && inner.c2 <= outer.c2
const mergeRange = (m) => ({ r1: m.r, c1: m.c, r2: m.r + m.rs - 1, c2: m.c + m.cs - 1 })

// ---------------------------------------------------------------------------
// Sheets and cells
// ---------------------------------------------------------------------------

function normaliseTableStyle(style) {
	const s = style || {}
	return {
		preset: TABLE_PRESETS.includes(s.preset) ? s.preset : DEFAULT_TABLE_STYLE.preset,
		striped: s.striped === undefined ? DEFAULT_TABLE_STYLE.striped : Boolean(s.striped),
		bordered: s.bordered === undefined ? DEFAULT_TABLE_STYLE.bordered : Boolean(s.bordered),
		compact: Boolean(s.compact),
	}
}

export function createSheet(rows = 4, cols = 3, opts = {}) {
	const rowCount = clampInt(rows, 1, MAX_ROWS)
	const colCount = clampInt(cols, 1, MAX_COLS)
	return {
		rows: rowCount,
		cols: colCount,
		cells: Array.from({ length: rowCount }, () => new Array(colCount).fill(EMPTY_CELL)),
		colWidths: new Array(colCount).fill(null),
		merges: [],
		headerRows: opts.headerRows === 0 || opts.headerRows === false ? 0 : 1,
		style: normaliseTableStyle(opts.style),
	}
}

// A sheet from typed / imported text (CSV, pasted cells): every value goes through the same reading as typing.
export function sheetFromMatrix(matrix, opts = {}) {
	const sheet = createSheet(matrix.length, Math.max(0, ...matrix.map((row) => row.length)), opts)
	const all = { r1: 0, c1: 0, r2: sheet.rows - 1, c2: sheet.cols - 1 }
	return inheritFormats(mapCells(sheet, all, (cell, r, c) => cellWithInput(sheet, cell, (matrix[r] || [])[c])), all)
}

export const createSheetCalc = (sheet, now) => createCalc({ rows: sheet.rows, cols: sheet.cols, getRaw: (r, c) => sheet.cells[r][c].raw, now })

export const cellAt = (sheet, r, c) => (sheet.cells[r] && sheet.cells[r][c]) || null

export const isEmptyCell = (cell) => cell.raw === "" && !cell.html

// What a cell shows: its computed value in the cell's number format.
export function displayAt(sheet, calc, r, c) {
	const cell = cellAt(sheet, r, c)
	return cell ? calc.displayAt(r, c, cell.fmt) : ""
}

// What the editor shows when the cell is opened for editing. Like Excel, a percent cell edits as "12.5%" and
// a date cell as its date; everything else edits as stored.
export function editText(cell) {
	const fmt = cell.fmt
	if (!fmt || (fmt.type !== "percent" && fmt.type !== "date")) return cell.raw
	const lit = parseLiteral(cell.raw)
	if (lit.type !== "number") return cell.raw
	return fmt.type === "date" ? formatValue(lit.value, fmt) : valueToRaw(lit.value * 100) + "%"
}

const literalDisplay = (raw, fmt) => createCalc({ rows: 1, cols: 1, getRaw: () => raw }).displayAt(0, 0, fmt)

function sameLiteral(a, b) {
	const x = parseLiteral(a)
	const y = parseLiteral(b)
	return x.type === y.type && x.value === y.value
}

const formatOnly = (cell) => (cell.raw === "" && cell.html === null ? cell : { raw: "", html: null, s: cell.s, fmt: cell.fmt, attrs: cell.attrs })

function withCell(sheet, r, c, cell) {
	if (sheet.cells[r][c] === cell) return sheet
	const cells = sheet.cells.slice()
	cells[r] = cells[r].slice()
	cells[r][c] = cell
	return { ...sheet, cells }
}

// fn(cell, r, c) returns the same cell or its replacement; rows without changes are shared with the input.
function mapCells(sheet, range, fn) {
	const area = clampRange(sheet, range)
	if (!area) return sheet
	let cells = null
	for (let r = area.r1; r <= area.r2; r++) {
		let row = null
		for (let c = area.c1; c <= area.c2; c++) {
			const cell = sheet.cells[r][c]
			const next = fn(cell, r, c)
			if (next === cell) continue
			if (!row) row = sheet.cells[r].slice()
			row[c] = next
		}
		if (!row) continue
		if (!cells) cells = sheet.cells.slice()
		cells[r] = row
	}
	return cells ? { ...sheet, cells } : sheet
}

// Copy-on-write access to the cells of a sheet for operations that write many scattered cells.
function draftCells(sheet) {
	const cells = sheet.cells.slice()
	const copied = new Set()
	return {
		cells,
		get: (r, c) => cells[r][c],
		set(r, c, cell) {
			if (cells[r][c] === cell) return
			if (!copied.has(r)) {
				cells[r] = cells[r].slice()
				copied.add(r)
			}
			cells[r][c] = cell
		},
	}
}

// ---------------------------------------------------------------------------
// Number formats
// ---------------------------------------------------------------------------

function normaliseFmt(fmt) {
	if (!fmt || !FORMAT_TYPES.includes(fmt.type) || fmt.type === "general") return null
	const decimals = Number(fmt.decimals)
	if (!DECIMAL_TYPES.has(fmt.type) || fmt.decimals === null || fmt.decimals === undefined || !Number.isFinite(decimals)) return { type: fmt.type }
	return { type: fmt.type, decimals: clampInt(decimals, 0, MAX_DECIMALS) }
}

const sameFmt = (a, b) => a === b || Boolean(a && b && a.type === b.type && a.decimals === b.decimals)

// "inr:2", "percent" … the compact form stored in data-fmt.
export function formatFmtAttr(fmt) {
	const f = normaliseFmt(fmt)
	if (!f) return ""
	return f.decimals === undefined ? f.type : `${f.type}:${f.decimals}`
}

export function parseFmtAttr(text) {
	const m = /^([a-z]+)(?::(\d{1,2}))?$/.exec(String(text === null || text === undefined ? "" : text).trim())
	return m ? normaliseFmt({ type: m[1], decimals: m[2] === undefined ? undefined : Number(m[2]) }) : null
}

// ---------------------------------------------------------------------------
// Merged cells
// ---------------------------------------------------------------------------

const mergeLookups = new WeakMap()

function mergeLookup(sheet) {
	let lookup = mergeLookups.get(sheet)
	if (!lookup) {
		lookup = new Map()
		for (const m of sheet.merges) forEachCell(mergeRange(m), (r, c) => lookup.set(r * sheet.cols + c, m))
		mergeLookups.set(sheet, lookup)
	}
	return lookup
}

// The merge that contains the cell (as its top-left cell or as a covered one), or null.
export function getMergeAt(sheet, r, c) {
	if (!sheet.merges.length || c < 0 || c >= sheet.cols) return null
	return mergeLookup(sheet).get(r * sheet.cols + c) || null
}

// True for the hidden cells of a merge (every cell but its top-left one).
export function isCoveredByMerge(sheet, r, c) {
	const m = getMergeAt(sheet, r, c)
	return Boolean(m) && (m.r !== r || m.c !== c)
}

// A selection always includes the whole of every merged cell it touches.
export function expandRangeToMerges(sheet, range) {
	let out = normaliseRange(range)
	for (let grown = true; grown; ) {
		grown = false
		for (const m of sheet.merges) {
			const area = mergeRange(m)
			if (!rangesIntersect(out, area) || rangeInside(out, area)) continue
			out = { r1: Math.min(out.r1, area.r1), c1: Math.min(out.c1, area.c1), r2: Math.max(out.r2, area.r2), c2: Math.max(out.c2, area.c2) }
			grown = true
		}
	}
	return out
}

// A cell cannot span the header row and the body: they live in <thead> and <tbody>.
const crossesHeader = (sheet, area) => sheet.headerRows > 0 && area.r1 < sheet.headerRows && area.r2 >= sheet.headerRows

const isMergeOf = (sheet, area) => sheet.merges.some((m) => rangeEquals(mergeRange(m), area))

// True when the selection is exactly one merged cell.
export const isMerged = (sheet, range) => isMergeOf(sheet, expandRangeToMerges(sheet, range))

export function canMerge(sheet, range) {
	const area = clampRange(sheet, expandRangeToMerges(sheet, range))
	return Boolean(area) && rangeSize(area).count > 1 && !isMergeOf(sheet, area) && !crossesHeader(sheet, area)
}

// Like Excel: the merged cell keeps the first value found (top-left first), every other value is dropped.
export function mergeCells(sheet, range) {
	if (!canMerge(sheet, range)) return sheet
	const area = clampRange(sheet, expandRangeToMerges(sheet, range))
	const draft = draftCells(sheet)
	let kept = null
	forEachCell(area, (r, c) => {
		const cell = sheet.cells[r][c]
		if (!kept && !isEmptyCell(cell)) kept = cell
		if (cell.raw !== "" || cell.html !== null) draft.set(r, c, { ...cell, raw: "", html: null })
	})
	if (kept) {
		const anchor = sheet.cells[area.r1][area.c1]
		draft.set(area.r1, area.c1, { ...anchor, raw: kept.raw, html: kept.html, fmt: kept.fmt || anchor.fmt })
	}
	const size = rangeSize(area)
	const merges = sheet.merges.filter((m) => !rangesIntersect(mergeRange(m), area))
	merges.push({ r: area.r1, c: area.c1, rs: size.rows, cs: size.cols })
	return { ...sheet, cells: draft.cells, merges }
}

// Splits every merged cell the range touches; the value stays in the top-left cell.
export function unmergeCells(sheet, range) {
	const area = normaliseRange(range)
	const merges = sheet.merges.filter((m) => !rangesIntersect(mergeRange(m), area))
	return merges.length === sheet.merges.length ? sheet : { ...sheet, merges }
}

export const toggleMerge = (sheet, range) => (isMerged(sheet, range) ? unmergeCells(sheet, range) : mergeCells(sheet, range))

// ---------------------------------------------------------------------------
// Typing into cells
// ---------------------------------------------------------------------------

const RE_AGGREGATE = /^=\s*(?:SUM|SUMIFS?|AVERAGE|AVERAGEIFS?|MIN|MAX|MEDIAN|LARGE|SMALL|ROUND|ROUNDUP|ROUNDDOWN|MROUND|CEILING|FLOOR|TRUNC|INT|ABS)\s*\(/i
const RE_PLUS_MINUS = /^=\s*-?\s*\$?[a-z]{1,3}\$?\d+(?:\s*[-+]\s*\$?[a-z]{1,3}\$?\d+)*\s*$/i

// Like Excel, a total takes the number format of the cells it adds up ("=SUM(B2:B5)" under ₹ amounts shows ₹).
// Only formulas whose result has the unit of their inputs qualify, so "=B2*C2" or "=COUNT(…)" stay general.
function inheritedFormat(sheet, formula) {
	if (!RE_AGGREGATE.test(formula) && !RE_PLUS_MINUS.test(formula)) return null
	for (const ref of extractRefs(formula)) {
		const area = clampRange(sheet, ref)
		if (!area) continue
		for (let r = area.r1; r <= area.r2; r++) {
			for (let c = area.c1; c <= area.c2; c++) {
				const cell = sheet.cells[r][c]
				const fmt = cell.fmt || (isFormula(cell.raw) ? null : inferFormat(cell.raw))
				if (fmt && DECIMAL_TYPES.has(fmt.type)) return fmt
			}
		}
	}
	return null
}

// Formulas that arrived together with the cells they add up (imported or pasted blocks) get their format
// once the whole block is in place.
function inheritFormats(sheet, range) {
	return mapCells(sheet, range, (cell) => {
		const fmt = isFormula(cell.raw) && !cell.fmt ? inheritedFormat(sheet, cell.raw) : null
		return fmt ? { ...cell, fmt } : cell
	})
}

// Typed dates are text for the formula engine; only a cell formatted as a date reads them as one.
function parseDateInput(text) {
	const result = createCalc({ rows: 1, cols: 1, getRaw: () => `=DATEVALUE("${text.replace(/"/g, '""')}")` }).valueAt(0, 0)
	return typeof result.v === "number" ? result.v : null
}

// Like Excel, a formula that only lacks its closing brackets is completed: "=SUM(A1:A3" -> "=SUM(A1:A3)".
function closeBrackets(formula) {
	let open = 0
	let inString = false
	for (const ch of formula) {
		if (ch === '"') inString = !inString
		else if (!inString) open += ch === "(" ? 1 : ch === ")" ? -1 : 0
	}
	return !inString && open > 0 ? formula + ")".repeat(open) : formula
}

/*
 * Decides what to store for typed text in a cell that currently has number format `fmt`.
 * A number typed with a symbol or separators ("₹1,200", "12.5%", "1,234.50") is stored as the plain number
 * plus the matching format, but only when that shows exactly what was typed; "Rs. 1,200" or "(1,200)" stay
 * as written. A cell that already has a format keeps it and just takes the number.
 */
function readInput(sheet, text, fmt) {
	if (text === "") return { raw: "", fmt }
	if (fmt && fmt.type === "text") return { raw: text[0] === "'" ? text : valueToRaw(text), fmt }
	const lit = parseLiteral(text)
	if (lit.type === "formula") {
		const formula = closeBrackets(text)
		return { raw: formula, fmt: fmt || inferFormat(formula) || inheritedFormat(sheet, formula) }
	}
	if (lit.type === "text" && fmt && fmt.type === "date" && text[0] !== "'") {
		const serial = parseDateInput(text.trim())
		if (serial !== null) return { raw: valueToRaw(serial), fmt }
	}
	if (lit.type !== "number") return { raw: text, fmt }

	const typedFmt = lit.hint ? { type: lit.hint, decimals: lit.decimals } : null
	const switchesFormat = typedFmt && SYMBOL_TYPES.has(typedFmt.type) && typedFmt.type !== fmt?.type
	if (fmt && !switchesFormat) {
		// Excel's percent entry: 15 typed into a percent cell means 15%, while 0.15 already is one.
		const value = fmt.type === "percent" && !lit.hint && Math.abs(lit.value) >= 1 ? lit.value / 100 : lit.value
		return { raw: valueToRaw(value), fmt }
	}
	if (typedFmt && formatValue(lit.value, typedFmt) === text.trim()) return { raw: valueToRaw(lit.value), fmt: typedFmt }
	return { raw: text, fmt: null }
}

function cellWithInput(sheet, cell, typed) {
	const text = typed === null || typed === undefined ? "" : String(typed).replace(/\r\n?/g, "\n")
	// Committing an untouched rich cell without changing its text keeps its markup.
	if (cell.html !== null && text === cell.raw) return cell
	const { raw, fmt } = readInput(sheet, text, cell.fmt)
	if (raw === cell.raw && cell.html === null && sameFmt(fmt, cell.fmt)) return cell
	return { ...cell, raw, html: null, fmt }
}

export function setCellInput(sheet, r, c, typed) {
	const cell = cellAt(sheet, r, c)
	return cell ? withCell(sheet, r, c, cellWithInput(sheet, cell, typed)) : sheet
}

// Ctrl+Enter: the same input into every selected cell; a formula is adjusted relative to the anchor cell.
export function setRangeInput(sheet, range, typed, anchor) {
	const area = clampRange(sheet, range)
	if (!area) return sheet
	const from = anchor || { r: area.r1, c: area.c1 }
	const text = typed === null || typed === undefined ? "" : String(typed)
	const formula = isFormula(text)
	return mapCells(sheet, area, (cell, r, c) => {
		if (isCoveredByMerge(sheet, r, c)) return cell
		return cellWithInput(sheet, cell, formula ? shiftFormula(text, r - from.r, c - from.c) : text)
	})
}

export const clearContents = (sheet, range) =>
	mapCells(sheet, range, (cell) => (cell.raw === "" && cell.html === null ? cell : { ...cell, raw: "", html: null }))

// Like Excel, clearing formats also splits merged cells. The legacy look (attrs) of a loaded table stays.
export function clearFormats(sheet, range) {
	const cleared = mapCells(sheet, range, (cell) => (cell.s === EMPTY_STYLE && cell.fmt === null ? cell : { ...cell, s: EMPTY_STYLE, fmt: null }))
	return unmergeCells(cleared, range)
}

export const clearAll = (sheet, range) => clearFormats(clearContents(sheet, range), range)

// ---------------------------------------------------------------------------
// Cell styles and number formats
// ---------------------------------------------------------------------------

const STYLE_KEYS = ["b", "i", "u", "st", "al", "va", "fg", "bg", "wrap", "fs"]
const FLAG_KEYS = new Set(["b", "i", "u", "st"])
const ALIGNS = new Set(["left", "center", "right"])
const VALIGNS = new Set(["top", "middle", "bottom"])
// Colours end up inside a style attribute, so only plain colour syntax is accepted.
const RE_COLOR = /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%/a-z-]+\))$/i

// The stored form of one style value, or undefined when it is the default (or not valid).
function cleanStyleValue(key, value) {
	if (value === null || value === undefined || value === "") return undefined
	if (FLAG_KEYS.has(key)) return value ? true : undefined
	if (key === "al") return ALIGNS.has(value) ? value : undefined
	if (key === "va") return VALIGNS.has(value) ? value : undefined
	if (key === "fg" || key === "bg") return typeof value === "string" && RE_COLOR.test(value.trim()) ? value.trim() : undefined
	if (key === "wrap") return value === false ? false : undefined
	if (key === "fs") {
		const size = Number(value)
		return Number.isFinite(size) && size > 0 ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size * 10) / 10)) : undefined
	}
	return undefined
}

function patchStyle(s, patch) {
	let next = null
	for (const key of STYLE_KEYS) {
		if (!(key in patch)) continue
		const value = cleanStyleValue(key, patch[key])
		if (value === undefined ? !(key in s) : s[key] === value) continue
		if (!next) next = { ...s }
		if (value === undefined) delete next[key]
		else next[key] = value
	}
	if (!next) return s
	return Object.keys(next).length ? next : EMPTY_STYLE
}

/*
 * patch: any of { b, i, u, st: boolean, al: "left" | "center" | "right" | null, va: "top" | "middle" | "bottom" | null,
 * fg, bg: css colour | null, fs: px | null, wrap: boolean }. null / false / "" reset a key to its default
 * (wrap: only false is stored, text wraps by default).
 */
export function applyStyle(sheet, range, patch) {
	return mapCells(sheet, range, (cell) => {
		const s = patchStyle(cell.s, patch)
		return s === cell.s ? cell : { ...cell, s }
	})
}

export const isStyleOn = (cell, key) => (key === "wrap" ? cell.s.wrap !== false : Boolean(cell.s[key]))

// Ctrl+B and friends. Like Excel the active cell decides: if it is not bold the whole selection becomes bold.
export function toggleStyle(sheet, range, key, active) {
	const area = clampRange(sheet, range)
	if (!area) return sheet
	const cell = (active && cellAt(sheet, active.r, active.c)) || sheet.cells[area.r1][area.c1]
	return applyStyle(sheet, area, { [key]: !isStyleOn(cell, key) })
}

/*
 * fmt: null (or { type: "general" }) | { type, decimals? }. A number that was typed with its own symbol
 * ("Rs. 1,200") is reduced to the plain number so the new format is what shows.
 */
export function setFormat(sheet, range, fmt) {
	const next = normaliseFmt(fmt)
	return mapCells(sheet, range, (cell) => {
		if (sameFmt(cell.fmt, next)) return cell
		const lit = parseLiteral(cell.raw)
		const numeric = lit.type === "number"
		return { ...cell, raw: next && numeric && lit.hint ? valueToRaw(lit.value) : cell.raw, html: numeric ? null : cell.html, fmt: next }
	})
}

const shownDecimals = (text) => (/\.(\d+)/.exec(text) || ["", ""])[1].length

// The "increase / decrease decimal" buttons, per cell. A general number becomes "fixed" (no separators).
export function changeDecimals(sheet, range, delta, calc = createSheetCalc(sheet)) {
	const step = Math.trunc(Number(delta)) || 0
	if (!step) return sheet
	return mapCells(sheet, range, (cell, r, c) => {
		let type = cell.fmt && cell.fmt.type
		if (!type) {
			if (typeof calc.valueAt(r, c).v !== "number") return cell
			const inferred = inferFormat(cell.raw)
			type = inferred ? inferred.type : "fixed"
		}
		if (!DECIMAL_TYPES.has(type)) return cell
		const lit = parseLiteral(cell.raw)
		const numeric = lit.type === "number"
		let current = cell.fmt && cell.fmt.decimals
		if (current === null || current === undefined) current = typeof calc.valueAt(r, c).v === "number" ? shownDecimals(calc.displayAt(r, c, cell.fmt)) : 2
		const fmt = { type, decimals: clampInt(current + step, 0, MAX_DECIMALS) }
		if (sameFmt(fmt, cell.fmt)) return cell
		return { ...cell, raw: numeric && lit.hint ? valueToRaw(lit.value) : cell.raw, html: numeric ? null : cell.html, fmt }
	})
}

// width in px, or null for automatic.
export function setColWidth(sheet, c, width) {
	if (c < 0 || c >= sheet.cols) return sheet
	const next = width === null || width === undefined ? null : clampInt(Math.round(Number(width)), MIN_COL_WIDTH, MAX_COL_WIDTH)
	if (sheet.colWidths[c] === next) return sheet
	const colWidths = sheet.colWidths.slice()
	colWidths[c] = next
	return { ...sheet, colWidths }
}

export const setTableStyle = (sheet, patch) => ({ ...sheet, style: normaliseTableStyle({ ...sheet.style, ...patch }) })

// Turns the first row into a header row (on = true / 1) or back into a normal row.
export function setHeaderRows(sheet, on) {
	const headerRows = on ? 1 : 0
	if (headerRows === sheet.headerRows) return sheet
	// A merged cell reaching from the first row into the rows below cannot span <thead> and <tbody>.
	const merges = headerRows ? sheet.merges.filter((m) => !(m.r === 0 && m.rs > 1)) : sheet.merges
	return { ...sheet, headerRows, merges }
}

// ---------------------------------------------------------------------------
// Inserting and deleting rows / columns
// ---------------------------------------------------------------------------

// extendAt: the column whose formulas are totals sitting right after an insert (see adjustFormula's extend);
// true = every cell of the row.
function adjustRowFormulas(row, op, extendAt = -1) {
	let out = null
	for (let c = 0; c < row.length; c++) {
		if (!isFormula(row[c].raw)) continue
		const raw = adjustFormula(row[c].raw, extendAt === true || extendAt === c ? { ...op, extend: true } : op)
		if (raw === row[c].raw) continue
		if (!out) out = row.slice()
		out[c] = { ...row[c], raw }
	}
	return out || row
}

// pos / size: "r" / "rs" for rows, "c" / "cs" for columns.
function mergesAfterInsert(merges, pos, size, at, count) {
	return merges.map((m) => {
		if (m[pos] >= at) return { ...m, [pos]: m[pos] + count }
		return at < m[pos] + m[size] ? { ...m, [size]: m[size] + count } : m
	})
}

function mergesAfterDelete(merges, pos, size, at, count) {
	const end = at + count
	const out = []
	for (const m of merges) {
		const start = m[pos]
		const removed = Math.max(0, Math.min(start + m[size], end) - Math.max(start, at))
		const next = { ...m, [pos]: start >= end ? start - count : Math.min(start, at), [size]: m[size] - removed }
		if (next[size] > 0 && next.rs * next.cs > 1) out.push(removed || next[pos] !== start ? next : m)
	}
	return out
}

/*
 * Inserts `count` rows before row `at` (at = sheet.rows appends). New cells take style, number format and
 * legacy attributes (never content) from the row above, or from the row below at the very top. The header
 * look never leaks into body rows: a row inserted right under the header copies the first body row, and
 * when rows are inserted above the header the old header row takes the body look.
 * Formulas follow (adjustFormula); a total in the row right below the insert grows to include the new rows.
 */
export function insertRows(sheet, at, count = 1) {
	const index = clampInt(at, 0, sheet.rows)
	const n = Math.min(Math.trunc(Number(count)) || 0, MAX_ROWS - sheet.rows)
	if (n <= 0) return sheet
	const op = { type: "insertRows", at: index, count: n }
	const header = sheet.headerRows > 0
	const blankRow = (source) => (source ? source.map(formatOnly) : new Array(sheet.cols).fill(EMPTY_CELL))
	const firstBody = header ? sheet.cells[1] : null

	const cells = sheet.cells.map((row, r) => adjustRowFormulas(row, op, r === index))
	let added
	if (header && index === 0) {
		const bodyBlank = blankRow(firstBody)
		added = [blankRow(sheet.cells[0]), ...new Array(n - 1).fill(bodyBlank)]
		cells[0] = cells[0].map((cell, c) => ({ ...cell, s: bodyBlank[c].s, attrs: bodyBlank[c].attrs }))
	} else {
		const template = header && index === 1 ? firstBody : sheet.cells[Math.max(0, index - 1)]
		added = new Array(n).fill(blankRow(template))
	}
	cells.splice(index, 0, ...added)
	return { ...sheet, rows: sheet.rows + n, cells, merges: mergesAfterInsert(sheet.merges, "r", "rs", index, n) }
}

// Inserts `count` columns before column `at`; new cells copy the look and width of the column to the left
// (of the first column when inserting at the very left).
export function insertCols(sheet, at, count = 1) {
	const index = clampInt(at, 0, sheet.cols)
	const n = Math.min(Math.trunc(Number(count)) || 0, MAX_COLS - sheet.cols)
	if (n <= 0) return sheet
	const op = { type: "insertCols", at: index, count: n }
	const template = Math.max(0, index - 1)
	const cells = sheet.cells.map((row) => {
		const next = adjustRowFormulas(row, op, index).slice()
		next.splice(index, 0, ...new Array(n).fill(formatOnly(row[template])))
		return next
	})
	const colWidths = sheet.colWidths.slice()
	colWidths.splice(index, 0, ...new Array(n).fill(sheet.colWidths[template]))
	return { ...sheet, cols: sheet.cols + n, cells, colWidths, merges: mergesAfterInsert(sheet.merges, "c", "cs", index, n) }
}

// Deletes `count` rows from row `at`. At least one row always remains; deleting the header row leaves the
// table without a header.
export function deleteRows(sheet, at, count = 1) {
	const index = Math.trunc(Number(at))
	if (!(index >= 0 && index < sheet.rows)) return sheet
	const n = Math.min(Math.trunc(Number(count)) || 0, sheet.rows - index, sheet.rows - 1)
	if (n <= 0) return sheet
	const op = { type: "deleteRows", at: index, count: n }
	const end = index + n
	const source = sheet.cells.slice()
	// A merged cell that loses its top row keeps its value, like Excel.
	for (const m of sheet.merges) {
		if (m.r < index || m.r >= end || m.r + m.rs <= end) continue
		source[end] = source[end].slice()
		source[end][m.c] = sheet.cells[m.r][m.c]
	}
	const cells = [...source.slice(0, index), ...source.slice(end)].map((row) => adjustRowFormulas(row, op))
	return {
		...sheet,
		rows: sheet.rows - n,
		cells,
		merges: mergesAfterDelete(sheet.merges, "r", "rs", index, n),
		headerRows: index === 0 ? 0 : sheet.headerRows,
	}
}

// Deletes `count` columns from column `at`. At least one column always remains.
export function deleteCols(sheet, at, count = 1) {
	const index = Math.trunc(Number(at))
	if (!(index >= 0 && index < sheet.cols)) return sheet
	const n = Math.min(Math.trunc(Number(count)) || 0, sheet.cols - index, sheet.cols - 1)
	if (n <= 0) return sheet
	const op = { type: "deleteCols", at: index, count: n }
	const end = index + n
	const moved = sheet.merges.filter((m) => m.c >= index && m.c < end && m.c + m.cs > end)
	const cells = sheet.cells.map((row, r) => {
		let source = row
		for (const m of moved) {
			if (m.r !== r) continue
			source = source.slice()
			source[end] = row[m.c]
		}
		return adjustRowFormulas([...source.slice(0, index), ...source.slice(end)], op)
	})
	const colWidths = [...sheet.colWidths.slice(0, index), ...sheet.colWidths.slice(end)]
	return { ...sheet, cols: sheet.cols - n, cells, colWidths, merges: mergesAfterDelete(sheet.merges, "c", "cs", index, n) }
}

// Grows (appending rows / columns) or shrinks (deleting from the end) to the given size, within the limits.
export function resize(sheet, rows, cols) {
	const rowCount = clampInt(rows, 1, MAX_ROWS)
	const colCount = clampInt(cols, 1, MAX_COLS)
	let next = sheet
	if (rowCount > next.rows) next = insertRows(next, next.rows, rowCount - next.rows)
	else if (rowCount < next.rows) next = deleteRows(next, rowCount, next.rows - rowCount)
	if (colCount > next.cols) next = insertCols(next, next.cols, colCount - next.cols)
	else if (colCount < next.cols) next = deleteCols(next, colCount, next.cols - colCount)
	return next
}

const growTo = (sheet, rows, cols) => resize(sheet, Math.max(sheet.rows, rows), Math.max(sheet.cols, cols))

// The smallest range holding every non-empty cell, or null for an empty sheet.
export function usedRange(sheet) {
	let out = null
	for (let r = 0; r < sheet.rows; r++) {
		for (let c = 0; c < sheet.cols; c++) {
			if (isEmptyCell(sheet.cells[r][c])) continue
			out = out
				? { r1: Math.min(out.r1, r), c1: Math.min(out.c1, c), r2: Math.max(out.r2, r), c2: Math.max(out.c2, c) }
				: rangeOf(r, c)
		}
	}
	return out
}

// Drops empty rows and columns at the end. Merged cells and cells a formula points at count as used, so
// trimming never produces #REF!; a range only needs its first cell to survive (it shrinks).
export function trimEmpty(sheet) {
	let rows = 1
	let cols = 1
	const keep = (r, c) => {
		rows = Math.max(rows, r + 1)
		cols = Math.max(cols, c + 1)
	}
	for (let r = 0; r < sheet.rows; r++) {
		for (let c = 0; c < sheet.cols; c++) {
			const cell = sheet.cells[r][c]
			if (isEmptyCell(cell)) continue
			keep(r, c)
			for (const ref of extractRefs(cell.raw)) if (ref.r1 < sheet.rows && ref.c1 < sheet.cols) keep(ref.r1, ref.c1)
		}
	}
	for (const m of sheet.merges) keep(m.r + m.rs - 1, m.c + m.cs - 1)
	return resize(sheet, rows, cols)
}

// ---------------------------------------------------------------------------
// Delimited text: clipboard TSV and CSV
// ---------------------------------------------------------------------------

// A quoted field starting at text[start] ('"'), or null when the quotes do not enclose the whole field.
function readQuoted(text, start, delimiter) {
	let value = ""
	let i = start + 1
	for (;;) {
		const quote = text.indexOf('"', i)
		if (quote < 0) return null
		value += text.slice(i, quote)
		if (text[quote + 1] === '"') {
			value += '"'
			i = quote + 2
			continue
		}
		const after = text[quote + 1]
		return after === undefined || after === delimiter || after === "\n" || after === "\r" ? { value, end: quote + 1 } : null
	}
}

function parseDelimited(text, delimiter) {
	const rows = []
	const n = text.length
	let row = []
	let i = 0
	for (;;) {
		const quoted = text[i] === '"' ? readQuoted(text, i, delimiter) : null
		if (quoted) {
			row.push(quoted.value)
			i = quoted.end
		} else {
			let j = i
			while (j < n && text[j] !== delimiter && text[j] !== "\n" && text[j] !== "\r") j++
			row.push(text.slice(i, j))
			i = j
		}
		if (i >= n) break
		if (text[i] === delimiter) {
			i++
			continue
		}
		i += text[i] === "\r" && text[i + 1] === "\n" ? 2 : 1
		rows.push(row)
		row = []
		// A final line break ends the last row; it does not start an empty one.
		if (i >= n) return rows
	}
	rows.push(row)
	return rows
}

function padMatrix(rows) {
	const width = Math.max(0, ...rows.map((row) => row.length))
	for (const row of rows) while (row.length < width) row.push("")
	return rows
}

// Cells copied from Excel / Google Sheets (tab separated, quoted when a cell holds line breaks) -> string[][].
export const parseClipboardText = (text) => (text ? padMatrix(parseDelimited(String(text), "\t")) : [])

const CSV_DELIMITERS = [",", ";", "\t"]

function sniffDelimiter(text) {
	let cut = -1
	for (let line = 0; line < 10; line++) {
		const next = text.indexOf("\n", cut + 1)
		if (next < 0) {
			cut = text.length
			break
		}
		cut = next
	}
	const sample = text.slice(0, cut)
	let best = ","
	let bestScore = 0
	for (const delimiter of CSV_DELIMITERS) {
		const widths = parseDelimited(sample, delimiter).map((row) => row.length)
		const min = Math.min(...widths)
		// Columns that every line agrees on beat a delimiter that merely occurs somewhere.
		const score = min > 1 ? (widths.every((w) => w === min) ? 1000 : 0) + min : 0
		if (score > bestScore) {
			best = delimiter
			bestScore = score
		}
	}
	return best
}

// RFC 4180 CSV -> string[][]. The delimiter (comma, semicolon or tab) is detected from the first lines.
export function parseCSV(text) {
	const source = String(text === null || text === undefined ? "" : text).replace(/^﻿/, "")
	return source ? padMatrix(parseDelimited(source, sniffDelimiter(source))) : []
}

const quoteField = (text) => '"' + text.replace(/"/g, '""') + '"'

function cellTexts(sheet, range, calc, formulas) {
	const area = clampRange(sheet, range)
	const rows = []
	if (!area) return rows
	for (let r = area.r1; r <= area.r2; r++) {
		const row = []
		for (let c = area.c1; c <= area.c2; c++) row.push(formulas ? editText(sheet.cells[r][c]) : displayAt(sheet, calc, r, c))
		rows.push(row)
	}
	return rows
}

/*
 * The range as clipboard text for Excel / Sheets: displayed values (or what was typed with formulas: true),
 * tab separated, one line per row, cells quoted only when they contain a tab, a line break or start with a
 * quote. No trailing line break.
 */
export function rangeToTSV(sheet, range, calc, opts = {}) {
	return cellTexts(sheet, range, calc, opts.formulas)
		.map((row) => row.map((text) => (/[\t\n\r]/.test(text) || text[0] === '"' ? quoteField(text) : text)).join("\t"))
		.join("\n")
}

// The sheet (or opts.range) as RFC 4180 CSV of displayed values (formulas: true = as typed), CRLF line ends.
export function toCSV(sheet, calc, opts = {}) {
	const range = opts.range || { r1: 0, c1: 0, r2: sheet.rows - 1, c2: sheet.cols - 1 }
	return cellTexts(sheet, range, calc, opts.formulas)
		.map((row) => row.map((text) => (/[",\n\r]/.test(text) || /^\s|\s$/.test(text) ? quoteField(text) : text)).join(","))
		.join("\r\n")
}

// ---------------------------------------------------------------------------
// Copy, cut and paste
// ---------------------------------------------------------------------------

/*
 * Clip = { rows, cols, cells: Cell[][], values: string[][], merges: [{ r, c, rs, cs }] (relative),
 *          origin: { r, c }, text }
 * values are the inputs that reproduce what the cells showed when copied (for "paste values"); text is the
 * TSV to put on the system clipboard, which also tells an internal paste from an outside one.
 */
export function copyRange(sheet, range, calc = createSheetCalc(sheet)) {
	const area = clampRange(sheet, expandRangeToMerges(sheet, range))
	if (!area) return null
	const cells = []
	const values = []
	for (let r = area.r1; r <= area.r2; r++) {
		cells.push(sheet.cells[r].slice(area.c1, area.c2 + 1))
		values.push(cells[cells.length - 1].map((cell, j) => (isFormula(cell.raw) ? valueToRaw(calc.valueAt(r, area.c1 + j)) : cell.raw)))
	}
	return {
		rows: cells.length,
		cols: area.c2 - area.c1 + 1,
		cells,
		values,
		merges: sheet.merges.filter((m) => rangeInside(area, mergeRange(m))).map((m) => ({ ...m, r: m.r - area.r1, c: m.c - area.c1 })),
		origin: { r: area.r1, c: area.c1 },
		text: rangeToTSV(sheet, area, calc),
	}
}

// How often a clip dimension repeats in the selected target: an exact multiple tiles, a single row / column
// takes one copy, anything else is "not a fit" (0).
const tileCount = (target, source) => (target % source === 0 ? target / source : target === 1 ? 1 : 0)

/*
 * Where a paste of rows x cols lands for a selected target. One selected merged cell counts as a single
 * cell, and a single value pasted into it goes to its top-left cell without splitting it. The sheet grows
 * when the paste runs past its end; what does not fit inside the limits is cut off (truncated).
 */
function openPasteArea(sheet, target, rows, cols) {
	const t = normaliseRange(target)
	if (t.r1 < 0 || t.c1 < 0 || t.r1 >= MAX_ROWS || t.c1 >= MAX_COLS) return null
	const merge = sheet.merges.find((m) => rangeEquals(mergeRange(m), t)) || null
	const size = merge ? { rows: 1, cols: 1 } : rangeSize(t)
	const down = tileCount(size.rows, rows)
	const across = tileCount(size.cols, cols)
	const height = rows * (down && across ? down : 1)
	const width = cols * (down && across ? across : 1)
	const grown = growTo(sheet, t.r1 + height, t.c1 + width)
	return {
		sheet: grown,
		dest: { r1: t.r1, c1: t.c1, r2: Math.min(t.r1 + height, grown.rows) - 1, c2: Math.min(t.c1 + width, grown.cols) - 1 },
		keptMerge: merge && rows === 1 && cols === 1 ? merge : null,
		truncated: t.r1 + height > MAX_ROWS || t.c1 + width > MAX_COLS,
	}
}

const pasteResult = (sheet, range, extra) => ({ sheet, range, error: null, truncated: false, ...extra })

const validMerge = (sheet, m) => m.rs * m.cs > 1 && !crossesHeader(sheet, mergeRange(m))

// Cut = move: the cells leave their place (formats included), and every formula of the sheet that points
// into the moved block follows it, exactly like Excel.
function moveCells(sheet, source, target) {
	const size = rangeSize(source)
	const t = normaliseRange(target)
	const dest = { r1: t.r1, c1: t.c1, r2: t.r1 + size.rows - 1, c2: t.c1 + size.cols - 1 }
	const dRow = dest.r1 - source.r1
	const dCol = dest.c1 - source.c1
	if (!dRow && !dCol) return pasteResult(sheet, dest)
	if (dest.r1 < 0 || dest.c1 < 0 || dest.r2 >= MAX_ROWS || dest.c2 >= MAX_COLS) {
		return pasteResult(sheet, source, { error: "There is not enough room to move these cells here." })
	}
	const grown = growTo(sheet, dest.r2 + 1, dest.c2 + 1)
	const draft = draftCells(grown)
	forEachCell(source, (r, c) => {
		const attrs = grown.cells[r][c].attrs
		draft.set(r, c, attrs ? { ...EMPTY_CELL, attrs } : EMPTY_CELL)
	})
	forEachCell(dest, (r, c) => {
		const from = grown.cells[r - dRow][c - dCol]
		draft.set(r, c, { raw: from.raw, html: from.html, s: from.s, fmt: from.fmt, attrs: draft.get(r, c).attrs })
	})
	for (let r = 0; r < grown.rows; r++) {
		for (let c = 0; c < grown.cols; c++) {
			const cell = draft.get(r, c)
			if (!isFormula(cell.raw)) continue
			const raw = moveFormula(cell.raw, source, dRow, dCol)
			if (raw !== cell.raw) draft.set(r, c, { ...cell, raw })
		}
	}
	const merges = []
	for (const m of grown.merges) {
		const area = mergeRange(m)
		if (rangeInside(source, area)) {
			const moved = { ...m, r: m.r + dRow, c: m.c + dCol }
			if (validMerge(grown, moved)) merges.push(moved)
		} else if (!rangesIntersect(area, dest)) merges.push(m)
	}
	return pasteResult({ ...grown, cells: draft.cells, merges }, dest)
}

/*
 * Pastes a Clip at the selected target and returns { sheet, range (the pasted area), error, truncated }.
 * error is a message when a cut cannot be done (the sheet is then unchanged); truncated is true when part of
 * the paste fell outside the size limits and was dropped.
 *   - formulas move with the paste (shiftFormula by target - origin); opts.valuesOnly pastes what the cells
 *     showed instead and keeps the target's formats; opts.formatsOnly pastes style + number format only
 *   - a target that is a multiple of the clip size is filled with repeated copies
 *   - opts.cut = { sourceRange }: moves the cells of sourceRange instead (never tiled)
 *   - merged cells in the pasted area are split, merged cells of the clip are recreated
 */
export function pasteClip(sheet, clip, target, opts = {}) {
	if (!clip || !clip.rows || !clip.cols) return pasteResult(sheet, normaliseRange(target))
	if (opts.cut && opts.cut.sourceRange) {
		const source = clampRange(sheet, opts.cut.sourceRange)
		const size = source ? rangeSize(source) : null
		if (size && size.rows === clip.rows && size.cols === clip.cols) return moveCells(sheet, source, target)
	}
	const area = openPasteArea(sheet, target, clip.rows, clip.cols)
	if (!area) return pasteResult(sheet, normaliseRange(target))
	const { sheet: grown, dest, keptMerge, truncated } = area
	const draft = draftCells(grown)
	forEachCell(dest, (r, c) => {
		const i = (r - dest.r1) % clip.rows
		const j = (c - dest.c1) % clip.cols
		const from = clip.cells[i][j]
		const current = grown.cells[r][c]
		if (opts.formatsOnly) {
			if (current.s !== from.s || !sameFmt(current.fmt, from.fmt)) draft.set(r, c, { ...current, s: from.s, fmt: from.fmt })
		} else if (opts.valuesOnly) {
			if (!isCoveredByMerge(grown, r, c)) draft.set(r, c, { ...current, raw: clip.values[i][j], html: null })
		} else {
			const raw = shiftFormula(from.raw, r - clip.origin.r - i, c - clip.origin.c - j)
			draft.set(r, c, { raw, html: from.html, s: from.s, fmt: from.fmt, attrs: current.attrs })
		}
	})
	let merges = grown.merges
	if (!opts.formatsOnly && !opts.valuesOnly && !keptMerge) {
		merges = merges.filter((m) => !rangesIntersect(mergeRange(m), dest))
		for (let r = dest.r1; r <= dest.r2; r += clip.rows) {
			for (let c = dest.c1; c <= dest.c2; c += clip.cols) {
				for (const m of clip.merges) {
					const placed = { ...m, r: r + m.r, c: c + m.c }
					if (rangeInside(dest, mergeRange(placed)) && validMerge(grown, placed)) merges.push(placed)
				}
			}
		}
	}
	return pasteResult({ ...grown, cells: draft.cells, merges }, dest, { truncated })
}

/*
 * Pastes outside text (see parseClipboardText / parseCSV) as if every value was typed, so numbers, ₹ amounts
 * and percentages are recognised and the target cells keep their styles. Tiles, grows and returns like pasteClip.
 */
export function pasteText(sheet, matrix, target) {
	const rows = matrix ? matrix.length : 0
	const cols = rows ? Math.max(0, ...matrix.map((row) => row.length)) : 0
	const area = rows && cols ? openPasteArea(sheet, target, rows, cols) : null
	if (!area) return pasteResult(sheet, normaliseRange(target))
	const { sheet: grown, dest, keptMerge, truncated } = area
	const draft = draftCells(grown)
	forEachCell(dest, (r, c) => {
		const text = matrix[(r - dest.r1) % rows][(c - dest.c1) % cols]
		draft.set(r, c, cellWithInput(grown, grown.cells[r][c], text))
	})
	const merges = keptMerge ? grown.merges : grown.merges.filter((m) => !rangesIntersect(mergeRange(m), dest))
	const pasted = { ...grown, cells: draft.cells, merges: merges.length === grown.merges.length ? grown.merges : merges }
	return pasteResult(inheritFormats(pasted, dest), dest, { truncated })
}

// ---------------------------------------------------------------------------
// Auto-fill
// ---------------------------------------------------------------------------

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const RE_QUARTER = /^(?:q|qtr|quarter)\.?\s*$/i
const mod = (n, m) => ((n % m) + m) % m

function nameItem(text) {
	const lower = text.trim().toLowerCase()
	if (lower.length < 3) return null
	for (const list of [DAY_NAMES, MONTH_NAMES]) {
		const index = list.findIndex((name) => name.toLowerCase() === lower || name.slice(0, 3).toLowerCase() === lower)
		if (index < 0) continue
		const casing = text === text.toUpperCase() ? "upper" : text === text.toLowerCase() ? "lower" : "title"
		// "May" is both the short and the long form.
		return { kind: "name", list, index, long: lower.length > 3, either: list[index].length === 3, casing }
	}
	return null
}

function renderName(item, index, long) {
	const name = item.list[mod(index, item.list.length)]
	const text = long ? name : name.slice(0, 3)
	return item.casing === "upper" ? text.toUpperCase() : item.casing === "lower" ? text.toLowerCase() : text
}

function renderCounter(item, number) {
	const value = item.quarter ? mod(number - 1, 4) + 1 : Math.abs(number)
	return valueToRaw(item.prefix + String(value).padStart(item.width, "0"))
}

// What kind of series one source cell can continue.
function fillItem(cell) {
	if (isFormula(cell.raw)) return { kind: "formula" }
	if (cell.html !== null) return { kind: "copy" }
	const lit = parseLiteral(cell.raw)
	if (lit.type === "number") return { kind: "number", value: lit.value, fmt: cell.fmt || inferFormat(cell.raw) }
	if (lit.type !== "text") return { kind: "copy" }
	const name = nameItem(lit.value)
	if (name) return name
	const counter = /^([\s\S]*?)(\d{1,15})$/.exec(lit.value)
	if (!counter) return { kind: "copy" }
	const number = Number(counter[2])
	return {
		kind: "counter",
		prefix: counter[1],
		number,
		width: counter[2][0] === "0" ? counter[2].length : 0,
		quarter: RE_QUARTER.test(counter[1]) && number >= 1 && number <= 4,
	}
}

const constantStep = (values, same = (a, b) => a === b) => {
	const step = values[1] - values[0]
	for (let i = 2; i < values.length; i++) if (!same(values[i] - values[i - 1], step)) return null
	return step
}

// Two or more cells of one kind with a constant step continue as one series: k -> raw of the k-th cell,
// counted from the first source cell (negative when filling up / left).
function detectSeries(items) {
	const kind = items[0].kind
	if (items.length < 2 || !items.every((item) => item.kind === kind)) return null
	if (kind === "number") {
		const first = items[0].value
		const step = constantStep(items.map((item) => item.value), (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)))
		return step === null ? null : (k) => valueToRaw(first + step * k)
	}
	if (kind === "counter") {
		const first = items[0]
		if (!items.every((item) => item.prefix === first.prefix)) return null
		const step = constantStep(items.map((item) => item.number))
		const shape = { ...first, width: Math.max(...items.map((item) => item.width)) }
		return step === null ? null : (k) => renderCounter(shape, first.number + step * k)
	}
	if (kind === "name") {
		const first = items[0]
		const long = items.some((item) => item.long)
		if (!items.every((item) => item.list === first.list && (item.either || item.long === long))) return null
		const size = first.list.length
		const step = mod(items[1].index - first.index, size)
		for (let i = 2; i < items.length; i++) if (mod(items[i].index - items[i - 1].index, size) !== step) return null
		return (k, item) => renderName(item, first.index + step * k, long)
	}
	return null
}

/*
 * The fill rule for one line of source cells: k -> { from (source cell), raw, html, fmt, offset }.
 * Without a common series the pattern repeats, and inside each repeat counters ("Item 1") and day / month
 * names still advance by one, numbers and other text are copied and formulas are shifted (offset).
 */
function planFill(line, series) {
	const count = line.length
	const items = line.map((cell) => (series || isFormula(cell.raw) ? fillItem(cell) : { kind: "copy" }))
	const common = series ? detectSeries(items) : null
	return (k) => {
		const index = mod(k, count)
		const cycle = Math.floor(k / count)
		const from = line[index]
		const item = items[index]
		const out = { from, raw: from.raw, html: from.html, fmt: from.fmt, offset: 0 }
		if (item.kind === "formula") out.offset = k - index
		else if (common) Object.assign(out, { raw: common(k, item), html: null, fmt: item.fmt || from.fmt })
		else if (item.kind === "counter") out.raw = renderCounter(item, item.number + cycle)
		else if (item.kind === "name") out.raw = renderName(item, item.index + cycle, item.long)
		return out
	}
}

// Fills from `src` into the rest of `target` along rows (vertical = true) or along columns.
function fillAlong(sheet, src, target, vertical, series) {
	const [start, end, from, to] = vertical ? [src.r1, src.r2, target.r1, target.r2] : [src.c1, src.c2, target.c1, target.c2]
	const [lineStart, lineEnd] = vertical ? [src.c1, src.c2] : [src.r1, src.r2]
	const count = end - start + 1
	const draft = draftCells(sheet)
	for (let line = lineStart; line <= lineEnd; line++) {
		const position = (a) => (vertical ? [a, line] : [line, a])
		const cells = []
		for (let a = start; a <= end; a++) {
			const [r, c] = position(a)
			cells.push(sheet.cells[r][c])
		}
		const plan = planFill(cells, series)
		for (let a = from; a <= to; a++) {
			if (a >= start && a <= end) continue
			const [r, c] = position(a)
			const step = plan(a - start)
			const raw = step.offset ? shiftFormula(step.raw, vertical ? step.offset : 0, vertical ? 0 : step.offset) : step.raw
			draft.set(r, c, { raw, html: step.html, s: step.from.s, fmt: step.fmt, attrs: sheet.cells[r][c].attrs })
		}
	}
	// Merged cells in the filled area are replaced by copies of the source's merged cells.
	const merges = sheet.merges.filter((m) => rangeInside(src, mergeRange(m)) || !rangesIntersect(mergeRange(m), target))
	const repeats = [Math.floor((from - start) / count), Math.floor((to - start) / count)]
	for (const m of sheet.merges) {
		if (!rangeInside(src, mergeRange(m))) continue
		for (let q = repeats[0]; q <= repeats[1]; q++) {
			const copy = vertical ? { ...m, r: m.r + q * count } : { ...m, c: m.c + q * count }
			if (q && rangeInside(target, mergeRange(copy)) && validMerge(sheet, copy)) merges.push(copy)
		}
	}
	return { ...sheet, cells: draft.cells, merges }
}

/*
 * The fill handle: `target` is the whole range after dragging (it contains `source`). Continues series like
 * Excel: one number copies; numbers with a constant step, "Item 1", "Q1", day and month names continue;
 * formulas are shifted; anything else repeats. Styles and number formats come along. opts.series = false
 * copies only (Ctrl+D / Ctrl+R).
 */
export function fillRange(sheet, source, target, opts = {}) {
	const src = clampRange(sheet, source)
	const all = clampRange(sheet, target)
	if (!src || !all || !rangeInside(all, src) || rangeEquals(all, src)) return sheet
	const series = opts.series !== false
	const column = { ...src, r1: all.r1, r2: all.r2 }
	const filled = rangeEquals(column, src) ? sheet : fillAlong(sheet, src, column, true, series)
	return rangeEquals(all, column) ? filled : fillAlong(filled, column, all, false, series)
}

// Ctrl+D: the first row of the selection is copied down; a one-row selection copies the row above it.
export function fillDown(sheet, range) {
	const area = clampRange(sheet, range)
	if (!area) return sheet
	if (area.r1 === area.r2) {
		if (area.r1 === 0) return sheet
		return fillRange(sheet, { ...area, r1: area.r1 - 1, r2: area.r1 - 1 }, { ...area, r1: area.r1 - 1 }, { series: false })
	}
	return fillRange(sheet, { ...area, r2: area.r1 }, area, { series: false })
}

// Ctrl+R: the first column of the selection is copied right; a one-column selection copies the column to its left.
export function fillRight(sheet, range) {
	const area = clampRange(sheet, range)
	if (!area) return sheet
	if (area.c1 === area.c2) {
		if (area.c1 === 0) return sheet
		return fillRange(sheet, { ...area, c1: area.c1 - 1, c2: area.c1 - 1 }, { ...area, c1: area.c1 - 1 }, { series: false })
	}
	return fillRange(sheet, { ...area, c2: area.c1 }, area, { series: false })
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

const textOrder = new Intl.Collator("en", { numeric: true, sensitivity: "accent" })

// Excel's order: numbers, text, booleans, errors; blanks always come last.
function sortKey(result) {
	if (result.err) return { rank: 3, value: 0 }
	if (result.v === null || result.v === "") return { rank: 4, value: 0 }
	if (typeof result.v === "number") return { rank: 0, value: result.v }
	if (typeof result.v === "boolean") return { rank: 2, value: result.v ? 1 : 0 }
	return { rank: 1, value: String(result.v) }
}

function compareKeys(a, b) {
	if (a.rank !== b.rank) return a.rank - b.rank
	if (a.rank === 1) return textOrder.compare(a.value, b.value)
	return a.rank === 0 || a.rank === 2 ? a.value - b.value : 0
}

/*
 * Sorts whole rows by the computed value in column `col`; direction "asc" | "desc". Sorts the body rows
 * (never the header row), or only the rows of opts.range when it spans several rows. Stable. Formulas in
 * moved rows are shifted with their row like Excel does. Returns { sheet, error }: error is a message (and
 * the sheet is unchanged) when a cell merged across rows is in the way.
 */
export function sortRows(sheet, col, direction = "asc", opts = {}) {
	let first = sheet.headerRows
	let last = sheet.rows - 1
	const range = opts.range ? normaliseRange(opts.range) : null
	if (range && range.r2 > range.r1) {
		first = Math.max(first, range.r1)
		last = Math.min(last, range.r2)
	}
	if (last <= first || col < 0 || col >= sheet.cols) return { sheet, error: null }
	if (sheet.merges.some((m) => m.rs > 1 && m.r <= last && m.r + m.rs - 1 >= first)) {
		return { sheet, error: "Cells merged across rows cannot be sorted. Unmerge them first." }
	}
	const calc = opts.calc || createSheetCalc(sheet)
	const sign = direction === "desc" ? -1 : 1
	const keyed = []
	for (let r = first; r <= last; r++) keyed.push({ r, key: sortKey(calc.valueAt(r, col)) })
	keyed.sort((a, b) => {
		const blanks = (a.key.rank === 4) - (b.key.rank === 4)
		return blanks || sign * compareKeys(a.key, b.key) || a.r - b.r
	})
	if (keyed.every((entry, i) => entry.r === first + i)) return { sheet, error: null }

	const cells = sheet.cells.slice()
	const newRowOf = new Map()
	keyed.forEach((entry, i) => {
		const delta = first + i - entry.r
		newRowOf.set(entry.r, first + i)
		const row = sheet.cells[entry.r]
		cells[first + i] = delta ? row.map((cell) => (isFormula(cell.raw) ? { ...cell, raw: shiftFormula(cell.raw, delta, 0) } : cell)) : row
	})
	const merges = sheet.merges.map((m) => (newRowOf.has(m.r) && newRowOf.get(m.r) !== m.r ? { ...m, r: newRowOf.get(m.r) } : m))
	return { sheet: { ...sheet, cells, merges }, error: null }
}

// ---------------------------------------------------------------------------
// Status bar, AutoSum, find and replace
// ---------------------------------------------------------------------------

const tidy = (n) => Number(n.toPrecision(15))

// { count (non-empty cells), numericCount, sum, average, min, max }; the last four are null without numbers.
export function selectionStats(sheet, range, calc) {
	const stats = { count: 0, numericCount: 0, sum: null, average: null, min: null, max: null }
	const area = clampRange(sheet, range)
	if (!area) return stats
	let sum = 0
	forEachCell(area, (r, c) => {
		const { v, err } = calc.valueAt(r, c)
		if (err || (v !== null && v !== "") || !isEmptyCell(sheet.cells[r][c])) stats.count++
		if (typeof v !== "number") return
		stats.numericCount++
		sum += v
		stats.min = stats.min === null ? v : Math.min(stats.min, v)
		stats.max = stats.max === null ? v : Math.max(stats.max, v)
	})
	if (stats.numericCount) {
		stats.sum = tidy(sum)
		stats.average = tidy(sum / stats.numericCount)
	}
	return stats
}

// The formula the AutoSum button should put into (r, c): the run of numbers right above it, else the run to
// its left, else null.
export function autoSumFormula(sheet, r, c, calc = createSheetCalc(sheet)) {
	const isNumber = (row, col) => typeof calc.valueAt(row, col).v === "number"
	let top = r
	while (top > sheet.headerRows && isNumber(top - 1, c)) top--
	if (top < r) return `=SUM(${cellName(top, c)}:${cellName(r - 1, c)})`
	let left = c
	while (left > 0 && isNumber(r, left - 1)) left--
	return left < c ? `=SUM(${cellName(r, left)}:${cellName(r, c - 1)})` : null
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

function searcher(query, opts) {
	const flags = opts.matchCase ? "g" : "gi"
	const pattern = escapeRegExp(String(query))
	return new RegExp(opts.wholeCell ? `^${pattern}$` : pattern, flags)
}

const searchText = (sheet, calc, r, c, inFormulas) => (inFormulas ? editText(sheet.cells[r][c]) : displayAt(sheet, calc, r, c))

/*
 * Cells containing `query`, in reading order: [{ r, c }]. Searches what the cells show, or what was typed
 * (formulas) with opts.inFormulas. opts: { matchCase, wholeCell, inFormulas, range, calc }.
 */
export function findAll(sheet, query, opts = {}) {
	const found = []
	const area = clampRange(sheet, opts.range || { r1: 0, c1: 0, r2: sheet.rows - 1, c2: sheet.cols - 1 })
	if (query === null || query === undefined || query === "" || !area) return found
	const calc = opts.calc || createSheetCalc(sheet)
	const re = searcher(query, opts)
	forEachCell(area, (r, c) => {
		if (isCoveredByMerge(sheet, r, c)) return
		re.lastIndex = 0
		if (re.test(searchText(sheet, calc, r, c, opts.inFormulas))) found.push({ r, c })
	})
	return found
}

// The cell after a replacement, or the same cell when nothing matches. Formulas are only edited with inFormulas.
function replacedCell(sheet, calc, r, c, re, replacement, opts) {
	const cell = sheet.cells[r][c]
	if (isCoveredByMerge(sheet, r, c) || (isFormula(cell.raw) && !opts.inFormulas)) return cell
	const before = searchText(sheet, calc, r, c, opts.inFormulas)
	re.lastIndex = 0
	const after = before.replace(re, () => replacement)
	return after === before ? cell : cellWithInput(sheet, cell, after)
}

// Replaces every match in one cell. Returns { sheet, count } (count 0 or 1 = cells changed).
export function replaceOne(sheet, r, c, query, replacement, opts = {}) {
	if (!cellAt(sheet, r, c) || query === null || query === undefined || query === "") return { sheet, count: 0 }
	const calc = opts.calc || createSheetCalc(sheet)
	const next = withCell(sheet, r, c, replacedCell(sheet, calc, r, c, searcher(query, opts), String(replacement ?? ""), opts))
	return { sheet: next, count: next === sheet ? 0 : 1 }
}

// Replaces every match in the sheet (or opts.range). The new text is read like typed input. Returns { sheet, count }.
export function replaceAll(sheet, query, replacement, opts = {}) {
	if (query === null || query === undefined || query === "") return { sheet, count: 0 }
	const calc = opts.calc || createSheetCalc(sheet)
	const re = searcher(query, opts)
	const text = String(replacement ?? "")
	let count = 0
	const next = mapCells(sheet, opts.range || { r1: 0, c1: 0, r2: sheet.rows - 1, c2: sheet.cols - 1 }, (cell, r, c) => {
		const changed = replacedCell(sheet, calc, r, c, re, text, opts)
		if (changed !== cell) count++
		return changed
	})
	return { sheet: next, count }
}

// ---------------------------------------------------------------------------
// HTML output
// ---------------------------------------------------------------------------

const escapeText = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const escapeAttr = (text) => escapeText(text).replace(/"/g, "&quot;")

// Innermost first, so a fully styled cell reads <b><i><u><s>text</s></u></i></b>.
const TEXT_WRAPPERS = [["st", "s"], ["u", "u"], ["i", "i"], ["b", "b"]]
const WRAPPER_KEYS = { b: "b", strong: "b", i: "i", em: "i", u: "u", s: "st", strike: "st", del: "st" }

// class for <table>: "blog-table" plus modifiers. The default look (brand, striped, bordered) has none.
export function tableClassName(style) {
	const s = normaliseTableStyle(style)
	const names = ["blog-table"]
	if (s.preset !== "brand") names.push("blog-table--" + s.preset)
	if (!s.striped) names.push("blog-table--no-stripes")
	if (!s.bordered) names.push("blog-table--no-borders")
	if (s.compact) names.push("blog-table--compact")
	return names.join(" ")
}

// The style of a table made by this editor, or null for any other table (no "blog-table" class).
export function parseTableClassName(className) {
	const names = new Set(String(className || "").split(/\s+/))
	if (!names.has("blog-table")) return null
	return {
		preset: TABLE_PRESETS.find((preset) => names.has("blog-table--" + preset)) || "brand",
		striped: !names.has("blog-table--no-stripes"),
		bordered: !names.has("blog-table--no-borders"),
		compact: names.has("blog-table--compact"),
	}
}

// Column widths as percentages of the table (2 decimals; null = automatic), or null when no column has a width.
export function colWidthPercents(sheet) {
	if (sheet.colWidths.every((width) => width === null || width === undefined)) return null
	const total = sheet.colWidths.reduce((sum, width) => sum + (width || DEFAULT_COL_WIDTH), 0)
	return sheet.colWidths.map((width) => (width ? Math.round((width / total) * 10000) / 100 : null))
}

// The inverse of colWidthPercents, for a table that is being loaded: pixel widths with the same proportions
// (automatic columns count as DEFAULT_COL_WIDTH). percents: (number | null)[] as read from <col style="width:…%">.
// The widths are not rounded to whole pixels, so saving again writes exactly the same percentages.
export function colWidthsFromPercents(percents, cols = percents.length) {
	const shares = Array.from({ length: cols }, (_, c) => {
		const p = Number(percents[c])
		return percents[c] !== null && percents[c] !== undefined && p > 0 && p <= 100 ? p / 100 : null
	})
	const fixed = shares.reduce((sum, share) => sum + (share || 0), 0)
	const auto = shares.filter((share) => share === null).length
	if (!fixed || (auto && fixed >= 1)) return new Array(cols).fill(null)
	// Without automatic columns the scale is free: wide enough for the narrowest column to stay usable.
	const narrowest = Math.min(...shares.filter((share) => share !== null))
	const total = auto ? (auto * DEFAULT_COL_WIDTH) / (1 - fixed) : Math.max(cols * DEFAULT_COL_WIDTH, MIN_COL_WIDTH / narrowest) / fixed
	return shares.map((share) => (share === null ? null : Math.round(share * total * 10000) / 10000))
}

// Inner HTML of a cell: untouched rich HTML as it was, otherwise the escaped displayed value with <br> line
// breaks; wrapped in <b> / <i> / <u> / <s> for text styles. An empty cell is "<br>" so its row keeps its height
// (inside the wrappers, so text typed into it later in the article editor takes the cell's style).
export function cellDisplayHtml(sheet, calc, r, c) {
	const cell = sheet.cells[r][c]
	let inner = (cell.html !== null ? cell.html : escapeText(displayAt(sheet, calc, r, c)).replace(/\n/g, "<br>")) || "<br>"
	for (const [key, tag] of TEXT_WRAPPERS) if (cell.s[key]) inner = `<${tag}>${inner}</${tag}>`
	return inner
}

// CSS text for the cell's own styles: alignment, colours, font size, no-wrap.
export function cellInlineStyle(cell) {
	const value = (key) => cleanStyleValue(key, cell.s[key])
	const out = []
	if (value("al")) out.push("text-align:" + value("al"))
	if (value("va")) out.push("vertical-align:" + value("va"))
	if (value("fg")) out.push("color:" + value("fg"))
	if (value("bg")) out.push("background-color:" + value("bg"))
	if (value("fs")) out.push("font-size:" + value("fs") + "px")
	if (value("wrap") === false) out.push("white-space:nowrap")
	return out.join(";")
}

// What re-opening a cell that shows `text` in format `fmt` yields without data-raw; null = the text is no
// longer what the format would show (the cell was edited outside the sheet).
function rawFromDisplay(text, fmt) {
	if (!fmt) return text
	if (fmt.type === "text") return valueToRaw(text)
	const lit = parseLiteral(text)
	if (lit.type !== "number") return text
	return formatValue(lit.value, fmt) === text.trim() ? valueToRaw(lit.value) : null
}

function needsRawAttr(cell) {
	if (cell.raw === "" || cell.html !== null || (!cell.fmt && cell.raw[0] !== "'")) return false
	const reread = rawFromDisplay(literalDisplay(cell.raw, cell.fmt), cell.fmt)
	return reread === null || !sameLiteral(reread, cell.raw)
}

/*
 * The data attributes that make a cell re-open losslessly: data-formula (the formula), data-fmt (the number
 * format, see formatFmtAttr) and data-raw (the stored input, only when the shown text does not give it back:
 * rounded numbers, dates, text forced with an apostrophe).
 */
export function cellDataAttrs(cell) {
	const out = {}
	const formula = isFormula(cell.raw)
	const fmt = formatFmtAttr(cell.fmt)
	if (formula) out["data-formula"] = cell.raw
	if (fmt) out["data-fmt"] = fmt
	if (!formula && needsRawAttr(cell)) out["data-raw"] = cell.raw
	return out
}

// Every attribute of the cell's <td> / <th>, in output order: colspan, rowspan, class, style, data-*.
export function cellAttributes(sheet, r, c) {
	const cell = sheet.cells[r][c]
	const merge = getMergeAt(sheet, r, c)
	const out = {}
	if (merge && merge.cs > 1) out.colspan = String(merge.cs)
	if (merge && merge.rs > 1) out.rowspan = String(merge.rs)
	if (cell.attrs && cell.attrs.class) out.class = cell.attrs.class
	const legacy = cell.attrs && cell.attrs.style ? cell.attrs.style.trim().replace(/;+$/, "") : ""
	const style = [legacy, cellInlineStyle(cell)].filter(Boolean).join(";")
	if (style) out.style = style
	return Object.assign(out, cellDataAttrs(cell))
}

/*
 * The table as plain data, for code that builds DOM nodes itself:
 * { className, colPercents: (number | null)[] | null, head: Row[], body: Row[] } with
 * Row = [{ r, c, tag: "th" | "td", attrs: { name: value }, html }]. Cells covered by a merge are left out.
 */
export function sheetToTableParts(sheet, calc = createSheetCalc(sheet)) {
	const rows = sheet.cells.map((row, r) => {
		const out = []
		for (let c = 0; c < sheet.cols; c++) {
			if (isCoveredByMerge(sheet, r, c)) continue
			out.push({ r, c, tag: r < sheet.headerRows ? "th" : "td", attrs: cellAttributes(sheet, r, c), html: cellDisplayHtml(sheet, calc, r, c) })
		}
		return out
	})
	return {
		className: tableClassName(sheet.style),
		colPercents: colWidthPercents(sheet),
		head: rows.slice(0, sheet.headerRows),
		body: rows.slice(sheet.headerRows),
	}
}

// The HTML of a new table: <div class="blog-table-wrap"><table class="blog-table …">…</table></div>.
export function sheetToTableHtml(sheet, calc = createSheetCalc(sheet)) {
	const parts = sheetToTableParts(sheet, calc)
	const cellHtml = (cell) => {
		const attrs = Object.entries(cell.attrs).map(([name, value]) => ` ${name}="${escapeAttr(value)}"`).join("")
		return `<${cell.tag}${attrs}>${cell.html}</${cell.tag}>`
	}
	const rowsHtml = (rows) => rows.map((row) => "<tr>" + row.map(cellHtml).join("") + "</tr>").join("")
	let html = `<div class="blog-table-wrap"><table class="${parts.className}">`
	if (parts.colPercents) {
		html += "<colgroup>" + parts.colPercents.map((p) => (p === null ? "<col>" : `<col style="width:${p}%">`)).join("") + "</colgroup>"
	}
	if (parts.head.length) html += "<thead>" + rowsHtml(parts.head) + "</thead>"
	if (parts.body.length) html += "<tbody>" + rowsHtml(parts.body) + "</tbody>"
	return html + "</table></div>"
}

// ---------------------------------------------------------------------------
// Reading an existing table cell
// ---------------------------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function htmlToText(html) {
	return html
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<[^>]*>/g, "")
		.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
			if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? entity
			const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1))
			return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity
		})
}

// The closing tag must belong to the opening one: "<b>a</b> and <b>c</b>" is not one wrapper.
function wrapsWhole(inner, tag) {
	const re = new RegExp(`<(/?)${tag}(?=[\\s>])[^>]*>`, "gi")
	let depth = 0
	for (let m = re.exec(inner); m; m = re.exec(inner)) {
		depth += m[1] ? -1 : 1
		if (depth < 0) return false
	}
	return depth === 0
}

// Splits "<b><i>text</i></b>" into the text styles and what they wrap.
function peelWrappers(html) {
	const flags = {}
	let inner = html
	for (;;) {
		const m = /^<(b|strong|i|em|u|s|strike|del)>([\s\S]*)<\/\1>$/i.exec(inner)
		if (!m || !wrapsWhole(m[2], m[1])) return { flags, inner }
		flags[WRAPPER_KEYS[m[1].toLowerCase()]] = true
		inner = m[2]
	}
}

const RE_PX = /^(\d+(?:\.\d+)?)px$/i

// One CSS declaration as a style key + value, or null when the model has no equivalent.
function styleFromDeclaration(property, value) {
	if (/!important/i.test(value)) return null
	if (property === "text-align") return ["al", value.toLowerCase()]
	if (property === "vertical-align") return ["va", value.toLowerCase()]
	if (property === "color") return ["fg", value]
	if (property === "background-color" || property === "background") return ["bg", value]
	if (property === "white-space") return value.toLowerCase() === "nowrap" ? ["wrap", false] : null
	if (property === "font-size") return RE_PX.test(value) ? ["fs", Number(RE_PX.exec(value)[1])] : null
	return null
}

// Splits a style attribute into the styles the sheet can edit and the declarations it keeps as they are.
function splitStyleText(styleText) {
	const s = {}
	const rest = []
	for (const part of String(styleText || "").split(/;(?![^(]*\))/)) {
		const declaration = part.trim()
		if (!declaration) continue
		const colon = declaration.indexOf(":")
		const entry = colon > 0 ? styleFromDeclaration(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim()) : null
		const value = entry ? cleanStyleValue(entry[0], entry[1]) : undefined
		if (value === undefined) rest.push(declaration)
		else s[entry[0]] = value
	}
	return { s, rest: rest.join(";") }
}

const sameText = (a, b) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim()

/*
 * Builds the Cell for one <td> / <th> of an existing table. parts:
 *   html       the cell's innerHTML                      text       its text with line breaks as "\n"; best left
 *   formula    data-formula attribute or null                       out: it is then derived exactly from html
 *   fmtAttr    data-fmt attribute or null                rawAttr    data-raw attribute or null
 *   styleText  the style attribute                       className  the class attribute
 * Decisions: a formula wins over the shown text; outer <b> / <i> / <u> / <s> wrappers become text styles;
 * content with any other markup stays as html (and its text as raw); alignment, colours, pixel font size
 * and nowrap from the style attribute become cell styles, the remaining declarations and the class are kept
 * verbatim in attrs. data-fmt / data-raw are only trusted while they still match the text that is shown, so
 * a cell that was retyped in the article editor is read as plain text.
 */
export function cellFromParts(parts) {
	const { flags, inner } = peelWrappers(String(parts.html ?? ""))
	const rich = /<(?!br\s*\/?>)/i.test(inner)
	const text = String(parts.text ?? htmlToText(inner)).replace(/\r\n?/g, "\n").replace(/\n+$/, "")
	const style = splitStyleText(parts.styleText)
	const s = { ...style.s, ...flags }
	const attrs = {}
	if (style.rest) attrs.style = style.rest
	const className = String(parts.className || "").trim()
	if (className) attrs.class = className

	let fmt = parseFmtAttr(parts.fmtAttr)
	let raw
	const formula = isFormula(parts.formula)
	if (formula) raw = parts.formula
	else if (typeof parts.rawAttr === "string" && !isFormula(parts.rawAttr) && sameText(literalDisplay(parts.rawAttr, fmt), text)) raw = parts.rawAttr
	else {
		raw = rawFromDisplay(text, fmt)
		if (raw === null) {
			raw = text
			fmt = null
		}
	}
	return {
		raw,
		html: rich && !formula ? inner : null,
		s: Object.keys(s).length ? s : EMPTY_STYLE,
		fmt,
		attrs: Object.keys(attrs).length ? attrs : null,
	}
}

/*
 * The inverse of sheetToTableParts: a Sheet from the cells of an existing <table>.
 *   table = { rows: [[part]], headerRows, className, colPercents }
 *   rows         every <tr> in document order; part = the cellFromParts input plus { colSpan, rowSpan }
 *   headerRows   truthy when the first row sits in <thead> (further <thead> rows become body rows)
 *   className    the table's class: gives sheet.style for tables made by this editor
 *   colPercents  widths read from <colgroup>, see colWidthsFromPercents
 * Cells are laid out like a browser does (spans reserve their slots), short rows are padded with empty cells,
 * spans are cut where they would overlap, leave the table or cross from the header into the body, and
 * anything beyond MAX_ROWS x MAX_COLS is dropped.
 */
export function sheetFromTableParts(table) {
	const source = table.rows || []
	const headerRows = table.headerRows && source.length ? 1 : 0
	const taken = source.map(() => [])
	const placed = []
	let cols = 0
	source.forEach((row, r) => {
		const lastRow = r < headerRows ? headerRows - 1 : source.length - 1
		let c = 0
		for (const part of row) {
			while (taken[r][c]) c++
			if (c >= MAX_COLS) break
			let cs = clampInt(part.colSpan || 1, 1, MAX_COLS - c)
			for (let j = c + 1; j < c + cs; j++) if (taken[r][j]) cs = j - c
			const rs = clampInt(part.rowSpan || 1, 1, lastRow - r + 1)
			for (let i = r; i < r + rs; i++) for (let j = c; j < c + cs; j++) taken[i][j] = true
			placed.push({ r, c, rs, cs, part })
			cols = Math.max(cols, c + cs)
			c += cs
		}
	})
	const sheet = createSheet(source.length, cols, { headerRows, style: parseTableClassName(table.className) || undefined })
	const cells = sheet.cells.map((row) => row.slice())
	const merges = []
	for (const { r, c, rs, cs, part } of placed) {
		if (r >= sheet.rows) continue
		cells[r][c] = cellFromParts(part)
		const merge = { r, c, rs: Math.min(rs, sheet.rows - r), cs }
		if (merge.rs * merge.cs > 1) merges.push(merge)
	}
	const colWidths = table.colPercents ? colWidthsFromPercents(table.colPercents, sheet.cols) : sheet.colWidths
	return { ...sheet, cells, merges, colWidths }
}
