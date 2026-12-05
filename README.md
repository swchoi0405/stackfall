# Stackfall

블록이 떨어지는 퍼즐 게임. 웹 브라우저에서 바로 플레이하고, PWA로 모바일 홈 화면에 설치할 수 있게 만드는 것이 목표입니다.

## 목표
- Web first: HTML + CSS + JavaScript (Canvas)
- Mobile: PWA (manifest + service worker)
- Deploy: GitHub Pages

## 폴더 구조
```
index.html        진입 페이지
style.css         기본 스타일
src/main.js       진입점: 게임 루프, 화면 상태(시작/일시정지/게임 오버)
src/game.js       게임 규칙: 낙하, 고정, 줄 삭제, 점수, 레벨, 홀드 (DOM 없음)
src/board.js      게임 보드 (grid), 충돌 판정, 줄 삭제
src/pieces.js     블록 7종, 회전, wall kick, 7-bag 랜덤
src/render.js     canvas 그리기
src/input.js      키보드 + 폰 버튼 조작
tests/            게임 규칙 테스트 (Node 내장 test runner)
assets/icons/     PWA 아이콘
manifest.webmanifest  PWA 설정 (이름, 아이콘, 전체 화면)
sw.js             service worker (오프라인 실행)
```

## 로컬 실행
```
python3 -m http.server 8000
```
브라우저에서 http://localhost:8000 접속.

## 조작
| 동작 | 키보드 | 폰 버튼 |
|---|---|---|
| 좌우 이동 | ← → (누르고 있으면 반복) | ‹ › (누르고 있으면 반복) |
| 천천히 내리기 | ↓ | ˅ (누르고 있으면 반복) |
| 바로 내리기 | Space | 강조된 맨 오른쪽 버튼 |
| 회전 | ↑ 또는 X | ↻ |
| 반대 회전 | Z | ↺ |
| 홀드 | C 또는 Shift | HOLD 버튼 (화면 위 HOLD 칸을 눌러도 됨) |
| 일시정지 | P 또는 Esc | 우측 상단 버튼 |

폰에서는 시작·일시정지 화면에서 **조작 방식**을 고를 수 있습니다 (선택은 기기에 저장).
- **버튼**: 화면 아래 버튼으로 조작 (터치 화면에서만 보임).
- **제스처**: 버튼 없이 보드를 직접 조작. 좌우로 끌기 이동, 탭 회전(왼쪽 1/3은 반대), 아래로 끌기 천천히, 아래로 튕기기 바로 내리기, 위로 쓸기 홀드.

버튼 방식 배치: 왼손: HOLD(위), 바로 내리기(아래). 오른손: ↺ ↻(위), ‹ ˅ ›(아래).

## 게임 규칙
규칙은 `src/game.js`, `src/pieces.js`, `src/board.js`에 있고 DOM 없이 테스트됩니다.

| 항목 | 규칙 |
|---|---|
| 보드 | 10칸 × 20줄 (위에 숨은 2줄이 더 있고, 블록은 거기서 나타납니다) |
| 블록 | I O T S Z J L 7종. **7-bag**: 7개마다 종류가 한 번씩 나옵니다 |
| 미리보기 | NEXT 3개 |
| 홀드 | 블록 하나당 한 번만 교체할 수 있습니다 |
| 회전 | SRS 방식 wall kick. 벽·바닥 옆에서도 회전이 되도록 위치를 조금 밀어 줍니다 |
| 줄 삭제 점수 | 1줄 100 · 2줄 300 · 3줄 500 · 4줄 800 (× 현재 레벨) |
| 내리기 점수 | 천천히 내리기 한 칸당 +1, 바로 내리기 한 칸당 +2 |
| 레벨 | 10줄을 지울 때마다 1 올라갑니다 |
| 낙하 속도 | 레벨 1은 1초에 한 칸이고, 레벨이 오를수록 빨라집니다 (레벨 20부터 고정) |
| 고정 지연 | 바닥에 닿고 0.5초가 지나면 고정됩니다. 그 사이 이동·회전하면 타이머가 다시 시작합니다 (블록당 최대 15번) |
| 게임 오버 | 새 블록이 나올 자리가 막히거나, 블록이 숨은 2줄 안에만 고정될 때 |
| 최고 기록 | 브라우저 `localStorage`에 저장됩니다 (기기마다 따로) |

