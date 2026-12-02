// DOM helpers shared by the admin rich-text editor and its table tools.

export const escapeHtml = (s) =>
	String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export const textToHtml = (s) => escapeHtml(s).replace(/\r?\n/g, "<br>")

export function closestIn(node, selector, root) {
	let el = node && node.nodeType === 1 ? node : node?.parentElement
	while (el && el !== root) {
		if (el.matches?.(selector)) return el
		el = el.parentElement
	}
	return null
}

// ---- caret <-> path (used by undo/redo to restore the cursor) ----
export function nodePath(root, node) {
	const path = []
	while (node && node !== root) {
		const parent = node.parentNode
		if (!parent) return null
		path.unshift(Array.prototype.indexOf.call(parent.childNodes, node))
		node = parent
	}
	return node === root ? path : null
}

export function nodeFromPath(root, path) {
	let n = root
	for (const i of path || []) {
		if (!n.childNodes[i]) return null
		n = n.childNodes[i]
	}
	return n
}

export function placeCaret(el, atEnd = false) {
	if (!el) return
	const range = document.createRange()
	range.selectNodeContents(el)
	range.collapse(!atEnd)
	const sel = window.getSelection()
	sel.removeAllRanges()
	sel.addRange(range)
}

// ---- tables ----
const copyAttrs = (from, to) => {
	if (!from) return
	for (const a of ["style", "class"]) {
		const v = from.getAttribute(a)
		if (v) to.setAttribute(a, v)
	}
}

function newCell(tag, template) {
	const c = document.createElement(tag)
	copyAttrs(template, c)
	c.innerHTML = "<br>"
	return c
}

export function tableColumnCount(table) {
	return Math.max(0, ...Array.from(table.rows, (r) => r.cells.length))
}

function firstBodyRow(table) {
	return Array.from(table.rows).find((r) => r.parentElement.tagName !== "THEAD") || null
}

export function insertRow(cell, where) {
	const row = cell.parentElement
	const table = row.closest("table")
	const section = row.parentElement
	const count = tableColumnCount(table)
	const tr = document.createElement("tr")

	if (section.tagName === "THEAD" && where === "after") {
		// Adding below the header row goes into the body.
		let tbody = table.tBodies[0]
		if (!tbody) tbody = table.appendChild(document.createElement("tbody"))
		const tmplRow = tbody.rows[0]
		for (let i = 0; i < count; i++) tr.appendChild(newCell("td", tmplRow?.cells[Math.min(i, tmplRow.cells.length - 1)]))
		tbody.insertBefore(tr, tbody.firstChild)
	} else {
		for (let i = 0; i < count; i++) {
			const tmpl = row.cells[Math.min(i, row.cells.length - 1)]
			tr.appendChild(newCell(tmpl ? tmpl.tagName.toLowerCase() : "td", tmpl))
		}
		section.insertBefore(tr, where === "after" ? row.nextSibling : row)
	}
	return tr.cells[Math.min(cell.cellIndex, tr.cells.length - 1)]
}

export function insertColumn(cell, where) {
	const table = cell.closest("table")
	const index = cell.cellIndex
	let target = null
	for (const row of Array.from(table.rows)) {
		const ref = row.cells[Math.min(index, row.cells.length - 1)]
		const c = newCell(ref ? ref.tagName.toLowerCase() : "td", ref)
		if (!ref) row.appendChild(c)
		else row.insertBefore(c, where === "after" ? ref.nextSibling : ref)
		if (row === cell.parentElement) target = c
	}
	return target
}

export function removeTable(table) {
	const wrap = table.parentElement?.classList.contains("blog-table-wrap") ? table.parentElement : table
	const next = wrap.nextElementSibling || wrap.previousElementSibling
	wrap.remove()
	return next
}

