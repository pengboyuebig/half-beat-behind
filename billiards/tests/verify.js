// 《一杆清台》关卡与引擎校验：node tests/verify.js
'use strict';
const assert = require('node:assert/strict');
const { loadEngine, levelBalls, playLevel } = require('./bot.js');

const E = loadEngine();
const out = [];
let failed = 0;
function check(name, fn){
  try { fn(); out.push('  ✓ ' + name); }
  catch (e){ failed++; out.push('  ✗ ' + name + ' — ' + e.message); }
}

/* ---------- 1. 关卡数据合法性 ---------- */
check('20 关、5 章，编号连续', () => {
  assert.equal(E.LEVELS.length, 20);
  assert.equal(E.CHAPTERS.length, 5);
  E.CHAPTERS.forEach((ch, i) => {
    assert.equal(ch.id, i + 1);
    const ls = E.LEVELS.filter(l => l.ch === ch.id);
    assert.equal(ls.length, [3, 4, 5, 4, 4][i], '第 ' + ch.id + ' 章关数');
  });
  const ids = E.LEVELS.map(l => l.id).join(',');
  assert.equal(ids, '1-1,1-2,1-3,2-1,2-2,2-3,2-4,3-1,3-2,3-3,3-4,3-5,4-1,4-2,4-3,4-4,5-1,5-2,5-3,5-4');
});
check('每关球数符合章节定位（2–3 / 4–5 / 6–9 / 6–10 / 10–14）', () => {
  const ranges = { 1: [2, 3], 2: [4, 5], 3: [6, 9], 4: [6, 10], 5: [10, 14] };
  for (const lv of E.LEVELS){
    const [lo, hi] = ranges[lv.ch];
    assert.ok(lv.balls.length >= lo && lv.balls.length <= hi, lv.id + ' 球数 ' + lv.balls.length);
  }
});
check('每关球位合法：台内、不重叠、不贴袋口、编号合法', () => {
  for (const lv of E.LEVELS){
    const ids = new Set([lv.cue.x, lv.cue.y].map(v => Math.round(v)));
    assert.ok(E.isValidCuePos(E.makeBalls([{ id: 0, x: lv.cue.x, y: lv.cue.y }].concat(lv.balls)), lv.cue.x, lv.cue.y), lv.id + ' 母球位置非法');
    const seen = new Set([0]);
    for (const b of lv.balls){
      assert.ok(seen.has(b.id) === false, lv.id + ' 重复编号 ' + b.id);
      seen.add(b.id);
      assert.ok(b.id >= 1 && b.id <= 15 && b.id !== 8, lv.id + ' 目标球编号非法 ' + b.id);
      assert.ok(b.x >= E.R + 1.5 && b.x <= E.TABLE_W - E.R - 1.5 && b.y >= E.R + 1.5 && b.y <= E.TABLE_H - E.R - 1.5, lv.id + ' 球 ' + b.id + ' 出界');
      for (const pk of E.POCKETS){
        const d = Math.hypot(b.x - pk.x, b.y - pk.y);
        assert.ok(d > pk.r + 3, lv.id + ' 球 ' + b.id + ' 离袋口太近');
      }
    }
    const all = [lv.cue].concat(lv.balls);
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++){
      const d = Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y);
      assert.ok(d >= 2 * E.R + 2, lv.id + ' 球 ' + all[i].id + ' 与 ' + all[j].id + ' 重叠/太近 d=' + d.toFixed(1));
    }
  }
});
check('标准杆 ≤ 宽松线 ≤ 限杆，且标准杆 ≥ 1', () => {
  for (const lv of E.LEVELS){
    assert.ok(lv.par >= 1, lv.id + ' par');
    assert.ok(lv.par <= lv.two, lv.id + ' par/two');
    assert.ok(lv.two < lv.limit, lv.id + ' two/limit');
    assert.ok(lv.name && lv.name.length <= 6, lv.id + ' name');
  }
});

