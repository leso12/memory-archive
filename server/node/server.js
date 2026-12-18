/* 추억보관함 Node 서버 (Render · 일반 VPS · 내 컴퓨터) — 외부 패키지 없이 동작
 *
 * 실행:  node server/node/server.js
 * 환경 변수
 *   PORT          포트 (Render가 알아서 넣어 줌)
 *   DATA_DIR      글·사진을 저장할 폴더 (Render는 '디스크'를 붙이고 그 경로, 예: /var/data)
 *   DATABASE_URL  폴더 대신 Postgres에 저장 (Neon·Supabase·Render Postgres 등). 이때는 npm 패키지 pg 필요
 *   STATIC_DIR    index.html 이 있는 폴더 (기본: 저장소 맨 위)
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, serveData } from '../core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.STATIC_DIR || path.join(here, '..', '..'));
const PORT = parseInt(process.env.PORT || '8080', 10);
const ITER = parseInt(process.env.PBKDF2_ITER || '150000', 10);

/* ---------- 저장소 ---------- */
function fileStore(dir) {
  const safe = k => path.join(dir, (k === 'public' ? 'public.json' : k).replace(/[^a-zA-Z0-9_\-./#]/g, '_').replace(/#/g, '__').replace(/\.\.+/g, '_'));
  return {
    async get(k, mode) { try { const b = await fs.readFile(safe(k)); return mode === 'bin' ? new Uint8Array(b) : b.toString('utf8'); } catch { return null; } },
    async put(k, v) { const f = safe(k); await fs.mkdir(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.' + Date.now() + '.tmp'; await fs.writeFile(tmp, typeof v === 'string' ? v : Buffer.from(v)); await fs.rename(tmp, f); },
    async del(k) { try { await fs.unlink(safe(k)); } catch {} },
    async list(prefix) { const d = safe(prefix); try { return (await fs.readdir(d)).filter(n => !n.endsWith('.tmp')).map(n => prefix + n.replace(/__/g, '#')); } catch { return []; } },
  };
}
async function pgStore(url) {
  let pg; try { pg = (await import('pg')).default; } catch { throw new Error('DATABASE_URL 을 쓰려면 npm install pg 가 필요해요.'); }
  const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 4 });
  await pool.query('CREATE TABLE IF NOT EXISTS memory_archive_kv (k TEXT PRIMARY KEY, v BYTEA NOT NULL, at TIMESTAMPTZ DEFAULT now())');
  return {
    async get(k, mode) { const r = await pool.query('SELECT v FROM memory_archive_kv WHERE k=$1', [k]); if (!r.rows.length) return null; const b = r.rows[0].v; return mode === 'bin' ? new Uint8Array(b) : b.toString('utf8'); },
    async put(k, v) { await pool.query('INSERT INTO memory_archive_kv(k,v,at) VALUES($1,$2,now()) ON CONFLICT(k) DO UPDATE SET v=EXCLUDED.v, at=now()', [k, typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v)]); },
    async del(k) { await pool.query('DELETE FROM memory_archive_kv WHERE k=$1', [k]); },
    async list(prefix) { const r = await pool.query("SELECT k FROM memory_archive_kv WHERE k LIKE $1", [prefix.replace(/[%_]/g, m => '\\' + m) + '%']); return r.rows.map(x => x.k); },
  };
}

/* ---------- 요청 읽기 (urlencoded · multipart) ---------- */
function readBody(req, limit) {
  return new Promise((res, rej) => { const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > limit) { rej(new Error('too big')); req.destroy(); } else parts.push(d); });
    req.on('end', () => res(Buffer.concat(parts))); req.on('error', rej); });
}
function parseMultipart(buf, boundary) {
  const out = { fields: {}, file: null }; const sep = Buffer.from('--' + boundary);
  let pos = buf.indexOf(sep); if (pos < 0) return out;
  while (true) {
    pos += sep.length; if (buf[pos] === 45 && buf[pos + 1] === 45) break; pos += 2;
    const hEnd = buf.indexOf('\r\n\r\n', pos); if (hEnd < 0) break;
    const head = buf.slice(pos, hEnd).toString('utf8'); const next = buf.indexOf(sep, hEnd + 4); if (next < 0) break;
    const body = buf.slice(hEnd + 4, next - 2);
    const name = /name="([^"]*)"/i.exec(head)?.[1]; const isFile = /filename="/i.test(head);
    if (name) { if (isFile) out.file = { bytes: new Uint8Array(body), size: body.length }; else out.fields[name] = body.toString('utf8'); }
    pos = next;
  }
  return out;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const BLOCK = /^\/(server|functions|_naru|node_modules|\.git|data)(\/|$)/;

async function main() {
  const store = process.env.DATABASE_URL ? await pgStore(process.env.DATABASE_URL) : fileStore(path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')));
  const where = process.env.DATABASE_URL ? 'Postgres' : path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
  const srv = http.createServer(async (req, res) => {
    const send = (code, body, type, extra) => { res.writeHead(code, Object.assign({ 'Content-Type': type || 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }, extra || {})); res.end(body); };
    try {
      const u = new URL(req.url, 'http://x'); const p = decodeURIComponent(u.pathname);
      if (p === '/save.php' || p === '/api/save') {
        const params = Object.fromEntries(u.searchParams); let file = null;
        if (req.method === 'POST') {
          const ct = req.headers['content-type'] || ''; const buf = await readBody(req, 220 * 1024 * 1024);
          if (ct.startsWith('multipart/form-data')) { const m = parseMultipart(buf, /boundary=([^;]+)/.exec(ct)[1].replace(/"/g, '')); Object.assign(params, m.fields); file = m.file; }
          else Object.assign(params, Object.fromEntries(new URLSearchParams(buf.toString('utf8'))));
        }
        const r = await handle(store, params, file, { method: req.method, ua: req.headers['user-agent'] || '', iter: ITER, runtime: process.env.DATABASE_URL ? 'node-pg' : 'node' });
        return send(r.status, r.raw ?? JSON.stringify(r.body), null, { 'Cache-Control': 'no-store' });
      }
      if (p.startsWith('/data/')) {
        const d = await serveData(store, p.slice(6));
        if (!d) return send(404, '{"ok":false}', null);
        return send(200, typeof d.body === 'string' ? d.body : Buffer.from(d.body), d.type, { 'Cache-Control': d.cache });
      }
      if (BLOCK.test(p)) return send(404, 'not found', 'text/plain');
      let f = path.join(ROOT, p.endsWith('/') ? p + 'index.html' : p);
      if (!f.startsWith(ROOT)) return send(403, 'no', 'text/plain');
      let st = null; try { st = await fs.stat(f); if (st.isDirectory()) { f = path.join(f, 'index.html'); st = await fs.stat(f); } } catch { st = null; }
      if (!st) return send(404, 'not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': f.endsWith('.html') ? 'no-cache' : 'public, max-age=3600' });
      fss.createReadStream(f).pipe(res);
    } catch (e) { send(500, JSON.stringify({ ok: false, error: String(e && e.message || e) })); }
  });
  srv.listen(PORT, () => console.log(`[추억보관함] http://localhost:${PORT}  저장: ${where}`));
}
main().catch(e => { console.error(e); process.exit(1); });
