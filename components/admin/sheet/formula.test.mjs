// Tests for the spreadsheet formula engine. Expected values are what Microsoft Excel returns.
// Run: node components/admin/sheet/formula.test.mjs

import assert from "node:assert/strict"
import {
	ERRORS,
	adjustFormula,
	cellName,
	colToName,
	createCalc,
	describeError,
	extractRefs,
	formatValue,
	formulaContext,
	inferFormat,
	isFormula,
	listFunctions,
	moveFormula,
	nameToCol,
	parseCellName,
	parseLiteral,
	shiftFormula,
	valueToRaw,
} from "./formula.js"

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
		failures.push(`${section} > ${label}\n      expected ${JSON.stringify(expected)}\n      received ${JSON.stringify(actual)}`)
	}
}

function near(label, actual, expected) {
	const ok = typeof actual === "number" && Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected))
	eq(label, ok ? expected : actual, expected)
}

const NOW = new Date(2026, 11, 2, 12, 0, 0) // 2 Dec 2026, noon

function sheet(grid, rows = grid.length, cols = Math.max(0, ...grid.map((row) => row.length))) {
	return createCalc({ rows, cols, now: NOW, getRaw: (r, c) => (grid[r] ? grid[r][c] : undefined) })
}

// Evaluates one formula placed in L30 of a 30 x 12 sheet whose top-left corner holds `grid`.
function ev(formula, grid = []) {
	const calc = createCalc({ rows: 30, cols: 12, now: NOW, getRaw: (r, c) => (r === 29 && c === 11 ? formula : grid[r] ? grid[r][c] : "") })
	const { v, err } = calc.valueAt(29, 11)
	return err ?? v
}

// [formula, expected] rows, optionally against a grid.
function table(rows, grid) {
	for (const [formula, expected] of rows) {
		if (typeof expected === "number" && !Number.isInteger(expected)) near(formula, ev(formula, grid), expected)
		else eq(formula, ev(formula, grid), expected)
	}
}

const { DIV0, VALUE, REF, NAME, NUM, NA, CYCLE, ERROR } = ERRORS

// ---------------------------------------------------------------------------

group("addressing", () => {
	eq("colToName(0)", colToName(0), "A")
	eq("colToName(25)", colToName(25), "Z")
	eq("colToName(26)", colToName(26), "AA")
	eq("colToName(27)", colToName(27), "AB")
	eq("colToName(51)", colToName(51), "AZ")
	eq("colToName(52)", colToName(52), "BA")
	eq("colToName(701)", colToName(701), "ZZ")
	eq("colToName(702)", colToName(702), "AAA")
	eq("colToName(-1)", colToName(-1), "")
	eq("nameToCol(A)", nameToCol("A"), 0)
	eq("nameToCol(z)", nameToCol("z"), 25)
	eq("nameToCol(AA)", nameToCol("AA"), 26)
	eq("nameToCol(ZZ)", nameToCol("ZZ"), 701)
	eq("nameToCol(AAA)", nameToCol("AAA"), 702)
	eq("nameToCol(A1)", nameToCol("A1"), -1)
	eq("nameToCol('')", nameToCol(""), -1)
	for (const c of [0, 5, 25, 26, 100, 701, 702, 5000]) eq(`round trip ${c}`, nameToCol(colToName(c)), c)
	eq("cellName(2,1)", cellName(2, 1), "B3")
	eq("cellName(0,0)", cellName(0, 0), "A1")
	eq("cellName(99,27)", cellName(99, 27), "AB100")
	eq("parse $B$3", parseCellName("$B$3"), { r: 2, c: 1, absRow: true, absCol: true })
	eq("parse b3", parseCellName("b3"), { r: 2, c: 1, absRow: false, absCol: false })
	eq("parse B$3", parseCellName("B$3"), { r: 2, c: 1, absRow: true, absCol: false })
	eq("parse $B3", parseCellName("$B3"), { r: 2, c: 1, absRow: false, absCol: true })
	eq("parse AA10", parseCellName("AA10"), { r: 9, c: 26, absRow: false, absCol: false })
	for (const bad of ["B0", "3B", "B", "", "ABCD1", "B3:C4", "B-3", null]) eq(`parse ${bad}`, parseCellName(bad), null)
})

group("isFormula", () => {
	eq("=1", isFormula("=1"), true)
	eq("=", isFormula("="), false)
	eq("empty", isFormula(""), false)
	eq("'=1", isFormula("'=1"), false)
	eq(" =1", isFormula(" =1"), false)
	eq("null", isFormula(null), false)
	eq("number", isFormula(5), false)
})

group("literal parsing", () => {
	const num = (value, hint = null, decimals = 0) => ({ type: "number", value, hint, decimals })
	const text = (value) => ({ type: "text", value, hint: null, decimals: 0 })
	const numbers = [
		["123", num(123)],
		["-45.6", num(-45.6, null, 1)],
		["0", num(0)],
		["0.5", num(0.5, null, 1)],
		[".5", num(0.5, null, 1)],
		[" 42 ", num(42)],
		["-0", num(0)],
		["1200.50", num(1200.5, null, 2)],
		["1,234", num(1234, "number")],
		["1,234,567.50", num(1234567.5, "number", 2)],
		["12,34,567.50", num(1234567.5, "indian", 2)],
		["1,00,000", num(100000, "indian")],
		["12,345", num(12345, "number")],
		["-1,234", num(-1234, "number")],
		["₹1,200", num(1200, "inr")],
		["₹ 1,200", num(1200, "inr")],
		["₹12,34,567.50", num(1234567.5, "inr", 2)],
		["Rs 1200", num(1200, "inr")],
		["Rs. 1,200", num(1200, "inr")],
		["rs.500", num(500, "inr")],
		["$99.99", num(99.99, "usd", 2)],
		["$1,234,567", num(1234567, "usd")],
		["€1,000", num(1000, "eur")],
		["£0.50", num(0.5, "gbp", 2)],
		["12.5%", num(0.125, "percent", 1)],
		["100%", num(1, "percent")],
		["7%", num(0.07, "percent")],
		["-5%", num(-0.05, "percent")],
		["(1,200)", num(-1200, "number")],
		["(500)", num(-500)],
		["(₹1,200)", num(-1200, "inr")],
		["-₹500", num(-500, "inr")],
		["₹-500", num(-500, "inr")],
		["-$5.25", num(-5.25, "usd", 2)],
		["123456789012345", num(123456789012345)],
	]
	for (const [raw, expected] of numbers) eq(`number ${JSON.stringify(raw)}`, parseLiteral(raw), expected)

	const staysText = [
		"GSTR-1", "20th", "31 Dec", "2022-23", "194C", "98765 43210", "+91 98765 43210", "+919876543210", "1/2", "15/03/2024",
		"2024-03-15", "1e3", "1E3", "0012", "007", "0401", "00.5", "1.", "1,23", "12,34", "1,2345", "1,234,56", "1.2.3", "--5",
		"- 5", "5 %", "₹", "%", "-", ".", "(abc)", "(-5)", "12 kg", "Rs", "$5%", "1234567890123456", "+5", "abc", " ", "=",
		"Sec 80C", "10:30", "5-10", "1 000", "N/A", "RS232", "Rs500", "rs", "Rs.", "Rs. five",
	]
	for (const raw of staysText) eq(`text ${JSON.stringify(raw)}`, parseLiteral(raw), text(raw))

	eq("TRUE", parseLiteral("TRUE"), { type: "boolean", value: true, hint: null, decimals: 0 })
	eq("false", parseLiteral("false"), { type: "boolean", value: false, hint: null, decimals: 0 })
	eq("True", parseLiteral("True").value, true)
	eq("'0012", parseLiteral("'0012"), text("0012"))
	eq("'=A1", parseLiteral("'=A1"), text("=A1"))
	eq("'123", parseLiteral("'123"), text("123"))
	eq("'", parseLiteral("'"), text(""))
	eq("empty string", parseLiteral(""), { type: "empty", value: null, hint: null, decimals: 0 })
	eq("null", parseLiteral(null).type, "empty")
	eq("undefined", parseLiteral(undefined).type, "empty")
	eq("formula", parseLiteral("=A1+1"), { type: "formula", value: "=A1+1", hint: null, decimals: 0 })
	eq("non-string number", parseLiteral(42), num(42))
	eq("negative zero is plain zero", Object.is(parseLiteral("-0").value, 0), true)
})

group("operators and precedence", () => {
	table([
		["=1+2*3", 7],
		["=(1+2)*3", 9],
		["=10-4-3", 3],
		["=100/10/2", 5],
		["=2*3^2", 18],
		["=2^3^2", 64],
		["=-2^2", 4],
		["=2^-2", 0.25],
		["=-2^-2", 0.25],
		["=2*-3", -6],
		["=--3", 3],
		["=-(-3)", 3],
		["=+5", 5],
		['=+"abc"', "abc"],
		["=3-+2", 1],
		["=50%", 0.5],
		["=200*10%", 20],
		["=-50%", -0.5],
		["=10%%", 0.001],
		["=5%^2", 0.0025],
		["=7%", 0.07],
		["=1+2&3+4", "37"],
		['="a"&"b"', "ab"],
		["=1&2", "12"],
		['="x"&1+1', "x2"],
		["=1&2=12", false],
		['=1&2="12"', true],
		["=1=1", true],
		["=1<>1", false],
		["=2>1", true],
		["=1>=1", true],
		["=1<=0", false],
		["=1<2", true],
		["=1+1=2", true],
		["=2*3>5", true],
		["=1<2<3", false],
		["=3>2>1", true],
		['="a"="A"', true],
		['="a"<"b"', true],
		['="B">"a"', true],
		['="abc">999', true],
		['=TRUE>"zzz"', true],
		["=FALSE<TRUE", true],
		["=0.1+0.2=0.3", true],
		["=0.1+0.2-0.3", 0],
		["=1-0.9-0.1", 0],
		["=0.5-0.4-0.1", 0],
		["=1.1-1", 0.1],
		["=1e3", 1000],
		["=1.5E-2", 0.015],
		["=2E+2", 200],
		["=.5+.5", 1],
		['="say ""hi"""', 'say "hi"'],
		['="a,b)"&"("', "a,b)("],
		['=""', ""],
		["=TRUE", true],
		["=true", true],
		["=False", false],
		["=TRUE()", true],
		["=TRUE+TRUE", 2],
		['=TRUE&""', "TRUE"],
		["= 1 +  2 ", 3],
		["=SUM( 1 , 2 )", 3],
		["=sum(1,2)", 3],
		["=Sum(1,2)*pi()/PI()", 3],
		["=((((1))))", 1],
		["=1/3*3", 1],
		["=10/4", 2.5],
	])
	eq("-0 never leaks", Object.is(ev("=-0"), 0), true)
	eq("0*-1 displays as 0", formatValue(ev("=0*-1")), "0")
})

