/* 추억보관함 — 읽기 (나루 사이트 코드) */
const meta = async (ctx) => (await ctx.sql`SELECT rev, updated_at FROM ma_meta WHERE id = 1`).rows[0] || { rev: 0, updated_at: null };
const count = async (ctx, k) => (await ctx.sql`SELECT count(*) AS n FROM ma_blob WHERE k = ${k}`).rows[0].n | 0;
const owner = (ctx) => { if (!ctx.owner) ctx.fail('AUTH_REQUIRED', '주인 로그인이 필요해요.', { auth: false }); };
const range = (a) => { const from = Math.max(0, a?.from | 0), to = Math.min(from + 40, Math.max(from, a?.to | 0)); return [from, to]; };
const join = async (ctx, k, a) => { const [from, to] = range(a); return (await ctx.sql`SELECT v FROM ma_blob WHERE k = ${k} AND i >= ${from} AND i < ${to} ORDER BY i`).rows.map((r) => r.v).join(''); };

/* 누구나: 서버 상태 */
export async function status(ctx) {
  const m = await meta(ctx);
  return { rev: m.rev | 0, updatedAt: m.updated_at, hasPublic: (await count(ctx, 'public')) > 0, owner: ctx.owner, site: ctx.ownerName };
}
/* 누구나: 방문자용 데이터 (조각 수 → 조각 묶음) */
export async function pubMeta(ctx) { const m = await meta(ctx); return { rev: m.rev | 0, n: await count(ctx, 'public') }; }
export async function pubPart(ctx, a) { return join(ctx, 'public', a); }
/* 주인만: 전체 데이터 */
export async function ownerMeta(ctx) { owner(ctx); const m = await meta(ctx); return { rev: m.rev | 0, updatedAt: m.updated_at, n: await count(ctx, 'state') }; }
export async function ownerPart(ctx, a) { owner(ctx); return join(ctx, 'state', a); }
export async function usage(ctx) {
  owner(ctx);
  const up = (await ctx.sql`SELECT count(*) AS n, coalesce(sum(size), 0) AS b FROM _naru_uploads WHERE member IS NULL`).rows[0];
  const sz = async (k) => (await ctx.sql`SELECT coalesce(sum(length(CAST(v AS BLOB))), 0) AS b FROM ma_blob WHERE k = ${k}`).rows[0].b | 0;
  return { images: up.n | 0, imageBytes: up.b | 0, stateBytes: await sz('state'), publicBytes: await sz('public'), devices: 1 };
}
