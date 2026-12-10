// Isolate the server process so an unhandled request rejection fails this check.
const assert = require('node:assert/strict')
const http = require('node:http')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const { createServer } = require('../server/dev.cjs')

if (process.argv[2] === '--server') {
  const server = createServer()
  server.prependListener('request', (req, res) => {
    if (['/__test_request_failure', '/__test_headers_sent_failure'].includes(req.url)) {
      // Exercise the rejection boundary independently of URL validation and fs errors.
      const method = req.method
      Object.defineProperty(req, 'method', { configurable: true, get() {
        Object.defineProperty(req, 'method', { value: method, writable: true, configurable: true })
        if (req.url === '/__test_headers_sent_failure') {
          res.writeHead(200)
          res.write('partial')
        }
        throw new Error('synthetic request failure')
      } })
    }
  })
  server.listen(0, '127.0.0.1', () => process.send(server.address().port))
} else {
  main().catch(error => { console.error(error); process.exitCode = 1 })
}

function request(port, target, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: target, method }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', data => { body += data })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      res.on('error', reject)
    })
    req.setTimeout(2000, () => req.destroy(new Error('Local server did not respond')))
    req.on('error', reject)
    req.end()
  })
}

async function main() {
  const child = fork(__filename, ['--server'], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  let stderr = ''
  child.stderr.on('data', data => { stderr += data })
  try {
    const [port] = await once(child, 'message', { signal: AbortSignal.timeout(5000) })
    async function checkRecovery() {
      assert.equal(child.exitCode, null, 'Server process exited after a request')
      const page = await request(port, '/')
      assert.equal(page.status, 200)
      assert.match(page.body, /<!doctype html>/i)
      const api = await request(port, '/api/subway-times', 'POST')
      assert.equal(api.status, 503)
      assert.deepEqual(JSON.parse(api.body), { error: 'unavailable' })
      assert.equal(api.headers['cache-control'], 'no-store')
    }
    await checkRecovery()
    for (const target of ['//', 'http://[', '//[invalid']) {
      const response = await request(port, target)
      assert.equal(response.status, 400, target)
      assert.equal(response.body, '')
      assert.equal(response.headers['cache-control'], 'no-store')
      await checkRecovery()
    }
    const failure = await request(port, '/__test_request_failure')
    assert.equal(failure.status, 500)
    assert.equal(failure.body, '') // No internal exception details in the response.
    await checkRecovery()
    await assert.rejects(request(port, '/__test_headers_sent_failure'))
    await checkRecovery()
    for (const target of ['/.env', '/.git/config', '/server/dev.cjs', '/data/%2e%2e/server/dev.cjs']) {
      assert.equal((await request(port, target)).status, 404)
    }
    assert.equal((await request(port, '/data/travel-filter.js')).status, 200)
    assert.equal((await request(port, '/style.css', 'HEAD')).body, '')
    assert.equal((await request(port, '/api/subway-times')).status, 405)
    assert.equal(stderr, '')
    console.log('Passed: malformed URLs -> 400, unexpected request rejection -> 500, child process survives and subsequent page/API requests succeed; public-file boundary unchanged')
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
  }
}