group("coercion", () => {
	const grid = [["", "'5", "abc", "TRUE", "12%"], ["1", "x", "TRUE", "'5", ""]]
	table(
		[
			["=A1+1", 1],
			['=A1&"x"', "x"],
			["=A1", 0],
			["=A1=0", true],
			['=A1=""', true],
			["=A1=FALSE", true],
			["=A1*5", 0],
			["=-A1", 0],
			["=B1+1", 6],
			["=B1*2", 10],
			['=B1&"!"', "5!"],
			["=B1=5", false],
			["=C1+1", VALUE],
			["=-C1", VALUE],
			["=C1%", VALUE],
			["=D1+1", 2],
			["=D1*10", 10],
			["=E1*200", 24],
			['="5"+1', 6],
			['="5"*"4"', 20],
			['="1,234"+1', 1235],
			['="12%"+0', 0.12],
			['="₹1,200"/2', 600],
			['=" 7 "+1', 8],
			['="abc"+1', VALUE],
			['=""+1', VALUE],
			['=-"3"', -3],
			["=TRUE+1", 2],
			["=FALSE*5", 0],
			["=TRUE/FALSE", DIV0],
			// Aggregates skip text and booleans that come from cells…
			["=SUM(A2:D2)", 1],
			["=AVERAGE(A2:D2)", 1],
			["=COUNT(A2:D2)", 1],
			["=MAX(A2:D2)", 1],
			["=MIN(A2:D2)", 1],
			["=PRODUCT(A2:D2)", 1],
			["=SUM(B1)", 0],
			["=SUM(B1,1)", 1],
			["=SUM(D1)", 0],
			["=COUNTA(A2:E2)", 4],
			// …but coerce values written directly as arguments.
			['=SUM("5",TRUE,2)', 8],
			['=SUM("x")', VALUE],
			['=AVERAGE("4",TRUE)', 2.5],
			['=MAX("7",3)', 7],
			["=MIN(5,TRUE)", 1],
			['=COUNT("5",TRUE,"x",1)', 3],
			["=SUM(1,,2)", 3],
			["=SUM(B1+1,1)", 7],
		],
		grid
	)
})

group("errors", () => {
	const grid = [["=1/0", "5", "", "=FOO()", "=A1+1"]]
	table(
		[
			["=1/0", DIV0],
			["=0/0", DIV0],
			["=B1/C1", DIV0],
			["=MOD(5,0)", DIV0],
			["=0^-1", DIV0],
			["=SQRT(-1)", NUM],
			["=1E308*10", NUM],
			["=10^400", NUM],
			["=0^0", NUM],
			["=(-8)^(1/3)", NUM],
			["=FOO(1)", NAME],
			["=foo", NAME],
			["=B1+foo", NAME],
			["=SUMM(B1)", NAME],
			["=#REF!+1", REF],
			["=#REF!", REF],
			["=#N/A", NA],
			["=#DIV/0!", DIV0],
			["=#value!", VALUE],
			["=SUM(#REF!)", REF],
			["=SUM(#REF!:B2)", ERROR],
			['=IFERROR(#REF!,"x")', "x"],
			["=#N/A+#REF!", NA],
			["=#REF!+#N/A", REF],
			["=A1+1", DIV0],
			["=E1", DIV0],
			["=-A1", DIV0],
			['=A1&"x"', DIV0],
			["=A1=1", DIV0],
			["=SUM(A1:B1)", DIV0],
			["=AVERAGE(A1:B1)", DIV0],
			["=MAX(B1,A1)", DIV0],
			["=COUNT(A1:B1)", 1],
			["=COUNTA(A1:C1)", 2],
			["=IF(TRUE,1,A1)", 1],
			["=IF(A1,1,2)", DIV0],
			["=ISERROR(A1)", true],
			["=IFERROR(A1,0)", 0],
			["=D1", NAME],
			["=LEN(A1)", DIV0],
			["=VLOOKUP(A1,B1:C1,1,FALSE)", DIV0],
			["=A1:B1", VALUE],
			["=A1:B1+1", VALUE],
			["=B1:B1", 5],
			["=ABS(B1:C1)", VALUE],
			// syntax errors
			["=1+", ERROR],
			["=(1+2", ERROR],
			["=1+2)", ERROR],
			["=1 2", ERROR],
			['="abc', ERROR],
			["=SUM(1,2", ERROR],
			["=SUM(1 2)", ERROR],
			["=1+*2", ERROR],
			["=B1:", ERROR],
			["=@B1", ERROR],
			["=)", ERROR],
			["=()", ERROR],
			["=1..2", ERROR],
			["=B1 C1", ERROR],
			["=Sheet2!A1", ERROR],
			["=$", ERROR],
			["=IF(1)", ERROR],
			["=PI(1)", ERROR],
			["=NOT()", ERROR],
			["=MID(1,2)", ERROR],
		],
		grid
	)
	eq('"=" alone is text', sheet([["="]]).valueAt(0, 0), { v: "=", err: null })
	for (const code of Object.values(ERRORS)) eq(`describeError(${code})`, describeError(code).length > 5, true)
	eq("describeError unknown", describeError("nope"), "")
})

group("aggregates and criteria", () => {
	const grid = [
		["GST", "100", "10"],
		["GSTR-1", "250", "20"],
		["TDS", "0", "30"],
		["gst", "75", "40"],
		["", "x", "50"],
	]
	table(
		[
			["=SUM(C1:C5)", 150],
			["=SUM(C5:C1)", 150],
			["=sum(c1:C5)", 150],
			["=SUM($C$1:$C$5)", 150],
			["=SUM(B1:B2,C1:C2,5)", 385],
			["=SUM(C1:C9999)", 150],
			["=SUM(A1:A5)", 0],
			["=SUM(B1:C5)", 575],
			["=AVERAGE(C1:C5)", 30],
			["=AVERAGE(B1:B5)", 106.25],
			["=AVERAGE(A1:A5)", DIV0],
			["=MIN(C1:C5)", 10],
			["=MAX(C1:C5,99)", 99],
			["=MIN(A1:A5)", 0],
			["=MAX(A1:A5)", 0],
			['=MAX(B1:B5,"300")', 300],
			["=MIN(B1:B5,-4)", -4],
			["=COUNT(A1:C5)", 9],
			["=COUNTA(A1:B5)", 9],
			["=COUNTBLANK(A1:A5)", 1],
			["=COUNTBLANK(A1:C5)", 1],
			["=COUNTBLANK(A1:A40)", 36],
			["=PRODUCT(C1:C3)", 6000],
			['=PRODUCT(2,"3")', 6],
			["=PRODUCT(A1:A5)", 0],
			["=MEDIAN(C1:C5)", 30],
			["=MEDIAN(1,2,3,4)", 2.5],
			["=MEDIAN(A1:A5)", NUM],
			["=LARGE(C1:C5,2)", 40],
			["=SMALL(C1:C5,1)", 10],
			["=LARGE(C1:C5,9)", NUM],
			["=SUMPRODUCT(B1:B4,C1:C4)", 9000],
			["=SUMPRODUCT(B1:B4,C1:C3)", VALUE],
			['=COUNTIF(B1:B5,">100")', 1],
			['=COUNTIF(B1:B5,">=100")', 2],
			['=COUNTIF(B1:B5,"<100")', 2],
			['=COUNTIF(B1:B5,"<=75")', 2],
			['=COUNTIF(B1:B5,"<>0")', 4],
			['=COUNTIF(B1:B5,"=0")', 1],
			["=COUNTIF(B1:B5,100)", 1],
			['=COUNTIF(B1:B5,"100")', 1],
			["=COUNTIF(B1:B5,C1*10)", 1],
			['=COUNTIF(B1:B5,">"&C5)', 3],
			['=COUNTIF(A1:A5,"GST*")', 3],
			['=COUNTIF(A1:A5,"gst")', 2],
			['=COUNTIF(A1:A5,"?DS")', 1],
			['=COUNTIF(A1:A5,"*-1")', 1],
			['=COUNTIF(A1:A5,"*")', 4],
			['=COUNTIF(A1:A5,"")', 1],
			['=COUNTIF(A1:A5,"<>")', 4],
			['=COUNTIF(A1:A5,"<>GST")', 3],
			['=COUNTIF(A1:A5,">=T")', 1],
			['=COUNTIF(A1:A5,"G~*")', 0],
			["=COUNTIF(A1:A5,A4)", 2],
			['=COUNTIF(5,">1")', VALUE],
			['=SUMIF(A1:A5,"GST*",B1:B5)', 425],
			['=SUMIF(B1:B5,">50")', 425],
			['=SUMIF(A1:A5,"TDS",C1:C5)', 30],
			['=SUMIF(A1:A5,"gst",C1)', 50],
			['=SUMIF(A1:A5,"nothing",C1:C5)', 0],
			['=SUMIF(B1:B5,"<>0",C1:C5)', 120],
			['=AVERAGEIF(B1:B5,">0")', 141.66666666666666],
			['=AVERAGEIF(B1:B5,">1000")', DIV0],
			['=AVERAGEIF(A1:A5,"GST",C1:C5)', 25],
			['=COUNTIFS(A1:A5,"GST*",B1:B5,">=100")', 2],
			['=SUMIFS(C1:C5,A1:A5,"GST*",B1:B5,"<200")', 50],
			['=AVERAGEIFS(C1:C5,A1:A5,"GST*",B1:B5,"<200")', 25],
			['=COUNTIFS(A1:A5,"GST*",B1:B4,">0")', VALUE],
		],
		grid
	)
	table([['=COUNTIF(A1:C1,TRUE)', 1], ['=COUNTIF(A1:C1,"TRUE")', 1], ["=COUNTIF(A1:C1,5)", 2]], [["TRUE", "5", "'5"]])
})

