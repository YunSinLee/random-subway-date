import { createBasemap, projectStation } from './data/basemap.js'
import { createNaverCourseMap } from './data/naver-course-map.js'
import network from './data/network.js'
import places from './data/places.js'
import placePhotos from './data/place-photos.js'
import parks from './data/parks.js'
import markets from './data/markets.js'
import shops from './data/shops.js'
import shopSourceMonth from './data/shop-source.js'
import { createTravelFilter, travelErrors } from './data/travel-filter.js'

const byId = (id) => document.getElementById(id)
const courseVisitCount = document.createElement('strong')
courseVisitCount.id = 'course-visit-count'
const courseCandidateStats = document.createElement('span')
courseCandidateStats.id = 'course-candidate-stats'
byId('station-stats').replaceChildren(courseVisitCount, courseCandidateStats)
const openPhotoCourse = document.createElement('button')
openPhotoCourse.id = 'open-photo-course'
openPhotoCourse.type = 'button'
openPhotoCourse.textContent = '사진·장소 비교하기'
openPhotoCourse.hidden = true
byId('show-course-location').before(openPhotoCourse)
const appTitle = document.title
const courseEditContext = byId('course-edit-context')
let courseEditTarget = null
let lastCourseEditor = null
let courseActionReturn = null
const map = byId('map')
const drawSettings = byId('draw-settings')
const renderNaverCourseMap = createNaverCourseMap(
  byId('naver-course-map'), byId('course-map'), byId('course-map-attribution'),
)
const renderCourseBasemap = createBasemap(byId('course-map-background'))
const courseMapDisclosure = byId('course-map-disclosure')
let showCourseMap = null

courseMapDisclosure.addEventListener('toggle', () => {
  if (courseMapDisclosure.open && !byId('result').hidden) showCourseMap?.()
  else closeMapPlace()
})
const renderBasemap = createBasemap(byId('map-background'))
const lines = new Map(network.lines.map((line) => [line.id, line]))
const stations = new Map(network.stations.map((station) => [station.id, {
  ...station,
  ...projectStation(station.lat, station.lon),
}]))
const networkBounds = stationBounds([...stations.values()])
const enabled = new Set(lines.keys())
let previewLine = null

function lineIsVisible(id) {
  return id === previewLine || enabled.has(id)
}
const filterInputs = new Map()
const lineCoverage = []
const railPaths = new Map()
const markers = new Map()
let keyboardStation = null
const arrowOffsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const controls = { width: 1, height: 1, x: 0, y: 0, scale: 1 }
let fitScale = 1
let fitted = true
let selected = null
let visible = []
let drag = null
let moved = false
const mapTouches = new Map()
let pinch = null
let drawing = false
let drawAnimation = null
let drawResult = null
let drawTrigger = null
let titleBeforeDraw = appTitle
let drawOrigin = null
const recentDraws = []
const drawnStations = new Set()
const courseSelection = new Map()
const omittedStops = new Set()
const omissionSetters = new Map()
const courseCategories = [
  ['activity', '놀거리', '놀거리'],
  ['food', '먹거리', '맛집'],
  ['cafe', '카페', '카페'],
]
const courseColors = { activity: '#245342', food: '#a45124', cafe: '#6350a0' }
const maglevGuideUrl = 'https://airinfo.airport.kr/ap_ko/985/subview.do'
const completeStations = new Set([...stations.values()].filter((station) =>
  courseCategories.every(([key]) => courseCandidates(station, key).length)))
const drawNearbyMeters = 800
const nearbyStations = new Set([...completeStations].filter((station) =>
  courseCategories.every(([key]) => hasNearbyCandidate(station, key))))

let travelScope = ''
const travelLabels = new Map([...stations.values()].map(station => [
  `${station.name} · ${station.lines.map(id => lines.get(id).name).join(' / ')}`, station.id,
]))
for (const label of travelLabels.keys()) {
  const option = document.createElement('option')
  option.value = label
  byId('travel-stations').append(option)
}
const travel = createTravelFilter({ changed: () => refreshDrawPool() })
function travelOrigin() { return travelLabels.get(byId('travel-origin').value) ?? null }
function travelOn() { return byId('travel-enabled').checked }
function baseEligibleStations(pool = visible.filter(hasEnabledLine)) {
  if (byId('nearby-course').checked) return pool.filter(station => nearbyStations.has(station))
  if (byId('complete-course').checked) return pool.filter(station => completeStations.has(station))
  return pool
}
function travelMessage() {
  const { status, error, result } = travel.state
  if (!travelOn()) return ''
  if (!travelOrigin()) return '출발역을 목록에서 선택해 주세요.'
  if (status === 'loading') return '이동시간 확인 중이에요. 모든 후보를 확인한 뒤 뽑을 수 있어요.'
  if (status === 'error') return travelErrors[error]
  if (status !== 'ready') return '조건을 정한 뒤 이동시간을 조회해 주세요. 아직 후보를 확인하지 않았어요.'
  const routes = [...result.routes.values()]
  const matching = routes.filter(route => route.status === 'ok' && route.minutes <= result.maxMinutes).length
  const noRoute = routes.filter(route => route.status === 'no-route').length
  return `${matching}개 역이 ${result.maxMinutes}분 이내예요. 경로 없음 ${noRoute}곳 · ${formatTravelTime(result.queriedAt)} 조회 · ${result.provider} · ${result.basis}`
}
function formatTravelTime(value) {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) + ' (한국시간)'
}
function syncTravelScope() {
  const key = JSON.stringify([travelOn(), travelOrigin(), byId('travel-limit').value, baseEligibleStations().map(s => s.id)])
  const changed = key !== travelScope
  if (changed) {
    travelScope = key
    recentDraws.length = 0
    drawnStations.clear()
    travel.reset(null, true)
  }
  // A changed condition or expired result cannot confirm an old winner.
  if (reveal.open && (changed || (travelOn() && travel.state.status !== 'ready'))) {
    clearDrawMotion()
    drawResult = null
    drawing = false
    reveal.close()
  }
  byId('travel-fields').hidden = !travelOn()
  byId('travel-status').hidden = !travelOn()
  byId('travel-status').textContent = travelMessage()
  byId('travel-cancel').hidden = travel.state.status !== 'loading'
  byId('travel-search').disabled = !travelOrigin() || travel.state.status === 'loading' || !baseEligibleStations().length
  byId('travel-search').textContent = travel.state.status === 'error' || travel.state.status === 'ready' ? '다시 조회' : '이동시간 조회'
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  return node
}

const railLayer = svg('g')
const stationLayer = svg('g')
map.append(railLayer, stationLayer)

for (const line of lines.values()) {
  const label = document.createElement('label')
  label.className = 'line-option'
  label.style.setProperty('--line', line.color)
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.checked = true
  input.addEventListener('change', () => {
    if (input.checked) enabled.add(line.id)
    else enabled.delete(line.id)
    refreshFilters()
    saveDrawPreferences()
  })
  const swatch = document.createElement('span')
  swatch.className = 'swatch'
  swatch.setAttribute('aria-hidden', 'true')
  label.append(input, swatch, line.name)
  const lineStations = [...stations.values()].filter((station) => station.lines.includes(line.id))
  const completeCount = lineStations.filter((station) => completeStations.has(station)).length
  const nearbyCount = lineStations.filter((station) => nearbyStations.has(station)).length
  const coverage = document.createElement('span')
  coverage.id = 'line-coverage-' + line.id
  coverage.className = 'line-coverage'
  lineCoverage.push({ label, coverage, total: lineStations.length, completeCount, nearbyCount })
  input.setAttribute('aria-describedby', coverage.id)
  input.setAttribute('aria-label', line.name)
  label.append(coverage)
  byId('lines').append(label)
  filterInputs.set(line.id, input)

  const path = svg('path', { class: 'rail', stroke: line.color, 'data-line': line.id })
  railLayer.append(path)
  railPaths.set(line.id, path)
}

