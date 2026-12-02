import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { UPLOAD_DIR } from "@/lib/blogStore";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const TYPES = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(request) {
	if (!isAdminRequest()) return unauthorized();
	const form = await request.formData().catch(() => null);
	const file = form?.get("file");
	if (!file || typeof file === "string") return Response.json({ error: "No file received." }, { status: 400 });
	const ext = TYPES[file.type];
	if (!ext) return Response.json({ error: "Only PNG, JPG, WEBP or GIF images can be uploaded." }, { status: 400 });
	if (file.size > MAX_BYTES) return Response.json({ error: "Image is larger than 5 MB." }, { status: 400 });

	await fs.mkdir(UPLOAD_DIR, { recursive: true });
	const name = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`;
	await fs.writeFile(path.join(UPLOAD_DIR, name), Buffer.from(await file.arrayBuffer()));
	return Response.json({ url: `/uploads/${name}` });
}
