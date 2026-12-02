/*
 * Spreadsheet formula engine for the blog admin table editor.
 * Pure JavaScript: no DOM, no imports. Runs in the browser bundle and under plain Node.
 *
 * All row / column indexes are 0-based (r = 0, c = 0 is cell A1).
 *
 * ADDRESSING
 *   colToName(c) -> "A" | "AA" …            nameToCol("AA") -> 26 (-1 when invalid)
 *   cellName(r, c) -> "B3"                  parseCellName("$B$3") -> { r, c, absRow, absCol } | null
 *
 * CELL INPUT (what the user typed, the "raw" string)
 *   isFormula(raw) -> boolean               a string starting with "=" and longer than 1 char
 *   parseLiteral(raw) -> { type, value, hint, decimals }
 *       type: "empty" | "number" | "boolean" | "text" | "formula"
 *       value: null | number | boolean | string (text without the leading apostrophe; the raw formula)
 *       hint: null | "number" | "indian" | "inr" | "usd" | "eur" | "gbp" | "percent"  (how the number was typed)
 *       decimals: digits typed after the decimal point
 *     Numbers: 1234.5, 1,234,567.50, 12,34,567.50, ₹/Rs/Rs./$/€/£ prefixes, 12.5% (-> 0.125), -5, (1,200).
 *     Deliberately text: anything date-like or ambiguous ("31 Dec", "1/2", "2022-23", "GSTR-1", "194C"),
 *     "+91…", "1e3", "1.", integers with leading zeros ("0401"), more than 15 digits, and anything after "'".
 *   inferFormat(raw) -> fmt | null          format matching the typed literal ("₹1,200" -> { type: "inr", decimals: 0 });
 *                                           { type: "date" } for formulas whose outermost call returns a date.
 *   valueToRaw(value) -> raw                input that reproduces a computed value ("paste values"): numbers in
 *                                           general notation, text prefixed with "'" when it would not stay text.
 *
 * FORMATTING
 *   fmt = null | { type, decimals? }        type: "general" | "fixed" | "number" | "indian" | "inr" | "usd" | "eur"
 *                                                 | "gbp" | "percent" | "date" | "text"
 *   formatValue(value, fmt) -> string       value: number | string | boolean | null, or a valueAt() result.
 *       general  up to 15 significant digits / 10 decimals, no grouping        1234.5
 *       fixed    fixed decimals without grouping, default 2 decimals          1234.50
 *       number   Western grouping, default 2 decimals                          1,234.50
 *       indian   lakh / crore grouping, default 2 decimals                     12,34,567.50
 *       inr/usd/eur/gbp   symbol + grouping (inr uses Indian grouping)         ₹12,34,567.50   -$1,234.50
 *       percent  value x 100; decimals omitted = up to 2, trailing zeros cut   12.5%
 *       date     Excel serial number as dd-mm-yyyy                             02-12-2026
 *     Text is returned unchanged, booleans as TRUE / FALSE, null as "", errors as their code.
 *
 * CALCULATION
 *   createCalc({ rows, cols, getRaw(r, c), now? }) -> calc
 *       calc.valueAt(r, c) -> { v, err }    v: number | string | boolean | null, err: null | "#DIV/0!" | …
 *       calc.displayAt(r, c, fmt?) -> string  formatValue(value, fmt). With fmt omitted (null / undefined): typed
 *                                           content is shown exactly as written, formulas use inferFormat(raw).
 *     A calc is an immutable snapshot: values are computed lazily and memoised. After any edit create a new
 *     calc (cheap: parsed formulas are cached module-wide). Cells outside the sheet evaluate as empty.
 *     `now` (a Date) pins TODAY() / NOW(), mainly for tests.
 *   ERRORS  { DIV0, VALUE, REF, NAME, NUM, NA, CYCLE, ERROR } -> the error code strings
 *   describeError(code) -> short human explanation ("" for unknown codes)
 *     Formulas follow Excel: precedence comparison < & < + - < * / < ^ < unary minus < %, so -2^2 = 4 and
 *     2^3^2 = 64; empty cells act as 0 or ""; numeric text coerces in arithmetic; aggregates skip text and
 *     booleans that come from cells but coerce direct arguments; a formula that yields an empty cell shows 0.
 *     #CYCLE! marks a circular reference (IFERROR cannot hide it); #ERROR! a formula that cannot be read,
 *     including a wrong number of arguments. valueAt().v is the unrounded double: always show it through
 *     displayAt / formatValue, which hide binary noise (0.1 + 0.2 -> 0.3).
 *
 * REFERENCE REWRITING (token based: string literals are never touched; non-formulas are returned unchanged)
 *   shiftFormula(raw, dRow, dCol) -> raw    copy / paste / fill: relative parts move, $ parts stay,
 *                                           references pushed above row 1 or left of column A become #REF!
 *   adjustFormula(raw, { type, at, count }) -> raw
 *       type: "insertRows" | "deleteRows" | "insertCols" | "deleteCols"; `at` is the 0-based index where rows /
 *       columns are inserted before, or the first one deleted. Ranges grow / shrink like Excel; a fully
 *       deleted reference becomes #REF!. $ markers are kept and do not block the adjustment.
 *       With extend: true an insert also grows ranges that END right before `at` (a total directly under
 *       its column keeps adding up rows inserted just above it); a one-row range across several columns
 *       (or a one-column range across several rows, for insertCols) is never extended.
 *   moveFormula(raw, { r1, c1, r2, c2 }, dRow, dCol) -> raw
 *       cut / paste of a block of cells: references that lie entirely inside the block follow it (with or
 *       without $), every other reference stays as written.
 *
 * EDITOR SUPPORT
 *   extractRefs(raw) -> [{ r1, c1, r2, c2, start, end }]   referenced cells / ranges with their position in raw
 *   listFunctions() -> [{ name, signature, description }]  sorted by name
 *   formulaContext(raw, caret?) -> { word, fn, refSlot } | null   autocomplete word, enclosing function and
 *                                           argument index, and where a clicked cell reference should go
 */

export const ERRORS = Object.freeze({
	DIV0: "#DIV/0!",
	VALUE: "#VALUE!",
	REF: "#REF!",
	NAME: "#NAME?",
	NUM: "#NUM!",
	NA: "#N/A",
	CYCLE: "#CYCLE!",
	ERROR: "#ERROR!",
})

const ERROR_TEXT = {
	[ERRORS.DIV0]: "Division by zero",
	[ERRORS.VALUE]: "Wrong type of value, e.g. text where a number is needed",
	[ERRORS.REF]: "The formula refers to a cell that no longer exists",
	[ERRORS.NAME]: "Unknown function or name",
	[ERRORS.NUM]: "Invalid or out-of-range number",
	[ERRORS.NA]: "No matching value was found",
	[ERRORS.CYCLE]: "Circular reference: the formula depends on its own cell",
	[ERRORS.ERROR]: "The formula could not be read. Check brackets, commas and quotes",
}

export const describeError = (code) => ERROR_TEXT[code] || ""

// Error values travel through the evaluator as these singletons (and are thrown inside functions).
class Err {
	constructor(code) {
		this.code = code
	}
}
const E = {}
for (const key of Object.keys(ERRORS)) E[key] = new Err(ERRORS[key])
const ERR_BY_CODE = new Map(Object.values(E).map((e) => [e.code, e]))

const MAX_ROW = 9999998
const MAX_COL = 18277 // "ZZZ"
const MAX_FORMULA_LENGTH = 8192
const MAX_DEPTH = 96

// ---------------------------------------------------------------------------
// Addressing
// ---------------------------------------------------------------------------

export function colToName(c) {
	if (!Number.isInteger(c) || c < 0) return ""
	let name = ""
	for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
	return name
}

export function nameToCol(name) {
	const s = String(name ?? "")
	if (!/^[A-Za-z]+$/.test(s)) return -1
	let n = 0
	for (const ch of s.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64
	return n - 1
}

export const cellName = (r, c) => colToName(c) + (r + 1)

export function parseCellName(name) {
	const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})$/.exec(String(name ?? "").trim())
	if (!m) return null
	return { r: Number(m[4]) - 1, c: nameToCol(m[2]), absRow: m[3] === "$", absCol: m[1] === "$" }
}

export const isFormula = (raw) => typeof raw === "string" && raw.length > 1 && raw[0] === "="

// ---------------------------------------------------------------------------
// Decimal-safe number helpers
// ---------------------------------------------------------------------------

// Doubles carry ~15.95 significant digits; like Excel, treat 15 as the truth to hide binary noise.
const sig15 = (n) => Number(n.toPrecision(15))

// n * 10^d computed on the decimal representation, so 1.005 -> 100.5 exactly.
function shiftDec(n, d) {
	const [mantissa, exp = "0"] = String(n).split("e")
	return Number(mantissa + "e" + (Number(exp) + d))
}

// Round to d decimals (d may be negative). mode: "half" = away from zero on .5, "up" = away from zero,
// "down" = toward zero.
function roundDec(n, d, mode = "half") {
	// Beyond 15 decimals there is nothing left to round.
	if (!Number.isFinite(n) || n === 0 || d > 15) return n
	const shifted = shiftDec(Math.abs(sig15(n)), d)
	const whole = mode === "half" ? Math.round(shifted) : mode === "up" ? Math.ceil(shifted) : Math.floor(shifted)
	const out = shiftDec(whole, -d)
	return n < 0 ? 0 - out : out
}

// ---------------------------------------------------------------------------
// Literal parsing
// ---------------------------------------------------------------------------

// "Rs" needs a dot or a space after it, so codes such as "RS232" stay text.
const RE_CURRENCY = /^(₹|rs\.|rs(?=\s)|\$|€|£)\s*/i
const CURRENCY_HINT = { "₹": "inr", rs: "inr", "rs.": "inr", $: "usd", "€": "eur", "£": "gbp" }
const RE_WESTERN = /^\d{1,3}(?:,\d{3})+(?:\.(\d+))?$/
const RE_INDIAN = /^\d{1,2}(?:,\d{2})*,\d{3}(?:\.(\d+))?$/
const RE_PLAIN = /^\d*(?:\.(\d+))?$/
const RE_LOOSE = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

