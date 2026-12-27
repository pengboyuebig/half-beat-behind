// 《一杆清台》引擎与发布物测试：node --test billiards/tests/game.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadEngine, levelBalls } = require('./bot.js');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
const ENGINE_SRC = HTML.slice(HTML.indexOf('// ===ENGINE_START==='), HTML.indexOf('// ===ENGINE_END==='));
const MAIN_SRC = HTML.slice(HTML.indexOf('// ===MAIN_START==='), HTML.indexOf('// ===MAIN_END==='));
const E = loadEngine(path.join(ROOT, 'index.html'));

/* ---------- 小工具 ---------- */
function bs(list){ return E.makeBalls(list); }
function onlyCue(x, y){ return bs([{ id: 0, x, y }]); }
function distMoved(before, after, id){
  const a = before.find(b => b.id === id), c = after.find(b => b.id === id);
  return Math.hypot(c.x - a.x, c.y - a.y);
}
// 伪造一杆结果（只填规则需要的字段），用于测试八球判定而不跑物理
function fakeShot(state, opts){
  const balls = E.cloneBalls(state.balls);
  for (const id of opts.potted){
    const b = balls.find(x => x.id === id);
    if (b) b.potted = true;
  }
  const events = Object.assign(E.newEvents(), {
    firstHit: opts.firstHit === undefined ? null : opts.firstHit,
    potted: opts.potted.slice(),
    pockets: opts.potted.map(() => 0)
  });
  return { balls, events, time: 1 };
}
function eightMidGame(over){
  const st = E.eightNewGame();
  st.broken = true;
  st.open = false;
  st.ballInHand = false;
  st.headOnly = false;
  st.groups = { p1: 'solid', ai: 'stripe' };
  Object.assign(st, over || {});
  return st;
}
function potGroup(st, ids){
  for (const id of ids){
    const b = st.balls.find(x => x.id === id);
    if (b) b.potted = true;
  }
  return st;
}
function aiGame(seed, cap){
  const rnd = E.mulberry32(seed);
  let st = E.eightNewGame();
  let shots = 0;
  while (!st.over && shots < (cap || 260)){
    if (st.ballInHand) E.eightAiPlace(st);
    const prev = Object.assign({}, st, { balls: E.cloneBalls(st.balls) });
    const shot = E.eightBotShot(st, rnd);
    st = E.resolveEight(prev, E.runShot(st.balls, shot.angle, shot.power)).state;
    shots++;
  }
  return { over: st.over, winner: st.winner, shots, fouls: st.fouls };
}

/* ---------- 1. 发布物结构 ---------- */
test('index.html 结构与版本号一致', () => {
  assert.equal((HTML.match(/<script>/g) || []).length, 2, '恰好两个内联 script');
  assert.equal((HTML.match(/<\/script>/g) || []).length, 2);
  assert.equal(SCRIPTS.length, 2);
  SCRIPTS.forEach((s, i) => assert.doesNotThrow(() => new Function(s), 'script ' + i + ' 语法错误'));
  assert.ok(/<title>[^<]*一杆清台[^<]*<\/title>/.test(HTML), '标题含游戏名');
  assert.equal((HTML.match(/<meta name="version" content="(\d+\.\d+\.\d+)">/)[1]), '0.4.0');
  const ver = MAIN_SRC.match(/const VERSION = '([\d.]+)'/)[1];
  assert.equal(HTML.match(/<meta name="version" content="([\d.]+)">/)[1], ver, 'meta 版本与主脚本一致');
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('v' + ver), 'README 提到当前版本 v' + ver);
});