for (const station of stations.values()) {
  const marker = svg('g', { class: 'station', 'data-station': station.id, role: 'button',
    'aria-label': [station.name, ...station.lines.map((id) => lines.get(id).name)].join(' ') })
  const title = svg('title')
  title.textContent = station.name
  const circle = svg('circle')
  const label = svg('text', { x: 7, y: 4, 'font-size': 11, 'aria-hidden': 'true' })
  label.textContent = station.name
  marker.append(title, circle, label)
  function openStationCourse() {
    if (resumeCurrentCourse(station)) return
    selectStation(station)
    byId('station-name').focus({ preventScroll: true })
  }
  marker.addEventListener('click', () => {
    if (!moved) openStationCourse()
  })
  marker.addEventListener('focus', () => { keyboardStation = station })
  marker.addEventListener('keydown', (event) => {
    if (Object.hasOwn(arrowOffsets, event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const [dx, dy] = arrowOffsets[event.key]
      const [x, y] = screenPoint(station)
      let nearest = null
      let best = Infinity
      for (const candidate of visible) {
        const point = screenPoint(candidate)
        if (!isMapPointVisible(point)) continue
        const offsetX = point[0] - x
        const offsetY = point[1] - y
        if (offsetX * dx + offsetY * dy <= 0) continue
        const score = Math.hypot(offsetX, offsetY) + Math.abs(offsetX * dy - offsetY * dx)
        if (score >= best) continue
        nearest = candidate
        best = score
      }
      if (nearest) {
        keyboardStation = nearest
        drawMap()
        markers.get(nearest.id).marker.focus({ preventScroll: true })
      }
      return
    }
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    openStationCourse()
  })
  stationLayer.append(marker)
  markers.set(station.id, { marker, circle, label })
}

function isInCentralSeoul(station) {
  return station.lat >= 37.47 && station.lat <= 37.63 && station.lon >= 126.86 && station.lon <= 127.14
}

function stationBounds(stationList) {
  const xs = stationList.map((station) => station.x)
  const ys = stationList.map((station) => station.y)
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}

function scaleToFit({ left, right, top, bottom }) {
  const padding = Math.min(controls.width < 450 ? 36 : 64, controls.width / 5, controls.height / 5)
  return Math.min(
    Math.max(1, controls.width - padding * 2) / Math.max(1, right - left),
    Math.max(1, controls.height - padding * 2) / Math.max(1, bottom - top),
    5,
  )
}

function fitNetwork(stationList = visible) {
  const bounds = stationList.length ? stationBounds(stationList) : networkBounds
  const { left, right, top, bottom } = bounds
  fitScale = scaleToFit(bounds)
  controls.scale = fitScale
  controls.x = (left + right) / 2
  controls.y = (top + bottom) / 2
  fitted = true
}

function screenPoint(station) {
  return [
    Math.round((station.x - controls.x) * controls.scale + controls.width / 2),
    Math.round((station.y - controls.y) * controls.scale + controls.height / 2),
  ]
}

function isMapPointVisible([x, y]) {
  return x >= -4 && x <= controls.width + 4 && y >= -4 && y <= controls.height + 4
}

function minimumMapScale() {
  return scaleToFit(networkBounds) / 1.12
}

function limitMapCenter(center, min, max, viewportSize) {
  const halfView = viewportSize / (2 * controls.scale)
  const margin = (max - min) * .12
  const inset = Math.min(halfView - margin, (max - min) / 2)
  return Math.max(min + inset, Math.min(max - inset, center))
}

function drawMap() {
  if (!controls.width || !controls.height) return
  controls.scale = Math.max(minimumMapScale(), controls.scale)
  const { left, right, top, bottom } = networkBounds
  controls.x = limitMapCenter(controls.x, left, right, controls.width)
  controls.y = limitMapCenter(controls.y, top, bottom, controls.height)
  if (!byId('draw-page').hidden) renderBasemap(controls)
  const points = new Map(visible.map((station) => [station.id, screenPoint(station)]))
  for (const line of lines.values()) {
    const path = railPaths.get(line.id)
    if (!lineIsVisible(line.id)) continue
    path.setAttribute('d', line.edges.map(([a, b]) => 'M' + points.get(a).join(',') + 'L' + points.get(b).join(',')).join(' '))
  }

  const occupied = []
  const priority = [...visible].sort((a, b) => Number(b === selected) - Number(a === selected)
    || b.lines.length - a.lines.length)
  const keyboardPoint = points.get(keyboardStation?.id)
  const tabStation = keyboardPoint && isMapPointVisible(keyboardPoint)
    ? keyboardStation
    : priority.find((station) => isMapPointVisible(points.get(station.id)))
  for (const station of priority) {
    const { marker, circle, label } = markers.get(station.id)
    const [x, y] = points.get(station.id)
    const activeLines = station.lines.filter(lineIsVisible)
    const isSelected = station === selected
    const onScreen = isMapPointVisible([x, y])
    marker.setAttribute('transform', `translate(${x} ${y})`)
    marker.classList.toggle('selected', isSelected)
    marker.classList.toggle('transfer', activeLines.length > 1)
    marker.style.setProperty('--station', lines.get(activeLines[0]).color)
    marker.setAttribute('tabindex', station === tabStation ? '0' : '-1')
    const radius = activeLines.length > 1 ? 3.7 : 2.25
    circle.setAttribute('r', isSelected ? 7 : radius)

    const showNames = controls.scale >= fitScale * 2 || visible.length < 85
    const width = station.name.length * 11 + 12
    const box = [x + 4, y - 8, x + width, y + 8]
    const overlaps = occupied.some(([left, top, right, bottom]) =>
      box[0] < right && box[2] > left && box[1] < bottom && box[3] > top)
    const showLabel = onScreen && (isSelected || ((showNames || activeLines.length >= 3)
      && !overlaps && x + width < controls.width - 6 && y > 62 && y < controls.height - 54))
    label.style.display = showLabel ? '' : 'none'
    if (showLabel) occupied.push(box)
  }
  if (selected) {
    const marker = markers.get(selected.id).marker
    if (stationLayer.lastElementChild !== marker && document.activeElement !== marker) stationLayer.append(marker)
  }
}

function hasEnabledLine(station) {
  return station.lines.some((id) => enabled.has(id))
}

function drawExclusionReason(station) {
  if (!hasEnabledLine(station)) return '노선 꺼짐'
  if (travelOn() && !eligibleStations([station]).length) return '이동시간 미확인 또는 시간 조건 밖'
  return byId('nearby-course').checked ? '800m 후보 조건' : '장소 후보 조건'
}

function previewFor(station) {
  return station && !hasEnabledLine(station) ? station.lines[0] : null
}

function refreshFilters() {
  previewLine = previewFor(selected)
  for (const [id, input] of filterInputs) {
    input.checked = enabled.has(id)
    const rail = railPaths.get(id)
    rail.style.display = lineIsVisible(id) ? '' : 'none'
    rail.classList.toggle('preview-rail', id === previewLine)
  }
  visible = [...stations.values()].filter((station) => {
    const show = station.lines.some(lineIsVisible)
    markers.get(station.id).marker.style.display = show ? '' : 'none'
    return show
  })
  byId('count').textContent = `${enabled.size} / ${lines.size}`
  const mapLineCount = enabled.size + Number(previewLine !== null && !enabled.has(previewLine))
  let mapCount = `${mapLineCount}개 노선 · ${visible.length}개 역`
  if (previewLine !== null) {
    const previewStationCount = visible.filter((station) => !hasEnabledLine(station)).length
    mapCount += ` · 코스 미리보기 역 ${previewStationCount}곳 포함 (점선, 뽑기 제외)`
  }
  const mapCountNotice = byId('map-count')
  if (mapCountNotice.textContent !== mapCount) mapCountNotice.textContent = mapCount
  refreshDrawPool()
  byId('empty').hidden = Boolean(visible.length)
  for (const id of ['fit', 'zoom-in', 'zoom-out']) byId(id).disabled = !visible.length
  if (fitted || !selected) fitNetwork()
  drawMap()
  if (!stationSearchResults.hidden) renderStationMatches()
}

function eligibleStations(pool = visible.filter(hasEnabledLine)) {
  const base = baseEligibleStations(pool)
  if (!travelOn()) return base
  const { status, result } = travel.state
  if (status !== 'ready' || Date.parse(result.validUntil) <= Date.now()) return []
  return base.filter(station => {
    const route = result.routes.get(station.id)
    return route?.status === 'ok' && route.minutes <= Number(byId('travel-limit').value)
  })
}

function refreshDrawPool() {
  syncTravelScope()
  const enabledStations = visible.filter(hasEnabledLine)
  const pool = eligibleStations(enabledStations)
  const nearbyOnly = byId('nearby-course').checked
  const placeConditionId = nearbyOnly ? 'nearby-course' : 'complete-course'
  const hasPlaceCondition = byId(placeConditionId).checked
  const activeCondition = byId('active-draw-condition')
  activeCondition.hidden = !hasPlaceCondition && !travelOn()
  activeCondition.textContent = [hasPlaceCondition ? nearbyOnly ? '800m 이내 후보' : '세 분류 후보 있음' : '', travelOn() ? `지하철 ${byId('travel-limit').value}분 이하` : ''].filter(Boolean).join(' · ')
  byId('lines').classList.toggle('complete-only', hasPlaceCondition)
  const coverageLabel = nearbyOnly
    ? '세 분류 모두 직선 800m 이내 후보가 있는 역'
    : '놀거리·먹거리·카페가 모두 있는 역'
  const coverageKey = byId('line-coverage-key')
  const coverageText = coverageLabel + ' / 전체 역'
  if (coverageKey.textContent !== coverageText) coverageKey.textContent = coverageText
  for (const { label, coverage, total, completeCount, nearbyCount } of lineCoverage) {
    const matching = nearbyOnly ? nearbyCount : completeCount
    const text = `${matching}/${total}`
    const description = `전체 ${total}개 역 중 ${coverageLabel} ${matching}곳`
    if (coverage.textContent !== text) coverage.textContent = text
    if (coverage.getAttribute('aria-label') !== description) coverage.setAttribute('aria-label', description)
    label.classList.toggle('line-without-complete-course', matching === 0)
  }
  const count = pool.length
  if (byId('scope-summary')) {
    const selectedLines = [...lines.values()].filter((line) => enabled.has(line.id))
    byId('scope-summary').textContent = enabled.size === lines.size ? '전체 노선' : `선택한 노선 ${enabled.size}개`
    const pending = travelOn() && travel.state.status !== 'ready'
    byId('scope-count').textContent = pending ? '이동시간 후보 미확인' : `후보 역 ${count}곳`
    byId('machine-count').textContent = pending ? 'CHECK TIME' : `${count} STATIONS`
    byId('topbar-caption').textContent = pending ? '이동시간 후보 미확인' : `${enabled.size}개 노선 · ${count}개 역`
    const tags = byId('scope-tags')
    tags.replaceChildren(...selectedLines.slice(0, 4).map((line) => {
      const item = document.createElement('li')
      item.textContent = line.name
      item.style.setProperty('--line', line.color)
      return item
    }))
    if (selectedLines.length > 4) {
      const more = document.createElement('li')
      more.textContent = `+${selectedLines.length - 4}`
      tags.append(more)
    }
  }
  const preview = lines.get(previewFor(selected))
  const previewNotice = byId('station-line-preview')
  const excludedByPlaces = selected && !preview && !pool.includes(selected)
  const missingCategories = excludedByPlaces
    ? courseCategories.filter(([key]) => nearbyOnly
      ? !hasNearbyCandidate(selected, key)
      : !courseCandidates(selected, key).length).map(([, label]) => label)
    : []
  previewNotice.hidden = !preview && !excludedByPlaces
  byId('station-line-preview-message').textContent = preview
    ? `${preview.name}은 지도에 미리 표시돼요. 뽑기에 넣으려면 노선 선택에서 켜 주세요.`
    : excludedByPlaces ? travelOn() && !eligibleStations([selected]).length
      ? '이 역은 현재 시간 조건에서 뽑기 후보가 아니에요. 조회 상태나 시간 조건을 확인해 주세요.'
      : `${nearbyOnly ? '직선 800m 이내' : '기본'} 후보가 없는 항목은 ${missingCategories.join(', ')}예요. 세 가지 장소 후보가 모두 있는 역만 뽑고 있어요.` : ''
  const openPreviewSettings = byId('open-preview-line')
  openPreviewSettings.textContent = preview ? '노선 설정으로 이동' : '장소 후보 조건으로 이동'
  let message = '노선을 켜면 역을 뽑을 수 있어요.'
  if (count) message = `${count}개 역 중 1곳 · 역마다 1/${count}`
  else if (enabled.size) message = '조건에 맞는 역이 없어요. 장소 후보 조건을 끄거나 다른 노선을 켜보세요.'
  if (enabled.size && hasPlaceCondition) {
    const lineStationCount = enabledStations.length
    message = count
      ? `${count}개 역 중 1곳 · 선택한 노선의 전체 역 ${lineStationCount}곳 · 역마다 1/${count}`
      : `${message} 선택한 노선의 ${lineStationCount}개 역 중 장소 조건 충족 0곳`
    if (count && count < lineStationCount) message += ` · 장소 조건으로 ${lineStationCount - count}곳 제외`
  }
  if (enabled.size > 1 && pool.some((station) => station.lines.filter((id) => enabled.has(id)).length > 1)) {
    message += ' · 환승역은 한 번만 포함'
  }
  const drawPoolNotice = byId('draw-pool')
  if (travelOn()) message = travel.state.status === 'ready'
    ? count ? `${count}개 역 중 1곳 · 지하철 ${byId('travel-limit').value}분 이하 · 역마다 1/${count}`
      : '시간·노선·장소 조건을 모두 충족하는 역이 없어요. 시간 조건이나 노선·장소 조건을 바꿔 주세요.'
    : travelMessage()
  if (drawPoolNotice.textContent !== message) drawPoolNotice.textContent = message
  const singleLineName = enabled.size === 1 ? lines.get([...enabled][0]).name : null
  const settingsMessage = travelOn() ? message : count
    ? `뽑기 후보 ${count}개 역 · ${singleLineName ?? `${enabled.size}개 노선`} 선택`
    : enabled.size ? `${singleLineName ? singleLineName + ' · ' : ''}조건에 맞는 역이 없어요. 장소 후보 조건을 끄거나 다른 노선을 켜보세요.`
      : '선택한 노선이 없어요. 뽑을 노선을 하나 이상 켜주세요.'
  const settingsPool = byId('settings-pool')
  if (settingsPool.textContent !== settingsMessage) settingsPool.textContent = settingsMessage
  byId('fit-seoul').disabled = !visible.some(isInCentralSeoul)
  byId('fit-selected').disabled = !enabledStations.length
  byId('map-hint').hidden = enabledStations.length > count
  byId('map-filter-hint').hidden = enabledStations.length === count
  const eligibleSet = new Set(pool)
  for (const station of visible) {
    const marker = markers.get(station.id).marker
    const eligible = eligibleSet.has(station)
    const lineEnabled = hasEnabledLine(station)
    marker.classList.toggle('excluded-by-place', (hasPlaceCondition || travelOn()) && !eligible && lineEnabled)
    if (eligible) marker.removeAttribute('aria-description')
    else {
      const description = `뽑기 후보 아님 (${drawExclusionReason(station)})` + (lineEnabled ? '' : ' · 점선 미리보기')
      if (marker.getAttribute('aria-description') !== description) marker.setAttribute('aria-description', description)
    }
  }
  const onlyCurrent = count === 1 && pool[0] === selected
  const otherCount = count - Number(pool.includes(selected))
  const courseCount = byId('course-draw-count')
  courseCount.hidden = !otherCount
  const courseDrawCondition = nearbyOnly ? ' · 세 분류 직선 800m 후보' : hasPlaceCondition ? ' · 세 분류 후보' : ''
  courseCount.textContent = otherCount ? `다음 역 후보 ${otherCount}곳${courseDrawCondition} · 역마다 1/${otherCount}` : ''
  const canRelaxPlaceCondition = hasPlaceCondition && enabledStations.some((station) =>
    station !== selected)
  const courseUnavailable = byId('course-draw-unavailable')
  courseUnavailable.hidden = Boolean(count) && !onlyCurrent
  byId('course-draw-message').textContent = onlyCurrent
    ? '현재 보고 있는 역만 후보에 있어요. ' + (canRelaxPlaceCondition
      ? '장소 후보 조건을 끄면 다른 역을 뽑을 수 있어요.'
      : '노선을 더 켜면 다른 역을 뽑을 수 있어요.')
    : count ? '' : message
  byId('clear-place-condition').hidden = Boolean(count) || !enabled.size || !hasPlaceCondition
  byId('draw').disabled = drawing || !count
  byId('draw-from-course').disabled = drawing || !count || onlyCurrent
  byId('open-draw-filters').dataset.target = enabled.size && (!count || (onlyCurrent && canRelaxPlaceCondition))
    ? travelOn() ? 'travel-enabled' : placeConditionId
    : 'line-filter-title'
}

const drawPreferencesKey = 'subway-date:draw-preferences'

function restoreDrawPreferences() {
  try {
    const preferences = JSON.parse(localStorage.getItem(drawPreferencesKey))
    if (!Array.isArray(preferences?.lines)) return
    const knownLines = preferences.lines.filter((id) => lines.has(id))
    if (knownLines.length || !preferences.lines.length) {
      enabled.clear()
      for (const id of knownLines) enabled.add(id)
    }
    byId('complete-course').checked = preferences.completeCourse === true
    byId('nearby-course').checked = preferences.nearbyCourse === true
    byId('travel-enabled').checked = preferences.travel?.enabled === true
    const originLabel = [...travelLabels].find(([, id]) => id === preferences.travel?.origin)?.[0]
    byId('travel-origin').value = originLabel ?? ''
    byId('travel-limit').value = [30, 45, 60].includes(preferences.travel?.maxMinutes) ? String(preferences.travel.maxMinutes) : '45'
  } catch {
    // Use the default filters if browser storage is unavailable.
  }
}

function saveDrawPreferences() {
  try {
    localStorage.setItem(drawPreferencesKey, JSON.stringify({
      lines: [...enabled],
      completeCourse: byId('complete-course').checked,
      nearbyCourse: byId('nearby-course').checked,
      travel: { enabled: travelOn(), origin: travelOrigin(), maxMinutes: Number(byId('travel-limit').value) },
    }))
  } catch {
    // The current filters still work without storage.
  }
}

function setAll(show) {
  enabled.clear()
  if (show) for (const id of lines.keys()) enabled.add(id)
  refreshFilters()
  saveDrawPreferences()
}

function courseCandidates(station, category) {
  const curated = places[station.id]?.[category]
  if (curated) return curated
  if (category !== 'activity') return shops[station.id]?.[category] ?? []
  return [...(parks[station.id] ?? []), ...(markets[station.id] ?? [])]
    .sort((a, b) => a[3] - b[3])
}

function hasNearbyCandidate(station, category) {
  return courseCandidates(station, category).some(isNearbyCandidate)
}

function isNearbyCandidate([, , , meters]) {
  return Number.isFinite(meters) && meters <= drawNearbyMeters
}

const draftKey = 'subway-date:draft'
const editedCoursesKey = 'subway-date:edited-courses'
let draftReadFailed = false
let unreadDraftContext = null
const courseReplacementHint = document.createElement('p')
courseReplacementHint.id = 'updated-course-replacement'
courseReplacementHint.hidden = true
byId('open-updated-course').before(courseReplacementHint)

function updateCourseContext() {
  const summary = byId('course-context')
  summary.hidden = !selected
  if (!selected) return
  const recovery = byId('storage-recovery')
  let text = '이 기기에 저장된 코스'
  let action = '공유 동작 보기'
  let target = 'share-course-primary'
  const changedElsewhere = !viewingSharedCourse && !byId('updated-course-actions').hidden
  const replacement = byId('updated-course-replacement')
  const pending = customFormDrafts.size > 0
  const replacing = changedElsewhere && (draftSavePaused || pending)
  replacement.hidden = !replacing
  replacement.textContent = replacing
    ? `최신 코스를 열면 ${[draftSavePaused && '현재 편집', pending && '미제출 입력'].filter(Boolean).join('·')}은 사라져요.${pending ? ' 미제출 입력은 저장·공유되지 않아요.' : ''}`
    : ''
  if (replacing) byId('open-updated-course').setAttribute('aria-describedby', replacement.id)
  else byId('open-updated-course').removeAttribute('aria-describedby')
  if (changedElsewhere && (recovery.hidden || recovery.dataset.kind === 'metadata')) {
    text = '다른 탭 변경 · 현재 화면 자동 저장 중지'
    action = '저장본 변경 확인'
    target = 'open-updated-course'
  } else if (!recovery.hidden) {
    const metadata = recovery.dataset.kind === 'metadata'
    text = metadata ? '코스 저장됨 · 목록 갱신 필요'
      : recovery.dataset.kind === 'read' ? unreadDraftContext?.edited ? '현재 편집 미저장' : '저장본 확인 실패 · 자동 저장 중지'
        : '현재 코스 저장 실패'
    action = metadata ? '목록 갱신 동작 보기' : '보관·복구 동작 보기'
    target = metadata ? 'retry-course-storage' : 'copy-recovery-link'
  } else if (viewingSharedCourse) {
    const edited = openedSharedCourse !== null && courseParams().toString() !== openedSharedCourse
    text = edited ? '공유 편집본 · 이 기기에 저장 전' : '공유받은 코스 · 이 기기에 저장 전'
    action = '저장 동작 보기'
    target = 'save-shared-course'
  }
  if (customFormDrafts.size) text += ' · 입력 중인 장소는 미저장'
  const returnButton = byId('return-to-course-editor')
  returnButton.hidden = !courseActionReturn || courseActionReturn.station !== selected.id
  if (!returnButton.hidden) byId(target).after(returnButton)
  for (const row of [summary, courseEditContext]) {
    row.querySelector('span').textContent = text
    const button = row.querySelector('button')
    button.textContent = action
    button.setAttribute('aria-controls', target)
  }
  const editor = courseEditTarget === 'settings' ? byId('course-settings')
    : courseEditTarget && byId('course').querySelector(`[data-category="${courseEditTarget}"]:not(.course-stop-omitted)`)
  courseEditContext.hidden = !editor
  if (!editor) courseEditContext.remove()
  else if (courseEditContext.parentElement !== editor) editor.append(courseEditContext)
}

for (const type of ['click', 'change', 'submit']) document.addEventListener(type, (event) => {
  courseEditTarget = event.target.closest('#course-settings') ? 'settings'
    : event.target.closest('#course [data-category]')?.dataset.category ?? null
}, true)
document.addEventListener('focusin', (event) => {
  const element = event.target
  if (element.closest('.course-context')) return
  const card = element.closest('#course [data-category]')
  if (card) {
    courseEditTarget = card.dataset.category
    const field = [...card.querySelectorAll('.custom-place input')].indexOf(element)
    lastCourseEditor = {
      category: card.dataset.category,
      selector: field >= 0 ? `.custom-place input:nth-of-type(${field + 1})`
        : element.matches('.custom-place summary') ? '.custom-place summary'
          : element.closest('.candidate-picker') ? '.candidate-picker summary' : 'h3',
    }
  } else if (element.closest('#course-settings')) {
    courseEditTarget = 'settings'
    lastCourseEditor = { settings: true, id: element.id }
  } else return
})
for (const id of ['course-context-action', 'course-edit-context-action']) byId(id).addEventListener('click', (event) => {
  const editor = event.currentTarget === byId('course-edit-context-action') ? courseEditContext.parentElement : null
  const category = editor?.dataset.category
  const origin = editor?.id === 'course-settings'
    ? lastCourseEditor?.settings ? lastCourseEditor : { settings: true }
    : category ? lastCourseEditor?.category === category ? lastCourseEditor : { category, selector: 'h3' } : null
  courseActionReturn = origin ? { ...origin, station: selected.id } : null
  byId('return-to-course-editor').textContent = origin?.settings
    ? '거리·순서 편집으로 돌아가기' : origin ? `${categoryLabels.get(category)} 편집으로 돌아가기` : '편집하던 곳으로 돌아가기'
  updateCourseContext()
  focusSection(byId(event.currentTarget.getAttribute('aria-controls')))
})
byId('return-to-course-editor').addEventListener('click', () => {
  const origin = courseActionReturn
  courseActionReturn = null
  byId('return-to-course-editor').hidden = true
  if (!origin || origin.station !== selected?.id) return
  const editor = origin.settings ? byId('course-settings')
    : byId('course').querySelector(`[data-category="${origin.category}"]`)
  let target = origin.settings ? origin.id ? byId(origin.id) : null : editor?.querySelector(origin.selector)
  // Resolve a fresh, visible control after saving/rerendering; never reopen a folded editor.
  const folded = target?.closest('details:not([open])')
  if (!target?.getClientRects().length || target.closest('[hidden]')
    || (folded && !folded.querySelector('summary')?.contains(target))) {
    target = editor?.querySelector(origin.settings ? 'summary' : 'h3')
  }
  if (target) {
    target.focus({ preventScroll: true })
    updateCourseContext()
    target.scrollIntoView({ block: 'center' })
  }
})

function showStorageRecovery(kind) {
  const recovery = byId('storage-recovery')
  recovery.hidden = false
  recovery.dataset.kind = kind
  const editedUnread = kind === 'read' && unreadDraftContext?.station === selected?.id && unreadDraftContext.edited
  const message = kind === 'read'
    ? editedUnread
      ? '읽지 못한 저장본 대신 현재 화면을 편집 중이에요. 아직 저장하지 않았어요. 저장본을 다시 열면 현재 편집을 대체해요. 먼저 복구용 링크로 보관하세요.'
      : '저장본을 읽지 못했어요. 기존 저장본을 바꾸지 않아요. 현재 화면을 보관한 뒤 다시 불러오세요.'
    : kind === 'metadata' ? '코스는 저장했지만 최근 저장 목록을 갱신하지 못했어요.'
      : '현재 코스를 저장하지 못했어요. 새로고침 전에 복구용 링크나 텍스트로 보관하세요.'
  const notice = byId('storage-recovery-message')
  if (notice.textContent !== message) notice.textContent = message
  byId('retry-course-storage').textContent = kind === 'read' ? editedUnread ? '현재 편집 대신 저장본 열기' : '저장본 다시 불러오기'
    : kind === 'metadata' ? '저장 목록 다시 갱신' : '현재 코스 저장 다시 시도'
  updateCourseContext()
}

function editedCourseIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(editedCoursesKey))
    if (Array.isArray(ids)) return [...new Set(ids.filter((id) => stations.has(id)))]
  } catch {
    // A failed read must never become an empty list in a later write.
    return null
  }
  return []
}

function savedPlaces(params) {
  const order = courseOrders.find((keys) => keys.join(',') === params.get('order')) ?? courseOrders[0]
  return order.map((key) => {
    const value = params.get(key)
    return readCustomPlace(value) ?? readPlaceIdentity(value, 160, 250)
  }).filter(Boolean)
}

function hasRepeatedPlaces(places) {
  return new Set(places.map(placeKey)).size < places.length
}

function visitCountText(places, placeLabel = '방문 계획', stepLabel = placeLabel) {
  return hasRepeatedPlaces(places)
    ? `${stepLabel} ${places.length}단계 · 같은 이름·주소 포함`
    : `${placeLabel} ${places.length}곳`
}

function renderSavedCourses() {
  const list = byId('saved-course-list')
  const ids = editedCourseIds()
  if (ids === null) return
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.stationId : null
  const items = ids.flatMap((id) => {
    const draft = readDraft(id)
    if (!draft) return []
    const station = stations.get(id)
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.stationId = id
    if (!viewingSharedCourse && station === selected) button.setAttribute('aria-current', 'true')
    const places = savedPlaces(new URLSearchParams(draft.course))
    const selectedPlaces = places.map(([name]) => name)
    button.textContent = `${stationMapQuery(station)} · ${visitCountText(places, '선택한 장소', '방문 계획')}`
    if (selectedPlaces.length) {
      const preview = document.createElement('span')
      preview.className = 'saved-course-preview'
      preview.textContent = selectedPlaces.join(' → ')
      button.append(preview)
    }
    button.addEventListener('click', () => {
      const url = new URL(location.href)
      url.search = new URLSearchParams({ course: station.id }).toString()
      url.hash = ''
      history.pushState(null, '', url)
      setCoursePage(true)
      selectStation(station, true)
    })
    item.append(button)
    return item
  })
  byId('saved-courses').hidden = !items.length
  byId('open-saved-courses').hidden = !items.length
  list.replaceChildren(...items)
  if (focusedId) {
    const restored = items.map((item) => item.firstElementChild).find((button) => button.dataset.stationId === focusedId)
    const fallback = items.length ? byId('saved-courses').querySelector('summary') : byId('station-query')
    const focusTarget = restored ?? fallback
    focusTarget.focus({ preventScroll: true })
  }
}

function readDraft(stationId = null) {
  draftReadFailed = false
  try {
    if (stationId) {
      const saved = localStorage.getItem(draftKey + ':' + stationId)
      if (saved !== null) return { station: stationId, course: saved }
    }
    const draft = JSON.parse(localStorage.getItem(draftKey))
    if (draft && (!stationId || stationId === draft.station) &&
        stations.has(draft.station) && typeof draft.course === 'string') return draft
  } catch {
    draftReadFailed = true
    showStorageRecovery('read')
  }
  return null
}

window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === editedCoursesKey || event.key === draftKey || event.key.startsWith(draftKey + ':')) {
    renderSavedCourses()
    if (drawResult && reveal.open && reveal.classList.contains('landed')) refreshDrawCourseNotice()
    if (viewingSharedCourse) refreshSharedSaveActions()
    else if (selected) {
      const latest = readDraft(selected.id)
      if (!draftReadFailed) byId('updated-course-actions').hidden = !draftSavePaused && (latest?.course ?? null) === openedDraft
      updateCourseContext()
    }
  }
})

const courseOrders = courseCategories.flatMap(([first]) => {
  const [second, third] = courseCategories.filter(([key]) => key !== first)
  return [[first, second[0], third[0]], [first, third[0], second[0]]]
})
const courseOrder = byId('course-order')
const courseRadius = byId('course-radius')
const categoryLabels = new Map(courseCategories.map(([key, label]) => [key, label]))
for (const order of courseOrders) {
  const option = document.createElement('option')
  option.value = order.join(',')
  option.textContent = order.map((key) => categoryLabels.get(key)).join(' → ')
  courseOrder.append(option)
}

function visitOrder() {
  return courseOrder.value.split(',')
}

const customPlaces = new Map()
// Unsubmitted fields belong only to this open course, never to its saved/shared data.
const customFormDrafts = new Map()
const preferredPlaces = new Map()
const unresolvedSharedPlaces = new Map()
const courseQueryKeys = ['order', 'radius', ...courseCategories.flatMap(([key]) => [key, `custom-${key}`, `preferred-${key}`])]

function courseParams({ includePreferences = true, preserveUnresolved = viewingSharedCourse } = {}) {
  const params = new URLSearchParams()
  if (courseOrder.selectedIndex > 0) params.set('order', courseOrder.value)
  if (courseRadius.value) params.set('radius', courseRadius.value)
  for (const [key] of courseCategories) {
    const custom = customPlaces.get(key)
    const selection = courseSelection.get(key)?.key
    if (custom && includePreferences) params.set('custom-' + key, custom)
    const preferred = preferredPlaces.get(key)
    if (preserveUnresolved && omittedStops.has(key) && unresolvedSharedPlaces.has(key)) {
      params.set('preferred-' + key, unresolvedSharedPlaces.get(key))
    } else if (includePreferences && preferred && preferred !== selection) {
      params.set('preferred-' + key, preferred)
    }
    if (omittedStops.has(key)) params.set(key, 'omit')
    else if (preserveUnresolved && unresolvedSharedPlaces.has(key)) params.set(key, unresolvedSharedPlaces.get(key))
    else if (selection) params.set(key, selection)
  }
  return params
}