/*
 * Reads a number the way a person writes it. strict = what may be auto-converted when typed into a cell;
 * loose (strict = false) = what text may be coerced to inside a formula ("0012" + 1, VALUE("1e3")).
 * Returns { value, hint, decimals } or null.
 */
function parseNumber(text, strict) {
	let s = text.trim()
	let negative = false
	const accounting = /^\((.+)\)$/.exec(s)
	if (accounting) {
		negative = true
		s = accounting[1].trim()
	} else if (s[0] === "-") {
		negative = true
		s = s.slice(1)
	} else if (!strict && s[0] === "+") s = s.slice(1)

	let hint = null
	const currency = RE_CURRENCY.exec(s)
	if (currency) {
		hint = CURRENCY_HINT[currency[1].toLowerCase()]
		s = s.slice(currency[0].length)
		if (!negative && s[0] === "-") {
			negative = true
			s = s.slice(1)
		}
	}
	if (s.endsWith("%")) {
		if (hint) return null
		hint = "percent"
		s = s.slice(0, -1)
		if (!strict) s = s.trimEnd()
	}
	if (!/\d/.test(s)) return null

	let m
	let grouping = null
	if ((m = RE_WESTERN.exec(s))) grouping = "number"
	else if ((m = RE_INDIAN.exec(s))) grouping = "indian"
	else if (!(m = RE_PLAIN.exec(s))) {
		if (strict || !RE_LOOSE.test(s)) return null
	}
	if (strict) {
		// Codes such as "0401" and long identifiers must survive as typed.
		if (/^0[\d,]/.test(s)) return null
		if (s.replace(/[.,]/g, "").replace(/^0+/, "").length > 15) return null
	}
	let value = Number(s.replace(/,/g, ""))
	if (!Number.isFinite(value)) return null
	if (hint === "percent") value = shiftDec(value, -2)
	if (negative && value !== 0) value = -value
	return { value, hint: hint || grouping, decimals: m && m[1] ? m[1].length : 0 }
}

export function parseLiteral(raw) {
	const text = raw === null || raw === undefined ? "" : String(raw)
	const result = (type, value, hint = null, decimals = 0) => ({ type, value, hint, decimals })
	if (text === "") return result("empty", null)
	if (text[0] === "'") return result("text", text.slice(1))
	if (isFormula(text)) return result("formula", text)
	const upper = text.trim().toUpperCase()
	if (upper === "TRUE" || upper === "FALSE") return result("boolean", upper === "TRUE")
	const n = parseNumber(text, true)
	return n ? result("number", n.value, n.hint, n.decimals) : result("text", text)
}

const DATE_FUNCTIONS = new Set(["TODAY", "NOW", "DATE", "DATEVALUE", "EDATE", "EOMONTH"])

export function inferFormat(raw) {
	const lit = parseLiteral(raw)
	if (lit.type === "formula") {
		const parsed = parseCached(lit.value)
		return parsed && parsed.ast.t === "call" && DATE_FUNCTIONS.has(parsed.ast.name) ? { type: "date" } : null
	}
	return lit.type === "number" && lit.hint ? { type: lit.hint, decimals: lit.decimals } : null
}

// ---------------------------------------------------------------------------
// Number formatting
// ---------------------------------------------------------------------------

const CURRENCY_FORMATS = {
	inr: { symbol: "₹", indian: true },
	usd: { symbol: "$", indian: false },
	eur: { symbol: "€", indian: false },
	gbp: { symbol: "£", indian: false },
}
const MAX_DECIMALS = 10
const TEXT_DECIMALS = 24
const DEFAULT_DATE_PATTERN = "dd-mm-yyyy"

function groupDigits(digits, indian) {
	if (!indian) return digits.replace(/\B(?=(\d{3})+$)/g, ",")
	if (digits.length <= 3) return digits
	return digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ",") + "," + digits.slice(-3)
}

// maxDecimals caps the decimals shown in a cell; text conversion (&, CONCAT, LEN…) keeps all 15 digits.
function formatGeneral(n, maxDecimals = MAX_DECIMALS) {
	if (!Number.isFinite(n)) return ERRORS.NUM
	const v = sig15(n)
	if (v === 0) return "0"
	const abs = Math.abs(v)
	if (abs >= 1e15 || abs < 1e-9) {
		const [mantissa, exp] = abs.toExponential(5).split("e")
		const e = Number(exp)
		return (v < 0 ? "-" : "") + String(Number(mantissa)) + "E" + (e < 0 ? "-" : "+") + String(Math.abs(e)).padStart(2, "0")
	}
	// Never print more digits than a double can hold.
	const decimals = Math.max(0, Math.min(maxDecimals, 14 - Math.floor(Math.log10(abs))))
	const text = roundDec(abs, decimals).toFixed(decimals)
	const trimmed = decimals ? text.replace(/\.?0+$/, "") : text
	return (v < 0 && Number(trimmed) !== 0 ? "-" : "") + trimmed
}

// Fixed decimals with optional grouping; prefix sits between the minus sign and the digits.
function formatFixed(n, decimals, { grouped = true, indian = false, prefix = "", suffix = "" } = {}) {
	const abs = roundDec(Math.abs(n), decimals)
	if (abs >= 1e21) return formatGeneral(n)
	const [whole, fraction] = abs.toFixed(decimals).split(".")
	const digits = grouped ? groupDigits(whole, indian) : whole
	return (n < 0 && abs !== 0 ? "-" : "") + prefix + digits + (fraction ? "." + fraction : "") + suffix
}

function clampDecimals(d, fallback) {
	const n = Number(d)
	if (d === null || d === undefined || !Number.isFinite(n)) return fallback
	return Math.max(0, Math.min(MAX_DECIMALS, Math.trunc(n)))
}

export function formatValue(value, fmt) {
	let v = value
	if (v !== null && typeof v === "object") v = v.err ?? v.v
	if (v === null || v === undefined) return ""
	if (typeof v === "boolean") return v ? "TRUE" : "FALSE"
	if (typeof v !== "number") return String(v)
	if (!Number.isFinite(v)) return ERRORS.NUM

	const type = (fmt && fmt.type) || "general"
	const decimals = clampDecimals(fmt && fmt.decimals, 2)
	if (type === "fixed") return formatFixed(v, decimals, { grouped: false })
	if (type === "number") return formatFixed(v, decimals)
	if (type === "indian") return formatFixed(v, decimals, { indian: true })
	if (CURRENCY_FORMATS[type]) {
		const { symbol, indian } = CURRENCY_FORMATS[type]
		return formatFixed(v, decimals, { indian, prefix: symbol })
	}
	if (type === "percent") {
		const pct = shiftDec(sig15(v), 2)
		const fixed = clampDecimals(fmt.decimals, null)
		if (fixed !== null) return formatFixed(pct, fixed, { grouped: false, suffix: "%" })
		return formatFixed(pct, 2, { grouped: false }).replace(/\.?0+$/, "") + "%"
	}
	if (type === "date") {
		try {
			return formatDate(v, DEFAULT_DATE_PATTERN)
		} catch {
			return formatGeneral(v)
		}
	}
	return formatGeneral(v)
}

// The cell input that reproduces a computed value, for "paste values" or freezing a formula. Text that
// would otherwise be read as a number, boolean or formula gets the apostrophe prefix.
export function valueToRaw(value) {
	let v = value
	if (v !== null && typeof v === "object") v = v.err ?? v.v
	if (v === null || v === undefined || v === "") return ""
	if (typeof v === "boolean") return v ? "TRUE" : "FALSE"
	if (typeof v === "number") return formatGeneral(v, TEXT_DECIMALS)
	const text = String(v)
	const lit = parseLiteral(text)
	return lit.type === "text" && lit.value === text ? text : "'" + text
}

// ---------------------------------------------------------------------------
// Dates (Excel 1900 serial numbers, including Excel's fictitious 29 Feb 1900 = serial 60)
// ---------------------------------------------------------------------------

const DAY_MS = 86400000
const EPOCH_OFFSET = 25569 // serial number of 1970-01-01
const MAX_SERIAL = 2958465 // 9999-12-31
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

function ymdToSerial(y, m, d) {
	const days = Math.round(Date.UTC(y, m - 1, d) / DAY_MS) + EPOCH_OFFSET
	const serial = days < 61 ? days - 1 : days
	if (!(serial >= 0 && serial <= MAX_SERIAL)) throw E.NUM
	return serial
}

function serialToYmd(serial) {
	const s = Math.floor(serial)
	if (!(s >= 0 && s <= MAX_SERIAL)) throw E.NUM
	if (s === 60) return { y: 1900, m: 2, d: 29 }
	if (s === 0) return { y: 1900, m: 1, d: 0 }
	const date = new Date((s - EPOCH_OFFSET + (s < 60 ? 1 : 0)) * DAY_MS)
	return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() }
}

const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()

// Excel counts serial 1 (1 Jan 1900) as a Sunday.
const weekdayIndex = (serial) => (((Math.floor(serial) - 1) % 7) + 7) % 7

const pad2 = (n) => String(n).padStart(2, "0")

function formatDate(serial, pattern) {
	const { y, m, d } = serialToYmd(serial)
	const weekday = WEEKDAYS[weekdayIndex(serial)]
	return pattern.replace(/"([^"]*)"|\\(.)|y+|m+|d+/gi, (token, quoted, escaped) => {
		if (quoted !== undefined) return quoted
		if (escaped !== undefined) return escaped
		const kind = token[0].toLowerCase()
		const n = token.length
		if (kind === "y") return n > 2 ? String(y) : pad2(y % 100)
		if (kind === "m") return n > 3 ? MONTHS[m - 1] : n === 3 ? MONTHS[m - 1].slice(0, 3) : n === 2 ? pad2(m) : String(m)
		return n > 3 ? weekday : n === 3 ? weekday.slice(0, 3) : n === 2 ? pad2(d) : String(d)
	})
}

