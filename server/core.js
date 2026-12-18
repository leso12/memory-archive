/* 추억보관함 서버 공통 코어 v2 (v2.10.124)
 * save.php 와 똑같은 요청·응답을 Node(Render 등)와 Cloudflare Pages Functions 에서 쓰려고 만든 파일.
 * 저장소(store)만 바꿔 끼우면 돼요: get / put / del / list (값은 문자열 또는 Uint8Array)
 */
export const APP_ID = 'memory-archive';
export const API_VER = 1;
const MAX_TOKENS = 30;
const MAX_IMG = 15 * 1024 * 1024;
const MAX_UPLOAD = 200 * 1024 * 1024;
const enc = new TextEncoder(), dec = new TextDecoder();

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
async function sha256(s) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function pbkdf2(pw, salt, iter) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: iter }, k, 256));
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
const now = () => Math.floor(Date.now() / 1000);

class Fail extends Error { constructor(msg, code = 400, extra = {}) { super(msg); this.code = code; this.extra = extra; } }
const fail = (m, c, x) => { throw new Fail(m, c, x); };

async function getJSON(store, k, d) { const s = await store.get(k); if (s == null) return d; try { return JSON.parse(typeof s === 'string' ? s : dec.decode(s)); } catch { return d; } }
async function putJSON(store, k, v) { await store.put(k, JSON.stringify(v)); }
async function meta(store) { return getJSON(store, 'meta', { rev: 0, updatedAt: null, site: null }); }
async function siteId(store) { const m = await meta(store); if (!m.site) { m.site = rnd(6); await putJSON(store, 'meta', m); } return m.site; }

async function issueToken(c, label) {
  const t = rnd(24);
  c.tokens = Array.isArray(c.tokens) ? c.tokens : [];
  c.tokens.push({ h: await sha256(t), at: now(), used: now(), label: String(label || '').slice(0, 80) });
  c.tokens.sort((a, b) => b.used - a.used); c.tokens = c.tokens.slice(0, MAX_TOKENS);
  return t;
}
async function requireOwner(store, c, p) {
  const t = p.token || '';
  if (!t || !c || !(c.tokens || []).length) fail('로그인이 필요해요.', 401, { auth: false });
  const h = await sha256(t);
  const row = c.tokens.find(r => same(r.h, h));
  if (!row) fail('로그인이 만료됐어요. 다시 로그인해 주세요.', 401, { auth: false });
  if (now() - row.used > 3600) { row.used = now(); await putJSON(store, 'config', c); }
}
function checkRate(c) { if (c.lockUntil && c.lockUntil > now()) fail('비밀번호를 여러 번 틀렸어요. ' + Math.ceil((c.lockUntil - now()) / 60) + '분 뒤에 다시 시도해 주세요.', 429); }
async function badTry(store, c) { c.fails = (c.fails || 0) + 1; if (c.fails >= 5) { c.lockUntil = now() + 600; c.fails = 0; } await putJSON(store, 'config', c); }
async function hashPw(pw, iter) { const salt = rnd(16); return { salt, iter, h: await pbkdf2(pw, salt, iter) }; }
async function checkPw(pw, rec) { return rec && same(await pbkdf2(pw, rec.salt, rec.iter), rec.h); }

