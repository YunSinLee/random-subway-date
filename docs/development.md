# 개발 현황

## 구현한 기능

| 기능 | 현재 동작 |
| --- | --- |
| 역 뽑기 | 선택한 노선에서 역 하나를 같은 확률로 뽑습니다. 여러 노선이 지나는 역도 한 번만 포함합니다. 역 이름이 바뀌다가 당첨역에 멈추며, 모션 줄이기 설정에서는 결과를 바로 보여줍니다. |
| 뽑기 설정 | 노선 선택과 장소 후보 조건을 모달에서 바꿀 수 있습니다. 장소 조건은 세 분류의 기본 후보가 있는 역 또는 세 분류 모두 직선 800m 안에 후보가 있는 역으로 좁힙니다. |
| 출발역 이동시간 (draft) | 출발역·30/45/60분·조회 상태 UI와 안전한 후보 교집합 계약을 구현했습니다. 기본은 꺼짐이며, 승인된 API 상품·키·사용조건이 없어 실제 조회는 비활성입니다. [개발/연동 제한](travel-time.md)을 참고하세요. |
| 노선도와 역 검색 | 25개 노선의 고유 역 659곳을 표시합니다. 노선은 역 좌표를 직선으로 이은 도식입니다. 배경은 OpenStreetMap 타일을 사용하며, 타일 요청에 실패해도 노선과 역은 표시됩니다. 확대·축소와 드래그, 두 손가락 조작, 키보드 이동을 지원합니다. |
| 데이트 코스 | 뽑기 결과에서 별도 코스 페이지를 엽니다. 놀거리·먹거리·카페를 방문 순서대로 카드에 표시합니다. 등록한 장소 사진과 네이버 지도 출처를 표시하고, 사진이 없는 카드는 장소 정보만 표시합니다. 지도는 펼칠 때 불러오며, 역 주변 지도에 역과 좌표가 있는 장소를 방문 순서대로 표시하고, 번호를 누르면 장소 정보로 이동합니다. 놀거리·식당·카페 후보를 표시합니다. 후보와 방문 순서를 바꿀 수 있고, 후보 거리는 300m·500m·800m·1km 중에서 고를 수 있습니다. 버스나 셔틀이 필요한 장소는 이동 방법을 별도로 표시합니다. |
| 저장과 공유 | 편집한 코스는 해당 브라우저에 저장합니다. 공유 메뉴에서 코스와 네이버 지도 링크를 복사하거나 기기 공유를 이용할 수 있습니다. 로컬 서버에서 기기 공유를 쓰면 상대가 열 수 있는 장소 링크를 보냅니다. |

현재 데이터에는 모든 역에 세 분류의 후보가 한 곳 이상 있습니다. 이 집계에는 버스나 셔틀 이동이 필요한 직접 등록 후보도 포함합니다. 직선 800m 뽑기 조건은 각 분류에 거리를 확인할 수 있는 후보가 가까이 있는 경우에만 충족됩니다. 이 조건으로 제외된 역은 노선도에 점선 테두리로 표시합니다.

## 다음에 개발하거나 논의할 항목

| 항목 | 논의할 내용 |
| --- | --- |
| 지역별 뽑기 범위 | 노선 선택과 별도로 `서울만` / `서울·경기·인천` / `전철 전체`를 둘지 정합니다. 서울·경기·인천을 고르면 1호선을 켠 상태에서 천안·아산을 뽑기에서 제외할 수 있습니다. 역의 행정구역 데이터와 기본 설정이 필요합니다. |
| 출발역 기준 이동 시간 | draft의 UI·fixture 검증 이후, ODsay 전용 개발 앱·상품 접근성·현실적인 호출량·저장 허락·대기시간 정의·실제 역 코드 매핑과 표본 확인이 필요합니다. |
| 장소 후보 보강 | 자동 수집 후보 위주인 역부터 직접 등록 후보를 늘리고, 영업 여부와 데이트 코스로 방문할 만한지를 확인합니다. |
| 카카오맵 평점 활용 | 평점 데이터를 확보할 수 있는지, 후보 선별에 어떻게 반영할지 검토합니다. 현재 식당과 카페는 직선거리를 기준으로 제시합니다. |

## 데이터 출처와 갱신

### 전철역과 노선