function monthFromName(name) {
	const key = name.toLowerCase()
	if (key.length < 3) return 0
	return MONTHS.findIndex((month) => month.toLowerCase() === key || month.slice(0, 3).toLowerCase() === key) + 1
}

// Understands 2024-03-15, 15/03/2024, 15-03-2024, 15 Mar 2024, 15-March-2024 and March 15, 2024.
function parseDateText(text) {
	const s = text.trim()
	let y, m, d, match
	if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, m, d] = [match[1], match[2], match[3]].map(Number)
	else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) [d, m, y] = [match[1], match[2], match[3]].map(Number)
	else if ((match = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ ,-]+(\d{4})$/.exec(s))) [d, m, y] = [Number(match[1]), monthFromName(match[2]), Number(match[3])]
	else if ((match = /^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/.exec(s))) [m, d, y] = [monthFromName(match[1]), Number(match[2]), Number(match[3])]
	else return null
	if (y < 1900 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null
	return ymdToSerial(y, m, d)
}

// ---------------------------------------------------------------------------
// TEXT() number patterns
// ---------------------------------------------------------------------------

function splitSections(pattern) {
	const sections = [""]
	let quoted = false
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern[i]
		if (ch === '"') quoted = !quoted
		if (ch === ";" && !quoted) sections.push("")
		else sections[sections.length - 1] += ch
		if (ch === "\\" && !quoted && i + 1 < pattern.length) sections[sections.length - 1] += pattern[++i]
	}
	return sections
}

// Supports 0 # , . % placeholders, literal prefixes / suffixes, "quoted text", positive;negative;zero
// sections and the Indian grouping pattern "#,##,##0".
function formatPattern(n, pattern) {
	const sections = splitSections(pattern)
	let section = sections[0]
	let showMinus = n < 0
	if (n < 0 && sections.length > 1) {
		section = sections[1]
		showMinus = false
	} else if (n === 0 && sections.length > 2) section = sections[2]

	let prefix = ""
	let suffix = ""
	let core = ""
	let percent = false
	const literal = (s) => {
		if (core) suffix += s
		else prefix += s
	}
	for (let i = 0; i < section.length; i++) {
		const ch = section[i]
		if (ch === '"') {
			const close = section.indexOf('"', i + 1)
			const end = close < 0 ? section.length : close
			literal(section.slice(i + 1, end))
			i = end
		} else if (ch === "\\") literal(section[++i] || "")
		else if ("0#.,".includes(ch)) core += ch
		else {
			if (ch === "%") percent = true
			literal(ch)
		}
	}
	if (!core) return prefix + suffix

	const dot = core.indexOf(".")
	const intPattern = dot < 0 ? core : core.slice(0, dot)
	const decPattern = dot < 0 ? "" : core.slice(dot + 1).replace(/[.,]/g, "")
	const minInt = intPattern.split("0").length - 1
	const maxDec = Math.min(decPattern.length, 15)
	const minDec = decPattern.lastIndexOf("0") + 1

	const abs = roundDec(percent ? shiftDec(sig15(Math.abs(n)), 2) : Math.abs(n), maxDec)
	if (abs >= 1e21) return formatGeneral(n)
	let [whole, fraction = ""] = abs.toFixed(maxDec).split(".")
	while (fraction.length > minDec && fraction.endsWith("0")) fraction = fraction.slice(0, -1)
	if (whole === "0" && minInt === 0) whole = ""
	whole = whole.padStart(minInt, "0")
	if (intPattern.includes(",")) whole = groupDigits(whole, /,##,/.test(intPattern))
	const minus = showMinus && abs !== 0 ? "-" : ""
	return minus + prefix + whole + (fraction ? "." + fraction : "") + suffix
}

const isDatePattern = (pattern) => {
	const bare = pattern.replace(/"[^"]*"|\\./g, "")
	return /[ymd]/i.test(bare) && !/[0#]/.test(bare)
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

const RE_REF = /(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})(?![A-Za-z0-9_.(])/y
const RE_NUM = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
const RE_IDENT = /[A-Za-z_][A-Za-z0-9_.]*/y
const RE_ERROR = /#(?:DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|CYCLE!|ERROR!)/iy
const RE_OP = /<>|<=|>=|[-+*/^&=<>%(),:]/y
const RE_SPACE = /\s+/y

function matchAt(re, text, index) {
	re.lastIndex = index
	return re.exec(text)
}

/*
 * Splits a formula into tokens { t, v, s, e } where s / e are offsets into raw (so rewriting can splice the
 * original text). t: "num" | "str" | "ref" | "id" | "err" | "op". ok is false when the text cannot be fully
 * tokenized (unterminated string, stray character); the tokens before that point are still returned.
 */
function tokenize(raw) {
	const tokens = []
	const length = raw.length
	let i = 1
	while (i < length) {
		let m
		if ((m = matchAt(RE_SPACE, raw, i))) {
			i += m[0].length
			continue
		}
		const start = i
		if (raw[i] === '"') {
			let value = ""
			let from = i + 1
			let end = -1
			while (end < 0) {
				const quote = raw.indexOf('"', from)
				if (quote < 0) return { tokens, ok: false }
				value += raw.slice(from, quote)
				if (raw[quote + 1] === '"') {
					value += '"'
					from = quote + 2
				} else end = quote + 1
			}
			tokens.push({ t: "str", v: value, s: start, e: end })
			i = end
			continue
		}
		let token
		if ((m = matchAt(RE_REF, raw, i))) {
			const ref = { r: Number(m[4]) - 1, c: nameToCol(m[2]), absRow: m[3] === "$", absCol: m[1] === "$" }
			token = { t: "ref", v: ref }
		} else if ((m = matchAt(RE_NUM, raw, i))) token = { t: "num", v: Number(m[0]) }
		else if ((m = matchAt(RE_IDENT, raw, i))) token = { t: "id", v: m[0].toUpperCase() }
		else if ((m = matchAt(RE_ERROR, raw, i))) token = { t: "err", v: ERR_BY_CODE.get(m[0].toUpperCase()) }
		else if ((m = matchAt(RE_OP, raw, i))) token = { t: "op", v: m[0] }
		else return { tokens, ok: false }
		i += m[0].length
		token.s = start
		token.e = i
		tokens.push(token)
	}
	return { tokens, ok: true }
}

const isRangeAt = (tokens, i) =>
	tokens[i].t === "ref" && tokens[i + 1] !== undefined && tokens[i + 1].t === "op" && tokens[i + 1].v === ":" && tokens[i + 2] !== undefined && tokens[i + 2].t === "ref"

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/*
 * Precedence, loosest to tightest (Excel's): comparison, &, + -, * /, ^, unary -/+, postfix %.
 * As in Excel, unary minus binds tighter than ^ (-2^2 = 4) and ^ associates to the left (2^3^2 = 64).
 */
const SYNTAX = Symbol("syntax")
const EMPTY_ARG = { t: "empty" }
const BINARY_LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]]

// Returns { ast, deps } (deps: every referenced range as [r1, c1, r2, c2]) or null for invalid syntax.
function parseFormula(raw) {
	if (raw.length > MAX_FORMULA_LENGTH) return null
	const { tokens, ok } = tokenize(raw)
	if (!ok || tokens.length === 0) return null
	const deps = []
	let i = 0
	let depth = 0

	const isOp = (v) => i < tokens.length && tokens[i].t === "op" && tokens[i].v === v
	const fail = () => {
		throw SYNTAX
	}
	const enter = () => {
		if (++depth > MAX_DEPTH) fail()
	}

	function binary(level) {
		if (level === BINARY_LEVELS.length) return unary()
		const ops = BINARY_LEVELS[level]
		let left = binary(level + 1)
		while (i < tokens.length && tokens[i].t === "op" && ops.includes(tokens[i].v)) {
			const op = tokens[i++].v
			left = { t: "bin", op, l: left, r: binary(level + 1) }
		}
		return left
	}

	function expr() {
		enter()
		const node = binary(0)
		depth--
		return node
	}

	function unary() {
		if (isOp("-") || isOp("+")) {
			const negate = tokens[i++].v === "-"
			enter()
			const operand = unary()
			depth--
			// Unary plus is a no-op in Excel: it does not even coerce text.
			return negate ? { t: "neg", x: operand } : operand
		}
		let node = primary()
		while (isOp("%")) {
			i++
			node = { t: "pct", x: node }
		}
		return node
	}

	function call(name) {
		const args = []
		if (isOp(")")) i++
		else {
			for (;;) {
				args.push(isOp(",") || isOp(")") ? EMPTY_ARG : expr())
				if (isOp(",")) i++
				else if (isOp(")")) {
					i++
					break
				} else fail()
			}
		}
		const f = FUNCTIONS[name]
		// Excel refuses to accept a formula with the wrong number of arguments.
		if (f && (args.length < f.min || args.length > f.max)) fail()
		return { t: "call", name, f, args }
	}

	function primary() {
		if (i >= tokens.length) fail()
		const token = tokens[i]
		if (token.t === "ref") {
			const a = token.v
			if (isRangeAt(tokens, i)) {
				const b = tokens[i + 2].v
				i += 3
				const node = { t: "range", r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) }
				deps.push([node.r1, node.c1, node.r2, node.c2])
				return node
			}
			i++
			deps.push([a.r, a.c, a.r, a.c])
			return { t: "ref", r: a.r, c: a.c }
		}
		i++
		if (token.t === "num" || token.t === "str" || token.t === "err") return { t: "lit", v: token.v }
		if (token.t === "id") {
			if (isOp("(")) {
				i++
				return call(token.v)
			}
			if (token.v === "TRUE") return { t: "lit", v: true }
			if (token.v === "FALSE") return { t: "lit", v: false }
			return { t: "lit", v: E.NAME }
		}
		if (token.v === "(") {
			const node = expr()
			if (!isOp(")")) fail()
			i++
			return node
		}
		return fail()
	}

	try {
		const ast = expr()
		return i === tokens.length ? { ast, deps } : null
	} catch (error) {
		if (error === SYNTAX) return null
		throw error
	}
}