let viewingSharedCourse = false
let openedSharedCourse = null
let openedDraft = null
let draftSavePaused = false

function saveDraft(station, edited = true, saveShared = false, replaceUpdated = false) {
  const course = courseParams({ preserveUnresolved: !saveShared && viewingSharedCourse })
  const url = new URL(location.href)
  if (url.searchParams.has('station')) {
    for (const key of courseQueryKeys) url.searchParams.delete(key)
    if (viewingSharedCourse) {
      for (const [key, value] of course) url.searchParams.set(key, value)
    } else {
      url.searchParams.delete('station')
    }
    if (url.href !== location.href) history.replaceState(history.state, '', url.href)
  }
  if (viewingSharedCourse && !saveShared) {
    refreshSharedSaveActions()
    return false
  }
  if (!saveShared && unreadDraftContext?.station === station.id) {
    if (edited) unreadDraftContext.edited = true
    showStorageRecovery('read')
    return false
  }
  const latestDraft = readDraft(station.id)
  if (draftReadFailed) return false
  // Once editing has paused, even an external revert needs an explicit choice.
  if (!saveShared && !replaceUpdated && (draftSavePaused || (latestDraft?.course ?? null) !== openedDraft)) {
    draftSavePaused = true
    byId('updated-course-actions').hidden = false
    updateCourseContext()
    return false
  }
  try {
    localStorage.getItem(editedCoursesKey)
  } catch {
    showStorageRecovery('read')
    return false
  }
  const serialized = course.toString()
  try {
    localStorage.setItem(draftKey + ':' + station.id, serialized)
  } catch {
    showStorageRecovery('write')
    return false
  }
  openedDraft = serialized
  draftSavePaused = false
  try {
    localStorage.setItem(draftKey, JSON.stringify({ station: station.id, course: serialized }))
    if (edited) {
      const previousIds = editedCourseIds()
      if (previousIds === null) throw new Error('Saved-course list could not be read')
      const ids = [station.id, ...previousIds.filter((id) => id !== station.id)]
      localStorage.setItem(editedCoursesKey, JSON.stringify(ids))
    }
    byId('storage-recovery').hidden = true
  } catch {
    // The per-station draft is committed; a recent-list failure must not be called data loss.
    showStorageRecovery('metadata')
  }
  byId('updated-course-actions').hidden = true
  if (edited && !saveShared) renderSavedCourses()
  updateCourseContext()
  return true
}

function resumeCurrentCourse(station, centerOnMap = false) {
  if (station !== selected) return false
  if (byId('result').hidden && viewingSharedCourse) {
    const url = new URL(recoveryCourseUrl())
    if (!byId('result').classList.contains('course-page')) url.searchParams.delete('view')
    history.replaceState({ ...history.state,
      sharedCourseOrigin: { station: station.id, course: openedSharedCourse } }, '', url)
  }
  byId('result').hidden = false
  setTabTitle(stationDisplayName(station))
  if (centerOnMap) {
    centerStation(station)
    drawMap()
  }
  focusSection(byId('station-name'))
  return true
}

function selectStation(station, centerOnMap = false, scroll = true, sharedCourse = null, useNearbyDefaults = false, loadedDraft = undefined, preserveCustomInput = false) {
  if (drawing) return
  if (!preserveCustomInput) customFormDrafts.clear()
  lastCourseEditor = null
  courseActionReturn = null
  byId('return-to-course-editor').hidden = true
  byId('storage-recovery').hidden = true
  courseEditTarget = null
  courseEditContext.remove()
  unreadDraftContext = null
  draftSavePaused = false
  if (selected && selected !== station) markers.get(selected.id).marker.removeAttribute('aria-current')
  selected = station
  markers.get(station.id).marker.setAttribute('aria-current', 'true')
  byId('course-walk').open = false
  courseMapDisclosure.open = !byId('result').classList.contains('course-page')
  viewingSharedCourse = Boolean(sharedCourse)
  openedSharedCourse = null
  for (const button of byId('saved-course-list').querySelectorAll('button')) {
    if (!sharedCourse && button.dataset.stationId === station.id) button.setAttribute('aria-current', 'true')
    else button.removeAttribute('aria-current')
  }
  byId('invalid-course-link').hidden = true
  byId('course-tools').open = false
  byId('course-settings').open = false
  const draft = loadedDraft === undefined ? readDraft(station.id) : loadedDraft
  if (draftReadFailed && !sharedCourse) unreadDraftContext = { station: station.id, edited: false }
  openedDraft = draft?.course ?? null
  byId('updated-course-actions').hidden = true
  byId('shared-course-actions').hidden = !sharedCourse
  byId('center-station').hidden = false
  if (previewLine !== previewFor(station)) refreshFilters()
  else refreshDrawPool()
  clearShareFeedback()
  const heading = byId('station-name')
  heading.textContent = stationDisplayName(station)
  byId('center-station').setAttribute('aria-label', `코스 역 ${heading.textContent}을 노선도 가운데에 표시`)
  setTabTitle(heading.textContent)
  byId('station-lines').replaceChildren(...station.lines.map((id) => {
    const line = lines.get(id)
    const tag = document.createElement('span')
    tag.textContent = line.name
    tag.style.setProperty('--line', line.color)
    return tag
  }))
  const queryPrefix = stationMapQuery(station)
  byId('place-links').replaceChildren(mapProviderLinks(queryPrefix + ' 역 위치', { query: queryPrefix }, '역 위치'), stationDirectionsLink(station))
  if (station.lines.includes('자기부상철도')) byId('place-links').append(maglevGuideLink())
  const defaultCourse = useNearbyDefaults ? nearbyCourseParams(station) : null
  // An unreadable index must not replace an available draft with nearby defaults.
  const savedCourse = draft && (!defaultCourse || editedCourseIds()?.includes(station.id) !== false)
    ? new URLSearchParams(draft.course)
    : null
  renderCourse(station, queryPrefix, sharedCourse ?? savedCourse ?? defaultCourse)
  if (viewingSharedCourse) {
    const origin = history.state?.sharedCourseOrigin
    openedSharedCourse = origin?.station === station.id && typeof origin.course === 'string'
      ? origin.course : courseParams().toString()
    history.replaceState({ ...history.state, sharedCourseOrigin: { station: station.id, course: openedSharedCourse } }, '', location.href)
    refreshSharedSaveActions()
  }
  if (!sharedCourse) saveDraft(station, false)
  byId('result').hidden = false
  if (centerOnMap) {
    centerStation(station)
    if (scroll) heading.focus({ preventScroll: true })
  }
  if (scroll) byId('result').scrollIntoView({ block: 'start' })
  drawMap()
}

function centerStation(station) {
  controls.x = station.x
  controls.y = station.y
  controls.scale = Math.max(controls.scale, Math.min(9, fitScale * 3))
  fitted = false
}

function stationDisplayName(station) {
  return station.name.endsWith('역') ? station.name : station.name + '역'
}

function setTabTitle(label) {
  document.title = label ? `${label} · ${appTitle}` : appTitle
}

function stationMapQuery(station) {
  return stationDisplayName(station) + ' ' + lines.get(station.lines[0]).name
}

function stationDirectionsLink(station) {
  return directionsLink('public', '대중교통 길찾기 (앱) ↗', {
    ...station, name: stationMapQuery(station),
  })
}

function directionsLink(mode, label, destination, start = null) {
  const params = new URLSearchParams({
    dlat: destination.lat,
    dlng: destination.lon,
    dname: destination.name,
    appname: location.origin + location.pathname,
  })
  if (start) {
    params.set('slat', start.lat)
    params.set('slng', start.lon)
    params.set('sname', start.name)
  }
  const link = document.createElement('a')
  link.textContent = label
  link.href = `nmap://route/${mode}?` + params
  return link
}

function naverSearchUrl(query) {
  return 'https://map.naver.com/p/search/' + encodeURIComponent(query.toWellFormed())
}

function externalLink(label, url) {
  const link = document.createElement('a')
  link.textContent = label
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  return link
}

function naverPlaceUrl(placeId) {
  return 'https://map.naver.com/p/entry/place/' + placeId
}

function mapProviderLinks(label, { query, placeId, kakaoPlaceId }, caption = '') {
  const group = document.createElement('span')
  group.className = 'map-links'
  if (caption) {
    const title = document.createElement('span')
    title.textContent = caption
    group.append(title)
  }
  const encoded = encodeURIComponent(query.toWellFormed())
  for (const [provider, iconFile, url] of [
    ['네이버 지도', 'naver-map.png', placeId ? naverPlaceUrl(placeId) : naverSearchUrl(query)],
    ['카카오맵', 'kakao-map.png', kakaoPlaceId ? 'https://map.kakao.com/link/map/' + kakaoPlaceId : 'https://map.kakao.com/link/search/' + encoded],
    ['Google 지도', 'google-maps.jpg', 'https://www.google.com/maps/search/?api=1&query=' + encoded],
  ]) {
    const link = externalLink(provider, url)
    link.setAttribute('aria-label', label + ' ' + provider + '에서 보기')
    const icon = document.createElement('img')
    icon.src = './assets/map-icons/' + iconFile
    icon.alt = ''
    icon.width = icon.height = 24
    link.prepend(icon)
    group.append(link)
  }
  return group
}

function maglevGuideLink() {
  return externalLink('자기부상열차 운행 안내 ↗', maglevGuideUrl)
}

function placeKey([name, address]) {
  return JSON.stringify([name, address])
}

const venuePhotos = new Map(placePhotos.map((photo) => [placeKey([photo.name, photo.address]), photo]))
// Kakao's name + address search misses this park even with its listed lot number (328).
const kakaoPlaceIds = new Map([
  [placeKey(['랜드마크시티 3호 근린공원', '인천광역시 연수구 송도동 326']), '1783097407'],
])

function showCourseCardPhoto(art, candidate) {
  art.replaceChildren()
  if (!byId('result').classList.contains('course-page')) return
  const photo = venuePhotos.get(placeKey(candidate))
  if (!photo) return
  const image = document.createElement('img')
  image.src = './assets/place-photos/' + photo.image
  image.alt = photo.name + ' 사진'
  image.loading = 'lazy'
  image.decoding = 'async'
  const credit = externalLink('사진 출처 · 네이버 지도 ↗', naverPlaceUrl(photo.placeId))
  credit.setAttribute('aria-label', photo.name + ' 사진 출처 · 네이버 지도')
  image.addEventListener('error', () => {
    image.remove()
    credit.remove()
  }, { once: true })
  art.append(image, credit)
}

function candidateMapTarget(candidate, stationQuery) {
  const [name, address, , , , , mapSearch] = candidate
  // A trail's named starting point can differ from the photographed venue.
  if (mapSearch) return { query: mapSearch }
  const key = placeKey(candidate)
  return {
    query: name + ' ' + (address || stationQuery),
    placeId: venuePhotos.get(key)?.placeId,
    kakaoPlaceId: kakaoPlaceIds.get(key),
  }
}

function straightDistance(meters, prefix = '직선') {
  const distance = meters < 10 ? '10m 미만' : `약 ${(Math.round(meters / 10) * 10).toLocaleString('ko-KR')}m`
  return prefix ? `${prefix} ${distance}` : distance
}

function outsideRadiusDistance(meters, radius) {
  if (Math.round(meters / 10) * 10 <= Number(radius)) return `직선 ${meters}m`
  return straightDistance(meters)
}

function readPlaceIdentity(value, nameLimit, addressLimit) {
  if (!value || value.length > 1500) return null
  try {
    const identity = JSON.parse(value)
    if (!Array.isArray(identity) || identity.length !== 2) return null
    const [name, address] = identity
    if (typeof name === 'string' && name.trim() && name.length <= nameLimit &&
        typeof address === 'string' && address.length <= addressLimit) {
      return [name.trim().toWellFormed(), address.trim().toWellFormed()]
    }
  } catch {
    // Invalid shared values fall back to the station candidates.
  }
  return null
}

function readCustomPlace(value) {
  if (!value?.startsWith('custom:') || value.length > 1000) return null
  const identity = readPlaceIdentity(value.slice(7), 80, 120)
  return identity ? [...identity, '직접 추가한 장소'] : null
}

