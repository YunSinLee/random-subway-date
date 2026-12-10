// Local same-origin boundary for this static app. No packages or credentials needed.
const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2' }

function createServer() {
  return http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      req.resume()
      if (res.destroyed) return
      if (res.headersSent) res.destroy()
      else res.writeHead(500).end()
    })
  })
}

async function handleRequest(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  let url
  try {
    url = new URL(req.url, 'http://localhost')
  } catch {
    res.writeHead(400).end()
    req.resume()
    return
  }
  if (url.pathname === '/api/subway-times') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    // Keep disabled even if a key is set: a key is not product/usage approval.
    res.writeHead(req.method === 'POST' ? 503 : 405)
    res.end(JSON.stringify({ error: 'unavailable' }))
    req.resume()
    return
  }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return }
  // Serve public assets only, never .env, .git, server source, or future key files.
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
  if (!['index.html', 'style.css', 'app.js'].includes(name) &&
      !/^(?:assets|data)\/[a-zA-Z0-9_./-]+$/.test(name)) { res.writeHead(404).end(); return }
  const file = path.resolve(root, name)
  if (!file.startsWith(root + path.sep) || !types[path.extname(file)]) { res.writeHead(404).end(); return }
  try {
    // Symlinks must not escape the public root either.
    const real = await fs.realpath(file)
    if (!real.startsWith(root + path.sep)) { res.writeHead(404).end(); return }
    const data = await fs.readFile(real)
    res.setHeader('Content-Type', types[path.extname(file)])
    res.writeHead(200).end(req.method === 'HEAD' ? undefined : data)
  } catch { res.writeHead(404).end() }
}
if (require.main === module) {
  const port = Number(process.env.PORT || 18479)
  createServer().listen(port, '127.0.0.1', () => console.log(`Local preview: http://127.0.0.1:${port}`))
}
module.exports = { createServer }
