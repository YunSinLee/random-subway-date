# 모바일 화면 단순화 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 680px 이하에서 홈을 뽑기/노선도 두 화면으로 나누고, 코스 페이지를 카드 3장 + 하단 [코스 공유][⋯]로 줄인다.

**Architecture:** 기존 `index.html`/`app.js`/`style.css` 안에서 `@media (max-width: 680px)` CSS와 작은 JS 분기만 더한다. 홈 화면 상태는 `body[data-view="draw|map"]`(URL 해시 `#map`에서 유도), 접는 묶음은 `<details class="mobile-fold">`(PC에서는 항상 열림, summary 숨김)로 만든다.

**Tech Stack:** 정적 HTML/CSS/ES module, Playwright 브라우저 검사(`scripts/check-browser.cjs`).

**Spec:** `docs/superpowers/specs/2026-12-09-mobile-simplify-design.md`

## Global Constraints

- 모바일 기준은 기존과 같은 `max-width: 680px`. 681px 이상 화면의 DOM 순서·보이는 요소·동작은 바뀌지 않는다.
- 기능 삭제 금지: 모바일에서 숨긴 모든 동작은 다른 경로(⋯, [바꾸기] 창, [지도], 노선도 화면)로 도달 가능해야 한다.
- 저장·공유 데이터 형식과 URL 형식(`?course=`, `?station=`, 공유 파라미터) 변경 금지.
- 데이터 손실 방지 안내(`#storage-recovery`, `#shared-course-actions`, `#updated-course-actions`)는 ⋯ 안에 넣지 않는다.
- 모바일 버튼 터치 영역 44px 이상, 새 버튼에는 접근 가능한 이름.
- 새 의존성 없음.

## 테스트 실행

```sh
python3 -m http.server 18474 --bind 0.0.0.0   # 이미 떠 있으면 생략
NODE_PATH=/tmp/subway-date-browser-check/node_modules node scripts/check-browser.cjs http://127.0.0.1:18474/
```

기준선: main `87b63d0`에서 통과(약 40초). Python 서버가 가끔 `ERR_CONNECTION_RESET`로 모듈 로딩을 실패시키므로, 시작 직후 "불러오지 못했어요" 실패는 한 번 재실행해서 재현될 때만 실제 실패로 본다.

## Review Focus

1. 모바일에서 ⋯가 닫힌 채 코드가 그 안의 버튼에 `focusSection`/`focus()`를 호출하는 경우 → ⋯가 열리고 초점이 가야 한다 (Task 3 테스트).
2. 모바일 뽑기 화면에서 시작 실패·후보 0개 안내(`#draw-pool`, `#clear-place-condition`)가 숨겨지는 경우 → 계속 보여야 한다 (Task 1 테스트).
3. 화면 회전·창 크기 변경으로 680px 경계를 넘는 경우 → `.mobile-fold`가 PC에서 다시 열려 있어야 한다 (Task 1 테스트).
4. 공유받은 코스(`?station=…&view=course`)를 모바일에서 열 때 → 저장 버튼과 공유 상태 안내가 ⋯ 밖에 보여야 한다 (Task 3 테스트).
5. 장소를 뺀(omit) 카드 → [바꾸기]·[지도] 없이 `추가하기`가 보여 다시 넣을 수 있어야 한다 (Task 3 테스트).

---

### Task 1: 모바일 홈 두 화면 + 접는 묶음 도우미

**Files:**
- Modify: `index.html` (슬롯머신 안에 모바일 전용 뽑기 버튼, 헤더 탭)
- Modify: `app.js` (`syncMobileView`, `mobileFold`, `returnToDraw`)
- Modify: `style.css` (`@media (max-width: 680px)` 블록)
- Test: `scripts/check-browser.cjs` (새 `checkMobileHome(browser)`, `main()`에 등록)