function renderCourse(station, queryPrefix, sharedCourse) {
  const returnCategory = courseActionReturn?.station === station.id ? courseActionReturn.category : null
  const returnDisclosures = returnCategory ? ['.custom-place', '.candidate-picker'].flatMap((selector) => {
    const details = byId('course').querySelector(`[data-category="${returnCategory}"] ${selector}`)
    return details ? [[selector, details.open]] : []
  }) : []
  for (const [key, draft] of customFormDrafts) {
    const entry = byId('course').querySelector(`[data-category="${key}"] .custom-place`)
    if (entry) draft.open = entry.open
  }
  courseSelection.clear()
  customPlaces.clear()
  preferredPlaces.clear()
  unresolvedSharedPlaces.clear()
  omittedStops.clear()
  omissionSetters.clear()
  const radius = sharedCourse?.get('radius')
  courseRadius.value = [...courseRadius.options].some((option) => option.value === radius) ? radius : ''
  const order = sharedCourse?.get('order')
  courseOrder.value = courseOrders.some((option) => option.join(',') === order)
    ? order
    : courseOrders[0].join(',')
  const candidateCounts = []
  let unmeasuredCount = 0
  let transitCandidateCount = 0
  let outsideRadiusCount = 0
  byId('course').replaceChildren(...courseCategories.map(([key, category, query]) => {
    const item = document.createElement('section')
    item.className = 'course-stop'
    item.dataset.category = key
    const art = document.createElement('div')
    art.className = 'course-card-art'
    const number = document.createElement('span')
    number.className = 'course-card-step'
    number.setAttribute('aria-hidden', 'true')
    const title = document.createElement('h3')
    function changeRadius(value, showCandidates = false) {
      const previousRadius = Number(courseRadius.value)
      courseRadius.value = value
      courseRadius.dispatchEvent(new Event('change'))
      const card = byId('course').querySelector(`[data-category="${key}"]`)
      const picker = showCandidates ? card.querySelector('.candidate-picker') : null
      if (picker) {
        for (const option of picker.querySelectorAll('button[data-distance]')) {
          if (Number(option.dataset.distance) <= previousRadius) continue
          const added = document.createElement('span')
          added.className = 'candidate-source'
          added.textContent = '거리 확대 후 추가된 후보'
          option.append(added)
        }
        openCandidatePicker(picker)
        if (!picker.querySelector('dialog')) focusSection(picker.querySelector('summary'))
      } else {
        focusSection(card.querySelector('h3'))
      }
    }
    function radiusIncluding(meters) {
      return [...courseRadius.options].find((option) => option.value && Number(option.value) >= meters)
    }
    function radiusLabel(option) {
      return option.textContent.replace(/^직선 | 이내$/g, '')
    }
    title.textContent = category
    title.tabIndex = -1
    const content = document.createElement('div')
    content.setAttribute('aria-live', 'polite')
    const actions = document.createElement('div')
    actions.className = 'course-actions'
    const sharedValue = sharedCourse?.get(key)
    const sharedCustom = readCustomPlace(sharedValue)
    const sharedPlace = sharedCustom ? 'custom:' + placeKey(sharedCustom) : sharedValue
    const preferredValue = sharedCourse?.get('preferred-' + key) ?? sharedPlace
    const preferredCustom = readCustomPlace(preferredValue)
    const preferred = preferredCustom ? 'custom:' + placeKey(preferredCustom) : preferredValue
    const custom = readCustomPlace(sharedCourse?.get('custom-' + key)) ?? sharedCustom
    if (custom) customPlaces.set(key, 'custom:' + placeKey(custom))
    const allCandidates = courseCandidates(station, key)
    const candidateToken = (candidate) => (candidate === custom ? 'custom:' : '') + placeKey(candidate)
    if ([...allCandidates, ...(custom ? [custom] : [])].some((candidate) => candidateToken(candidate) === preferred)) {
      preferredPlaces.set(key, preferred)
    }
    const originalPlace = sharedPlace === 'omit' ? preferred : sharedPlace
    const sharedPlaceMissing = viewingSharedCourse && originalPlace
      && ![...allCandidates, ...(custom ? [custom] : [])].some((candidate) => candidateToken(candidate) === originalPlace)
    if (sharedPlaceMissing) unresolvedSharedPlaces.set(key, originalPlace)
    const defaults = courseRadius.value ? allCandidates.filter(([, , , meters]) =>
      meters === undefined || meters <= Number(courseRadius.value)) : allCandidates
    const candidates = custom ? [...defaults, custom] : defaults
    outsideRadiusCount += allCandidates.length - defaults.length
    const preferredOutsideRadius = allCandidates.find((candidate) =>
      candidateToken(candidate) === preferred && !defaults.includes(candidate))
    const preferenceNotice = document.createElement('p')
    preferenceNotice.className = 'place-source course-preference'
    if (preferredOutsideRadius) {
      const [name, , , meters] = preferredOutsideRadius
      preferenceNotice.textContent = `이전에 고른 장소는 거리 조건 밖에 있어요. ${name}까지 ${outsideRadiusDistance(meters, radius)}예요. 조건을 넓히면 다시 선택돼요.`
    }
    candidateCounts.push({ label: category, count: candidates.length })
    transitCandidateCount += candidates.filter((candidate) => candidate[8] === 'transit').length
    unmeasuredCount += candidates.filter(([, , , meters, , , , , access]) =>
      meters === undefined && access !== 'transit').length
    const customEntry = document.createElement('details')
    customEntry.className = 'custom-place'
    const addLabel = document.createElement('summary')
    addLabel.textContent = custom ? '직접 추가한 장소 수정' : '직접 추가'
    addLabel.setAttribute('aria-label', category + ' ' + addLabel.textContent)
    const form = document.createElement('form')
    const placeName = document.createElement('input')
    placeName.placeholder = '장소 이름'
    placeName.setAttribute('aria-label', category + ' 장소 이름')
    placeName.maxLength = 80
    placeName.required = true
    const address = document.createElement('input')
    address.placeholder = '주소 또는 동네 (선택)'
    address.setAttribute('aria-label', category + ' 장소 주소')
    const addressHint = document.createElement('small')
    addressHint.id = 'place-address-hint-' + key
    addressHint.textContent = '주소를 비우면 지도에서 장소 이름과 역 이름으로 검색해요.'
    address.setAttribute('aria-describedby', addressHint.id)
    address.maxLength = 120
    form.addEventListener('input', () => placeName.setCustomValidity(''))
    const submit = document.createElement('button')
    submit.type = 'submit'
    submit.textContent = '코스에 넣기'
    const draftHint = document.createElement('small')
    draftHint.id = 'place-draft-hint-' + key
    draftHint.textContent = '코스에 넣기 전 입력은 이 화면에서만 임시 유지돼요. 저장·공유에는 포함되지 않아요.'
    form.setAttribute('aria-describedby', draftHint.id)
    const discardInput = document.createElement('button')
    discardInput.type = 'button'
    discardInput.textContent = '입력 되돌리기'
    discardInput.setAttribute('aria-label', category + ' 미제출 입력 되돌리기')
    function rememberInput() {
      const changed = placeName.value !== (custom?.[0] ?? '') || address.value !== (custom?.[1] ?? '')
      if (changed) customFormDrafts.set(key, { name: placeName.value, address: address.value, open: customEntry.open })
      else customFormDrafts.delete(key)
      discardInput.hidden = !changed
      updateCourseContext()
    }
    form.addEventListener('input', rememberInput)
    discardInput.addEventListener('click', () => {
      placeName.value = custom?.[0] ?? ''
      address.value = custom?.[1] ?? ''
      placeName.setCustomValidity('')
      rememberInput()
      placeName.focus({ preventScroll: true })
    })
    function applyCustomChange(params) {
      customFormDrafts.delete(key)
      renderCourse(station, queryPrefix, params)
      clearShareFeedback()
      saveDraft(station)
      byId('course').querySelector(`[data-category="${key}"] .custom-place summary`).focus()
    }
    form.append(placeName, address, addressHint, draftHint, submit, discardInput)
    if (custom) {
      placeName.value = custom[0]
      address.value = custom[1]
      submit.textContent = '수정해서 코스에 넣기'
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = '직접 추가한 장소 삭제'
      remove.addEventListener('click', () => {
        const params = courseParams()
        params.delete('custom-' + key)
        if (params.get('preferred-' + key)?.startsWith('custom:')) params.delete('preferred-' + key)
        if (params.get(key)?.startsWith('custom:')) params.delete(key)
        applyCustomChange(params)
      })
      form.append(remove)
    }
    const pendingInput = customFormDrafts.get(key)
    discardInput.hidden = !pendingInput
    if (pendingInput) {
      placeName.value = pendingInput.name
      address.value = pendingInput.address
      customEntry.open = pendingInput.open
    }
    customEntry.append(addLabel, form)
    addLabel.addEventListener('click', (event) => {
      if (customEntry.open) return
      event.preventDefault()
      customEntry.open = true
      focusSection(placeName)
    })
    customEntry.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) {
        event.preventDefault()
        return
      }
      if (event.key !== 'Escape' || !customEntry.open || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      customEntry.open = false
      addLabel.focus()
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const name = placeName.value.trim()
      if (!name) {
        placeName.setCustomValidity('장소 이름을 입력해 주세요.')
        placeName.reportValidity()
        return
      }
      const details = [name, address.value.trim()]
      const identity = placeKey(details)
      const existing = allCandidates.find((candidate) => placeKey(candidate) === identity)
      if (existing) {
        const message = defaults.includes(existing)
          ? '같은 이름과 주소의 후보가 이미 있어요.'
          : `같은 장소가 거리 조건 밖에 있어요 (역에서 ${outsideRadiusDistance(existing[3], radius)}). 조건을 넓히면 선택할 수 있어요.`
        placeName.setCustomValidity(message)
        placeName.reportValidity()
        return
      }
      const params = courseParams()
      const token = 'custom:' + identity
      params.set('custom-' + key, token)
      params.set(key, token)
      params.delete('preferred-' + key)
      applyCustomChange(params)
    })
    let restorePlace = () => {}
    let closeCandidates = () => {}
    let candidatePicker = null
    let placeMapActions = null
    const sharedReplacement = document.createElement('span')
    if (!candidates.length) {
      const filteredOut = allCandidates.length > 0 && Boolean(courseRadius.value)
      const nearest = filteredOut ? Math.min(...allCandidates.map(([, , , meters]) => meters)) : null
      const emptyMessage = document.createElement('p')
      emptyMessage.textContent = filteredOut
        ? `선택한 직선거리 조건에 맞는 후보가 없어요. 가장 가까운 후보는 역에서 ${outsideRadiusDistance(nearest, radius)}예요. 거리 조건을 해제하면 ${allCandidates.length}곳을 볼 수 있어요.`
        : '등록된 후보가 없어요. 지도에서 찾거나 장소를 직접 추가할 수 있어요.'
      content.append(emptyMessage)
      if (filteredOut) {
        const wider = radiusIncluding(nearest)
        const choices = [['', '코스 거리 조건 해제', allCandidates.length]]
        if (wider) {
          const widerCount = allCandidates.filter(([, , , meters]) => meters <= Number(wider.value)).length
          choices.unshift([wider.value, `코스 거리 ${radiusLabel(wider)}로 넓히기`, widerCount])
        }
        for (const [value, label, count] of choices) {
          const changeDistance = document.createElement('button')
          changeDistance.type = 'button'
          changeDistance.textContent = `${label} · ${category} 후보 ${count}곳`
          changeDistance.addEventListener('click', () => changeRadius(value))
          actions.append(changeDistance)
        }
      }
      actions.append(mapProviderLinks(category + ' 검색', { query: queryPrefix + ' ' + query }, category + ' 검색'))
    } else {
      const name = document.createElement('strong')
      const detail = document.createElement('p')
      const addressLine = document.createElement('p')
      addressLine.className = 'place-address'
      const source = document.createElement('p')
      source.className = 'place-source'
      placeMapActions = document.createElement('div')
      placeMapActions.className = 'course-actions course-place-map'
      const guide = document.createElement('a')
      guide.textContent = '공식 방문 안내 ↗'
      guide.target = '_blank'
      guide.rel = 'noopener noreferrer'
      const isCurated = Boolean(places[station.id]?.[key])
      let index = Math.max(0, candidates.findIndex((candidate) => candidateToken(candidate) === preferred))
      function candidateSource(candidate) {
        if (candidate === custom) return '직접 추가'
        if (isCurated) return '직접 선정한 추천'
        if (key !== 'activity') return `소상공인시장진흥공단 상가정보 · ${shopSourceMonth}`
        return parks[station.id]?.includes(candidate) ? '전국도시공원정보' : '전국전통시장정보'
      }
      function showPlace() {
        const [place, address, description, meters, lat, lon, mapSearch, guideUrl, access] = candidates[index]
        const token = candidateToken(candidates[index])
        if (!preferredPlaces.has(key)) preferredPlaces.set(key, token)
        const target = candidateMapTarget(candidates[index], queryPrefix)
        courseSelection.set(key, {
          key: token, name: place, category, address, description, meters, lat, lon, mapSearch, guideUrl, access,
          ...target,
        })
        clearShareFeedback()
        name.textContent = place
        if (sharedPlaceMissing) sharedReplacement.textContent = ` 현재 후보는 ‘${place}’입니다.`
        placeMapActions.replaceChildren(mapProviderLinks(place + (mapSearch ? ' 출발점' : ''), target, mapSearch ? '출발점 지도' : ''))
        const distance = meters === undefined ? '거리 미확인' : '역에서 ' + straightDistance(meters)
        detail.textContent = `${description} · ${access === 'transit' ? '대중교통 이동' : distance}`
        if (meters === undefined && access !== 'transit' && courseRadius.value) {
          detail.textContent += ` · ${radiusLabel(courseRadius.selectedOptions[0])} 이내 여부 미확인`
        }
        addressLine.textContent = address
        addressLine.hidden = !address
        const candidate = candidates[index]
        showCourseCardPhoto(art, candidate)
        title.textContent = candidate === custom || isCurated ? category : category + ' · 가까운 후보'
        source.hidden = candidate === custom
        source.textContent = candidateSource(candidate)
        guide.hidden = !guideUrl
        if (guideUrl) {
          guide.href = guideUrl
          guide.setAttribute('aria-label', place + ' 공식 방문 안내')
        } else {
          guide.removeAttribute('href')
          guide.removeAttribute('aria-label')
        }
      }
      content.append(name, detail, addressLine, source)
      const hiddenCandidates = allCandidates.length - defaults.length
      if (hiddenCandidates) {
        const filteredNote = document.createElement('p')
        filteredNote.className = 'place-source'
        filteredNote.textContent = `거리 조건 밖 ${category} 후보 ${hiddenCandidates}곳`
        content.append(filteredNote)
        if (!preferredOutsideRadius) {
          const nextDistance = Math.min(...allCandidates.filter((candidate) => !defaults.includes(candidate)).map((candidate) => candidate[3]))
          const wider = radiusIncluding(nextDistance)
          const showMore = document.createElement('button')
          showMore.type = 'button'
          const additionalCount = wider
            ? allCandidates.filter(([, , , meters]) => meters > Number(courseRadius.value) && meters <= Number(wider.value)).length
            : hiddenCandidates
          const label = wider ? `코스 거리 ${radiusLabel(wider)}로 넓히기` : '코스 거리 조건 해제'
          showMore.textContent = `${label} · ${category} 후보 ${additionalCount}곳 더 보기`
          showMore.addEventListener('click', () => changeRadius(wider?.value ?? '', true))
          actions.append(showMore)
        }
      }
      actions.append(guide)
      if (candidates.length > 1) {
        const picker = document.createElement('details')
        picker.className = 'candidate-picker'
        const summary = document.createElement('summary')
        summary.textContent = `장소 바꾸기 · ${candidates.length}곳`
        summary.setAttribute('aria-label', category + ' 후보 비교')
        const keyboardHint = document.createElement('p')
        keyboardHint.className = 'candidate-keyboard-hint'
        keyboardHint.id = `candidate-keyboard-hint-${key}`
        keyboardHint.textContent = '방향키로 이동하고 Enter로 선택할 수 있어요.'
        summary.setAttribute('aria-describedby', keyboardHint.id)
        const comparison = byId('result').classList.contains('course-page') ? document.createElement('dialog') : null
        if (comparison) {
          comparison.className = 'candidate-comparison'
          comparison.setAttribute('aria-label', category + ' 장소 비교')
          keyboardHint.textContent = '옆으로 넘겨 비교해요. 방향키로 이동하고 Enter로 선택할 수 있어요.'
        }
        const options = document.createElement('ul')
        const sources = new Set(candidates.map(candidateSource))
        const sharedSource = sources.size === 1 ? [...sources][0] : null
        const photoSources = document.createElement('p')
        photoSources.className = 'candidate-photo-sources'
        photoSources.append('사진 출처 · 네이버 지도: ')
        const buttons = candidates.map((candidate, candidateIndex) => {
          const [label, address, description, meters, , , mapSearch, , access] = candidate
          const row = document.createElement('li')
          row.dataset.candidateIndex = candidateIndex
          const option = document.createElement('button')
          option.type = 'button'
          const copy = document.createElement('span')
          copy.className = 'candidate-copy'
          if (Number.isFinite(meters)) option.dataset.distance = meters
          const name = document.createElement('strong')
          name.textContent = label
          const meta = document.createElement('span')
          meta.className = 'candidate-meta'
          const origin = document.createElement('span')
          origin.className = 'candidate-source'
          origin.textContent = candidateSource(candidate)
          const distance = access === 'transit' ? '대중교통 이동'
            : meters === undefined ? '거리 미확인' : straightDistance(meters)
          const media = comparison ? document.createElement('span') : null
          if (media) {
            const state = document.createElement('span')
            state.className = 'candidate-state'
            state.textContent = candidateIndex === index ? '현재 선택' : '대안'
            media.className = 'comparison-media'
            media.textContent = '등록된 사진 없음'
            option.append(state, media)
          }
          meta.textContent = [distance, address].filter(Boolean).join(' · ')
          copy.append(name)
          if (comparison || (candidate !== custom && description)) {
            const details = document.createElement('span')
            details.className = 'candidate-description'
            details.textContent = candidate === custom ? '직접 추가한 장소' : description || '설명 정보 없음'
            copy.append(details)
          }
          if (comparison) {
            meta.className = 'candidate-distance'
            meta.textContent = distance + (meters === undefined && access !== 'transit' && courseRadius.value ? ' · ' + radiusLabel(courseRadius.selectedOptions[0]) + ' 이내 여부 미확인' : '')
            const location = document.createElement('span')
            location.className = 'candidate-address'
            location.textContent = address || '주소 정보 없음'
            if (!sharedSource) location.append(document.createElement('br'), origin)
            copy.append(meta, location)
          } else copy.append(meta)
          if (!sharedSource && !comparison) copy.append(origin)
          const photo = byId('result').classList.contains('course-page') && venuePhotos.get(placeKey(candidate))
          if (photo) {
            const image = document.createElement('img')
            image.className = 'candidate-photo'
            image.src = './assets/place-photos/' + photo.image
            image.alt = ''
            image.width = 80
            image.height = 80
            image.loading = 'lazy'
            image.decoding = 'async'
            image.addEventListener('load', () => {
              const focusedCard = document.activeElement.closest('.course-stop')
              if (picker.open && option.getAttribute('aria-pressed') === 'true' && focusedCard && focusedCard !== item) {
                picker.dataset.deferPhotoFold = 'true'
              }
              image.dataset.ready = 'true'
            }, { once: true })
            const credit = externalLink(label + ' ↗', naverPlaceUrl(photo.placeId))
            credit.setAttribute('aria-label', label + ' 사진 출처 · 네이버 지도')
            photoSources.append(credit)
            image.addEventListener('error', () => {
              image.remove()
              if (media) media.textContent = '사진을 불러오지 못했어요'
              option.classList.remove('candidate-with-photo')
              credit.remove()
              if (!photoSources.querySelector('a')) photoSources.remove()
            }, { once: true })
            option.classList.add('candidate-with-photo')
            if (media) { media.textContent = '사진 준비 중'; media.append(image) }
            else option.append(image)
          }
          option.append(copy)
          if (comparison) {
            const confirm = document.createElement('span')
            confirm.className = 'candidate-confirm'
            confirm.textContent = candidateIndex === index ? '선택 유지' : '이 장소로 바꾸기'
            option.append(confirm)
          }
          option.addEventListener('keydown', (event) => {
            if (!['ArrowUp', 'ArrowDown', ...(comparison ? ['ArrowLeft', 'ArrowRight'] : [])].includes(event.key)) return
            event.preventDefault()
            const ordered = [...options.querySelectorAll('li > button')]
            const step = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1
            ordered[(ordered.indexOf(option) + step + ordered.length) % ordered.length].focus()
          })
          option.addEventListener('click', () => {
            const fromOverview = picker.dataset.fromOverview === 'true'
            closeCandidates()
            chooseCandidate(candidateIndex)
            const overviewButton = fromOverview && byId('course-overview').querySelector(`[data-change-category="${key}"]`)
            if (overviewButton) focusSection(overviewButton)
            else if (summary.isConnected) summary.focus()
          })
          const mapLabel = [label, mapSearch ? '출발점' : address].filter(Boolean).join(' · ')
          row.append(option, mapProviderLinks(mapLabel + ' ·', candidateMapTarget(candidate, queryPrefix), mapSearch ? '출발점 지도' : ''))
          options.append(row)
          return option
        })
        function chooseCandidate(candidateIndex) {
          const previousPlace = courseSelection.get(key)?.key
          const resolvingSharedPlace = unresolvedSharedPlaces.delete(key)
          preferenceNotice.remove()
          index = candidateIndex
          preferredPlaces.set(key, candidateToken(candidates[index]))
          showPlace()
          if (!backToMap.hidden && courseSelection.get(key)?.key !== previousPlace) {
            backToMap.dataset.changed = 'true'
            backToMap.textContent = hasCoordinates(courseSelection.get(key))
              ? '바꾼 장소 지도에서 확인' : '지도 미표시 이유 확인'
          }
          renderSharedCourseChanges()
          buttons.forEach((button, i) => {
            button.setAttribute('aria-pressed', String(i === index))
            if (comparison) {
              button.querySelector('.candidate-state').textContent = i === index ? '현재 선택' : '대안'
              button.querySelector('.candidate-confirm').textContent = i === index ? '선택 유지' : '이 장소로 바꾸기'
            }
          })
          renderCourseMap(station)
          saveDraft(station)
          if (resolvingSharedPlace) {
            renderCourse(station, queryPrefix, courseParams())
            byId('course').querySelector(`[data-category="${key}"] h3`).focus()
          }
        }
        buttons[index].setAttribute('aria-pressed', 'true')
        summary.addEventListener('click', (event) => {
          if (comparison) {
            event.preventDefault()
            openCandidatePicker(picker)
            return
          }
          if (event.detail !== 0 || picker.open) return
          event.preventDefault()
          picker.open = true
          buttons[index].focus()
        })
        closeCandidates = () => {
          if (comparison?.open) comparison.close()
          picker.open = false
          delete picker.dataset.fromOverview
        }
        picker.addEventListener('toggle', () => {
          if (picker.open && comparison && !comparison.open) openCandidatePicker(picker)
          if (!picker.open) {
            delete picker.dataset.fromOverview
            delete picker.dataset.deferPhotoFold
          }
        })
        picker.addEventListener('keydown', (event) => {
          if (event.key !== 'Escape' || !picker.open || event.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          const overviewButton = picker.dataset.fromOverview === 'true'
            && byId('course-overview').querySelector(`[data-change-category="${key}"]`)
          closeCandidates()
          if (overviewButton) overviewButton.focus()
          else summary.focus()
        })
        picker.append(summary)
        const comparisonBody = comparison ?? picker
        if (comparison) {
          const header = document.createElement('div')
          header.className = 'comparison-header'
          const heading = document.createElement('h2')
          heading.textContent = category + ' · 장소 비교'
          const close = document.createElement('button')
          close.type = 'button'
          close.textContent = '비교 닫기'
          close.setAttribute('aria-label', category + ' 비교 닫기')
          close.addEventListener('click', () => {
            const target = picker.dataset.fromOverview === 'true' && byId('course-overview').querySelector(`[data-change-category="${key}"]`)
            closeCandidates()
            ;(target || summary).focus()
          })
          header.append(heading, close)
          comparison.append(header)
          comparison.addEventListener('close', () => { if (!comparison.open) picker.open = false })
          picker.append(comparison)
        }
        comparisonBody.append(keyboardHint, options)
        if (sharedSource) {
          const source = document.createElement('p')
          source.className = 'candidate-source candidate-shared-source'
          source.textContent = sharedSource
          comparisonBody.append(source)
        }
        if (photoSources.querySelector('a')) comparisonBody.append(photoSources)
        if (byId('result').classList.contains('course-page')) candidatePicker = picker
        else actions.append(picker)
      }
      restorePlace = showPlace
    }
    if (preferredOutsideRadius) {
      if (candidates.length) {
        const restore = document.createElement('button')
        restore.type = 'button'
        const wider = radiusIncluding(preferredOutsideRadius[3])
        restore.textContent = wider
          ? `코스 거리 ${radiusLabel(wider)}로 넓혀 이전 장소 선택`
          : '코스 거리 조건을 해제해 이전 장소 선택'
        restore.addEventListener('click', () => changeRadius(wider?.value ?? ''))
        preferenceNotice.append(' ', restore)
      }
      if (candidates.length === 1) {
        const keepCurrent = document.createElement('button')
        keepCurrent.type = 'button'
        keepCurrent.textContent = '현재 장소로 선택'
        keepCurrent.setAttribute('aria-label', candidates[0][0] + ' 현재 장소로 선택')
        keepCurrent.addEventListener('click', () => {
          const params = courseParams()
          params.set(key, candidateToken(candidates[0]))
          params.delete('preferred-' + key)
          renderCourse(station, queryPrefix, params)
          clearShareFeedback()
          saveDraft(station)
          focusSection(byId('course').querySelector(`[data-category="${key}"] h3`))
        })
        preferenceNotice.append(' ', keepCurrent)
      }
      content.append(preferenceNotice)
    }
    if (sharedPlaceMissing) {
      const identity = readPlaceIdentity(originalPlace, 160, 250)
      const missingPlace = document.createElement('p')
      missingPlace.className = 'place-source'
      missingPlace.id = `shared-missing-place-${key}`
      title.setAttribute('aria-describedby', missingPlace.id)
      missingPlace.textContent = candidates.length
        ? '공유 링크의 장소가 현재 후보 목록에 없어 다른 후보를 표시했어요.'
        : '공유 링크의 장소가 현재 후보 목록에 없어요.'
      if (identity) {
        const [originalName, originalAddress] = identity
        missingPlace.textContent += ` 원래 장소 이름은 ‘${originalName}’입니다.`
        if (originalAddress) missingPlace.textContent += ` 주소는 ‘${originalAddress}’입니다.`
      }
      if (candidates.length) missingPlace.append(sharedReplacement)
      content.append(missingPlace)
      if (identity) {
        const [name, originalAddress] = identity
        actions.append(mapProviderLinks('원래 장소 검색 · ' + name, candidateMapTarget(identity, queryPrefix), '원래 장소 검색'))
        if (!custom && name.length <= placeName.maxLength && originalAddress.length <= address.maxLength) {
          const restoreOriginal = document.createElement('button')
          restoreOriginal.type = 'button'
          restoreOriginal.textContent = '원래 장소 직접 추가'
          restoreOriginal.setAttribute('aria-describedby', missingPlace.id)
          restoreOriginal.addEventListener('click', () => {
            customEntry.open = true
            placeName.value = name
            address.value = originalAddress
            placeName.setCustomValidity('')
            rememberInput()
            placeName.focus()
          })
          actions.append(restoreOriginal)
        }
      }
    }

    actions.append(customEntry)
    const backToMap = document.createElement('button')
    backToMap.type = 'button'
    backToMap.className = 'back-to-course-map'
    backToMap.textContent = '코스 지도로 돌아가기'
    backToMap.hidden = true
    backToMap.addEventListener('click', () => {
      if (backToMap.dataset.changed && hasCoordinates(courseSelection.get(key))) {
        courseMapDisclosure.open = true
        showMapPlace(key)
      } else {
        const mapButton = byId('course-location').querySelector(`button[data-map-stop="${key}"]`)
        focusSection(mapButton ?? byId('course-location-title'))
      }
      backToMap.hidden = true
      delete backToMap.dataset.changed
      backToMap.textContent = '코스 지도로 돌아가기'
    })
    actions.append(backToMap)
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'course-toggle'
    function setOmitted(omitted) {
      item.classList.toggle('course-stop-omitted', omitted)
      content.hidden = omitted
      actions.hidden = omitted
      if (placeMapActions) placeMapActions.hidden = omitted
      if (candidatePicker) candidatePicker.hidden = omitted
      if (omitted) {
        backToMap.hidden = true
        delete backToMap.dataset.changed
        backToMap.textContent = '코스 지도로 돌아가기'
        closeCandidates()
        customEntry.open = false
        omittedStops.add(key)
        courseSelection.delete(key)
      } else {
        omittedStops.delete(key)
        restorePlace()
      }
      toggle.textContent = omitted ? '추가하기' : '빼기'
      toggle.setAttribute('aria-label', category + (omitted ? ' 추가하기' : ' 빼기'))
    }
    omissionSetters.set(key, setOmitted)

    toggle.addEventListener('click', () => {
      setOmitted(!omittedStops.has(key))
      renderSharedCourseChanges()
      clearShareFeedback()
      renderCourseMap(station)
      saveDraft(station)
    })
    setOmitted(sharedCourse?.get(key) === 'omit')
    const header = document.createElement('div')
    header.className = 'course-stop-header'
    header.append(number, title, toggle)
    item.append(header, ...(candidatePicker ? [candidatePicker] : []), content, ...(placeMapActions ? [placeMapActions] : []), actions, art)
    return item
  }))
  for (const [selector, open] of returnDisclosures) {
    byId('course').querySelector(`[data-category="${returnCategory}"] ${selector}`)?.toggleAttribute('open', open)
  }
  const stats = courseCandidateStats
  renderSharedCourseChanges()
  const statsParts = [formatCandidateCounts(candidateCounts) || '없음']
  if (courseRadius.value) {
    statsParts.push(courseRadius.selectedOptions[0].textContent)
  }
  if (unmeasuredCount) statsParts.push(courseRadius.value
    ? `거리를 확인할 수 없는 후보 ${unmeasuredCount}곳은 계속 표시`
    : `거리를 확인할 수 없는 후보 ${unmeasuredCount}곳 포함`)
  if (transitCandidateCount) statsParts.push(courseRadius.value
    ? `대중교통 이동 후보 ${transitCandidateCount}곳은 거리 조건과 관계없이 표시`
    : `대중교통 이동 후보 ${transitCandidateCount}곳 포함`)
  if (outsideRadiusCount) statsParts.push(`거리 조건 밖 후보 ${outsideRadiusCount}곳 제외`)
  stats.textContent = ' · 후보 ' + statsParts.join(' · ')
  const radiusExceptions = byId('course-radius-exceptions')
  const exceptions = []
  if (unmeasuredCount) exceptions.push('거리 미확인')
  if (transitCandidateCount) exceptions.push('대중교통 이동')
  radiusExceptions.hidden = !courseRadius.value || !exceptions.length
  radiusExceptions.textContent = exceptions.length
    ? `${exceptions.join('·')} 후보는 거리 조건으로 제외하지 않아요.` : ''
  renderCourseMap(station)
}

