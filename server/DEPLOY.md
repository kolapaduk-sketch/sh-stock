# SH STOCK 공개 시세 배포

## 기존 공개 사이트에서 확인한 내용

공개 GitHub Pages는 `index.html`과 `data.js`를 반환하지만, 기존 화면이 실시간 모드 진입에 쓰는 `api/ping`은 HTTP 404를 반환합니다. `api/ping`, `api/quotes`, `api/intraday`는 PC에서 실행하는 Python 서버가 제공하고, GitHub Pages는 정적 파일만 제공합니다. 공개 히트맵의 별도 예약 데이터는 Actions 실행과 파일 게시를 거칩니다. 공개 히트맵 파일 두 개에서 확인한 HTTP 캐시 수명은 300초입니다.

기준 스냅샷(2026-12-05)은 국내 주식 859개, 미국 주식 1,000개와 KOSPI, KOSDAQ, S&P 500, NASDAQ Composite, USD/KRW를 포함합니다. 새 서버의 허용 종목 목록은 Worker를 배포할 때 최신 저장소 스냅샷에서 생성합니다. 이후 스냅샷에 추가된 종목은 다음 Worker 배포까지 기존 데이터로 표시됩니다.

## 동작 방식

GitHub Pages는 Cloudflare Worker의 SSE 연결로 시세를 받습니다. Worker의 Durable Object 한 개가 요청을 모아 계약된 데이터 공급자를 조회하고, 종목별 캐시를 여러 방문자에게 공유합니다. 연결 중인 화면의 최대 60개 관심 종목·지수를 대상으로, 실시간 계약 데이터는 기본 10초 간격으로 공급자에 재확인합니다. 실제 표시 지연은 공급자, 계약, 거래 여부, 네트워크와 호출 한도에 따라 달라집니다. 공급자 지연이 있는 데이터와 장 마감 데이터의 조회 간격은 길어집니다.

시세에는 공급자가 준 데이터 시각, 실시간·지연·일마감 구분, 지연 분 수와 장 상태가 포함됩니다. SSE가 끊기면 브라우저가 REST를 조회하며 재연결합니다. 공급자 오류나 한도 초과 시 서버가 마지막으로 받은 시세를 일시 제공하고, 확보된 시세가 없으면 화면은 기존 예약 데이터를 사용합니다. 전체 시장 히트맵 집계, 추천 점수, 재무, 수급과 뉴스는 기존 수집 주기를 사용합니다. PC/LAN 접속의 기존 같은 주소 `api/` 연동도 사용할 수 있습니다.

## 1. 공급자 계약과 키 준비

