// Tests for the spreadsheet grid model. Expected behaviour is what Microsoft Excel does, except for the
// deviations listed at the top of model.js.
// Run: node components/admin/sheet/model.test.mjs

import assert from "node:assert/strict"
import {
	DEFAULT_TABLE_STYLE,
	EMPTY_CELL,
	MAX_COLS,
	MAX_ROWS,
	MAX_COL_WIDTH,
	MIN_COL_WIDTH,
	applyStyle,
	autoSumFormula,
	canMerge,
	cellAttributes,
	cellDataAttrs,
	cellDisplayHtml,
	cellFromParts,
	cellInlineStyle,
	changeDecimals,
	clampRange,
	clearAll,
	clearContents,
	clearFormats,
	colWidthPercents,
	colWidthsFromPercents,
	copyRange,
	createSheet,
	createSheetCalc,
	deleteCols,
	deleteRows,
	displayAt,
	editText,
	expandRangeToMerges,
	fillDown,
	fillRange,
	fillRight,
	findAll,
	forEachCell,
	formatFmtAttr,
	getMergeAt,
	insertCols,
	insertRows,
	isCoveredByMerge,
	isEmptyCell,
	isMerged,
	isStyleOn,
	mergeCells,
	normaliseRange,
	parseCSV,
	parseClipboardText,
	parseFmtAttr,
	parseTableClassName,
	pasteClip,
	pasteText,
	rangeContains,
	rangeEquals,
	rangeOf,
	rangeSize,
	rangeToTSV,
	rangesIntersect,
	replaceAll,
	replaceOne,
	resize,
	selectionStats,
	setCellInput,
	setColWidth,
	setFormat,
	setHeaderRows,
	setRangeInput,
	setTableStyle,
	sheetFromMatrix,
	sheetFromTableParts,
	sheetToTableHtml,
	sheetToTableParts,
	sortRows,
	tableClassName,
	toCSV,
	toggleMerge,
	toggleStyle,
	trimEmpty,
	unmergeCells,
	usedRange,
} from "./model.js"

let passed = 0
const failures = []
let section = ""

function group(name, body) {
	section = name
	try {
		body()
	} catch (error) {
		failures.push(`${name}: crashed with ${error && error.stack ? error.stack : error}`)
	}
}

function eq(label, actual, expected) {
	try {
		assert.deepStrictEqual(actual, expected)
		passed++
	} catch {
		failures.push(`${section}: ${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`)
	}
}

const ok = (label, value) => eq(label, Boolean(value), true)

// Every input sheet is frozen all the way down: an operation that mutates its input throws.
function deepFreeze(value) {
	if (value && typeof value === "object" && !Object.isFrozen(value)) {
		Object.freeze(value)
		for (const key of Object.keys(value)) deepFreeze(value[key])
	}
	return value
}

const R = (r1, c1, r2 = r1, c2 = c1) => ({ r1, c1, r2, c2 })
// Sheets in these tests have no header row unless a test says so.
const S = (matrix, opts) => deepFreeze(sheetFromMatrix(matrix, { headerRows: 0, ...opts }))
const F = (sheet) => deepFreeze(sheet)
const raws = (sheet) => sheet.cells.map((row) => row.map((cell) => cell.raw))
const shown = (sheet, calc = createSheetCalc(sheet)) => sheet.cells.map((row, r) => row.map((_, c) => displayAt(sheet, calc, r, c)))
const col = (sheet, c) => raws(sheet).map((row) => row[c])
const row = (sheet, r) => raws(sheet)[r]
const cell = (sheet, r, c) => sheet.cells[r][c]
const type = (sheet, r, c, text) => F(setCellInput(sheet, r, c, text))

// ---------------------------------------------------------------------------

group("ranges", () => {
	eq("rangeOf", rangeOf(2, 3), R(2, 3))
	eq("normaliseRange", normaliseRange({ r1: 5, c1: 4, r2: 1, c2: 0 }), R(1, 0, 5, 4))
	eq("rangeSize", rangeSize(R(1, 1, 3, 4)), { rows: 3, cols: 4, count: 12 })
	eq("rangeSize of a reversed range", rangeSize({ r1: 3, c1: 4, r2: 1, c2: 1 }), { rows: 3, cols: 4, count: 12 })
	const sheet = S([["a", "b"], ["c", "d"]])
	eq("clampRange cuts to the sheet", clampRange(sheet, R(-1, 1, 9, 9)), R(0, 1, 1, 1))
	eq("clampRange outside", clampRange(sheet, R(5, 5, 6, 6)), null)
	const seen = []
	forEachCell(R(0, 0, 1, 1), (r, c) => seen.push(`${r}${c}`))
	eq("forEachCell is row-major", seen, ["00", "01", "10", "11"])
	ok("rangeContains", rangeContains(R(1, 1, 2, 2), 2, 1) && !rangeContains(R(1, 1, 2, 2), 0, 1))
	ok("rangesIntersect", rangesIntersect(R(0, 0, 1, 1), R(1, 1, 2, 2)) && !rangesIntersect(R(0, 0, 1, 1), R(2, 2, 3, 3)))
	ok("rangeEquals", rangeEquals(R(0, 0, 1, 1), R(0, 0, 1, 1)) && !rangeEquals(R(0, 0, 1, 1), R(0, 0, 1, 2)))
})

group("createSheet and limits", () => {
	const sheet = createSheet(3, 2)
	eq("size", [sheet.rows, sheet.cols, sheet.cells.length, sheet.cells[0].length], [3, 2, 3, 2])
	eq("empty cells", sheet.cells[2][1], EMPTY_CELL)
	eq("defaults", [sheet.headerRows, sheet.style, sheet.colWidths, sheet.merges], [1, { ...DEFAULT_TABLE_STYLE }, [null, null], []])
	eq("options", [createSheet(1, 1, { headerRows: 0, style: { preset: "minimal", compact: true } }).style, createSheet(1, 1, { headerRows: 0 }).headerRows], [
		{ preset: "minimal", striped: true, bordered: true, compact: true },
		0,
	])
	eq("unknown preset falls back", createSheet(1, 1, { style: { preset: "neon" } }).style.preset, "brand")
	const big = createSheet(999, 99)
	eq("clamped to the limits", [big.rows, big.cols], [MAX_ROWS, MAX_COLS])
	eq("limits", [MAX_ROWS, MAX_COLS], [200, 26])
	eq("at least 1 x 1", [createSheet(0, -3).rows, createSheet(0, -3).cols], [1, 1])
	const full = F(createSheet(MAX_ROWS, MAX_COLS))
	ok("insertRows refuses past the limit", insertRows(full, 5, 1) === full)
	ok("insertCols refuses past the limit", insertCols(full, 5, 1) === full)
	eq("insert is cut to the limit", insertRows(F(createSheet(198, 1)), 0, 10).rows, 200)
	eq("imported totals take the format of their column", sheetFromMatrix([["=SUM(A2:A3)"], ["₹5"], ["₹6"]]).cells[0][0].fmt, { type: "inr", decimals: 0 })
	const fromText = sheetFromMatrix([["Item", "Amount"], ["Tea", "₹1,200"]])
	eq("sheetFromMatrix reads values like typing", [fromText.rows, fromText.cols, fromText.cells[1][1].raw, fromText.cells[1][1].fmt], [2, 2, "1200", { type: "inr", decimals: 0 }])
	eq("sheetFromMatrix pads ragged rows", raws(sheetFromMatrix([["a"], ["b", "c"]])), [["a", ""], ["b", "c"]])
})

group("setCellInput", () => {
	const blank = F(createSheet(3, 3, { headerRows: 0 }))
	const entry = (text, sheet = blank) => {
		const next = setCellInput(sheet, 0, 0, text)
		return [next.cells[0][0].raw, next.cells[0][0].fmt, displayAt(next, createSheetCalc(next), 0, 0), editText(next.cells[0][0])]
	}
	eq("text", entry("Hello"), ["Hello", null, "Hello", "Hello"])
	eq("plain number stays as typed", entry("1234.50"), ["1234.50", null, "1234.50", "1234.50"])
	eq("rupees", entry("₹1,200"), ["1200", { type: "inr", decimals: 0 }, "₹1,200", "1200"])
	eq("rupees with paise", entry("₹12,34,567.50"), ["1234567.5", { type: "inr", decimals: 2 }, "₹12,34,567.50", "1234567.5"])
	eq("negative rupees", entry("-₹500"), ["-500", { type: "inr", decimals: 0 }, "-₹500", "-500"])
	eq("dollars", entry("$99.99"), ["99.99", { type: "usd", decimals: 2 }, "$99.99", "99.99"])
	eq("percent", entry("12%"), ["0.12", { type: "percent", decimals: 0 }, "12%", "12%"])
	eq("percent with decimals", entry("12.5%"), ["0.125", { type: "percent", decimals: 1 }, "12.5%", "12.5%"])
	eq("percent that is awkward in binary", entry("7%"), ["0.07", { type: "percent", decimals: 0 }, "7%", "7%"])
	eq("western grouping", entry("1,234.50"), ["1234.5", { type: "number", decimals: 2 }, "1,234.50", "1234.5"])
	eq("indian grouping", entry("12,34,567"), ["1234567", { type: "indian", decimals: 0 }, "12,34,567", "1234567"])
	eq("Rs. stays as typed but is a number", entry("Rs. 1,200"), ["Rs. 1,200", null, "Rs. 1,200", "Rs. 1,200"])
	eq("accounting negative stays as typed", entry("(1,200)"), ["(1,200)", null, "(1,200)", "(1,200)"])
	eq("apostrophe forces text", entry("'0012"), ["'0012", null, "0012", "'0012"])
	eq("apostrophe number is text", createSheetCalc(setCellInput(blank, 0, 0, "'12")).valueAt(0, 0).v, "12")
	eq("code stays text", entry("GSTR-1"), ["GSTR-1", null, "GSTR-1", "GSTR-1"])
	eq("boolean", entry("true"), ["true", null, "true", "true"])
	eq("formula", entry("=1+2"), ["=1+2", null, "3", "=1+2"])
	eq("date formula gets a date format", setCellInput(blank, 0, 0, "=DATE(2024,1,1)").cells[0][0].fmt, { type: "date" })
	eq("missing closing brackets are added", [entry("=SUM(A2:A3")[0], entry("=ROUND(SUM(A2:A3")[0], entry('=IF(A2="(",1,2')[0]], ["=SUM(A2:A3)", "=ROUND(SUM(A2:A3))", '=IF(A2="(",1,2)'])
	eq("balanced or unfinished text is left alone", [entry("=(1+2)*3")[0], entry('="a(')[0]], ["=(1+2)*3", '="a('])
	eq("CRLF becomes LF", entry("a\r\nb")[0], "a\nb")
	eq("null clears", setCellInput(type(blank, 0, 0, "x"), 0, 0, null).cells[0][0].raw, "")
	ok("outside the sheet is ignored", setCellInput(blank, 9, 9, "x") === blank)
	const withX = type(blank, 0, 0, "x")
	ok("same input returns the same sheet", setCellInput(withX, 0, 0, "x") === withX)

	// A cell that already has a number format keeps it.
	const inr = type(blank, 0, 0, "₹1,200")
	eq("number into a ₹ cell", entry("1500.5", inr), ["1500.5", { type: "inr", decimals: 0 }, "₹1,501", "1500.5"])
	eq("grouped number into a ₹ cell", entry("2,500", inr), ["2500", { type: "inr", decimals: 0 }, "₹2,500", "2500"])
	eq("text into a ₹ cell keeps the format", entry("n/a", inr), ["n/a", { type: "inr", decimals: 0 }, "n/a", "n/a"])
	eq("clearing keeps the format", entry("", inr), ["", { type: "inr", decimals: 0 }, "", ""])
	eq("% into a ₹ cell switches the format", entry("18%", inr), ["0.18", { type: "percent", decimals: 0 }, "18%", "18%"])
	eq("$ into a ₹ cell switches the format", entry("$5", inr), ["5", { type: "usd", decimals: 0 }, "$5", "5"])
	eq("Rs. into a % cell is kept as typed", entry("Rs. 500", type(blank, 0, 0, "5%")), ["Rs. 500", null, "Rs. 500", "Rs. 500"])
	const pct = type(blank, 0, 0, "5%")
	eq("15 into a percent cell means 15%", entry("15", pct), ["0.15", { type: "percent", decimals: 0 }, "15%", "15%"])
	eq("0.5 into a percent cell means 50%", entry("0.5", pct), ["0.5", { type: "percent", decimals: 0 }, "50%", "50%"])
	eq("12.5% into a percent cell", entry("12.5%", pct)[0], "0.125")

	const textCell = F(setFormat(blank, R(0, 0), { type: "text" }))
	eq("number into a text cell stays text", entry("123", textCell), ["'123", { type: "text" }, "123", "'123"])
	eq("formula into a text cell stays text", entry("=A2", textCell), ["'=A2", { type: "text" }, "=A2", "'=A2"])
	const dateCell = F(setFormat(blank, R(0, 0), { type: "date" }))
	eq("date typed into a date cell", entry("15/03/2024", dateCell), ["45366", { type: "date" }, "15-03-2024", "15-03-2024"])
	eq("re-committing the edit text of a date cell", entry("15-03-2024", dateCell)[0], "45366")
	eq("words in a date cell stay text", entry("soon", dateCell)[0], "soon")

	// Totals take the number format of what they add up.
	let sheet = type(type(type(blank, 0, 1, "₹1,200"), 1, 1, "₹800"), 0, 2, "Rs. 1,000")
	sheet = type(sheet, 2, 1, "=SUM(B1:B2)")
	eq("SUM inherits ₹", [cell(sheet, 2, 1).fmt, shown(sheet)[2][1]], [{ type: "inr", decimals: 0 }, "₹2,000"])
	eq("A-B inherits ₹", setCellInput(sheet, 2, 0, "=B1-B2").cells[2][0].fmt, { type: "inr", decimals: 0 })
	eq("a legacy 'Rs.' amount passes its format on", setCellInput(sheet, 2, 2, "=SUM(C1:C2)").cells[2][2].fmt, { type: "inr", decimals: 0 })
	eq("a product does not inherit", setCellInput(sheet, 2, 0, "=B1*B2").cells[2][0].fmt, null)
	eq("COUNT does not inherit", setCellInput(sheet, 2, 0, "=COUNT(B1:B2)").cells[2][0].fmt, null)

	// Rich cells loaded from an existing table.
	const rich = F({ ...blank, cells: [[{ ...EMPTY_CELL, raw: "Bold text", html: "<strong>Bold</strong> text" }, EMPTY_CELL, EMPTY_CELL], blank.cells[1], blank.cells[2]] })
	ok("committing unchanged text keeps the markup", setCellInput(rich, 0, 0, "Bold text") === rich)
	eq("editing drops the markup", setCellInput(rich, 0, 0, "New").cells[0][0], { ...EMPTY_CELL, raw: "New" })
})

