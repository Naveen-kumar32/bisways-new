import { UPLOAD_DIR } from "@/lib/blogStore";
import fs from "node:fs/promises";
import path from "node:path";

// Serves images uploaded from the blog admin (stored in data/uploads, outside /public,
// because files added to /public after a production build are not served).
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

export async function GET(_req, { params }) {
	const name = path.basename(params.file);
	const type = MIME[path.extname(name).toLowerCase()];
	if (!type || name !== params.file) return new Response("Not found", { status: 404 });
	try {
		const data = await fs.readFile(path.join(UPLOAD_DIR, name));
		return new Response(data, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" } });
	} catch {
		return new Response("Not found", { status: 404 });
	}
}
