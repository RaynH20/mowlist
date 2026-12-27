// Build-time only: renders a public page to HTML so search engines and AI
// tools that don't run JavaScript can read it. Used by scripts/prerender.mjs.
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import App from './App'
import { metaFor, prerenderPaths } from './lib/seo'

export { metaFor, prerenderPaths }

export function render(path: string): string {
  const R = ({ children }: { children: ReactNode }) => <StaticRouter location={path}>{children}</StaticRouter>
  return renderToString(<App RouterComponent={R} prerender />)
}
