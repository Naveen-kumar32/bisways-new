import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

// All blog posts live in a single JSON file so the site needs no database.
// Set BLOG_DATA_DIR to keep the data outside the project folder (e.g. a persistent disk on Render),
// because hosts with temporary disks reset the project folder on every deploy or restart.
const BUNDLED_FILE = path.join(process.cwd(), "data", "blogs.json");
export const DATA_DIR = process.env.BLOG_DATA_DIR || path.join(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "blogs.json");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

export const PAGE_SIZE = 10;
export const DEFAULT_CTA = {
	title: "Need expert help with your compliance?",
	text: "Connect with Bisways Consulting Group — your trusted partner for Taxation, Audit, Compliance and Business Advisory solutions.",
	buttonLabel: "Schedule a Free Consultation",
	buttonLink: "https://bisways.zohobookings.com/#/booking",
};

// Top-level site routes that a blog slug must never shadow.
const RESERVED_SLUGS = new Set([
	"404", "about-us", "accounting-payroll-automation", "admin", "api", "awards", "blog-details",
	"blog-standard", "business-structuring-advisory", "businessregistration-startup-setup", "career",
	"case-details", "case-study-01", "case-study-02", "contact", "digital-api-e-commerce-consulting",
	"faqs", "gst-taxation-audit", "home-2", "home-3", "home-4", "mission-vision", "our-service-02",
	"pricing-table", "roc-mca-company-compliance", "software-migration-services", "team-details",
	"team-member", "trust-ngo-csr-support", "uploads", "virtual-cfo", "images", "css", "font", "icons", "files",
	"new", // /admin/blogs/new is the "New blog" page
]);

// Serialise writes inside this process so two saves can't interleave.
let writeQueue = Promise.resolve();

async function readFileBlogs(file) {
	const parsed = JSON.parse(await fs.readFile(file, "utf8"));
	return Array.isArray(parsed.blogs) ? parsed.blogs : [];
}

async function readAll() {
	try {
		return await readFileBlogs(DATA_FILE);
	} catch (err) {
		if (err.code !== "ENOENT") throw err;
	}
	// A freshly attached data disk is empty: start from the blogs shipped in the repo.
	// The first save then writes the full list to the disk.
	if (DATA_FILE !== BUNDLED_FILE) {
		try {
			return await readFileBlogs(BUNDLED_FILE);
		} catch (err) {
			if (err.code !== "ENOENT") throw err;
		}
	}
	return [];
}

async function writeAll(blogs) {
	await fs.mkdir(DATA_DIR, { recursive: true });
	const tmp = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
	await fs.writeFile(tmp, JSON.stringify({ blogs }, null, 2) + "\n", "utf8");
	await fs.rename(tmp, DATA_FILE); // atomic replace: readers never see a half-written file
}

function mutate(fn) {
	const run = writeQueue.then(async () => {
		const blogs = await readAll();
		const result = await fn(blogs);
		await writeAll(blogs);
		return result;
	});
	writeQueue = run.catch(() => {});
	return run;
}

export function slugify(text) {
	return String(text || "")
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/&/g, " and ")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.replace(/^(.{0,80})(?:-.*)?$/, "$1") // cut at a word boundary, never mid-word
		.slice(0, 80)
		.replace(/-+$/g, "");
}

export function validateSlug(slug, blogs, ownId) {
	if (!slug) return "URL slug is required.";
	if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return "URL slug may only contain lowercase letters, numbers and single hyphens.";
	if (RESERVED_SLUGS.has(slug)) return `"${slug}" is already used by another page on the site.`;
	if (/^blog-\d+$/.test(slug)) return `"${slug}" is reserved for blog listing pages.`;
	// The pre-admin addresses are permanently redirected in next.config.js and must stay retired.
	if (/^blog-details\d*$/.test(slug)) return `"${slug}" is a retired address format. Use words from the title instead.`;
	if (blogs.some((b) => b.slug === slug && b.id !== ownId)) return `Another blog already uses the URL "/${slug}".`;
	// Old addresses keep redirecting to their blog, so they can't be handed to a different one.
	const previousOwner = blogs.find((b) => b.id !== ownId && (b.aliases || []).includes(slug));
	if (previousOwner) return `"/${slug}" is an old address of "${previousOwner.title}" and still redirects there.`;
	return null;
}