test('鼠标输入模型：悬停只瞄准、按下锁角、向后拖蓄力、Esc 取消', () => {
  assert.match(MAIN_SRC, /if \(e\.pointerType === 'mouse' && e\.button !== 0\) return;/, '鼠标只响应左键');
  assert.match(MAIN_SRC, /aim\.mouse = e\.pointerType === 'mouse';/, '按指针类型分流');
  assert.match(MAIN_SRC, /if \(aim\.mouse\)\{\n\s*const p = toTable[\s\S]{0,200}G\.angle = Math\.atan2\(p\.y - cue\.y, p\.x - cue\.x\);/, '鼠标按下锁定光标瞄准角');
  const mb = MAIN_SRC.match(/else if \(aim\.mouse\)\{([\s\S]*?)\n    \} else \{/);
  assert.ok(mb, '鼠标蓄力分支存在');
  assert.match(mb[1], /dirToDesign\(-Math\.cos\(G\.angle\), -Math\.sin\(G\.angle\)\)/, '沿瞄准反方向投影');
  assert.ok(!/G\.angle\s*=/.test(mb[1]), '鼠标拖动不再改角度，只按投影蓄力');
  assert.ok(mb[1].includes('PULL_DEAD) / PULL_RANGE'), '投影距离映射为力度');
  assert.match(MAIN_SRC, /else \{\n      const ddx = \(e\.clientX - aim\.x0\) \/ view\.s, ddy = \(e\.clientY - aim\.y0\) \/ view\.s;\n      const len = Math\.hypot\(ddx, ddy\) \/ geo\.ts;\n      if \(len > PULL_DEAD\) G\.angle = dragToAngle\(ddx, ddy\);/, '触屏仍由拖拽方向决定角度');
  assert.match(MAIN_SRC, /code === 'Escape' \|\| code === 'KeyP'\) && aim\.dragging && aim\.mode === 'pull'/, '蓄力中 Esc 取消');
  assert.match(MAIN_SRC, /function pauseRun\(\)\{[\s\S]{0,140}aim\.mode === 'pull'\)\{ G\.power = 0; syncPower\(\); setTip\(aimTipText\(\)\); \}/, '暂停时清掉蓄力并恢复提示');
  assert.ok(!/function resumeRun\(\)\{[\s\S]{0,220}setTip\(/.test(MAIN_SRC), '继续时不覆盖八球/自由球等已有提示');
  assert.match(MAIN_SRC, /if \(G && aim\.mode === 'pull'\)\{ G\.power = 0; syncPower\(\); if \(G\.phase === 'aim' && !G\.edit\) setTip\(aimTipText\(\)\); \}/, 'pointercancel 打断蓄力时恢复提示');
  assert.match(MAIN_SRC, /G\.phase !== 'aim'\)\{ if \(G\.phase === 'moving'\) toast\('等球停下再撤销'/, '悔杆只在滚动中提示等待，结算态不误报');
  assert.ok(MAIN_SRC.includes("canvas.addEventListener('contextmenu', e => e.preventDefault())"), '画布禁用右键菜单');
  assert.match(MAIN_SRC, /el\.addEventListener\('click', \(\) => \{ Sfx\.ensure\(\); Sfx\.click\(\); fn\(\); try \{ el\.blur\(\); \}/, '按钮点击后失焦');
  assert.match(MAIN_SRC, /function aimTipText\(\)\{[\s\S]{0,320}G\.ballInHand\) return '白球落袋/, '提示文案统一收口');
});

test('引擎块 / 主脚本块标记各一次且顺序正确', () => {
  for (const mk of ['// ===ENGINE_START===', '// ===ENGINE_END===', '// ===MAIN_START===', '// ===MAIN_END===']){
    assert.equal(HTML.split(mk).length - 1, 1, mk + ' 应只出现一次');
  }
  assert.ok(HTML.indexOf('// ===ENGINE_START===') < HTML.indexOf('// ===ENGINE_END==='));
  assert.ok(HTML.indexOf('// ===ENGINE_END===') < HTML.indexOf('// ===MAIN_START==='));
  assert.ok(HTML.indexOf('// ===MAIN_START===') < HTML.indexOf('// ===MAIN_END==='));
});

test('引擎块是纯逻辑：不碰 DOM、存储与动画', () => {
  for (const bad of ['document', 'window', 'localStorage', 'requestAnimationFrame', 'canvas', 'getElementById']){
    assert.ok(!ENGINE_SRC.includes(bad), '引擎块不应出现 ' + bad);
  }
});

test('自由模式已接线：菜单入口、摆球按钮、E 键与自动开局', () => {
  assert.ok(/id="btnFree"[^>]*>.*?自由模式/s.test(HTML), '主菜单应有自由模式入口');
  assert.ok(/id="btnEdit"[^>]*aria-label="摆球"/.test(HTML), 'HUD 应有摆球按钮');
  assert.ok(MAIN_SRC.includes("on('btnFree', startFree)"), 'btnFree 绑定 startFree');
  assert.ok(MAIN_SRC.includes("on('btnEdit', toggleEdit)"), 'btnEdit 绑定 toggleEdit');
  assert.match(MAIN_SRC, /function launchShot[\s\S]{0,80}if \(!G \|\| G\.edit \|\|/, '编辑态禁止出杆');
  assert.match(MAIN_SRC, /function pauseRun\(\)\{[\s\S]{0,260}aim\.mode === 'edit'[\s\S]{0,120}b\.x = aim\.ox/, '暂停时还原拖动中的球');
  assert.match(MAIN_SRC, /G\.kind === 'free' && code === 'KeyE'/, 'E 键切换摆球');
  assert.match(MAIN_SRC, /if \(G\.edit\)\{\n\s*(?:G\.undo = null;\n\s*)?G\.balls = freeCompact\(G\.balls\);/, '进入摆球先清掉落袋球释放编号');
  assert.match(MAIN_SRC, /function finishEditDrag\(\)\{[\s\S]{0,140}if \(b\.x === aim\.ox && b\.y === aim\.oy\) return;/, '摆球点一下不拖动应直接返回，不校验误报');
  assert.ok(/id="btnUndo"[^>]*aria-label="撤销上一杆"/.test(HTML), 'HUD 应有悔杆按钮');
  assert.ok(MAIN_SRC.includes("on('btnUndo', undoShot)"), 'btnUndo 绑定 undoShot');
  assert.match(MAIN_SRC, /G\.kind === 'free' && \(code === 'KeyZ' \|\| code === 'KeyU'\)/, 'Z/U 键撤销上一杆');
  assert.match(MAIN_SRC, /if \(G\.kind === 'free'\) G\.undo = \{ balls: cloneBalls\(G\.balls\)/, '出杆前记录悔杆快照');
  assert.match(MAIN_SRC, /function undoShot\(\)\{[\s\S]{0,600}G\.balls = cloneBalls\(u\.balls\)/, '悔杆恢复出杆前的球位');
  assert.match(MAIN_SRC, /if \(cue\)\{\n\s*cue\.potted = false;[\s\S]{0,160}isValidCuePos\(G\.balls, cue\.x, cue\.y\)[\s\S]{0,120}findFreeSpot/, '摆球恢复白球时校验位置，袋口白球移到空位');
  assert.match(MAIN_SRC, /G\.base = cloneBalls\(G\.balls\)/, '记录本桌摆法快照');
  assert.match(MAIN_SRC, /else if \(k === 'free'\) restartFree\(\)/, '自由模式重开回到本桌');
  assert.match(MAIN_SRC, /btnAgain\.textContent = '重打本桌'/, '结算页可重打本桌');
  assert.match(MAIN_SRC, /btnRetry\.textContent = '换一桌随机'/, '结算页可换一桌');
  assert.match(MAIN_SRC, /if \(!plan\)\{ toast\(/, '无球可提示时给出反馈');
  assert.match(MAIN_SRC, /a === 'free'\) startFree\(\)/, 'autoStart 支持 free');
  assert.ok(MAIN_SRC.includes('/^[1-5]-[1-5]$/'), '自动开局覆盖 5 章关号');
  assert.ok(MAIN_SRC.includes("'一二三四五'[ch.id - 1]"), '选关页章节序号覆盖第五章');
  assert.ok(!/共 12 关/.test(HTML) && !/36 枚/.test(HTML), '文案已随 20 关更新');
  for (const k of ['level', 'daily', 'practice', 'free', 'eight']){
    assert.ok(MAIN_SRC.includes("'" + k + "'"), '模式 ' + k + ' 应存在');
  }
});

test('没有遗留调试探针代码', () => {
  assert.ok(!/TEMP-PROBE|probeTitle|DBG\.probe/.test(HTML), '存在临时探针残留');
  assert.ok(!/qp\.has\('probe'\)/.test(HTML));
});

test('主脚本常量约定：存档键、袋名、成就数', () => {
  assert.match(MAIN_SRC, /const SAVE_KEY = 'cue_v1', MUTE_KEY = 'cue_mute'/);
  assert.equal((MAIN_SRC.match(/const POCKET_NAME = \[[^\]]*\]/)[0].match(/'/g) || []).length / 2, 6);
  assert.equal((MAIN_SRC.match(/const ACHS = \[[\s\S]*?\n\];/)[0].match(/\{ id: '/g) || []).length, 12, '成就 12 项');
});

/* ---------- 2. 台面与袋口 ---------- */
test('台面尺寸与六个袋口位置', () => {
  assert.equal(E.TABLE_W, 200);
  assert.equal(E.TABLE_H, 100);
  assert.equal(E.POCKETS.length, 6);
  assert.deepEqual(E.POCKETS.map(p => p.x + ',' + p.y), ['0,0', '100,0', '200,0', '0,100', '100,100', '200,100']);
  assert.equal(E.POCKETS[0].r, E.CORNER_R);
  assert.equal(E.POCKETS[1].r, E.SIDE_R);
  assert.ok(E.CORNER_R > E.SIDE_R, '角袋应比中袋略大');
});

/* ---------- 3. 物理 ---------- */
test('直球沿方向前进，最终完全停下', () => {
  const before = onlyCue(40, 50);
  const r = E.runShot(before, 0, 0.25);
  const cue = r.balls[0];
  assert.ok(cue.x > 45, '母球应前进，实际 x=' + cue.x.toFixed(1));
  assert.ok(Math.abs(cue.y - 50) < 1e-9, '水平出杆不应偏移 y');
  assert.equal(cue.vx, 0);
  assert.equal(cue.vy, 0);
  assert.ok(!cue.potted);
  assert.ok(r.time > 0 && r.time < E.MAX_SHOT_T);
});

test('力度越大母球走得越远', () => {
  const d = [0.15, 0.3, 0.5].map(p => E.runShot(onlyCue(30, 50), 0, p).balls[0].x);
  assert.ok(d[0] < d[1] && d[1] < d[2], '距离应递增：' + d.map(v => v.toFixed(1)).join(' < '));
  assert.ok(d[2] < E.TABLE_W - E.R, '仍在台面内');
});

test('撞库反弹：不越界、法向速度反向并记录 cushion', () => {
  const before = bs([{ id: 0, x: 60, y: 30 }]);
  const r = E.runShot(before, -Math.PI / 2, 0.3);
  const cue = r.balls[0];
  assert.ok(cue.y > E.R + 0.05, '反弹后应回到台面内，y=' + cue.y.toFixed(2));
  assert.ok(cue.y < 30, '比出发点更靠近上库');
  assert.ok(r.events.cushions.length >= 1, '应记录一次库边碰撞');
  const live = E.cloneBalls(before);
  const ev = E.newEvents();
  live[0].vy = -0.3 * E.MAX_SPEED;
  for (let i = 0; i < 20000 && E.anyMoving(live); i++){
    E.stepPhysics(live, E.DT, ev);
    assert.ok(live[0].y >= E.R - 1e-6 && live[0].y <= E.TABLE_H - E.R + 1e-6, '第 ' + i + ' 步越出上下库');
    assert.ok(live[0].x >= 0 && live[0].x <= E.TABLE_W);
  }
  assert.ok(ev.cushions.length >= 1);
});

test('正碰传递动量：目标球被推开，母球几乎停住', () => {
  const before = bs([{ id: 0, x: 40, y: 50 }, { id: 1, x: 70, y: 50 }]);
  const r = E.runShot(before, 0, 0.4);
  const cue = r.balls[0], obj = r.balls[1];
  assert.ok(obj.x > 75, '目标球应被撞走，x=' + obj.x.toFixed(1));
  assert.ok(distMoved(before, r.balls, 1) > distMoved(before, r.balls, 0) * 2, '目标球位移应远大于母球');
  assert.ok(obj.x - cue.x > 2 * E.R, '两球分开');
  assert.deepEqual(r.events.potted, []);
});

test('目标球进袋后从台面移除并记录袋号', () => {
  const before = bs([{ id: 0, x: 100, y: 50 }, { id: 1, x: 100, y: 25 }]);
  const r = E.runShot(before, -Math.PI / 2, 0.3);
  assert.ok(r.events.potted.includes(1), '1 号应进袋：' + r.events.potted.join(','));
  assert.equal(r.events.pockets[0], 1, '进的是上中袋');
  assert.equal(r.balls.find(b => b.id === 1).potted, true);
  assert.ok(!r.events.potted.includes(0), '白球不应落袋');
});

test('白球落袋记入 events（自由球的前提）', () => {
  const r = E.runShot(onlyCue(100, 20), -Math.PI / 2, 0.2);
  assert.ok(r.events.potted.includes(0), '白球应进袋');
  assert.equal(r.balls[0].potted, true);
});

test('同一杆重复模拟结果逐位一致', () => {
  const src = bs(levelBalls(E.LEVELS[3]));
  const a = E.runShot(src, 0.4, 0.7), b = E.runShot(src, 0.4, 0.7);
  assert.equal(E.stateHash(a.balls), E.stateHash(b.balls));
  assert.deepEqual(a.events, b.events);
  const c = E.runShot(src, 0.4, 0.95);
  assert.notEqual(E.stateHash(a.balls), E.stateHash(c.balls), '不同力度应给出不同局面');
});

test('aimPreview 给出假想球位置与目标球方向', () => {
  const balls = bs([{ id: 0, x: 40, y: 50 }, { id: 1, x: 70, y: 50 }]);
  const hit = E.aimPreview(balls, 0);
  assert.equal(hit.hit, true);
  assert.equal(hit.ballId, 1);
  assert.ok(Math.abs(hit.x - (70 - 2 * E.R)) < 1e-6, '假想球心应贴着目标球');
  assert.ok(hit.dx > 0.99 && Math.abs(hit.dy) < 1e-6, '目标球去向应沿 +x');
  const miss = E.aimPreview(bs([{ id: 0, x: 40, y: 50 }, { id: 1, x: 40, y: 20 }]), Math.PI / 2);
  assert.equal(miss.hit, false);
  assert.ok(Math.abs(miss.y - (E.TABLE_H - E.R)) < 1e-6);
});

/* ---------- 4. 母球摆放 ---------- */
test('isValidCuePos 拒绝出界、压球与袋口', () => {
  const balls = bs([{ id: 0, x: 40, y: 50 }, { id: 1, x: 100, y: 50 }]);
  assert.equal(E.isValidCuePos(balls, 40, 50), true, '空位可用（自身位置忽略母球）');
  assert.equal(E.isValidCuePos(balls, 100, 50), false, '与目标球重叠');
  assert.equal(E.isValidCuePos(balls, 1, 50), false, '越出左库');
  assert.equal(E.isValidCuePos(balls, 100, 1), false, '越出上库');
  assert.equal(E.isValidCuePos(balls, 1.5, 1.5), false, '袋口里放不下');
  assert.equal(E.isValidCuePos(balls, 100, 40), true);
});

test('开球线限制与 findFreeSpot 兜底', () => {
  const balls = bs([{ id: 0, x: 40, y: 50 }, { id: 1, x: 100, y: 50 }]);
  assert.equal(E.isValidCuePos(balls, 120, 50, { head: true }), false, '开球线外');
  assert.equal(E.isValidCuePos(balls, 30, 70, { head: true }), true, '开球线内空位');
  const packed = bs([{ id: 0, x: 40, y: 50 }, { id: 1, x: 100, y: 50 }, { id: 2, x: 100, y: 52 }]);
  const spot = E.findFreeSpot(packed, { head: true, x: 40, y: 50 });
  assert.ok(spot.x <= 50, '应在开球线内：x=' + spot.x);
  assert.equal(E.isValidCuePos(packed, spot.x, spot.y, { head: true }), true);
});

test('袋口白球：非法位置被拒、findFreeSpot 给出的合法位不会瞬间落袋', () => {
  const pk = E.POCKETS[0];
  const balls = bs([{ id: 0, x: pk.x + 0.6, y: pk.y + 0.6 }, { id: 3, x: 100, y: 50 }]);
  assert.equal(E.isValidCuePos(balls, pk.x + 0.6, pk.y + 0.6), false, '白球停在袋口内不合法');
  const bad = E.runShot(bs([{ id: 0, x: pk.x + 0.6, y: pk.y + 0.6 }, { id: 3, x: 100, y: 50 }]), 0.6, 0.8);
  assert.ok(bad.events.potted.indexOf(0) >= 0, '袋口白球一出杆就落袋（正是要避免的场景）');
  const spot = E.findFreeSpot(balls, { x: pk.x + 0.6, y: pk.y + 0.6 });
  assert.equal(E.isValidCuePos(balls, spot.x, spot.y), true, '兜底位必须合法');
  const good = E.runShot(bs([{ id: 0, x: spot.x, y: spot.y }, { id: 3, x: 100, y: 50 }]), 0.6, 0.8);
  assert.equal(good.events.potted.indexOf(0), -1, '合法位白球不会瞬间落袋');
});

/* ---------- 5. 关卡数据与机器人 ---------- */
test('20 关、5 章，关号与章节定位正确', () => {
  assert.equal(E.LEVELS.length, 20);
  assert.equal(E.CHAPTERS.length, 5);
  assert.equal(E.LEVELS.map(l => l.id).join(','), '1-1,1-2,1-3,2-1,2-2,2-3,2-4,3-1,3-2,3-3,3-4,3-5,4-1,4-2,4-3,4-4,5-1,5-2,5-3,5-4');
  const want = { 1: [2, 3], 2: [4, 5], 3: [6, 9], 4: [6, 10], 5: [10, 14] };
  for (const lv of E.LEVELS){
    assert.ok([1, 2, 3, 4, 5].includes(lv.ch), lv.id + ' 章节号');
    const n = lv.balls.length;
    assert.ok(n >= want[lv.ch][0] && n <= want[lv.ch][1], lv.id + ' 球数 ' + n);
    assert.ok(lv.par >= 1 && lv.par <= lv.two && lv.two < lv.limit, lv.id + ' 杆数线');
    for (const b of lv.balls) assert.ok(b.id >= 1 && b.id <= 15 && b.id !== 8, lv.id + ' 目标球编号 ' + b.id);
    assert.equal(new Set(lv.balls.map(b => b.id)).size, n, lv.id + ' 编号重复');
  }
});

test('机器人能在标准杆内清台全部 20 关', () => {
  for (const lv of E.LEVELS){
    const r = E.botClear(levelBalls(lv), { maxShots: 40 });
    assert.ok(r.cleared, lv.id + ' 未能清台');
    assert.ok(r.shots <= lv.par, lv.id + ' 机器人 ' + r.shots + ' 杆 > 标准杆 ' + lv.par);
    assert.equal(r.log.length, r.shots, lv.id + ' 杆序日志长度');
    assert.ok(r.log.every(s => s.targetId >= 1), lv.id + ' 每杆都应有明确目标球');
  }
});

test('starsFor 的评级边界', () => {
  const cfg = { par: 4, two: 5, limit: 7 };
  assert.equal(E.starsFor(3, cfg), 3);
  assert.equal(E.starsFor(4, cfg), 3);
  assert.equal(E.starsFor(5, cfg), 2);
  assert.equal(E.starsFor(7, cfg), 1);
  assert.equal(E.starsFor(8, cfg), 0, '超限杆不给星');
  assert.equal(E.starsFor(9, { par: 6, two: 8, limit: 0 }), 1, '每日不限杆只按 par/two 判');
});

/* ---------- 6. 每日一杆 / 随机摆球 ---------- */
test('每日一杆同一天可复现、不同天不同台', () => {
  const a1 = E.dailyConfig('2026-12-27'), a2 = E.dailyConfig('2026-12-27');
  assert.deepEqual(a1.balls, a2.balls);
  assert.equal(a1.par, a2.par);
  assert.equal(a1.seed, a2.seed);
  assert.equal(a1.date, '2026-12-27');
  const b = E.dailyConfig('2026-12-28');
  assert.notEqual(b.seed, a1.seed, '相邻两天应不同');
  assert.ok(b.balls.map(x => x.x).join() !== a1.balls.map(x => x.x).join());
});

test('每日一杆的标准杆等于机器人杆数', () => {
  for (const d of ['2026-12-27', '2027-01-05', '2027-03-14', '2028-02-29']){
    const c = E.dailyConfig(d);
    const n = c.balls.length - 1;
    assert.ok(n >= 5 && n <= 8, d + ' 球数 ' + n);
    const bot = E.botClear(c.balls, { maxShots: n + 8 });
    assert.ok(bot.cleared, d + ' 机器人未能清台');
    assert.equal(c.par, bot.shots, d + ' 标准杆应为机器人杆数');
    assert.equal(c.two, bot.shots + 2);
    assert.equal(c.limit, 0, '每日一杆不限杆');
  }
});

test('randomLayout 由种子决定且摆位合法', () => {
  for (const seed of [7, 1234, 987654321]){
    const a = E.randomLayout(seed), b = E.randomLayout(seed);
    assert.ok(a && a.balls.length >= 6, 'seed ' + seed + ' 应能摆出台面');
    assert.deepEqual(a.balls, b.balls);
    assert.equal(a.balls[0].id, 0);
    const ids = a.balls.slice(1).map(x => x.id);
    assert.equal(new Set(ids).size, ids.length, 'seed ' + seed + ' 编号重复');
    assert.ok(ids.every(id => id !== 8), '随机摆球不用 8 号');
    for (const ball of a.balls){
      assert.ok(ball.x > E.R && ball.x < E.TABLE_W - E.R && ball.y > E.R && ball.y < E.TABLE_H - E.R);
      for (const pk of E.POCKETS) assert.ok(Math.hypot(ball.x - pk.x, ball.y - pk.y) > 10.5, '离袋口太近');
    }
    for (let i = 0; i < a.balls.length; i++) for (let j = i + 1; j < a.balls.length; j++){
      assert.ok(Math.hypot(a.balls[i].x - a.balls[j].x, a.balls[i].y - a.balls[j].y) >= 2 * E.R + 9, '两球太近');
    }
  }
});

/* ---------- 6.5 自由模式摆球 ---------- */
function freeTable(list){ return bs(list); }
test('freeAddBall 顺序取号、越界与重叠拒绝、14 颗封顶', () => {
  const t = freeTable([{ id: 0, x: 40, y: 50 }]);
  const a = E.freeAddBall(t, 100, 50);
  assert.equal(a.ok, true, '空位应能加球');
  assert.equal(a.id, 1, '取最小可用号');
  assert.equal(t.length, 2);
  assert.equal(E.freeAddBall(t, 100, 50).ok, false, '与已有球重叠应拒绝');
  assert.equal(E.freeAddBall(t, 100, 2).ok, false, '贴袋口应拒绝');
  assert.equal(E.freeAddBall(t, 300, 50).ok, false, '出界应拒绝');
  assert.equal(E.freeAddBall(t, 1, 50).ok, false, '越左库应拒绝');
  assert.equal(t.length, 2, '失败的加球不应改台面');
  const full = freeTable([{ id: 0, x: 40, y: 50 }].concat(E.FREE_IDS.map((id, i) => ({ id, x: 0, y: 0 }))));
  assert.equal(E.freeNextId(full), 0, '14 颗目标球用尽');
  assert.deepEqual(E.freeAddBall(full, 150, 50), { ok: false, reason: 'full' });
});

test('freeCanPlace / freeMoveBall 的合法性判定', () => {
  const t = freeTable([{ id: 0, x: 40, y: 50 }, { id: 1, x: 100, y: 50 }]);
  assert.equal(E.freeCanPlace(t, 140, 50, -1), true);
  assert.equal(E.freeCanPlace(t, 100, 50, 1), true, '忽略自身时应可用');
  assert.equal(E.freeCanPlace(t, 100, 50, -1), false, '不忽略自身时与 1 号冲突');
  assert.equal(E.freeCanPlace(t, 100, 44, -1), false, '间距不足 2R+0.6');
  assert.equal(E.freeMoveBall(t, 1, 150, 60), true);
  assert.deepEqual([t[1].x, t[1].y], [150, 60]);
  assert.equal(E.freeMoveBall(t, 1, 150, 60), true, '原位重合自身应允许');
  assert.equal(E.freeMoveBall(t, 1, 40, 50), false, '不能压到白球');
  assert.equal(E.freeMoveBall(t, 1, 105, 3), false, '不能贴袋口');
  assert.equal(E.freeMoveBall(t, 0, 100, 60), true, '白球可摆到合法空位');
  assert.equal(E.freeMoveBall(t, 0, 150, 58), false, '白球距目标球太近');
  assert.equal(E.freeMoveBall(t, 7, 60, 60), false, '不存在的球不应改动');
});

test('freeRemoveBall 只移除目标球，移除后编号可复用', () => {
  const t = freeTable([{ id: 0, x: 40, y: 50 }, { id: 1, x: 100, y: 50 }, { id: 2, x: 140, y: 50 }]);
  assert.equal(E.freeRemoveBall(t, 0), false, '白球不可移除');
  assert.equal(E.freeRemoveBall(t, 99), false, '不存在的球');
  assert.equal(E.freeRemoveBall(t, 1), true);
  assert.equal(t.length, 2);
  assert.equal(E.freeNextId(t), 1, '移除后 1 号可再次使用');
  const add = E.freeAddBall(t, 100, 50);
  assert.equal(add.ok, true, 'add ok');
  assert.equal(add.id, 1);
});

test('freeCompact 落袋球清出台面并释放编号', () => {
  const t = freeTable([{ id: 0, x: 40, y: 50 }, { id: 1, x: 100, y: 50 }, { id: 2, x: 140, y: 50 }]);
  t.find(b => b.id === 1).potted = true;
  const c = E.freeCompact(t);
  assert.deepEqual(c.map(b => b.id), [0, 2], '只留下白球与未落袋球');
  assert.equal(c.length, 2);
  const add = E.freeAddBall(c, 100, 50);
  assert.equal(add.ok, true, '释放的 1 号可重新摆回');
  assert.equal(add.id, 1);
  t.find(b => b.id === 0).potted = true;
  assert.deepEqual(E.freeCompact(t).map(b => b.id), [0, 2], '白球即使落袋也保留');
});

test('自由模式的台面总能被机器人清完（摆球结果可解）', () => {
  const t = freeTable([{ id: 0, x: 40, y: 50 }]);
  for (let i = 0; i < 6; i++){
    let placed = 0;
    for (let x = 20; x < 190 && !placed; x += 7){
      for (let y = 15; y < 90 && !placed; y += 7){
        const r = E.freeAddBall(t, x, y);
        if (r.ok) placed = 1;
      }
    }
    assert.equal(placed, 1, '第 ' + (i + 1) + ' 颗应能找到空位');
  }
  const bot = E.botClear(t, { maxShots: 30 });
  assert.equal(bot.cleared, true, '机器人应能清台，剩 ' + bot.balls.filter(b => b.id !== 0 && !b.potted).length + ' 球');
});

/* ---------- 7. 八球规则 ---------- */
test('八球摆球：16 球、8 号居中、底排两角一全一花', () => {
  const rack = E.eightRack();
  assert.equal(rack.length, 16);
  assert.equal(rack[0].id, 0);
  assert.equal(rack.slice(1).map(b => b.id).sort((a, b) => a - b).join(','), '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15');
  const eight = rack.find(b => b.id === 8);
  assert.ok(Math.abs(eight.y - 50) < 1e-9, '8 号在三角正中');
  for (let i = 0; i < rack.length; i++) for (let j = i + 1; j < rack.length; j++){
    assert.ok(Math.hypot(rack[i].x - rack[j].x, rack[i].y - rack[j].y) >= 2 * E.R, '摆球重叠');
  }
  const objs = rack.filter(b => b.id !== 0);
  const xs = [...new Set(objs.map(b => +b.x.toFixed(2)))].sort((a, b) => a - b);
  const back = objs.filter(b => Math.abs(b.x - xs[4]) < 0.01).sort((a, b) => a.y - b.y);
  assert.equal(back.length, 5);
  assert.notEqual(E.groupOf(back[0].id), E.groupOf(back[4].id));
  assert.equal(E.groupOf(8), 'eight');
  assert.equal(E.groupOf(1), 'solid');
  assert.equal(E.groupOf(11), 'stripe');
  assert.equal(E.groupOf(0), 'cue');
});

test('八球开局：台面开放、母球自由球且在开球线', () => {
  const st = E.eightNewGame();
  assert.equal(st.turn, 'p1');
  assert.equal(st.open, true);
  assert.equal(st.broken, false);
  assert.equal(st.over, false);
  assert.deepEqual(st.groups, { p1: null, ai: null });
  assert.equal(st.ballInHand, true);
  assert.equal(st.headOnly, true);
  assert.equal(st.fouls, 0);
  assert.deepEqual(st.pots, { p1: 0, ai: 0 });
  assert.deepEqual(E.eightTargets(st, 'p1').filter(id => id === 8), [], '开放台面不应以 8 号为目标');
  assert.equal(E.legalTargets(st.balls, { group: null }).length, 14);
});

test('开球把 8 号打进了 → 重新摆球，不算负', () => {
  const st = E.eightNewGame();
  const out = E.resolveEight(st, fakeShot(st, { firstHit: 8, potted: [8] }));
  assert.equal(out.rerack, true);
  assert.equal(out.winner, null);
  assert.equal(out.state.balls.length, 16);
  assert.equal(out.state.balls.find(b => b.id === 8).potted, false);
  assert.equal(out.state.turn, 'p1');
  assert.equal(out.state.ballInHand, true);
  assert.equal(out.state.headOnly, true);
  assert.equal(out.state.over, false);
  assert.match(out.state.message, /重新摆球/);
});

test('开球进球即定组并继续出杆', () => {
  const st = E.eightNewGame();
  const out = E.resolveEight(st, fakeShot(st, { firstHit: 1, potted: [1] }));
  assert.equal(out.foul, false);
  assert.equal(out.state.open, true, '开球进球后端面仍开放，下一杆才定组');
  assert.equal(out.state.turn, 'p1');
  assert.equal(out.state.pots.p1, 1);
  assert.equal(out.state.broken, true);
  assert.match(out.state.message, /台面仍开放/);

  const nx = Object.assign(E.eightNewGame(), { broken: true, ballInHand: false, headOnly: false });
  const out2 = E.resolveEight(nx, fakeShot(nx, { firstHit: 1, potted: [1] }));
  assert.equal(out2.state.open, false);
  assert.equal(out2.state.groups.p1, 'solid');
  assert.equal(out2.state.groups.ai, 'stripe');
  assert.equal(out2.assigned, 'solid');
  assert.equal(out2.state.turn, 'p1');
  assert.match(out2.state.message, /定组/);
});

test('开球没进球则换人', () => {
  const st = Object.assign(E.eightNewGame(), { broken: true, ballInHand: false, headOnly: false });
  const out = E.resolveEight(st, fakeShot(st, { firstHit: 3, potted: [] }));
  assert.equal(out.foul, false);
  assert.equal(out.state.turn, 'ai');
  assert.equal(out.state.ballInHand, false);
  assert.match(out.state.message, /换人/);
});

test('空杆判犯规并给对手自由球', () => {
  const st = eightMidGame();
  const out = E.resolveEight(st, fakeShot(st, { firstHit: null, potted: [] }));
  assert.equal(out.foul, true);
  assert.equal(out.reason, '空杆');
  assert.equal(out.state.fouls, 1);
  assert.equal(out.state.turn, 'ai');
  assert.equal(out.state.ballInHand, true);
  assert.equal(out.state.lastFoul, '空杆');
  assert.match(out.state.message, /自由球/);
});

test('先碰到对手的球判犯规', () => {
  const st = eightMidGame();
  const out = E.resolveEight(st, fakeShot(st, { firstHit: 9, potted: [] }));
  assert.equal(out.foul, true);
  assert.match(out.reason, /对手的球/);
  assert.equal(out.state.turn, 'ai');

  const st2 = eightMidGame({ groups: { p1: 'stripe', ai: 'solid' } });
  const out2 = E.resolveEight(st2, fakeShot(st2, { firstHit: 3, potted: [3] }));
  assert.equal(out2.foul, true, '打进对手的球也算犯规起点');
  assert.equal(out2.state.turn, 'ai');
  assert.equal(out2.state.pots.ai, 1, '对手的球记在对手账上');
});

test('白球落袋判犯规，球权与自由球交给对手', () => {
  const st = eightMidGame();
  const out = E.resolveEight(st, fakeShot(st, { firstHit: 1, potted: [0] }));
  assert.equal(out.foul, true);
  assert.equal(out.reason, '白球落袋');
  assert.equal(out.state.ballInHand, true);
  assert.equal(out.state.turn, 'ai');
  assert.equal(out.state.pots.p1, 0, '只落白球不给进球');
});

test('清完本组前打进 8 号判负', () => {
  const st = eightMidGame();
  const out = E.resolveEight(st, fakeShot(st, { firstHit: 8, potted: [8] }));
  assert.equal(out.state.over, true);
  assert.equal(out.winner, 'ai');
  assert.equal(out.state.winner, 'ai');
  assert.match(out.state.message, /提前打进 8 号/);
});

test('清完本组后打进 8 号判胜，白球同时落袋则判负', () => {
  const st = potGroup(eightMidGame(), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(E.eightTargets(st, 'p1'), [8], '本组清空后目标是 8 号');
  const win = E.resolveEight(st, fakeShot(st, { firstHit: 8, potted: [8] }));
  assert.equal(win.winner, 'p1');
  assert.equal(win.state.winner, 'p1');
  assert.match(win.state.message, /8 号入袋/);

  const st2 = potGroup(eightMidGame(), [1, 2, 3, 4, 5, 6, 7]);
  const lose = E.resolveEight(st2, fakeShot(st2, { firstHit: 8, potted: [8, 0] }));
  assert.equal(lose.state.over, true);
  assert.equal(lose.winner, 'ai', '打 8 号时白球落袋判负');
  assert.match(lose.state.message, /白球与 8 号同时落袋/);
});

test('八球 AI：自由球摆位合法、出杆参数在范围内', () => {
  const st = potGroup(eightMidGame({ ballInHand: true }), [1, 2, 9, 10]);
  const spot = E.eightAiPlace(st);
  assert.equal(E.isValidCuePos(st.balls, spot.x, spot.y), true, 'AI 摆放的母球位置必须合法');
  const rnd = E.mulberry32(20261227);
  for (let i = 0; i < 5; i++){
    const shot = E.eightBotShot(st, rnd);
    assert.ok(Number.isFinite(shot.angle) && shot.angle >= 0 && shot.angle <= E.TAU + Math.PI);
    assert.ok(shot.power >= 0.08 && shot.power <= 1, '力度在 0.08–1：' + shot.power);
  }
});

test('八球整局无头对局能正常收杆', () => {
  for (const seed of [1021, 2039, 3077]){
    const g = aiGame(seed);
    assert.ok(g.over, 'seed ' + seed + ' 未在一局内结束');
    assert.ok(['p1', 'ai'].includes(g.winner), '胜者应为 p1 或 ai');
    assert.ok(g.shots < 260, '杆数不合理：' + g.shots);
    assert.ok(g.fouls >= 0);
  }
});

test('清台机器人不会把白球打没（关卡内自由球可用）', () => {
  const lv = E.LEVELS[0];
  const r = E.botClear(levelBalls(lv), { maxShots: 10 });
  assert.equal(r.cleared, true);
  assert.equal(r.shots, lv.par, '1-1 标准杆应等于机器人杆数');
  assert.ok(r.scratches <= 1, '允许偶发落袋，但自由球逻辑已覆盖');
  const cue = r.balls.find(b => b.id === 0);
  assert.ok(!cue.potted || r.scratches > 0, '白球状态与落袋计数一致');
});