group("math functions", () => {
	table([
		["=ROUND(2.5,0)", 3],
		["=ROUND(2.5)", 3],
		["=ROUND(-2.5,0)", -3],
		["=ROUND(1.005,2)", 1.01],
		["=ROUND(2.675,2)", 2.68],
		["=ROUND(1234.5678,2)", 1234.57],
		["=ROUND(1234.5678,-2)", 1200],
		["=ROUND(1250,-2)", 1300],
		["=ROUND(0.5,0)", 1],
		["=ROUND(-0.4,0)", 0],
		["=ROUND(2.4999,0)", 2],
		["=ROUND(1/3,4)", 0.3333],
		["=ROUNDUP(3.2,0)", 4],
		["=ROUNDUP(-3.2,0)", -4],
		["=ROUNDUP(3.14159,2)", 3.15],
		["=ROUNDUP(31.4,-1)", 40],
		["=ROUNDUP(3,0)", 3],
		["=ROUNDUP(0.1+0.2,1)", 0.3],
		["=ROUNDDOWN(3.9,0)", 3],
		["=ROUNDDOWN(-3.9,0)", -3],
		["=ROUNDDOWN(3.14159,3)", 3.141],
		["=ROUNDDOWN(1999,-3)", 1000],
		["=TRUNC(-8.9)", -8],
		["=TRUNC(8.97,1)", 8.9],
		["=INT(8.9)", 8],
		["=INT(-8.9)", -9],
		["=INT(5)", 5],
		["=ABS(-5)", 5],
		["=ABS(5)", 5],
		["=SIGN(-3)", -1],
		["=SIGN(0)", 0],
		["=MOD(10,3)", 1],
		["=MOD(-10,3)", 2],
		["=MOD(10,-3)", -2],
		["=MOD(5.5,2)", 1.5],
		["=MOD(6,3)", 0],
		["=POWER(2,10)", 1024],
		["=POWER(4,0.5)", 2],
		["=POWER(2,-1)", 0.5],
		["=POWER(-8,1/3)", NUM],
		["=POWER(0,0)", NUM],
		["=SQRT(16)", 4],
		["=SQRT(2)", 1.4142135623730951],
		["=SQRT(0)", 0],
		["=CEILING(2.5,1)", 3],
		["=CEILING(2.5)", 3],
		["=CEILING(4.42,0.05)", 4.45],
		["=CEILING(11,5)", 15],
		["=CEILING(10,5)", 10],
		["=CEILING(1.1,0.1)", 1.1],
		["=CEILING(-2.5,-2)", -4],
		["=CEILING(-2.5,2)", -2],
		["=CEILING(2.5,-2)", NUM],
		["=CEILING(2.5,0)", 0],
		["=FLOOR(2.5,1)", 2],
		["=FLOOR(14,5)", 10],
		["=FLOOR(0.7,0.1)", 0.7],
		["=FLOOR(4.42,0.05)", 4.4],
		["=FLOOR(-2.5,-2)", -2],
		["=FLOOR(-2.5,2)", -4],
		["=FLOOR(2.5,-2)", NUM],
		["=FLOOR(2.5,0)", DIV0],
		["=MROUND(10,3)", 9],
		["=MROUND(-10,-3)", -9],
		["=MROUND(1.3,0.2)", 1.4],
		["=MROUND(5,-2)", NUM],
		["=PI()", 3.141592653589793],
		["=ROUND(PI(),4)", 3.1416],
		["=EXP(0)", 1],
		["=LN(1)", 0],
		["=LN(0)", NUM],
		["=LOG(100)", 2],
		["=LOG(8,2)", 3],
		["=LOG10(1000)", 3],
		['=ABS("x")', VALUE],
		['=ROUND("2.567",1)', 2.6],
	])
})

group("logic and information", () => {
	const grid = [["", "5", "text", "=1/0", "=NA()", "''"]]
	table(
		[
			['=IF(1>0,"y","n")', "y"],
			['=IF(0,"y","n")', "n"],
			['=IF(FALSE,"y")', false],
			["=IF(TRUE,,5)", 0],
			['=IF("abc",1,2)', VALUE],
			['=IF("true",1,2)', 1],
			["=IF(A1,1,2)", 2],
			["=IF(B1,1,2)", 1],
			["=IF(1/0,1,2)", DIV0],
			["=IF(TRUE,1,1/0)", 1],
			["=IF(FALSE,1/0,2)", 2],
			['=IF(B1>3,"big",IF(B1>1,"mid","small"))', "big"],
			["=IF(TRUE,B1,A1)+1", 6],
			["=SUM(IF(TRUE,B1,A1),1)", 6],
			['=IFERROR(1/0,"x")', "x"],
			['=IFERROR(5,"x")', 5],
			["=IFERROR(D1,B1)", 5],
			['=IFERROR(VLOOKUP("z",B1:C1,2,FALSE),"none")', "none"],
			["=IFNA(#N/A,1)", 1],
			["=IFNA(E1,1)", 1],
			["=IFNA(1/0,1)", DIV0],
			["=IFS(FALSE,1,TRUE,2)", 2],
			["=IFS(FALSE,1)", NA],
			["=AND(TRUE,1)", true],
			["=AND(TRUE,0)", false],
			["=AND(1>0,2>1,3>2)", true],
			["=OR(FALSE,0)", false],
			["=OR(FALSE,2)", true],
			['=AND("x")', VALUE],
			['=AND("true",TRUE)', true],
			["=AND(C1:C1)", VALUE],
			["=AND(B1:C1)", true],
			["=AND(1/0,FALSE)", DIV0],
			["=OR(TRUE,D1)", DIV0],
			["=NOT(TRUE)", false],
			["=NOT(0)", true],
			["=NOT(A1)", true],
			["=XOR(TRUE,TRUE)", false],
			["=XOR(TRUE,FALSE)", true],
			['=CHOOSE(2,"a","b","c")', "b"],
			['=CHOOSE(5,"a")', VALUE],
			["=CHOOSE(1,1,1/0)", 1],
			['=SWITCH(2,1,"one",2,"two","other")', "two"],
			['=SWITCH(9,1,"one","other")', "other"],
			['=SWITCH(9,1,"one")', NA],
			["=ISBLANK(A1)", true],
			["=ISBLANK(B1)", false],
			["=ISBLANK(F1)", false],
			["=ISBLANK(Z99)", true],
			["=ISNUMBER(5)", true],
			["=ISNUMBER(B1)", true],
			['=ISNUMBER("5")', false],
			["=ISNUMBER(A1)", false],
			["=ISNUMBER(1/0)", false],
			["=ISTEXT(C1)", true],
			["=ISTEXT(1)", false],
			["=ISTEXT(A1)", false],
			["=ISLOGICAL(TRUE)", true],
			["=ISLOGICAL(1)", false],
			["=ISERROR(1/0)", true],
			["=ISERROR(E1)", true],
			["=ISERROR(B1)", false],
			["=ISNA(#N/A)", true],
			["=ISNA(E1)", true],
			["=ISNA(1/0)", false],
			["=NA()", NA],
		],
		grid
	)
})