/* ---------- 2. 机器人逐关清台 & 标准杆校准 ---------- */
const rows = [];
check('机器人能在标准杆内清台全部 20 关', () => {
  for (const lv of E.LEVELS){
    const t0 = Date.now();
    const r = playLevel(E, lv);
    rows.push({ lv, r, ms: Date.now() - t0 });
    assert.ok(r.cleared, lv.id + ' 未能清台（' + r.shots + ' 杆后剩 ' + r.balls.filter(b => b.id !== 0 && !b.potted).length + ' 球）');
    assert.ok(r.shots <= lv.limit, lv.id + ' 超过限杆：' + r.shots + ' > ' + lv.limit);
    assert.ok(r.shots <= lv.par, lv.id + ' 机器人 ' + r.shots + ' 杆 > 标准杆 ' + lv.par);
    assert.ok(lv.par - r.shots <= 1, lv.id + ' 标准杆比机器人松太多：' + lv.par + ' vs ' + r.shots);
  }
});

/* ---------- 3. 物理确定性 ---------- */
const lv1 = E.LEVELS[0];
check('同一杆重复模拟结果完全一致（确定性）', () => {
  const bs = E.makeBalls(levelBalls(lv1));
  const a = E.runShot(bs, 0.35, 0.7), b = E.runShot(bs, 0.35, 0.7);
  assert.equal(E.stateHash(a.balls), E.stateHash(b.balls));
  assert.deepEqual(a.events, b.events);
  const c = E.runShot(bs, 0.35, 0.9);
  assert.notEqual(E.stateHash(a.balls), E.stateHash(c.balls));
});
check('runShot 与逐步 stepPhysics 结果一致', () => {
  const bs = E.makeBalls(levelBalls(lv1));
  const a = E.runShot(bs, 0.2, 0.8);
  const step = E.cloneBalls(bs);
  const ev = E.newEvents();
  step[0].vx = Math.cos(0.2) * 0.8 * E.MAX_SPEED; step[0].vy = Math.sin(0.2) * 0.8 * E.MAX_SPEED;
  let n = 0;
  while (E.anyMoving(step) && n++ < 20000) E.stepPhysics(step, E.DT, ev);
  assert.equal(E.stateHash(step), E.stateHash(a.balls));
  assert.deepEqual(ev.potted, a.events.potted);
});

/* ---------- 4. 每日一杆 ---------- */
function datesFrom(start, count){
  const arr = [];
  const d = new Date(start + 'T00:00:00');
  for (let i = 0; i < count; i++){
    arr.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
    d.setDate(d.getDate() + 1);
  }
  return arr;
}
const dailyDates = datesFrom('2026-12-27', 30);
const dailySeeds = new Set();
let dailyTotal = 0;
check('每日一杆：30 天摆球可复现、合法、有解', () => {
  for (const date of dailyDates){
    const c1 = E.dailyConfig(date), c2 = E.dailyConfig(date);
    assert.equal(c1.seed, c2.seed);
    assert.equal(c1.par, c2.par);
    assert.deepEqual(c1.balls, c2.balls);
    dailySeeds.add(c1.seed);
    const n = c1.balls.length - 1;
    assert.ok(n >= 5 && n <= 8, date + ' 球数 ' + n);
    assert.equal(c1.balls[0].id, 0);
    for (let i = 0; i < c1.balls.length; i++){
      const b = c1.balls[i];
      assert.ok(b.x >= E.R && b.x <= E.TABLE_W - E.R && b.y >= E.R && b.y <= E.TABLE_H - E.R, date + ' 球出界');
      for (const pk of E.POCKETS) assert.ok(Math.hypot(b.x - pk.x, b.y - pk.y) > pk.r, date + ' 球在袋口里');
      for (let j = i + 1; j < c1.balls.length; j++){
        const o = c1.balls[j];
        assert.ok(Math.hypot(b.x - o.x, b.y - o.y) >= 2 * E.R + 1, date + ' 球重叠');
      }
    }
    const bot = E.botClear(c1.balls, { maxShots: n + 8 });
    assert.ok(bot.cleared, date + ' 机器人未能清台');
    assert.equal(c1.par, bot.shots, date + ' 标准杆与机器人不一致');
    dailyTotal += bot.shots;
  }
  assert.equal(dailySeeds.size, 30, '30 天的种子应互不相同');
});
check('每日一杆跨年边界（12-31 → 01-01）可生成', () => {
  for (const d of ['2026-12-31', '2027-01-01', '2027-02-28', '2028-02-29']){
    const c = E.dailyConfig(d);
    assert.equal(c.date, d);
    assert.ok(c.balls.length >= 6);
  }
});
check('randomLayout 在不同种子下稳定可复现', () => {
  for (const seed of [1, 42, 987654321]){
    const a = E.randomLayout(seed), b = E.randomLayout(seed);
    assert.ok(a && b);
    assert.deepEqual(a.balls, b.balls);
  }
});

