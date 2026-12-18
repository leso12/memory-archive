-- 추억보관함 (나루 데이터) — 주인 데이터·방문자용 데이터를 조각으로 나눠 저장
CREATE TABLE ma_blob (
  k TEXT NOT NULL,           -- 'state' 주인 전체 / 'state_prev' 바로 전 / 'public' 방문자용
  i INTEGER NOT NULL,        -- 조각 번호
  v TEXT NOT NULL,
  PRIMARY KEY (k, i)
);
CREATE TABLE ma_up (         -- 저장 중인 조각 (commit 때 ma_blob 으로 옮김)
  sid TEXT NOT NULL,
  k TEXT NOT NULL,
  i INTEGER NOT NULL,
  v TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (sid, k, i)
);
CREATE TABLE ma_meta (
  id INTEGER PRIMARY KEY,
  rev INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  hits_total INTEGER NOT NULL DEFAULT 0,
  hits_days TEXT NOT NULL DEFAULT '{}'
);
INSERT INTO ma_meta (id) VALUES (1);