group("text functions", () => {
	const grid = [["a", "b", ""], ["1", "", "TRUE"], ["  padded  ", "hello world", "Hello"]]
	table(
		[
			['=CONCAT("a",1,TRUE)', "a1TRUE"],
			["=CONCAT(A1:C2)", "ab1TRUE"],
			['=CONCATENATE("a","b","c")', "abc"],
			['=CONCAT("x",A2+1)', "x2"],
			['=CONCAT(0.1+0.2,"")', "0.3"],
			['=1/3&""', "0.333333333333333"],
			['=2/3&""', "0.666666666666667"],
			["=LEN(1/3)", 17],
			['=1234.5&""', "1234.5"],
			['=0.000123456789012345&""', "0.000123456789012345"],
			['=1E+20&""', "1E+20"],
			['=TEXTJOIN(", ",TRUE,"a","","b")', "a, b"],
			['=TEXTJOIN("-",FALSE,"a","","b")', "a--b"],
			['=TEXTJOIN("|",TRUE,A1:C2)', "a|b|1|TRUE"],
			['=TEXTJOIN("|",FALSE,A1:C1)', "a|b|"],
			['=LEN("hello")', 5],
			["=LEN(12345)", 5],
			['=LEN("")', 0],
			["=LEN(C1)", 0],
			["=LEN(A3)", 10],
			['=UPPER("abc")', "ABC"],
			['=LOWER("ABC")', "abc"],
			['=PROPER("hello wORLD")', "Hello World"],
			['=PROPER("2-way street")', "2-Way Street"],
			['=PROPER("o\'brien & sons")', "O'Brien & Sons"],
			["=PROPER(B3)", "Hello World"],
			['=TRIM("  a   b  ")', "a b"],
			["=TRIM(A3)", "padded"],
			['=LEFT("hello",2)', "he"],
			['=LEFT("hello")', "h"],
			['=LEFT("hello",99)', "hello"],
			['=LEFT("hello",0)', ""],
			['=LEFT("hello",-1)', VALUE],
			["=LEFT(12345,2)", "12"],
			['=RIGHT("hello",3)', "llo"],
			['=RIGHT("hello")', "o"],
			['=RIGHT("hello",99)', "hello"],
			['=MID("hello",2,3)', "ell"],
			['=MID("hello",0,1)', VALUE],
			['=MID("hello",10,2)', ""],
			['=MID("hello",4,99)', "lo"],
			['=FIND("l","hello")', 3],
			['=FIND("L","hello")', VALUE],
			['=FIND("l","hello",4)', 4],
			['=FIND("","hello")', 1],
			['=FIND("lo","hello")', 4],
			['=FIND("h","hello",9)', VALUE],
			['=SEARCH("L","hello")', 3],
			['=SEARCH("h*o","say hello")', 5],
			['=SEARCH("z","hello")', VALUE],
			['=SEARCH("(","f(x)")', 2],
			['=SUBSTITUTE("a-b-c","-","+")', "a+b+c"],
			['=SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"],
			['=SUBSTITUTE("abc","x","y")', "abc"],
			['=SUBSTITUTE("aaa","a","b",5)', "aaa"],
			['=SUBSTITUTE("a.b","." ,"")', "ab"],
			['=REPLACE("abcdef",2,3,"X")', "aXef"],
			['=REPT("ab",3)', "ababab"],
			['=REPT("a",0)', ""],
			['=REPT("a",-1)', VALUE],
			['=EXACT("a","A")', false],
			['=EXACT("a","a")', true],
			['=VALUE("1,234.5")', 1234.5],
			['=VALUE("12%")', 0.12],
			['=VALUE("₹1,200")', 1200],
			['=VALUE("(500)")', -500],
			['=VALUE("1e3")', 1000],
			['=VALUE(" 42 ")', 42],
			['=VALUE("0012")', 12],
			['=VALUE("abc")', VALUE],
			['=VALUE("")', VALUE],
			["=VALUE(C1)", 0],
			['=TEXT(1234.567,"#,##0.00")', "1,234.57"],
			['=TEXT(1234.567,"#,##0")', "1,235"],
			['=TEXT(1234.567,"0")', "1235"],
			['=TEXT(5,"0.00")', "5.00"],
			['=TEXT(2.5,"0")', "3"],
			['=TEXT(1.005,"0.00")', "1.01"],
			['=TEXT(0.256,"0%")', "26%"],
			['=TEXT(0.256,"0.00%")', "25.60%"],
			['=TEXT(0.07,"0%")', "7%"],
			['=TEXT(-1234.5,"#,##0.00")', "-1,234.50"],
			['=TEXT(7,"000")', "007"],
			['=TEXT(0,"#,##0")', "0"],
			['=TEXT(1234567.891,"#,##,##0.00")', "12,34,567.89"],
			['=TEXT(1234.5,"₹#,##0.00")', "₹1,234.50"],
			['=TEXT(1234.5,"$#,##0.00")', "$1,234.50"],
			['=TEXT(0.5,"0.0#")', "0.5"],
			['=TEXT(0.125,"0.0#")', "0.13"],
			['=TEXT(5,"0 ""kg""")', "5 kg"],
			['=TEXT(-5,"0;(0)")', "(5)"],
			['=TEXT(0,"0;(0);""nil""")', "nil"],
			['=TEXT(1234.5,"General")', "1234.5"],
			['=TEXT("abc","0")', "abc"],
			['=TEXT("12.5","0.00")', "12.50"],
			['=TEXT(45292,"dd-mm-yyyy")', "01-01-2024"],
			['=TEXT(45292,"d mmm yyyy")', "1 Jan 2024"],
			['=TEXT(45292,"dddd, mmmm d, yyyy")', "Monday, January 1, 2024"],
			['=TEXT(45292,"dd/mm/yy")', "01/01/24"],
			['=TEXT(45351,"ddd d-mmm")', "Thu 29-Feb"],
			['="Total: "&TEXT(SUM(1234,0.5),"#,##0.00")', "Total: 1,234.50"],
		],
		grid
	)
})

group("lookup functions", () => {
	const grid = [
		["Code", "Name", "Rate", "Desc"],
		["101", "Apple", "5", "50"],
		["205", "Banana", "12", "40"],
		["310", "Cherry", "18", "30"],
		["402", "Dates", "28", "20"],
	]
	table(
		[
			["=VLOOKUP(205,A2:C5,2,FALSE)", "Banana"],
			["=VLOOKUP(205,A2:C5,3,0)", 12],
			["=VLOOKUP(999,A2:C5,2,FALSE)", NA],
			["=VLOOKUP(300,A2:C5,2)", "Banana"],
			["=VLOOKUP(300,A2:C5,2,TRUE)", "Banana"],
			["=VLOOKUP(310,A2:C5,2,TRUE)", "Cherry"],
			["=VLOOKUP(50,A2:C5,2)", NA],
			["=VLOOKUP(1000,A2:C5,3)", 28],
			["=VLOOKUP(205,A2:C5,4,FALSE)", REF],
			["=VLOOKUP(205,A2:C5,0,FALSE)", VALUE],
			['=VLOOKUP("banana",B2:C5,2,FALSE)', 12],
			['=VLOOKUP("ch*",B2:C5,2,FALSE)', 18],
			['=VLOOKUP("205",A2:C5,2,FALSE)', NA],
			["=VLOOKUP(205,A2:C5,2,)", "Banana"],
			["=VLOOKUP(A3,A2:D5,4,FALSE)*2", 80],
			["=VLOOKUP(205,A2:C40,3,FALSE)", 12],
			['=HLOOKUP("Name",A1:C5,3,FALSE)', "Banana"],
			['=HLOOKUP("Rate",A1:C5,2,FALSE)', 5],
			['=HLOOKUP("zzz",A1:C5,2,FALSE)', NA],
			['=HLOOKUP("Rate",A1:C5,9,FALSE)', REF],
			["=INDEX(A2:C5,2,2)", "Banana"],
			["=INDEX(B2:B5,3)", "Cherry"],
			["=INDEX(A1:C1,2)", "Name"],
			["=INDEX(A2:C5,9,1)", REF],
			["=INDEX(A2:C5,1,9)", REF],
			["=INDEX(A2:C5,-1,1)", VALUE],
			["=SUM(INDEX(A2:C5,0,3))", 63],
			["=INDEX(A2:C5,2,0)", VALUE],
			["=MATCH(310,A2:A5,0)", 3],
			["=MATCH(300,A2:A5)", 2],
			["=MATCH(300,A2:A5,1)", 2],
			["=MATCH(50,A2:A5,1)", NA],
			['=MATCH("Cherry",B2:B5,0)', 3],
			['=MATCH("cherry",B2:B5,0)', 3],
			['=MATCH("x",B2:B5,0)', NA],
			['=MATCH("Rate",A1:C1,0)', 3],
			["=MATCH(35,D2:D5,-1)", 2],
			["=MATCH(20,D2:D5,-1)", 4],
			["=MATCH(1,A2:C5,0)", NA],
			["=INDEX(B2:B5,MATCH(402,A2:A5,0))", "Dates"],
			["=XLOOKUP(310,A2:A5,B2:B5)", "Cherry"],
			['=XLOOKUP(1,A2:A5,B2:B5,"none")', "none"],
			["=XLOOKUP(1,A2:A5,B2:B5)", NA],
			["=ROW(A5)", 5],
			["=COLUMN(C1)", 3],
			["=ROW()", 30],
			["=COLUMN()", 12],
			["=ROWS(A1:C5)", 5],
			["=COLUMNS(A1:C5)", 3],
			["=ROWS(A1:A1000)", 1000],
		],
		grid
	)
})

group("dates", () => {
	table([
		["=DATE(2024,1,1)", 45292],
		["=DATE(2000,1,1)", 36526],
		["=DATE(1900,1,1)", 1],
		["=DATE(1900,2,28)", 59],
		["=DATE(1900,3,1)", 61],
		["=DATE(1970,1,1)", 25569],
		["=DATE(2024,2,29)", 45351],
		["=DATE(2024,13,1)", 45658],
		["=DATE(2024,3,0)", 45351],
		["=DATE(2024,1,-1)", 45290],
		["=DATE(24,1,1)", 8767],
		["=DATE(10000,1,1)", NUM],
		["=DATE(1899,1,1)", 693598],
		["=DATE(2024,1,1)+30", 45322],
		["=DATE(2024,3,1)-DATE(2024,2,1)", 29],
		["=YEAR(45292)", 2024],
		["=MONTH(45351)", 2],
		["=DAY(45351)", 29],
		["=YEAR(60)", 1900],
		["=MONTH(60)", 2],
		["=DAY(60)", 29],
		["=MONTH(61)", 3],
		["=DAY(61)", 1],
		["=DAY(59)", 28],
		["=DAY(1)", 1],
		["=MONTH(1)", 1],
		["=YEAR(-1)", NUM],
		["=YEAR(45292.75)", 2024],
		['=YEAR("2024-03-15")', 2024],
		['=MONTH("15/03/2024")', 3],
		['=DAY("15 Mar 2024")', 15],
		['=YEAR("not a date")', VALUE],
		["=WEEKDAY(45292)", 2],
		["=WEEKDAY(45292,2)", 1],
		["=WEEKDAY(45298)", 1],
		["=WEEKDAY(45298,2)", 7],
		["=WEEKDAY(45298,3)", 6],
		["=TODAY()", 46358],
		["=NOW()", 46358.5],
		["=TODAY()=DATE(2026,12,2)", true],
		["=YEAR(TODAY())", 2026],
		["=MONTH(TODAY())", 12],
		["=DAY(TODAY())", 2],
		["=EDATE(DATE(2024,1,31),1)", 45351],
		["=EDATE(DATE(2024,3,15),-2)", 45306],
		["=EDATE(DATE(2024,11,30),3)", 45716],
		["=EOMONTH(DATE(2024,2,10),0)", 45351],
		["=EOMONTH(DATE(2024,1,15),1)", 45351],
		["=EOMONTH(DATE(2024,12,5),0)", 45657],
		["=DAYS(DATE(2024,3,1),DATE(2024,2,1))", 29],
		['=DATEVALUE("2024-01-01")', 45292],
		['=DATEVALUE("01/01/2024")', 45292],
		['=DATEVALUE("1 January 2024")', 45292],
		['=DATEVALUE("1-Jan-2024")', 45292],
		['=DATEVALUE("January 1, 2024")', 45292],
		['=DATEVALUE("31/02/2024")', VALUE],
		['=DATEVALUE("hello")', VALUE],
	])
})

group("sheet calculation", () => {
	const grid = [
		["10", "=A1*2", "=B1+A1"],
		["text", "'0012", "TRUE"],
		["", "=A2", "=A3"],
		["=SUM(A1:C1)", "=Z99+1", "=SUM(A1:Z99)"],
	]
	const calc = sheet(grid)
	eq("literal number", calc.valueAt(0, 0), { v: 10, err: null })
	eq("formula", calc.valueAt(0, 1), { v: 20, err: null })
	eq("dependent formula", calc.valueAt(0, 2), { v: 30, err: null })
	eq("literal text", calc.valueAt(1, 0), { v: "text", err: null })
	eq("apostrophe text", calc.valueAt(1, 1), { v: "0012", err: null })
	eq("boolean", calc.valueAt(1, 2), { v: true, err: null })
	eq("empty", calc.valueAt(2, 0), { v: null, err: null })
	eq("reference to text", calc.valueAt(2, 1), { v: "text", err: null })
	eq("reference to empty is 0", calc.valueAt(2, 2), { v: 0, err: null })
	eq("sum", calc.valueAt(3, 0), { v: 60, err: null })
	eq("ref outside the sheet is empty", calc.valueAt(3, 1), { v: 1, err: null })
	eq("valueAt outside the sheet", calc.valueAt(50, 50), { v: null, err: null })
	eq("valueAt negative", calc.valueAt(-1, 0), { v: null, err: null })
	eq("rows / cols exposed", [calc.rows, calc.cols], [4, 3])
	eq("same result object on repeat", calc.valueAt(0, 1) === calc.valueAt(0, 1), true)

	// The big range in C4 contains C4 itself.
	eq("range containing own cell", calc.valueAt(3, 2), { v: null, err: CYCLE })

	let reads = 0
	const counted = createCalc({ rows: 4, cols: 3, getRaw: (r, c) => (reads++, grid[r][c]) })
	for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) counted.valueAt(r, c)
	const firstPass = reads
	for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) counted.valueAt(r, c)
	eq("memoised: second pass reads nothing", reads, firstPass)
	eq("each cell read at most twice", firstPass <= 24, true)

	const undefinedCells = createCalc({ rows: 2, cols: 2, getRaw: (r, c) => (r === 0 && c === 0 ? "=B1+B2+1" : r === 1 ? null : undefined) })
	eq("null / undefined raw is empty", undefinedCells.valueAt(0, 0), { v: 1, err: null })
	const numeric = createCalc({ rows: 1, cols: 2, getRaw: (r, c) => (c === 0 ? 7 : "=A1*2") })
	eq("non-string raw is accepted", numeric.valueAt(0, 1), { v: 14, err: null })
	eq("empty sheet", createCalc({ rows: 0, cols: 0, getRaw: () => "" }).valueAt(0, 0), { v: null, err: null })
})

