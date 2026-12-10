// App-owned contract. Provider responses and keys never go into browser storage.
export const travelErrors = {
  unavailable: '이동시간 조회가 아직 준비되지 않았어요. 시간 조건을 끄면 기존처럼 뽑을 수 있어요.',
  limit: '조회 한도에 도달했어요. 잠시 후 다시 조회하거나 시간 조건을 꺼 주세요.',
  scope: '조회 범위가 너무 넓어요. 노선·장소 조건으로 후보를 줄여 주세요.',
  mapping: '역 코드를 확인하지 못했어요. 시간 조건을 끄고 다시 시도해 주세요.',
  network: '이동시간을 불러오지 못했어요. 연결을 확인하고 다시 조회해 주세요.',
  invalid: '이동시간 응답을 확인하지 못했어요. 다시 조회해 주세요.',
  cancelled: '조회를 취소했어요. 다시 조회하거나 시간 조건을 꺼 주세요.',
  expired: '조회 결과의 유효시간이 지났어요. 다시 조회해 주세요.',
}

export function validateTravelResult(data, query) {
  if (data?.origin !== query.origin || data.maxMinutes !== query.maxMinutes ||
      data.requestedAt !== query.requestedAt || !Array.isArray(data.routes) ||
      typeof data.basis !== 'string' || !data.basis.trim() ||
      typeof data.provider !== 'string' || !data.provider.trim() ||
      !Number.isFinite(Date.parse(data.queriedAt)) ||
      !Number.isFinite(Date.parse(data.validUntil)) || Date.parse(data.validUntil) <= Date.now()) {
    throw new Error('invalid')
  }
  const expected = new Set(query.candidates)
  const routes = new Map()
  for (const route of data.routes) {
    if (!expected.has(route.stationId) || routes.has(route.stationId) ||
        !['ok', 'no-route'].includes(route.status) ||
        (route.status === 'ok' && (!Number.isInteger(route.minutes) || route.minutes <= 0))) {
      throw new Error('invalid')
    }
    routes.set(route.stationId, route)
  }
  // A partial response must never become a smaller, apparently complete draw pool.
  if (routes.size !== expected.size) throw new Error('invalid')
  return { ...data, routes }
}

export function createTravelFilter({ request = fetch, changed = () => {} } = {}) {
  let revision = 0
  let controller
  let expiry
  let state = { status: 'idle', result: null, error: null }
  function reset(error = null, silent = false) {
    revision++
    controller?.abort()
    clearTimeout(expiry)
    state = { status: error ? 'error' : 'idle', result: null, error }
    if (!silent) changed()
  }
  return {
    get state() { return state },
    reset,
    async load(query) {
      reset()
      const current = revision
      controller = new AbortController()
      const signal = controller.signal
      state = { status: 'loading', result: null, error: null }
      changed()
      const timeout = setTimeout(() => controller?.signal === signal && controller.abort(), 20000)
      try {
        const response = await request('/api/subway-times', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(query), signal, cache: 'no-store',
        })
        if (!response.ok) {
          const error = await response.json().catch(() => null)
          throw new Error(response.status === 429 ? 'limit' : travelErrors[error?.error] ? error.error : 'unavailable')
        }
        const result = validateTravelResult(await response.json(), query)
        if (current !== revision) return
        state = { status: 'ready', result, error: null }
        expiry = setTimeout(() => reset('expired'), Math.min(2147483647, Date.parse(result.validUntil) - Date.now()))
        changed()
      } catch (error) {
        if (current !== revision) return
        state = { status: 'error', result: null, error: travelErrors[error.message] ? error.message : 'network' }
        changed()
      } finally {
        clearTimeout(timeout)
      }
    },
  }
}
