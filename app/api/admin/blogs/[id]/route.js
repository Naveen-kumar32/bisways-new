import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { deleteBlog, getBlogById, moveBlog, updateBlog, ValidationError } from "@/lib/blogStore";

export const dynamic = "force-dynamic";

function handleError(err) {
	if (err instanceof ValidationError) return Response.json({ error: err.message }, { status: 400 });
	console.error("blog update failed", err);
	return Response.json({ error: "Could not save the blog." }, { status: 500 });
}

export async function GET(_req, { params }) {
	if (!isAdminRequest()) return unauthorized();
	const blog = await getBlogById(params.id);
	return blog ? Response.json({ blog }) : Response.json({ error: "Blog not found." }, { status: 404 });
}

export async function PUT(request, { params }) {
	if (!isAdminRequest()) return unauthorized();
	try {
		return Response.json({ blog: await updateBlog(params.id, await request.json()) });
	} catch (err) {
		return handleError(err);
	}
}

// PATCH { move: "up" | "down" } reorders the blog on the listing pages.
export async function PATCH(request, { params }) {
	if (!isAdminRequest()) return unauthorized();
	const { move } = await request.json().catch(() => ({}));
	if (move !== "up" && move !== "down") return Response.json({ error: "Unknown action." }, { status: 400 });
	await moveBlog(params.id, move);
	return Response.json({ ok: true });
}

export async function DELETE(_req, { params }) {
	if (!isAdminRequest()) return unauthorized();
	try {
		await deleteBlog(params.id);
		return Response.json({ ok: true });
	} catch (err) {
		return handleError(err);
	}
}