group("circular references", () => {
	const self = sheet([["=A1"]])
	eq("self", self.valueAt(0, 0).err, CYCLE)
	const selfMath = sheet([["=A1+1", "=1+1"]])
	eq("self arithmetic", selfMath.valueAt(0, 0).err, CYCLE)
	eq("unrelated cell unaffected", selfMath.valueAt(0, 1).v, 2)

	const direct = sheet([["=B1", "=A1"]])
	eq("direct A", direct.valueAt(0, 0).err, CYCLE)
	eq("direct B", direct.valueAt(0, 1).err, CYCLE)

	const grid = [["=B1+1", "=C1+1", "=A1+1", "=A1*2", "=IFERROR(A1,0)", "=ISERROR(B1)", "5", "=G1+1"]]
	for (const order of [[0, 1, 2, 3, 4, 5, 6, 7], [7, 6, 5, 4, 3, 2, 1, 0], [4, 5, 3, 1, 0, 2, 7, 6]]) {
		const calc = sheet(grid)
		for (const c of order) calc.valueAt(0, c)
		const label = `order ${order.join("")}`
		eq(`${label}: indirect cycle`, [0, 1, 2].map((c) => calc.valueAt(0, c).err), [CYCLE, CYCLE, CYCLE])
		eq(`${label}: dependent of a cycle`, calc.valueAt(0, 3).err, CYCLE)
		eq(`${label}: IFERROR cannot hide a cycle`, calc.valueAt(0, 4).err, CYCLE)
		eq(`${label}: ISERROR cannot hide a cycle`, calc.valueAt(0, 5).err, CYCLE)
		eq(`${label}: independent cells still work`, calc.valueAt(0, 7).v, 6)
	}

	const viaRange = sheet([["=SUM(A1:A3)"], ["1"], ["2"]])
	eq("range including itself", viaRange.valueAt(0, 0).err, CYCLE)
	const viaFunctions = sheet([["=COUNT(B1:B2)", "=A1"], ["=COUNTIF(B1:B2,1)", "=A2"], ["=VLOOKUP(1,B3:C3,2,FALSE)", "1", "=A3"]])
	eq("cycle through COUNT", viaFunctions.valueAt(0, 0).err, CYCLE)
	eq("cycle through COUNTIF", viaFunctions.valueAt(1, 0).err, CYCLE)
	eq("cycle through VLOOKUP", viaFunctions.valueAt(2, 0).err, CYCLE)
	const untaken = sheet([["=IF(TRUE,5,A1)"]])
	eq("untaken branch does not cycle", untaken.valueAt(0, 0).v, 5)
	const extended = sheet([["x", "=SUMIF(A1:A2,\"x\",B1)"], ["x", "3"]])
	eq("SUMIF reaching its own cell through the extended sum range", extended.valueAt(0, 1).err, CYCLE)
})

group("recursion guards", () => {
	const rows = 20000
	const chain = createCalc({ rows, cols: 1, getRaw: (r) => (r === 0 ? "1" : `=A${r}+1`) })
	eq("20,000 cell dependency chain", chain.valueAt(rows - 1, 0), { v: rows, err: null })
	const reverse = createCalc({ rows, cols: 1, getRaw: (r) => (r === rows - 1 ? "1" : `=A${r + 2}+1`) })
	eq("chain evaluated from the far end", reverse.valueAt(0, 0), { v: rows, err: null })
	const loop = createCalc({ rows, cols: 1, getRaw: (r) => (r === 0 ? `=A${rows}` : `=A${r}+1`) })
	eq("20,000 cell cycle", loop.valueAt(rows - 1, 0).err, CYCLE)

	eq("4,000 term sum", ev("=1" + "+1".repeat(4000)), 4001)
	eq("50 nested parentheses", ev("=" + "(".repeat(50) + "7" + ")".repeat(50)), 7)
	eq("5,000 nested parentheses", ev("=" + "(".repeat(3000) + "1" + ")".repeat(3000)), ERROR)
	eq("5,000 unary minuses", ev("=" + "-".repeat(5000) + "1"), ERROR)
	eq("deeply nested calls", ev("=" + "ABS(".repeat(2000) + "1" + ")".repeat(2000)), ERROR)
	eq("40 nested calls", ev("=" + "ABS(".repeat(40) + "-1" + ")".repeat(40)), 1)
	eq("formula longer than 8192 characters", ev('="' + "x".repeat(9000) + '"'), ERROR)
})