function refreshSharedSaveActions() {
  if (!viewingSharedCourse) return
  const openLocal = byId('open-local-course')
  const saveShared = byId('save-shared-course')
  const moveFocus = openLocal === document.activeElement
  openLocal.hidden = !(editedCourseIds()?.includes(selected.id) && readDraft(selected.id))
  const edited = openedSharedCourse !== null && courseParams().toString() !== openedSharedCourse
  const stateMessage = edited
    ? '공유 코스를 편집 중이에요 · 저장 전에는 이 기기의 저장본에 반영되지 않아요.'
    : '공유받은 코스 · 저장 전에는 이 기기의 저장본에 반영되지 않아요.'
  const sharedState = byId('shared-course-state')
  if (sharedState.textContent !== stateMessage) sharedState.textContent = stateMessage
  const hasChanges = edited || !byId('shared-course-changes').hidden
  const courseLabel = hasChanges ? '현재 코스' : '받은 코스'
  saveShared.textContent = openLocal.hidden ? courseLabel + ' 저장' : courseLabel + '로 저장본 바꾸기'
  if (moveFocus && openLocal.hidden) saveShared.focus({ preventScroll: true })
  updateCourseContext()
}

function renderSharedCourseChanges() {
  const changedCategories = courseCategories.filter(([key]) =>
    viewingSharedCourse && unresolvedSharedPlaces.has(key) && !omittedStops.has(key))
  const sharedChanges = byId('shared-course-changes')
  const omittedNote = byId('share-omitted-note')
  omittedNote.hidden = ![...omittedStops].some((key) => customPlaces.has(key))
  const customNote = byId('share-custom-note')
  const customStops = [...courseSelection.values()].filter((stop) => stop.key.startsWith('custom:'))
  customNote.hidden = !customStops.length
  if (customStops.length) {
    customNote.textContent = customStops.some((stop) => stop.address)
      ? '직접 추가한 장소의 이름과 입력한 주소가 함께 공유돼요.'
      : '직접 추가한 장소의 이름이 함께 공유돼요.'
  }
  const descriptions = ['course-overview']
  if (changedCategories.length) descriptions.push('shared-course-changes')
  if (!omittedNote.hidden) descriptions.push(omittedNote.id)
  if (!customNote.hidden) descriptions.push(customNote.id)
  const localNote = byId('share-local-note')
  localNote.hidden = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  byId('share-station').textContent = localNote.hidden ? '코스 링크 복사' : '이 기기용 코스 링크 복사'
  byId('share-device').hidden = typeof navigator.share !== 'function'
  for (const id of ['copy-course', 'share-station', 'share-device', 'share-course-primary']) {
    byId(id).setAttribute('aria-describedby', descriptions.join(' '))
  }
  if (!localNote.hidden) byId('share-station').setAttribute('aria-describedby', [...descriptions, localNote.id].join(' '))
  byId('share-replacement-note').hidden = !changedCategories.length
  const saveShared = byId('save-shared-course')
  saveShared.removeAttribute('aria-describedby')
  sharedChanges.hidden = !changedCategories.length
  sharedChanges.replaceChildren()
  if (changedCategories.length) {
    saveShared.setAttribute('aria-describedby', sharedChanges.id)
    sharedChanges.append('공유 링크의 장소를 확인해 주세요 · ')
    for (const [index, [key, category]] of changedCategories.entries()) {
      if (index) sharedChanges.append(', ')
      sharedChanges.append(courseJumpButton(key, category))
    }
  }
  refreshSharedSaveActions()
}

function arrangeCourseStops() {
  const course = byId('course')
  const stops = new Map([...course.children].map((item) => [item.dataset.category, item]))
  const active = document.activeElement
  const order = visitOrder()
  const included = order.filter((key) => !omittedStops.has(key))
  const displayed = [...order.filter((key) => omittedStops.has(key)), ...included]
  course.dataset.includedStops = String(included.length)
  displayed.forEach((key, index) => {
    const card = stops.get(key)
    if (course.children[index] !== card) course.insertBefore(card, course.children[index] ?? null)
  })
  if (course.contains(active)) focusSection(active, 'nearest')
}

byId('edit-course-summary').addEventListener('click', () => {
  byId('course-settings').open = true
  byId('edit-course-summary').setAttribute('aria-expanded', 'true')
  courseEditTarget = 'settings'
  updateCourseContext()
  focusSection(courseRadius)
})
byId('course-settings').addEventListener('toggle', () => {
  const editor = byId('course-settings')
  byId('edit-course-summary').setAttribute('aria-expanded', String(editor.open))
})
byId('course-settings').querySelector('summary').addEventListener('click', (event) => {
  const editor = byId('course-settings')
  if (!editor.open || !byId('result').classList.contains('course-page')) return
  event.preventDefault()
  editor.open = false
  focusSection(byId('edit-course-summary'))
})

courseRadius.addEventListener('change', () => {
  if (!selected) return
  const params = courseParams()
  renderCourse(selected, stationMapQuery(selected), params)
  clearShareFeedback()
  saveDraft(selected)
})

courseOrder.addEventListener('change', () => {
  if (!selected) return
  renderCourseMap(selected)
  clearShareFeedback()
  saveDraft(selected)
})

function hasCoordinates(place) {
  return Number.isFinite(place?.lat) && Number.isFinite(place?.lon)
}

function distanceBetween(start, end) {
  const averageLat = (start.lat + end.lat) * Math.PI / 360
  return Math.hypot((end.lat - start.lat) * 111195,
    (end.lon - start.lon) * Math.cos(averageLat) * 111195)
}

function shortestCourseOrder(station) {
  const currentOrder = visitOrder()
  const activeKeys = currentOrder.filter((key) => !omittedStops.has(key))
  if (activeKeys.length < 2 || !activeKeys.every((key) => hasCoordinates(courseSelection.get(key)))) return null

  function length(order) {
    let total = 0
    let previous = station
    for (const key of order) {
      const stop = courseSelection.get(key)
      if (!stop) continue
      total += distanceBetween(previous, stop)
      previous = stop
    }
    return total
  }

  let best = null
  const current = length(currentOrder)
  let shortest = current
  for (const order of courseOrders) {
    if (order.some((key, index) => omittedStops.has(key) && currentOrder[index] !== key)) continue
    const total = length(order)
    if (total >= shortest - 1) continue
    best = order
    shortest = total
  }
  return best ? { order: best, savings: current - shortest, currentDistance: current, proposedDistance: shortest } : null
}

function orderDistanceComparison(suggestion) {
  return `직선 거리 합계 ${straightDistance(suggestion.currentDistance, '')} → ${straightDistance(suggestion.proposedDistance, '')}`
}

const undoShortestOrder = byId('undo-shortest-order')
byId('shortest-order').addEventListener('click', () => {
  if (!selected) return
  const suggestion = shortestCourseOrder(selected)
  if (!suggestion) return
  const previousOrder = courseOrder.value
  courseOrder.value = suggestion.order.join(',')
  courseOrder.focus()
  courseOrder.dispatchEvent(new Event('change'))
  undoShortestOrder.value = previousOrder
  undoShortestOrder.hidden = false
  byId('course-order-status').textContent = `추천 방문 순서를 적용했어요. ${courseOrder.selectedOptions[0].textContent} · ${orderDistanceComparison(suggestion)}`
})

undoShortestOrder.addEventListener('click', () => {
  courseOrder.value = undoShortestOrder.value
  courseOrder.focus()
  courseOrder.dispatchEvent(new Event('change'))
  byId('course-order-status').textContent = `이전 방문 순서로 돌아왔어요. ${courseOrder.selectedOptions[0].textContent} · ${byId('course-distance').textContent}`
})

function openCandidatePicker(picker) {
  const comparison = picker.querySelector('dialog.candidate-comparison')
  picker.open = true
  if (!comparison || comparison.open) return
  const options = comparison.querySelector('ul')
  const rows = [...options.children].sort((a, b) => Number(a.dataset.candidateIndex) - Number(b.dataset.candidateIndex))
  const current = rows.find(row => row.querySelector('button').getAttribute('aria-pressed') === 'true')
  options.replaceChildren(...[current, ...rows.filter(row => row !== current)].filter(Boolean))
  for (const button of options.querySelectorAll('li > button')) button.toggleAttribute('autofocus', button.getAttribute('aria-pressed') === 'true')
  options.scrollLeft = 0
  comparison.showModal()
}

function focusSection(element, block = 'center') {
  if (drawSettings.contains(element) && !drawSettings.open) drawSettings.showModal()
  if (courseMapDisclosure.contains(element)) courseMapDisclosure.open = true
  element.focus({ preventScroll: true })
  element.scrollIntoView({ block })
}

byId('open-course-directions').addEventListener('click', () => {
  const directions = byId('course-walk')
  directions.open = true
  focusSection(byId('course-walk-summary'))
})
byId('show-course-location').addEventListener('click', () => focusSection(byId('course-location-title'), 'start'))
openPhotoCourse.addEventListener('click', () => {
  if (!selected || byId('result').classList.contains('course-page')) return
  const params = courseParams()
  const url = new URL(viewingSharedCourse ? recoveryCourseUrl() : location.href)
  if (!viewingSharedCourse) url.search = new URLSearchParams({ course: selected.id }).toString()
  url.hash = ''
  history.pushState(history.state, '', url)
  setCoursePage(true)
  setTabTitle(stationDisplayName(selected))
  courseMapDisclosure.open = false
  renderCourse(selected, stationMapQuery(selected), params)
  focusSection(byId('station-name'))
})
byId('back-to-course-list').addEventListener('click', () => focusSection(byId('show-course-location')))
byId('open-preview-line').addEventListener('click', () => {
  const input = filterInputs.get(previewFor(selected)) ??
    byId(byId('nearby-course').checked ? 'nearby-course' : 'complete-course')
  focusSection(input)
})
byId('open-draw-filters').addEventListener('click', () => {
  focusSection(byId(byId('open-draw-filters').dataset.target))
})

function focusCourseStop(key, fromMap = false) {
  const card = byId('course').querySelector(`[data-category="${key}"]`)
  if (fromMap) card.querySelector('.back-to-course-map').hidden = false
  focusSection(card.querySelector('h3'))
}

function courseJumpButton(key, label, { needsSearch = false, fromMap = false } = {}) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  if (needsSearch) button.classList.add('course-search-stop')
  if (fromMap) {
    button.dataset.mapStop = key
    button.setAttribute('aria-label', label + ' · 장소 카드로 이동')
  }
  button.addEventListener('click', () => focusCourseStop(key, fromMap))
  return button
}

const mapPlace = byId('map-place')
let activeMapStop = null
let mapPlaceTrigger = null

function closeMapPlace(restoreFocus = false) {
  const target = mapPlaceTrigger?.isConnected ? mapPlaceTrigger
    : byId('course-map-legend').querySelector(`[data-map-detail="${activeMapStop}"]`)
  mapPlace.hidden = true
  activeMapStop = null
  mapPlaceTrigger = null
  if (restoreFocus && target) {
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  }
}

function showMapPlace(key, trigger = null) {
  const place = courseSelection.get(key)
  if (!place) return
  const step = visitOrder().filter((category) => !omittedStops.has(category)).indexOf(key) + 1
  activeMapStop = key
  mapPlaceTrigger = trigger
  const heading = byId('map-place-name')
  heading.textContent = place.name
  byId('map-place-category').textContent = `${step}. ${categoryLabels.get(key)}`
  for (const field of ['address', 'description']) {
    const detail = byId('map-place-' + field)
    detail.textContent = place[field] ?? ''
    detail.hidden = !detail.textContent
  }
  const details = document.createElement('button')
  details.type = 'button'
  details.textContent = '코스 상세'
  details.addEventListener('click', () => {
    closeMapPlace()
    focusCourseStop(key, true)
  })
  byId('map-place-actions').replaceChildren(mapProviderLinks(place.name, place, place.mapSearch ? '출발점 지도' : ''), details)
  mapPlace.hidden = false
  heading.focus({ preventScroll: true })
  heading.scrollIntoView({ block: 'center' })
}

byId('close-map-place').addEventListener('click', () => closeMapPlace(true))
mapPlace.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeMapPlace(true)
  }
})

