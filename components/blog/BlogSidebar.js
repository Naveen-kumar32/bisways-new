import Image from "next/image"
import Link from "next/link"

const RECENT_IMAGES = ["/images/blog/recent-new-1.jpg", "/images/blog/recent-new-2.jpg", "/images/blog/recent-new-3.jpg", "/images/blog/recent-new-4.jpg"]
const CATEGORIES = ["Marketing Consulting", "Resources Consulting", "Management Consulting", "Financial Consulting", "Operations Management", "Management Consulting"]
const POPULAR_TAGS = ["Business", "Consulting", "Tech", "Finance", "Startup", "Marketing", "Management", "Corporate"]

export default function BlogSidebar({ recent = [], full = true }) {
	return (
		<div className="tf-sidebar">
			<div className="sb-item sb-search mb-30">
				<form action="/blog-standard" className="form-sb-search">
					<fieldset>
						<input type="text" name="q" placeholder="Search here" required />
					</fieldset>
					<button type="submit" className="btn-search" aria-label="Search">
						<i className="icon-search" />
					</button>
				</form>
			</div>
			<div className="sb-item mb-30">
				<div className="sb-title">
					<i className="icon-bolt fs-20 color-main-black" />
					<h5 className="title">Category</h5>
				</div>
				<div className="sb-content sb-category">
					<ul className="category-list">
						{CATEGORIES.map((c, i) => (
							<li key={i}>
								<Link href="/blog-standard">
									{c}
									<i className="icon-chevron-right" />
								</Link>
							</li>
						))}
					</ul>
				</div>
			</div>
			{full && recent.length > 0 && (
				<div className="sb-item mb-30">
					<div className="sb-title">
						<i className="icon-bolt fs-20 color-main-black" />
						<h5 className="title">Recent News</h5>
					</div>
					<div className="sb-content sb-news">
						<ul className="news-list">
							{recent.map((b, i) => (
								<li className="tf-hover" key={b.id}>
									<div className="image hover-1">
										<img width="0" height="0" sizes="100vw" style={{ width: "100%", height: "auto" }} src={RECENT_IMAGES[i % RECENT_IMAGES.length]} alt="" />
									</div>
									<div className="content">
										<div className="caption">
											<Link href={`/${b.slug}`} className="font-main-2">
												{b.title}
											</Link>
										</div>
										<p className="date">{b.date}</p>
									</div>
								</li>
							))}
						</ul>
					</div>
				</div>
			)}
			{full && (
				<>
					<div className="sb-item sb-tag mb-30">
						<div className="sb-title">
							<i className="icon-bolt fs-20 color-main-black" />
							<h5 className="title">Popular Tags</h5>
						</div>
						<div className="sb-content sb-tag">
							<ul className="tag-popular-list">
								{POPULAR_TAGS.map((t) => (
									<li key={t}>
										<Link href="/blog-standard">{t}</Link>
									</li>
								))}
							</ul>
						</div>
					</div>
					<div className="sb-item sb-service">
						<div className="tf-overlay" />
						<div className="image">
							<Image width="0" height="0" sizes="100vw" style={{ width: "100%", height: "auto" }} src="/images/blog/service-sidebar.jpg" alt="" />
						</div>
						<div className="content">
							<p className="font-main-2 text-anime-wave">
								Professional &amp; Experience Business <span> Services </span>
							</p>
							<Link href="https://bisways.zohobookings.com/#/booking" target="_blank" rel="noopener noreferrer" className="tf-btn text-anime-style-1">
								Get Consultation
								<i className="icon-chevron-right" />
							</Link>
						</div>
					</div>
				</>
			)}
		</div>
	)
}
