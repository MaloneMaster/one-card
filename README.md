# Casino One Card

카지노 칩 베팅(고스톱식 판돈 승자 독식)이 결합된 웹 기반 원카드 게임입니다.  
순수 JS ESM 규칙 엔진(`engine/`)을 그대로 공유하면서 **Node.js + Express + Socket.IO** 멀티플레이를 지원합니다.

## 실행 방법

```bash
npm install
npm start
```

브라우저에서 `http://localhost:3000` 접속.

> 정적 로컬 테스트(Socket.IO 없이 실행)가 필요하면 `npm run dev:static`을 사용할 수 있습니다.

## 로컬 2탭 멀티플레이 테스트

1. `npm start`로 서버를 실행합니다.
2. 브라우저 탭 1에서 `http://localhost:3000`을 열고 **방 만들기** 또는 **라운드 시작**을 클릭합니다.
3. 상단 HUD의 방 코드(`ROOM XXXX`)를 클릭해 초대 URL(`?room=XXXX`)을 복사합니다.
4. 시크릿 창 또는 다른 브라우저 탭 2에서 해당 초대 URL로 접속(또는 방 코드 입력 후 **입장**)하면 2인 멀티플레이가 바로 연결됩니다.
5. 모바일(iOS Safari)에서 백그라운드 전환 후 복귀해도 `playerToken`으로 좌석이 자동 복구됩니다.

## 외부 접속 (Cloudflare Tunnel)

```bash
cloudflared tunnel --url http://localhost:3000
```

출력되는 `https://*.trycloudflare.com` 주소를 친구에게 공유하면 별도 포트포워딩 없이 바로 접속할 수 있습니다.

## Render Web Service 배포

1. GitHub 저장소 연결 후 **New Web Service** 생성.
2. 설정 값:
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - `PORT`는 Render가 자동 주입하며 `server.js`가 `process.env.PORT || 3000`을 사용합니다.
3. 배포 완료 후 제공되는 URL로 접속합니다.

## 테스트 실행

```bash
npm test
```

## 프로젝트 구조

```text
casino-onecard/
├── package.json              # Express + Socket.IO 및 start/test 스크립트
├── server.js                 # 권위 있는 Socket.IO 멀티플레이 서버 (방/턴큐/AI/재접속)
├── dev-server.js             # 무의존성 정적 서버 (폴백용)
├── index.html                # 카지노 테이블 UI 셸
├── styles.css                # 다크 에메랄드/차콜 펠트 테마, 반응형/모바일 가드
├── engine/                   # 100% 순수 JS 규칙 엔진 (DOM/Canvas/Socket 무의존)
│   ├── constants.js          # 문양, 랭크, 공격 티어, 칩 단위, 기본 설정
│   ├── deck.js               # 54장 덱 생성, Fisher-Yates 셔플, 드로우/리필
│   ├── chips.js              # 칩 단위 분해, ledger 기록, 승자 독식 정산
│   ├── rules.js              # activeSeats 모듈로 턴 진행, 하우스 룰 판정
│   ├── gameEngine.js         # createInitialState, dispatchAction, getPlayerView
│   └── index.js              # 배럴 익스포트
├── ai/
│   └── aiPlayer.js           # getPlayerView만 참조해 표준 액션을 반환하는 순수 AI
├── transport/
│   ├── socketTransport.js    # Socket.IO 클라이언트 어댑터 (playerToken 재접속 포함)
│   └── localTransport.js     # 로컬 권위 호스트 (폴백용)
├── ui/
│   ├── cardRenderer.js       # 클래식 벡터 SVG 트럼프 카드 렌더러
│   ├── chipRenderer.js       # 컬러 칩 스택 시각화
│   ├── motionConfig.js       # 모션/AI 페이싱 상수
│   ├── motionController.js   # FLIP 비행 모션 & 중앙 대형 콜아웃 컨트롤러
│   ├── soundFx.js            # Web Audio 효과음 (음소거 토글 포함)
│   └── app.js                # 로비/방/테이블/핸드/관전/원장 UI 컨트롤러
└── tests/
    └── engine.test.js        # 규칙·정산·관전·원장 불변식·AI 시뮬레이션 테스트
```