const PARSE_CACHE_LIMIT = 4000
const parseCache = new Map()

function parseCached(raw) {
	let parsed = parseCache.get(raw)
	if (parsed === undefined) {
		if (parseCache.size >= PARSE_CACHE_LIMIT) parseCache.clear()
		parsed = parseFormula(raw)
		parseCache.set(raw, parsed)
	}
	return parsed
}

// ---------------------------------------------------------------------------
// Values and coercion
// ---------------------------------------------------------------------------

// A reference to a rectangle of cells. Cells beyond the sheet are empty: h / w are the logical size,
// ih / iw the part that lies inside the sheet (the only part worth visiting).
class RangeVal {
	constructor(ctx, r1, c1, r2, c2) {
		this.ctx = ctx
		this.r1 = r1
		this.c1 = c1
		this.h = r2 - r1 + 1
		this.w = c2 - c1 + 1
		this.ih = Math.max(0, Math.min(this.h, ctx.rows - r1))
		this.iw = Math.max(0, Math.min(this.w, ctx.cols - c1))
	}

	get single() {
		return this.h === 1 && this.w === 1
	}

	get(i, j) {
		return this.ctx.cell(this.r1 + i, this.c1 + j)
	}

	scalar() {
		if (!this.single) throw E.VALUE
		return this.get(0, 0)
	}

	// Visits the in-sheet cells row by row. A circular reference always aborts, even for functions that
	// otherwise skip errors, so a cycle can never be masked.
	each(visit) {
		for (let i = 0; i < this.ih; i++) {
			for (let j = 0; j < this.iw; j++) {
				const v = this.get(i, j)
				if (v === E.CYCLE) throw v
				visit(v, i, j)
			}
		}
	}

	sub(i, j, h, w) {
		return new RangeVal(this.ctx, this.r1 + i, this.c1 + j, this.r1 + i + h - 1, this.c1 + j + w - 1)
	}
}

function toNum(v) {
	if (typeof v === "number") return v
	if (v === null) return 0
	if (typeof v === "boolean") return v ? 1 : 0
	const n = parseNumber(v, false)
	return n ? n.value : E.VALUE
}

function toText(v) {
	if (typeof v === "string") return v
	if (v === null) return ""
	if (typeof v === "boolean") return v ? "TRUE" : "FALSE"
	return formatGeneral(v, TEXT_DECIMALS)
}

function toBool(v) {
	if (typeof v === "boolean") return v
	if (v === null) return false
	if (typeof v === "number") return v !== 0
	const upper = v.trim().toUpperCase()
	if (upper === "TRUE") return true
	if (upper === "FALSE") return false
	return E.VALUE
}

const TYPE_RANK = { number: 0, string: 1, boolean: 2 }

// An empty operand takes the "zero" of the other operand's type.
const blankLike = (other) => (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0)

// Excel ordering: numbers < text < booleans; text compares case-insensitively.
function compare(a, b) {
	if (a === null) a = blankLike(b)
	if (b === null) b = blankLike(a)
	const ra = TYPE_RANK[typeof a]
	const rb = TYPE_RANK[typeof b]
	if (ra !== rb) return ra < rb ? -1 : 1
	if (ra === 0) {
		a = sig15(a)
		b = sig15(b)
	} else if (ra === 1) {
		a = a.toLowerCase()
		b = b.toLowerCase()
	}
	return a < b ? -1 : a > b ? 1 : 0
}

function power(x, y) {
	if (x === 0 && y === 0) return E.NUM
	if (x === 0 && y < 0) return E.DIV0
	const result = Math.pow(x, y)
	return Number.isFinite(result) ? result : E.NUM
}

function arithmetic(op, a, b) {
	const x = toNum(a)
	if (x instanceof Err) return x
	const y = toNum(b)
	if (y instanceof Err) return y
	let result
	if (op === "+" || op === "-") {
		result = op === "+" ? x + y : x - y
		// Operands that cancel to 15 digits give exactly 0, not binary dust such as 5.55E-17.
		if (Math.abs(result) < Math.max(Math.abs(x), Math.abs(y)) * 1e-15) result = 0
	} else if (op === "*") result = x * y
	else if (op === "/") {
		if (y === 0) return E.DIV0
		result = x / y
	} else return power(x, y)
	return Number.isFinite(result) ? result : E.NUM
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

function evalNode(node, ctx) {
	switch (node.t) {
		case "lit":
			return node.v
		case "ref":
			return new RangeVal(ctx, node.r, node.c, node.r, node.c)
		case "range":
			return new RangeVal(ctx, node.r1, node.c1, node.r2, node.c2)
		case "bin":
			return evalBinary(node, ctx)
		case "call":
			return callFunction(node, ctx)
		case "neg":
		case "pct": {
			const v = evalScalar(node.x, ctx)
			if (v instanceof Err) return v
			const n = toNum(v)
			if (n instanceof Err) return n
			if (node.t === "pct") return n / 100
			return n === 0 ? 0 : -n
		}
		default:
			return null
	}
}

function evalScalar(node, ctx) {
	if (node.t === "ref") return ctx.cell(node.r, node.c)
	const v = evalNode(node, ctx)
	if (v instanceof RangeVal) return v.single ? v.get(0, 0) : E.VALUE
	return v
}

function applyBinary(op, a, b) {
	switch (op) {
		case "&":
			return toText(a) + toText(b)
		case "=":
			return compare(a, b) === 0
		case "<>":
			return compare(a, b) !== 0
		case "<":
			return compare(a, b) < 0
		case ">":
			return compare(a, b) > 0
		case "<=":
			return compare(a, b) <= 0
		case ">=":
			return compare(a, b) >= 0
		default:
			return arithmetic(op, a, b)
	}
}

// Left-leaning chains (a + b + c + …) are folded in a loop so a very long sum cannot exhaust the call stack.
function evalBinary(node, ctx) {
	const chain = []
	let leftmost = node
	while (leftmost.t === "bin") {
		chain.push(leftmost)
		leftmost = leftmost.l
	}
	let result = evalScalar(leftmost, ctx)
	for (let k = chain.length - 1; k >= 0; k--) {
		if (result instanceof Err) return result
		const right = evalScalar(chain[k].r, ctx)
		if (right instanceof Err) return right
		result = applyBinary(chain[k].op, result, right)
	}
	return result
}

function callFunction(node, ctx) {
	const f = node.f
	if (!f) return E.NAME
	try {
		if (f.lazy) return f.fn(node.args, ctx)
		const args = new Array(node.args.length)
		for (let k = 0; k < args.length; k++) {
			const v = evalNode(node.args[k], ctx)
			if (v === E.CYCLE) return v
			args[k] = v
		}
		return f.fn(args, ctx)
	} catch (error) {
		if (error instanceof Err) return error
		throw error
	}
}

// ---------------------------------------------------------------------------
// Argument helpers for functions (these throw Err values; callFunction turns them into results)
// ---------------------------------------------------------------------------

const deref = (a) => (a instanceof RangeVal ? a.scalar() : a)

function val(a) {
	const v = deref(a)
	if (v instanceof Err) throw v
	return v
}

function num(a) {
	const n = toNum(val(a))
	if (n instanceof Err) throw n
	return n
}

const int = (a) => Math.trunc(num(a))
const str = (a) => toText(val(a))

function bool(a) {
	const b = toBool(val(a))
	if (b instanceof Err) throw b
	return b
}

// For IS… functions: errors are data, except a circular reference, which always propagates.
function peek(a) {
	let v
	try {
		v = deref(a)
	} catch (error) {
		if (!(error instanceof Err)) throw error
		v = error
	}
	if (v === E.CYCLE) throw v
	return v
}

function rng(a) {
	if (a instanceof RangeVal) return a
	if (a instanceof Err) throw a
	throw E.VALUE
}

function finite(n) {
	if (!Number.isFinite(n)) throw E.NUM
	return n
}

// Aggregate semantics: cells of a referenced range count only when numeric (text and booleans are skipped),
// while values written directly as arguments are coerced.
function numbers(args) {
	const out = []
	for (const a of args) {
		if (a instanceof RangeVal) {
			a.each((v) => {
				if (typeof v === "number") out.push(v)
				else if (v instanceof Err) throw v
			})
		} else out.push(num(a))
	}
	return out
}

function logicals(args) {
	const out = []
	for (const a of args) {
		if (a instanceof RangeVal) {
			a.each((v) => {
				if (v instanceof Err) throw v
				if (typeof v === "boolean") out.push(v)
				else if (typeof v === "number") out.push(v !== 0)
			})
		} else if (a instanceof Err) throw a
		else if (a !== null) out.push(bool(a))
	}
	if (out.length === 0) throw E.VALUE
	return out
}

function texts(args) {
	const out = []
	for (const a of args) {
		if (a instanceof RangeVal) {
			a.each((v) => {
				if (v instanceof Err) throw v
				out.push(toText(v))
			})
		} else out.push(str(a))
	}
	return out
}

const sum = (list) => list.reduce((total, n) => total + n, 0)

function sortedNumbers(args) {
	return numbers(args).sort((a, b) => a - b)
}

// MIN / MAX: 0 when there are no numbers at all, as in Excel.
function extreme(args, beats) {
	const list = numbers(args)
	if (list.length === 0) return 0
	let best = list[0]
	for (const n of list) if (beats(best, n)) best = n
	return best
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// Excel wildcards: * any run, ? one character, ~ escapes the next * ? or ~.
function wildcardSource(pattern) {
	let source = ""
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern[i]
		if (ch === "~" && i + 1 < pattern.length && "*?~".includes(pattern[i + 1])) source += escapeRegExp(pattern[++i])
		else if (ch === "*") source += ".*"
		else if (ch === "?") source += "."
		else source += escapeRegExp(ch)
	}
	return source
}

const wildcardRegExp = (pattern) => new RegExp("^" + wildcardSource(pattern) + "$", "is")

function numberEquals(v, target) {
	if (typeof v === "number") return sig15(v) === sig15(target)
	if (typeof v !== "string") return false
	const n = parseNumber(v, false)
	return n !== null && n.value === target
}

// Builds the cell test for COUNTIF / SUMIF / AVERAGEIF style criteria.
function criterion(c) {
	if (c === null) c = 0
	if (typeof c === "boolean") return (v) => v === c
	if (typeof c === "number") return (v) => numberEquals(v, c)

	const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c)
	const op = m[1] || "="
	const rest = m[2]
	let equals
	let order = () => null
	if (rest === "") {
		if (op !== "=" && op !== "<>") return () => false
		equals = m[1] ? (v) => v === null : (v) => v === null || v === ""
	} else {
		const n = parseNumber(rest, false)
		const upper = rest.toUpperCase()
		if (n) {
			equals = (v) => numberEquals(v, n.value)
			order = (v) => (typeof v === "number" ? compare(v, n.value) : null)
		} else if (upper === "TRUE" || upper === "FALSE") {
			const target = upper === "TRUE"
			equals = (v) => v === target
			order = (v) => (typeof v === "boolean" ? compare(v, target) : null)
		} else {
			const re = wildcardRegExp(rest)
			equals = (v) => typeof v === "string" && re.test(v)
			order = (v) => (typeof v === "string" ? compare(v, rest) : null)
		}
	}
	if (op === "=") return equals
	if (op === "<>") return (v) => !(v instanceof Err) && !equals(v)
	return (v) => {
		const o = order(v)
		if (o === null) return false
		return op === "<" ? o < 0 : op === ">" ? o > 0 : op === "<=" ? o <= 0 : o >= 0
	}
}

