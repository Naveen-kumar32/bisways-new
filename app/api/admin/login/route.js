import { ADMIN_COOKIE, checkPassword, createSessionToken, isAdminConfigured, sessionCookieOptions } from "@/lib/adminAuth";
import { cookies } from "next/headers";

export async function POST(request) {
	if (!isAdminConfigured()) {
		return Response.json({ error: "Admin login is not set up. Add ADMIN_PASSWORD to the .env file and restart the server." }, { status: 503 });
	}
	const { password } = await request.json().catch(() => ({}));
	if (!checkPassword(password || "")) {
		await new Promise((r) => setTimeout(r, 600)); // slow down guessing
		return Response.json({ error: "Wrong password." }, { status: 401 });
	}
	const { token, expires } = createSessionToken();
	cookies().set(ADMIN_COOKIE, token, sessionCookieOptions(expires));
	return Response.json({ ok: true });
}
