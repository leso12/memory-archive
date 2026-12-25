# 추억보관함

제타(ZETA) 대화 기록을 카드로 보관하고 꾸미는 단일 HTML 앱.

- 앱: https://leso12.github.io/memory-archive/ (GitHub Pages — 이 브라우저에만 저장)
- 현재 버전: v2.10.131 — 원래 추억보관함 시스템 + 테마 목록만 (이전 판은 `v127/`) (`index.html` 한 파일, PC·창모드·모바일 공용)
- `themes/`: 링 플래너 · 불렛 저널 · 미니홈피 테마 단독 시안
- `mobile-v0.2.2/`: 예전 모바일 전용판 보관

## 갠홈으로 공개하기 (주인은 편집, 방문자는 보기만)

같은 `index.html` 하나로 아래 네 곳 어디에 올려도 돼요. 앱이 서버를 알아서 알아봐요.

| 어디에 | 필요한 것 | 저장 위치 | 주인 로그인 |
| --- | --- | --- | --- |
| PHP 호스팅 (닷홈 등) | `index.html` + `server/save.php` → 같은 폴더에 `save.php` 로 | 서버 `data/` 폴더 | 주인 비밀번호 |
| Render | 이 저장소 그대로 (`render.yaml`) | Postgres (`DATABASE_URL`) 또는 유료 디스크 | 주인 비밀번호 |
| Cloudflare Pages | 이 저장소 그대로 (`functions/`, `_routes.json`) | D1 (바인딩 이름 `DB`) | 주인 비밀번호 |
| 나루 (naru.pub) | `index.html` + `_naru/` 폴더 | 나루 데이터(사이트 테이블) + 나루 미디어 | 나루 계정 |

### Render

1. Render → New → Blueprint → 이 저장소 선택 (`render.yaml` 이 웹 서비스를 만들어요).
2. **무료 웹 서비스는 재시작·배포 때 파일이 지워져요.** 그래서 글·사진은 Postgres에 저장해요.
   - 무료 Postgres: [Neon](https://neon.tech) 이나 [Supabase](https://supabase.com) 에서 DB를 만들고 접속 주소를 `DATABASE_URL` 에 넣어요.
   - Render 자체 무료 Postgres는 만든 지 30일 뒤 만료돼서 오래 쓰기엔 맞지 않아요.
   - 유료 디스크를 붙일 거면 `DATABASE_URL` 대신 `DATA_DIR=/var/data` 를 넣고 `render.yaml` 의 disk 주석을 풀어요.
3. 무료 서비스는 15분 동안 아무도 안 오면 잠들어서, 다음 첫 접속이 30초쯤 걸려요.
4. 비밀번호를 잊으면: DB 콘솔에서 `DELETE FROM memory_archive_kv WHERE k='config';` (폴더 저장이면 `config` 파일 삭제) 후 다시 접속해서 새로 정해요. 글·사진은 그대로예요.

다른 서버(VPS 등)에서도 `npm install && npm start` 로 똑같이 돌아가요. 환경변수: `PORT`(기본 8080), `DATA_DIR`(기본 `./data`), `DATABASE_URL`, `STATIC_DIR`.

### Cloudflare Pages

1. Cloudflare → Workers & Pages → Pages → Git 저장소 연결 → 이 저장소.
   빌드 명령은 비워 두고, 출력 디렉터리는 `/` 로.
2. D1 데이터베이스를 하나 만들고, Pages 프로젝트 → 설정 → 바인딩에서 **D1, 변수 이름 `DB`** 로 연결 → 다시 배포.
   (KV 를 `KV` 이름으로 연결해도 되지만 무료는 하루 쓰기 1,000번 한도라 D1 을 권해요.)
3. 비밀번호를 잊으면: D1 콘솔에서 `DELETE FROM kv WHERE k='config';`
4. 무료 플랜은 요청당 CPU 시간이 짧아서, 비밀번호 확인은 Cloudflare에 맞춰 가볍게 해 둬요(`PBKDF2_ITER`, 기본 20000).

### 나루 (naru.pub)

1. 나루 사이트에 `index.html` 과 `_naru/` 폴더(마이그레이션·쿼리·뮤테이션)를 올려요.
   파일 편집기나 [나루 개발자 안내](https://naru.pub/developers)의 GitHub 배포를 써요.
2. 사이트 주소(`<이름>.naru.pub`)로 들어가 홈 아래 **주인 로그인 → 나루로 로그인**. 사이트 주인 계정만 편집할 수 있어요.
3. 사진은 나루 미디어에 원본 그대로 올라가요. 따로 비밀번호는 없어요(나루 계정 것을 써요).
4. 나루 데이터·미디어 한도와 요금(서포터 여부)은 나루 정책을 따라요.
5. 내 컴퓨터에서 미리 보기: `npx @naru-pub/dev ./사이트폴더 --site 이름`

### 로컬로만 쓰기

`index.html` 을 그냥 열면 이 브라우저에만 저장돼요(서버 없이). 주소 끝에 `?local` 을 붙이면 서버가 있어도 로컬 모드로 열려요.

## 서버 구조

- `server/core.js` — 저장 API 공통 코드 (save.php 와 같은 요청·응답)
- `server/node/server.js` — Node 서버 (Render·VPS)
- `functions/[[path]].js` — Cloudflare Pages Functions
- `_naru/` — 나루 사이트 코드 (앱 안의 나루 연결 스크립트가 이걸 불러요)
- `server/save.php` — PHP 호스팅용
