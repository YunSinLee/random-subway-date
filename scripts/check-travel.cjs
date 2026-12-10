const assert = require('node:assert/strict')
const fs = require('node:fs')
const { once } = require('node:events')
const { parseScheduledPath, resolveStation } = require('../server/odsay.cjs')
const { createServer } = require('../server/dev.cjs')
const fixtures = require('./fixtures/subway-schedule.json')

async function main() {
  const source = fs.readFileSync(require.resolve('../data/travel-filter.js'), 'utf8')
  const { createTravelFilter, validateTravelResult } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  assert.deepEqual(parseScheduledPath(fixtures.boundary), { status: 'ok', minutes: 45 })
  assert.deepEqual(parseScheduledPath(fixtures.overBoundary), { status: 'ok', minutes: 46 })
  assert.deepEqual(parseScheduledPath(fixtures.noService), { status: 'no-route' })
  assert.deepEqual(parseScheduledPath(fixtures.lastTrain), { status: 'no-route' })
  for (const fixture of [fixtures.quota, fixtures.invalid, {}, { result: { notificationCode: 0, path: [] } }]) assert.throws(() => parseScheduledPath(fixture))

  // Synthetic identities deliberately share names; codes belong to line + ID.
  const mapping = {
    a: { verified: true, name: '신촌', codes: { circle: 201, rail: 1201 } },
    b: { verified: true, name: '신촌', codes: { rail: 999 } },
  }
  assert.equal(resolveStation(mapping, { id: 'a', name: '신촌', lines: ['circle', 'rail'] }, 'rail'), 1201)
  assert.equal(resolveStation(mapping, { id: 'b', name: '신촌', lines: ['rail'] }, 'rail'), 999)
  assert.throws(() => resolveStation(mapping, { id: 'b', name: '신촌', lines: ['rail'] }, 'circle'))
  assert.throws(() => resolveStation({}, { id: 'a', name: '신촌', lines: ['circle'] }, 'circle'))

  const query = { origin: 'origin', maxMinutes: 45, candidates: ['a', 'b', 'c'], requestedAt: new Date().toISOString() }
  const result = { ...query, queriedAt: query.requestedAt, validUntil: new Date(Date.now() + 60000).toISOString(), provider: 'fixture', basis: 'synthetic', routes: [
    { stationId: 'a', ...parseScheduledPath(fixtures.boundary) },
    { stationId: 'b', ...parseScheduledPath(fixtures.overBoundary) },
    { stationId: 'c', status: 'no-route' },
  ] }
  const valid = validateTravelResult(result, query)
  assert.deepEqual([...valid.routes.values()].filter(r => r.status === 'ok' && r.minutes <= 45).map(r => r.stationId), ['a'])
  for (const routes of [result.routes.slice(1), [...result.routes, result.routes[0]], [{ stationId: 'a', status: 'ok', minutes: 0 }, ...result.routes.slice(1)]]) {
    assert.throws(() => validateTravelResult({ ...result, routes }, query))
  }
  assert.throws(() => validateTravelResult({ ...result, origin: 'old' }, query))
  assert.throws(() => validateTravelResult({ ...result, validUntil: '2000-01-01T00:00:00Z' }, query))

  let completeOld
  const filter = createTravelFilter({ request: () => new Promise(resolve => { completeOld = resolve }) })
  const old = filter.load(query)
  assert.equal(filter.state.status, 'loading')
  filter.reset()
  completeOld({ ok: true, json: async () => result }) // ignores AbortSignal on purpose
  await old
  assert.equal(filter.state.status, 'idle')
  const pending = []
  const reordered = createTravelFilter({ request: () => new Promise(resolve => pending.push(resolve)) })
  const first = reordered.load(query)
  const nextQuery = { ...query, origin: 'different', maxMinutes: 60 }
  const second = reordered.load(nextQuery)
  pending[1]({ ok: true, json: async () => ({ ...result, ...nextQuery }) })
  await second
  pending[0]({ ok: true, json: async () => result })
  await first
  assert.equal(reordered.state.result.origin, 'different')
  assert.equal(reordered.state.result.maxMinutes, 60)
  reordered.reset()
  const failing = createTravelFilter({ request: async () => ({ ok: false, status: 429, json: async () => ({}) }) })
  await failing.load(query)
  assert.equal(failing.state.error, 'limit')
  const partial = createTravelFilter({ request: async () => ({ ok: true, json: async () => ({ ...result, routes: [] }) }) })
  await partial.load(query)
  assert.equal(partial.state.error, 'invalid')
  const ready = createTravelFilter({ request: async () => ({ ok: true, json: async () => result }) })
  await ready.load(query)
  assert.equal(ready.state.status, 'ready')
  ready.reset()

  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const home = `http://127.0.0.1:${server.address().port}`
  try {
    const response = await fetch(home + '/api/subway-times', { method: 'POST' })
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { error: 'unavailable' })
    for (const name of ['/.env', '/.git/config', '/server/odsay.cjs', '/data/%2e%2e/server/dev.cjs']) assert.equal((await fetch(home + name)).status, 404)
    assert.equal((await fetch(home + '/data/travel-filter.js')).status, 200)
    assert.equal((await fetch(home + '/assets/map-icons/google-maps.jpg')).status, 200)
  } finally { await new Promise(resolve => server.close(resolve)) }
  console.log('Passed: schedule minutes/boundary, fallback, failures, identity/line mapping, complete coverage, stale response, cancellation, quota, disabled server boundary')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
