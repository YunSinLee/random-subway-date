// Parsing seam only: intentionally no HTTP client until product/usage approval.
// Source: https://lab.odsay.com/guide/releaseReference (2026-12-08).
function parseScheduledPath(payload) {
  // Unknown errors are not evidence of no route; preserve failure as failure.
  if (payload?.error) throw new Error('provider-error')
  const result = payload?.result
  if (!result || !Number.isInteger(result.notificationCode)) throw new Error('invalid')
  // First/last-train fallback is not a valid departure-now route.
  if ([2, 3].includes(result.notificationCode)) return { status: 'no-route' }
  if (result.notificationCode !== 0 || !Array.isArray(result.path) || !result.path.length) throw new Error('invalid')
  const shortest = result.path.filter(path => path.pathType === 1)
  if (!shortest.length) throw new Error('invalid')
  const durations = shortest.map(({ info }) => {
    if (!Number.isInteger(info?.totalTime) || info.totalTime <= 0 ||
        !Number.isInteger(info.subwayTravelTime) || info.subwayTravelTime < 0 ||
        !Number.isInteger(info.exchangeWalkTime) || info.exchangeWalkTime < 0 ||
        info.totalTime < info.subwayTravelTime + info.exchangeWalkTime) throw new Error('invalid')
    return info.totalTime // minutes, never seconds; includes supplier-defined transfer time.
  })
  return { status: 'ok', minutes: Math.min(...durations) }
}

// Map by local identity plus explicitly reviewed line identity, never name alone.
// No production mappings are fabricated from the unrelated ETL station IDs.
function resolveStation(mapping, station, lineId) {
  const entry = mapping[station.id]
  const code = entry?.codes?.[lineId]
  if (entry?.verified !== true || entry.name !== station.name ||
      !station.lines.includes(lineId) || !Number.isInteger(code) || code <= 0) throw new Error('mapping')
  return code
}
module.exports = { parseScheduledPath, resolveStation }