group("setRangeInput and clearing", () => {
	const sheet = S([["1", "2", ""], ["3", "4", ""], ["5", "6", ""]])
	eq("same value everywhere", col(setRangeInput(sheet, R(0, 2, 2, 2), "x"), 2), ["x", "x", "x"])
	eq("formula is relative to the first cell", col(setRangeInput(sheet, R(0, 2, 2, 2), "=A1+B1"), 2), ["=A1+B1", "=A2+B2", "=A3+B3"])
	eq("formula relative to a given anchor", col(setRangeInput(sheet, R(0, 2, 2, 2), "=A3", { r: 2, c: 2 }), 2), ["=A1", "=A2", "=A3"])
	const merged = F(mergeCells(sheet, R(0, 0, 1, 0)))
	eq("covered cells are skipped", col(setRangeInput(merged, R(0, 0, 2, 0), "z"), 0), ["z", "", "z"])

	const styled = F(setFormat(applyStyle(sheet, R(0, 0, 0, 1), { b: true }), R(0, 0, 0, 1), { type: "inr", decimals: 2 }))
	const emptied = clearContents(styled, R(0, 0, 0, 1))
	eq("clearContents keeps style and format", emptied.cells[0][0], { ...EMPTY_CELL, s: { b: true }, fmt: { type: "inr", decimals: 2 } })
	const plain = clearFormats(styled, R(0, 0, 0, 1))
	eq("clearFormats keeps content", plain.cells[0][0], { ...EMPTY_CELL, raw: "1" })
	eq("clearAll", clearAll(styled, R(0, 0, 0, 1)).cells[0][1], EMPTY_CELL)
	ok("clearing nothing returns the same sheet", clearAll(sheet, R(0, 2, 2, 2)) === sheet)
	eq("clearFormats splits merged cells", clearFormats(merged, R(0, 0)).merges, [])
	const legacy = F({ ...sheet, cells: [[{ ...sheet.cells[0][0], attrs: { style: "padding:4px" }, s: { bg: "#e6ac41" } }, ...sheet.cells[0].slice(1)], sheet.cells[1], sheet.cells[2]] })
	eq("clearAll keeps the legacy attributes", clearAll(legacy, R(0, 0)).cells[0][0], { ...EMPTY_CELL, attrs: { style: "padding:4px" } })
})

group("styles", () => {
	const sheet = S([["a", "b"], ["c", "d"]])
	const bold = F(applyStyle(sheet, R(0, 0, 0, 1), { b: true, al: "center", fg: "#ff0000", fs: 20 }))
	eq("applyStyle", bold.cells[0][1].s, { b: true, al: "center", fg: "#ff0000", fs: 20 })
	ok("untouched rows are shared", bold.cells[1] === sheet.cells[1])
	ok("applying the same style returns the same sheet", applyStyle(bold, R(0, 0, 0, 1), { b: true }) === bold)
	eq("false / null remove keys", applyStyle(bold, R(0, 0), { b: false, al: null, fg: "", fs: null }).cells[0][0].s, {})
	eq("invalid values are ignored", applyStyle(sheet, R(0, 0), { al: "justify", va: "sideways", fg: "red;position:fixed", bg: "url(x)", fs: "big" }).cells[0][0].s, {})
	eq("colours", applyStyle(sheet, R(0, 0), { fg: "rgb(1, 2, 3)", bg: "navy" }).cells[0][0].s, { fg: "rgb(1, 2, 3)", bg: "navy" })
	eq("font size is clamped", applyStyle(sheet, R(0, 0), { fs: 500 }).cells[0][0].s, { fs: 72 })
	eq("wrap stores only false", [applyStyle(sheet, R(0, 0), { wrap: false }).cells[0][0].s, applyStyle(sheet, R(0, 0), { wrap: true }).cells[0][0].s], [{ wrap: false }, {}])

	// Excel: the active cell decides which way a mixed selection toggles.
	const mixed = F(applyStyle(sheet, R(0, 0), { b: true }))
	eq("toggle with a bold active cell clears all", toggleStyle(mixed, R(0, 0, 1, 1), "b", { r: 0, c: 0 }).cells.flat().map((c) => Boolean(c.s.b)), [false, false, false, false])
	eq("toggle with a plain active cell sets all", toggleStyle(mixed, R(0, 0, 1, 1), "b", { r: 1, c: 1 }).cells.flat().map((c) => Boolean(c.s.b)), [true, true, true, true])
	eq("active cell defaults to the top-left", toggleStyle(mixed, R(0, 0, 1, 1), "b").cells[1][1].s, {})
	const noWrap = F(toggleStyle(sheet, R(0, 0), "wrap"))
	eq("toggle wrap off and on", [noWrap.cells[0][0].s, isStyleOn(noWrap.cells[0][0], "wrap"), toggleStyle(noWrap, R(0, 0), "wrap").cells[0][0].s], [{ wrap: false }, false, {}])
	ok("isStyleOn", isStyleOn(mixed.cells[0][0], "b") && !isStyleOn(mixed.cells[1][0], "b") && isStyleOn(sheet.cells[0][0], "wrap"))
})

group("number formats", () => {
	const sheet = S([["1234.5", "Rs. 1,200", "text", "=1/3"], ["0.125", "", "", ""]])
	const inr = F(setFormat(sheet, R(0, 0, 0, 3), { type: "inr", decimals: 2 }))
	eq("setFormat shows the format", shown(inr)[0], ["₹1,234.50", "₹1,200.00", "text", "₹0.33"])
	eq("a typed symbol is reduced to the number", row(inr, 0), ["1234.5", "1200", "text", "=1/3"])
	eq("general clears the format", setFormat(inr, R(0, 0), { type: "general" }).cells[0][0].fmt, null)
	eq("null clears the format", shown(setFormat(inr, R(0, 0, 0, 1), null))[0].slice(0, 2), ["1234.5", "1200"])
	eq("unknown types are ignored", setFormat(sheet, R(0, 0), { type: "bitcoin" }).cells[0][0].fmt, null)
	eq("decimals are clamped", setFormat(sheet, R(0, 0), { type: "number", decimals: 99 }).cells[0][0].fmt, { type: "number", decimals: 10 })
	eq("date / text take no decimals", setFormat(sheet, R(0, 0), { type: "date", decimals: 2 }).cells[0][0].fmt, { type: "date" })
	ok("same format returns the same sheet", setFormat(inr, R(0, 0, 0, 3), { type: "inr", decimals: 2 }) === inr)
	eq("percent edit text", editText(setFormat(sheet, R(1, 0), { type: "percent" }).cells[1][0]), "12.5%")
	const richNumber = F({ ...sheet, cells: [[{ ...EMPTY_CELL, raw: "1200", html: "<b>1200</b>" }, { ...EMPTY_CELL, raw: "note", html: "<i>note</i>" }], sheet.cells[1]], cols: 2 })
	eq("formatting a rich number drops its markup", setFormat(richNumber, R(0, 0, 0, 1), { type: "inr" }).cells[0].map((c) => c.html), [null, "<i>note</i>"])

	eq("fmt attribute", [formatFmtAttr({ type: "inr", decimals: 2 }), formatFmtAttr({ type: "percent" }), formatFmtAttr(null), formatFmtAttr({ type: "general" })], ["inr:2", "percent", "", ""])
	eq("parse fmt attribute", [parseFmtAttr("inr:2"), parseFmtAttr("percent"), parseFmtAttr("date"), parseFmtAttr("fixed:0")], [
		{ type: "inr", decimals: 2 },
		{ type: "percent" },
		{ type: "date" },
		{ type: "fixed", decimals: 0 },
	])
	eq("bad fmt attributes", [parseFmtAttr(""), parseFmtAttr(null), parseFmtAttr("nope:2"), parseFmtAttr("inr:x"), parseFmtAttr('{"type":"inr"}')], [null, null, null, null, null])

	// Increase / decrease decimal.
	const up = F(changeDecimals(sheet, R(0, 0, 1, 3), 1))
	eq("general number becomes fixed", [up.cells[0][0].fmt, shown(up)[0][0]], [{ type: "fixed", decimals: 2 }, "1234.50"])
	eq("typed Rs. becomes ₹ with decimals", [up.cells[0][1].fmt, shown(up)[0][1], up.cells[0][1].raw], [{ type: "inr", decimals: 1 }, "₹1,200.0", "1200"])
	eq("text is left alone", up.cells[0][2].fmt, null)
	eq("formula results count their shown decimals", up.cells[0][3].fmt, { type: "fixed", decimals: 10 })
	eq("empty cells are left alone", up.cells[1][1].fmt, null)
	eq("decrease", shown(changeDecimals(sheet, R(0, 3), -8))[0][3], "0.33")
	eq("formatted cell", changeDecimals(inr, R(0, 0), -1).cells[0][0].fmt, { type: "inr", decimals: 1 })
	eq("never below zero", changeDecimals(inr, R(0, 0), -5).cells[0][0].fmt, { type: "inr", decimals: 0 })
	const pct = S([["12.5%"]])
	eq("percent", shown(changeDecimals(pct, R(0, 0), 1))[0][0], "12.50%")
	ok("zero delta returns the same sheet", changeDecimals(sheet, R(0, 0), 0) === sheet)
	const dates = F(setFormat(S([["45292"]]), R(0, 0), { type: "date" }))
	ok("dates are left alone", changeDecimals(dates, R(0, 0), 1) === dates)
})

group("merged cells", () => {
	const sheet = S([["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"]])
	ok("canMerge", canMerge(sheet, R(0, 0, 1, 1)) && !canMerge(sheet, R(0, 0)))
	const merged = F(mergeCells(sheet, R(0, 0, 1, 1)))
	eq("merge record", merged.merges, [{ r: 0, c: 0, rs: 2, cs: 2 }])
	eq("keeps the top-left value only", raws(merged), [["a", "", "c"], ["", "", "f"], ["g", "h", "i"]])
	eq("getMergeAt", [getMergeAt(merged, 1, 1), getMergeAt(merged, 2, 2), getMergeAt(sheet, 0, 0)], [{ r: 0, c: 0, rs: 2, cs: 2 }, null, null])
	eq("isCoveredByMerge", [isCoveredByMerge(merged, 0, 0), isCoveredByMerge(merged, 0, 1), isCoveredByMerge(merged, 1, 1), isCoveredByMerge(merged, 2, 2)], [false, true, true, false])
	eq("selection grows to the merge", expandRangeToMerges(merged, R(1, 1, 2, 2)), R(0, 0, 2, 2))
	eq("selection without merges is unchanged", expandRangeToMerges(merged, R(2, 2)), R(2, 2))
	ok("isMerged", isMerged(merged, R(0, 0)) && isMerged(merged, R(0, 0, 1, 1)) && !isMerged(merged, R(0, 0, 2, 2)))
	ok("an existing merge cannot be merged again", !canMerge(merged, R(0, 0, 1, 1)) && mergeCells(merged, R(0, 0)) === merged)
	const bigger = mergeCells(merged, R(1, 1, 2, 2))
	eq("merging across a merge swallows it", [bigger.merges, raws(bigger)], [[{ r: 0, c: 0, rs: 3, cs: 3 }], [["a", "", ""], ["", "", ""], ["", "", ""]]])
	eq("unmerge keeps the value top-left", [unmergeCells(merged, R(1, 1)).merges, raws(unmergeCells(merged, R(1, 1)))[0][0]], [[], "a"])
	ok("unmerge without merges returns the same sheet", unmergeCells(merged, R(2, 2)) === merged)
	eq("toggleMerge", [toggleMerge(sheet, R(2, 0, 2, 2)).merges, toggleMerge(merged, R(0, 0)).merges], [[{ r: 2, c: 0, rs: 1, cs: 3 }], []])

	const sparse = S([["", ""], ["", "kept"]])
	eq("the only value moves to the top-left", raws(mergeCells(sparse, R(0, 0, 1, 1))), [["kept", ""], ["", ""]])
	const chained = F(mergeCells(mergeCells(sheet, R(0, 0, 0, 1)), R(1, 1, 2, 1)))
	eq("selection grows through chained merges", expandRangeToMerges(chained, R(0, 1, 1, 1)), R(0, 0, 2, 1))

	const withHeader = S([["h1", "h2"], ["a", "b"], ["c", "d"]], { headerRows: 1 })
	ok("header and body cannot be merged together", !canMerge(withHeader, R(0, 0, 1, 0)) && mergeCells(withHeader, R(0, 0, 1, 0)) === withHeader)
	ok("header cells can be merged with each other", canMerge(withHeader, R(0, 0, 0, 1)))
	const tall = F(mergeCells(S([["a", "b"], ["c", "d"]]), R(0, 0, 1, 0)))
	eq("turning the header on splits merges that would cross it", [setHeaderRows(tall, true).merges, setHeaderRows(tall, true).headerRows], [[], 1])
	ok("setHeaderRows without change returns the same sheet", setHeaderRows(tall, 0) === tall)
})

