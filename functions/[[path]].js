/* 추억보관함 Cloudflare Pages Functions — save.php 와 같은 일을 함
 * 바인딩(설정 → 바인딩): D1 데이터베이스를 변수 이름 DB 로 연결 (권장, 무료 5GB)
 *                     또는 KV 네임스페이스를 변수 이름 KV 로 연결 (무료는 하루 쓰기 1,000번 제한)
 * /save.php · /data/public.json · /data/img/* 만 여기로 오고 나머지는 그냥 정적 파일 (_routes.json)
 */
import { handle, serveData } from '../server/core.js';

const PART = 900 * 1024; // D1 한 칸 2MB 한도 → 0.9MB씩 나눠 저장
function d1Store(db) {
  let ready = null;
  const init = () => ready || (ready = db.batch([db.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT NOT NULL, i INTEGER NOT NULL, v BLOB, PRIMARY KEY (k, i))')]));
  const dec = new TextDecoder(), enc = new TextEncoder();
  return {
    async get(k, mode) { await init(); const r = await db.prepare('SELECT v FROM kv WHERE k=?1 ORDER BY i').bind(k).all(); const rows = r.results || []; if (!rows.length) return null;
      const bufs = rows.map(x => x.v instanceof ArrayBuffer ? new Uint8Array(x.v) : Array.isArray(x.v) ? new Uint8Array(x.v) : new Uint8Array(x.v || []));
      const n = bufs.reduce((a, b) => a + b.length, 0); const out = new Uint8Array(n); let o = 0; for (const b of bufs) { out.set(b, o); o += b.length; }
      return mode === 'bin' ? out : dec.decode(out); },
    async put(k, v) { await init(); const b = typeof v === 'string' ? enc.encode(v) : v; const st = [db.prepare('DELETE FROM kv WHERE k=?1').bind(k)];
      for (let i = 0, j = 0; i < Math.max(1, b.length); i += PART, j++) st.push(db.prepare('INSERT INTO kv (k, i, v) VALUES (?1, ?2, ?3)').bind(k, j, b.slice(i, i + PART)));
      await db.batch(st); },
    async del(k) { await init(); await db.prepare('DELETE FROM kv WHERE k=?1').bind(k).run(); },
    async list(prefix) { await init(); const r = await db.prepare("SELECT DISTINCT k FROM kv WHERE substr(k, 1, ?2) = ?1").bind(prefix, prefix.length).all(); return (r.results || []).map(x => x.k); },
  };
}
function kvStore(kv) {
  return {
    async get(k, mode) { const v = await kv.get(k, mode === 'bin' ? 'arrayBuffer' : 'text'); return v == null ? null : (mode === 'bin' ? new Uint8Array(v) : v); },
    async put(k, v) { await kv.put(k, v); },
    async del(k) { await kv.delete(k); },
    async list(prefix) { const out = []; let cursor; do { const r = await kv.list({ prefix, cursor }); r.keys.forEach(x => out.push(x.name)); cursor = r.list_complete ? null : r.cursor; } while (cursor); return out; },
  };
}
const json = (status, body, extra) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra || {}) });

export async function onRequest(ctx) {
  const { request, env } = ctx; const url = new URL(request.url); const p = decodeURIComponent(url.pathname);
  const isApi = p === '/save.php' || p === '/api/save'; const isData = p.startsWith('/data/');
  if (!isApi && !isData) return ctx.next();
  const store = env.DB ? d1Store(env.DB) : env.KV ? kvStore(env.KV) : null;
  if (!store) {
    if (isApi && (url.searchParams.get('a') || 'status') === 'status') return json(200, { ok: false, app: 'memory-archive', error: 'Cloudflare 설정에서 D1(DB) 또는 KV 바인딩을 먼저 연결해 주세요.' });
    return isApi ? json(500, { ok: false, error: 'Cloudflare 설정에서 D1(이름 DB) 또는 KV(이름 KV) 바인딩이 필요해요.' }) : ctx.next();
  }
  if (isData) {
    const d = await serveData(store, p.slice(6));
    if (!d) return new Response('not found', { status: 404 });
    return new Response(d.body, { headers: { 'Content-Type': d.type, 'Cache-Control': d.cache, 'X-Content-Type-Options': 'nosniff' } });
  }
  const params = Object.fromEntries(url.searchParams); let file = null;
  if (request.method === 'POST') {
    const fd = await request.formData();
    for (const [k, v] of fd.entries()) { if (typeof v === 'string') params[k] = v; else if (k === 'file') file = { bytes: new Uint8Array(await v.arrayBuffer()), size: v.size }; }
  }
  const r = await handle(store, params, file, { method: request.method, ua: request.headers.get('user-agent') || '', iter: parseInt(env.PBKDF2_ITER || '20000', 10), runtime: 'cloudflare' });
  return json(r.status, r.raw ?? r.body);
}