group("number formatting", () => {
	const fmt = (value, type, decimals) => formatValue(value, type ? { type, decimals } : null)
	eq("general 0.1+0.2", fmt(0.1 + 0.2), "0.3")
	eq("general 1/3", fmt(1 / 3), "0.3333333333")
	eq("general 2/3", fmt(2 / 3), "0.6666666667")
	eq("general large fraction", fmt(1234567.891), "1234567.891")
	eq("general integer", fmt(100), "100")
	eq("general no grouping", fmt(1234567), "1234567")
	eq("general negative", fmt(-2.5), "-2.5")
	eq("general -0", fmt(-0), "0")
	eq("general 15 digits", fmt(123456789012345), "123456789012345")
	eq("general 1e15", fmt(1e15), "1E+15")
	eq("general 1.5e-10", fmt(1.5e-10), "1.5E-10")
	eq("general 1e21", fmt(1.23456789e21), "1.23457E+21")
	eq("general small", fmt(0.000001234), "0.000001234")
	eq("general 1e-9", fmt(1e-9), "0.000000001")
	eq("general float noise", fmt(1.1 * 3), "3.3")
	eq("general 4.35*100", fmt(4.35 * 100), "435")
	eq("general explicit", fmt(1234.5, "general"), "1234.5")
	eq("general undefined fmt", formatValue(1234.5), "1234.5")
	eq("fixed keeps decimals without grouping", formatValue(1234567.5, { type: "fixed", decimals: 2 }), "1234567.50")
	eq("fixed defaults to 2 decimals", formatValue(12, { type: "fixed" }), "12.00")
	eq("fixed rounds half away from zero", formatValue(-1.005, { type: "fixed", decimals: 2 }), "-1.01")
	eq("fixed with 0 decimals", formatValue(2.5, { type: "fixed", decimals: 0 }), "3")
	eq("unknown type falls back to general", fmt(1234.5, "weird"), "1234.5")
	eq("text type on a number", fmt(1234.5, "text"), "1234.5")

	eq("number default", fmt(1234.5, "number"), "1,234.50")
	eq("number 0 decimals", fmt(1234.5, "number", 0), "1,235")
	eq("number 1 decimal negative", fmt(-1234.567, "number", 1), "-1,234.6")
	eq("number millions", fmt(1234567.891, "number"), "1,234,567.89")
	eq("number half rounds away from zero", fmt(0.005, "number"), "0.01")
	eq("number 1.005", fmt(1.005, "number"), "1.01")
	eq("number carry", fmt(999.995, "number"), "1,000.00")
	eq("number tiny negative", fmt(-0.001, "number"), "0.00")
	eq("number small", fmt(5, "number", 3), "5.000")
	eq("number decimals clamped", fmt(1.5, "number", 99), "1.5000000000")

	eq("inr", fmt(1234567.5, "inr"), "₹12,34,567.50")
	eq("inr negative", fmt(-1200, "inr"), "-₹1,200.00")
	eq("inr lakh", fmt(100000, "inr", 0), "₹1,00,000")
	eq("inr crore", fmt(12345678901, "inr"), "₹12,34,56,78,901.00")
	eq("inr hundreds", fmt(999, "inr"), "₹999.00")
	eq("inr thousand", fmt(1000, "inr", 0), "₹1,000")
	eq("inr ten thousand", fmt(10000, "inr", 0), "₹10,000")
	eq("indian", fmt(1234567, "indian", 0), "12,34,567")
	eq("indian default decimals", fmt(-1234567.891, "indian"), "-12,34,567.89")
	eq("usd", fmt(1234.5, "usd"), "$1,234.50")
	eq("usd negative", fmt(-5, "usd"), "-$5.00")
	eq("usd million", fmt(1234567, "usd", 0), "$1,234,567")
	eq("eur", fmt(1000, "eur"), "€1,000.00")
	eq("gbp", fmt(0.5, "gbp"), "£0.50")

	eq("percent", fmt(0.125, "percent"), "12.5%")
	eq("percent whole", fmt(0.12, "percent"), "12%")
	eq("percent third", fmt(1 / 3, "percent"), "33.33%")
	eq("percent fixed 2", fmt(0.125, "percent", 2), "12.50%")
	eq("percent fixed 0", fmt(0.125, "percent", 0), "13%")
	eq("percent negative", fmt(-0.05, "percent"), "-5%")
	eq("percent 7", fmt(0.07, "percent"), "7%")
	eq("percent 0.57", fmt(0.57, "percent"), "57%")
	eq("percent 150", fmt(1.5, "percent"), "150%")
	eq("percent zero", fmt(0, "percent"), "0%")
	eq("percent 100", fmt(1, "percent"), "100%")

	eq("date", fmt(45292, "date"), "01-01-2024")
	eq("date today", fmt(46358, "date"), "02-12-2026")
	eq("date invalid serial", fmt(-5, "date"), "-5")

	eq("text unchanged", fmt("abc", "inr"), "abc")
	eq("numeric text unchanged", fmt("0012", "number"), "0012")
	eq("boolean", fmt(true, "number"), "TRUE")
	eq("boolean false", fmt(false), "FALSE")
	eq("null", fmt(null, "number"), "")
	eq("undefined", formatValue(undefined), "")
	eq("error code", fmt(DIV0, "number"), "#DIV/0!")
	eq("valueAt result with error", formatValue({ v: null, err: REF }, { type: "inr" }), "#REF!")
	eq("valueAt result with value", formatValue({ v: 5, err: null }, { type: "usd" }), "$5.00")
	eq("valueAt empty result", formatValue({ v: null, err: null }, { type: "usd" }), "")
	eq("infinity", fmt(Infinity), NUM)
})

group("inferFormat and displayAt", () => {
	eq("₹1,200", inferFormat("₹1,200"), { type: "inr", decimals: 0 })
	eq("Rs. 1,200.50", inferFormat("Rs. 1,200.50"), { type: "inr", decimals: 2 })
	eq("Rs 500", inferFormat("Rs 500"), { type: "inr", decimals: 0 })
	eq("$1,234.5", inferFormat("$1,234.5"), { type: "usd", decimals: 1 })
	eq("€5", inferFormat("€5"), { type: "eur", decimals: 0 })
	eq("£5.25", inferFormat("£5.25"), { type: "gbp", decimals: 2 })
	eq("12%", inferFormat("12%"), { type: "percent", decimals: 0 })
	eq("12.5%", inferFormat("12.5%"), { type: "percent", decimals: 1 })
	eq("1,234", inferFormat("1,234"), { type: "number", decimals: 0 })
	eq("1,234.50", inferFormat("1,234.50"), { type: "number", decimals: 2 })
	eq("12,34,567.50", inferFormat("12,34,567.50"), { type: "indian", decimals: 2 })
	eq("1234", inferFormat("1234"), null)
	eq("1234.50", inferFormat("1234.50"), null)
	eq("text", inferFormat("hello"), null)
	eq("empty", inferFormat(""), null)
	eq("'₹5", inferFormat("'₹5"), null)
	eq("=TODAY()", inferFormat("=TODAY()"), { type: "date" })
	eq("=DATE(…)", inferFormat("=DATE(2024,1,1)"), { type: "date" })
	eq("=A1+1", inferFormat("=A1+1"), null)
	eq("=YEAR(TODAY())", inferFormat("=YEAR(TODAY())"), null)
	eq("invalid formula", inferFormat("=1+"), null)

	const grid = [
		["₹1,200", "12.5%", "12,34,567", "1,234.50", "=A1*2", "=TODAY()"],
		["=1/0", "hello", "'0012", "TRUE", "", "1200.50"],
		["=A1/3", "=B1*2", "(1,200)", "-₹500", "$1,000.5", "=0.1+0.2"],
	]
	const calc = sheet(grid)
	const shown = (r, c, fmt) => calc.displayAt(r, c, fmt)
	eq("typed ₹", shown(0, 0), "₹1,200")
	eq("typed percent", shown(0, 1), "12.5%")
	eq("typed Indian grouping", shown(0, 2), "12,34,567")
	eq("typed Western grouping", shown(0, 3), "1,234.50")
	eq("formula, automatic", shown(0, 4), "2400")
	eq("formula, inr", shown(0, 4, { type: "inr" }), "₹2,400.00")
	eq("date formula, automatic", shown(0, 5), "02-12-2026")
	eq("date formula, general", shown(0, 5, { type: "general" }), "46358")
	eq("error", shown(1, 0), "#DIV/0!")
	eq("error ignores format", shown(1, 0, { type: "inr" }), "#DIV/0!")
	eq("text", shown(1, 1), "hello")
	eq("text ignores format", shown(1, 1, { type: "percent" }), "hello")
	eq("apostrophe text", shown(1, 2), "0012")
	eq("boolean", shown(1, 3), "TRUE")
	eq("empty", shown(1, 4), "")
	eq("empty with format", shown(1, 4, { type: "inr" }), "")
	eq("plain decimal as typed", shown(1, 5), "1200.50")
	eq("plain decimal, general", shown(1, 5, { type: "general" }), "1200.5")
	eq("explicit general on typed ₹", shown(0, 0, { type: "general" }), "1200")
	eq("explicit format wins", shown(0, 0, { type: "usd", decimals: 0 }), "$1,200")
	eq("formula number format", shown(2, 0, { type: "number" }), "400.00")
	eq("formula percent format", shown(2, 1, { type: "percent" }), "25%")
	eq("accounting negative as typed", shown(2, 2), "(1,200)")
	eq("accounting negative, number", shown(2, 2, { type: "number", decimals: 0 }), "-1,200")
	eq("negative currency", shown(2, 3), "-₹500")
	eq("usd one decimal", shown(2, 4), "$1,000.5")
	eq("float noise hidden", shown(2, 5), "0.3")
	eq("outside the sheet", shown(9, 9), "")

	// Opening and saving an existing table must not rewrite what the author typed.
	const typed = ["Rs. 1,200.00", " 18.0% ", "True", "5.0", "₹ 2,500", "$1,23,456", ".5", "0401", "31 Dec", "GSTR-1"]
	const verbatim = sheet([typed, typed.map((_, c) => `=${colToName(c)}1`)])
	eq("typed content is displayed verbatim", typed.map((_, c) => verbatim.displayAt(0, c)), typed.map((raw) => raw.trim()))
	eq("…while its values are typed", typed.map((_, c) => verbatim.valueAt(0, c).v), [1200, 0.18, true, 5, 2500, 123456, 0.5, "0401", "31 Dec", "GSTR-1"])
	eq("inferred format normalises", formatValue(1200, inferFormat("Rs. 1,200.00")), "₹1,200.00")
	eq("references show the general value", [0, 1, 2, 3].map((c) => verbatim.displayAt(1, c)), ["1200", "0.18", "TRUE", "5"])
})

group("valueToRaw", () => {
	const roundTrip = [null, true, false, 0, 12.5, -3, 0.1 + 0.2, 1234567.891, "hello", "0012", "123", "TRUE", "=A1", "12%", "₹500", "'quoted", "GSTR-1", "#DIV/0!"]
	for (const value of roundTrip) {
		const raw = valueToRaw(value)
		const expected = typeof value === "number" ? Number(value.toPrecision(15)) : value
		eq(`round trip ${JSON.stringify(value)}`, parseLiteral(raw).value, expected)
	}
	eq("null", valueToRaw(null), "")
	eq("empty text", valueToRaw(""), "")
	eq("number", valueToRaw(0.1 + 0.2), "0.3")
	eq("plain text untouched", valueToRaw("hello"), "hello")
	eq("numeric text quoted", valueToRaw("123"), "'123")
	eq("formula-like text quoted", valueToRaw("=A1"), "'=A1")
	eq("valueAt result", valueToRaw({ v: 7, err: null }), "7")
	eq("valueAt error", valueToRaw({ v: null, err: DIV0 }), "#DIV/0!")
})