역과 연결 데이터는 [subway-etl](https://github.com/minseok852/subway-etl#출처표시)에서 가져와 가공했습니다. 원천은 서울교통공사와 행정안전부의 공공누리 제1유형 데이터인 [열차운행시각표](https://www.data.go.kr/data/15098251/fileData.do), [전국도시철도역사정보 표준데이터](https://www.data.go.kr/data/15013205/standard.do), [역간거리 및 소요시간](https://data.seoul.go.kr/dataList/OA-12034/F/1/datasetView.do), [환승역거리 소요시간 정보](https://data.seoul.go.kr/dataList/OA-13290/F/1/datasetView.do) 등입니다. 일부 역 연결에는 원본의 추정치가 있습니다. 저장소 데이터는 GTX-A의 운정중앙~서울역과 수서~동탄을 별도 구간으로 표시합니다.

```sh
python3 scripts/import-network.py station_nodes.csv station_edges.csv
```

앱은 `data/network.js`의 노선에서 필터를 생성합니다. 노선마다 연결할 역 ID 쌍과 각 역의 `lines` 항목에 해당 노선 ID가 필요합니다.

### 장소 후보

직접 등록한 `data/places.js` 후보를 먼저 표시합니다. 등록한 놀거리가 없으면 직선 1km 안의 공원과 전통시장을 유형별 최대 세 곳 표시합니다. 주변 식당과 카페는 직선 800m 안에서 유형별 최대 세 곳을 보여주고, 여러 후보를 고를 때 서로 다른 주소를 우선합니다.

- 공원·시장은 2026-11-14에 내려받은 [전국도시공원정보표준데이터](https://www.data.go.kr/data/15012890/standard.do)와 [전국전통시장표준데이터](https://www.data.go.kr/data/15012894/standard.do)를 사용했습니다.
- 직접 등록한 공공도서관 좌표는 [전국도서관표준데이터](https://www.data.go.kr/data/15013109/standard.do)에서 가져왔습니다.
- 식당·카페는 [2026년 9월 소상공인시장진흥공단 상가(상권)정보](https://www.data.go.kr/data/15083033/fileData.do)의 서울·경기·인천·충남·강원 자료를 사용했습니다. 가져오기 스크립트에는 전국 ZIP 원본을 전달합니다.

```sh
python3 scripts/import-nearby.py parks 전국도시공원정보표준데이터.csv
python3 scripts/import-nearby.py markets 전국전통시장표준데이터.csv
python3 scripts/import-shops.py '소상공인시장진흥공단_상가(상권)정보_20260930.zip'
```

### 카드 사진

`data/place-photos.js`에 후보 데이터와 같은 장소 이름·주소, `assets/place-photos/`의 WebP 파일명, 네이버 장소 ID를 넣습니다. 장소 카드에서 **사진 출처 · 네이버 지도**를 누르면 해당 플레이스로 이동합니다. 사진 파일을 불러오지 못하면 사진 영역이 접힙니다.

전체 후보 데이터의 중복을 제거한 사진 현황과 미확보 장소 목록은 `node scripts/check-data.cjs --photo-coverage`로 출력합니다.

사진 파일을 여러 장 전달받으면 UTF-8 CSV에 `name,address,placeId,file` 열로 정리합니다. `name`과 `address`에는 미확보 목록의 값을 쓰고, `file`에는 CSV 기준 상대경로를 넣습니다. Node.js와 `cwebp`가 설치된 환경에서 다음 명령을 실행하면 WebP 썸네일과 출처가 함께 등록됩니다. 기존 장소의 사진도 같은 키로 갱신할 수 있습니다.

```sh
python3 scripts/import-place-photos.py /path/to/place-photos.csv
```

네이버 지도 공개 장소 페이지에서 사진을 확인하고 등록하려면 아래 명령을 사용합니다. 처음 실행할 때 브라우저 검증과 동일하게 Playwright와 Google Chrome을 준비합니다. 두 번째 인수로 한 번에 확인할 최대 장소 수를 지정할 수 있습니다. 이전에 확인한 장소는 진행 파일에 기록되고, 네이버가 HTTP 429를 반환하면 그 시점까지의 결과를 저장하고 종료합니다.

```sh
NODE_PATH=/tmp/subway-date-browser-check/node_modules node scripts/collect-place-photos.cjs /tmp/subway-date-photo-progress.json 24
```

### 지도 앱 링크와 아이콘

지도 링크는 서비스명 옆에 `assets/map-icons/`의 원본 이미지를 24 × 24px로 표시합니다.

송도달빛축제공원역의 랜드마크시티 3호 근린공원은 이름과 지번을 함께 검색하면 카카오맵에서 찾을 수 없어 [장소 ID 1783097407](https://map.kakao.com/link/map/1783097407)로 연결합니다. 공공데이터의 주소는 송도동 326이고 카카오맵의 표기는 송도동 328입니다.

| 서비스 | 원본 출처 |
| --- | --- |
| 네이버 지도 | [네이버 지도 서비스 소개](https://navercorp.com/service/map)에서 연결한 [NAVER Corp.의 Google Play 앱](https://play.google.com/store/apps/details?id=com.nhn.android.nmap)의 [앱 아이콘](https://play-lh.googleusercontent.com/URf_NsdR_zz2jAQFWHQf2ArOPdAa7n0Exolkm0h4ydFvmUMxG4puOam19EahHIge16Ojl0_jNRnoH1LRVad_SQ=w240-h480) |
| 카카오맵 | [카카오맵 바로가기 아이콘 안내](https://developers.kakao.com/docs/ko/kakaomap/common)에서 연결한 [공식 리소스](https://developers.kakao.com/tool/resource/map)의 [다운로드 파일](https://developers.kakao.com/tool/download/Kakao%20Map.zip)에 포함된 `kakaomap_basic.png` |
| Google 지도 | [Google LLC의 Google Play 앱](https://play.google.com/store/apps/details?id=com.google.android.apps.maps)의 [앱 아이콘](https://play-lh.googleusercontent.com/B8pdO_2K5nBsF0g1h6dKwV_jQFLP-XombGDEQGtJT-mw1EUKCKJpa9lBGCF4rP_MwCsozSXyvI3z19g9R3J4=w240-h480) |

Google Maps는 Google LLC의 상표입니다. 아이콘은 Google 지도를 여는 링크에 서비스명과 함께 표시합니다. 외부 배포 전에는 이 용도에 대한 아이콘 사용 승인을 확인해야 합니다. [Google 제품 연동 표시 안내](https://partnermarketinghub.withgoogle.com/brands/google/use-cases/product-co-branding/) · [Google 제품 아이콘 사용 승인 안내](https://partnermarketinghub.withgoogle.com/brands/google/branding-guidelines/how-to-show-googles-brand/)

## 역 상세의 네이버 지도

네이버 클라우드 Maps의 **Web Dynamic Map**을 활성화한 애플리케이션에 서비스 URL을 등록합니다. 로컬 확인에는 포트 번호 없이 `http://localhost`를 등록하고, 브라우저에서는 `http://localhost:18473`으로 접속합니다. 배포 시에는 배포 호스트를 등록합니다. [클라이언트 아이디 발급 안내](https://navermaps.github.io/maps.js.ncp/docs/tutorial-1-Getting-Client-ID.html)

`index.html`의 `naver-maps-client-id` 메타 태그에는 브라우저용 Client ID(`ncpKeyId`)를 설정합니다. Client Secret은 사용하지 않습니다. ID가 없거나 인증에 실패하면 기존 OpenStreetMap 기반 지도가 표시됩니다.

웹 지도는 역과 선택한 장소의 좌표에 마커를 표시하고, 연결 가능한 구간을 방문 순서에 따라 직선 점선으로 그립니다. Directions API가 제공하는 경로는 자동차용입니다. 실제 도보 경로는 좌표가 있는 구간을 네이버 지도 앱으로 전달해 확인합니다. [Directions 5](https://guide.ncloud-docs.com/docs/ko/maps-direction5-api) · [지도 앱 연동](https://guide.ncloud-docs.com/docs/ko/maps-url-scheme)

## 검증

데이터 갱신 후 역 ID, 노선 연결, 장소 좌표와 거리를 확인합니다. 보강할 역과 분류는 `--coverage-gaps`, 노선별 후보 수와 800m 조건 충족 수는 `--app-coverage`로 확인합니다.

```sh
node scripts/check-data.cjs
node scripts/check-data.cjs --coverage-gaps
node scripts/check-data.cjs --app-coverage
```

브라우저 검증에는 [README](../README.md#내-컴퓨터에서-실행하기)의 로컬 서버, Node.js와 npm, Google Chrome이 필요합니다. 테스트는 뽑기 연출, 장소 조건, 지도 조작, 코스 편집과 공유를 확인합니다. 기기 공유는 브라우저 API를 대역으로 검증합니다.

```sh
npm install --prefix /tmp/subway-date-browser-check playwright
NODE_PATH=/tmp/subway-date-browser-check/node_modules node scripts/check-browser.cjs
```
