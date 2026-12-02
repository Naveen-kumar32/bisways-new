import { ADMIN_COOKIE } from "@/lib/adminAuth";
import { cookies } from "next/headers";

export async function POST() {
	cookies().delete(ADMIN_COOKIE);
	return Response.json({ ok: true });
}