Twelve Data는 미국 주식과 USD/KRW용으로 사용할 수 있습니다. 지수는 계약에 포함된 정확한 심볼을 설정합니다. 미국 주식의 실시간 범위가 전체 거래소 통합 시세인지, 특정 피드인지 계약에서 확인하세요. Twelve Data는 공개 배포에 재배포 권한 추가 계약 또는 별도 서면 허가를 요구하며, 현재 공개 카탈로그에서 한국 거래소는 EOD로 표시됩니다. [Twelve Data 약관](https://twelvedata.com/terms), [한국 거래소 카탈로그](https://twelvedata.com/exchanges?country=South+Korea)

국내 장중 시세는 KRX/코스콤 또는 해당 시세를 재배포할 권한이 있는 공급자와 계약해야 합니다. 이 사이트는 익명 브라우저가 HTTP와 SSE를 받으므로, 계약 시 **공개 웹 표시와 공개 HTTP/SSE 전달, 캐시, 사용 필드, 대상 종목·지수**를 명시해 승인받으세요. CORS는 브라우저의 교차 출처 허용 설정이며 데이터 재배포 제한이나 인증을 강제하지 않습니다. [KRX 데이터 수신방법](https://openapi.krx.co.kr/contents/OPP/DATA/OPPDATA003.jsp), [KRX 정보이용정책](https://data.krx.co.kr/inc/datasale/Market%20Data%20Usage%20Polices_ko.pdf?v=20230121_1#page=3), [코스콤 시세 API](https://koscom.gitbook.io/open-api/api/marketv3)

### 미국 주식·환율·계약 지수 직접 연동

| Worker 설정 | 값 |
| --- | --- |
| Secret `TWELVE_DATA_API_KEY` | 공개 재배포 허가가 적용된 Twelve Data 키 |
| Variable `TWELVE_DATA_REDISTRIBUTION` | 계약 확인 후 `true` |
| Variable `TWELVE_DATA_MARKETS` | 예시 JSON `{"US":{"mode":"realtime"},"FX":{"mode":"realtime"},"INDEX:SP500":{"mode":"delayed","delayMinutes":15}}` |
| Variable `TWELVE_DATA_SYMBOLS` | 계약에서 확인한 지수 코드와, 필요할 경우 예외 주식 코드를 담은 JSON 객체. 키는 `INDEX:SP500`, `INDEX:NASDAQ`, `US:BRK-B`와 같은 내부 코드입니다. |
| Variable `TWELVE_DATA_SOURCE` | 계약에서 지정한 출처 문구. 기본값 `Twelve Data` |

예시의 실시간 범위와 지연 분 수는 실제 계약 값으로 교체합니다. 직접 연결에서는 `/quote`의 일봉 기준 전일 대비 값과 최근 분봉 갱신 시각을 사용합니다. 미국 장전·장후 전체 히트맵은 기존 예약 데이터로 표시됩니다. [Twelve Data 시세 API](https://twelvedata.com/docs/market-data/quote), [미국 주식 데이터 범위](https://support.twelvedata.com/en/articles/9935903-us-stock-market-data)

### 한국 장중 시세 또는 다른 계약 공급자 연동

| Worker 설정 | 값 |
| --- | --- |
| Secret `LICENSED_FEED_TOKEN` | 승인된 시세 중계 서비스의 Bearer 토큰 |
| Variable `LICENSED_FEED_URL` | 승인된 시세 중계 서비스의 HTTPS 기본 주소 |
| Variable `LICENSED_FEED_REDISTRIBUTION` | 계약 확인 후 `true` |
| Variable `LICENSED_FEED_MARKETS` | 예시 `KR,INDEX:KOSPI,INDEX:KOSDAQ` |

Worker에는 이 형식을 소비하는 HTTPS 어댑터가 포함되어 있습니다. 코스콤 원본 API의 응답 형식은 아래 형식과 다르므로, 한국 실시간 데이터 연동에는 공급자 또는 계약된 중계 서비스가 이 형식으로 응답하는 주소가 필요합니다. 같은 종목을 양쪽에 설정하면 계약 중계 서비스가 우선합니다.

`GET /quotes?symbols=KR:005930,INDEX:KOSPI` 예시 응답:

```json
{
  "quotes": {
    "KR:005930": {
      "price": 100000,
      "chg": 1.01,
      "diff": 1000,
      "time": "2026-12-04T09:33:00+09:00",
      "status": "OPEN",
      "mode": "delayed",
      "delayMinutes": 20,
      "source": "공급자 계약 표기명"
    }
  }
}
```

`GET /intraday?symbol=KR:005930` 예시 응답:

```json
{
  "day": "2026-12-04",
  "points": [["09:30", 100000], ["09:31", 100100]],
  "prev": 99000,
  "mode": "delayed",
  "delayMinutes": 20,
  "source": "공급자 계약 표기명"
}
```

`time`에는 시간대가 포함된 공급자 시각을, 분봉 `points`에는 거래소 현지 시간을 넣습니다. `chg`는 전일 종가 대비 퍼센트, `diff`는 전일 종가와의 가격 차이이며 두 값은 `null`도 허용합니다. `status`는 `OPEN`, `CLOSE`, `UNKNOWN` 중 하나입니다. `mode`는 `realtime`, `delayed`, `eod`, `unknown` 중 하나입니다. 승인된 범위 밖이거나 응답할 수 없는 종목은 `quotes`에서 생략합니다.

**장중 점검용 선택 필드**

- `volume`, `averageVolume`은 각각 같은 거래 범위의 당일 누적 거래량과 일평균 거래량입니다. 주 단위 숫자 쌍으로 전달합니다. 미국 주식의 Twelve Data 연동은 `/quote`의 일봉과 20기간 평균 거래량을 사용합니다.
- `marketEvent`는 공급자가 확인한 **활성** 거래소 이벤트입니다. `{"kind":"VI","time":"2026-12-04T09:31:00+09:00"}` 형태로 넣고 거래정지는 `kind`에 `HALT`를 사용합니다. 거래가 정지된 종목은 마지막으로 확인된 양수 가격과 그 거래 시각을 함께 전달합니다.
- 공급자가 해당 종목의 이벤트 상태를 확인해 활성 이벤트가 없으면 `marketEvent: null`을 전달합니다. 이벤트 정보 제공 범위 밖이면 이 필드를 생략합니다. Worker가 `marketEventAsOf`와 `marketEventStale`를 붙여 마지막 성공 수신과 갱신 실패를 구분합니다. 화면은 시세 공급 범위가 확보된 종목에서만 활성 이벤트를 표시합니다.

## 2. Worker 배포

저장소 루트에서 Node.js 24 이상을 사용합니다. 최초 배포 전에는 계약에 맞는 설정을 `server/wrangler.toml`의 `[vars]` 또는 Cloudflare 대시보드의 Worker Variables로 입력합니다. 비밀 값은 Worker Secrets에만 저장합니다. 하나의 계약 가능한 공급자만 있어도 먼저 해당 시장만 활성화할 수 있습니다. Worker와 키가 전혀 없으면 기존 공개 데이터로 계속 표시됩니다.

```sh
node server/generate-symbols.mjs
npm ci
node --test
npx --yes wrangler@4.171.0 deploy --dry-run --config server/wrangler.toml
npx --yes wrangler@4.171.0 login
npx --yes wrangler@4.171.0 deploy --config server/wrangler.toml
```

GitHub에서 반복 배포하려면 Actions `deploy-quotes`를 시작합니다. GitHub Actions Secrets 중 `CLOUDFLARE_ACCOUNT_ID`와 `CLOUDFLARE_API_TOKEN`은 Worker 배포에 사용합니다. 시세 공급자 키는 해당 Cloudflare Worker의 Secrets에 등록합니다. 로컬 개발용 `.dev.vars`·`.env` 및 Cloudflare 로컬 상태는 Git에서 제외됩니다. [Cloudflare Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

Cloudflare 대시보드 대신 CLI에서 Secret을 입력할 수도 있습니다. 사용하지 않는 공급자의 키는 등록할 필요가 없습니다.

```sh
npx --yes wrangler@4.171.0 secret put TWELVE_DATA_API_KEY --config server/wrangler.toml
npx --yes wrangler@4.171.0 secret put LICENSED_FEED_TOKEN --config server/wrangler.toml
```

`LIVE_ALLOWED_ORIGINS`의 기본값은 `https://kolapaduk-sketch.github.io`입니다. 사이트에 커스텀 도메인이 생기면 쉼표로 구분해 추가합니다. `QUOTE_REFRESH_MS`는 2,000~60,000ms 범위에서, `QUOTE_SYMBOLS_PER_MINUTE`와 `INTRADAY_REQUESTS_PER_MINUTE`는 공급자 계약 한도에 맞춰 설정합니다. 기본값은 각각 10,000ms, 공급자 그룹당 분당 360종목, 공급자 그룹당 분당 분봉 20요청입니다. 동일 호출의 캐시 적중과 중복 요청 합치기는 공급자 한도를 사용하지 않습니다.

## 3. 기존 GitHub Pages와 연결

1. Worker 배포 주소의 `/v1/health`를 열어 구성한 시장이 `configured`에 나타나는지 확인합니다. 이 주소는 설정 유무를 반환합니다. 실데이터는 `/v1/quotes`로 확인합니다.
2. 저장소 **Settings → Secrets and variables → Actions → Variables**에 `LIVE_API_URL`을 생성하고, 예를 들어 `https://sh-stock-quotes.계정.workers.dev`처럼 HTTPS Worker 주소만 입력합니다.
3. 저장소 Actions에서 기존 `update-data` 워크플로를 수동 실행합니다. Pages 아티팩트에는 `LIVE_API_URL`로 만든 공개 설정 파일이 들어갑니다.
4. 장중에 지수와 종목의 데이터 시각이 앞으로 가는지, 새 시세가 기존 점수와 함께 표시되는지 확인합니다. 공급자가 지연 또는 장 마감 데이터를 넘기면 그 상태가 표시되어야 합니다.

```sh
curl 'https://WORKER_HOST/v1/health'
curl 'https://WORKER_HOST/v1/quotes?symbols=KR:005930,US:AAPL,INDEX:KOSPI,FX:USDKRW'
curl -N 'https://WORKER_HOST/v1/stream?symbols=KR:005930,US:AAPL'
curl 'https://WORKER_HOST/v1/intraday?symbol=US:AAPL'
```

긴급히 시세 연결을 해제할 때는 GitHub의 `LIVE_API_URL`을 지우고 `update-data`를 다시 실행합니다. 기존 데이터가 폴백으로 표시됩니다.

## 4. 스마트폰 지수 알림

시장 → 지수 알림은 코스피 100포인트 간격과 코스닥 50포인트 간격 및 660선을 감시합니다. 감시는 기기 등록 후 Worker에서 진행합니다. 한국 시간 기준 평일 장 전후에 지수를 조회하며, 공급자가 장중 실시간으로 표시한 최신 값만 통과 판정에 사용합니다. 첫 관측이나 장중 연결 공백 뒤에는 기준값부터 다시 잡습니다. 조회 간격 사이에 발생하고 되돌아온 움직임은 관측되지 않을 수 있습니다.

- `LICENSED_FEED_MARKETS`에는 `INDEX:KOSPI,INDEX:KOSDAQ`를 추가합니다. 공급자가 두 지수에 `OPEN`, `realtime`, 현재 거래 시각을 반환하고 지수값을 포함한 알림 이용까지 허용하는지 확인합니다.
- Worker에는 VAPID 키 쌍을 등록합니다. 아래 명령은 키를 터미널에 출력하지 않고 Worker Secrets로 전달합니다. 최초 설정 뒤에는 기존 구독이 사용할 키를 유지합니다.

```sh
node server/generate-push-keys.mjs 'mailto:운영자메일주소' | npx --yes wrangler@4.171.0 secret bulk --config server/wrangler.toml
```

`GET /v1/index-alerts`에서 공개 키와 설정된 지수의 목록을 확인하고, iPhone에서는 Safari에서 사이트를 홈 화면에 추가한 뒤 열어 알림을 켭니다. 다른 지원 브라우저에서는 사이트의 **시장 → 지수 알림**에서 켭니다. **테스트 알림 보내기**는 장 상태와 무관하게 기기 수신을 확인할 수 있습니다.