group("shiftFormula", () => {
	const cases = [
		["=A1+B2", 1, 1, "=B2+C3"],
		["=$A$1+A1", 2, 3, "=$A$1+D3"],
		["=$A1+A$1", 1, 1, "=$A2+B$1"],
		["=SUM(A1:B2)", 1, 0, "=SUM(A2:B3)"],
		["=SUM($A$1:A1)", 2, 0, "=SUM($A$1:A3)"],
		["=SUM(A1:$B$2)", 1, 1, "=SUM(B2:$B$2)"],
		["=A1", -1, 0, "=#REF!"],
		["=A1", 0, -1, "=#REF!"],
		["=B2", -1, -1, "=A1"],
		["=$A$1", -5, -5, "=$A$1"],
		["=SUM(A1:B2)+C3", -1, 0, "=SUM(#REF!)+C2"],
		["=SUM(B2:A1)", -1, 0, "=SUM(#REF!)"],
		["=A1+A2", -1, 0, "=#REF!+A1"],
		['="A1"&A1', 1, 0, '="A1"&A2'],
		['=IF(A1="B2 and C3",B2,"")', 1, 1, '=IF(B2="B2 and C3",C3,"")'],
		['="He said ""A1"" "&B1', 2, 0, '="He said ""A1"" "&B3'],
		["=a1+b2", 1, 0, "=a2+b3"],
		["=sum(a1:a3)", 0, 1, "=sum(b1:b3)"],
		["=$a$1+a1", 1, 1, "=$a$1+b2"],
		["= A1 + B1 ", 1, 0, "= A2 + B2 "],
		["=SUM(A1 : B2)", 1, 1, "=SUM(B2 : C3)"],
		["=Z1", 0, 1, "=AA1"],
		["=AA1", 0, -1, "=Z1"],
		["=AZ9", 1, 1, "=BA10"],
		["=LOG10(A1)", 1, 0, "=LOG10(A2)"],
		["=A1*10%+TRUE", 1, 0, "=A2*10%+TRUE"],
		["=#REF!+A1", 1, 0, "=#REF!+A2"],
		["=A1+A1", 0, 2, "=C1+C1"],
		["=1+", 1, 1, "=1+"],
		["=A1+", 1, 1, "=B2+"],
		['="abc', 1, 1, '="abc'],
		["=A1", 0, 0, "=A1"],
		["=IF(A1>0,VLOOKUP(A1,$D$1:$E$9,2,FALSE),\"\")", 3, 0, "=IF(A4>0,VLOOKUP(A4,$D$1:$E$9,2,FALSE),\"\")"],
	]
	for (const [raw, dRow, dCol, expected] of cases) eq(`${raw} by (${dRow},${dCol})`, shiftFormula(raw, dRow, dCol), expected)
	for (const raw of ["A1", "A1+B2", "", "'=A1", "=", "12%"]) eq(`non-formula ${JSON.stringify(raw)}`, shiftFormula(raw, 2, 2), raw)
	eq("null", shiftFormula(null, 1, 1), null)
	eq("number", shiftFormula(42, 1, 1), 42)
	eq("round trip", shiftFormula(shiftFormula("=SUM(B2:C3)*$A$1-d4", 5, 7), -5, -7), "=SUM(B2:C3)*$A$1-d4")
	eq("missing deltas", shiftFormula("=A1", undefined, 1), "=B1")

	// A filled-down formula still calculates correctly.
	const rows = ["=A1*B1", 1, 2].map((_, r) => shiftFormula("=A1*B1", r, 0))
	const filled = sheet([["2", "3", rows[0]], ["4", "5", rows[1]], ["6", "7", rows[2]]])
	eq("filled formulas evaluate", [0, 1, 2].map((r) => filled.valueAt(r, 2).v), [6, 20, 42])
	eq("#REF! result evaluates as an error", ev(shiftFormula("=A1+1", -1, 0)), REF)
})

group("moveFormula", () => {
	const block = { r1: 0, c1: 0, r2: 1, c2: 1 } // A1:B2
	eq("reference inside the block follows", moveFormula("=A1+C1", block, 4, 2), "=C5+C1")
	eq("absolute reference inside the block follows too", moveFormula("=$A$1*2", block, 4, 2), "=$C$5*2")
	eq("range inside the block follows", moveFormula("=SUM(a1:B2)", block, 4, 0), "=SUM(a5:B6)")
	eq("range only partly inside stays", moveFormula("=SUM(A1:B3)", block, 4, 0), "=SUM(A1:B3)")
	eq("reference outside stays", moveFormula("=C3+D4", block, 4, 2), "=C3+D4")
	eq("strings are not touched", moveFormula('="A1"&A1', block, 1, 0), '="A1"&A2')
	eq("no movement", moveFormula("=A1", block, 0, 0), "=A1")
	eq("non-formula", moveFormula("A1", block, 1, 1), "A1")
	eq("missing block", moveFormula("=A1", null, 1, 1), "=A1")
	eq("moved above the sheet becomes #REF!", moveFormula("=B2", { r1: 1, c1: 1, r2: 1, c2: 1 }, -5, 0), "=#REF!")
})

group("adjustFormula", () => {
	const run = (type, at, count, cases) => {
		for (const [raw, expected] of cases) eq(`${type}@${at}x${count} ${raw}`, adjustFormula(raw, { type, at, count }), expected)
	}
	run("insertRows", 2, 1, [
		["=A1", "=A1"],
		["=A2", "=A2"],
		["=A3", "=A4"],
		["=$A$3", "=$A$4"],
		["=A$3+$A3", "=A$4+$A4"],
		["=SUM(A1:A5)", "=SUM(A1:A6)"],
		["=SUM(A3:A5)", "=SUM(A4:A6)"],
		["=SUM(A1:A2)", "=SUM(A1:A2)"],
		["=SUM(A1:A3)", "=SUM(A1:A4)"],
		["=SUM(A5:A1)", "=SUM(A6:A1)"],
		["=SUM($A$1:$A$5)", "=SUM($A$1:$A$6)"],
		['="A3"&A3', '="A3"&A4'],
		["=a3+sum(b1:b9)", "=a4+sum(b1:b10)"],
		["=A3 + B3", "=A4 + B4"],
		["A3", "A3"],
		["=1+", "=1+"],
	])
	run("insertRows", 0, 3, [["=A1", "=A4"], ["=SUM(A1:B2)", "=SUM(A4:B5)"]])
	run("insertCols", 1, 2, [
		["=A1+B1+C1", "=A1+D1+E1"],
		["=SUM(A1:C1)", "=SUM(A1:E1)"],
		["=$B$1", "=$D$1"],
		["=SUM(B1:C5)", "=SUM(D1:E5)"],
		["=Z1", "=AB1"],
		["=A9", "=A9"],
	])
	run("deleteRows", 1, 2, [
		["=A1", "=A1"],
		["=A2", "=#REF!"],
		["=A3", "=#REF!"],
		["=A4", "=A2"],
		["=$A$4", "=$A$2"],
		["=$A$2", "=#REF!"],
		["=SUM(A1:A5)", "=SUM(A1:A3)"],
		["=SUM(A2:A3)", "=SUM(#REF!)"],
		["=SUM(A2:A5)", "=SUM(A2:A3)"],
		["=SUM(A1:A2)", "=SUM(A1:A1)"],
		["=SUM(A3:A9)", "=SUM(A2:A7)"],
		["=SUM(A4:A9)", "=SUM(A2:A7)"],
		["=SUM(A5:A2)", "=SUM(A3:A2)"],
		["=SUM(A1:C1)", "=SUM(A1:C1)"],
		["=A2+A4", "=#REF!+A2"],
		["=SUM(A2:B3)+SUM(A1:B9)", "=SUM(#REF!)+SUM(A1:B7)"],
		['="A2"&A4', '="A2"&A2'],
		["=a4", "=a2"],
	])
	run("deleteRows", 0, 1, [["=A1", "=#REF!"], ["=A2", "=A1"], ["=SUM(A1:A3)", "=SUM(A1:A2)"]])
	run("deleteCols", 0, 1, [
		["=A1", "=#REF!"],
		["=B1", "=A1"],
		["=$B$1", "=$A$1"],
		["=SUM(A1:C1)", "=SUM(A1:B1)"],
		["=SUM(B1:C1)", "=SUM(A1:B1)"],
		["=SUM(A1:A9)", "=SUM(#REF!)"],
		['="A1"', '="A1"'],
		["=AA5", "=Z5"],
	])
	run("deleteCols", 3, 2, [["=B5", "=B5"], ["=SUM(A1:F1)", "=SUM(A1:D1)"], ["=G1", "=E1"], ["=D1+E1", "=#REF!+#REF!"]])

	eq("unknown op", adjustFormula("=A3", { type: "bogus", at: 0, count: 1 }), "=A3")
	eq("zero count", adjustFormula("=A3", { type: "insertRows", at: 0, count: 0 }), "=A3")
	eq("missing op", adjustFormula("=A3"), "=A3")
	eq("non-formula", adjustFormula("A3 text", { type: "deleteRows", at: 0, count: 5 }), "A3 text")
	eq("insert then delete restores", adjustFormula(adjustFormula("=SUM(A1:B9)+$C$4", { type: "insertRows", at: 2, count: 3 }), { type: "deleteRows", at: 2, count: 3 }), "=SUM(A1:B9)+$C$4")

	// The sheet still adds up after a row is inserted above the total.
	const before = ["1", "2", "3", "=SUM(A1:A3)"]
	const after = [before[0], "10", ...before.slice(1)].map((raw) => adjustFormula(raw, { type: "insertRows", at: 1, count: 1 }))
	eq("total row rewritten", after[4], "=SUM(A1:A4)")
	eq("total recalculated", sheet(after.map((raw) => [raw])).valueAt(4, 0).v, 16)
})