function renderCourseMap(station) {
  closeMapPlace()
  arrangeCourseStops()
  byId('omitted-course-actions').hidden = !omittedStops.size
  byId('restore-omitted').textContent = `뺀 분류 모두 다시 넣기 · ${omittedStops.size}개`
  byId('course-restore-status').hidden = true
  undoShortestOrder.hidden = true
  byId('course-order-status').textContent = ''
  const included = visitOrder().filter((key) => !omittedStops.has(key))
  for (const card of byId('course').children) {
    const index = included.indexOf(card.dataset.category)
    card.querySelector('.course-card-step').textContent = index < 0 ? '' : String(index + 1)
  }
  const route = [[null, station], ...included.map((key) => [key, courseSelection.get(key)])]
  const selectedPlaces = route.slice(1).flatMap(([, place]) => place ? [[place.name, place.address]] : [])
  courseVisitCount.textContent = visitCountText(selectedPlaces)
  const pendingStops = included.filter((key) => !courseSelection.has(key))
  const pending = byId('course-pending')
  pending.hidden = !pendingStops.length
  pending.textContent = pendingStops.length
    ? `후보 없는 항목 ${pendingStops.length}개 · ${categoryLabels.get(pendingStops[0])} 확인`
    : ''
  pending.onclick = pendingStops.length ? () => focusCourseStop(pendingStops[0]) : null
  const overview = byId('course-overview')
  overview.replaceChildren()
  if (!included.length) overview.textContent = '코스에 장소를 추가할 수 있어요.'
  for (const [key, place] of route.slice(1)) {
    const row = document.createElement('div')
    row.className = 'course-overview-row'
    const category = categoryLabels.get(key)
    const label = document.createElement('span')
    label.className = 'course-overview-category'
    label.textContent = category
    const emptyLabel = courseRadius.value && courseCandidates(station, key).length
      ? `${category} 거리 조건 밖 · 확인` : `${category} 등록 후보 없음 · 확인`
    const destination = courseJumpButton(key, place?.name ?? emptyLabel, { needsSearch: !place })
    const info = document.createElement('span')
    info.className = 'course-overview-distance'
    info.textContent = place?.access === 'transit' ? '대중교통 이동'
      : Number.isFinite(place?.meters) ? straightDistance(place.meters) : place ? '거리 미확인' : ''
    row.append(label, destination, info)
    const picker = byId('course').querySelector(`[data-category="${key}"] .candidate-picker`)
    if (picker && place) {
      const change = document.createElement('button')
      change.type = 'button'
      change.className = 'course-overview-change'
      change.dataset.changeCategory = key
      change.textContent = '바꾸기'
      change.setAttribute('aria-label', category + ' 바꾸기')
      change.addEventListener('click', () => {
        picker.dataset.fromOverview = 'true'
        openCandidatePicker(picker)
        if (!picker.querySelector('dialog')) focusSection(picker.querySelector('summary'))
      })
      row.append(change)
    }
    overview.append(row)
  }
  const stops = route.slice(1).filter(([, stop]) => hasCoordinates(stop))
  const onCoursePage = byId('result').classList.contains('course-page')
  const showMap = onCoursePage || stops.length > 0
  byId('course-no-map').hidden = showMap || !courseSelection.size
  const suggestion = shortestCourseOrder(station)
  const shortestOrderButton = byId('shortest-order')
  shortestOrderButton.hidden = !suggestion
  if (suggestion) {
    const orderLabel = suggestion.order.filter((key) => !omittedStops.has(key))
      .map((key) => categoryLabels.get(key)).join(' → ')
    shortestOrderButton.textContent = `${orderLabel} 순서 적용 · 직선 거리 ${straightDistance(suggestion.savings, '')} 단축`
    const comparison = document.createElement('span')
    comparison.className = 'course-order-comparison'
    comparison.textContent = orderDistanceComparison(suggestion)
    shortestOrderButton.append(comparison)
  }
  const locationButton = byId('show-course-location')
  locationButton.hidden = !showMap
  locationButton.textContent = !stops.length ? '역 주변 지도 보기'
    : stops.length < courseSelection.size ? `코스 위치 보기 · 장소 ${stops.length}곳 표시`
      : '코스 위치 보기'
  byId('course-location').hidden = !showMap
  courseMapDisclosure.hidden = !showMap
  showCourseMap = null
  const distance = byId('course-distance')
  const unmapped = route.slice(1).filter(([, stop]) => stop && !hasCoordinates(stop))
  byId('course-map-availability').hidden = !showMap || !unmapped.length
  byId('course-map-help').hidden = !stops.length
  const missing = byId('course-map-missing')
  missing.hidden = !unmapped.length
  missing.replaceChildren()
  if (unmapped.length) {
    const caption = document.createElement('p')
    caption.id = 'course-map-missing-label'
    caption.textContent = '좌표가 없어 지도에 표시되지 않은 장소 · 방문 순번'
    const list = document.createElement('ul')
    list.setAttribute('aria-labelledby', caption.id)
    for (const [key, stop] of unmapped) {
      const label = `${included.indexOf(key) + 1}. ${categoryLabels.get(key)} · ${stop.name}`
      const item = document.createElement('li')
      item.append(courseJumpButton(key, label, { fromMap: true }))
      list.append(item)
    }
    missing.append(caption, list)
  }

  const width = 560
  const height = 340
  const points = stops.map(([key, stop]) => ({
    ...projectStation(stop.lat, stop.lon),
    color: courseColors[key],
    step: included.indexOf(key) + 1,
    key,
    stop,
  }))
  const worldPoints = [station, ...points]
  const bounds = stationBounds(worldPoints)
  const x = (bounds.left + bounds.right) / 2
  const y = (bounds.top + bounds.bottom) / 2
  const unitsPerMeter = 880 / (111195 * Math.cos(station.lat * Math.PI / 180))
  const scale = Math.min(
    (width - 96) / Math.max(bounds.right - bounds.left, 450 * unitsPerMeter),
    (height - 104) / Math.max(bounds.bottom - bounds.top, 300 * unitsPerMeter),
  )
  byId('course-map').setAttribute('viewBox', `0 0 ${width} ${height}`)
  const map = byId('course-map-overlay')
  const positions = new Map(worldPoints.map((point) => [
    point.stop ?? point,
    { cx: width / 2 + (point.x - x) * scale, cy: height / 2 + (point.y - y) * scale },
  ]))
  const center = positions.get(station)
  const segments = []
  const connections = []
  const walkLinks = []
  let transitSegments = 0
  let total = 0
  for (let i = 1; i < route.length; i += 1) {
    const start = route[i - 1][1]
    const end = route[i][1]
    const item = document.createElement('li')
    item.value = i
    if (!positions.has(start) || !positions.has(end)) {
      const missingSelection = !start || !end
      const transitStop = end?.access === 'transit' ? end : start?.access === 'transit' ? start : null
      if (transitStop && !missingSelection) transitSegments += 1
      item.className = 'course-segment-distance'
      const from = start?.name ?? categoryLabels.get(route[i - 1][0])
      const to = end?.name ?? categoryLabels.get(route[i][0])
      item.append(
        positions.has(start) ? from : courseJumpButton(route[i - 1][0], from),
        ' → ',
        positions.has(end) ? to : courseJumpButton(route[i][0], to),
        missingSelection ? ' · 장소 선택 필요' : transitStop ? ' · 대중교통 경로 확인' : ' · 좌표 미확인',
      )
      if (transitStop && !missingSelection) {
        item.append(' · ', mapProviderLinks(end.name + ' 도착 장소', end, '도착 장소 지도'))
      }
      if (start === station && end?.access === 'transit' && end.guideUrl) {
        const guideLink = document.createElement('a')
        guideLink.href = transitStop.guideUrl
        guideLink.target = '_blank'
        guideLink.rel = 'noopener noreferrer'
        guideLink.textContent = '공식 안내 ↗'
        guideLink.setAttribute('aria-label', transitStop.name + ' 공식 안내')
        item.append(' · ', guideLink)
      }
      walkLinks.push(item)
      continue
    }
    const a = positions.get(start)
    const b = positions.get(end)
    connections.push([start, end])
    segments.push(svg('line', {
      x1: a.cx, y1: a.cy, x2: b.cx, y2: b.cy,
      class: 'course-map-segment',
    }))
    const segmentDistance = distanceBetween(start, end)
    total += segmentDistance
    const origin = start === station ? { ...station, name: byId('station-name').textContent } : start
    const length = document.createElement('span')
    length.className = 'course-segment-distance'
    length.textContent = ` · ${straightDistance(segmentDistance)}`
    const sameInformation = i > 1 && placeKey([start.name, start.address]) === placeKey([end.name, end.address])
    const routeLabel = sameInformation
      ? `${categoryLabels.get(route[i - 1][0])} → ${categoryLabels.get(route[i][0])} · ${end.name}`
      : `${origin.name} → ${end.name}`
    item.append(directionsLink('walk', `${routeLabel} ↗`, end, origin), length)
    walkLinks.push(item)
  }

  byId('course-walk-links').replaceChildren(...walkLinks)
  byId('course-walk').hidden = !stops.length && !transitSegments
  if (byId('course-walk').hidden) byId('course-walk').open = false
  byId('open-course-directions').hidden = !onCoursePage || byId('course-walk').hidden
  byId('course-walk-summary').textContent =
    transitSegments
      ? `구간별 길찾기 · 도보 ${segments.length}구간 · 대중교통 확인 ${transitSegments}구간`
      : `구간별 도보 길찾기 (앱) · ${segments.length}/${route.length - 1}구간`
  const segmentCount = route.length - 1
  const distanceLabel = segments.length === segmentCount ? '코스 직선 거리 합계' : '계산 가능한 구간의 직선 거리 합계'
  distance.hidden = !segments.length
  distance.textContent = segments.length
    ? `${distanceLabel} · ${straightDistance(total, '')} (${segments.length}/${segmentCount}구간)`
    : ''
  if (!showMap) return
  byId('course-map-note').textContent = segments.length ? '북쪽 ↑ · 직선으로 연결' : '북쪽 ↑'
  if (onCoursePage) {
    const renderFallback = () => renderCourseBasemap({ x, y, scale, width, height })
    showCourseMap = () => {
      if (!byId('course-map').hasAttribute('hidden')) renderFallback()
      renderNaverCourseMap({
        renderFallback,
        station: { ...station, name: stationDisplayName(station) },
        stops: points.map(({ stop, step, color, key }) => ({ place: stop, step, color, key })),
        connections,
        onStop: showMapPlace,
      })
    }
    if (courseMapDisclosure.open) showCourseMap()
  }
  const stationMarker = svg('circle', { ...center, r: 14, fill: '#242722', stroke: 'white', 'stroke-width': 3 })
  const stationLabel = svg('text', { x: center.cx, y: center.cy - 22, class: 'course-station-label' })
  stationLabel.textContent = byId('station-name').textContent
  map.replaceChildren(...segments, stationMarker, stationLabel)
  const targetMeters = 70 / (unitsPerMeter * scale)
  const magnitude = 10 ** Math.floor(Math.log10(targetMeters))
  const unit = [5, 2, 1].find((value) => value * magnitude <= targetMeters) * magnitude
  const barWidth = unit * unitsPerMeter * scale
  const bar = svg('path', {
    d: `M 16 ${height - 22} v 4 h ${barWidth} v -4`, class: 'course-scale-bar',
  })
  const scaleLabel = svg('text', {
    x: 16 + barWidth / 2, y: height - 28, class: 'course-scale-label',
  })
  scaleLabel.textContent = `${Number(unit.toPrecision(2))} m`
  map.append(bar, scaleLabel)
  const legend = byId('course-map-legend')
  legend.replaceChildren()
  const entries = [{ color: '#242722', label: byId('station-name').textContent }]
  for (const { color, stop, step, key } of points) {
    const { cx, cy } = positions.get(stop)
    const circle = svg('circle', { cx, cy, r: 15, fill: color, stroke: 'white', 'stroke-width': 3 })
    const label = svg('text', { x: cx, y: cy, class: 'course-map-step', 'aria-hidden': 'true' })
    label.textContent = step
    const marker = svg('g', { class: 'course-map-marker', 'aria-hidden': 'true' })
    marker.append(svg('circle', { cx, cy, r: 21, fill: 'transparent' }), circle, label)
    marker.addEventListener('click', () => showMapPlace(key))
    map.append(marker)
    entries.push({ color, key, marker, label: `${step}. ${stop.category} · ${stop.name}` })
  }
  for (const { color, key, marker, label } of entries) {
    const item = document.createElement('li')
    item.style.setProperty('--dot', color)
    if (key) {
      const button = courseJumpButton(key, label, { fromMap: true })
      button.dataset.category = key
      const highlight = () => marker.classList.toggle('highlighted', button.matches(':hover, :focus'))
      for (const event of ['mouseenter', 'mouseleave', 'focus', 'blur']) {
        button.addEventListener(event, highlight)
      }
      marker.addEventListener('mouseenter', () => button.classList.add('highlighted'))
      marker.addEventListener('mouseleave', () => button.classList.remove('highlighted'))
      const detail = document.createElement('button')
      detail.type = 'button'
      detail.className = 'map-detail-button'
      detail.dataset.mapDetail = key
      detail.textContent = '지도 상세'
      detail.setAttribute('aria-label', label + ' · 지도 상세 보기')
      detail.addEventListener('click', () => showMapPlace(key, detail))
      item.append(button, detail)
    } else {
      item.textContent = label
    }
    legend.append(item)
  }
}

const stationQuery = byId('station-query')
const stationMatches = byId('station-matches')
const stationSearchResults = byId('station-search-results')

function focusStationResult(button) {
  // The sticky status can wrap when text is enlarged or more digits are shown.
  stationSearchResults.style.scrollPaddingTop = byId('station-search-status').offsetHeight + 'px'
  button.focus()
}

function normalizeStationName(name) {
  return name.normalize('NFC').toLowerCase().replace(/[\s·]+/g, '')
}

const stationSearchEntries = [...stations.values()].map((station) => {
  const name = normalizeStationName(station.name)
  const displayName = normalizeStationName(stationDisplayName(station))
  const qualifiedNames = new Set()
  for (const id of station.lines) {
    const line = normalizeStationName(lines.get(id).name)
    for (const lineName of new Set([line, line.replace(/^(\d+)호선$/, '$1')])) {
      for (const stationName of new Set([name, displayName])) {
        qualifiedNames.add(stationName + lineName)
        qualifiedNames.add(lineName + stationName)
      }
    }
  }
  return { station, name, qualifiedNames }
})

function renderStationMatches() {
  const query = normalizeStationName(stationQuery.value)
  const withoutSuffix = query.replace(/역$/, '')
  const terms = withoutSuffix && withoutSuffix !== query ? [query, withoutSuffix] : [query]
  stationMatches.replaceChildren()
  stationSearchResults.hidden = !query
  stationSearchResults.scrollTop = 0
  byId('station-search-status').textContent = ''
  if (!query) return
  const drawCandidates = new Set(eligibleStations())
  const matches = stationSearchEntries.flatMap(({ station, name, qualifiedNames }) => {
    if (terms.includes(name) || qualifiedNames.has(query)) return [{ station, score: 0 }]
    if (terms.some((term) => name.startsWith(term))) return [{ station, score: 1 }]
    if (terms.some((term) => name.includes(term))) return [{ station, score: 2 }]
    return []
  })
  matches.sort((a, b) =>
    a.score - b.score ||
    Number(drawCandidates.has(b.station)) - Number(drawCandidates.has(a.station)) ||
    a.station.name.localeCompare(b.station.name, 'ko'))
  const eligibleMatches = matches.filter(({ station }) => drawCandidates.has(station)).length
  byId('station-search-status').textContent = matches.length
    ? `검색 결과 ${matches.length}개 · 뽑기 후보 ${eligibleMatches}개`
    : '일치하는 역이 없어요. 역 이름만 입력하거나 ‘양평역 5호선’처럼 노선명을 함께 입력해 보세요.'
  if (!matches.length) return
  let rendered = 0
  function appendResults() {
    const previous = rendered
    const batch = matches.slice(previous, previous + 8)
    for (const { station } of batch) {
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = station.name + ' · ' + station.lines.map((id) => lines.get(id).name).join(', ')
      if (station === selected) {
        button.textContent += ' · 현재 코스'
        button.setAttribute('aria-current', 'true')
      }
      if (!drawCandidates.has(station)) {
        button.textContent += ` · 뽑기 후보 아님 (${drawExclusionReason(station)})`
      }
      button.addEventListener('click', () => {
        stationSearchResults.hidden = true
        if (resumeCurrentCourse(station, true)) return
        selectStation(station, true)
      })
      item.append(button)
      stationMatches.append(item)
    }
    rendered += batch.length
    if (rendered < matches.length) {
      const row = document.createElement('li')
      const more = document.createElement('button')
      more.type = 'button'
      more.textContent = `검색 결과 더 보기 (${matches.length - rendered}개 남음)`
      more.addEventListener('click', () => {
        appendResults()
        // Keep focus inside search before removing its previously focused button.
        focusStationResult(row.nextElementSibling.firstElementChild)
        row.remove()
      })
      row.append(more)
      stationMatches.append(row)
    }
  }
  appendResults()
}

stationQuery.addEventListener('input', renderStationMatches)
stationQuery.addEventListener('focus', (event) => {
  if (!byId('station-search').contains(event.relatedTarget)) renderStationMatches()
})
const stationSearch = byId('station-search')
stationSearch.addEventListener('focusout', (event) => {
  if (!stationSearch.contains(event.relatedTarget)) stationSearchResults.hidden = true
})
document.addEventListener('pointerdown', (event) => {
  if (!stationSearch.contains(event.target)) stationSearchResults.hidden = true
})
stationSearch.addEventListener('keydown', (event) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape' && !stationSearchResults.hidden) {
    event.preventDefault()
    stationSearchResults.hidden = true
    stationQuery.focus()
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (stationSearchResults.hidden && event.target === stationQuery) renderStationMatches()
  if (stationSearchResults.hidden) return
  const buttons = [...stationMatches.querySelectorAll('button')]
  if (!buttons.length) return
  event.preventDefault()
  const current = buttons.indexOf(document.activeElement)
  if (event.key === 'ArrowDown') focusStationResult(buttons[Math.min(current + 1, buttons.length - 1)])
  else if (current > 0) focusStationResult(buttons[current - 1])
  else if (current === 0) stationQuery.focus()
  else focusStationResult(buttons.at(-1))
})

let composingStationQuery = false
stationQuery.addEventListener('compositionstart', () => { composingStationQuery = true })
stationQuery.addEventListener('compositionend', () => { composingStationQuery = false })

stationSearch.addEventListener('submit', (event) => {
  event.preventDefault()
  if (!composingStationQuery && !stationSearchResults.hidden) stationMatches.querySelector('button')?.click()
})

const reveal = byId('draw-reveal')
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)')
const leverCancels = []
const leverVisualResets = []
for (const lever of [byId('draw'), byId('redraw')]) {
  const scene = lever.querySelector('.lever-scene')
  if (!scene) continue
  let pointer = null
  let allowClick = true
  let accepted = null
  let animation = null
  function resetVisual() {
    if (animation) { animation.cancel(); animation = null }
    scene.style.removeProperty('--lever-pull')
  }
  function animateLever(q, pull, duration = 180) {
    resetVisual()
    if (motionPreference.matches || typeof scene.animate !== 'function' || typeof CSS.registerProperty !== 'function') return
    const frames = pull
      ? [{ '--lever-pull': q }, { '--lever-pull': 0 }]
      : [{ '--lever-pull': q, offset: 0, easing: 'cubic-bezier(.2,.65,.35,1)' }, { '--lever-pull': 1, offset: 100 / 280, easing: 'cubic-bezier(.2,.65,.35,1)' }, { '--lever-pull': 0, offset: 1 }]
    animation = scene.animate(frames, { duration: pull ? duration : 280, easing: pull ? 'cubic-bezier(.2,.65,.35,1)' : 'linear' })
    animation.onfinish = () => { animation = null; scene.style.removeProperty('--lever-pull') }
  }
  function cancel() {
    if (pointer) {
      const id = pointer.id
      pointer = null
      allowClick = false
      if (lever.hasPointerCapture(id)) lever.releasePointerCapture(id)
    }
    accepted = null
    resetVisual()
  }
  leverCancels.push(cancel)
  leverVisualResets.push(resetVisual)
  lever.addEventListener('pointerdown', (event) => {
    if (lever.disabled || !event.isPrimary || event.button !== 0) return
    resetVisual()
    accepted = null
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
    allowClick = true
    lever.setPointerCapture(event.pointerId)
  })
  lever.addEventListener('pointermove', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return
    if (!motionPreference.matches && typeof scene.animate === 'function' && typeof CSS.registerProperty === 'function') scene.style.setProperty('--lever-pull', Math.max(0, Math.min(1, (event.clientY - pointer.y) / 20)))
  })
  lever.addEventListener('pointerup', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return
    const x = event.clientX - pointer.x
    const y = event.clientY - pointer.y
    const tap = Math.hypot(x, y) <= 6
    const pull = y >= 12 && y > Math.abs(x)
    const q = Math.max(0, Math.min(1, y / 20))
    allowClick = tap || pull
    accepted = allowClick ? { q, pull } : null
    pointer = null
    if (lever.disabled) { allowClick = false; accepted = null; resetVisual() }
    else if (!allowClick) animateLever(q, true, 140)
    else if (event.pointerType === 'touch' && pull && !tap) {
      allowClick = false
      lever.click()
    }
  })
  for (const type of ['pointercancel', 'lostpointercapture']) {
    lever.addEventListener(type, (event) => {
      if (pointer && pointer.id === event.pointerId) {
        const q = Number(getComputedStyle(scene).getPropertyValue('--lever-pull')) || 0
        cancel()
        animateLever(q, true, 140)
      }
    })
  }
  lever.addEventListener('click', (event) => {
    if (event.detail && !allowClick) { event.stopImmediatePropagation(); return }
    const input = accepted ?? { q: 0, pull: false }
    accepted = null
    if (lever.id === 'draw') drawStation(null, lever)
    else {
      drawing = false
      byId('dismiss-draw').focus()
      drawStation(recentDraws[0])
    }
    if (reveal.open && drawResult && !motionPreference.matches) {
      byId('redraw').dispatchEvent(new CustomEvent('lever-feedback', { detail: input }))
    }
  }, true)
  lever.addEventListener('lever-feedback', (event) => animateLever(event.detail.q, event.detail.pull))
}
function cancelLevers() { leverCancels.forEach((cancel) => cancel()) }
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') cancelLevers()
})
motionPreference.addEventListener('change', (event) => {
  leverVisualResets.forEach((reset) => reset())
  if (event.matches) revealResult()
})


function drawLine(station) {
  return lines.get(station.lines.find((id) => enabled.has(id)))
}

function showTicket(station) {
  const line = drawLine(station)
  byId('draw-station').textContent = stationDisplayName(station)
  const neighbors = line.edges.flatMap(([a, b]) => a === station.id ? [b] : b === station.id ? [a] : [])
  byId('draw-prev').textContent = stations.get(neighbors[0]) ? stationDisplayName(stations.get(neighbors[0])) : ''
  byId('draw-next').textContent = stations.get(neighbors[1]) ? stationDisplayName(stations.get(neighbors[1])) : ''
  byId('draw-line').textContent = line.name
}