export function deleteRow(cell) {
	const row = cell.parentElement
	const table = row.closest("table")
	if (table.rows.length <= 1) return { removedTable: true, focus: removeTable(table) }
	const rows = Array.from(table.rows)
	const i = rows.indexOf(row)
	const section = row.parentElement
	row.remove()
	if (!section.rows.length && section.tagName !== "TABLE") section.remove()
	const nextRow = table.rows[Math.min(i, table.rows.length - 1)]
	return { focus: nextRow.cells[Math.min(cell.cellIndex, nextRow.cells.length - 1)] }
}

export function deleteColumn(cell) {
	const table = cell.closest("table")
	if (tableColumnCount(table) <= 1) return { removedTable: true, focus: removeTable(table) }
	const index = cell.cellIndex
	const row = cell.parentElement
	for (const r of Array.from(table.rows)) r.cells[index]?.remove()
	return { focus: row.cells[Math.min(index, row.cells.length - 1)] }
}

export function toggleHeaderRow(table) {
	const thead = table.tHead
	if (thead) {
		// Header -> normal row(s) at the top of the body.
		let tbody = table.tBodies[0]
		if (!tbody) tbody = table.appendChild(document.createElement("tbody"))
		const tmplRow = tbody.rows[0]
		const rows = Array.from(thead.rows)
		for (const r of rows.reverse()) {
			const tr = document.createElement("tr")
			Array.from(r.cells).forEach((c, i) => {
				const td = document.createElement("td")
				copyAttrs(tmplRow?.cells[i], td)
				td.innerHTML = c.innerHTML
				tr.appendChild(td)
			})
			tbody.insertBefore(tr, tbody.firstChild)
		}
		thead.remove()
		return false
	}
	const first = firstBodyRow(table)
	if (!first) return false
	const newHead = table.createTHead()
	const tr = document.createElement("tr")
	Array.from(first.cells).forEach((c) => {
		const th = document.createElement("th")
		th.innerHTML = c.innerHTML
		tr.appendChild(th)
	})
	newHead.appendChild(tr)
	first.remove()
	return true
}

// ---- spreadsheet grid <-> table ----
// Grid shape: { header: boolean, rows: [[{ text, html }]] }  (html kept for unedited cells so formatting survives)
export function tableToGrid(table) {
	const rows = Array.from(table.rows).map((r) =>
		Array.from(r.cells).map((c) => ({ text: c.innerText.replace(/\n+$/, ""), html: c.innerHTML }))
	)
	const width = tableColumnCount(table)
	rows.forEach((r) => {
		while (r.length < width) r.push({ text: "", html: "" })
	})
	return { header: Boolean(table.tHead && table.tHead.rows.length), rows }
}

export function emptyGrid(rows, cols, header = true) {
	return {
		header,
		rows: Array.from({ length: rows }, (_, r) =>
			Array.from({ length: cols }, (_, c) => ({ text: header && r === 0 ? `Heading ${c + 1}` : "", html: null }))
		),
	}
}

const cellHtml = (cell) => (cell.html != null && cell.html !== "" ? cell.html : textToHtml(cell.text) || "<br>")

export function gridToTableHtml(grid) {
	const [head, ...body] = grid.header ? grid.rows : [null, ...grid.rows]
	let html = '<div class="blog-table-wrap"><table class="blog-table">'
	if (head) html += "<thead><tr>" + head.map((c) => `<th>${cellHtml(c)}</th>`).join("") + "</tr></thead>"
	html += "<tbody>" + body.map((r) => "<tr>" + r.map((c) => `<td>${cellHtml(c)}</td>`).join("") + "</tr>").join("") + "</tbody>"
	return html + "</table></div>"
}