// Calls visit(i, j) for every position where all (range, criterion) pairs match. Ranges must share a shape.
function eachMatch(pairs, visit) {
	const ranges = []
	const tests = []
	for (let k = 0; k < pairs.length; k += 2) {
		const range = rng(pairs[k])
		if (k > 0 && (range.h !== ranges[0].h || range.w !== ranges[0].w)) throw E.VALUE
		ranges.push(range)
		tests.push(criterion(val(pairs[k + 1])))
	}
	ranges[0].each((v, i, j) => {
		if (!tests[0](v)) return
		for (let k = 1; k < ranges.length; k++) {
			const other = ranges[k].get(i, j)
			if (other === E.CYCLE) throw other
			if (!tests[k](other)) return
		}
		visit(i, j)
	})
}

// Numeric cells of `target` at the positions selected by the criteria (the target extends to the same shape
// as the criteria range, as in Excel).
function matchedNumbers(target, pairs) {
	const out = []
	eachMatch(pairs, (i, j) => {
		const v = target.get(i, j)
		if (v instanceof Err) throw v
		if (typeof v === "number") out.push(v)
	})
	return out
}

function average(list) {
	if (list.length === 0) throw E.DIV0
	return sum(list) / list.length
}

// Lookup keys match same-typed cells only; text is case-insensitive and may use wildcards.
function exactMatcher(key) {
	if (typeof key === "string") {
		if (/[*?]/.test(key)) {
			const re = wildcardRegExp(key)
			return (v) => typeof v === "string" && re.test(v)
		}
		const lower = key.toLowerCase()
		return (v) => typeof v === "string" && v.toLowerCase() === lower
	}
	if (typeof key === "number") return (v) => typeof v === "number" && sig15(v) === sig15(key)
	return (v) => v === key
}

function findExact(key, count, at) {
	const matches = exactMatcher(key)
	for (let k = 0; k < count; k++) if (matches(at(k))) return k
	return -1
}

// Sorted lookup. direction 1: data ascending, returns the last item <= key.
// direction -1: data descending, returns the last item >= key.
function findSorted(key, count, at, direction) {
	let best = -1
	for (let k = 0; k < count; k++) {
		const v = at(k)
		if (v === null || v instanceof Err || typeof v !== typeof key) continue
		if (compare(v, key) * direction > 0) break
		best = k
	}
	return best
}

const lookupKey = (a) => {
	const v = val(a)
	return v === null ? 0 : v
}

function lookup(args, vertical) {
	const key = lookupKey(args[0])
	const table = rng(args[1])
	const index = int(args[2])
	const sorted = args.length > 3 ? bool(args[3]) : true
	if (index < 1) throw E.VALUE
	if (index > (vertical ? table.w : table.h)) throw E.REF
	const count = vertical ? table.ih : table.iw
	const at = vertical ? (k) => table.get(k, 0) : (k) => table.get(0, k)
	const found = sorted ? findSorted(key, count, at, 1) : findExact(key, count, at)
	if (found < 0) throw E.NA
	return vertical ? table.get(found, index - 1) : table.get(index - 1, found)
}

// A one-dimensional range as { count, at(k) }.
function vector(a) {
	const range = rng(a)
	if (range.h > 1 && range.w > 1) throw E.NA
	return range.h > 1 ? { count: range.ih, at: (k) => range.get(k, 0), range } : { count: range.iw, at: (k) => range.get(0, k), range }
}

function serial(a) {
	const v = val(a)
	if (typeof v !== "string") return toNum(v)
	const n = parseNumber(v, false)
	if (n) return n.value
	const date = parseDateText(v)
	if (date === null) throw E.VALUE
	return date
}

function roundFn(mode) {
	return (a) => roundDec(num(a[0]), a.length > 1 ? int(a[1]) : 0, mode)
}

function substring(a, fromEnd) {
	const text = str(a[0])
	const count = a.length > 1 ? int(a[1]) : 1
	if (count < 0) throw E.VALUE
	if (count === 0) return ""
	return fromEnd ? text.slice(-count) : text.slice(0, count)
}

function findText(a, caseSensitive) {
	const needle = str(a[0])
	const haystack = str(a[1])
	const start = a.length > 2 ? int(a[2]) : 1
	if (start < 1 || start > haystack.length + 1) throw E.VALUE
	let index
	if (caseSensitive) index = haystack.indexOf(needle, start - 1)
	else {
		const found = new RegExp(wildcardSource(needle), "is").exec(haystack.slice(start - 1))
		index = found ? found.index + start - 1 : -1
	}
	if (index < 0) throw E.VALUE
	return index + 1
}

// CEILING / FLOOR: round toward +inf / -inf in units of `significance` (which must not be 0 here).
function toMultiple(n, significance, round) {
	if (n > 0 && significance < 0) throw E.NUM
	return sig15(round(sig15(n / significance)) * significance) || 0
}

// ---------------------------------------------------------------------------
// Function library
// ---------------------------------------------------------------------------

const FUNCTIONS = Object.create(null)

function define(signature, description, min, max, fn, lazy = false) {
	const name = signature.slice(0, signature.indexOf("("))
	FUNCTIONS[name] = { name, signature, description, min, max, fn, lazy }
}

const ANY = Infinity