탭을 다른 곳으로 옮기면 게임이 자동으로 일시정지됩니다.

## 폰에 앱으로 설치
- **Android (Chrome)**: 사이트 접속 → 우측 상단 `앱 설치` 버튼, 또는 메뉴 ⋮ → `홈 화면에 추가`
- **iPhone (Safari)**: 사이트 접속 → 공유 버튼 → `홈 화면에 추가`

설치하면 주소창 없이 전체 화면으로 열리고, 한 번 연 뒤에는 인터넷 없이도 실행됩니다 (`sw.js`).
`sw.js`는 온라인일 때 항상 최신 파일을 받아오므로, 새 버전을 배포해도 따로 캐시 버전을 올릴 필요가 없습니다.

## 온라인 랭킹 (Firebase)

게임 오버 화면에서 닉네임을 넣고 점수를 등록하면, 친구들과 TOP 10을 함께 볼 수 있어요.

1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트를 만들고 Firestore Database를 만든다 (위치 `asia-northeast3`, 프로덕션 모드).
2. Firestore의 **규칙**(Rules) 탭에 [`firebase/firestore.rules`](firebase/firestore.rules) 내용을 붙여 넣고 게시(Publish)한다.
3. 프로젝트 설정에서 웹 앱을 등록하고 `apiKey`, `projectId`를 [`src/config.js`](src/config.js)에 넣는다.
4. **Authentication → 로그인 방법(Sign-in method) → 익명(Anonymous)** 을 사용 설정한다. 게임은 기기(브라우저)마다 비밀번호 없는 익명 계정을 하나 만들고, 그 계정의 최고 기록 하나만 `scores/{uid}`에 저장한다. 즉 **계정(기기)당 최고 기록 1개**이고, 사람당 1개는 아니다 (여러 기기·브라우저를 쓰거나 저장소를 지우면 줄이 늘어날 수 있다).

`src/config.js`가 비어 있으면 랭킹은 꺼진 상태로 게임만 동작해요. `apiKey`는 공개돼도 되는 값이고, 누가 무엇을 쓸 수 있는지는 규칙 파일이 정해요.

규칙이 막는 것: 남의 기록 쓰기, 삭제, 내 최고 기록보다 낮거나 같은 점수, 10초 안에 다시 등록, 줄 수·레벨과 맞지 않는 불가능한 점수(예: 0줄에 1천만 점), 클라이언트가 정한 시각.
한계: 점수 계산은 여전히 폰에서 하므로, 마음먹으면 "그럴듯한" 가짜 점수는 넣을 수 있어요. 익명 계정을 계속 새로 만들면 여러 줄을 차지할 수도 있고요. 완전히 막으려면 서버가 플레이 기록을 다시 계산해서 검증해야 해요.

## 테스트
```
npm test
```
Node 내장 test runner(`node --test`)를 쓰므로 따로 설치할 패키지는 없습니다. 줄 삭제, 점수, 홀드, wall kick, 게임 오버 같은 규칙을 `tests/game.test.js`에서 확인합니다.

### Firestore 규칙 테스트
```
npm install
npm run test:rules
```
[`firebase/firestore.rules`](firebase/firestore.rules)를 바꿨다면 콘솔에 게시하기 전에 이걸 돌려 보세요. 내 PC에서 Firestore emulator(가짜 DB)를 띄워서 정상 점수는 등록되고, 수정·삭제·이상한 값·다른 경로는 모두 거부되는지 [`firebase/rules.spec.js`](firebase/rules.spec.js)로 확인합니다. 실제 Firebase 프로젝트에는 접속하지 않아요 (`demo-` 프로젝트 ID). [Java 11 이상](https://adoptium.net/)이 필요합니다.

## 로드맵
작업 현황은 Notion의 Stackfall 작업 보드에서 관리합니다.
1. 게임 보드 & 블록 낙하
2. 회전 & 충돌 판정
3. 줄 삭제 & 점수/레벨
4. 키보드 + 터치 조작
5. 화면 UI
6. PWA 설정
7. GitHub Pages 배포