// Rebuild an existing table from the grid, keeping the table's own styling and each cell's styling.
export function applyGridToTable(table, grid) {
	const oldRows = Array.from(table.rows)
	const oldHead = oldRows.filter((r) => r.parentElement.tagName === "THEAD")
	const oldBody = oldRows.filter((r) => r.parentElement.tagName !== "THEAD")
	const pickTemplate = (rowsOfKind, r, c) => {
		const row = rowsOfKind[Math.min(r, rowsOfKind.length - 1)]
		return row ? row.cells[Math.min(c, row.cells.length - 1)] : null
	}

	const newTable = table.cloneNode(false)
	const [headRow, ...bodyRows] = grid.header ? grid.rows : [null, ...grid.rows]
	if (headRow) {
		const thead = newTable.createTHead()
		const tr = thead.insertRow()
		headRow.forEach((cell, c) => {
			const th = document.createElement("th")
			copyAttrs(pickTemplate(oldHead, 0, c), th)
			th.innerHTML = cellHtml(cell)
			tr.appendChild(th)
		})
	}
	const tbody = document.createElement("tbody")
	bodyRows.forEach((row, r) => {
		const tr = document.createElement("tr")
		row.forEach((cell, c) => {
			const td = document.createElement("td")
			copyAttrs(pickTemplate(oldBody, r, c), td)
			td.innerHTML = cellHtml(cell)
			tr.appendChild(td)
		})
		tbody.appendChild(tr)
	})
	newTable.appendChild(tbody)
	table.replaceWith(newTable)
	return newTable
}

// ---- pasting ----
const ALLOWED = {
	P: [], BR: [], H1: [], H2: [], H3: [], H4: [], H5: [], H6: [], B: [], STRONG: [], I: [], EM: [], U: [], S: [], STRIKE: [],
	A: ["href"], UL: [], OL: [], LI: [], BLOCKQUOTE: [], TABLE: [], THEAD: [], TBODY: [], TR: [],
	TD: ["colspan", "rowspan"], TH: ["colspan", "rowspan"], IMG: ["src", "alt"], SUB: [], SUP: [], HR: [],
}
const UNWRAP = new Set(["SPAN", "FONT", "DIV", "SECTION", "ARTICLE", "MAIN", "COLGROUP", "COL", "O:P", "TFOOT", "CAPTION", "LABEL", "CENTER"])

// Cleans HTML pasted from Word / Excel / Google Docs / websites down to simple, safe markup.
export function sanitizePastedHtml(html) {
	const doc = new DOMParser().parseFromString(html, "text/html")
	doc.querySelectorAll("script,style,meta,link,title,xml,iframe,object,embed,form,input,button,svg").forEach((n) => n.remove())

	const walk = (el) => {
		for (const child of Array.from(el.childNodes)) {
			if (child.nodeType === 8) { child.remove(); continue }
			if (child.nodeType !== 1) continue
			walk(child)
			const tag = child.tagName.toUpperCase()
			if (ALLOWED[tag]) {
				for (const attr of Array.from(child.attributes)) {
					if (!ALLOWED[tag].includes(attr.name.toLowerCase())) child.removeAttribute(attr.name)
				}
				if (tag === "A") {
					const href = child.getAttribute("href") || ""
					if (/^\s*javascript:/i.test(href)) child.removeAttribute("href")
				}
				if (tag === "TABLE") child.setAttribute("class", "blog-table")
			} else if (UNWRAP.has(tag) || !ALLOWED[tag]) {
				child.replaceWith(...Array.from(child.childNodes))
			}
		}
	}
	walk(doc.body)
	// Make pasted tables scroll on phones like ones made in the editor.
	doc.body.querySelectorAll("table.blog-table").forEach((t) => {
		const wrap = doc.createElement("div")
		wrap.className = "blog-table-wrap"
		t.replaceWith(wrap)
		wrap.appendChild(t)
	})
	return doc.body.innerHTML
}

// Tab-separated text (copied cells from Excel/Sheets) -> 2D array, or null if it isn't tabular.
export function parseTsv(text) {
	const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n")
	if (!lines.some((l) => l.includes("\t"))) return null
	return lines.map((l) => l.split("\t"))
}