/* ---------- 5. 八球摆球 ---------- */
check('八球三角摆球：15 球不重叠、8 号居中、底排两角一花一全', () => {
  const rack = E.eightRack();
  assert.equal(rack.length, 16);
  assert.equal(rack[0].id, 0);
  const objs = rack.filter(b => b.id !== 0);
  assert.equal(objs.length, 15);
  const ids = objs.map(b => b.id).sort((a, b) => a - b).join(',');
  assert.equal(ids, '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15');
  for (let i = 0; i < rack.length; i++) for (let j = i + 1; j < rack.length; j++){
    const d = Math.hypot(rack[i].x - rack[j].x, rack[i].y - rack[j].y);
    assert.ok(d >= 2 * E.R + 0.03, '重叠 ' + rack[i].id + '/' + rack[j].id + ' d=' + d.toFixed(3));
  }
  for (const b of rack) assert.ok(b.x > E.R && b.x < E.TABLE_W - E.R && b.y > E.R && b.y < E.TABLE_H - E.R);
  // 8 号在第三排正中（x 第三小的一组里）
  const xs = [...new Set(objs.map(b => +b.x.toFixed(2)))].sort((a, b) => a - b);
  const eight = objs.find(b => b.id === 8);
  assert.equal(+eight.x.toFixed(2), xs[2], '8 号在第三排');
  assert.ok(Math.abs(eight.y - 50) < 1e-6, '8 号在第三排正中');
  // 底排（x 最大）两角：一全一花
  const back = objs.filter(b => Math.abs(b.x - xs[4]) < 0.01).sort((a, b) => a.y - b.y);
  assert.equal(back.length, 5);
  assert.notEqual(E.groupOf(back[0].id), E.groupOf(back[4].id), '底排两角应一全一花');
});

/* ---------- 6. 八球 AI 对局（无头） ---------- */
function aiGame(seed){
  const rnd = E.mulberry32(seed);
  let st = E.eightNewGame();
  let shots = 0;
  while (!st.over && shots < 260){
    if (st.ballInHand) E.eightAiPlace(st);
    const prev = Object.assign({}, st, { balls: E.cloneBalls(st.balls) });
    const shot = E.eightBotShot(st, rnd);
    const res = E.runShot(st.balls, shot.angle, shot.power);
    st = E.resolveEight(prev, res).state;
    shots++;
  }
  return { over: st.over, winner: st.winner, shots };
}
check('八球 AI 对局 12 局都能正常结束且双方都有胜场', () => {
  let p = 0, a = 0;
  for (let s = 1; s <= 12; s++){
    const g = aiGame(s * 1013 + 7);
    assert.ok(g.over && (g.winner === 'p1' || g.winner === 'ai'), '第 ' + s + ' 局未结束');
    if (g.winner === 'p1') p++; else a++;
  }
  assert.ok(p >= 2 && a >= 2, '胜负过于一边倒 p1=' + p + ' ai=' + a);
});

/* ---------- 输出 ---------- */
console.log('=== 闯关清台校验 ===');
console.log('');
console.log('关卡校准表：');
console.log('  关卡  名称        球数  标准  宽松  限杆  机器人  落袋  评级    耗时');
for (const row of rows){
  const { lv, r, ms } = row;
  const st = r.shots <= lv.par ? '★★★' : r.shots <= lv.two ? '★★ ' : '★  ';
  console.log('  ' + lv.id.padEnd(5) + lv.name.padEnd(6, '　') + '  ' + String(lv.balls.length).padStart(3) + '   ' +
    String(lv.par).padStart(3) + '   ' + String(lv.two).padStart(3) + '   ' + String(lv.limit).padStart(3) + '   ' +
    String(r.shots).padStart(5) + '   ' + String(r.scratches).padStart(3) + '   ' + st + '  ' + String(ms).padStart(4) + 'ms');
}
console.log('');
console.log('每日一杆 30 天（' + dailyDates[0] + ' 起）：共 ' + dailySeeds.size + ' 种摆法，平均标准杆 ' + (dailyTotal / dailyDates.length).toFixed(2) + ' 杆');
console.log('');
console.log(out.join('\n'));
if (failed){
  console.error('\n校验失败：' + failed + ' 项');
  process.exit(1);
}
console.log('\n全部校验通过');
