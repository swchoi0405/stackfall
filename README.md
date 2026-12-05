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
src/main.js       게임 루프 진입점
src/board.js      게임 보드 (grid)
src/pieces.js     블록 정의
assets/icons/     PWA 아이콘
manifest.webmanifest
```

## 로컬 실행
```
python3 -m http.server 8000
```
브라우저에서 http://localhost:8000 접속.

## 로드맵
작업 현황은 Notion의 Stackfall 작업 보드에서 관리합니다.
1. 게임 보드 & 블록 낙하
2. 회전 & 충돌 판정
3. 줄 삭제 & 점수/레벨
4. 키보드 + 터치 조작
5. 화면 UI
6. PWA 설정
7. GitHub Pages 배포