**Interfaces:**
- Produces: `syncMobileView(): void` — `document.body.dataset.view = location.hash === '#map' ? 'map' : 'draw'`; `hashchange`·`popstate`·`returnToDraw()` 끝에서 호출.
- Produces: `mobileFold(details: HTMLDetailsElement): HTMLDetailsElement` — `details.classList.add('mobile-fold')`, PC면 `open = true`; 모듈 수준 `matchMedia('(max-width: 680px)')` change 때 모든 `.mobile-fold`를 PC에서 `open = true`, 모바일로 넘어오면 `open = false`.
- Produces: `focusSection`이 대상의 가장 가까운 `.mobile-fold` 조상을 열고 나서 초점을 옮긴다.

- [ ] **Step 1: 실패하는 테스트 `checkMobileHome` 작성** (390×844, `hasTouch`, `isMobile`)

```js
await page.goto(home); await page.locator('#draw:enabled').waitFor()
assert.equal(await page.evaluate(() => document.body.dataset.view), 'draw')
assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)) // 스크롤 없음
for (const hidden of ['.slot-copy', '.draw-scope h2', '.map-jump', '#station-search', '.map-region', '#result', 'footer'])
  assert.ok(await page.locator(hidden).first().isHidden(), hidden)
for (const shown of ['.slot-machine', '#draw', '#draw-start', '#open-settings', '#draw-pool'])
  assert.ok(await page.locator(shown).isVisible(), shown)
await page.locator('.topbar-nav a[href="#map"]').tap()
assert.equal(await page.evaluate(() => document.body.dataset.view), 'map')
assert.ok(await page.locator('.slot-machine').isHidden())
assert.ok(await page.locator('#station-search').isVisible() && await page.locator('#map').isVisible())
assert.equal(await page.locator('.topbar-nav a[href="#map"]').getAttribute('aria-current'), 'page')
await page.goBack(); assert.equal(await page.evaluate(() => document.body.dataset.view), 'draw')
await page.locator('#draw-start').tap(); await page.locator('#draw-reveal[open]').waitFor()
// 경계 넘기: PC 크기로 바꾸면 .mobile-fold는 모두 열린다
await page.setViewportSize({ width: 1024, height: 800 })
assert.ok(await page.evaluate(() => [...document.querySelectorAll('.mobile-fold')].every(d => d.open)))
```

그리고 1280×900에서 `.slot-copy`, `.draw-scope h2`, `.map-region`이 보이고 `#draw-start`가 숨겨져 있는지(PC 불변) 확인.

- [ ] **Step 2: 실행해서 실패 확인** — Expected: `body.dataset.view`가 `undefined`라서 첫 assert 실패.

- [ ] **Step 3: 구현**
  - `index.html`: 기존 비활성 `<button class="primary" disabled>이 역으로 코스 보기…` 옆에 `<button type="button" id="draw-start" class="primary mobile-only" disabled data-startup-disabled>역 뽑기</button>` 추가. 모바일에서는 비활성 장식 버튼을 숨기고 `#draw-start`만 보인다. `#draw-start` 클릭 → `byId('draw').click()`.
  - 헤더 탭 `aria-current="page"`는 `syncMobileView`가 맞춘다.
  - CSS(모바일): `body[data-view="draw"]`에서 `.slot-copy, .stage-label, .stage-caption, .map-jump, #station-search, #saved-courses, .map-region, #result:not(.course-page), footer, #invalid-course-link`(링크 오류는 보이게 예외) 숨김; `.draw-scope`는 `#open-settings`만 남기고 숨김; 슬롯 화면은 `min-height: calc(100dvh - 헤더 높이)` 안에 맞춘다. `body[data-view="map"]`에서 `.slot-screen` 숨김. `.mobile-only`는 PC에서 `display: none`. PC용 `.mobile-fold > summary { display: none }`.
  - `#draw-pool`, `#clear-place-condition`은 뽑기 화면에 계속 보인다(Review Focus 2).

- [ ] **Step 4: 전체 검사 실행** — Expected: `Passed: …` 마지막 줄까지 통과. 기존 모바일 검사가 숨긴 요소(노선도·검색·`#open-settings` 위치 등) 때문에 깨지면, 그 검사에서 먼저 `#map` 탭으로 이동하도록 고친다. PC 검사의 단언은 약화하지 않는다.

- [ ] **Step 5: Commit** — `feat: 모바일 홈을 뽑기와 노선도 두 화면으로 분리`

