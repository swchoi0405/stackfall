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

## 폰에 앱으로 설치
- **Android (Chrome)**: 사이트 접속 → 우측 상단 `앱 설치` 버튼, 또는 메뉴 ⋮ → `홈 화면에 추가`
- **iPhone (Safari)**: 사이트 접속 → 공유 버튼 → `홈 화면에 추가`

설치하면 주소창 없이 전체 화면으로 열리고, 한 번 연 뒤에는 인터넷 없이도 실행됩니다 (`sw.js`).
`sw.js`는 온라인일 때 항상 최신 파일을 받아오므로, 새 버전을 배포해도 따로 캐시 버전을 올릴 필요가 없습니다.

## 테스트
```
npm test
```

## 로드맵
작업 현황은 Notion의 Stackfall 작업 보드에서 관리합니다.
1. 게임 보드 & 블록 낙하
2. 회전 & 충돌 판정
3. 줄 삭제 & 점수/레벨
4. 키보드 + 터치 조작
5. 화면 UI
6. PWA 설정
7. GitHub Pages 배포
