// After `vite build`, write a ready-made HTML copy of each public page
// (dist/<page>.html) with its own title, description and share tags.
// Everything else is served the plain app shell (dist/app-shell.html).
// If anything fails, the site still works as before: this step only adds files.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const dist = path.resolve('dist')
const ssrEntry = path.resolve('dist-ssr/entry-prerender.js')
const SITE = 'https://mowlist.com'

process.on('unhandledRejection', () => {})

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

try {
  const shell = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
  fs.writeFileSync(path.join(dist, 'app-shell.html'), shell)
  const { render, metaFor, prerenderPaths } = await import(pathToFileURL(ssrEntry).href)
  let ok = 0
  for (const p of prerenderPaths()) {
    try {
      const m = metaFor(p)
      const url = SITE + (p === '/' ? '/' : p)
      const body = render(p)
      let html = shell
        .replace(/<title>[^<]*<\/title>/, `<title>${esc(m.title)}</title>`)
        .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(m.description)}$2`)
        .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(m.title)}$2`)
        .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(m.description)}$2`)
        .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
        .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${esc(m.title)}$2`)
        .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${esc(m.description)}$2`)
        .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`)
        .replace('<div id="root"></div>', `<script>window.__ML_PRERENDERED=true</script><div id="root">${body}</div>`)
      const file = p === '/' ? path.join(dist, 'index.html') : path.join(dist, p.slice(1) + '.html')
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, html)
      ok++
    } catch (e) {
      console.warn(`[prerender] skipped ${p}: ${e?.message || e}`)
    }
  }
  console.log(`[prerender] wrote ${ok} pages`)
  // Sitemap from the same page list, so new city pages are never missed.
  const today = new Date().toISOString().slice(0, 10)
  const urls = prerenderPaths().map((p) => `  <url><loc>${SITE}${p === '/' ? '/' : p}</loc><lastmod>${today}</lastmod></url>`).join('\n')
  fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`)
} catch (e) {
  console.warn(`[prerender] not run: ${e?.message || e}`)
}
fs.rmSync(path.resolve('dist-ssr'), { recursive: true, force: true })
