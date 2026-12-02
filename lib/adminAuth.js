import crypto from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE = "bisways_admin";
const SESSION_DAYS = 7;

function secret() {
	return process.env.ADMIN_SECRET || process.env.ADMIN_PASSWORD || "";
}

export function isAdminConfigured() {
	return Boolean(process.env.ADMIN_PASSWORD);
}

function sign(value) {
	return crypto.createHmac("sha256", secret()).update(value).digest("hex");
}

function safeEqual(a, b) {
	const ab = Buffer.from(String(a));
	const bb = Buffer.from(String(b));
	return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function checkPassword(password) {
	if (!isAdminConfigured()) return false;
	// Compare hashes so the comparison is constant-time regardless of length.
	const h = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
	return safeEqual(h(password), h(process.env.ADMIN_PASSWORD));
}

export function createSessionToken() {
	const expires = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
	const payload = `admin.${expires}`;
	return { token: `${payload}.${sign(payload)}`, expires: new Date(expires) };
}

export function verifySessionToken(token) {
	if (!token || !isAdminConfigured()) return false;
	const parts = String(token).split(".");
	if (parts.length !== 3) return false;
	const [who, expires, sig] = parts;
	if (who !== "admin" || !(Number(expires) > Date.now())) return false;
	return safeEqual(sig, sign(`${who}.${expires}`));
}

export function isAdminRequest() {
	return verifySessionToken(cookies().get(ADMIN_COOKIE)?.value);
}

export function sessionCookieOptions(expires) {
	return {
		httpOnly: true,
		sameSite: "lax",
		secure: process.env.NODE_ENV === "production",
		path: "/",
		expires,
	};
}

export function unauthorized() {
	return Response.json({ error: "Not signed in." }, { status: 401 });
}
