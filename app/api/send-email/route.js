import { Resend } from 'resend';

// Visitor input goes into the email's HTML, so it must not be able to inject markup.
const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export async function POST(request) {
  // Create the client per request, not at module load: `next build` loads every route,
  // and a missing RESEND_API_KEY at build time (e.g. on Render) would otherwise fail the build.
  if (!process.env.RESEND_API_KEY) {
    console.error("Email error: RESEND_API_KEY is not set");
    return Response.json({ error: "Email is not configured on the server" }, { status: 503 });
  }
  const resend = new Resend(process.env.RESEND_API_KEY);

  try {
    const { name, email, phone, company, subject } = await request.json();

    const result = await resend.emails.send({
      from: 'onboarding@resend.dev',
      to: 'Info@bisways.com',
      reply_to: email,
      subject: `New Brochure Request - ${String(name ?? '').replace(/[\r\n]+/g, ' ')}`,
      html: `
        <h2>New Brochure Request</h2>
        <p><strong>Name:</strong> ${escapeHtml(name)}</p>
        <p><strong>Email:</strong> ${escapeHtml(email)}</p>
        <p><strong>Phone:</strong> ${escapeHtml(phone)}</p>
        <p><strong>Company:</strong> ${escapeHtml(company || "N/A")}</p>
        <p><strong>Subject:</strong> ${escapeHtml(subject || "N/A")}</p>
      `,
    });

    if (result.error) {
      throw result.error;
    }

    return Response.json(
      { message: "Email sent successfully" },
      { status: 200 }
    );
  } catch (error) {
    console.error("Email error:", error);
    return Response.json(
      { error: "Failed to send email" },
      { status: 500 }
    );
  }
}
