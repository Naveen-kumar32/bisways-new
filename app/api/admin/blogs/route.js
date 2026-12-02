import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { createBlog, listBlogs, ValidationError } from "@/lib/blogStore";

export const dynamic = "force-dynamic";

export async function GET() {
	if (!isAdminRequest()) return unauthorized();
	return Response.json({ blogs: await listBlogs({ includeDrafts: true }) });
}

export async function POST(request) {
	if (!isAdminRequest()) return unauthorized();
	try {
		const blog = await createBlog(await request.json());
		return Response.json({ blog }, { status: 201 });
	} catch (err) {
		if (err instanceof ValidationError) return Response.json({ error: err.message }, { status: 400 });
		console.error("create blog failed", err);
		return Response.json({ error: "Could not save the blog." }, { status: 500 });
	}
}