group("adjustFormula with extend", () => {
	const rows = (raw, at, count = 1) => adjustFormula(raw, { type: "insertRows", at, count, extend: true })
	const cols = (raw, at, count = 1) => adjustFormula(raw, { type: "insertCols", at, count, extend: true })
	eq("range ending right above the insert grows", rows("=SUM(B2:B3)", 3), "=SUM(B2:B4)")
	eq("grows by the inserted count", rows("=SUM(B2:B3)", 3, 3), "=SUM(B2:B6)")
	eq("$ markers are kept", rows("=SUM($B$2:$B$3)", 3), "=SUM($B$2:$B$4)")
	eq("corners in reverse order", rows("=SUM(B3:B2)", 3), "=SUM(B4:B2)")
	eq("one-cell range grows", rows("=SUM(B3:B3)", 3), "=SUM(B3:B4)")
	eq("block of several columns grows", rows("=SUM(B2:D3)", 3), "=SUM(B2:D4)")
	eq("one row across several columns does not grow", rows("=SUM(B3:D3)", 3), "=SUM(B3:D3)")
	eq("single references never grow", rows("=B3+1", 3), "=B3+1")
	eq("range ending higher up is untouched", rows("=SUM(B2:B3)", 5), "=SUM(B2:B3)")
	eq("range spanning the insert grows as usual", rows("=SUM(B2:B5)", 3), "=SUM(B2:B6)")
	eq("without extend nothing grows", adjustFormula("=SUM(B2:B3)", { type: "insertRows", at: 3, count: 1 }), "=SUM(B2:B3)")
	eq("columns: range ending left of the insert grows", cols("=SUM(B2:C2)", 3), "=SUM(B2:D2)")
	eq("columns: one column across several rows does not grow", cols("=SUM(C2:C5)", 3), "=SUM(C2:C5)")
	eq("columns: one-cell range grows", cols("=SUM(c2:c2)", 3, 2), "=SUM(c2:e2)")
	eq("deletes ignore extend", adjustFormula("=SUM(B2:B3)", { type: "deleteRows", at: 3, count: 1, extend: true }), "=SUM(B2:B3)")
})

group("extractRefs", () => {
	eq("refs and ranges", extractRefs("=A1+SUM(B2:C3)"), [
		{ r1: 0, c1: 0, r2: 0, c2: 0, start: 1, end: 3 },
		{ r1: 1, c1: 1, r2: 2, c2: 2, start: 8, end: 13 },
	])
	eq("normalised corners", extractRefs("=SUM(C3:A1)"), [{ r1: 0, c1: 0, r2: 2, c2: 2, start: 5, end: 10 }])
	eq("absolute", extractRefs("=$B$2"), [{ r1: 1, c1: 1, r2: 1, c2: 1, start: 1, end: 5 }])
	eq("string literal ignored", extractRefs('="A1"&B1').map((ref) => [ref.r1, ref.c1]), [[0, 1]])
	eq("partial formula", extractRefs("=SUM(A1:B").map((ref) => [ref.r1, ref.c1, ref.r2, ref.c2]), [[0, 0, 0, 0]])
	eq("partial range end", extractRefs("=SUM(A1:B2,").length, 1)
	eq("unterminated string", extractRefs('=A1&"oops').length, 1)
	eq("function names are not refs", extractRefs("=LOG10(100)+ATAN2(1,1)"), [])
	eq("not a formula", extractRefs("hello A1"), [])
	eq("empty", extractRefs(""), [])
	eq("positions slice the text", extractRefs("= a1 + b2:c3").map((ref) => "= a1 + b2:c3".slice(ref.start, ref.end)), ["a1", "b2:c3"])
})

group("formulaContext", () => {
	const ctx = (raw, caret) => formulaContext(raw, caret)
	eq("just =", ctx("="), { word: null, fn: null, refSlot: { start: 1, end: 1 } })
	eq("typing a name", ctx("=SU"), { word: { text: "SU", start: 1, end: 3 }, fn: null, refSlot: null })
	eq("lower-case name", ctx("=1+vlo").word, { text: "vlo", start: 3, end: 6 })
	eq("after (", ctx("=SUM("), { word: null, fn: { name: "SUM", argIndex: 0 }, refSlot: { start: 5, end: 5 } })
	eq("after ,", ctx("=SUM(A1,"), { word: null, fn: { name: "SUM", argIndex: 1 }, refSlot: { start: 8, end: 8 } })
	eq("on a reference", ctx("=SUM(A1"), { word: null, fn: { name: "SUM", argIndex: 0 }, refSlot: { start: 5, end: 7 } })
	eq("range end", ctx("=SUM(A1:"), { word: null, fn: { name: "SUM", argIndex: 0 }, refSlot: { start: 8, end: 8 } })
	eq("second corner", ctx("=SUM(A1:B2").refSlot, { start: 8, end: 10 })
	eq("nested call", ctx("=IF(A1>0,VLOOKUP(B1,C1:D9,").fn, { name: "VLOOKUP", argIndex: 2 })
	eq("back in the outer call", ctx("=IF(A1>0,VLOOKUP(B1,C1:D9,2,FALSE),").fn, { name: "IF", argIndex: 2 })
	eq("name inside a call", ctx("=IF(A1>0,RO"), { word: { text: "RO", start: 9, end: 11 }, fn: { name: "IF", argIndex: 1 }, refSlot: null })
	eq("plain brackets inside a call", ctx("=SUM((A1+").fn, { name: "SUM", argIndex: 0 })
	eq("lower-case function", ctx("=sum(").fn, { name: "SUM", argIndex: 0 })
	eq("closed call", ctx("=SUM(1)"), { word: null, fn: null, refSlot: null })
	eq("inside a string", ctx('=CONCAT("a, (b'), { word: null, fn: { name: "CONCAT", argIndex: 0 }, refSlot: null })
	eq("after an operator", ctx("=A1+").refSlot, { start: 4, end: 4 })
	eq("after a comparison", ctx("=A1>=").refSlot, { start: 5, end: 5 })
	eq("whole reference", ctx("=A1").refSlot, { start: 1, end: 3 })
	eq("absolute reference", ctx("=1+$A$1").refSlot, { start: 3, end: 7 })
	eq("space after a reference", ctx("=A1 ").refSlot, null)
	eq("after a number", ctx("=5").refSlot, null)
	eq("after %", ctx("=A1%").refSlot, null)
	eq("after )", ctx("=(1+2)").refSlot, null)
	eq("caret in the middle", ctx("=SUM(A1,B2)", 7), { word: null, fn: { name: "SUM", argIndex: 0 }, refSlot: { start: 5, end: 7 } })
	eq("caret at 0 is clamped", ctx("=A1", 0).refSlot, { start: 1, end: 1 })
	eq("not a formula", ctx("hello"), null)
	eq("null", ctx(null), null)
})

group("listFunctions", () => {
	const list = listFunctions()
	const names = list.map((f) => f.name)
	const required = [
		"SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "SUMIF", "AVERAGEIF", "PRODUCT", "MEDIAN", "ROUND",
		"ROUNDUP", "ROUNDDOWN", "INT", "ABS", "MOD", "POWER", "SQRT", "CEILING", "FLOOR", "IF", "IFERROR", "AND", "OR", "NOT", "ISBLANK",
		"ISNUMBER", "ISTEXT", "CONCAT", "CONCATENATE", "TEXTJOIN", "LEN", "UPPER", "LOWER", "PROPER", "TRIM", "LEFT", "RIGHT", "MID", "FIND",
		"SUBSTITUTE", "REPT", "VALUE", "TEXT", "VLOOKUP", "HLOOKUP", "INDEX", "MATCH", "TODAY", "NOW", "YEAR", "MONTH", "DAY", "DATE", "PI",
	]
	eq("all required functions exist", required.filter((name) => !names.includes(name)), [])
	eq("sorted by name", names, [...names].sort())
	eq("no duplicates", new Set(names).size, names.length)
	eq("signatures start with the name", list.filter((f) => !f.signature.startsWith(f.name + "(")), [])
	eq("descriptions present", list.filter((f) => typeof f.description !== "string" || f.description.length < 8), [])
	eq("every listed function is callable", names.filter((name) => ev(`=${name}(1,2,3,4,5,6,7,8)`) === NAME || ev(`=${name}()`) === NAME), [])
})

group("performance", () => {
	const rows = 100
	const cols = 26
	const time = (getRaw) => {
		const started = performance.now()
		const calc = createCalc({ rows, cols, getRaw })
		let last
		for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) last = calc.displayAt(r, c)
		return { ms: performance.now() - started, last, calc }
	}

	// Worst case: every one of the 2,600 cells depends on the previous one.
	const snake = (seed) => (r, c) => {
		if (r === 0 && c === 0) return String(seed)
		const prev = c === 0 ? cellName(r - 1, cols - 1) : cellName(r, c - 1)
		return `=${prev}+1`
	}
	time(snake(1))
	const chained = time(snake(5))
	eq("2,600 formula chain result", chained.last, String(5 + rows * cols - 1))
	eq(`2,600 formula chain under 50 ms (took ${chained.ms.toFixed(1)} ms)`, chained.ms < 50, true)

	// Typical: a data block with a totals column, a totals row and a few hundred mixed formulas.
	const realistic = (r, c) => {
		if (r === rows - 1) return `=SUM(${cellName(0, c)}:${cellName(rows - 2, c)})`
		if (c === cols - 1) return `=ROUND(SUM(${cellName(r, 0)}:${cellName(r, cols - 2)})*18%,2)`
		if (c === cols - 2) return `=IF(${cellName(r, 0)}>50,IFERROR(VLOOKUP(${cellName(r, 1)},$A$1:$C$99,3,FALSE),0),AVERAGE(${cellName(r, 0)}:${cellName(r, 5)}))`
		return String((r * 31 + c * 17) % 100)
	}
	const typical = time(realistic)
	eq(`typical 100 x 26 sheet under 50 ms (took ${typical.ms.toFixed(1)} ms)`, typical.ms < 50, true)
	eq("typical sheet has no errors", typical.calc.valueAt(rows - 1, cols - 1).err, null)
	console.log(`  timing: 2,600 chained formulas ${chained.ms.toFixed(1)} ms, typical sheet ${typical.ms.toFixed(1)} ms`)
})

// ---------------------------------------------------------------------------

for (const failure of failures) console.error("FAIL " + failure)
console.log(`${passed} passed, ${failures.length} failed`)
process.exitCode = failures.length ? 1 : 0