group("insert rows", () => {
	const sheet = S([["1", "=A1*2"], ["2", "=A2*2"], ["=SUM(A1:A2)", "=SUM($B$1:B2)"]])
	const inserted = F(insertRows(sheet, 1, 2))
	eq("rows shift and formulas follow", raws(inserted), [["1", "=A1*2"], ["", ""], ["", ""], ["2", "=A4*2"], ["=SUM(A1:A4)", "=SUM($B$1:B4)"]])
	eq("row count", inserted.rows, 5)
	ok("rows whose formulas do not change are shared", insertRows(sheet, 3).cells[0] === sheet.cells[0] && inserted.cells[0] === sheet.cells[0])
	eq("append does not grow a range above", raws(insertRows(sheet, 3, 1))[2], ["=SUM(A1:A2)", "=SUM($B$1:B2)"])
	eq("values recalculate", shown(inserted)[4], ["3", "6"])
	// A total right below its column keeps adding up rows inserted just above it.
	eq("a total directly below its range includes the new row", raws(insertRows(sheet, 2, 1))[3], ["=SUM(A1:A3)", "=SUM($B$1:B3)"])
	const lower = S([["1"], ["2"], [""], ["=SUM(A1:A2)"]])
	eq("a total further down does not", raws(insertRows(lower, 2, 1))[4], ["=SUM(A1:A2)"])
	eq("single references in the total row do not grow", raws(insertRows(S([["1"], ["=A1"]]), 1))[2], ["=A1"])
	ok("count 0 returns the same sheet", insertRows(sheet, 1, 0) === sheet)
	eq("index is clamped", insertRows(sheet, 99, 1).cells[3].map((c) => c.raw), ["", ""])

	// New rows copy the look of the row above (the row below at the very top), never the content.
	const styled = F(setFormat(applyStyle(S([["a"], ["b"]]), R(0, 0), { b: true }), R(1, 0), { type: "inr" }))
	eq("inherits from the row above", insertRows(styled, 1).cells[1][0], { ...EMPTY_CELL, s: { b: true } })
	eq("at the top inherits from the row below", insertRows(styled, 0).cells[0][0], { ...EMPTY_CELL, s: { b: true } })
	eq("at the end inherits the last row", insertRows(styled, 2).cells[2][0], { ...EMPTY_CELL, fmt: { type: "inr" } })

	// Header and body never trade looks.
	const head = { ...EMPTY_CELL, raw: "Head", s: { bg: "#0b1972", fg: "white" }, attrs: { style: "padding:14px 18px;font-weight:600" } }
	const body = { ...EMPTY_CELL, raw: "Body", s: { bg: "#e6ac41" }, attrs: { style: "padding:14px 18px;border-bottom:2px solid black" } }
	const legacy = F({ ...createSheet(2, 1), cells: [[head], [body]] })
	eq("a row under the header copies the body look", insertRows(legacy, 1).cells[1][0], { ...body, raw: "" })
	const above = insertRows(legacy, 0, 2)
	eq("a row above the header becomes the header", above.cells[0][0], { ...head, raw: "" })
	eq("further rows above the header are body rows", above.cells[1][0], { ...body, raw: "" })
	eq("the old header row takes the body look", above.cells[2][0], { ...body, raw: "Head" })
	const headerOnly = F({ ...createSheet(1, 1), cells: [[head]] })
	eq("a table with only a header gets plain body rows", insertRows(headerOnly, 1).cells[1][0], EMPTY_CELL)

	// Merges.
	const merged = F(mergeCells(S([["a", "b"], ["c", "d"], ["e", "f"]]), R(0, 0, 1, 0)))
	eq("inserting inside a merge grows it", insertRows(merged, 1).merges, [{ r: 0, c: 0, rs: 3, cs: 1 }])
	eq("inserting above a merge moves it", insertRows(merged, 0).merges, [{ r: 1, c: 0, rs: 2, cs: 1 }])
	eq("inserting below a merge leaves it", insertRows(merged, 2).merges, [{ r: 0, c: 0, rs: 2, cs: 1 }])
})

group("insert columns", () => {
	const sheet = S([["1", "2", "=A1+B1"], ["3", "4", "=SUM(A2:B2)"]])
	const inserted = F(insertCols(sheet, 1, 1))
	eq("columns shift and formulas follow", raws(inserted), [["1", "", "2", "=A1+C1"], ["3", "", "4", "=SUM(A2:C2)"]])
	eq("col count and widths", [inserted.cols, inserted.colWidths], [4, [null, null, null, null]])
	eq("a total directly right of its range includes the new column", raws(insertCols(sheet, 2, 1)), [["1", "2", "", "=A1+B1"], ["3", "4", "", "=SUM(A2:C2)"]])
	const sized = F(setColWidth(sheet, 0, 200))
	eq("new column copies the width to its left", insertCols(sized, 1).colWidths, [200, 200, null, null])
	eq("at the very left copies the first column", insertCols(sized, 0).colWidths, [200, 200, null, null])
	const styled = F(applyStyle(sheet, R(0, 0, 1, 0), { bg: "#e6ac41" }))
	eq("new cells copy the look to their left", insertCols(styled, 1).cells[1][1], { ...EMPTY_CELL, s: { bg: "#e6ac41" } })
	eq("at the very left copies the first column's look", insertCols(styled, 0).cells[0][0], { ...EMPTY_CELL, s: { bg: "#e6ac41" } })
	eq("append", raws(insertCols(sheet, 3, 2))[0], ["1", "2", "=A1+B1", "", ""])
	const merged = F(mergeCells(sheet, R(0, 0, 0, 1)))
	eq("inserting inside a merge grows it", insertCols(merged, 1).merges, [{ r: 0, c: 0, rs: 1, cs: 3 }])
	eq("inserting before a merge moves it", insertCols(merged, 0).merges, [{ r: 0, c: 1, rs: 1, cs: 2 }])
	eq("inserting after a merge leaves it", insertCols(merged, 2).merges, [{ r: 0, c: 0, rs: 1, cs: 2 }])
	eq("cut to the limit", insertCols(F(createSheet(1, 25)), 0, 5).cols, 26)
})

group("delete rows", () => {
	const sheet = S([["1", "=A1"], ["2", "=A2"], ["3", "=A3"], ["=SUM(A1:A3)", "=A2+A3"]])
	const deleted = F(deleteRows(sheet, 1, 1))
	eq("rows close up, ranges shrink, deleted cells become #REF!", raws(deleted), [["1", "=A1"], ["3", "=A2"], ["=SUM(A1:A2)", "=#REF!+A2"]])
	eq("values", shown(deleted)[2], ["4", "#REF!"])
	eq("several rows", raws(deleteRows(sheet, 0, 2)), [["3", "=A1"], ["=SUM(A1:A1)", "=#REF!+A1"]])
	eq("never the last row", raws(deleteRows(sheet, 0, 99)), [["=SUM(#REF!)", "=#REF!+#REF!"]])
	const oneRow = S([["a"]])
	ok("a one-row sheet cannot lose its row", deleteRows(oneRow, 0) === oneRow)
	ok("outside the sheet returns the same sheet", deleteRows(sheet, 9) === sheet && deleteRows(sheet, -1) === sheet)
	eq("count is cut at the end", deleteRows(sheet, 2, 99).rows, 2)

	const withHeader = S([["h"], ["a"], ["b"]], { headerRows: 1 })
	eq("deleting the header row leaves no header", [deleteRows(withHeader, 0).headerRows, deleteRows(withHeader, 1).headerRows], [0, 1])

	const base = S([["a", "x"], ["b", "y"], ["c", "z"], ["d", "w"]])
	const merged = F(mergeCells(base, R(1, 0, 2, 0)))
	eq("deleting part of a merge shrinks it away", deleteRows(merged, 2).merges, [])
	eq("deleting above a merge moves it", deleteRows(merged, 0).merges, [{ r: 0, c: 0, rs: 2, cs: 1 }])
	eq("deleting a whole merge removes it", deleteRows(merged, 1, 2).merges, [])
	const tall = F(mergeCells(base, R(0, 0, 2, 0)))
	const topGone = deleteRows(tall, 0)
	eq("a merge that loses its top row keeps its value", [topGone.merges, col(topGone, 0)], [[{ r: 0, c: 0, rs: 2, cs: 1 }], ["a", "", "d"]])
	eq("a merge that loses its middle row shrinks", deleteRows(tall, 1).merges, [{ r: 0, c: 0, rs: 2, cs: 1 }])
	eq("a merge below the deleted rows keeps its place relative to its content", deleteRows(F(mergeCells(base, R(2, 0, 3, 1))), 0, 2).merges, [{ r: 0, c: 0, rs: 2, cs: 2 }])
})

group("delete columns", () => {
	const sheet = S([["1", "2", "3", "=SUM(A1:C1)", "=B1"]])
	const deleted = F(deleteCols(sheet, 1, 1))
	eq("columns close up", raws(deleted), [["1", "3", "=SUM(A1:B1)", "=#REF!"]])
	eq("widths follow", deleteCols(F(setColWidth(setColWidth(sheet, 0, 100), 2, 300)), 1).colWidths, [100, 300, null, null])
	eq("never the last column", deleteCols(sheet, 0, 99).cols, 1)
	ok("outside the sheet returns the same sheet", deleteCols(sheet, 5) === sheet)
	const base = S([["a", "b", "c", "d"], ["e", "f", "g", "h"]])
	const wide = F(mergeCells(base, R(0, 0, 0, 2)))
	const leftGone = deleteCols(wide, 0)
	eq("a merge that loses its first column keeps its value", [leftGone.merges, row(leftGone, 0)], [[{ r: 0, c: 0, rs: 1, cs: 2 }], ["a", "", "d"]])
	eq("deleting the rest of a merge removes it", deleteCols(wide, 1, 2).merges, [])
	eq("deleting before a merge moves it", deleteCols(F(mergeCells(base, R(0, 2, 1, 3))), 0).merges, [{ r: 0, c: 1, rs: 2, cs: 2 }])
})

group("resize, usedRange, trimEmpty", () => {
	const sheet = S([["a", "", ""], ["", "b", ""], ["", "", ""]])
	eq("usedRange", usedRange(sheet), R(0, 0, 1, 1))
	eq("usedRange of an empty sheet", usedRange(F(createSheet(3, 3))), null)
	const trimmed = trimEmpty(sheet)
	eq("trimEmpty", [trimmed.rows, trimmed.cols, raws(trimmed)], [2, 2, [["a", ""], ["", "b"]]])
	eq("an empty sheet keeps 1 x 1", [trimEmpty(F(createSheet(5, 5))).rows, trimEmpty(F(createSheet(5, 5))).cols], [1, 1])
	const tight = S([["a", "b"]])
	ok("nothing to trim returns the same sheet", trimEmpty(tight) === tight)
	const withRefs = S([["=B3+1", "=SUM(A1:C3)", ""], ["", "", ""], ["", "", ""], ["", "", ""]])
	const kept = trimEmpty(withRefs)
	eq("cells a formula points at survive, ranges shrink", [kept.rows, kept.cols, row(kept, 0)], [3, 2, ["=B3+1", "=SUM(A1:B3)"]])
	const mergedTail = F(mergeCells(S([["a", ""], ["", ""], ["", ""]]), R(0, 0, 1, 1)))
	eq("merged cells survive", [trimEmpty(mergedTail).rows, trimEmpty(mergedTail).cols], [2, 2])
	const grown = resize(sheet, 5, 4)
	eq("resize grows", [grown.rows, grown.cols, grown.cells[4].length, grown.colWidths.length], [5, 4, 4, 4])
	eq("resize shrinks", raws(resize(sheet, 1, 2)), [["a", ""]])
	eq("resize respects the limits", [resize(sheet, 500, 500).rows, resize(sheet, 500, 500).cols, resize(sheet, 0, 0).rows], [200, 26, 1])
	ok("same size returns the same sheet", resize(sheet, 3, 3) === sheet)
	eq("setColWidth", [setColWidth(sheet, 1, 222.4).colWidths, setColWidth(sheet, 1, 5).colWidths[1], setColWidth(sheet, 1, 9999).colWidths[1]], [[null, 222, null], MIN_COL_WIDTH, MAX_COL_WIDTH])
	ok("setColWidth outside or unchanged returns the same sheet", setColWidth(sheet, 9, 100) === sheet && setColWidth(sheet, 0, null) === sheet)
	eq("setTableStyle", setTableStyle(sheet, { preset: "plain", striped: false }).style, { preset: "plain", striped: false, bordered: true, compact: false })
})

group("copy and paste", () => {
	const sheet = S([["1", "=A1*2", ""], ["2", "=A2*2", ""], ["", "", ""]])
	const clip = deepFreeze(copyRange(sheet, R(0, 0, 1, 1)))
	eq("clip shape", [clip.rows, clip.cols, clip.origin, clip.merges, clip.values, clip.text], [2, 2, { r: 0, c: 0 }, [], [["1", "2"], ["2", "4"]], "1\t2\n2\t4"])
	eq("clip cells are the sheet's cells", clip.cells[1][1], sheet.cells[1][1])
	eq("copy outside the sheet", copyRange(sheet, R(9, 9)), null)

	const one = deepFreeze(copyRange(sheet, R(0, 1)))
	let result = pasteClip(sheet, one, R(2, 1))
	eq("formula moves with the paste", [raws(result.sheet)[2], result.range, result.error, result.truncated], [["", "=A3*2", ""], R(2, 1), null, false])
	eq("pasting left of column A gives #REF!", pasteClip(sheet, one, R(2, 0)).sheet.cells[2][0].raw, "=#REF!*2")
	ok("the input sheet is untouched", sheet.cells[2][1].raw === "")

	// A target that is a multiple of the clip is tiled.
	result = pasteClip(sheet, one, R(0, 2, 2, 2))
	eq("single cell fills the selection", [col(result.sheet, 2), result.range], [["=B1*2", "=B2*2", "=B3*2"], R(0, 2, 2, 2)])
	const pair = deepFreeze(copyRange(S([["a", "b"]]), R(0, 0, 0, 1)))
	const wide = S([["", "", "", ""], ["", "", "", ""], ["", "", "", ""]])
	eq("2 columns tile into 4 x 2 rows", raws(pasteClip(wide, pair, R(0, 0, 1, 3)).sheet), [["a", "b", "a", "b"], ["a", "b", "a", "b"], ["", "", "", ""]])
	eq("a row pasted on a column selection repeats downwards", raws(pasteClip(wide, pair, R(0, 1, 2, 1)).sheet), [["", "a", "b", ""], ["", "a", "b", ""], ["", "a", "b", ""]])
	result = pasteClip(wide, pair, R(0, 0, 0, 2))
	eq("a target that is no multiple takes one copy", [raws(result.sheet)[0], result.range], [["a", "b", "", ""], R(0, 0, 0, 1)])

	// The sheet grows when the paste runs past its end.
	const small = S([["x", "y"], ["=A1", "z"]])
	const block = deepFreeze(copyRange(small, R(0, 0, 1, 1)))
	result = pasteClip(small, block, R(1, 1))
	eq("grows by a row and a column", [result.sheet.rows, result.sheet.cols, raws(result.sheet), result.range], [3, 3, [["x", "y", ""], ["=A1", "x", "y"], ["", "=B2", "z"]], R(1, 1, 2, 2)])
	eq("column widths grow too", result.sheet.colWidths.length, 3)
	const edge = F(createSheet(MAX_ROWS, 2, { headerRows: 0 }))
	result = pasteClip(edge, block, R(MAX_ROWS - 1, 1))
	eq("growth stops at the limits and the rest is cut off", [result.sheet.rows, result.sheet.cols, result.range, result.sheet.cells[MAX_ROWS - 1][1].raw, result.truncated], [MAX_ROWS, 3, R(MAX_ROWS - 1, 1, MAX_ROWS - 1, 2), "x", true])

	// Styles and formats come along, the target's legacy attributes stay.
	const styledSource = F(setFormat(applyStyle(S([["5"]]), R(0, 0), { b: true }), R(0, 0), { type: "inr" }))
	const styledClip = deepFreeze(copyRange(styledSource, R(0, 0)))
	const target = F({ ...createSheet(1, 2, { headerRows: 0 }), cells: [[EMPTY_CELL, { ...EMPTY_CELL, raw: "old", s: { i: true }, attrs: { style: "padding:1px" } }]] })
	eq("paste replaces content, style and format, not attrs", pasteClip(target, styledClip, R(0, 1)).sheet.cells[0][1], { raw: "5", html: null, s: { b: true }, fmt: { type: "inr" }, attrs: { style: "padding:1px" } })
	eq("formatsOnly", pasteClip(target, styledClip, R(0, 1), { formatsOnly: true }).sheet.cells[0][1], { raw: "old", html: null, s: { b: true }, fmt: { type: "inr" }, attrs: { style: "padding:1px" } })
	eq("valuesOnly keeps the target's style", pasteClip(target, styledClip, R(0, 1), { valuesOnly: true }).sheet.cells[0][1], { raw: "5", html: null, s: { i: true }, fmt: null, attrs: { style: "padding:1px" } })
	eq("valuesOnly pastes results, not formulas", raws(pasteClip(sheet, clip, R(0, 1), { valuesOnly: true }).sheet), [["1", "1", "2"], ["2", "2", "4"], ["", "", ""]])
	const texty = S([['="12"&"3"', "=1/0", "=TRUE"]])
	eq("values of text, error and boolean results", copyRange(texty, R(0, 0, 0, 2)).values, [["'123", "#DIV/0!", "TRUE"]])
	const rich = F({ ...createSheet(1, 2, { headerRows: 0 }), cells: [[{ ...EMPTY_CELL, raw: "Bold", html: "<strong>Bold</strong>" }, EMPTY_CELL]] })
	eq("rich cells keep their markup when copied", pasteClip(rich, copyRange(rich, R(0, 0)), R(0, 1)).sheet.cells[0][1].html, "<strong>Bold</strong>")
	eq("an empty clip does nothing", pasteClip(sheet, null, R(0, 0)).sheet, sheet)
	ok("a target outside the limits does nothing", pasteClip(sheet, one, R(MAX_ROWS, 0)).sheet === sheet)
})