### Task 2: 모바일에서 역을 고르면 코스 페이지로

**Files:**
- Modify: `app.js` (노선도 마커 `openStationCourse` 약 147행, 검색 결과 클릭 약 2458행, 저장 목록 버튼 약 698행, `show-station-on-map`·`open-saved-courses` 핸들러 약 3290–3316행)
- Test: `scripts/check-browser.cjs` (`checkMobileHome`에 이어서)

**Interfaces:**
- Consumes: `syncMobileView()` (Task 1)
- Produces: `openCoursePage(station): void` — 지금 저장 목록 버튼 클릭 본문(`?course=<id>` pushState → `setCoursePage(true)` → `selectStation(station, true)`)을 함수로 뺀 것. 저장 목록 버튼은 이 함수를 쓰도록 바꾼다.
- Produces: `isMobile(): boolean` — Task 1의 `matchMedia` 객체 `.matches`.

- [ ] **Step 1: 테스트 추가** — 노선도 화면에서 역 검색 `강남` → 첫 결과 tap → `page.url()`에 `course=0222`, `#result.course-page` 보임. 뒤로 가기 → 노선도 화면. 코스 페이지의 `노선도에서 역 보기` → `body.dataset.view === 'map'`이고 강남 마커에 초점. `저장 코스 목록 보기` → 노선도 화면에서 `#saved-courses[open]`. 1280px에서는 검색 결과 클릭이 지금처럼 홈 아래에 코스를 펼친다(`#result`에 `course-page` 클래스 없음).
- [ ] **Step 2: 실행해서 실패 확인** — Expected: URL에 `course=` 없음.
- [ ] **Step 3: 구현** — 마커·검색 결과 클릭에서 `resumeCurrentCourse` 검사 뒤 `if (isMobile()) return openCoursePage(station)`. `show-station-on-map`·`open-saved-courses`는 `returnToDraw()` 뒤 `history.replaceState(null, '', '#map'); syncMobileView()`.
- [ ] **Step 4: 전체 검사 통과 확인.**
- [ ] **Step 5: Commit** — `feat: 모바일에서 역을 고르면 코스 페이지로 이동`

### Task 3: 모바일 코스 페이지 단순화

**Files:**
- Modify: `index.html:137-285` (`.result-actions` 재배치)
- Modify: `app.js` `renderCourse` (카드 [지도] 묶음, 비교 창에 `빼기`·`직접 추가`)
- Modify: `style.css` (모바일 코스 페이지 블록)
- Test: `scripts/check-browser.cjs` (새 `checkMobileCourse(browser)`)

**Interfaces:**
- Consumes: `mobileFold(details)`, `focusSection`의 `.mobile-fold` 열기 (Task 1)
- Produces: `index.html`에 `<details id="course-more" class="mobile-fold"><summary aria-label="코스 동작 더 보기">⋯</summary>…</details>`. 안에 넣는 기존 요소(ID 그대로): `#show-station-on-map`, `#open-saved-courses`, `#draw-from-course`, `#course-draw-count`, `#course-draw-unavailable`, `#place-links`, `#course-tools`, `#course-walk`(구간별 도보 길찾기). 바깥에 남는 것: `#storage-recovery`, `#share-course-primary`, `#shared-course-actions`, `#updated-course-actions`, `#share-status`, `#return-to-course-editor`.
- Produces: 카드마다 `details.map-menu.mobile-fold > summary("지도") + .course-place-map`. `setOmitted`는 이 `details`를 숨긴다.

- [ ] **Step 1: 테스트 `checkMobileCourse` 작성** (390×844, `?course=0222`)