function seoulDay() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
function sniffImage(b) {
  if (b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.length > 12 && dec.decode(b.slice(0, 4)) === 'RIFF' && dec.decode(b.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}
export const IMG_TYPES = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

/* 저장 데이터 '{"full":...,"public":...}' 를 통째로 해석하지 않고 잘라냄 (Cloudflare 무료 CPU 한도 대비) */
function splitPayload(raw, fullLen) {
  const head = '{"full":', mid = ',"public":';
  const n = parseInt(fullLen, 10);
  if (raw.startsWith(head) && n > 0 && raw.substr(head.length + n, mid.length) === mid && raw.endsWith('}')) {
    return { full: raw.slice(head.length, head.length + n), pub: raw.slice(head.length + n + mid.length, -1) };
  }
  let o; try { o = JSON.parse(raw); } catch { o = null; }
  if (!o || typeof o !== 'object' || !('full' in o)) fail('저장 데이터가 깨졌어요. 다시 저장해 주세요.');
  return { full: JSON.stringify(o.full), pub: o.public === undefined ? 'null' : JSON.stringify(o.public) };
}

/* p: 요청 값(문자열들), file: {bytes:Uint8Array,size} 또는 null, env: {method, ua, iter, runtime} */
export async function handle(store, p, file, env) {
  try { return await route(store, p, file, env); }
  catch (e) {
    if (e instanceof Fail) return { status: e.code, body: Object.assign({ ok: false, error: e.message }, e.extra) };
    return { status: 500, body: { ok: false, error: '서버에서 문제가 생겼어요. (' + (e && e.message || e) + ')' } };
  }
}
async function route(store, p, file, env) {
  const a = p.a || 'status';
  const ok = b => ({ status: 200, body: Object.assign({ ok: true }, b) });
  if (a !== 'status' && env.method !== 'POST') fail('POST로 요청해 주세요.', 405);
  if (a === 'status') {
    const c = await getJSON(store, 'config', null), m = await meta(store);
    return ok({ app: APP_ID, api: API_VER, setup: !!c, rev: m.rev | 0, updatedAt: m.updatedAt, site: c ? await siteId(store) : null,
      hasPublic: (await store.get('public')) != null, writable: true, runtime: env.runtime || 'js', host: env.runtime || 'js', limits: { post: '300K 조각', upload: '15M' } });
  }
  if (a === 'setup') {
    let c = await getJSON(store, 'config', null);
    if (c) fail('이미 주인 비밀번호가 정해져 있어요.', 409);
    const pw = p.password || '';
    if ([...pw].length < 6) fail('비밀번호는 6자 이상으로 정해 주세요.');
    c = { pw: await hashPw(pw, env.iter), tokens: [], createdAt: now(), fails: 0 };
    const t = await issueToken(c, env.ua); await putJSON(store, 'config', c);
    return ok({ token: t, site: await siteId(store) });
  }
  if (a === 'login') {
    const c = await getJSON(store, 'config', null);
    if (!c) fail('아직 주인 비밀번호가 없어요.', 409, { setup: false });
    checkRate(c);
    if (!(await checkPw(p.password || '', c.pw))) { await badTry(store, c); fail('비밀번호가 맞지 않아요.', 403); }
    c.fails = 0; const t = await issueToken(c, env.ua); await putJSON(store, 'config', c);
    return ok({ token: t, site: await siteId(store) });
  }
  if (a === 'hit') {
    const h = await getJSON(store, 'hits', { total: 0, days: {} }); const day = seoulDay();
    if (p.count === '1') {
      h.total = (h.total | 0) + 1; h.days[day] = (h.days[day] | 0) + 1;
      const ks = Object.keys(h.days).sort(); if (ks.length > 60) ks.slice(0, ks.length - 60).forEach(k => delete h.days[k]);
      await putJSON(store, 'hits', h);
    }
    return ok({ today: h.days[day] | 0, total: h.total | 0 });
  }
  const c = await getJSON(store, 'config', null);
  if (!c) fail('아직 주인 비밀번호가 없어요.', 409, { setup: false });
  await requireOwner(store, c, p);
  if (a === 'check') { const m = await meta(store); return ok({ rev: m.rev | 0 }); }
  if (a === 'logout') { const h = await sha256(p.token || ''); c.tokens = c.tokens.filter(r => !same(r.h, h)); await putJSON(store, 'config', c); return ok({}); }
  if (a === 'logout_all') { c.tokens = []; await putJSON(store, 'config', c); return ok({}); }
  if (a === 'passwd') {
    checkRate(c);
    if (!(await checkPw(p.old || '', c.pw))) { await badTry(store, c); fail('지금 비밀번호가 맞지 않아요.', 403); }
    if ([...(p.password || '')].length < 6) fail('새 비밀번호는 6자 이상으로 정해 주세요.');
    c.pw = await hashPw(p.password, env.iter); c.tokens = []; const t = await issueToken(c, env.ua); await putJSON(store, 'config', c);
    return ok({ token: t });
  }
  if (a === 'load_owner') {
    const m = await meta(store); const s = await store.get('state');
    /* 상태는 문자열 그대로 끼워 넣어 응답 (다시 해석하지 않음) */
    return { status: 200, raw: '{"ok":true,"rev":' + (m.rev | 0) + ',"updatedAt":' + JSON.stringify(m.updatedAt) + ',"state":' + (s == null ? 'null' : (typeof s === 'string' ? s : dec.decode(s))) + '}' };
  }
  if (a === 'save') {
    const sid = p.sid || '', idx = parseInt(p.idx, 10), total = parseInt(p.total, 10), chunk = p.chunk || '';
    if (!/^[a-z0-9]{8,40}$/.test(sid) || !(total >= 1 && total <= 2000) || !(idx >= 0 && idx < total)) fail('잘못된 저장 요청이에요.');
    await store.put('up/' + sid + '/' + idx, chunk);
    if (idx < total - 1) return ok({ part: idx });
    let raw = '', size = 0;
    for (let i = 0; i < total; i++) {
      const part = await store.get('up/' + sid + '/' + i);
      if (part == null) fail('저장 조각이 사라졌어요. 다시 저장해 주세요.', 409);
      const s = typeof part === 'string' ? part : dec.decode(part); size += s.length; if (size > MAX_UPLOAD) fail('데이터가 너무 커요.', 413);
      raw += s;
    }
    for (let i = 0; i < total; i++) await store.del('up/' + sid + '/' + i);
    const { full, pub } = splitPayload(raw, p.fullLen);
    const m = await meta(store); const base = parseInt(p.baseRev ?? '-1', 10);
    if (p.force !== '1' && base !== (m.rev | 0)) fail('다른 기기에서 먼저 바뀌었어요.', 409, { conflict: true, rev: m.rev | 0, updatedAt: m.updatedAt });
    const prev = await store.get('state'); if (prev != null) await store.put('state_prev', prev);
    await store.put('state', full); await store.put('public', pub);
    m.rev = (m.rev | 0) + 1; m.updatedAt = new Date().toISOString().replace(/\.\d+Z$/, '+00:00'); if (!m.site) m.site = rnd(6);
    await putJSON(store, 'meta', m);
    return ok({ rev: m.rev, updatedAt: m.updatedAt, bytes: full.length + pub.length });
  }
  if (a === 'upload') {
    const name = p.name || '';
    if (!/^[a-z0-9]{8,64}$/.test(name)) fail('잘못된 파일 이름이에요.');
    if (!file || !file.bytes || !file.bytes.length) fail('사진이 전달되지 않았어요.', 400);
    if (file.bytes.length > MAX_IMG) fail('사진이 너무 커요.', 413);
    const ext = sniffImage(file.bytes); if (!ext) fail('사진 파일만 올릴 수 있어요.', 415);
    const key = 'img/' + name + '.' + ext;
    if ((await store.get(key + '#size')) == null) { await store.put(key, file.bytes); await store.put(key + '#size', String(file.bytes.length)); }
    return ok({ url: 'data/img/' + name + '.' + ext, size: file.bytes.length });
  }
  if (a === 'usage') {
    const ks = await store.list('img/'); let n = 0, bytes = 0;
    for (const k of ks) if (k.endsWith('#size')) { n++; bytes += parseInt(await store.get(k), 10) || 0; }
    const st = await store.get('state'), pb = await store.get('public');
    return ok({ images: n, imageBytes: bytes, stateBytes: st ? st.length : 0, publicBytes: pb ? pb.length : 0, devices: c.tokens.length });
  }
  fail('알 수 없는 요청이에요.', 404);
}

/* 방문자용 파일: /data/public.json, /data/img/xxx.png */
export async function serveData(store, path) {
  if (path === 'public.json') { const s = await store.get('public'); return s == null ? null : { type: 'application/json; charset=utf-8', body: typeof s === 'string' ? s : dec.decode(s), cache: 'no-store' }; }
  const m = /^img\/([a-z0-9]{8,64})\.(jpg|png|gif|webp)$/.exec(path);
  if (m) { const b = await store.get('img/' + m[1] + '.' + m[2], 'bin'); return b == null ? null : { type: IMG_TYPES[m[2]], body: b, cache: 'public, max-age=31536000, immutable' }; }
  return null;
}