group("paste and merged cells", () => {
	const source = F(mergeCells(S([["a", "", "c"], ["", "", "f"], ["", "", ""]]), R(0, 0, 1, 1)))
	const clip = deepFreeze(copyRange(source, R(0, 0)))
	eq("copying one merged cell copies all of it", [clip.rows, clip.cols, clip.merges], [2, 2, [{ r: 0, c: 0, rs: 2, cs: 2 }]])
	const empty = F(createSheet(4, 4, { headerRows: 0 }))
	let result = pasteClip(empty, clip, R(1, 1))
	eq("the merged cell is recreated", [result.sheet.merges, result.sheet.cells[1][1].raw, result.range], [[{ r: 1, c: 1, rs: 2, cs: 2 }], "a", R(1, 1, 2, 2)])
	result = pasteClip(empty, clip, R(0, 0, 3, 3))
	eq("tiled merges", result.sheet.merges.length, 4)

	const targetMerged = F(mergeCells(S([["x", "y", "z"], ["p", "q", "r"]]), R(0, 1, 1, 2)))
	const single = deepFreeze(copyRange(S([["new"]]), R(0, 0)))
	result = pasteClip(targetMerged, single, R(0, 1, 1, 2))
	eq("a single value pasted on a merged cell keeps the merge", [result.sheet.merges, raws(result.sheet), result.range], [[{ r: 0, c: 1, rs: 2, cs: 2 }], [["x", "new", ""], ["p", "", ""]], R(0, 1)])
	const column = deepFreeze(copyRange(S([["1"], ["2"]]), R(0, 0, 1, 0)))
	result = pasteClip(targetMerged, column, R(0, 1))
	eq("pasting cells over a merge splits it", [result.sheet.merges, raws(result.sheet)], [[], [["x", "1", ""], ["p", "2", ""]]])
	result = pasteClip(targetMerged, column, R(0, 1), { valuesOnly: true })
	eq("valuesOnly keeps merges and skips covered cells", [result.sheet.merges.length, raws(result.sheet)], [1, [["x", "1", ""], ["p", "", ""]]])
	const headed = F(createSheet(3, 2, { headerRows: 1 }))
	const tall = deepFreeze(copyRange(F(mergeCells(S([["a"], [""]]), R(0, 0, 1, 0))), R(0, 0)))
	eq("a pasted merge may not cross the header", pasteClip(headed, tall, R(0, 0)).sheet.merges, [])
	eq("but is recreated in the body", pasteClip(headed, tall, R(1, 0)).sheet.merges, [{ r: 1, c: 0, rs: 2, cs: 1 }])
})

group("cut and paste", () => {
	const sheet = S([["1", "2", "=A1+B1", ""], ["=A1*10", "=SUM(A1:B1)", "=C1", ""], ["", "", "", ""]])
	const source = R(0, 0, 0, 2)
	const clip = deepFreeze(copyRange(sheet, source))
	let result = pasteClip(sheet, clip, R(2, 1), { cut: { sourceRange: source } })
	eq("cells move, their formulas and formulas pointing at them follow", raws(result.sheet), [["", "", "", ""], ["=B3*10", "=SUM(B3:C3)", "=D3", ""], ["", "1", "2", "=B3+C3"]])
	eq("pasted range", [result.range, result.error], [R(2, 1, 2, 3), null])
	eq("values are unchanged by the move", shown(result.sheet)[1], ["10", "3", "3", ""])

	// Excel: a moved formula keeps pointing at cells that did not move.
	const total = S([["5", "6", "=A1+B1"], ["", "", ""]])
	result = pasteClip(total, copyRange(total, R(0, 2)), R(1, 2), { cut: { sourceRange: R(0, 2) } })
	eq("references to cells that stayed are not shifted", raws(result.sheet), [["5", "6", ""], ["", "", "=A1+B1"]])

	// Overlapping move: only cells outside the new place are emptied.
	const line = S([["a", "b", "c", "d"]])
	result = pasteClip(line, copyRange(line, R(0, 0, 0, 1)), R(0, 1), { cut: { sourceRange: R(0, 0, 0, 1) } })
	eq("overlapping move", raws(result.sheet), [["", "a", "b", "d"]])
	result = pasteClip(line, copyRange(line, R(0, 0)), R(0, 0), { cut: { sourceRange: R(0, 0) } })
	ok("moving onto itself changes nothing", result.sheet === line)

	// Formats move, the legacy look of the position stays.
	const styled = F({ ...createSheet(1, 2, { headerRows: 0 }), cells: [[{ raw: "x", html: null, s: { b: true }, fmt: { type: "inr" }, attrs: { style: "padding:1px" } }, { ...EMPTY_CELL, attrs: { style: "padding:2px" } }]] })
	result = pasteClip(styled, copyRange(styled, R(0, 0)), R(0, 1), { cut: { sourceRange: R(0, 0) } })
	eq("source is emptied but keeps attrs", result.sheet.cells[0], [{ ...EMPTY_CELL, attrs: { style: "padding:1px" } }, { raw: "x", html: null, s: { b: true }, fmt: { type: "inr" }, attrs: { style: "padding:2px" } }])

	const merged = F(mergeCells(S([["m", "", "x"], ["", "", ""], ["", "", ""]]), R(0, 0, 0, 1)))
	result = pasteClip(merged, copyRange(merged, R(0, 0)), R(2, 1), { cut: { sourceRange: R(0, 0, 0, 1) } })
	eq("merged cells move", [result.sheet.merges, raws(result.sheet)[2]], [[{ r: 2, c: 1, rs: 1, cs: 2 }], ["", "m", ""]])

	result = pasteClip(sheet, clip, R(2, 2), { cut: { sourceRange: source } })
	eq("a move grows the sheet", [result.sheet.cols, raws(result.sheet)[2]], [5, ["", "", "1", "2", "=C3+D3"]])
	const full = F(setCellInput(createSheet(2, MAX_COLS, { headerRows: 0 }), 0, 0, "a"))
	const two = copyRange(full, R(0, 0, 0, 1))
	result = pasteClip(full, two, R(1, MAX_COLS - 1), { cut: { sourceRange: R(0, 0, 0, 1) } })
	ok("a move that does not fit is refused with a message", result.sheet === full && typeof result.error === "string" && result.error.length > 0)
})