// Math and aggregates
define("SUM(number1, [number2], …)", "Adds numbers and ranges.", 1, ANY, (a) => sum(numbers(a)))
define("AVERAGE(number1, [number2], …)", "Average of the numbers; text and empty cells are ignored.", 1, ANY, (a) => average(numbers(a)))
define("MIN(number1, [number2], …)", "Smallest number.", 1, ANY, (a) => extreme(a, (best, n) => n < best))
define("MAX(number1, [number2], …)", "Largest number.", 1, ANY, (a) => extreme(a, (best, n) => n > best))
define("COUNT(value1, [value2], …)", "Counts the cells that contain numbers.", 1, ANY, (a) => {
	let count = 0
	for (const x of a) {
		if (x instanceof RangeVal) {
			x.each((v) => {
				if (typeof v === "number") count++
			})
		} else if (!(x instanceof Err) && !(toNum(x) instanceof Err)) count++
	}
	return count
})
define("COUNTA(value1, [value2], …)", "Counts the cells that are not empty.", 1, ANY, (a) => {
	let count = 0
	for (const x of a) {
		if (x instanceof RangeVal) {
			x.each((v) => {
				if (v !== null) count++
			})
		} else if (x !== null) count++
	}
	return count
})
define("COUNTBLANK(range)", "Counts the empty cells in a range.", 1, 1, (a) => {
	const range = rng(a[0])
	let filled = 0
	range.each((v) => {
		if (v !== null && v !== "") filled++
	})
	return range.h * range.w - filled
})
define("COUNTIF(range, criteria)", 'Counts the cells that meet a condition such as ">100" or "GST*".', 2, 2, (a) => {
	let count = 0
	eachMatch(a, () => count++)
	return count
})
define("COUNTIFS(range1, criteria1, [range2, criteria2], …)", "Counts the rows that meet every condition.", 2, ANY, (a) => {
	if (a.length % 2) throw E.VALUE
	let count = 0
	eachMatch(a, () => count++)
	return count
})
define("SUMIF(range, criteria, [sum_range])", "Adds the cells that meet a condition.", 2, 3, (a) =>
	sum(matchedNumbers(rng(a.length > 2 ? a[2] : a[0]), a.slice(0, 2)))
)
define("SUMIFS(sum_range, range1, criteria1, …)", "Adds the cells whose rows meet every condition.", 3, ANY, (a) => {
	if (a.length % 2 === 0) throw E.VALUE
	return sum(matchedNumbers(rng(a[0]), a.slice(1)))
})
define("AVERAGEIF(range, criteria, [average_range])", "Average of the cells that meet a condition.", 2, 3, (a) =>
	average(matchedNumbers(rng(a.length > 2 ? a[2] : a[0]), a.slice(0, 2)))
)
define("AVERAGEIFS(average_range, range1, criteria1, …)", "Average of the cells whose rows meet every condition.", 3, ANY, (a) => {
	if (a.length % 2 === 0) throw E.VALUE
	return average(matchedNumbers(rng(a[0]), a.slice(1)))
})
define("PRODUCT(number1, [number2], …)", "Multiplies numbers and ranges.", 1, ANY, (a) => {
	const list = numbers(a)
	return list.length ? finite(list.reduce((p, n) => p * n, 1)) : 0
})
define("SUMPRODUCT(array1, [array2], …)", "Multiplies matching cells of the ranges and adds the results.", 1, ANY, (a) => {
	if (!a.some((x) => x instanceof RangeVal)) return a.reduce((product, x) => product * num(x), 1)
	const ranges = a.map(rng)
	const shape = ranges[0]
	if (ranges.some((range) => range.h !== shape.h || range.w !== shape.w)) throw E.VALUE
	let total = 0
	shape.each((first, i, j) => {
		let product = 1
		for (const range of ranges) {
			const v = range.get(i, j)
			if (v instanceof Err) throw v
			product *= typeof v === "number" ? v : 0
		}
		total += product
	})
	return total
})
define("MEDIAN(number1, [number2], …)", "Middle value of the numbers.", 1, ANY, (a) => {
	const list = sortedNumbers(a)
	if (list.length === 0) throw E.NUM
	const mid = list.length >> 1
	return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2
})
define("LARGE(range, k)", "The k-th largest number.", 2, 2, (a) => {
	const list = sortedNumbers([a[0]])
	const k = int(a[1])
	if (k < 1 || k > list.length) throw E.NUM
	return list[list.length - k]
})
define("SMALL(range, k)", "The k-th smallest number.", 2, 2, (a) => {
	const list = sortedNumbers([a[0]])
	const k = int(a[1])
	if (k < 1 || k > list.length) throw E.NUM
	return list[k - 1]
})
define("ROUND(number, [digits])", "Rounds to the given number of decimals (half away from zero).", 1, 2, roundFn("half"))
define("ROUNDUP(number, [digits])", "Rounds away from zero.", 1, 2, roundFn("up"))
define("ROUNDDOWN(number, [digits])", "Rounds toward zero.", 1, 2, roundFn("down"))
define("TRUNC(number, [digits])", "Cuts off decimals without rounding.", 1, 2, roundFn("down"))
define("MROUND(number, multiple)", "Rounds to the nearest multiple.", 2, 2, (a) => {
	const n = num(a[0])
	const multiple = num(a[1])
	if (n === 0 || multiple === 0) return 0
	if (n < 0 !== multiple < 0) throw E.NUM
	return sig15(roundDec(n / multiple, 0) * multiple)
})
define("CEILING(number, [significance])", "Rounds up to the nearest multiple of significance.", 1, 2, (a) => {
	const n = num(a[0])
	const significance = a.length > 1 ? num(a[1]) : 1
	return n === 0 || significance === 0 ? 0 : toMultiple(n, significance, Math.ceil)
})
define("FLOOR(number, [significance])", "Rounds down to the nearest multiple of significance.", 1, 2, (a) => {
	const n = num(a[0])
	const significance = a.length > 1 ? num(a[1]) : 1
	if (n === 0) return 0
	if (significance === 0) throw E.DIV0
	return toMultiple(n, significance, Math.floor)
})
define("INT(number)", "Rounds down to the nearest whole number.", 1, 1, (a) => Math.floor(num(a[0])))
define("ABS(number)", "Absolute value.", 1, 1, (a) => Math.abs(num(a[0])))
define("SIGN(number)", "1 for positive, -1 for negative, 0 for zero.", 1, 1, (a) => Math.sign(num(a[0])) || 0)
define("MOD(number, divisor)", "Remainder after division (takes the sign of the divisor).", 2, 2, (a) => {
	const n = num(a[0])
	const divisor = num(a[1])
	if (divisor === 0) throw E.DIV0
	return sig15(n - divisor * Math.floor(n / divisor)) || 0
})
define("POWER(number, power)", "Number raised to a power.", 2, 2, (a) => {
	const result = power(num(a[0]), num(a[1]))
	if (result instanceof Err) throw result
	return result
})
define("SQRT(number)", "Square root.", 1, 1, (a) => {
	const n = num(a[0])
	if (n < 0) throw E.NUM
	return Math.sqrt(n)
})
define("EXP(number)", "e raised to a power.", 1, 1, (a) => finite(Math.exp(num(a[0]))))
define("LN(number)", "Natural logarithm.", 1, 1, (a) => {
	const n = num(a[0])
	if (n <= 0) throw E.NUM
	return Math.log(n)
})
define("LOG(number, [base])", "Logarithm to a base (10 by default).", 1, 2, (a) => {
	const n = num(a[0])
	const base = a.length > 1 ? num(a[1]) : 10
	if (n <= 0 || base <= 0) throw E.NUM
	if (base === 1) throw E.DIV0
	return base === 10 ? Math.log10(n) : Math.log(n) / Math.log(base)
})
define("LOG10(number)", "Base-10 logarithm.", 1, 1, (a) => {
	const n = num(a[0])
	if (n <= 0) throw E.NUM
	return Math.log10(n)
})
define("PI()", "The number π.", 0, 0, () => Math.PI)

// Logic
define(
	"IF(condition, value_if_true, [value_if_false])",
	"Returns one value when the condition is true and another when it is false.",
	2,
	3,
	(nodes, ctx) => {
		if (bool(evalNode(nodes[0], ctx))) return evalNode(nodes[1], ctx)
		return nodes.length > 2 ? evalNode(nodes[2], ctx) : false
	},
	true
)
define(
	"IFS(condition1, value1, [condition2, value2], …)",
	"Returns the value for the first condition that is true.",
	2,
	ANY,
	(nodes, ctx) => {
		if (nodes.length % 2) throw E.VALUE
		for (let k = 0; k < nodes.length; k += 2) if (bool(evalNode(nodes[k], ctx))) return evalNode(nodes[k + 1], ctx)
		throw E.NA
	},
	true
)
define(
	"IFERROR(value, value_if_error)",
	"Returns the value, or the fallback when the value is an error.",
	2,
	2,
	(nodes, ctx) => {
		const v = peek(evalNode(nodes[0], ctx))
		return v instanceof Err ? evalNode(nodes[1], ctx) : v
	},
	true
)
define(
	"IFNA(value, value_if_na)",
	"Returns the value, or the fallback when the value is #N/A.",
	2,
	2,
	(nodes, ctx) => {
		const v = peek(evalNode(nodes[0], ctx))
		return v === E.NA ? evalNode(nodes[1], ctx) : v
	},
	true
)
define(
	"CHOOSE(index, value1, [value2], …)",
	"Picks a value from the list by position.",
	2,
	ANY,
	(nodes, ctx) => {
		const index = int(evalNode(nodes[0], ctx))
		if (index < 1 || index >= nodes.length) throw E.VALUE
		return evalNode(nodes[index], ctx)
	},
	true
)
define(
	"SWITCH(expression, value1, result1, …, [default])",
	"Compares the expression with each value and returns the matching result.",
	3,
	ANY,
	(nodes, ctx) => {
		const subject = val(evalNode(nodes[0], ctx))
		let k = 1
		for (; k + 1 < nodes.length; k += 2) if (compare(subject, val(evalNode(nodes[k], ctx))) === 0) return evalNode(nodes[k + 1], ctx)
		if (k < nodes.length) return evalNode(nodes[k], ctx)
		throw E.NA
	},
	true
)
define("AND(logical1, [logical2], …)", "TRUE when every argument is true.", 1, ANY, (a) => logicals(a).every(Boolean))
define("OR(logical1, [logical2], …)", "TRUE when any argument is true.", 1, ANY, (a) => logicals(a).some(Boolean))
define("XOR(logical1, [logical2], …)", "TRUE when an odd number of arguments are true.", 1, ANY, (a) => logicals(a).filter(Boolean).length % 2 === 1)
define("NOT(logical)", "Reverses TRUE and FALSE.", 1, 1, (a) => !bool(a[0]))
define("TRUE()", "The logical value TRUE.", 0, 0, () => true)
define("FALSE()", "The logical value FALSE.", 0, 0, () => false)

// Information
define("ISBLANK(value)", "TRUE when the cell is empty.", 1, 1, (a) => peek(a[0]) === null)
define("ISNUMBER(value)", "TRUE when the value is a number.", 1, 1, (a) => typeof peek(a[0]) === "number")
define("ISTEXT(value)", "TRUE when the value is text.", 1, 1, (a) => typeof peek(a[0]) === "string")
define("ISLOGICAL(value)", "TRUE when the value is TRUE or FALSE.", 1, 1, (a) => typeof peek(a[0]) === "boolean")
define("ISERROR(value)", "TRUE when the value is any error.", 1, 1, (a) => peek(a[0]) instanceof Err)
define("ISNA(value)", "TRUE when the value is #N/A.", 1, 1, (a) => peek(a[0]) === E.NA)
define("NA()", "The #N/A error (value not available).", 0, 0, () => E.NA)

