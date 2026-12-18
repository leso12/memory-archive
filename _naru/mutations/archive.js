/* 추억보관함 — 쓰기 (나루 사이트 코드) */
const owner = (ctx) => { if (!ctx.owner) ctx.fail('AUTH_REQUIRED', '주인 로그인이 필요해요.', { auth: false }); };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, '+00:00');

/* 주인만: 조각 하나 올리기 (여러 번 나눠 부름) */
export async function put(ctx, a) {
  owner(ctx);
  const sid = String(a?.sid || ''), k = a?.k === 'public' ? 'public' : 'state', i = a?.i | 0, v = String(a?.v ?? '');
  if (!/^[a-z0-9]{8,40}$/.test(sid) || i < 0 || i > 5000) ctx.fail('INVALID_REQUEST', '잘못된 저장 요청이에요.');
  await ctx.sql`INSERT OR REPLACE INTO ma_up (sid, k, i, v, at) VALUES (${sid}, ${k}, ${i}, ${v}, ${ctx.now})`;
  return { part: i };
}
/* 주인만: 올린 조각을 한 번에 바꿔 끼우기 (다른 기기와 충돌 확인) */
export async function commit(ctx, a) {
  owner(ctx);
  const sid = String(a?.sid || ''), nState = a?.nState | 0, nPub = a?.nPub | 0, base = a?.baseRev ?? -1;
  const m = (await ctx.sql`SELECT rev, updated_at FROM ma_meta WHERE id = 1`).rows[0];
  if (!a?.force && base !== (m.rev | 0)) ctx.fail('CONFLICT', '다른 기기에서 먼저 바뀌었어요.', { conflict: true, rev: m.rev | 0, updatedAt: m.updated_at });
  const got = Object.fromEntries((await ctx.sql`SELECT k, count(*) AS n FROM ma_up WHERE sid = ${sid} GROUP BY k`).rows.map((r) => [r.k, r.n | 0]));
  if ((got.state | 0) !== nState || (got.public | 0) !== nPub || nState < 1) ctx.fail('CONFLICT', '저장 조각이 모자라요. 다시 저장해 주세요.', { retry: true });
  await ctx.sql`DELETE FROM ma_blob WHERE k = 'state_prev'`;
  await ctx.sql`UPDATE ma_blob SET k = 'state_prev' WHERE k = 'state'`;
  await ctx.sql`DELETE FROM ma_blob WHERE k = 'public'`;
  await ctx.sql`INSERT INTO ma_blob (k, i, v) SELECT k, i, v FROM ma_up WHERE sid = ${sid}`;
  await ctx.sql`DELETE FROM ma_up WHERE sid = ${sid} OR at < ${ctx.now - 86400000}`;
  const rev = (m.rev | 0) + 1, at = iso(ctx.now);
  await ctx.sql`UPDATE ma_meta SET rev = ${rev}, updated_at = ${at} WHERE id = 1`;
  return { rev, updatedAt: at };
}
/* 누구나: 방문자 수 (count 가 true 면 1 올림) */
export async function hit(ctx, a) {
  const m = (await ctx.sql`SELECT hits_total, hits_days FROM ma_meta WHERE id = 1`).rows[0];
  let days = {}; try { days = JSON.parse(m.hits_days || '{}'); } catch {}
  const day = new Date(ctx.now + 9 * 3600000).toISOString().slice(0, 10);
  let total = m.hits_total | 0;
  if (a?.count) {
    total++; days[day] = (days[day] | 0) + 1;
    const ks = Object.keys(days).sort(); ks.slice(0, Math.max(0, ks.length - 60)).forEach((k) => delete days[k]);
    await ctx.sql`UPDATE ma_meta SET hits_total = ${total}, hits_days = ${JSON.stringify(days)} WHERE id = 1`;
  }
  return { today: days[day] | 0, total };
}
