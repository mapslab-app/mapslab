import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

/** Lets the built page load only what it needs. The dev server is left alone, because it injects scripts of its own. */
export const contentPolicy = (connect: string[] = [], script: string[] = []): Plugin => ({
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`)
      const policy = [
        "default-src 'self'",
        ["script-src 'self'", ...script, ...inline].join(' '),
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline'",
        ["img-src 'self' data: blob:", ...connect].join(' '),
        ["connect-src 'self' data: blob:", ...connect].join(' '),
        "object-src 'none'", "base-uri 'none'", "form-action 'self'",
      ].join('; ')
      return html.replace(/(<meta charset="utf-8" \/>)/, `$1\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    },
  },
})