// Text
define("CONCAT(text1, [text2], …)", "Joins text and ranges together.", 1, ANY, (a) => texts(a).join(""))
define("CONCATENATE(text1, [text2], …)", "Joins text together.", 1, ANY, (a) => texts(a).join(""))
define("TEXTJOIN(delimiter, ignore_empty, text1, [text2], …)", "Joins text with a delimiter between items.", 3, ANY, (a) => {
	const delimiter = str(a[0])
	const ignoreEmpty = bool(a[1])
	const items = texts(a.slice(2))
	return (ignoreEmpty ? items.filter((s) => s !== "") : items).join(delimiter)
})
define("LEN(text)", "Number of characters.", 1, 1, (a) => str(a[0]).length)
define("UPPER(text)", "Converts text to upper case.", 1, 1, (a) => str(a[0]).toUpperCase())
define("LOWER(text)", "Converts text to lower case.", 1, 1, (a) => str(a[0]).toLowerCase())
define("PROPER(text)", "Capitalises the first letter of every word.", 1, 1, (a) =>
	str(a[0])
		.toLowerCase()
		.replace(/(^|[^\p{L}])(\p{L})/gu, (match, before, letter) => before + letter.toUpperCase())
)
define("TRIM(text)", "Removes extra spaces.", 1, 1, (a) => str(a[0]).replace(/ +/g, " ").replace(/^ | $/g, ""))
define("LEFT(text, [count])", "First characters of the text.", 1, 2, (a) => substring(a, false))
define("RIGHT(text, [count])", "Last characters of the text.", 1, 2, (a) => substring(a, true))
define("MID(text, start, count)", "Characters from the middle of the text.", 3, 3, (a) => {
	const text = str(a[0])
	const start = int(a[1])
	const count = int(a[2])
	if (start < 1 || count < 0) throw E.VALUE
	return text.slice(start - 1, start - 1 + count)
})
define("FIND(find_text, within_text, [start])", "Position of one text inside another (case-sensitive).", 2, 3, (a) => findText(a, true))
define("SEARCH(find_text, within_text, [start])", "Position of one text inside another (ignores case, allows * and ?).", 2, 3, (a) => findText(a, false))
define("SUBSTITUTE(text, old_text, new_text, [instance])", "Replaces old text with new text.", 3, 4, (a) => {
	const text = str(a[0])
	const from = str(a[1])
	const to = str(a[2])
	if (a.length < 4) return from === "" ? text : text.split(from).join(to)
	const instance = int(a[3])
	if (instance < 1) throw E.VALUE
	if (from === "") return text
	let index = -1
	for (let k = 0; k < instance; k++) {
		index = text.indexOf(from, index + 1)
		if (index < 0) return text
	}
	return text.slice(0, index) + to + text.slice(index + from.length)
})
define("REPLACE(old_text, start, count, new_text)", "Replaces characters at a position with new text.", 4, 4, (a) => {
	const text = str(a[0])
	const start = int(a[1])
	const count = int(a[2])
	if (start < 1 || count < 0) throw E.VALUE
	return text.slice(0, start - 1) + str(a[3]) + text.slice(start - 1 + count)
})
define("REPT(text, times)", "Repeats text a number of times.", 2, 2, (a) => {
	const text = str(a[0])
	const times = int(a[1])
	if (times < 0 || text.length * times > 32767) throw E.VALUE
	return text.repeat(times)
})
define("EXACT(text1, text2)", "TRUE when two texts are identical, including case.", 2, 2, (a) => str(a[0]) === str(a[1]))
define("VALUE(text)", "Converts text that looks like a number into a number.", 1, 1, (a) => {
	const v = val(a[0])
	if (typeof v === "boolean") throw E.VALUE
	return num(v)
})
define("TEXT(value, format)", 'Formats a number as text, e.g. "#,##0.00", "0%" or "dd-mm-yyyy".', 2, 2, (a) => {
	let v = val(a[0])
	const pattern = str(a[1])
	if (typeof v === "string") {
		const n = parseNumber(v, false)
		if (!n) return v
		v = n.value
	}
	if (typeof v === "boolean") return toText(v)
	const n = v === null ? 0 : v
	if (pattern === "") return ""
	if (/^general$/i.test(pattern)) return formatGeneral(n)
	return isDatePattern(pattern) ? formatDate(n, pattern) : formatPattern(n, pattern)
})

// Lookup
define("VLOOKUP(lookup_value, table, column, [sorted])", "Finds a value in the first column of a table and returns the same row from another column. Use FALSE as the last argument for an exact match.", 3, 4, (a) => lookup(a, true))
define("HLOOKUP(lookup_value, table, row, [sorted])", "Finds a value in the first row of a table and returns the same column from another row.", 3, 4, (a) => lookup(a, false))
define("XLOOKUP(lookup_value, lookup_range, return_range, [if_not_found])", "Finds an exact match in one range and returns the matching item from another.", 3, 4, (a) => {
	const from = vector(a[1])
	const to = vector(a[2])
	const found = findExact(lookupKey(a[0]), from.count, from.at)
	if (found >= 0) return to.at(found)
	if (a.length > 3) return a[3]
	throw E.NA
})
define("INDEX(range, row, [column])", "The cell at a row and column position inside a range.", 2, 3, (a) => {
	const range = rng(a[0])
	let row = int(a[1])
	let col = a.length > 2 ? int(a[2]) : 0
	if (a.length === 2 && range.h === 1) {
		col = row
		row = 1
	}
	if (row < 0 || col < 0) throw E.VALUE
	if (row > range.h || col > range.w) throw E.REF
	return range.sub(row ? row - 1 : 0, col ? col - 1 : 0, row ? 1 : range.h, col ? 1 : range.w)
})
define("MATCH(lookup_value, range, [match_type])", "Position of a value in a row or column. Use 0 as the last argument for an exact match.", 2, 3, (a) => {
	const key = lookupKey(a[0])
	const { count, at } = vector(a[1])
	const type = a.length > 2 ? num(a[2]) : 1
	const found = type === 0 ? findExact(key, count, at) : findSorted(key, count, at, type > 0 ? 1 : -1)
	if (found < 0) throw E.NA
	return found + 1
})
define("ROW([reference])", "Row number of a cell (this cell when empty).", 0, 1, (a, ctx) => (a.length ? rng(a[0]).r1 : ctx.r) + 1)
define("COLUMN([reference])", "Column number of a cell (this cell when empty).", 0, 1, (a, ctx) => (a.length ? rng(a[0]).c1 : ctx.c) + 1)
define("ROWS(range)", "Number of rows in a range.", 1, 1, (a) => rng(a[0]).h)
define("COLUMNS(range)", "Number of columns in a range.", 1, 1, (a) => rng(a[0]).w)

// Dates
define("TODAY()", "Today's date.", 0, 0, (a, ctx) => ymdToSerial(ctx.now.getFullYear(), ctx.now.getMonth() + 1, ctx.now.getDate()))
define("NOW()", "The current date and time.", 0, 0, (a, ctx) => {
	const now = ctx.now
	const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
	return ymdToSerial(now.getFullYear(), now.getMonth() + 1, now.getDate()) + seconds / 86400
})
define("DATE(year, month, day)", "Builds a date from year, month and day.", 3, 3, (a) => {
	let year = int(a[0])
	if (year < 0 || year > 9999) throw E.NUM
	if (year < 1900) year += 1900
	return ymdToSerial(year, int(a[1]), int(a[2]))
})
define("DATEVALUE(date_text)", 'Converts text such as "15-03-2024" or "15 Mar 2024" into a date.', 1, 1, (a) => {
	const date = parseDateText(str(a[0]))
	if (date === null) throw E.VALUE
	return date
})
define("YEAR(date)", "Year of a date.", 1, 1, (a) => serialToYmd(serial(a[0])).y)
define("MONTH(date)", "Month of a date (1-12).", 1, 1, (a) => serialToYmd(serial(a[0])).m)
define("DAY(date)", "Day of the month of a date (1-31).", 1, 1, (a) => serialToYmd(serial(a[0])).d)
define("WEEKDAY(date, [type])", "Day of the week as a number (1 = Sunday; type 2: 1 = Monday).", 1, 2, (a) => {
	const day = weekdayIndex(serial(a[0]))
	const type = a.length > 1 ? int(a[1]) : 1
	if (type === 1) return day + 1
	if (type === 2) return ((day + 6) % 7) + 1
	if (type === 3) return (day + 6) % 7
	throw E.NUM
})
define("DAYS(end_date, start_date)", "Number of days between two dates.", 2, 2, (a) => Math.floor(serial(a[0])) - Math.floor(serial(a[1])))
define("EDATE(start_date, months)", "The date a number of months before or after a date.", 2, 2, (a) => {
	const { y, m, d } = serialToYmd(serial(a[0]))
	const months = int(a[1])
	const target = new Date(Date.UTC(y, m - 1 + months, 1))
	const year = target.getUTCFullYear()
	const month = target.getUTCMonth() + 1
	return ymdToSerial(year, month, Math.min(Math.max(d, 1), daysInMonth(year, month)))
})
define("EOMONTH(start_date, months)", "The last day of the month a number of months before or after a date.", 2, 2, (a) => {
	const { y, m } = serialToYmd(serial(a[0]))
	return ymdToSerial(y, m + int(a[1]) + 1, 0)
})

export function listFunctions() {
	return Object.values(FUNCTIONS)
		.map(({ name, signature, description }) => ({ name, signature, description }))
		.sort((a, b) => (a.name < b.name ? -1 : 1))
}

// ---------------------------------------------------------------------------
// Sheet calculation
// ---------------------------------------------------------------------------

const NEW = 0
const VISITING = 1
const DONE = 2
const EMPTY_RESULT = Object.freeze({ v: null, err: null })

