import Link from "next/link"
import BlogSidebar from "./BlogSidebar"

const MARQUEE = Array.from({ length: 10 })

export default function BlogDetail({ blog, recent }) {
	const cta = blog.cta || {}
	const isExternal = /^https?:\/\//.test(cta.buttonLink || "")
	return (
		<>
			<section className="s-blog-details">
				<div className="tf-container">
					<div className="row">
						<div className="col-lg-8">
							<div className="content">
								<div className="blog-rich-content" dangerouslySetInnerHTML={{ __html: blog.contentHtml }} />

								<span className="line" />
								<div className="bot mb-70">
									<div className="tags">
										<h6>Tags :</h6>
										{blog.tags?.length > 0 && (
											<span>
												{blog.tags.map((t, i) => (
													<span key={t}>
														{i > 0 && " | "}
														<Link href={`/blog-standard?q=${encodeURIComponent(t)}`}>{t}</Link>
													</span>
												))}
											</span>
										)}
									</div>
									<div className="socials">
										<h6>Share</h6>
										<ul className="social-list style-2">
											<li><i className="icon-facebook" /></li>
											<li><i className="icon-twitter" /></li>
											<li><i className="fab fa-instagram" /></li>
											<li><i className="icon-linkedin" /></li>
										</ul>
									</div>
								</div>
							</div>
						</div>

						<div className="col-lg-4">
							<BlogSidebar recent={recent} />
						</div>
					</div>
				</div>
			</section>

			{(cta.title || cta.text) && (
				<div style={{ width: "100vw", boxSizing: "border-box" }}>
					<div style={{ maxWidth: "100%", backgroundColor: "#0b1972", padding: "150px 30px", textAlign: "center" }}>
						<div style={{ display: "flex", flexDirection: "column", gap: "25px" }}>
							{cta.title && (
								<p style={{ color: "#e6ac41", fontSize: "40px", fontWeight: "600", lineHeight: "1.2", margin: 0 }}>{cta.title}</p>
							)}
							{cta.text && (
								<p style={{ color: "#ffffff", fontSize: "20px", maxWidth: "700px", margin: "0 auto", lineHeight: "1.5" }}>{cta.text}</p>
							)}
							{cta.buttonLabel && cta.buttonLink && (
								<div style={{ display: "flex", justifyContent: "center" }}>
									<Link
										href={cta.buttonLink}
										className="tf-btn style-13 text-anime-style-1"
										{...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
									>
										{cta.buttonLabel}
										<i className="icon-chevron-right" />
									</Link>
								</div>
							)}
						</div>
					</div>
				</div>
			)}

			<div className="tf-marquee slider-saylo style-2">
				<div className="wrap-marquee">
					{MARQUEE.map((_, i) => (
						<div className="marquee-item" key={i}>
							<p className="font-main-2 text">Bisways Consulting Group</p>
						</div>
					))}
				</div>
			</div>
		</>
	)
}