group("clipboard text", () => {
	eq("simple", parseClipboardText("a\tb\nc\td"), [["a", "b"], ["c", "d"]])
	eq("CRLF and a trailing line break", parseClipboardText("a\tb\r\nc\td\r\n"), [["a", "b"], ["c", "d"]])
	eq("a single trailing LF adds no row", parseClipboardText("a\n"), [["a"]])
	eq("an empty line in the middle is a row", parseClipboardText("a\n\nb"), [["a"], [""], ["b"]])
	eq("two trailing line breaks keep one empty row", parseClipboardText("a\n\n"), [["a"], [""]])
	eq("empty cells", parseClipboardText("a\t\tb\n\t\t"), [["a", "", "b"], ["", "", ""]])
	eq("quoted cell with a line break", parseClipboardText('"line 1\nline 2"\tb'), [["line 1\nline 2", "b"]])
	eq("quoted cell with a tab and doubled quotes", parseClipboardText('"a\tb ""quoted"""\tc\r\n'), [['a\tb "quoted"', "c"]])
	eq("quotes inside a cell are literal", parseClipboardText('5" pipe\tsaid "hi"'), [['5" pipe', 'said "hi"']])
	eq("a quote that does not close the cell is literal", parseClipboardText('"hello" world\tx'), [['"hello" world', "x"]])
	eq("an unterminated quote is literal", parseClipboardText('"abc\tx'), [['"abc', "x"]])
	eq("ragged rows are padded", parseClipboardText("a\tb\tc\nd"), [["a", "b", "c"], ["d", "", ""]])
	eq("a lone CR ends a row", parseClipboardText("a\rb"), [["a"], ["b"]])
	eq("single value", parseClipboardText("hello"), [["hello"]])
	eq("empty text", [parseClipboardText(""), parseClipboardText(null)], [[], []])
	eq("quoted empty cell", parseClipboardText('""\tx'), [["", "x"]])

	const sheet = S([["Item", "₹1,200", "=B1*2"], ["line 1\nline 2", '"quoted"', "tab\there"], ['mid "quote"', "12.5%", ""]])
	const calc = createSheetCalc(sheet)
	const tsv = rangeToTSV(sheet, R(0, 0, 2, 2), calc)
	eq("TSV of displayed values", tsv, 'Item\t₹1,200\t2400\n"line 1\nline 2"\t"""quoted"""\t"tab\there"\nmid "quote"\t12.5%\t')
	eq("TSV round trip", parseClipboardText(tsv), [["Item", "₹1,200", "2400"], ["line 1\nline 2", '"quoted"', "tab\there"], ['mid "quote"', "12.5%", ""]])
	eq("TSV of formulas", rangeToTSV(sheet, R(0, 1, 0, 2), calc, { formulas: true }), "1200\t=B1*2")
	eq("TSV of one cell", rangeToTSV(sheet, R(0, 0), calc), "Item")
	eq("TSV outside the sheet", rangeToTSV(sheet, R(9, 9), calc), "")
	const merged = F(mergeCells(S([["a", "b"], ["c", "d"]]), R(0, 0, 0, 1)))
	eq("covered cells copy as empty", rangeToTSV(merged, R(0, 0, 1, 1), createSheetCalc(merged)), "a\t\nc\td")

	// pasteText reads values like typing.
	const blank = F(createSheet(2, 2, { headerRows: 0 }))
	let result = pasteText(blank, parseClipboardText("Tea\t₹1,200\r\nGST\t18%\r\n"), R(0, 0))
	eq("numbers and percentages are recognised", [raws(result.sheet), result.sheet.cells[0][1].fmt, result.sheet.cells[1][1].fmt, result.range], [[["Tea", "1200"], ["GST", "0.18"]], { type: "inr", decimals: 0 }, { type: "percent", decimals: 0 }, R(0, 0, 1, 1)])
	result = pasteText(blank, [["x"]], R(0, 0, 1, 1))
	eq("a single value fills the selection", raws(result.sheet), [["x", "x"], ["x", "x"]])
	result = pasteText(blank, [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"]], R(1, 1))
	eq("the sheet grows", [result.sheet.rows, result.sheet.cols, raws(result.sheet)[3], result.range, result.truncated], [4, 4, ["", "7", "8", "9"], R(1, 1, 3, 3), false])
	const tooWide = pasteText(blank, [new Array(MAX_COLS + 3).fill("v")], R(0, 0))
	eq("text wider than the limit is cut off and reported", [tooWide.sheet.cols, tooWide.truncated, tooWide.range], [MAX_COLS, true, R(0, 0, 0, MAX_COLS - 1)])
	eq("pasted totals take the format of the pasted amounts", pasteText(blank, [["₹5"], ["₹6"], ["=SUM(A1:A2)"]], R(0, 0)).sheet.cells[2][0].fmt, { type: "inr", decimals: 0 })
	const styled = F(applyStyle(blank, R(0, 0), { b: true }))
	eq("target styles are kept", pasteText(styled, [["v"]], R(0, 0)).sheet.cells[0][0], { ...EMPTY_CELL, raw: "v", s: { b: true } })
	eq("empty values clear cells", raws(pasteText(S([["a", "b"]]), [["", "x"]], R(0, 0)).sheet), [["", "x"]])
	ok("nothing to paste returns the same sheet", pasteText(blank, [], R(0, 0)).sheet === blank && pasteText(blank, null, R(0, 0)).sheet === blank)
	const mergedTarget = F(mergeCells(S([["x", "y"], ["p", "q"]]), R(0, 0, 0, 1)))
	eq("one value into a merged cell keeps the merge", [pasteText(mergedTarget, [["n"]], R(0, 0, 0, 1)).sheet.merges.length, raws(pasteText(mergedTarget, [["n"]], R(0, 0, 0, 1)).sheet)[0]], [1, ["n", ""]])
	eq("several values over a merged cell split it", [pasteText(mergedTarget, [["1", "2"]], R(0, 0)).sheet.merges, raws(pasteText(mergedTarget, [["1", "2"]], R(0, 0)).sheet)[0]], [[], ["1", "2"]])
})

group("fill", () => {
	const down = (values, count, opts) => {
		const sheet = S([...values.map((v) => [v]), ...new Array(count).fill([""])])
		return col(fillRange(sheet, R(0, 0, values.length - 1, 0), R(0, 0, values.length + count - 1, 0), opts), 0).slice(values.length)
	}
	const up = (values, count) => {
		const sheet = S([...new Array(count).fill([""]), ...values.map((v) => [v])])
		return col(fillRange(sheet, R(count, 0, count + values.length - 1, 0), R(0, 0, count + values.length - 1, 0)), 0).slice(0, count)
	}
	const right = (values, count) => {
		const sheet = S([[...values, ...new Array(count).fill("")]])
		return row(fillRange(sheet, R(0, 0, 0, values.length - 1), R(0, 0, 0, values.length + count - 1)), 0).slice(values.length)
	}
	const left = (values, count) => {
		const sheet = S([[...new Array(count).fill(""), ...values]])
		return row(fillRange(sheet, R(0, count, 0, count + values.length - 1), R(0, 0, 0, count + values.length - 1)), 0).slice(0, count)
	}

	eq("one number copies", down(["7"], 3), ["7", "7", "7"])
	eq("1, 2 continues", down(["1", "2"], 3), ["3", "4", "5"])
	eq("5, 10 continues", down(["5", "10"], 2), ["15", "20"])
	eq("decreasing", down(["10", "8"], 3), ["6", "4", "2"])
	eq("decimals without binary noise", down(["0.1", "0.2"], 3), ["0.3", "0.4", "0.5"])
	eq("three numbers with a constant step", down(["2", "4", "6"], 2), ["8", "10"])
	eq("numbers without a constant step repeat", down(["1", "2", "4"], 4), ["1", "2", "4", "1"])
	eq("series upwards", up(["1", "2"], 3), ["-2", "-1", "0"])
	eq("series to the right", right(["1", "3"], 3), ["5", "7", "9"])
	eq("series to the left", left(["10", "20"], 2), ["-10", "0"])

	eq("text ending in a number", down(["Item 1"], 3), ["Item 2", "Item 3", "Item 4"])
	eq("text counter with a step", down(["Item 1", "Item 3"], 2), ["Item 5", "Item 7"])
	eq("counter upwards", up(["Item 5"], 2), ["Item 3", "Item 4"])
	eq("counter to the right", right(["Week 9"], 2), ["Week 10", "Week 11"])
	eq("counter to the left", left(["Step 3"], 2), ["Step 1", "Step 2"])
	eq("leading zeros are kept", down(["Week 08"], 3), ["Week 09", "Week 10", "Week 11"])
	eq("codes", down(["GSTR-1"], 2), ["GSTR-2", "GSTR-3"])
	eq("financial years", down(["2022-23"], 2), ["2022-24", "2022-25"])
	eq("a number at the start is copied", down(["194C"], 2), ["194C", "194C"])
	eq("quarters wrap around", down(["Q3"], 3), ["Q4", "Q1", "Q2"])
	eq("quarters upwards", up(["Q1"], 2), ["Q3", "Q4"])
	eq("text numbers stay text", down(["'007"], 2), ["008", "009"])
	eq("apostrophe numbers stay text", down(["'12"], 1), ["'13"])
	eq("different counters advance per repeat", down(["A1", "B1"], 4), ["A2", "B2", "A3", "B3"])
	eq("mixed pattern", down(["Item 1", "x"], 4), ["Item 2", "x", "Item 3", "x"])

	eq("short day names", down(["Mon"], 7), ["Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Mon"])
	eq("long day names", down(["Friday"], 3), ["Saturday", "Sunday", "Monday"])
	eq("day names keep their case", [down(["MON"], 1), down(["monday"], 1)], [["TUE"], ["tuesday"]])
	eq("day names with a step", down(["Mon", "Wed"], 3), ["Fri", "Sun", "Tue"])
	eq("day names upwards", up(["Wed"], 3), ["Sun", "Mon", "Tue"])
	eq("day names to the right", right(["Sat"], 2), ["Sun", "Mon"])
	eq("day names to the left", left(["Mon"], 2), ["Sat", "Sun"])
	eq("short month names", down(["Nov"], 3), ["Dec", "Jan", "Feb"])
	eq("long month names", down(["January"], 2), ["February", "March"])
	eq("May alone is short", down(["May"], 2), ["Jun", "Jul"])
	eq("May after April is long", down(["April", "May"], 2), ["June", "July"])
	eq("months with a step", down(["Jan", "Apr"], 3), ["Jul", "Oct", "Jan"])
	eq("months upwards", up(["Mar"], 3), ["Dec", "Jan", "Feb"])
	eq("months to the right", right(["DEC"], 2), ["JAN", "FEB"])
	eq("months to the left", left(["feb"], 2), ["dec", "jan"])
	eq("days backwards", down(["Wed", "Tue"], 2), ["Mon", "Sun"])

	eq("plain text repeats", down(["a", "b"], 5), ["a", "b", "a", "b", "a"])
	eq("plain text repeats upwards, ending next to the source", up(["a", "b", "c"], 4), ["c", "a", "b", "c"])
	eq("booleans copy", down(["TRUE"], 2), ["TRUE", "TRUE"])
	eq("series: false copies only", [down(["1", "2"], 3, { series: false }), down(["Item 1"], 2, { series: false }), down(["Mon"], 1, { series: false })], [["1", "2", "1"], ["Item 1", "Item 1"], ["Mon"]])

	// Formulas are shifted for every target cell, in all four directions.
	const grid = S([["", "", "", ""], ["", "=A1+$A$1", "", ""], ["", "", "", ""], ["", "", "", ""]])
	eq("formula down", col(fillRange(grid, R(1, 1), R(1, 1, 3, 1)), 1), ["", "=A1+$A$1", "=A2+$A$1", "=A3+$A$1"])
	eq("formula up", col(fillRange(grid, R(1, 1), R(0, 1, 1, 1)), 1)[0], "=#REF!+$A$1")
	eq("formula right", row(fillRange(grid, R(1, 1), R(1, 1, 1, 3)), 1), ["", "=A1+$A$1", "=B1+$A$1", "=C1+$A$1"])
	eq("formula left", row(fillRange(grid, R(1, 1), R(1, 0, 1, 1)), 1)[0], "=#REF!+$A$1")
	eq("formulas are shifted even with series: false", col(fillRange(grid, R(1, 1), R(1, 1, 2, 1), { series: false }), 1)[2], "=A2+$A$1")
	const mixed = S([["1", "=A1*2"], ["2", "=A2*2"], ["", ""], ["", ""]])
	eq("several columns fill independently", raws(fillRange(mixed, R(0, 0, 1, 1), R(0, 0, 3, 1))).slice(2), [["3", "=A3*2"], ["4", "=A4*2"]])

	// Styles and formats come along; the target's legacy attributes stay.
	const styled = F({ ...createSheet(3, 1, { headerRows: 0 }), cells: [[{ raw: "1000", html: null, s: { b: true }, fmt: { type: "inr", decimals: 0 }, attrs: null }], [{ raw: "2000", html: null, s: { i: true }, fmt: { type: "inr", decimals: 0 }, attrs: null }], [{ ...EMPTY_CELL, attrs: { style: "padding:3px" } }]] })
	eq("style, format and attrs", fillRange(styled, R(0, 0, 1, 0), R(0, 0, 2, 0)).cells[2][0], { raw: "3000", html: null, s: { b: true }, fmt: { type: "inr", decimals: 0 }, attrs: { style: "padding:3px" } })
	const typed = S([["Rs. 1,000"], ["Rs. 2,000"], [""]])
	const series = fillRange(typed, R(0, 0, 1, 0), R(0, 0, 2, 0))
	eq("typed currency continues as currency", [series.cells[2][0].raw, shown(series)[2][0]], ["3000", "₹3,000"])

	// Dragging in both directions at once fills down first, then across.
	const corner = S([["1", ""], ["", ""]])
	eq("two directions", raws(fillRange(corner, R(0, 0), R(0, 0, 1, 1))), [["1", "1"], ["1", "1"]])
	ok("a target that is the source changes nothing", fillRange(corner, R(0, 0), R(0, 0)) === corner)
	ok("a target that does not contain the source changes nothing", fillRange(corner, R(0, 0), R(1, 1)) === corner)

	// Merged cells.
	const merged = F(mergeCells(S([["a", "", "c"], ["x", "y", "z"], ["", "", ""], ["", "", ""]]), R(0, 0, 0, 1)))
	const filledMerged = fillRange(merged, R(0, 0, 0, 2), R(0, 0, 2, 2))
	eq("source merges are repeated", [filledMerged.merges, raws(filledMerged)[2]], [[{ r: 0, c: 0, rs: 1, cs: 2 }, { r: 1, c: 0, rs: 1, cs: 2 }, { r: 2, c: 0, rs: 1, cs: 2 }], ["a", "", "c"]])
	const targetMerged = F(mergeCells(S([["1", ""], ["p", "q"], ["r", "s"]]), R(1, 0, 2, 0)))
	eq("merges in the filled area are split", fillRange(targetMerged, R(0, 0), R(0, 0, 2, 0)).merges, [])

	// Ctrl+D / Ctrl+R.
	const table = S([["1", "=A1*2", "x"], ["", "", ""], ["", "", ""]])
	eq("fillDown copies the first row", raws(fillDown(table, R(0, 0, 2, 1))), [["1", "=A1*2", "x"], ["1", "=A2*2", ""], ["1", "=A3*2", ""]])
	eq("fillDown on one row copies the row above", raws(fillDown(table, R(1, 0, 1, 2)))[1], ["1", "=A2*2", "x"])
	ok("fillDown on the first row does nothing", fillDown(table, R(0, 0)) === table)
	eq("fillRight copies the first column", raws(fillRight(S([["5", "", ""], ["=A1", "", ""]]), R(0, 0, 1, 2))), [["5", "5", "5"], ["=A1", "=B1", "=C1"]])
	eq("fillRight on one column copies the column to its left", col(fillRight(table, R(0, 2, 1, 2)), 2), ["=B1*2", "", ""])
	ok("fillRight on the first column does nothing", fillRight(table, R(0, 0, 2, 0)) === table)
})

group("sort", () => {
	const order = (values, direction = "asc") => {
		const sheet = S(values.map((v) => [v]))
		return col(sortRows(sheet, 0, direction).sheet, 0)
	}
	eq("numbers", order(["10", "9", "-1", "100"]), ["-1", "9", "10", "100"])
	eq("numbers descending", order(["10", "9", "-1", "100"], "desc"), ["100", "10", "9", "-1"])
	eq("formatted numbers sort by value", order(["₹1,200", "₹900", "Rs. 50"]), ["Rs. 50", "900", "1200"])
	eq("text is case-insensitive", order(["banana", "Apple", "cherry"]), ["Apple", "banana", "cherry"])
	eq("text is natural", order(["Item 10", "Item 2", "Item 1"]), ["Item 1", "Item 2", "Item 10"])
	eq("numbers < text < booleans < errors, blanks last", order(["b", "", "TRUE", "=1/0", "5", "a", "FALSE", "1"]), ["1", "5", "a", "b", "FALSE", "TRUE", "=1/0", ""])
	eq("descending reverses everything but blanks", order(["b", "", "TRUE", "=1/0", "5", "a", "FALSE", "1"], "desc"), ["=1/0", "TRUE", "FALSE", "b", "a", "5", "1", ""])
	eq("text that looks like a number sorts as text", order(["'5", "10", "apple"]), ["10", "'5", "apple"])

	const table = S([["Name", "Amt"], ["b", "2"], ["a", "2"], ["c", "1"], ["d", ""]], { headerRows: 1 })
	eq("the header row stays", col(sortRows(table, 1, "asc").sheet, 0), ["Name", "c", "b", "a", "d"])
	eq("stable when descending too", col(sortRows(table, 1, "desc").sheet, 0), ["Name", "b", "a", "c", "d"])
	eq("whole rows move", raws(sortRows(table, 0, "desc").sheet), [["Name", "Amt"], ["d", ""], ["c", "1"], ["b", "2"], ["a", "2"]])
	const sorted = S([["a"], ["b"]])
	ok("already sorted returns the same sheet", sortRows(sorted, 0, "asc").sheet === sorted)
	eq("no error by default", sortRows(table, 0).error, null)
	ok("a column outside the sheet does nothing", sortRows(table, 9, "asc").sheet === table)

	eq("only the rows of a range", col(sortRows(S([["3"], ["2"], ["1"], ["0"]]), 0, "asc", { range: R(0, 0, 2, 0) }).sheet, 0), ["1", "2", "3", "0"])
	eq("a one-row range sorts the whole body", col(sortRows(S([["3"], ["2"], ["1"]]), 0, "asc", { range: R(1, 0) }).sheet, 0), ["1", "2", "3"])
	eq("a range never includes the header", col(sortRows(table, 0, "desc", { range: R(0, 0, 2, 1) }).sheet, 0), ["Name", "b", "a", "c", "d"])

	// Styles travel with their row; formulas keep pointing at their own row.
	const styled = F(applyStyle(S([["2", "=A1*10"], ["1", "=A2*10"], ["3", "=A3*10+$A$1"]]), R(0, 0, 0, 1), { b: true }))
	const result = sortRows(styled, 0, "asc").sheet
	eq("formulas are shifted with their row", raws(result), [["1", "=A1*10"], ["2", "=A2*10"], ["3", "=A3*10+$A$1"]])
	eq("values after sorting", shown(result).map((r) => r[1]), ["10", "20", "31"])
	eq("styles move with the row", result.cells.map((r) => Boolean(r[0].s.b)), [false, true, false])
	eq("sorting by a formula column uses its value", col(sortRows(S([["3", "=A1*-1"], ["1", "=A2*-1"], ["2", "=A3*-1"]]), 1, "asc").sheet, 0), ["3", "2", "1"])
	ok("rows that do not move are shared", result.cells[2] === styled.cells[2])

	// Merged cells.
	const wide = F(mergeCells(S([["b", "x", "y"], ["a", "p", "q"]]), R(0, 1, 0, 2)))
	const wideSorted = sortRows(wide, 0, "asc")
	eq("a merge inside one row moves with it", [wideSorted.sheet.merges, raws(wideSorted.sheet), wideSorted.error], [[{ r: 1, c: 1, rs: 1, cs: 2 }], [["a", "p", "q"], ["b", "x", ""]], null])
	const tall = F(mergeCells(S([["b", "x"], ["a", "y"], ["c", "z"]]), R(0, 1, 1, 1)))
	const refused = sortRows(tall, 0, "asc")
	ok("a merge across rows refuses the sort", refused.sheet === tall && typeof refused.error === "string" && refused.error.length > 0)
	const outside = F(mergeCells(S([["h", "h2"], ["x", ""], ["b", "1"], ["a", "2"]]), R(0, 0, 1, 0)))
	eq("merges outside the sorted rows do not matter", col(sortRows(outside, 1, "desc", { range: R(2, 0, 3, 1) }).sheet, 0), ["h", "", "a", "b"])
})

group("status bar and AutoSum", () => {
	const sheet = S([["Item", "Amount"], ["Tea", "₹1,200"], ["Coffee", "Rs. 800"], ["", "0.1"], ["Err", "=1/0"], ["Sum", "=SUM(B2:B4)"], ["text number", "'5"]])
	const calc = createSheetCalc(sheet)
	eq("stats", selectionStats(sheet, R(0, 0, 6, 1), calc), { count: 13, numericCount: 4, sum: 4000.2, average: 1000.05, min: 0.1, max: 2000.1 })
	eq("no numbers", selectionStats(sheet, R(0, 0, 1, 0), calc), { count: 2, numericCount: 0, sum: null, average: null, min: null, max: null })
	eq("empty selection", selectionStats(sheet, R(3, 0), calc), { count: 0, numericCount: 0, sum: null, average: null, min: null, max: null })
	const noisy = S([["0.1"], ["0.2"]])
	eq("sum without binary noise", selectionStats(noisy, R(0, 0, 1, 0), createSheetCalc(noisy)).sum, 0.3)
	eq("outside the sheet", selectionStats(sheet, R(50, 50), calc).count, 0)

	eq("AutoSum takes the numbers above", autoSumFormula(sheet, 4, 1, calc), "=SUM(B2:B4)")
	const acrossSheet = S([["Q1", "10", "20", ""]])
	eq("AutoSum takes the numbers to the left", autoSumFormula(acrossSheet, 0, 3), "=SUM(B1:C1)")
	eq("AutoSum with nothing to add", autoSumFormula(sheet, 0, 0, calc), null)
	const headed = S([["2024", "x"], ["5", ""], ["6", ""], ["", ""]], { headerRows: 1 })
	eq("AutoSum never includes the header row", autoSumFormula(headed, 3, 0), "=SUM(A2:A3)")
})

group("find and replace", () => {
	const sheet = S([["GST rate", "18%", "=B1*100"], ["gst paid", "₹1,800", "GST"], ["Other", "1800", ""]])
	eq("find is case-insensitive and in reading order", findAll(sheet, "gst"), [{ r: 0, c: 0 }, { r: 1, c: 0 }, { r: 1, c: 2 }])
	eq("match case", findAll(sheet, "GST", { matchCase: true }), [{ r: 0, c: 0 }, { r: 1, c: 2 }])
	eq("whole cell", findAll(sheet, "gst", { wholeCell: true }), [{ r: 1, c: 2 }])
	eq("searches what is shown", findAll(sheet, "1,800"), [{ r: 1, c: 1 }])
	eq("shown formula results, but not across a thousands separator", findAll(sheet, "18"), [{ r: 0, c: 1 }, { r: 0, c: 2 }, { r: 2, c: 1 }])
	eq("in formulas", findAll(sheet, "B1", { inFormulas: true }), [{ r: 0, c: 2 }])
	eq("in formulas searches what was typed", findAll(sheet, "1800", { inFormulas: true }), [{ r: 1, c: 1 }, { r: 2, c: 1 }])
	eq("special characters are literal", findAll(S([["a.b"], ["axb"], ["(x)"]]), "a.b"), [{ r: 0, c: 0 }])
	eq("empty query", findAll(sheet, ""), [])
	eq("within a range", findAll(sheet, "gst", { range: R(1, 0, 2, 2) }), [{ r: 1, c: 0 }, { r: 1, c: 2 }])
	const merged = F(mergeCells(S([["x", ""], ["x", "x"]]), R(0, 0, 0, 1)))
	eq("cells hidden by a merge are skipped", findAll(merged, "x"), [{ r: 0, c: 0 }, { r: 1, c: 0 }, { r: 1, c: 1 }])

	let result = replaceAll(sheet, "gst", "VAT")
	eq("replaceAll", [raws(result.sheet).map((r) => r[0]), result.sheet.cells[1][2].raw, result.count], [["VAT rate", "VAT paid", "Other"], "VAT", 3])
	result = replaceAll(sheet, "18", "20")
	eq("replaced numbers are read again, formulas are left alone", [raws(result.sheet), result.sheet.cells[0][1].fmt, shown(result.sheet)[1][1], result.count], [[["GST rate", "0.2", "=B1*100"], ["gst paid", "1800", "GST"], ["Other", "2000", ""]], { type: "percent", decimals: 0 }, "₹1,800", 2])
	result = replaceAll(sheet, "1,800", "2,500")
	eq("a replaced amount keeps its format", [result.sheet.cells[1][1], shown(result.sheet)[1][1], result.count], [{ ...EMPTY_CELL, raw: "2500", fmt: { type: "inr", decimals: 0 } }, "₹2,500", 1])
	result = replaceAll(sheet, "B1", "B2", { inFormulas: true })
	eq("replace in formulas", [result.sheet.cells[0][2].raw, result.count], ["=B2*100", 1])
	result = replaceAll(sheet, "GST", "x", { wholeCell: true, matchCase: true })
	eq("whole cell replace", [result.sheet.cells[1][2].raw, result.sheet.cells[0][0].raw, result.count], ["x", "GST rate", 1])
	eq("every occurrence in a cell", replaceAll(S([["a-a-a"]]), "a", "b").sheet.cells[0][0].raw, "b-b-b")
	eq("$ in the replacement is literal", replaceAll(S([["cost"]]), "cost", "$& $1").sheet.cells[0][0].raw, "$& $1")
	result = replaceAll(sheet, "zzz", "y")
	ok("no match returns the same sheet", result.sheet === sheet && result.count === 0)
	result = replaceAll(sheet, "gst", "VAT", { range: R(0, 0, 0, 2) })
	eq("replace within a range", [result.count, result.sheet.cells[1][0].raw], [1, "gst paid"])
	result = replaceOne(sheet, 1, 0, "gst", "VAT")
	eq("replaceOne", [result.sheet.cells[1][0].raw, result.sheet.cells[0][0].raw, result.count], ["VAT paid", "GST rate", 1])
	eq("replaceOne without a match", [replaceOne(sheet, 2, 0, "gst", "VAT").count, replaceOne(sheet, 0, 2, "100", "5").count, replaceOne(sheet, 9, 9, "a", "b").count], [0, 0, 0])
	eq("replaceOne in a formula", replaceOne(sheet, 0, 2, "100", "5", { inFormulas: true }).sheet.cells[0][2].raw, "=B1*5")
	eq("replacing with nothing", replaceAll(S([["a b"]]), " b", "").sheet.cells[0][0].raw, "a")
})

group("CSV", () => {
	eq("simple", parseCSV("a,b\nc,d"), [["a", "b"], ["c", "d"]])
	eq("CRLF, trailing line break and BOM", parseCSV("﻿a,b\r\nc,d\r\n"), [["a", "b"], ["c", "d"]])
	eq("quoted fields", parseCSV('"Smith, John","said ""hi""","line 1\nline 2"\n1,2,3'), [["Smith, John", 'said "hi"', "line 1\nline 2"], ["1", "2", "3"]])
	eq("empty fields", parseCSV("a,,c\n,,"), [["a", "", "c"], ["", "", ""]])
	eq("quoted empty field", parseCSV('"",x'), [["", "x"]])
	eq("semicolons are detected", parseCSV("a;b;c\n1,5;2,5;3"), [["a", "b", "c"], ["1,5", "2,5", "3"]])
	eq("tabs are detected", parseCSV("a\tb\n1\t2"), [["a", "b"], ["1", "2"]])
	eq("commas win when both appear consistently", parseCSV("a,b;c\n1,2;3"), [["a", "b;c"], ["1", "2;3"]])
	eq("a single column", parseCSV("a\nb\n"), [["a"], ["b"]])
	eq("ragged rows are padded", parseCSV("a,b,c\nd"), [["a", "b", "c"], ["d", "", ""]])
	eq("spaces are kept", parseCSV(" a , b "), [[" a ", " b "]])
	eq("empty input", [parseCSV(""), parseCSV(null)], [[], []])

	const sheet = S([["Item", "Amount", "Note"], ["Tea, green", "₹1,200", 'said "hi"'], ["=1+1", "12.5%", "two\nlines"], [" padded ", "", ""]])
	const calc = createSheetCalc(sheet)
	const csv = toCSV(sheet, calc)
	eq("toCSV", csv, 'Item,Amount,Note\r\n"Tea, green","₹1,200","said ""hi"""\r\n2,12.5%,"two\nlines"\r\n" padded ",,')
	eq("CSV round trip", parseCSV(csv), [["Item", "Amount", "Note"], ["Tea, green", "₹1,200", 'said "hi"'], ["2", "12.5%", "two\nlines"], [" padded ", "", ""]])
	eq("toCSV with formulas", toCSV(sheet, calc, { formulas: true, range: R(2, 0, 2, 1) }), "=1+1,12.5%")
	const imported = sheetFromMatrix(parseCSV(csv), { headerRows: 1 })
	eq("importing a CSV", [imported.rows, imported.cols, imported.headerRows, imported.cells[1][1].fmt, imported.cells[2][0].raw], [4, 3, 1, { type: "inr", decimals: 0 }, "2"])
})

group("HTML output", () => {
	let sheet = sheetFromMatrix([["Item", "Amount"], ["Tea & <coffee>", "₹1,200"], ["Total", "=SUM(B2:B2)"]])
	sheet = F(applyStyle(sheet, R(2, 0), { b: true }))
	eq(
		"header, body, format, formula and escaping",
		sheetToTableHtml(sheet),
		'<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Item</th><th>Amount</th></tr></thead>' +
			'<tbody><tr><td>Tea &amp; &lt;coffee&gt;</td><td data-fmt="inr:0">₹1,200</td></tr>' +
			'<tr><td><b>Total</b></td><td data-formula="=SUM(B2:B2)" data-fmt="inr:0">₹1,200</td></tr></tbody></table></div>'
	)

	const styled = F(applyStyle(S([["x"]]), R(0, 0), { b: true, i: true, u: true, st: true, al: "center", va: "middle", fg: "#fff", bg: "#0b1972", fs: 20, wrap: false }))
	eq(
		"every style",
		sheetToTableHtml(styled),
		'<div class="blog-table-wrap"><table class="blog-table"><tbody><tr>' +
			'<td style="text-align:center;vertical-align:middle;color:#fff;background-color:#0b1972;font-size:20px;white-space:nowrap"><b><i><u><s>x</s></u></i></b></td>' +
			"</tr></tbody></table></div>"
	)
	eq("cellInlineStyle", cellInlineStyle(styled.cells[0][0]), "text-align:center;vertical-align:middle;color:#fff;background-color:#0b1972;font-size:20px;white-space:nowrap")
	eq("unsafe style values never reach the output", cellInlineStyle({ ...EMPTY_CELL, s: { fg: 'red" onclick="x', bg: "red;position:fixed", al: "x", fs: "big" } }), "")

	const merged = F(mergeCells(mergeCells(S([["a", "", "c"], ["d", "e", ""], ["g", "h", ""]]), R(0, 0, 0, 1)), R(1, 2, 2, 2)))
	eq(
		"merged cells",
		sheetToTableHtml(merged),
		'<div class="blog-table-wrap"><table class="blog-table"><tbody>' +
			'<tr><td colspan="2">a</td><td>c</td></tr><tr><td>d</td><td>e</td><td rowspan="2"><br></td></tr><tr><td>g</td><td>h</td></tr>' +
			"</tbody></table></div>"
	)

	const quotes = S([['="He said ""hi"""&" <ok>"', "line 1\nline 2", ""]])
	eq(
		"attribute escaping, line breaks and empty cells",
		sheetToTableHtml(quotes),
		'<div class="blog-table-wrap"><table class="blog-table"><tbody><tr>' +
			'<td data-formula="=&quot;He said &quot;&quot;hi&quot;&quot;&quot;&amp;&quot; &lt;ok&gt;&quot;">He said "hi" &lt;ok&gt;</td><td>line 1<br>line 2</td><td><br></td>' +
			"</tr></tbody></table></div>"
	)

	const sized = F(setColWidth(setColWidth(S([["a", "b", "c"]]), 0, 280), 2, 140))
	eq("column widths as percentages", colWidthPercents(sized), [50, null, 25])
	eq("no widths", colWidthPercents(S([["a"]])), null)
	eq(
		"colgroup",
		sheetToTableHtml(sized),
		'<div class="blog-table-wrap"><table class="blog-table"><colgroup><col style="width:50%"><col><col style="width:25%"></colgroup><tbody><tr><td>a</td><td>b</td><td>c</td></tr></tbody></table></div>'
	)

	eq("default class", tableClassName(DEFAULT_TABLE_STYLE), "blog-table")
	eq("modifier classes", tableClassName({ preset: "minimal", striped: false, bordered: false, compact: true }), "blog-table blog-table--minimal blog-table--no-stripes blog-table--no-borders blog-table--compact")
	eq("plain preset", tableClassName({ preset: "plain" }), "blog-table blog-table--plain")
	eq("class round trip", parseTableClassName("blog-table blog-table--minimal blog-table--no-stripes blog-table--compact"), { preset: "minimal", striped: false, bordered: true, compact: true })
	eq("default class round trip", parseTableClassName("blog-table"), { ...DEFAULT_TABLE_STYLE })
	eq("other tables have no style", [parseTableClassName("entry-table mb-40"), parseTableClassName(""), parseTableClassName(null)], [null, null, null])
	eq("table class in the output", sheetToTableHtml(F(setTableStyle(S([["a"]]), { preset: "plain", compact: true }))), '<div class="blog-table-wrap"><table class="blog-table blog-table--plain blog-table--compact"><tbody><tr><td>a</td></tr></tbody></table></div>')
	eq("header only", sheetToTableHtml(S([["h"]], { headerRows: 1 })), '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>h</th></tr></thead></table></div>')

	// Cells loaded from an old hand-styled table.
	const legacy = F({
		...createSheet(1, 2, { headerRows: 0 }),
		cells: [[
			{ raw: "Revenue", html: null, s: { bg: "#e6ac41", fg: "black" }, fmt: null, attrs: { style: "padding:14px 18px;font-weight:500;", class: "first" } },
			{ raw: "See note", html: 'See <a href="/x">note</a>', s: { b: true }, fmt: null, attrs: null },
		]],
	})
	eq(
		"legacy attributes are merged with the cell styles, rich HTML is kept",
		sheetToTableHtml(legacy),
		'<div class="blog-table-wrap"><table class="blog-table"><tbody><tr>' +
			'<td class="first" style="padding:14px 18px;font-weight:500;color:black;background-color:#e6ac41">Revenue</td><td><b>See <a href="/x">note</a></b></td>' +
			"</tr></tbody></table></div>"
	)
	const calc = createSheetCalc(legacy)
	eq("cellDisplayHtml", [cellDisplayHtml(legacy, calc, 0, 0), cellDisplayHtml(legacy, calc, 0, 1), cellDisplayHtml(merged, createSheetCalc(merged), 2, 2)], ["Revenue", '<b>See <a href="/x">note</a></b>', "<br>"])
	eq("cellAttributes", cellAttributes(merged, 1, 2), { rowspan: "2" })
	eq("cellAttributes order", Object.keys(cellAttributes(F(setFormat(applyStyle(mergeCells(S([["=1", ""]]), R(0, 0, 0, 1)), R(0, 0), { al: "right" }), R(0, 0), { type: "inr" })), 0, 0)), ["colspan", "style", "data-formula", "data-fmt"])

	const parts = sheetToTableParts(F(mergeCells(S([["h", ""], ["a", "b"]], { headerRows: 1 }), R(0, 0, 0, 1))))
	eq("table parts", parts, {
		className: "blog-table",
		colPercents: null,
		head: [[{ r: 0, c: 0, tag: "th", attrs: { colspan: "2" }, html: "h" }]],
		body: [[{ r: 1, c: 0, tag: "td", attrs: {}, html: "a" }, { r: 1, c: 1, tag: "td", attrs: {}, html: "b" }]],
	})
})

group("data attributes and re-opening cells", () => {
	const attrsOf = (text, fmt) => {
		let sheet = F(createSheet(1, 1, { headerRows: 0 }))
		if (fmt) sheet = F(setFormat(sheet, R(0, 0), fmt))
		return cellDataAttrs(setCellInput(sheet, 0, 0, text).cells[0][0])
	}
	eq("plain text", attrsOf("hello"), {})
	eq("plain number", attrsOf("1234.5"), {})
	eq("formula", attrsOf("=A1+1"), { "data-formula": "=A1+1" })
	eq("formatted number", attrsOf("₹1,200"), { "data-fmt": "inr:0" })
	eq("a number the format rounds keeps its exact value", attrsOf("1200.456", { type: "inr", decimals: 2 }), { "data-fmt": "inr:2", "data-raw": "1200.456" })
	eq("percent", attrsOf("12.5%"), { "data-fmt": "percent:1" })
	eq("date", attrsOf("15/03/2024", { type: "date" }), { "data-fmt": "date", "data-raw": "45366" })
	eq("forced text number", attrsOf("'123"), { "data-raw": "'123" })
	eq("forced text that is text anyway", attrsOf("'hello"), {})
	eq("number in a text cell", attrsOf("123", { type: "text" }), { "data-fmt": "text" })
	eq("text in a formatted cell", attrsOf("Total", { type: "inr" }), { "data-fmt": "inr" })
	eq("empty formatted cell", attrsOf("", { type: "inr" }), { "data-fmt": "inr" })
	eq("formula with a format", attrsOf("=1/3", { type: "percent", decimals: 1 }), { "data-formula": "=1/3", "data-fmt": "percent:1" })

	// cellFromParts
	eq("plain cell", cellFromParts({ html: "Tea &amp; coffee", text: "Tea & coffee" }), { ...EMPTY_CELL, raw: "Tea & coffee" })
	eq("text is derived from the html when omitted", cellFromParts({ html: "Tea &amp; coffee&nbsp;&#8377;5<br>line 2" }).raw, "Tea & coffee ₹5\nline 2")
	eq("empty cell", cellFromParts({ html: "<br>", text: "\n" }), EMPTY_CELL)
	eq("nothing at all", cellFromParts({}), EMPTY_CELL)
	eq("line breaks", cellFromParts({ html: "a<br>b", text: "a\nb" }), { ...EMPTY_CELL, raw: "a\nb" })
	eq("typed amounts stay as written", cellFromParts({ html: "Rs. 1,200.00", text: "Rs. 1,200.00" }), { ...EMPTY_CELL, raw: "Rs. 1,200.00" })
	eq("wrappers become text styles", cellFromParts({ html: "<b><i>Total</i></b>", text: "Total" }), { ...EMPTY_CELL, raw: "Total", s: { b: true, i: true } })
	eq("strong / em / del count too", cellFromParts({ html: "<strong><em><del><u>x</u></del></em></strong>", text: "x" }).s, { b: true, i: true, st: true, u: true })
	eq("two bold runs are not one wrapper", cellFromParts({ html: "<b>a</b> and <b>c</b>", text: "a and c" }), { ...EMPTY_CELL, raw: "a and c", html: "<b>a</b> and <b>c</b>" })
	eq("nested same tags", cellFromParts({ html: "<b>a <b>b</b></b>", text: "a b" }), { ...EMPTY_CELL, raw: "a b", html: "a <b>b</b>", s: { b: true } })
	eq("rich content is kept as html", cellFromParts({ html: 'See <a href="/x">note</a>', text: "See note" }), { ...EMPTY_CELL, raw: "See note", html: 'See <a href="/x">note</a>' })
	eq("rich content inside a wrapper", cellFromParts({ html: '<b>See <a href="/x">note</a></b>', text: "See note" }), { ...EMPTY_CELL, raw: "See note", html: 'See <a href="/x">note</a>', s: { b: true } })
	eq("formula", cellFromParts({ html: "<b>₹2,400</b>", text: "₹2,400", formula: "=SUM(B2:B3)", fmtAttr: "inr:0" }), { ...EMPTY_CELL, raw: "=SUM(B2:B3)", s: { b: true }, fmt: { type: "inr", decimals: 0 } })
	eq("formatted number", cellFromParts({ html: "₹1,200", text: "₹1,200", fmtAttr: "inr:0" }), { ...EMPTY_CELL, raw: "1200", fmt: { type: "inr", decimals: 0 } })
	eq("exact value from data-raw", cellFromParts({ html: "₹1,200.46", text: "₹1,200.46", fmtAttr: "inr:2", rawAttr: "1200.456" }), { ...EMPTY_CELL, raw: "1200.456", fmt: { type: "inr", decimals: 2 } })
	eq("stale data-raw is ignored", cellFromParts({ html: "₹1,500.00", text: "₹1,500.00", fmtAttr: "inr:2", rawAttr: "1200.456" }), { ...EMPTY_CELL, raw: "1500", fmt: { type: "inr", decimals: 2 } })
	eq("a retyped cell that is no longer a number is read as text", cellFromParts({ html: "about ₹1,500", text: "about ₹1,500", fmtAttr: "inr:2", rawAttr: "1200.456" }), { ...EMPTY_CELL, raw: "about ₹1,500", fmt: { type: "inr", decimals: 2 } })
	eq("a number that no longer matches its format is read as typed", cellFromParts({ html: "₹1,500", text: "₹1,500", fmtAttr: "inr:2" }), { ...EMPTY_CELL, raw: "₹1,500" })
	eq("date from data-raw", cellFromParts({ html: "15-03-2024", text: "15-03-2024", fmtAttr: "date", rawAttr: "45366" }), { ...EMPTY_CELL, raw: "45366", fmt: { type: "date" } })
	eq("text cell", cellFromParts({ html: "123", text: "123", fmtAttr: "text" }), { ...EMPTY_CELL, raw: "'123", fmt: { type: "text" } })
	eq("forced text from data-raw", cellFromParts({ html: "123", text: "123", rawAttr: "'123" }), { ...EMPTY_CELL, raw: "'123" })
	eq("a formula in data-raw is not trusted", cellFromParts({ html: "5", text: "5", rawAttr: "=2+3" }).raw, "5")
	eq("a non-formula in data-formula is ignored", cellFromParts({ html: "5", text: "5", formula: "hello" }).raw, "5")

	eq(
		"legacy td style",
		cellFromParts({ html: "Revenue Trend", text: "Revenue Trend", styleText: "background:#e6ac41;color:black;padding:14px 18px;border-bottom:2px solid black;vertical-align:top;font-weight:500" }),
		{ raw: "Revenue Trend", html: null, s: { bg: "#e6ac41", fg: "black", va: "top" }, fmt: null, attrs: { style: "padding:14px 18px;border-bottom:2px solid black;font-weight:500" } }
	)
	eq(
		"legacy th style",
		cellFromParts({ html: "Area", text: "Area", styleText: "background:#0b1972;color:white;padding:14px 18px;text-align:left;font-weight:600;font-size:20px;border-color:white", className: " head " }),
		{ raw: "Area", html: null, s: { bg: "#0b1972", fg: "white", al: "left", fs: 20 }, fmt: null, attrs: { style: "padding:14px 18px;font-weight:600;border-color:white", class: "head" } }
	)
	eq("declarations the model cannot express stay verbatim", cellFromParts({ html: "x", text: "x", styleText: "text-align:justify; background:url(a;b) no-repeat; font-size:1.2em; color:red !important; white-space:pre" }).attrs, {
		style: "text-align:justify;background:url(a;b) no-repeat;font-size:1.2em;color:red !important;white-space:pre",
	})
	eq("nowrap", cellFromParts({ html: "x", text: "x", styleText: "white-space: nowrap; TEXT-ALIGN: Center" }).s, { wrap: false, al: "center" })

	// Whatever the sheet writes, it reads back the same.
	const roundTrip = (text, fmt, style) => {
		let sheet = F(createSheet(1, 1, { headerRows: 0 }))
		if (fmt) sheet = F(setFormat(sheet, R(0, 0), fmt))
		if (style) sheet = F(applyStyle(sheet, R(0, 0), style))
		sheet = F(setCellInput(sheet, 0, 0, text))
		const part = sheetToTableParts(sheet).body[0][0]
		const display = displayAt(sheet, createSheetCalc(sheet), 0, 0)
		const back = cellFromParts({ html: part.html, text: display, formula: part.attrs["data-formula"] ?? null, fmtAttr: part.attrs["data-fmt"] ?? null, rawAttr: part.attrs["data-raw"] ?? null, styleText: part.attrs.style ?? "", className: part.attrs.class ?? "" })
		return [back, sheet.cells[0][0]]
	}
	for (const [text, fmt, style] of [
		["hello"],
		["₹1,200"],
		["Rs. 1,200.00"],
		["12.5%"],
		["1200.456", { type: "inr", decimals: 2 }],
		["0.123456", { type: "percent", decimals: 1 }],
		["15/03/2024", { type: "date" }],
		["'123"],
		["123", { type: "text" }],
		["=SUM(A1:A1)+1", { type: "number", decimals: 1 }],
		["Total", { type: "inr" }, { b: true, al: "right", bg: "#f6f7fb" }],
		["a\nb", null, { i: true, u: true, st: true, fs: 14, wrap: false, va: "bottom", fg: "rgb(1, 2, 3)" }],
		["", { type: "usd", decimals: 0 }],
		["12.50", { type: "fixed", decimals: 2 }],
		["TRUE"],
	]) {
		const [back, original] = roundTrip(text, fmt, style)
		eq(`round trip of ${JSON.stringify(text)}${fmt ? " as " + formatFmtAttr(fmt) : ""}`, back, original)
	}
	eq("an apostrophe that changes nothing is not kept", roundTrip("'0012")[0].raw, "0012")
	const legacyCell = cellFromParts({ html: "Revenue", text: "Revenue", styleText: "background:#e6ac41;color:black;padding:14px 18px;vertical-align:top;font-weight:500" })
	const legacySheet = F({ ...createSheet(1, 1, { headerRows: 0 }), cells: [[legacyCell]] })
	const written = cellAttributes(legacySheet, 0, 0).style
	eq("a legacy style is written with the same declarations", written, "padding:14px 18px;font-weight:500;vertical-align:top;color:black;background-color:#e6ac41")
	eq("and reads back identically", cellFromParts({ html: "Revenue", text: "Revenue", styleText: written }), legacyCell)
})

group("loading an existing table", () => {
	// What the DOM side hands over for a table: rows of cells with their attributes.
	const fromParts = (sheet) => {
		const parts = sheetToTableParts(sheet)
		return sheetFromTableParts({
			rows: [...parts.head, ...parts.body].map((r) =>
				r.map((c) => ({
					html: c.html,
					formula: c.attrs["data-formula"],
					fmtAttr: c.attrs["data-fmt"],
					rawAttr: c.attrs["data-raw"],
					styleText: c.attrs.style,
					className: c.attrs.class,
					colSpan: Number(c.attrs.colspan || 1),
					rowSpan: Number(c.attrs.rowspan || 1),
				}))
			),
			headerRows: parts.head.length,
			className: parts.className,
			colPercents: parts.colPercents,
		})
	}
	let sheet = sheetFromMatrix([["Item", "Amount", "Share"], ["Tea", "₹1,200.456", "12.5%"], ["Coffee", "Rs. 800", "'007"], ["Total", "=SUM(B2:B3)", ""]])
	sheet = setFormat(sheet, R(1, 1), { type: "inr", decimals: 2 })
	sheet = applyStyle(sheet, R(3, 0, 3, 2), { b: true, bg: "#f6f7fb" })
	sheet = mergeCells(sheet, R(0, 1, 0, 2))
	sheet = mergeCells(sheet, R(1, 2, 2, 2))
	sheet = setColWidth(setColWidth(setColWidth(sheet, 0, 280), 1, 140), 2, 140)
	sheet = F(setTableStyle(sheet, { preset: "minimal", compact: true }))
	const back = fromParts(sheet)
	// Column widths come back with the same proportions, not the same pixels.
	eq("a saved table re-opens as the same sheet", back, { ...sheet, colWidths: [210, 105, 105] })
	eq("and saves to the same HTML again", sheetToTableHtml(back), sheetToTableHtml(sheet))

	const spans = sheetFromTableParts({
		rows: [
			[{ html: "A", colSpan: 2 }, { html: "B", rowSpan: 3 }],
			[{ html: "c" }, { html: "d" }],
			[{ html: "e" }],
		],
		headerRows: 0,
	})
	eq("spans reserve their slots and short rows are padded", [raws(spans), spans.merges, spans.headerRows], [[["A", "", "B"], ["c", "d", ""], ["e", "", ""]], [{ r: 0, c: 0, rs: 1, cs: 2 }, { r: 0, c: 2, rs: 3, cs: 1 }], 0])
	const clipped = sheetFromTableParts({ rows: [[{ html: "h", rowSpan: 5, colSpan: 2 }], [{ html: "a" }, { html: "b", rowSpan: 9 }], [{ html: "c" }]], headerRows: 1 })
	eq("spans are cut at the header and at the end of the table", clipped.merges, [{ r: 0, c: 0, rs: 1, cs: 2 }, { r: 1, c: 1, rs: 2, cs: 1 }])
	const overlap = sheetFromTableParts({ rows: [[{ html: "a" }, { html: "b", rowSpan: 2 }], [{ html: "c", colSpan: 3 }]] })
	eq("a span running into another cell is cut", [overlap.merges, raws(overlap)], [[{ r: 0, c: 1, rs: 2, cs: 1 }], [["a", "b"], ["c", ""]]])
	const legacy = sheetFromTableParts({
		rows: [[{ html: "Area", styleText: "background:#0b1972;color:white;padding:14px 18px" }], [{ html: "Revenue", styleText: "background:#e6ac41;padding:14px 18px" }]],
		headerRows: 1,
		className: "",
	})
	eq("a legacy table", [legacy.headerRows, legacy.style, legacy.cells[1][0]], [1, { ...DEFAULT_TABLE_STYLE }, { raw: "Revenue", html: null, s: { bg: "#e6ac41" }, fmt: null, attrs: { style: "padding:14px 18px" } }])
	eq("an empty table", [sheetFromTableParts({ rows: [] }).rows, sheetFromTableParts({}).cols], [1, 1])
	const huge = sheetFromTableParts({ rows: Array.from({ length: 250 }, () => Array.from({ length: 30 }, () => ({ html: "x" }))) })
	eq("oversized tables are cut to the limits", [huge.rows, huge.cols], [MAX_ROWS, MAX_COLS])

	eq("widths from percentages", colWidthsFromPercents([50, 25, 25]), [210, 105, 105])
	eq("widths with automatic columns", colWidthsFromPercents([50, null, 25]), [280, null, 140])
	eq("a narrow column stays usable", colWidthsFromPercents([10, 90]), [40, 360])
	eq("no widths", [colWidthsFromPercents([null, null]), colWidthsFromPercents([], 2), colWidthsFromPercents([120, null])], [[null, null], [null, null], [null, null]])
	eq("percentages survive a round trip", [colWidthPercents({ colWidths: colWidthsFromPercents([40, null, 35, null]) }), colWidthPercents({ colWidths: colWidthsFromPercents([43.48, 13.04, 43.48]) })], [[40, null, 35, null], [43.48, 13.04, 43.48]])
})

group("immutability and sharing", () => {
	// Every operation above ran on deep-frozen sheets; these check structural sharing explicitly.
	const sheet = S([["1", "2"], ["3", "4"], ["5", "6"]])
	const edited = setCellInput(sheet, 0, 0, "x")
	ok("an edit copies only its row", edited !== sheet && edited.cells[0] !== sheet.cells[0] && edited.cells[1] === sheet.cells[1] && edited.cells[2] === sheet.cells[2])
	ok("untouched cells are shared", edited.cells[0][1] === sheet.cells[0][1])
	ok("merges and widths are shared", edited.merges === sheet.merges && edited.colWidths === sheet.colWidths)
	ok("typing the same value returns the same sheet", setCellInput(sheet, 0, 0, "1") === sheet)
	ok("formatting copies only the range's rows", applyStyle(sheet, R(2, 0, 2, 1), { b: true }).cells[0] === sheet.cells[0])
	ok("pasting copies only the target rows", pasteClip(sheet, copyRange(sheet, R(0, 0)), R(2, 1)).sheet.cells[0] === sheet.cells[0])
	ok("filling copies only the target rows", fillRange(sheet, R(0, 0), R(0, 0, 1, 0)).cells[2] === sheet.cells[2])
	ok("empty cells of a new sheet are one shared object", createSheet(2, 2).cells[0][0] === createSheet(3, 3).cells[2][2] && Object.isFrozen(EMPTY_CELL))
	ok("isEmptyCell", isEmptyCell(EMPTY_CELL) && !isEmptyCell(sheet.cells[0][0]))
	ok("getMergeAt works on frozen sheets", getMergeAt(F(mergeCells(sheet, R(0, 0, 1, 0))), 1, 0) !== null)
})

group("random editing keeps every sheet valid", () => {
	// Deterministic pseudo-random sessions: whatever the order of operations, the sheet must stay a valid
	// rectangle with in-bounds, non-overlapping merges, and frozen inputs must never be written to.
	const problems = (sheet) => {
		const out = []
		if (sheet.rows < 1 || sheet.rows > MAX_ROWS || sheet.cols < 1 || sheet.cols > MAX_COLS) out.push("size")
		if (sheet.cells.length !== sheet.rows || sheet.cells.some((r) => r.length !== sheet.cols)) out.push("not rectangular")
		if (sheet.colWidths.length !== sheet.cols) out.push("colWidths")
		if (sheet.headerRows !== 0 && sheet.headerRows !== 1) out.push("headerRows")
		for (const r of sheet.cells) {
			for (const c of r) {
				if (!c || typeof c.raw !== "string" || (c.html !== null && typeof c.html !== "string") || !c.s || typeof c.s !== "object") out.push("cell shape")
				else if (c.html !== null && c.raw.startsWith("=")) out.push("formula with html")
			}
		}
		const taken = new Set()
		for (const m of sheet.merges) {
			if (m.rs * m.cs < 2 || m.r < 0 || m.c < 0 || m.r + m.rs > sheet.rows || m.c + m.cs > sheet.cols) out.push("merge bounds " + JSON.stringify(m))
			if (sheet.headerRows && m.r === 0 && m.rs > 1) out.push("merge crosses the header")
			for (let r = m.r; r < m.r + m.rs; r++) {
				for (let c = m.c; c < m.c + m.cs; c++) {
					if (taken.has(r * 100 + c)) out.push("overlapping merges")
					taken.add(r * 100 + c)
				}
			}
		}
		return out
	}
	const inputs = ["", "x", "Item 1", "12", "3.5", "₹1,200", "18%", "Rs. 40", "'007", "Mon", "=A1+1", "=SUM(A1:B3)", "=B2*2", "TRUE", "a\nb"]
	let failed = 0
	let steps = 0
	for (let seed = 1; seed <= 12; seed++) {
		let state = seed * 2654435761
		const next = (n) => {
			state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) | 0
			return Math.abs(state) % n
		}
		const start = Array.from({ length: 4 + next(4) }, () => Array.from({ length: 3 + next(3) }, () => inputs[next(inputs.length)]))
		let sheet = F(sheetFromMatrix(start, { headerRows: next(2) }))
		let clip = null
		let clipRange = null
		const range = () => normaliseRange({ r1: next(sheet.rows), c1: next(sheet.cols), r2: next(sheet.rows), c2: next(sheet.cols) })
		// Small ranges keep the destructive operations from emptying the sheet.
		const smallRange = () => {
			const r = next(sheet.rows)
			const c = next(sheet.cols)
			return clampRange(sheet, R(r, c, r + next(2), c + next(2)))
		}
		const ops = [
			() => setCellInput(sheet, next(sheet.rows), next(sheet.cols), inputs[next(inputs.length)]),
			() => setRangeInput(sheet, range(), inputs[next(inputs.length)]),
			() => clearAll(sheet, smallRange()),
			() => applyStyle(sheet, range(), { b: next(2) === 1, al: ["left", "center", null][next(3)], bg: ["#eee", null][next(2)] }),
			() => setFormat(sheet, range(), [null, { type: "inr", decimals: 2 }, { type: "percent" }, { type: "text" }, { type: "date" }][next(5)]),
			() => changeDecimals(sheet, range(), next(2) ? 1 : -1),
			() => insertRows(sheet, next(sheet.rows + 1), 1 + next(2)),
			() => insertCols(sheet, next(sheet.cols + 1), 1 + next(2)),
			() => deleteRows(sheet, next(sheet.rows), 1),
			() => deleteCols(sheet, next(sheet.cols), 1),
			() => mergeCells(sheet, R(next(sheet.rows), next(sheet.cols), next(sheet.rows), next(sheet.cols))),
			() => {
				const r = next(sheet.rows)
				const c = next(sheet.cols)
				return mergeCells(sheet, next(2) ? R(r, c, r + 1, c) : R(r, c, r, c + 1 + next(2)))
			},
			() => {
				const r = next(sheet.rows)
				const c = next(sheet.cols)
				return mergeCells(sheet, R(r, c, r + next(3), c + next(3)))
			},
			() => unmergeCells(sheet, smallRange()),
			() => {
				clipRange = expandRangeToMerges(sheet, range())
				clip = deepFreeze(copyRange(sheet, clipRange))
				return sheet
			},
			() => (clip ? pasteClip(sheet, clip, range(), [{}, { valuesOnly: true }, { formatsOnly: true }][next(3)]).sheet : sheet),
			() => {
				const source = expandRangeToMerges(sheet, range())
				return pasteClip(sheet, copyRange(sheet, source), rangeOf(next(sheet.rows), next(sheet.cols)), { cut: { sourceRange: source } }).sheet
			},
			() => pasteText(sheet, [[inputs[next(inputs.length)], inputs[next(inputs.length)]], ["1", "2"]], range()).sheet,
			() => {
				const source = expandRangeToMerges(sheet, range())
				const target = { r1: next(source.r1 + 1), c1: next(source.c1 + 1), r2: source.r2 + next(sheet.rows - source.r2), c2: source.c2 + next(sheet.cols - source.c2) }
				return fillRange(sheet, source, target, { series: next(2) === 1 })
			},
			() => fillDown(sheet, range()),
			() => fillRight(sheet, range()),
			() => sortRows(sheet, next(sheet.cols), next(2) ? "asc" : "desc", next(2) ? { range: range() } : {}).sheet,
			() => replaceAll(sheet, ["1", "x", "="][next(3)], ["2", "y", ""][next(3)], { inFormulas: next(2) === 1 }).sheet,
			() => (next(4) ? sheet : trimEmpty(sheet)),
			() => resize(sheet, 3 + next(8), 3 + next(5)),
			() => setHeaderRows(sheet, next(2)),
			() => setColWidth(sheet, next(sheet.cols), [null, 90, 300][next(3)]),
		]
		for (let step = 0; step < 200; step++) {
			const index = next(ops.length)
			let result
			try {
				result = F(ops[index]())
				const calc = createSheetCalc(result)
				sheetToTableHtml(result, calc)
				selectionStats(result, R(0, 0, result.rows - 1, result.cols - 1), calc)
				const html = sheetToTableParts(result, calc)
				const cells = [...html.head, ...html.body].flat().reduce((sum, c) => sum + Number(c.attrs.colspan || 1) * Number(c.attrs.rowspan || 1), 0)
				const bad = problems(result)
				if (cells !== result.rows * result.cols) bad.push("table does not cover the grid")
				const reopened = sheetFromTableParts({
					rows: [...html.head, ...html.body].map((r) =>
						r.map((c) => ({ html: c.html, formula: c.attrs["data-formula"], fmtAttr: c.attrs["data-fmt"], rawAttr: c.attrs["data-raw"], styleText: c.attrs.style, colSpan: Number(c.attrs.colspan || 1), rowSpan: Number(c.attrs.rowspan || 1) }))
					),
					headerRows: html.head.length,
					className: html.className,
					colPercents: html.colPercents,
				})
				if (sheetToTableHtml(reopened) !== sheetToTableHtml(result, calc)) bad.push("saving and re-opening changes the table")
				if (JSON.stringify(shown(reopened)) !== JSON.stringify(shown(result, calc))) bad.push("saving and re-opening changes what is shown")
				if (bad.length) throw new Error(bad.join(", "))
			} catch (error) {
				failed++
				failures.push(`${section}: seed ${seed} step ${step} op ${index}: ${error && error.message}`)
				break
			}
			sheet = result
			steps++
		}
	}
	eq("random sessions without a broken sheet", failed, 0)
	ok(`ran ${steps} random operations`, steps === 2400)
})

group("a full editing session", () => {
	// Build an invoice-like table the way a user would and check the result end to end.
	let sheet = createSheet(4, 3)
	const typeRow = (r, values) => values.forEach((v, c) => (sheet = setCellInput(sheet, r, c, v)))
	typeRow(0, ["Service", "Fee", "GST 18%"])
	typeRow(1, ["GST filing", "₹2,500", "=ROUND(B2*18%,2)"])
	typeRow(2, ["ITR filing", "₹1,999", ""])
	sheet = fillDown(sheet, R(1, 2, 2, 2))
	typeRow(3, ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)"])
	sheet = applyStyle(sheet, R(3, 0, 3, 2), { b: true })
	let calc = createSheetCalc(sheet)
	eq("computed table", shown(sheet, calc), [["Service", "Fee", "GST 18%"], ["GST filing", "₹2,500", "₹450"], ["ITR filing", "₹1,999", "₹360"], ["Total", "₹4,499", "₹810"]])
	sheet = setFormat(sheet, R(1, 2, 3, 2), { type: "inr", decimals: 2 })
	sheet = insertRows(sheet, 3, 1)
	typeRow(3, ["Audit", "₹10,000", ""])
	sheet = fillDown(sheet, R(3, 2))
	calc = createSheetCalc(sheet)
	eq("after inserting a row the totals include it", shown(sheet, calc)[4], ["Total", "₹14,499", "₹2,609.82"])
	const sorted = sortRows(sheet, 1, "desc", { range: R(1, 0, 3, 2) })
	eq("sorted by fee", [col(sorted.sheet, 0), shown(sorted.sheet)[4]], [["Service", "Audit", "GST filing", "ITR filing", "Total"], ["Total", "₹14,499", "₹2,609.82"]])
	eq(
		"published HTML",
		sheetToTableHtml(sorted.sheet),
		'<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Service</th><th>Fee</th><th>GST 18%</th></tr></thead><tbody>' +
			'<tr><td>Audit</td><td data-fmt="inr:0">₹10,000</td><td data-formula="=ROUND(B2*18%,2)" data-fmt="inr:2">₹1,800.00</td></tr>' +
			'<tr><td>GST filing</td><td data-fmt="inr:0">₹2,500</td><td data-formula="=ROUND(B3*18%,2)" data-fmt="inr:2">₹450.00</td></tr>' +
			'<tr><td>ITR filing</td><td data-fmt="inr:0">₹1,999</td><td data-formula="=ROUND(B4*18%,2)" data-fmt="inr:2">₹359.82</td></tr>' +
			'<tr><td><b>Total</b></td><td data-formula="=SUM(B2:B4)" data-fmt="inr:0"><b>₹14,499</b></td><td data-formula="=SUM(C2:C4)" data-fmt="inr:2"><b>₹2,609.82</b></td></tr>' +
			"</tbody></table></div>"
	)
})

group("performance", () => {
	let sheet = createSheet(MAX_ROWS, MAX_COLS, { headerRows: 1 })
	const matrix = Array.from({ length: MAX_ROWS }, (_, r) => Array.from({ length: MAX_COLS }, (_, c) => (c === MAX_COLS - 1 && r > 0 ? `=SUM(A${r + 1}:Y${r + 1})` : String((r * 31 + c * 17) % 1000))))
	const started = performance.now()
	sheet = pasteText(sheet, matrix, R(0, 0)).sheet
	sheet = insertRows(deleteRows(sheet, 50, 10), 50, 10)
	sheet = insertCols(deleteCols(sheet, 3, 2), 3, 2)
	sheet = sortRows(sheet, 0, "desc").sheet
	sheet = fillRange(sheet, R(1, 0, 2, MAX_COLS - 1), R(1, 0, MAX_ROWS - 1, MAX_COLS - 1))
	const html = sheetToTableHtml(sheet)
	const ms = performance.now() - started
	ok("a full-size sheet survives every operation", sheet.rows === MAX_ROWS && sheet.cols === MAX_COLS && html.length > 50000)
	ok(`full-size paste, insert, delete, sort, fill and HTML under 1 s (took ${ms.toFixed(0)} ms)`, ms < 1000)
	console.log(`  timing: full-size session ${ms.toFixed(0)} ms`)
})

// ---------------------------------------------------------------------------

for (const failure of failures) console.error("FAIL " + failure)
console.log(`${passed} passed, ${failures.length} failed`)
process.exitCode = failures.length ? 1 : 0