export function createCalc({ rows, cols, getRaw, now }) {
	const size = Math.max(0, rows) * Math.max(0, cols)
	const state = new Uint8Array(size)
	const values = new Array(size)
	const pending = new Array(size)
	const results = new Array(size)
	const ctx = { rows, cols, cell, r: 0, c: 0, now: now instanceof Date ? now : new Date() }

	function rawAt(index) {
		const raw = getRaw((index / cols) | 0, index % cols)
		return raw === null || raw === undefined ? "" : String(raw)
	}

	function compute(ast, index) {
		ctx.r = (index / cols) | 0
		ctx.c = index % cols
		let v
		try {
			v = evalNode(ast, ctx)
			if (v instanceof RangeVal) v = v.single ? v.get(0, 0) : E.VALUE
		} catch (error) {
			// Err values thrown outside a function call, or a runaway formula (stack overflow): never crash the UI.
			v = error instanceof Err ? error : E.ERROR
		}
		// Like Excel, a formula that yields an empty cell shows 0.
		if (v === null) return 0
		if (typeof v === "number" && !Number.isFinite(v)) return E.NUM
		return v
	}

	/*
	 * Settles `start` and everything it depends on with an explicit stack instead of recursion, so a chain of
	 * thousands of dependent cells cannot overflow the call stack. A cell is VISITING while its precedents are
	 * being settled; reading a VISITING cell is by definition a circular reference.
	 */
	function settle(start) {
		const stack = [start]
		while (stack.length) {
			const index = stack[stack.length - 1]
			if (state[index] === DONE) {
				stack.pop()
				continue
			}
			if (state[index] === VISITING) {
				values[index] = compute(pending[index].ast, index)
				pending[index] = undefined
				state[index] = DONE
				stack.pop()
				continue
			}
			const raw = rawAt(index)
			const parsed = isFormula(raw) ? parseCached(raw) : undefined
			if (!parsed) {
				values[index] = parsed === null ? E.ERROR : parseLiteral(raw).value
				state[index] = DONE
				stack.pop()
				continue
			}
			pending[index] = parsed
			state[index] = VISITING
			for (const [r1, c1, r2, c2] of parsed.deps) {
				const rEnd = Math.min(r2, rows - 1)
				const cEnd = Math.min(c2, cols - 1)
				for (let r = r1; r <= rEnd; r++) {
					for (let c = c1; c <= cEnd; c++) {
						const dep = r * cols + c
						if (state[dep] === NEW) stack.push(dep)
					}
				}
			}
		}
	}

	function cell(r, c) {
		if (r < 0 || c < 0 || r >= rows || c >= cols) return null
		const index = r * cols + c
		if (state[index] === VISITING) return E.CYCLE
		if (state[index] === NEW) {
			// Only reachable for cells a function touches outside its written ranges (e.g. SUMIF's sum_range
			// extended to the shape of the criteria range).
			const { r: savedRow, c: savedCol } = ctx
			settle(index)
			ctx.r = savedRow
			ctx.c = savedCol
		}
		return values[index]
	}

	function valueAt(r, c) {
		if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0 || r >= rows || c >= cols) return EMPTY_RESULT
		const index = r * cols + c
		if (results[index] === undefined) {
			if (state[index] !== DONE) settle(index)
			const v = values[index]
			results[index] = v instanceof Err ? { v: null, err: v.code } : v === null ? EMPTY_RESULT : { v, err: null }
		}
		return results[index]
	}

	function displayAt(r, c, fmt) {
		const result = valueAt(r, c)
		if (result.err) return result.err
		if (result === EMPTY_RESULT) return ""
		if (fmt !== null && fmt !== undefined) return formatValue(result.v, fmt)
		const raw = rawAt(r * cols + c)
		if (isFormula(raw)) return formatValue(result.v, inferFormat(raw))
		// Without an explicit format, typed content is shown exactly as the author wrote it ("Rs. 1,200.00").
		return typeof result.v === "string" ? result.v : raw.trim()
	}

	return { rows, cols, valueAt, displayAt }
}

// ---------------------------------------------------------------------------
// Reference rewriting
// ---------------------------------------------------------------------------

function refText(ref, original) {
	const column = colToName(ref.c)
	// Keep the author's casing: "a1" shifted stays lower-case.
	const lower = /[a-z]/.test(original) && !/[A-Z]/.test(original)
	return (ref.absCol ? "$" : "") + (lower ? column.toLowerCase() : column) + (ref.absRow ? "$" : "") + (ref.r + 1)
}

const sameCell = (a, b) => a.r === b.r && a.c === b.c

/*
 * Rewrites every reference of a formula. update(a, b) receives mutable copies of the reference (b is the
 * second corner of a range, otherwise null), moves them in place and returns false when the reference no
 * longer exists, which replaces it with #REF!. Everything that is not a reference is copied verbatim.
 */
function rewriteRefs(raw, update) {
	if (!isFormula(raw)) return raw
	const { tokens, ok } = tokenize(raw)
	if (!ok) return raw
	let out = ""
	let copied = 0
	for (let i = 0; i < tokens.length; i++) {
		const first = tokens[i]
		if (first.t !== "ref") continue
		const second = isRangeAt(tokens, i) ? tokens[i + 2] : null
		const a = { ...first.v }
		const b = second ? { ...second.v } : null
		const valid = update(a, b) && [a, b].every((ref) => !ref || (ref.r >= 0 && ref.c >= 0 && ref.r <= MAX_ROW && ref.c <= MAX_COL))
		const last = second || first
		out += raw.slice(copied, first.s)
		if (!valid) out += ERRORS.REF
		else {
			for (const [token, ref] of second ? [[first, a], [second, b]] : [[first, a]]) {
				const original = raw.slice(token.s, token.e)
				out += sameCell(ref, token.v) ? original : refText(ref, original)
				if (token !== last) out += raw.slice(token.e, last.s)
			}
		}
		copied = last.e
		if (second) i += 2
	}
	return out + raw.slice(copied)
}

export function shiftFormula(raw, dRow, dCol) {
	const rowDelta = Math.trunc(Number(dRow)) || 0
	const colDelta = Math.trunc(Number(dCol)) || 0
	if (!rowDelta && !colDelta) return raw
	return rewriteRefs(raw, (a, b) => {
		for (const ref of b ? [a, b] : [a]) {
			if (!ref.absRow) ref.r += rowDelta
			if (!ref.absCol) ref.c += colDelta
		}
		return true
	})
}

// Cut and paste moves cells instead of copying them, so only references into the moved block change.
export function moveFormula(raw, block, dRow, dCol) {
	const rowDelta = Math.trunc(Number(dRow)) || 0
	const colDelta = Math.trunc(Number(dCol)) || 0
	if (!block || (!rowDelta && !colDelta)) return raw
	const inside = (ref) => ref.r >= block.r1 && ref.r <= block.r2 && ref.c >= block.c1 && ref.c <= block.c2
	return rewriteRefs(raw, (a, b) => {
		const refs = b ? [a, b] : [a]
		if (refs.every(inside)) {
			for (const ref of refs) {
				ref.r += rowDelta
				ref.c += colDelta
			}
		}
		return true
	})
}

const STRUCTURAL_OPS = {
	insertRows: { axis: "r", insert: true },
	deleteRows: { axis: "r", insert: false },
	insertCols: { axis: "c", insert: true },
	deleteCols: { axis: "c", insert: false },
}

export function adjustFormula(raw, op) {
	const kind = op && STRUCTURAL_OPS[op.type]
	const at = op && op.at
	const count = op && op.count
	if (!kind || !Number.isInteger(at) || !Number.isInteger(count) || at < 0 || count < 1) return raw
	const { axis, insert } = kind
	const end = at + count
	const deleted = (x) => x >= at && x < end

	const across = axis === "r" ? "c" : "r"

	return rewriteRefs(raw, (a, b) => {
		if (insert) {
			for (const ref of b ? [a, b] : [a]) if (ref[axis] >= at) ref[axis] += count
			if (op.extend && b && Math.max(a[axis], b[axis]) === at - 1 && (a[axis] !== b[axis] || a[across] === b[across])) {
				// The corner written second is as good as any when both sit on the last row / column.
				const last = a[axis] > b[axis] ? a : b
				last[axis] += count
			}
			return true
		}
		if (!b) {
			if (deleted(a[axis])) return false
			if (a[axis] >= end) a[axis] -= count
			return true
		}
		const [low, high] = a[axis] <= b[axis] ? [a, b] : [b, a]
		const lowGone = deleted(low[axis])
		const highGone = deleted(high[axis])
		if (lowGone && highGone) return false
		// A range that loses cells shrinks to the survivors.
		if (lowGone) low[axis] = at
		else if (low[axis] >= end) low[axis] -= count
		if (highGone) high[axis] = at - 1
		else if (high[axis] >= end) high[axis] -= count
		return true
	})
}

// ---------------------------------------------------------------------------
// Editor support
// ---------------------------------------------------------------------------

// Works on formulas that are still being typed: whatever could be tokenized is reported.
export function extractRefs(raw) {
	if (!isFormula(raw)) return []
	const { tokens } = tokenize(raw)
	const refs = []
	for (let i = 0; i < tokens.length; i++) {
		const first = tokens[i]
		if (first.t !== "ref") continue
		const last = isRangeAt(tokens, i) ? tokens[i + 2] : first
		const a = first.v
		const b = last.v
		refs.push({ r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c), start: first.s, end: last.e })
		if (last !== first) i += 2
	}
	return refs
}

/*
 * What the caret is doing in a formula that is being typed (caret = offset into raw, default: the end).
 *   word     the function-name fragment that ends at the caret, for autocomplete
 *   fn       the innermost function call the caret is inside and the 0-based argument it is on
 *   refSlot  the span of raw that a clicked cell's reference should replace (start === end: insert), or
 *            null when a reference does not belong at the caret
 * Returns null when raw does not start with "=".
 */
export function formulaContext(raw, caret) {
	if (typeof raw !== "string" || raw[0] !== "=") return null
	const end = Math.max(1, Math.min(raw.length, Number.isInteger(caret) ? caret : raw.length))
	const { tokens, ok } = tokenize(raw.slice(0, end))

	const open = []
	tokens.forEach((token, i) => {
		if (token.t !== "op") return
		if (token.v === "(") open.push({ name: i > 0 && tokens[i - 1].t === "id" ? tokens[i - 1].v : null, argIndex: 0 })
		else if (token.v === ")") open.pop()
		else if (token.v === "," && open.length) open[open.length - 1].argIndex++
	})
	const fn = open.reverse().find((call) => call.name) || null

	let word = null
	let refSlot = null
	const last = tokens[tokens.length - 1]
	// ok is false when the caret sits inside an unfinished "string": nothing to complete or point at there.
	if (ok) {
		if (!last || (last.t === "op" && last.v !== ")" && last.v !== "%")) refSlot = { start: end, end }
		else if (last.e === end && last.t === "ref") refSlot = { start: last.s, end }
		else if (last.e === end && last.t === "id") word = { text: raw.slice(last.s, end), start: last.s, end }
	}
	return { word, fn, refSlot }
}