function normalise(input, existing = {}) {
	const str = (v, fallback = "") => (typeof v === "string" ? v.trim() : fallback);
	const tags = Array.isArray(input.tags)
		? input.tags
		: typeof input.tags === "string"
			? input.tags.split(/[|,]/)
			: existing.tags || [];
	const cta = { ...DEFAULT_CTA, ...(existing.cta || {}), ...(input.cta || {}) };
	return {
		title: str(input.title, existing.title || ""),
		slug: str(input.slug, existing.slug || ""),
		excerpt: str(input.excerpt, existing.excerpt || ""),
		date: str(input.date, existing.date || ""),
		category: str(input.category, existing.category || ""),
		heroTitle: str(input.heroTitle, existing.heroTitle || ""),
		tags: tags.map((t) => String(t).trim()).filter(Boolean),
		contentHtml: typeof input.contentHtml === "string" ? input.contentHtml : existing.contentHtml || "",
		cta: {
			title: String(cta.title || "").trim(),
			text: String(cta.text || "").trim(),
			buttonLabel: String(cta.buttonLabel || "").trim(),
			buttonLink: String(cta.buttonLink || "").trim(),
		},
		published: typeof input.published === "boolean" ? input.published : existing.published ?? true,
	};
}

export function formatDisplayDate(d = new Date()) {
	return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

// ---------- reads ----------
export async function listBlogs({ includeDrafts = false } = {}) {
	const blogs = await readAll();
	return includeDrafts ? blogs : blogs.filter((b) => b.published);
}

export async function getBlogBySlug(slug, { includeDrafts = false } = {}) {
	const blogs = await readAll();
	return blogs.find((b) => b.slug === slug && (includeDrafts || b.published)) || null;
}

// A blog that used to live at this address (its slug was changed later).
export async function getBlogByOldSlug(slug, { includeDrafts = false } = {}) {
	const blogs = await readAll();
	return blogs.find((b) => (b.aliases || []).includes(slug) && (includeDrafts || b.published)) || null;
}

export async function getBlogById(id) {
	const blogs = await readAll();
	return blogs.find((b) => b.id === id) || null;
}

export async function getBlogPage(page) {
	const blogs = await listBlogs();
	const totalPages = Math.max(1, Math.ceil(blogs.length / PAGE_SIZE));
	const items = blogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
	return { items, page, totalPages, total: blogs.length };
}

// ---------- writes ----------
export class ValidationError extends Error {}

export function createBlog(input) {
	return mutate((blogs) => {
		const data = normalise(input);
		if (!data.title) throw new ValidationError("Title is required.");
		if (!data.slug) data.slug = slugify(data.title);
		const err = validateSlug(data.slug, blogs, null);
		if (err) throw new ValidationError(err);
		if (!data.date) data.date = formatDisplayDate();
		if (!data.heroTitle) data.heroTitle = data.title;
		const now = new Date().toISOString();
		const blog = { id: crypto.randomUUID(), ...data, aliases: [], createdAt: now, updatedAt: now };
		blogs.unshift(blog); // newest first on the listing pages
		return blog;
	});
}

export function updateBlog(id, input) {
	return mutate((blogs) => {
		const idx = blogs.findIndex((b) => b.id === id);
		if (idx === -1) throw new ValidationError("Blog not found.");
		const data = normalise(input, blogs[idx]);
		if (!data.title) throw new ValidationError("Title is required.");
		const err = validateSlug(data.slug, blogs, id);
		if (err) throw new ValidationError(err);
		// When the address changes, remember the old one so existing links and Google results redirect.
		const previous = blogs[idx];
		const aliases = [...new Set([...(previous.aliases || []), previous.slug])].filter((a) => a && a !== data.slug);
		blogs[idx] = { ...previous, ...data, aliases, updatedAt: new Date().toISOString() };
		return blogs[idx];
	});
}

export function deleteBlog(id) {
	return mutate((blogs) => {
		const idx = blogs.findIndex((b) => b.id === id);
		if (idx === -1) throw new ValidationError("Blog not found.");
		const [removed] = blogs.splice(idx, 1);
		return removed;
	});
}

export function moveBlog(id, direction) {
	return mutate((blogs) => {
		const idx = blogs.findIndex((b) => b.id === id);
		const to = idx + (direction === "up" ? -1 : 1);
		if (idx === -1 || to < 0 || to >= blogs.length) return null;
		[blogs[idx], blogs[to]] = [blogs[to], blogs[idx]];
		return blogs[to];
	});
}
