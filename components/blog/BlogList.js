import Link from "next/link"
import BlogSidebar from "./BlogSidebar"

export const pageHref = (n) => (n <= 1 ? "/blog-standard" : `/blog-${n}`)

export default function BlogList({ items, page, totalPages, query }) {
	return (
		<>
			<div
				aria-hidden="true"
				style={{
					position: "fixed",
					inset: 0,
					zIndex: -1,
					backgroundImage: "url('/images/section/background.svg')",
					backgroundSize: "50%",
					backgroundPosition: "center",
					backgroundRepeat: "no-repeat",
					backgroundAttachment: "fixed",
					pointerEvents: "none",
					opacity: 0.3,
				}}
			/>
			<section className="s-blog-standard" style={{ paddingTop: "50px" }}>
				<div className="tf-container">
					<div className="row">
						<div className="col-lg-8">
							<div className="content-section">
								{query && (
									<p style={{ fontSize: "20px", marginBottom: "30px", color: "black" }}>
										{items.length} result{items.length === 1 ? "" : "s"} for “{query}” — <Link href="/blog-standard">show all blogs</Link>
									</p>
								)}

								{items.map((item) => (
									<div className="article-blog-item mb-50 tf-hover" key={item.id}>
										<div className="entry-title">
											<Link href={`/${item.slug}`} className="font-main-2 text-anime-wave" style={{ color: "#0b1972", fontSize: "35px", fontWeight: "900" }}>
												{item.title}
											</Link>
										</div>

										<p style={{ fontSize: "20px", marginTop: "10px", color: "black" }}>{item.excerpt}</p>

										<div
											style={{
												display: "flex",
												justifyContent: "space-between",
												alignItems: "center",
												borderTop: "1px solid #ddd",
												paddingTop: "15px",
												marginTop: "15px",
											}}
										>
											<div style={{ display: "flex", alignItems: "center", gap: "15px" }}>
												<div style={{ display: "flex", alignItems: "center" }}>
													<i className="icon-calendar-days" style={{ marginRight: "6px", color: "red" }} />
													<p style={{ fontWeight: "600", margin: 0 }}>Published:</p>
												</div>
												<p style={{ margin: 0 }}>{item.date}</p>
												<div style={{ width: "2px", height: "20px", backgroundColor: "black" }} />
												<p style={{ margin: 0 }}>By Bisways Consulting Group</p>
											</div>

											<div>
												<Link href={`/${item.slug}`} className="tf-btn small text-anime-style-1">
													Read More
													<i className="icon-chevron-right" />
												</Link>
											</div>
										</div>
									</div>
								))}
							</div>

							{!query && totalPages > 1 && (
								<div className="pagination-section" style={{ marginBottom: "20px" }}>
									{page > 1 && (
										<Link href={pageHref(page - 1)} className="btn-next-pagination">
											<i className="icon-arrow-left fs-12" />
											Previous
										</Link>
									)}
									<ul>
										{Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
											<li key={n}>
												{n === page ? (
													<a className="active" aria-current="page" style={{ pointerEvents: "none" }}>{n}</a>
												) : (
													<Link href={pageHref(n)}>{n}</Link>
												)}
											</li>
										))}
									</ul>
									{page < totalPages && (
										<Link href={pageHref(page + 1)} className="btn-next-pagination">
											Next
											<i className="icon-arrow-right fs-12" />
										</Link>
									)}
								</div>
							)}
						</div>

						<div className="col-lg-4">
							<BlogSidebar full={false} />
						</div>
					</div>
				</div>
			</section>
		</>
	)
}