function formatCandidateCounts(counts) {
  if (!counts.some(({ count }) => count > 0)) return ''
  return counts.map(({ label, count }) => `${label} ${count}곳`).join(' · ')
}

function refreshDrawCourseNotice(counts = courseCategories.map(([key, label]) => ({
  label,
  count: courseCandidates(drawResult, key).length,
}))) {
  const coverage = byId('draw-coverage')
  const nearbyOnly = byId('nearby-course').checked
  if (nearbyOnly) {
    counts = courseCategories.map(([key, label]) => ({
      label, count: courseCandidates(drawResult, key).filter(isNearbyCandidate).length,
    }))
  }
  coverage.textContent = counts.some(({ count }) => count)
    ? counts.map(({ label, count }) => `${label} ${count ? `${count}곳` : '후보 없음'}`).join(' · ')
    : '등록된 장소 후보 없음'
  const transitCategories = courseCategories.filter(([key]) => {
    const candidates = courseCandidates(drawResult, key)
    return candidates.length && candidates.every((candidate) => candidate[8] === 'transit')
  }).map(([, label]) => label)
  if (transitCategories.length) {
    coverage.textContent += ` · ${transitCategories.join('·')}까지 대중교통 이동`
  }
  if (nearbyOnly) coverage.textContent = `직선 800m 이내 · ${coverage.textContent}`
  coverage.hidden = false
  const savedCourseNotice = byId('draw-saved-course')
  const draft = editedCourseIds()?.includes(drawResult.id) ? readDraft(drawResult.id) : null
  savedCourseNotice.hidden = !draft
  byId('open-draw-result-label').textContent = savedCourseNotice.hidden ? '이 역으로 코스 보기' : '저장한 코스 확인하기'
  const resultDescription = ['draw-station', 'draw-line', 'draw-coverage']
  if (!savedCourseNotice.hidden) resultDescription.push(savedCourseNotice.id)
  resultDescription.push('draw-confirm-hint')
  byId('open-draw-result').setAttribute('aria-describedby', resultDescription.join(' '))
  if (draft) {
    const params = new URLSearchParams(draft.course)
    const radius = params.get('radius')
    const distanceLabel = [...courseRadius.options].find((option) => option.value && option.value === radius)?.textContent
    const savedSettings = distanceLabel ? `저장한 설정(후보 거리 ${distanceLabel})` : '이 기기에 저장한 설정'
    if (!nearbyOnly) coverage.textContent = `기본 후보 · ${coverage.textContent}`
    savedCourseNotice.textContent = `코스를 열면 ${savedSettings}이 적용돼요.`
    const places = savedPlaces(params)
    const names = places.map(([name]) => name)
    const savedPreview = document.createElement('span')
    savedPreview.className = 'draw-saved-preview'
    savedPreview.textContent = names.length ? `${visitCountText(places, '저장한 장소', '저장한 계획')} · ${names.join(' → ')}` : '저장한 장소 없음'
    savedCourseNotice.append(' ', savedPreview)
  }
  const preview = byId('draw-places')
  preview.replaceChildren()
  if (!draft) {
    for (const [key, label] of courseCategories) {
      const candidate = courseCandidates(drawResult, key).find((place) => !nearbyOnly || isNearbyCandidate(place))
      if (!candidate) continue
      const item = document.createElement('li')
      const category = document.createElement('span')
      category.textContent = label
      const name = document.createElement('strong')
      name.textContent = candidate[0]
      item.append(category, name)
      const detail = document.createElement('small')
      detail.className = 'draw-place-detail'
      const access = candidate[8] === 'transit'
        ? candidate[2].includes('셔틀') ? '셔틀 이동' : '대중교통 이동'
        : candidate[3] === undefined ? '거리 미확인' : '역에서 ' + straightDistance(candidate[3])
      detail.textContent = [candidate[2], access].filter(Boolean).join(' · ')
      item.append(detail)
      preview.append(item)
    }
  }
  preview.hidden = !preview.childElementCount
  byId('draw-announcement').textContent = [
    `${reveal.dataset.history === 'true' ? '이전에 뽑은 역' : '오늘 내릴 역'}은 ${stationDisplayName(drawResult)}입니다.`,
    byId('draw-line').textContent,
    coverage.textContent,
    preview.hidden ? '' : [...preview.children].map((item) => [...item.children].map((part) => part.textContent).join(' ')).join(', '),
    byId('draw-remaining').hidden ? '' : byId('draw-remaining').textContent,
    byId('draw-origin').textContent,
    savedCourseNotice.hidden ? '' : savedCourseNotice.textContent,
  ].filter(Boolean).join(' ')
}

function showWinner(fromHistory = false) {
  setTabTitle(stationDisplayName(drawResult) + ' 뽑기 결과')
  reveal.dataset.history = String(fromHistory)
  reveal.style.setProperty('--draw-color', drawLine(drawResult).color)
  showTicket(drawResult)
  byId('draw-station').removeAttribute('aria-hidden')
  byId('draw-line').removeAttribute('aria-hidden')
  if (drawResult.lines.length > 1) {
    const lineLabel = byId('draw-line')
    lineLabel.replaceChildren()
    for (const [active, label] of [[true, '선택한 노선'], [false, '다른 노선']]) {
      const group = drawResult.lines.filter((id) => enabled.has(id) === active)
      if (!group.length) continue
      if (lineLabel.childElementCount) lineLabel.append(' ')
      const row = document.createElement('span')
      row.className = 'draw-line-group'
      const groupLabel = document.createElement('span')
      groupLabel.className = 'draw-line-group-label'
      groupLabel.textContent = label
      row.append(groupLabel, ' ')
      group.forEach((id, index) => {
        if (index) row.append(', ')
        const line = lines.get(id)
        const tag = document.createElement('span')
        tag.className = 'draw-transfer-line'
        tag.textContent = line.name
        tag.style.setProperty('--line', line.color)
        row.append(tag)
      })
      lineLabel.append(row)
    }
  }
  byId('draw-status').children[0].textContent = fromHistory ? '이전에 뽑은 역은' : '오늘 내릴 역은'
  byId('draw-status').children[1].textContent = stationDisplayName(drawResult) + '!'
  byId('draw-lead').textContent = '이 역에서 둘만의 데이트를 시작해 보세요.'
  const route = travelOn() && travel.state.result?.routes.get(drawResult.id)
  const travelResult = byId('draw-travel')
  travelResult.hidden = !route || route.status !== 'ok'
  travelResult.textContent = route?.status === 'ok'
    ? `${stations.get(travelOrigin()).name}에서 예상 ${route.minutes}분 · ${formatTravelTime(travel.state.result.queriedAt)} 조회 · ${travel.state.result.provider} · ${travel.state.result.basis} · 실시간 지연 미반영, 역→장소 도보 제외`
    : ''
  byId('draw-caption').textContent = '사진과 거리를 비교해 둘이 갈 곳을 골라요.'
  reveal.classList.add('landed')
  byId('open-draw-result').disabled = false
  const eligible = eligibleStations().filter((station) => station !== drawOrigin)
  const redraw = byId('redraw')
  redraw.hidden = false
  redraw.disabled = eligible.length < 2
  const remaining = eligible.filter((station) => !drawnStations.has(station)).length
  const redrawLabel = remaining === 1 ? '남은 역 뽑기' : !remaining ? '새로 한 바퀴 뽑기' : '다시 뽑기'
  redraw.setAttribute('aria-label', '손잡이 당겨 ' + redrawLabel)
  const drawRemaining = byId('draw-remaining')
  const nextRoundCount = eligible.length - 1
  const previousStation = recentDraws[0]
  drawRemaining.textContent = remaining
    ? `이번 뽑기에서 아직 안 나온 역 ${remaining}곳 · 다음 뽑기에서 역마다 1/${remaining}`
    : `모든 후보 역을 한 번씩 뽑았어요. 다음 뽑기는 직전에 나온 역을 제외한 ${nextRoundCount}곳에서 시작해요. ${stationMapQuery(previousStation)} 제외 · 역마다 1/${nextRoundCount}`
  if (eligible.length === 1) drawRemaining.textContent = '현재 조건에서 뽑을 수 있는 역이 한 곳이에요.'
  drawRemaining.hidden = !eligible.length
  const origin = byId('draw-origin')
  origin.hidden = !drawOrigin
  origin.textContent = drawOrigin ? `현재 코스의 역 제외 · ${stationMapQuery(drawOrigin)}` : ''
  const counts = courseCategories.map(([key, label]) => ({
    label,
    count: courseCandidates(drawResult, key).length,
  }))
  const summary = formatCandidateCounts(counts)
  const mapSearch = byId('draw-map-search')
  const stationQuery = stationMapQuery(drawResult)
  const stationLabel = summary ? '역 위치' : '역 주변 검색'
  mapSearch.replaceChildren(mapProviderLinks(stationQuery + ' ' + stationLabel, { query: stationQuery }, stationLabel))
  if (drawResult.lines.includes('자기부상철도')) mapSearch.append(maglevGuideLink())
  for (const [index, { label, count }] of counts.entries()) {
    if (count) continue
    mapSearch.append(mapProviderLinks(`${stationQuery} 주변 ${label} 검색`, { query: stationQuery + ' ' + courseCategories[index][2] }, label + ' 검색'))
  }
  mapSearch.hidden = false
  refreshDrawCourseNotice(counts)
  const history = byId('recent-draws')
  const duplicateNames = new Set(recentDraws.filter((station, index) =>
    recentDraws.findIndex((other) => stationDisplayName(other) === stationDisplayName(station)) !== index)
    .map(stationDisplayName))
  history.replaceChildren(...recentDraws.filter((station) => station !== drawResult).map((station) => {
    const button = document.createElement('button')
    button.type = 'button'
    const lineName = drawLine(station).name
    const name = stationDisplayName(station)
    button.textContent = duplicateNames.has(name) ? `${name} · ${lineName}` : name
    button.setAttribute('aria-label', `${name} · ${lineName}`)
    button.addEventListener('click', () => {
      drawResult = station
      showWinner(true)
      byId('open-draw-result').focus()
    })
    return button
  }))
  history.hidden = !history.childElementCount
}

function clearDrawMotion() {
  if (drawAnimation) {
    drawAnimation.onfinish = null
    drawAnimation.cancel()
    drawAnimation = null
  }
  byId('draw-reel').querySelectorAll('.draw-preview-row').forEach((row) => row.remove())
  reveal.classList.remove('spinning')
  cancelLevers()
}

function revealResult() {
  if (!reveal.open || !drawResult || reveal.classList.contains('landed')) return
  clearDrawMotion()
  const skip = byId('skip-draw')
  const moveFocus = document.activeElement === skip
  skip.hidden = true
  drawnStations.add(drawResult)
  const previous = recentDraws.indexOf(drawResult)
  if (previous !== -1) recentDraws.splice(previous, 1)
  recentDraws.unshift(drawResult)
  recentDraws.splice(5)
  showWinner()
  if (moveFocus) byId('open-draw-result').focus()
}

function drawStation(previousWinner = null, trigger = null) {
  if (drawing) return
  clearDrawMotion()
  for (const animation of byId('draw-reel').getAnimations?.() ?? []) animation.cancel()
  const candidates = eligibleStations()
  if (!reveal.open) drawOrigin = candidates.includes(previousWinner) ? previousWinner : null
  const eligible = candidates.filter((station) => station !== drawOrigin)
  if (!eligible.length) return
  if (!reveal.open) drawnStations.clear()
  let pool = eligible.filter((station) => station !== previousWinner && !drawnStations.has(station))
  if (!pool.length) {
    drawnStations.clear()
    recentDraws.length = 0
    pool = eligible.length > 1 ? eligible.filter((station) => station !== previousWinner) : eligible
  }
  drawResult = pool[Math.floor(Math.random() * pool.length)]
  drawing = true
  if (trigger) drawTrigger = trigger
  refreshDrawPool()
  byId('open-draw-result').disabled = true
  byId('draw-announcement').textContent = ''
  byId('draw-station').setAttribute('aria-hidden', 'true')
  byId('draw-line').setAttribute('aria-hidden', 'true')
  byId('draw-coverage').hidden = true
  byId('draw-travel').hidden = true
  byId('draw-places').hidden = true
  const mapSearch = byId('draw-map-search')
  mapSearch.hidden = true
  mapSearch.replaceChildren()
  byId('draw-saved-course').hidden = true
  byId('draw-remaining').hidden = true
  byId('draw-origin').hidden = true
  reveal.classList.remove('landed')
  reveal.style.removeProperty('--draw-color')
  byId('draw-status').children[0].textContent = '다음 역은…'
  byId('draw-status').children[1].textContent = '어디일까?'
  byId('draw-lead').textContent = '둘만의 목적지를 찾고 있어요.'
  byId('draw-caption').textContent = '두근두근, 잠시만 기다려 주세요.'
  if (!reveal.open) {
    titleBeforeDraw = document.title
    recentDraws.length = 0
    reveal.returnValue = ''
    reveal.showModal()
  }
  setTabTitle('역 뽑는 중')
  byId('recent-draws').hidden = true
  byId('redraw').disabled = true
  reveal.scrollTop = 0
  showTicket(drawResult)
  byId('draw-line').textContent = '목적지를 찾는 중'

  const reel = byId('draw-reel')
  if (motionPreference.matches || pool.length === 1 || typeof reel.animate !== 'function') {
    revealResult()
    return
  }

  byId('skip-draw').hidden = false
  byId('draw-announcement').textContent = '역을 뽑는 중이에요.'
  reveal.style.setProperty('--draw-duration', '2000ms')
  const previews = pool.length === 2 ? pool : pool.filter((station) => station !== drawResult)
  let lastPreview = null
  let unseenPreviews = [...previews]
  const rows = []
  for (let frame = 0; frame < 18; frame += 1) {
    if (!unseenPreviews.length) unseenPreviews = [...previews]
    const options = unseenPreviews.filter((station) => station !== lastPreview)
    if (!options.length) unseenPreviews = previews.filter((station) => station !== lastPreview)
    const choices = unseenPreviews.filter((station) => station !== lastPreview)
    const choice = choices[Math.floor(Math.random() * choices.length)]
    const index = unseenPreviews.indexOf(choice)
    lastPreview = unseenPreviews.splice(index, 1)[0]
    const row = document.createElement('p')
    row.className = 'draw-preview-row'
    row.setAttribute('aria-hidden', 'true')
    row.textContent = stationDisplayName(lastPreview)
    rows.push(row)
  }
  reel.prepend(...rows)
  reveal.classList.add('spinning')
  drawAnimation = reel.animate([
    { transform: `translateY(${-100 * 1.5 / 21}%)` },
    { transform: `translateY(${-100 * 19.5 / 21}%)` },
  ], { duration: 2000, easing: 'cubic-bezier(.2,.65,.35,1)', fill: 'forwards' })
  drawAnimation.onfinish = revealResult
}

function nearbyCourseParams(station) {
  const params = new URLSearchParams({ radius: String(drawNearbyMeters) })
  for (const [key] of courseCategories) {
    const candidate = courseCandidates(station, key).find(isNearbyCandidate)
    if (candidate) params.set(key, placeKey(candidate))
  }
  return params
}

function finishDraw() {
  clearDrawMotion()
  for (const animation of byId('draw-reel').getAnimations?.() ?? []) animation.cancel()
  byId('skip-draw').hidden = true
  const winner = reveal.returnValue === 'course' ? drawResult : null
  drawResult = null
  drawing = false
  refreshDrawPool()
  if (winner) {
    const url = new URL(location.href)
    url.search = ''
    url.hash = ''
    url.searchParams.set('course', winner.id)
    history.pushState(null, '', url)
    setCoursePage(true)
    selectStation(winner, true, true, null, byId('nearby-course').checked)
  }
  else if (drawTrigger) {
    document.title = titleBeforeDraw
    drawTrigger.focus({ preventScroll: true })
  }
  drawTrigger = null
  drawOrigin = null
}


byId('skip-draw').addEventListener('click', revealResult)
byId('open-draw-result').addEventListener('click', () => reveal.close(eligibleStations().includes(drawResult) ? 'course' : ''))
byId('dismiss-draw').addEventListener('click', () => reveal.close())
reveal.addEventListener('close', finishDraw)

function zoom(factor, x = controls.width / 2, y = controls.height / 2) {
  if (!visible.length) return
  const next = Math.max(minimumMapScale(), Math.min(45, controls.scale * factor))
  controls.x += (x - controls.width / 2) * (1 / controls.scale - 1 / next)
  controls.y += (y - controls.height / 2) * (1 / controls.scale - 1 / next)
  controls.scale = next
  fitted = false
  drawMap()
}

byId('restore-omitted').addEventListener('click', () => {
  if (!selected) return
  const restored = visitOrder().filter((key) => omittedStops.has(key))
  if (!restored.length) return
  for (const key of restored) omissionSetters.get(key)(false)
  renderSharedCourseChanges()
  clearShareFeedback()
  renderCourseMap(selected)
  saveDraft(selected)
  const status = byId('course-restore-status')
  status.textContent = `${restored.length}개 분류를 다시 넣었어요.`
  status.hidden = false
  focusCourseStop(restored[0])
})

byId('reset-course').addEventListener('click', () => {
  if (!selected || !window.confirm('이 역에서 변경한 장소와 설정을 기본값으로 되돌릴까요?')) return
  customFormDrafts.clear()
  renderCourse(selected, stationMapQuery(selected), null)
  clearShareFeedback()
  const saved = saveDraft(selected, false)
  if (viewingSharedCourse) {
    byId('share-status').textContent = '열어 본 코스를 기본값으로 되돌렸어요.'
    return
  }
  if (!saved) {
    byId('share-status').textContent = '화면만 기본 코스로 되돌렸어요. 아직 저장하지 못했어요.'
    return
  }
  try {
    const ids = editedCourseIds()
    if (ids === null) throw new Error('Saved-course list could not be read')
    const remaining = ids.filter((id) => id !== selected.id)
    localStorage.setItem(editedCoursesKey, JSON.stringify(remaining))
  } catch {
    showStorageRecovery('metadata')
  }
  renderSavedCourses()
  byId('share-status').textContent = '기본 코스로 되돌렸어요.'
})

byId('open-local-course').addEventListener('click', () => {
  if (selected && viewingSharedCourse) {
    if (byId('result').classList.contains('course-page')) {
      const url = new URL(location.href)
      url.search = new URLSearchParams({ course: selected.id }).toString()
      history.pushState(history.state, '', url.href)
    }
    selectStation(selected, true)
  }
})

byId('open-updated-course').addEventListener('click', () => {
  if (!selected || viewingSharedCourse) return
  // Read before clearing this screen's pending form, then reuse that successful read.
  const latest = readDraft(selected.id)
  if (!draftReadFailed) selectStation(selected, true, true, null, false, latest)
})

byId('replace-updated-course')?.addEventListener('click', () => {
  if (!selected || viewingSharedCourse) return
  clearShareFeedback()
  if (saveDraft(selected, true, false, true)) {
    byId('share-status').textContent = byId('storage-recovery').hidden
      ? '현재 화면으로 저장본을 바꿨어요.' : '현재 화면은 저장했지만 최근 저장 목록을 갱신하지 못했어요.'
    focusSection(byId('share-status'))
  }
})

