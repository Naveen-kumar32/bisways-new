const fs = require('fs')
const path = require('path')

// The original blog addresses (/blog-details1 … /blog-details57) were replaced by title-based ones.
// They are kept in each blog's "aliases" in data/blogs.json; redirect them with a real HTTP 308 so
// search engines and old shared links land on the new address. (Addresses changed later in the admin
// are redirected by app/[slug]/page.js; these legacy ones can never be reused as a blog address,
// so this table cannot conflict with a live page.)
function legacyBlogRedirects() {
    try {
        // Always the copy in the repo: a separate data disk (BLOG_DATA_DIR) is not mounted during
        // the build on hosts like Render, and the legacy aliases never change after the migration.
        const { blogs } = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'blogs.json'), 'utf8'))
        return blogs.flatMap((blog) =>
            (blog.aliases || [])
                .filter((alias) => /^blog-details\d+$/.test(alias))
                .map((alias) => ({ source: `/${alias}`, destination: `/${blog.slug}`, permanent: true }))
        )
    } catch {
        return []
    }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
    // NEXT_DIST_DIR lets a second (test) server or build run next to `npm run dev`
    // without both writing into the same .next folder. Normal usage is unaffected.
    distDir: process.env.NEXT_DIST_DIR || '.next',
    async redirects() {
        return legacyBlogRedirects()
    },
}

module.exports = nextConfig
