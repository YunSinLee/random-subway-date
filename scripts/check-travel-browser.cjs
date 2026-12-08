// Synthetic responses only; never calls ODsay. Run against server/dev.cjs.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const home = process.argv[2] || 'http://127.0.0.1:18539/'
async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      let mode = 'ok', held, requests = []
      await page.route('**/api/subway-times', async route => {
        const query = route.request().postDataJSON()
        requests.push(query)
        if (mode === 'hold') { held = route; return }
        if (mode === 'limit') return route.fulfill({ status: 429, json: { error: 'limit' } })
        if (mode === 'network') return route.abort()
        const json = response(query, mode)
        await route.fulfill({ json })
      })
      await page.goto(home)
      await page.locator('#open-settings:enabled').waitFor()
      assert.equal(await page.locator('#draw').isEnabled(), true)
      const original = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key !== 'subway-date:draw-preferences')))
      await page.locator('#open-settings').click()
      await page.locator('#travel-enabled').check()
      assert.equal(await page.locator('#travel-limit').inputValue(), '45')
      assert.match(await page.locator('#travel-status').innerText(), /목록에서 선택/)
      const label = await page.locator('#travel-stations option').evaluateAll(options => options.find(o => o.value.startsWith('강남 ·')).value)
      await page.locator('#travel-origin').fill(label)
      assert.equal(await page.locator('#draw').isEnabled(), false)
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('1개 역'))
      // Fixture: 0151 exactly 45m; 0152 is 46m; every other station has no service.
      assert.match(await page.locator('#scope-count').innerText(), /1곳/)
      await page.locator('#finish-settings').click()
      await page.locator('#draw').click()
      await page.locator('#draw-reveal.landed').waitFor()
      assert.equal(await page.locator('#draw-station').innerText(), '시청역')
      assert.match(await page.locator('#draw-travel').innerText(), /예상 45분.*fixture/)
      await page.locator('#dismiss-draw').click()
      await page.locator('#open-settings').click()
      await page.locator('#travel-limit').selectOption('30')
      assert.match(await page.locator('#scope-count').innerText(), /미확인/)
      assert.equal(await page.locator('#draw').isEnabled(), false)
      mode = 'zero'
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('0개 역'))
      assert.match(await page.locator('#travel-status').innerText(), /경로 없음 659곳/)
      assert.match(await page.locator('#settings-pool').innerText(), /모두 충족하는 역이 없어요/)
      mode = 'limit'
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('한도'))
      assert.doesNotMatch(await page.locator('#scope-count').innerText(), /0곳/)
      mode = 'partial'
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('응답을 확인하지'))
      mode = 'network'
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('연결을 확인'))
      mode = 'hold'
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-cancel').hidden === false)
      assert.equal(await page.locator('#draw').isEnabled(), false)
      await page.locator('#travel-cancel').click()
      assert.match(await page.locator('#travel-status').innerText(), /취소/)
      await held.fulfill({ json: response(held.request().postDataJSON(), 'ok') }).catch(() => {})
      assert.match(await page.locator('#scope-count').innerText(), /미확인/)
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-cancel').hidden === false)
      await page.locator('#travel-limit').selectOption('60')
      await held.fulfill({ json: response(held.request().postDataJSON(), 'ok') }).catch(() => {})
      assert.match(await page.locator('#scope-count').innerText(), /미확인/)
      // A line change invalidates an already complete result and narrows the next request.
      mode = 'ok'
      await page.locator('#travel-limit').selectOption('45')
      await page.locator('#hide-all').click()
      await page.getByRole('checkbox', { name: '1호선', exact: true }).check()
      await page.locator('#nearby-course').check()
      await page.locator('#travel-search').click()
      await page.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('조회 · fixture'))
      assert.ok(requests.at(-1).candidates.length < 102)
      assert.equal(requests.at(-1).candidates.includes('0222'), false) // Gangnam is line 2.
      await page.locator('#travel-clear').click()
      assert.equal(await page.locator('#draw').isEnabled(), true)
      const after = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key !== 'subway-date:draw-preferences')))
      assert.deepEqual(after, original)
      await page.reload()
      await page.locator('#open-settings:enabled').waitFor()
      await page.locator('#open-settings').click()
      assert.equal(await page.locator('#travel-enabled').isChecked(), false)
      assert.equal(await page.locator('#travel-limit').inputValue(), '45')
      assert.equal(await page.locator('#travel-origin').inputValue(), label)
      assert.deepEqual(errors, [])
      await page.close()
      console.log(`Passed ${viewport.width}px: boundary winner, result basis, no-route/zero/error distinction, pending guard, retry, cancel, stale time response, line/place intersection, preferences and storage protection`)
    }
    const protectedPage = await browser.newPage({ reducedMotion: 'reduce' })
    const shared = new URL(home)
    shared.searchParams.set('station', '0222')
    shared.searchParams.set('view', 'course')
    shared.searchParams.set('activity', JSON.stringify(['공유 장소 원본', '공유 주소', '설명']))
    await protectedPage.goto(shared.href)
    await protectedPage.locator('#course-open-settings:enabled').waitFor()
    const pendingForm = protectedPage.locator('#course [data-category="food"] .custom-place')
    await pendingForm.locator('summary').click()
    await pendingForm.locator('input').first().fill('미제출 장소')
    await pendingForm.locator('input').nth(1).fill('미제출 주소')
    const beforeCourse = await protectedPage.locator('#course').innerText()
    const beforeUrl = protectedPage.url()
    const beforeStorage = await protectedPage.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage).filter(([key]) => key !== 'subway-date:draw-preferences'))))
    await protectedPage.locator('#course-open-settings').click()
    await protectedPage.locator('#travel-enabled').check()
    const origin = await protectedPage.locator('#travel-stations option').first().evaluate(option => option.value)
    await protectedPage.locator('#travel-origin').fill(origin)
    await protectedPage.locator('#travel-search').click()
    await protectedPage.waitForFunction(() => document.querySelector('#travel-status').textContent.includes('아직 준비되지'))
    await protectedPage.locator('#travel-clear').click()
    await protectedPage.locator('#finish-settings').click()
    assert.equal(protectedPage.url(), beforeUrl)
    assert.equal(await protectedPage.locator('#course').innerText(), beforeCourse)
    assert.equal(await pendingForm.locator('input').first().inputValue(), '미제출 장소')
    assert.equal(await pendingForm.locator('input').nth(1).inputValue(), '미제출 주소')
    assert.equal(await protectedPage.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage).filter(([key]) => key !== 'subway-date:draw-preferences')))), beforeStorage)
    await protectedPage.close()
    console.log('Passed: actual disabled server response; time exploration preserves shared source URL, course DOM, unsubmitted fields and saved drafts')
  } finally { await browser.close() }
}
function response(query, mode) {
  const routes = query.candidates.map(stationId => ({ stationId,
    ...(mode !== 'zero' && ['0151', '0152'].includes(stationId)
      ? { status: 'ok', minutes: stationId === '0151' ? 45 : 46 } : { status: 'no-route' }),
  }))
  return { ...query, routes: mode === 'partial' ? routes.slice(1) : routes,
    queriedAt: query.requestedAt, validUntil: new Date(Date.now() + 60000).toISOString(),
    provider: 'fixture (실제 API 아님)', basis: '테스트 시간표 · 환승 포함' }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