byId('save-shared-course').addEventListener('click', () => {
  if (!selected) return
  const savingCurrent = (openedSharedCourse !== null && courseParams().toString() !== openedSharedCourse)
    || !byId('shared-course-changes').hidden
  clearShareFeedback()
  const saved = saveDraft(selected, true, true)
  const status = byId('share-status')
  if (saved) {
    viewingSharedCourse = false
    renderSavedCourses()
    const savedCourse = readDraft(selected.id)
    renderCourse(selected, stationMapQuery(selected), new URLSearchParams(savedCourse?.course ?? courseParams()))
    const url = new URL(location.href)
    url.searchParams.delete('station')
    for (const key of courseQueryKeys) url.searchParams.delete(key)
    if (byId('result').classList.contains('course-page')) {
      url.searchParams.delete('view')
      url.searchParams.set('course', selected.id)
    }
    history.replaceState(history.state, '', url.href)
    status.textContent = savingCurrent ? '현재 코스를 이 기기에 저장했어요.' : '받은 코스를 이 기기에 저장했어요.'
    status.focus({ preventScroll: true })
    byId('shared-course-actions').hidden = true
    updateCourseContext()
  } else {
    status.textContent = '이 기기에 코스를 저장하지 못했어요. 코스 링크를 복사해 보관할 수 있어요.'
  }
})

function sharedCourseUrl() {
  const url = new URL(location.href)
  url.search = ''
  url.hash = ''
  url.searchParams.set('station', selected.id)
  if (byId('result').classList.contains('course-page')) url.searchParams.set('view', 'course')
  for (const [key, value] of courseParams({ includePreferences: false, preserveUnresolved: false })) url.searchParams.set(key, value)
  return url.href
}

function recoveryCourseUrl() {
  const url = new URL(location.href)
  url.search = new URLSearchParams({ station: selected.id, view: 'course', ...Object.fromEntries(courseParams()) }).toString()
  url.hash = ''
  return url.href
}

byId('copy-recovery-link').addEventListener('click', (event) => {
  if (selected) copyResult(recoveryCourseUrl(), '링크', event.currentTarget)
})
byId('copy-recovery-text').addEventListener('click', (event) => {
  if (selected) copyResult(courseText({ includeCourseLink: false }) + '\n\n복구용 링크\n' + recoveryCourseUrl(), '코스 텍스트', event.currentTarget)
})
byId('retry-course-storage').addEventListener('click', () => {
  if (!selected) return
  const retryKind = byId('storage-recovery').dataset.kind
  if (retryKind === 'read') {
    readDraft(selected.id)
    if (draftReadFailed) return
    try { localStorage.getItem(editedCoursesKey) }
    catch { showStorageRecovery('read'); return }
    byId('storage-recovery').hidden = true
    renderSavedCourses()
    if (viewingSharedCourse) {
      refreshSharedSaveActions()
      byId('share-status').textContent = '이 기기의 저장본을 다시 확인했어요.'
      focusSection(byId('share-status'))
    }
    else selectStation(selected, true)
  } else if (viewingSharedCourse) byId('save-shared-course').click()
  else if (saveDraft(selected)) {
    byId('share-status').textContent = !byId('storage-recovery').hidden
      ? '코스는 저장했지만 최근 저장 목록을 아직 갱신하지 못했어요.'
      : retryKind === 'metadata' ? '최근 저장 목록을 갱신했어요.' : '현재 코스를 이 기기에 저장했어요.'
    focusSection(byId('share-status'))
  }
})

byId('share-station').addEventListener('click', (event) => {
  if (!selected) return
  copyResult(sharedCourseUrl(), '링크', event.currentTarget)
})

byId('share-course-primary').addEventListener('click', (event) => {
  if (!selected) return
  if (typeof navigator.share === 'function' && byId('share-local-note').hidden) {
    shareCourseOnDevice(event.currentTarget)
  } else {
    copyResult(courseText({ includeCourseLink: byId('share-local-note').hidden }), '코스 텍스트', event.currentTarget)
  }
})

byId('copy-course').addEventListener('click', (event) => {
  if (selected) copyResult(courseText(), '코스 텍스트', event.currentTarget)
})

byId('share-device').addEventListener('click', (event) => shareCourseOnDevice(event.currentTarget))

async function shareCourseOnDevice(trigger) {
  if (!selected) return
  clearShareFeedback()
  const attempt = copyAttempt
  const text = courseText({ includeCourseLink: byId('share-local-note').hidden })
  try {
    await navigator.share({ title: byId('station-name').textContent + ' 데이트 코스', text })
  } catch (error) {
    if (error?.name !== 'AbortError' && attempt === copyAttempt) copyResult(text, '코스 텍스트', trigger)
  }
}

function courseText({ includeCourseLink = true } = {}) {
  const heading = byId('station-name').textContent
  const queryPrefix = stationMapQuery(selected)
  const lineNames = selected.lines.map((id) => lines.get(id).name).join(', ')
  const header = [`${heading} 데이트 코스`, `노선 ${lineNames}`]
  const mapLinks = [`역 위치 ${naverSearchUrl(queryPrefix)}`]
  if (selected.lines.includes('자기부상철도')) mapLinks.push('자기부상열차 운행 안내\n' + maglevGuideUrl)
  if (courseRadius.value) header.push(`후보 거리 ${courseRadius.selectedOptions[0].textContent}`)
  const courseDistance = byId('course-distance')
  if (!courseDistance.hidden) header.push(courseDistance.textContent)
  else if (courseSelection.size) header.push('직선 거리를 계산할 수 있는 구간이 없어요.')
  const activeStops = visitOrder().filter((key) => !omittedStops.has(key))
  const pendingStops = activeStops.length - courseSelection.size
  const selectedStops = [...courseSelection.values()]
  const places = selectedStops.map((stop) => [stop.name, stop.address])
  if (pendingStops) header.push(`${visitCountText(places, '선택한 장소', '선택한 방문')} · 후보 없는 항목 ${pendingStops}개`)
  else if (hasRepeatedPlaces(places)) header.push(visitCountText(places))
  const transitStops = selectedStops.filter((stop) => stop.access === 'transit').length
  if (transitStops) header.push(`대중교통으로 이동할 장소 ${transitStops}곳`)
  const unmeasuredStops = selectedStops.filter((stop) => stop.access !== 'transit' && stop.meters === undefined).length
  if (unmeasuredStops) header.push(`역에서 거리를 확인할 수 없는 선택 장소 ${unmeasuredStops}곳`)
  if (viewingSharedCourse) {
    const changed = activeStops.filter((key) => unresolvedSharedPlaces.has(key)).map((key) => categoryLabels.get(key))
    if (changed.length) header.push(`원래 장소를 찾지 못해 현재 후보로 공유한 항목 · ${changed.join(', ')}`)
  }
  const text = [header.join('\n')]
  if (!activeStops.length) text.push('코스에 추가된 장소가 없어요.')
  for (const [index, key] of activeStops.entries()) {
    const stop = courseSelection.get(key)
    const number = `${index + 1}. `
    if (stop) {
      const label = number + stop.category + ' · ' + stop.name
      const distance = stop.access === 'transit' ? '대중교통 이동'
        : stop.meters === undefined ? '거리 미확인' : '역에서 ' + straightDistance(stop.meters)
      const mapLabel = stop.mapSearch ? '출발점 지도' : '지도'
      const guide = stop.guideUrl ? [stop.name + ' 공식 방문 안내', stop.guideUrl] : []
      text.push([label, stop.description, stop.address, distance].filter(Boolean).join('\n'))
      const mapReference = number + stop.category + ' · ' + mapLabel
      mapLinks.push([mapReference + (stop.mapSearch ? '\n' : ' ') + naverSearchUrl(stop.query), ...guide].join('\n'))
    } else {
      const [, category, query] = courseCategories.find(([categoryKey]) => categoryKey === key)
      const distanceNote = courseRadius.value && courseCandidates(selected, key).length
        ? `코스 후보 없음 (${courseRadius.selectedOptions[0].textContent})`
        : ''
      text.push([
        number + category + ' · 네이버 지도에서 주변 검색',
        distanceNote,
      ].filter(Boolean).join('\n'))
      mapLinks.push(number + category + ' · 주변 검색 ' + naverSearchUrl(queryPrefix + ' ' + query))
    }
  }
  text.push('지도·방문 안내\n' + mapLinks.join('\n'))
  if (includeCourseLink) {
    const openCourseLabel = byId('share-local-note').hidden ? '코스 열기' : '코스 열기 (원래 기기에서만)'
    text.push(openCourseLabel + '\n' + sharedCourseUrl())
  }
  return text.join('\n\n')
}

let copyAttempt = 0
let manualCopyTrigger = null

function clearShareFeedback() {
  copyAttempt += 1
  manualCopyTrigger = null
  byId('share-status').textContent = ''
  byId('manual-copy').hidden = true
  byId('manual-copy-value').value = ''
}

function dismissManualCopy() {
  const trigger = manualCopyTrigger
  clearShareFeedback()
  if (trigger && (trigger.id === 'share-course-primary' || byId('course-tools').open || (byId('storage-recovery').contains(trigger) && !byId('storage-recovery').hidden))) trigger.focus()
  else byId('course-tools').querySelector('summary').focus()
}

byId('dismiss-manual-copy').addEventListener('click', dismissManualCopy)
byId('select-manual-copy').addEventListener('click', () => {
  const field = byId('manual-copy-value')
  field.focus()
  field.select()
  field.scrollTop = 0
  field.scrollLeft = 0
})
byId('manual-copy').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  event.preventDefault()
  dismissManualCopy()
})

async function copyResult(value, label, trigger) {
  clearShareFeedback()
  const attempt = copyAttempt
  const station = selected
  const status = byId('share-status')
  const isCurrent = () => selected === station && attempt === copyAttempt
  try {
    await navigator.clipboard.writeText(value)
    if (isCurrent()) status.textContent = `${label}를 복사했어요.`
  } catch {
    if (!isCurrent()) return
    manualCopyTrigger = trigger
    byId('manual-copy-label').textContent = label === '링크' ? '복사할 코스 링크' : '복사할 코스 텍스트'
    status.textContent = '아래에서 내용을 직접 복사할 수 있어요.'
    const field = byId('manual-copy-value')
    field.value = value
    byId('manual-copy').hidden = false
    field.focus()
    field.select()
    field.scrollTop = 0
    field.scrollLeft = 0
  }
}

for (const id of ['open-settings', 'course-open-settings']) {
  byId(id).addEventListener('click', (event) => {
    event.currentTarget.focus({ preventScroll: true })
    drawSettings.showModal()
  })
}

for (const [id, event] of [['travel-enabled', 'change'], ['travel-origin', 'input'], ['travel-limit', 'change']]) {
  byId(id).addEventListener(event, () => {
    refreshDrawPool()
    saveDrawPreferences()
  })
}
byId('travel-search').addEventListener('click', () => {
  if (!travelOn() || !travelOrigin() || travel.state.status === 'loading') return
  travel.load({ origin: travelOrigin(), maxMinutes: Number(byId('travel-limit').value),
    candidates: baseEligibleStations().map(station => station.id), requestedAt: new Date().toISOString() })
})
byId('travel-cancel').addEventListener('click', () => travel.reset('cancelled'))
byId('travel-clear').addEventListener('click', () => {
  byId('travel-enabled').checked = false
  refreshDrawPool()
  saveDrawPreferences()
  byId('travel-enabled').focus()
})

byId('show-all').addEventListener('click', () => setAll(true))
byId('hide-all').addEventListener('click', () => setAll(false))

byId('draw-from-course').addEventListener('click', (event) => drawStation(selected, event.currentTarget))
for (const id of ['complete-course', 'nearby-course']) {
  byId(id).addEventListener('change', () => {
    refreshDrawPool()
    if (!stationSearchResults.hidden) renderStationMatches()
    saveDrawPreferences()
  })
}
byId('clear-place-condition').addEventListener('click', () => {
  byId('complete-course').checked = false
  const nearby = byId('nearby-course')
  nearby.checked = false
  nearby.dispatchEvent(new Event('change'))
  byId('draw').focus()
})
byId('center-station').addEventListener('click', () => {
  if (!selected) return
  centerStation(selected)
  drawMap()
})
byId('show-station-on-map').addEventListener('click', () => {
  if (!selected) return
  if (byId('draw-page').hidden) returnToDraw()
  keyboardStation = selected
  centerStation(selected)
  drawMap()
  focusSection(markers.get(selected.id).marker)
})
byId('open-saved-courses').addEventListener('click', () => {
  const saved = byId('saved-courses')
  if (saved.hidden) return
  if (byId('draw-page').hidden) returnToDraw()
  saved.open = true
  saved.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  focusSection(saved.querySelector('summary'))
})
function fitMapArea(stationList) {
  fitNetwork(stationList)
  fitted = false
  drawMap()
}
byId('fit-seoul').addEventListener('click', () => {
  fitMapArea(visible.filter(isInCentralSeoul))
})
byId('fit-selected').addEventListener('click', () => fitMapArea(visible.filter(hasEnabledLine)))
byId('fit').addEventListener('click', () => { fitNetwork(); drawMap() })
byId('zoom-in').addEventListener('click', () => zoom(1.5))
byId('zoom-out').addEventListener('click', () => zoom(1 / 1.5))
map.addEventListener('keydown', (event) => {
  if (event.target !== map || !visible.length || event.ctrlKey || event.metaKey || event.altKey) return
  if (['+', '=', '-'].includes(event.key)) {
    event.preventDefault()
    zoom(event.key === '-' ? 1 / 1.5 : 1.5)
    return
  }
  if (!Object.hasOwn(arrowOffsets, event.key)) return
  event.preventDefault()
  const [x, y] = arrowOffsets[event.key]
  controls.x += x * 48 / controls.scale
  controls.y += y * 48 / controls.scale
  fitted = false
  drawMap()
})
map.addEventListener('wheel', (event) => {
  if (!event.ctrlKey) return
  event.preventDefault()
  const rect = map.getBoundingClientRect()
  zoom(Math.exp(-event.deltaY * .015), event.clientX - rect.left, event.clientY - rect.top)
}, { passive: false })
map.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'touch') {
    mapTouches.set(event.pointerId, [event.clientX, event.clientY])
    if (mapTouches.size > 1) {
      drag = null
      moved = true
      for (const pointerId of mapTouches.keys()) map.setPointerCapture(pointerId)
      updatePinch()
      return
    }
  }
  if (!event.isPrimary || event.button !== 0) return
  moved = false
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, originX: controls.x, originY: controls.y }
})
map.addEventListener('pointermove', (event) => {
  if (mapTouches.has(event.pointerId)) {
    mapTouches.set(event.pointerId, [event.clientX, event.clientY])
    if (mapTouches.size > 1) {
      updatePinch()
      return
    }
  }
  if (drag?.id !== event.pointerId) return
  const dx = event.clientX - drag.x
  const dy = event.clientY - drag.y
  if (!moved && Math.hypot(dx, dy) < 5) return
  if (!moved) map.setPointerCapture(event.pointerId)
  moved = true
  fitted = false
  controls.x = drag.originX - dx / controls.scale
  controls.y = drag.originY - dy / controls.scale
  map.classList.add('dragging')
  drawMap()
})
function updatePinch() {
  const [[firstX, firstY], [secondX, secondY]] = [...mapTouches.values()]
  const distance = Math.max(1, Math.hypot(firstX - secondX, firstY - secondY))
  const rect = map.getBoundingClientRect()
  const x = (firstX + secondX) / 2 - rect.left
  const y = (firstY + secondY) / 2 - rect.top
  if (pinch) {
    controls.x += (pinch.x - x) / controls.scale
    controls.y += (pinch.y - y) / controls.scale
    zoom(distance / pinch.distance, x, y)
  }
  pinch = { x, y, distance }
}
function stopDragging(event) {
  if (event.type === 'lostpointercapture' && event.target !== map) return
  if (event.type === 'pointercancel') moved = true
  if (mapTouches.delete(event.pointerId)) {
    pinch = null
    if (mapTouches.size > 1) updatePinch()
  }
  if (drag?.id !== event.pointerId) return
  drag = null
  map.classList.remove('dragging')
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) map.addEventListener(event, stopDragging)
map.addEventListener('pointerleave', (event) => {
  if (!map.hasPointerCapture(event.pointerId)) stopDragging(event)
})

function sizeMap({ width, height }) {
  if (!width || !height) return
  controls.width = width
  controls.height = height
  map.setAttribute('viewBox', `0 0 ${width} ${height}`)
}
sizeMap(map.getBoundingClientRect())
new ResizeObserver(([entry]) => {
  sizeMap(entry.contentRect)
  if (fitted) fitNetwork()
  drawMap()
}).observe(map)

const mapTools = document.querySelector('.map-tools')
const mapTitle = document.querySelector('.map-title')
function arrangeMapTools() {
  const panel = map.parentElement.getBoundingClientRect()
  if (!panel.height) return
  const titleBottom = mapTitle.getBoundingClientRect().bottom - panel.top
  const toolsHeight = mapTools.getBoundingClientRect().height
  const fitsBelowTitle = titleBottom + toolsHeight + 12 <= panel.height
  const leavesMapCenter = toolsHeight + 24 <= panel.height / 2
  mapTools.classList.toggle('map-tools-flow', !fitsBelowTitle || !leavesMapCenter)
}
if (mapTools && mapTitle) {
  const mapToolsObserver = new ResizeObserver(arrangeMapTools)
  for (const element of [map, mapTitle, mapTools]) mapToolsObserver.observe(element)
  arrangeMapTools()
}
restoreDrawPreferences()
renderSavedCourses()
refreshFilters()

function setCoursePage(open) {
  closeMapPlace()
  if (!open) renderNaverCourseMap(null)
  byId('draw-page').hidden = open
  byId('result').classList.toggle('course-page', open)
  openPhotoCourse.hidden = open
  byId('station-name').setAttribute('aria-level', open ? '1' : '2')
  byId('back-to-draw').parentElement.hidden = !open
  const editor = byId('course-settings')
  byId(open ? 'course-overview' : 'manual-copy').after(editor)
  editor.querySelector('summary').textContent = open ? '거리·순서 편집 닫기' : '이 코스 편집'
}

function returnToDraw() {
  courseActionReturn = null
  byId('return-to-course-editor').hidden = true
  const url = new URL(location.href)
  url.search = ''
  url.hash = ''
  history.pushState(null, '', url)
  setCoursePage(false)
  setTabTitle()
  byId('result').hidden = true
  window.scrollTo(0, 0)
  byId('draw').focus({ preventScroll: true })
}

byId('back-to-draw').addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  returnToDraw()
})

function restorePage(initial = false) {
  if (reveal.open) {
    drawTrigger = null
    reveal.close('')
    drawing = false
  }
  const params = new URLSearchParams(location.search)
  const localId = params.get('course')
  const stationId = localId ?? params.get('station')
  const linkedStation = stations.get(stationId)
  const coursePage = Boolean(linkedStation && (localId || params.get('view') === 'course'))
  const displayChanged = coursePage !== byId('result').classList.contains('course-page')
  setCoursePage(coursePage)
  if (linkedStation) {
    const origin = history.state?.sharedCourseOrigin
    // A display-only history step keeps the current edit's temporary fields, never another course's.
    const sameSharedEdit = !initial && displayChanged && !localId && viewingSharedCourse && linkedStation === selected &&
      origin?.station === linkedStation.id && origin.course === openedSharedCourse
    selectStation(linkedStation, true, !initial, localId ? null : params, false, undefined, sameSharedEdit)
    return
  }
  byId('invalid-course-link').hidden = stationId === null
  if (initial && stationId === null) {
    const draft = readDraft()
    if (draft) selectStation(stations.get(draft.station), true, false)
  } else {
    byId('result').hidden = true
    if (stationId === null) {
      const target = byId('draw').disabled ? byId('open-settings') : byId('draw')
      target.focus({ preventScroll: true })
      requestAnimationFrame(() => {
        if (byId('result').hidden && document.activeElement === target) {
          target.scrollIntoView({ block: 'center', behavior: 'instant' })
        }
      })
    }
  }
  setTabTitle()
}

window.addEventListener('popstate', () => restorePage())
restorePage(true)