```js
const visible = await page.evaluate(() => [...document.querySelectorAll('#result a, #result button, #result summary, #result select, #result input')]
  .filter(e => e.checkVisibility()).length)
assert.ok(visible <= 15, `visible controls ${visible}`)
for (const hidden of ['#course-overview', '#station-stats', '#course-draw-count'])
  assert.ok(await page.locator(hidden).isHidden(), hidden)
const card = page.locator('#course [data-category="food"]')
assert.equal(await card.locator('summary:visible', { hasText: '장소 바꾸기' }).count(), 1)
assert.equal(await card.locator('.map-menu > summary:visible').count(), 1)
assert.ok(await card.locator('.course-place-map a').first().isHidden())
await card.locator('.map-menu > summary').tap()
await checkMapLinks(card.locator('.course-place-map'), /* 기존 food 검색어 */)
assert.ok(await card.locator('.course-stop-header button', { hasText: '빼기' }).isHidden())
// 비교 창 안에서 빼기 → 카드에 추가하기만 남음
await card.locator('summary', { hasText: '장소 바꾸기' }).tap()
await page.getByRole('dialog', { name: '먹거리 장소 비교' }).getByRole('button', { name: '먹거리 빼기' }).tap()
assert.ok(await card.getByRole('button', { name: '먹거리 추가하기' }).isVisible())
assert.ok(await card.locator('.map-menu').isHidden())
// 하단 고정 바
assert.ok(await page.locator('#share-course-primary').isVisible())
assert.ok(await page.locator('#draw-from-course').isHidden())
await page.locator('#course-more > summary').tap()
assert.ok(await page.locator('#draw-from-course').isVisible())
// 닫힌 ⋯ 안의 대상으로 초점 이동하면 ⋯가 열린다 (Review Focus 1)
await page.locator('#course-more > summary').tap() // 닫기
await page.locator('#course-context-action').tap()   // 대상: share-course-primary 또는 저장 동작
```

공유받은 코스(`?station=0222&view=course&food=…` 기존 공유 테스트의 URL 재사용)에서 `#save-shared-course`와 `#shared-course-state`가 ⋯를 열지 않아도 보인다(Review Focus 4). 1280px에서 `#course-overview`, 카드 지도 링크 3개, `#draw-from-course`가 바로 보이고 `#course-more > summary`가 숨겨져 있다(PC 불변).

- [ ] **Step 2: 실행해서 실패 확인** — Expected: visible controls가 15보다 큼.
- [ ] **Step 3: 구현**
  - CSS(모바일, `.course-page`): `#course-overview`, `#station-stats`, `#course-candidate-stats`, `#course-draw-count` 숨김. `#edit-course-summary`, `#show-course-location`은 ⋯ 안으로 옮기거나(DOM 이동) 모바일에서 숨기고 ⋯ 안에 같은 동작 버튼을 둔다 — 둘 중 단순한 쪽. `.result-actions`의 `#share-course-primary` + `#course-more`를 `position: sticky; bottom: 0` 바로.
  - 카드: 비교 창(`comparison` dialog, 코스 페이지에서만 생김)에 `빼기` 버튼(기존 `toggle`과 같은 처리 호출 후 창 닫기)과 `직접 추가` 버튼(창 닫고 `customEntry.open = true` 후 첫 입력에 초점)을 넣는다. 모바일에서 비교 창이 있는 카드는 헤더의 `빼기`와 닫힌 `customEntry` summary를 숨긴다. 후보가 1곳 이하라 비교 창이 없는 카드는 지금처럼 둔다. 뺀 카드는 헤더의 `추가하기`가 보인다.
  - `#course-more`는 `mobileFold`로 초기화.
- [ ] **Step 4: 전체 검사 통과 확인** — 기존 320/390px 코스 검사(`checkCourseSummaryEntry`, `checkCandidateComparison`, `checkSharedNavigation`, `checkUnsubmittedPlace` 등)가 숨긴 요소 때문에 깨지면, 모바일 경로(⋯ 열기, [지도] 열기, 비교 창의 빼기)를 거치도록 고친다. 단언 자체는 지우지 않는다.
- [ ] **Step 5: Commit** — `feat: 모바일 코스 페이지를 카드와 하단 동작으로 단순화`

### Task 4: 마무리 확인

- [ ] **Step 1:** 전체 검사 1회 통과, Orca 브라우저 390×844와 1280×900 스크린샷으로 홈 두 화면·코스 페이지·PC 불변 확인.
- [ ] **Step 2:** `docs/development.md` "구현한 기능" 표에 모바일 화면 구성 한 줄 추가.
- [ ] **Step 3: Commit** — `docs: 모바일 화면 구성 반영`
