// 《萝卜慢半拍》引擎与发布物测试：node --test tests/td.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadEngine, simulate } = require('./bot.js');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const E = loadEngine();
const DATE = '2026-12-26';

function shot(e, over){
  return Object.assign({
    kind: 'enemy', targetId: e.id, tx: e.x, ty: e.y, fromX: 0, fromY: 0,
    dmg: 14, splash: 0, chain: 0, pierce: false, slow: 0, towerType: 'pea'
  }, over || {});
}
function newMatch(kind, idx, over, date){
  const cfg = E.makeRunCfg(kind || 'campaign', idx || 0, 1, date || DATE, 960);
  Object.assign(cfg, over || {});
  return { cfg, m: E.createMatch(cfg) };
}
// 直接摆一只敌人到指定位置（用于不依赖出怪的单元测试）
function putEnemy(m, type, x, y, over){
  const e = E.spawnEnemy(m, { type, path: 0 });
  if (x != null){ e.x = x; e.y = y; e.px = x; e.py = y; }
  if (over) Object.assign(e, over);
  return e;
}

test('index.html 结构与版本号一致', () => {
  assert.equal((HTML.match(/<script>/g) || []).length, 2);
  assert.equal((HTML.match(/<\/script>/g) || []).length, 2);
  const scripts = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
  scripts.forEach((s, i) => assert.doesNotThrow(() => new Function(s), 'script ' + i + ' 语法错误'));
  assert.equal((HTML.match(/\/\/ ===ENGINE_START===/g) || []).length, 1);
  assert.equal((HTML.match(/\/\/ ===ENGINE_END===/g) || []).length, 1);
  assert.ok(HTML.indexOf('// ===ENGINE_START===') < HTML.indexOf('// ===ENGINE_END==='));
  const ver = /<meta name="version" content="([^"]+)">/.exec(HTML);
  assert.ok(ver, '缺少 version meta');
  assert.match(HTML, new RegExp("const VERSION = '" + ver[1] + "'"));
  assert.match(HTML, /<title>[^<]*萝卜[^<]*<\/title>/);
  // 所有 $('id') 引用的元素都存在（btnWave 由脚本动态创建）
  const ids = new Set([...HTML.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  const dynamic = new Set(['btnWave']);
  for (const r of [...HTML.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1])){
    if (!ids.has(r) && !dynamic.has(r)) assert.fail('缺少元素 #' + r);
  }
});

test('五关地图数据合法：路径相连、首尾一致、不压障碍、不与障碍重叠', () => {
  assert.equal(E.STAGES.length, 5);
  for (const st of E.STAGES){
    assert.ok(st.paths.length >= 1 && st.paths.length <= 2, st.id + ' 路径数');
    const carrot = st.paths[0][st.paths[0].length - 1];
    for (const p of st.paths){
      assert.ok(p.length >= 6, st.id + ' 路径太短');
      const seen = new Set();
      p.forEach(([c, r], i) => {
        assert.ok(c >= 0 && c < E.COLS && r >= 0 && r < E.ROWS, st.id + ' 越界 ' + c + ',' + r);
        assert.ok(!seen.has(c + ',' + r), st.id + ' 路径自交 ' + c + ',' + r);
        seen.add(c + ',' + r);
        if (i > 0){
          const [pc, pr] = p[i - 1];
          assert.equal(Math.abs(c - pc) + Math.abs(r - pr), 1, st.id + ' 路径不连续 ' + pc + ',' + pr + '→' + c + ',' + r);
        }
      });
      const last = p[p.length - 1];
      assert.deepEqual(last, carrot, st.id + ' 多条路径终点必须同为萝卜格');
      const [sc, sr] = p[0];
      assert.ok(sc === 0 || sr === 0 || sc === E.COLS - 1 || sr === E.ROWS - 1, st.id + ' 入口须在地图边缘');
    }
    // 两条路径可以汇合，但汇合后的尾巴必须完全相同
    if (st.paths.length === 2){
      const [a, b] = st.paths;
      const keyB = b.map(x => x.join(','));
      const startInB = a.findIndex(x => keyB.includes(x.join(',')));
      if (startInB >= 0){
        const tailA = a.slice(startInB).map(x => x.join(','));
        const tailB = b.slice(keyB.indexOf(tailA[0])).map(x => x.join(','));
        assert.deepEqual(tailA, tailB, st.id + ' 汇合后路径应一致');
      }
    }
    const pathSet = new Set(st.paths.flat().map(x => x.join(',')));
    const rockSet = new Set();
    for (const rk of st.rocks){
      const [c, r, hp, coin] = rk;
      assert.ok(c >= 0 && c < E.COLS && r >= 0 && r < E.ROWS, st.id + ' 障碍越界');
      assert.ok(!pathSet.has(c + ',' + r), st.id + ' 障碍压在路径上 ' + c + ',' + r);
      assert.ok(!rockSet.has(c + ',' + r), st.id + ' 障碍重叠');
      rockSet.add(c + ',' + r);
      assert.ok(hp > 0 && coin > 0);
    }
    assert.ok(st.waves.length >= 8, st.id + ' 波次太少');
    for (const wave of st.waves){
      assert.ok(wave.length >= 1, st.id + ' 空波次');
      for (const g of wave){
        assert.ok(E.ENEMIES[g.t], st.id + ' 未知敌人 ' + g.t);
        assert.ok(g.n >= 1 && g.gap >= 1 && g.at >= 0, st.id + ' 分组参数');
        assert.ok(g.path === 0 || g.path === 1, st.id + ' 路径编号');
        if (g.path === 1) assert.equal(st.paths.length, 2, st.id + ' 单路图不能指定 path=1');
      }
    }
    assert.ok(st.par > 0 && st.startCoins > 0 && st.carrotHp > 0);
    assert.ok(st.theme >= 0 && st.theme < 5);
  }
});

test('放塔规则：路径/障碍/已占用/越界/金币不足都拒绝，合法则扣钱', () => {
  const { m } = newMatch('endless', 0, {});
  m.coins = 320;
  assert.equal(E.placeTower(m, 0, 0, 'pea'), false, '路径格不能放');
  assert.equal(E.placeTower(m, 1, 2, 'pea'), false, '路径格不能放');
  assert.equal(E.canPlace(m, 4, 4), false, '障碍格不能放');
  assert.equal(E.placeTower(m, 4, 4, 'pea'), false);
  assert.equal(E.canPlace(m, -1, 0), false);
  assert.equal(E.placeTower(m, 10, 0, 'pea'), false);
  assert.equal(E.placeTower(m, 0, 12, 'pea'), false);
  assert.equal(E.placeTower(m, 1, 11, 'nope'), false, '未知塔型');
  assert.equal(m.towers.length, 0);
  assert.equal(E.placeTower(m, 1, 11, 'pea'), true);
  assert.equal(m.towers.length, 1);
  assert.equal(m.towers[0].c, 1);
  assert.equal(m.towers[0].r, 11);
  assert.equal(m.coins, 220);
  assert.equal(E.placeTower(m, 1, 11, 'pea'), false, '同格不能重复放');
  m.coins = 100;
  assert.equal(E.placeTower(m, 1, 1, 'arc'), false, '金币不足拒绝');
  assert.equal(m.coins, 100);
  // 事件
  assert.equal(m.events.filter(e => e.type === 'place').length, 1);
  // 障碍被拆后原格可放
  m.coins = 500;
  const rk = E.rockAt(m, 4, 4);
  assert.ok(rk, '螺旋回廊 (4,4) 应有障碍');
  E.destroyRock(m, rk);
  assert.equal(m.coins, 500 + rk.coin);
  assert.equal(E.canPlace(m, 4, 4), true);
  assert.equal(E.placeTower(m, 4, 4, 'sun'), true);
  assert.equal(m.coins, 500 + rk.coin - 180);
});

test('升级与出售：费用表、等级上限、售价 70%、出售后释放格子', () => {
  const { m } = newMatch('campaign', 0, { startCoins: 1000 });
  m.coins = 500;
  assert.equal(E.placeTower(m, 1, 1, 'pea'), true);
  const tw = m.towers[0];
  assert.equal(tw.level, 0);
  assert.equal(E.upgradeCost(tw), 80);
  assert.equal(E.upgradeTower(m, tw.id), true);
  assert.equal(m.coins, 320);
  assert.equal(tw.level, 1);
  assert.equal(tw.readyBeat, m.beat + 1);
  assert.equal(tw.invested, 180);
  assert.equal(E.sellValue(tw), 126, '180 × 70% 不被浮点误差拉低');
  assert.equal(E.upgradeCost(tw), 140);
  assert.equal(E.upgradeTower(m, tw.id), true);
  assert.equal(m.coins, 180);
  assert.equal(tw.level, 2);
  assert.equal(E.upgradeCost(tw), 0);
  assert.equal(E.upgradeTower(m, tw.id), false, '满级不能再升');
  assert.equal(tw.invested, 320);
  assert.equal(E.sellValue(tw), 224);
  assert.equal(E.sellTower(m, tw.id), true);
  assert.equal(m.coins, 180 + 224);
  assert.equal(m.towers.length, 0);
  assert.equal(E.canPlace(m, 1, 1), true);
  assert.equal(E.sellTower(m, tw.id), false, '已售出');
  // 金币不足升级
  m.coins = 50;
  assert.equal(E.placeTower(m, 1, 1, 'pea'), false);
  m.coins = 100;
  assert.equal(E.placeTower(m, 1, 1, 'pea'), true);
  m.coins = 79;
  assert.equal(E.upgradeTower(m, m.towers[0].id), false);
  assert.equal(m.towers[0].level, 0);
});

test('慢半拍：放置后下一拍锁定、再下一拍才落伤', () => {
  const { m } = newMatch('campaign', 0, { startCoins: 1000 });
  m.coins = 1000;
  assert.equal(E.placeTower(m, 1, 1, 'pea'), true);
  assert.equal(m.towers[0].readyBeat, 1);
  m.events.length = 0;
  assert.equal(E.startWave(m), true);
  assert.equal(m.phase, 'running');
  assert.equal(m.wave, 1);

  E.advanceBeat(m); // 第 1 拍：出怪 + 锁定，无伤害
  assert.equal(m.beat, 1);
  assert.equal(m.enemies.length, 1);
  assert.equal(m.enemies[0].hp, 60, '第 1 拍不能掉血');
  assert.equal(m.pending.length, 1);
  assert.equal(m.pending[0].at, 2, '第 1 拍锁定 → 第 2 拍落伤');
  assert.equal(m.pending[0].towerType, 'pea');
  assert.equal(m.events.some(e => e.type === 'shot'), false);

  E.advanceBeat(m); // 第 2 拍：落伤；同拍塔再次锁定（period=1）
  assert.equal(m.enemies[0].hp, 60 - 14);
  assert.equal(m.events.filter(e => e.type === 'shot').length, 1);
  assert.equal(m.pending.length, 1);
  assert.equal(m.pending[0].at, 3);
});

test('慢半拍：升级/新放当天不立刻开火，下一拍才锁定目标', () => {
  const { m } = newMatch('campaign', 0, { startCoins: 1000 });
  m.coins = 2000;
  assert.equal(E.startWave(m), true);
  E.advanceBeat(m); // beat 1
  // 战斗中放塔：readyBeat = 2
  assert.equal(E.placeTower(m, 1, 1, 'pea'), true);
  const tw = m.towers[0];
  assert.equal(tw.readyBeat, 2);
  E.advanceBeat(m); // beat 2：就绪并锁定 → 3 落伤
  assert.equal(m.enemies[0].hp, 60, 'beat 2 还不能落伤');
  assert.equal(m.pending.length, 1);
  assert.equal(m.pending[0].at, 3);
  E.advanceBeat(m); // beat 3：落伤
  assert.equal(m.enemies[0].hp, 46);
  // 升级：beat 3 时升级，readyBeat = 4
  assert.equal(E.upgradeTower(m, tw.id), true);
  assert.equal(tw.readyBeat, 4);
  const hpBefore = m.enemies[0].hp;
  E.advanceBeat(m); // beat 4：升级后重新锁定（伤害 24），beat 4 无新落伤（只有 beat3 锁定的 14 伤）
  const hits4 = m.events.filter(e => e.type === 'shot' && e.hits && e.hits.length);
  const dmgAt4 = hits4[hits4.length - 1].hits[0].dmg;
  assert.equal(dmgAt4, 14, 'beat 4 落的是升级前的伤害');
  assert.equal(m.enemies[0].hp, hpBefore - 14);
});

test('护甲、无视护甲与最低伤害', () => {
  const { m } = newMatch('endless', 0, {});
  const shell = putEnemy(m, 'shell', 1, 1); // hp 170 armor 6
  E.resolveShot(m, shot(shell, { dmg: 14 }));
  assert.equal(shell.hp, 170 - 8);
  E.resolveShot(m, shot(shell, { dmg: 22, pierce: true, towerType: 'arc' }));
  assert.equal(shell.hp, 162 - 22, '电弧无视护甲');
  E.resolveShot(m, shot(shell, { dmg: 3 }));
  assert.equal(shell.hp, 140 - 1, '伤害至少 1');
  const bug = putEnemy(m, 'bug', 1, 1); // armor 0
  E.resolveShot(m, shot(bug, { dmg: 14 }));
  assert.equal(bug.hp, 46);
});

test('减速：命中后下一拍只走一半，之后恢复', () => {
  const { m } = newMatch('endless', 0, {}, null);
  const e = putEnemy(m, 'bug', null, null);
  e.dist = 0; e.total = 100; e.spd = 1;
  E.resolveShot(m, shot(e, { dmg: 6, slow: 1, towerType: 'ice' }));
  assert.equal(e.slow, 1);
  E.advanceBeat(m);
  assert.equal(Math.round(e.dist * 1000) / 1000, 0.5, '减速拍只走 0.5 格');
  assert.equal(e.slow, 0);
  E.advanceBeat(m);
  assert.equal(Math.round(e.dist * 1000) / 1000, 1.5, '之后恢复原速');
});

test('溅射：落点范围内其他敌人吃 60% 伤害', () => {
  const { m } = newMatch('endless', 0, {});
  const a = putEnemy(m, 'bug', 3.0, 3.0);
  const b = putEnemy(m, 'bug', 3.8, 3.0); // 0.8 格内
  const c = putEnemy(m, 'bug', 5.5, 3.0); // 2.5 格外
  E.resolveShot(m, shot(a, { dmg: 18, splash: 1.15, towerType: 'sun' }));
  assert.equal(a.hp, 60 - 18);
  assert.equal(b.hp, 60 - Math.round(18 * 0.6));
  assert.equal(c.hp, 60);
  const shotEv = m.events.filter(x => x.type === 'shot').pop();
  assert.equal(shotEv.hits.length, 2);
});

test('链式：电弧在 1.9 格内依次弹射，最多命中 chain 个', () => {
  const { m } = newMatch('endless', 0, {});
  const e1 = putEnemy(m, 'bug', 2.0, 2.0);
  const e2 = putEnemy(m, 'bug', 3.0, 2.0);
  const e3 = putEnemy(m, 'bug', 4.0, 2.0);
  const far = putEnemy(m, 'bug', 8.0, 2.0);
  E.resolveShot(m, shot(e1, { dmg: 22, chain: 2, pierce: true, towerType: 'arc' }));
  assert.equal(e1.hp, 38);
  assert.equal(e2.hp, 38, '弹到最近的 e2');
  assert.equal(e3.hp, 60, 'chain=2 只打两个');
  assert.equal(far.hp, 60);
  const shotEv = m.events.filter(x => x.type === 'shot').pop();
  assert.equal(shotEv.hits.length, 2);
  assert.deepEqual(shotEv.hits[1].from, { x: 2.0, y: 2.0 });
});

test('击杀、赏金与雾魅分裂', () => {
  const { m } = newMatch('endless', 0, {});
  const bug = putEnemy(m, 'bug', 1, 1);
  bug.hp = 5;
  const c0 = m.coins;
  E.resolveShot(m, shot(bug, { dmg: 14 }));
  assert.equal(m.enemies.length, 0);
  assert.equal(m.kills, 1);
  assert.equal(m.coins, c0 + 12);
  assert.equal(m.killCoins, 12);
  assert.ok(m.events.some(e => e.type === 'kill'));
  // 雾魅分裂成两只半血呆虫
  const mist = putEnemy(m, 'mist', 2, 2);
  mist.hp = 10;
  E.resolveShot(m, shot(mist, { dmg: 100, pierce: true }));
  assert.equal(m.kills, 2);
  assert.equal(m.enemies.length, 2);
  for (const e of m.enemies){
    assert.equal(e.type, 'bug');
    assert.equal(e.hp, Math.max(1, Math.round(60 * m.waveHpMul * 0.5)));
  }
});

test('索敌偏好与拆障碍', () => {
  const { m } = newMatch('endless', 0, {});
  m.coins = 500;
  assert.equal(E.placeTower(m, 1, 1, 'pea'), true);
  const tw = m.towers[0];
  const near = putEnemy(m, 'bug', 0.5, 0.5); // dist 0
  const lead = putEnemy(m, 'bug', 3.4, 1.0); // 更近终点
  lead.dist = 5; lead.total = 10;
  near.dist = 0; near.total = 10;
  m.pref = 'first';
  assert.equal(E.pickTarget(m, tw).id, lead.id);
  m.pref = 'near';
  assert.equal(E.pickTarget(m, tw).id, near.id);
  lead.hp = 50; near.hp = 60;
  m.pref = 'strong';
  assert.equal(E.pickTarget(m, tw).id, near.id);
  near.hp = 40;
  assert.equal(E.pickTarget(m, tw).id, lead.id);
  // 清空敌人 → 打射程内的障碍
  m.enemies.length = 0;
  const rock = putRockNear(m, tw);
  const tg = E.pickTarget(m, tw);
  assert.equal(tg.kind, 'rock');
  assert.equal(tg.id, rock.id);
  // 远程拆石：掉血 → 击碎掉金币并放行格子
  const c0 = m.coins;
  E.resolveShot(m, { kind: 'rock', targetId: rock.id, tx: rock.c + 0.5, ty: rock.r + 0.5, fromX: 1.5, fromY: 1.5, dmg: rock.hp - 1 });
  assert.equal(rock.alive, true);
  assert.equal(rock.hp, 1);
  E.resolveShot(m, { kind: 'rock', targetId: rock.id, tx: rock.c + 0.5, ty: rock.r + 0.5, fromX: 1.5, fromY: 1.5, dmg: 5 });
  assert.equal(rock.alive, false);
  assert.equal(m.coins, c0 + rock.coin);
  assert.equal(m.rockCoins, rock.coin);
  assert.equal(E.canPlace(m, rock.c, rock.r), true);
  assert.ok(m.events.some(e => e.type === 'rockBreak'));
});
function putRockNear(m, tw){
  for (const rk of m.rocks){
    if (rk.alive && Math.hypot(rk.c + 0.5 - (tw.c + 0.5), rk.r + 0.5 - (tw.r + 0.5)) <= E.towerStats(tw).range) return rk;
  }
  throw new Error('测试地图里没有射程内的障碍');
}

test('波次流程：清波奖励、回到布置回合、末波获胜', () => {
  const { m } = newMatch('campaign', 0, {
    waves: [
      [{ t: 'bug', n: 1, at: 0, gap: 2, path: 0 }],
      [{ t: 'bug', n: 1, at: 0, gap: 2, path: 0 }]
    ],
    totalWaves: 2
  });
  assert.equal(m.totalWaves, 2);
  assert.equal(m.wavesCleared, 0);
  assert.equal(E.startWave(m), true);
  assert.equal(m.wave, 1);
  assert.equal(E.startWave(m), false, '战斗中不能再开波');
  const c0 = m.coins;
  let guard = 0;
  while (m.phase === 'running' && guard++ < 500) E.advanceBeat(m);
  assert.equal(m.phase, 'build');
  assert.equal(m.wavesCleared, 1);
  assert.equal(m.coins, c0 + 40 + 12 * 1, '清波奖励 40+12×波数');
  assert.equal(m.carrotHp, 9, '放的这只呆虫漏过去扣 1 点');
  assert.equal(m.leaked, 1);
  assert.equal(E.startWave(m), true, '进入下一波');
  assert.equal(m.wave, 2);
  guard = 0;
  while (m.status === 'playing' && guard++ < 500) E.advanceBeat(m);
  assert.equal(m.status, 'won');
  assert.equal(m.phase, 'won');
  assert.equal(m.wavesCleared, 2);
  assert.ok(m.events.some(e => e.type === 'win'));
  const beat = m.beat;
  E.advanceBeat(m);
  assert.equal(m.beat, beat, '结束后不再推进');
  assert.equal(m.wave, 2);
});

test('漏怪扣血与失败：萝卜生命归零判负，god 模式不扣血', () => {
  const wave = [[{ t: 'shell', n: 1, at: 0, gap: 2, path: 0 }]]; // 甲壳 bite 2
  const a = newMatch('campaign', 0, { waves: wave, totalWaves: 1, carrotHp: 1 });
  E.startWave(a.m);
  let guard = 0;
  while (a.m.status === 'playing' && guard++ < 500) E.advanceBeat(a.m);
  assert.equal(a.m.status, 'lost');
  assert.equal(a.m.phase, 'lost');
  assert.equal(a.m.carrotHp, 0);
  assert.equal(a.m.wavesCleared, 0);
  assert.ok(a.m.events.some(e => e.type === 'lose'));
  const b = newMatch('campaign', 0, { waves: wave, totalWaves: 1, carrotHp: 10 });
  E.startWave(b.m);
  guard = 0;
  while (b.m.status === 'playing' && guard++ < 500) E.advanceBeat(b.m);
  assert.equal(b.m.carrotHp, 8, '漏一只甲壳扣 2 点');
  assert.equal(b.m.status, 'won');
  const c = newMatch('campaign', 0, { waves: wave, totalWaves: 1, carrotHp: 1, god: true });
  E.startWave(c.m);
  guard = 0;
  while (c.m.status === 'playing' && guard++ < 500) E.advanceBeat(c.m);
  assert.equal(c.m.carrotHp, 1, 'god 模式不扣血');
  assert.equal(c.m.leaked, 1);
});

test('计分与评级阈值', () => {
  const { m } = newMatch('campaign', 0, {});
  m.carrotHp = 7; m.coins = 123.7; m.killCoins = 45;
  assert.equal(E.scoreOf(m), 7 * 200 + 123 + 45);
  m.carrotHp = -3;
  assert.equal(E.scoreOf(m), 123 + 45);
  assert.equal(E.ratingFor(1000, 1000), 'S');
  assert.equal(E.ratingFor(999, 1000), 'A');
  assert.equal(E.ratingFor(770, 1000), 'A');
  assert.equal(E.ratingFor(769, 1000), 'B');
  assert.equal(E.ratingFor(550, 1000), 'B');
  assert.equal(E.ratingFor(549, 1000), 'C');
  assert.equal(E.ratingFor(0, 1000), 'C');
});

test('无尽波次生成：确定性、总数随波数增长、按波数解锁敌人、每 5 波出 Boss', () => {
  for (let n = 1; n <= 26; n++){
    const g1 = E.endlessWave(12345, n);
    const g2 = E.endlessWave(12345, n);
    assert.deepEqual(g1, g2, '同 seed 同波号必须一致');
    let total = 0;
    const types = new Set();
    for (const g of g1){
      if (g.t === 'boss') continue;
      assert.ok(E.ENEMIES[g.t], '未知敌人 ' + g.t);
      assert.ok(g.n >= 1 && g.at >= 0 && g.path === 0);
      total += g.n;
      types.add(g.t);
    }
    assert.equal(total, Math.round(4 + n * 1.4), '第 ' + n + ' 波总数');
    assert.equal(g1.some(g => g.t === 'boss'), n % 5 === 0, '第 ' + n + ' 波 Boss 判定');
    assert.equal(types.has('hare'), n >= 2);
    assert.equal(types.has('shell'), n >= 4);
    assert.equal(types.has('fly'), n >= 6);
    assert.equal(types.has('mist'), n >= 9);
  }
  // 不同 seed 至少存在一波内容不同
  let differs = false;
  for (let n = 1; n <= 12 && !differs; n++) differs = JSON.stringify(E.endlessWave(1, n)) !== JSON.stringify(E.endlessWave(2, n));
  assert.ok(differs, '不同 seed 应产生不同波次');
});

test('模式配置：战役 / 每日 / 硬核 / 无尽', () => {
  for (let i = 0; i < 5; i++){
    const cfg = E.makeRunCfg('campaign', i, 1, DATE, 960);
    assert.equal(cfg.stage.id, E.STAGES[i].id);
    assert.equal(cfg.par, E.STAGES[i].par);
    assert.equal(cfg.totalWaves, E.STAGES[i].waves.length);
    assert.equal(cfg.endless, undefined);
  }
  // 每日：只从 1-1 / 1-3 / 1-4 三张图轮换，参数固定
  const seen = new Set();
  for (let d = 1; d <= 28; d++){
    const ds = '2027-02-' + String(d).padStart(2, '0');
    const cfg = E.makeRunCfg('daily', 0, 1, ds, 960);
    assert.ok(['s1', 's3', 's4'].includes(cfg.stage.id), '每日地图池');
    assert.equal(cfg.stageIdx, E.STAGES.indexOf(cfg.stage));
    assert.equal(cfg.hpMul, 1.15);
    assert.equal(cfg.armorBonus, 1);
    assert.equal(cfg.carrotHp, 8);
    assert.equal(cfg.par, Math.round(cfg.stage.par * 0.9));
    seen.add(cfg.stage.id);
    assert.deepEqual(E.makeRunCfg('daily', 0, 1, ds, 960), cfg, '同日期配置一致');
  }
  assert.deepEqual([...seen].sort(), ['s1', 's3', 's4']);
  // 硬核：终局·萝卜王强化版
  const h = E.makeRunCfg('hard', 0, 1, DATE, 960);
  assert.equal(h.stage.id, 's5');
  assert.equal(h.hpMul, 1.25);
  assert.equal(h.armorBonus, 1);
  assert.equal(h.carrotHp, 6);
  assert.equal(h.startCoins, 420);
  assert.equal(h.par, Math.round(E.STAGES[4].par * 0.82));
  // 无尽
  const e = E.makeRunCfg('endless', 0, 1, DATE, 960);
  assert.equal(e.endless, true);
  assert.equal(e.totalWaves, Infinity);
  assert.equal(e.stage.id, 'endless');
  const m = E.createMatch(e);
  assert.equal(m.endless, true);
  assert.ok(Array.isArray(m.groupsFor(3)) && m.groupsFor(3).length > 0);
});

test('确定性：同 seed 同指令序列得到相同状态哈希（战役 & 无尽）', () => {
  function scriptedRun(kind, seed){
    const cfg = E.makeRunCfg(kind, 0, seed, DATE, 960);
    const m = E.createMatch(cfg);
    m.coins = 2000;
    const hashes = [];
    E.placeTower(m, 1, 1, 'pea');
    E.placeTower(m, 2, 1, 'ice');
    E.placeTower(m, 3, 3, 'sun');
    let guard = 0;
    while (m.status === 'playing' && guard++ < 4000){
      if (m.phase === 'build'){
        const before = m.towers.length;
        E.startWave(m);
        if (m.wave === 2 && m.towers.length === before) E.upgradeTower(m, m.towers[0].id);
        if (m.wave === 4) E.placeTower(m, 6, 2, 'arc');
      }
      E.advanceBeat(m);
      if (m.beat % 7 === 0) hashes.push(E.stateHash(m));
    }
    hashes.push(E.stateHash(m));
    return hashes;
  }
  const a = scriptedRun('campaign', 1);
  const b = scriptedRun('campaign', 1);
  assert.deepEqual(a, b, '战役同指令序列哈希一致');
  assert.ok(a.length > 10);
  const c = scriptedRun('endless', 7);
  const d = scriptedRun('endless', 7);
  assert.deepEqual(c, d, '无尽同 seed 哈希一致');
  assert.notDeepEqual(scriptedRun('endless', 7), scriptedRun('endless', 8), '不同 seed 的无尽应不同');
});

test('图鉴数据齐全：每座塔 / 每种敌人都有说明与数值，页面含移动端适配与图鉴入口', () => {
  for (const k of Object.keys(E.TOWERS)){
    const d = E.TOWERS[k];
    assert.ok(typeof d.desc === 'string' && d.desc.length > 0, '塔缺 desc：' + k);
    assert.equal(d.dmg.length, 3, '塔伤害 3 级：' + k);
    assert.equal(d.range.length, 3, '塔射程 3 级：' + k);
    assert.equal(d.up.length, 2, '塔升级 2 次：' + k);
  }
  for (const k of Object.keys(E.ENEMIES)){
    const d = E.ENEMIES[k];
    assert.ok(typeof d.desc === 'string' && d.desc.length > 0, '敌人缺 desc：' + k);
  }
  // 移动端适配：视口、安全区、紧凑布局、滚动、横屏提示、触屏两段放塔
  assert.match(HTML, /<meta name="viewport"[^>]*viewport-fit=cover/);
  assert.match(HTML, /id="screen-help"/);
  assert.match(HTML, /id="btnHelp"/);
  assert.match(HTML, /id="btnBackHelp"/);
  assert.match(HTML, /id="rotateHint"/);
  assert.match(HTML, /id="btnRotateOk"/);
  assert.match(HTML, /\.compact \.hud-right\{flex:1 0 100%/);
  assert.match(HTML, /\.screen\.menu,\.screen\.panel-screen,\.screen\.result,\.screen\.pause\{[^}]*overflow-y:auto/);
  assert.match(HTML, /touch-action:pan-y/);
  assert.match(HTML, /pointerType === 'touch'/);
  assert.match(HTML, /pendingPlace/);
  assert.match(HTML, /function renderHelp\(\)/);
  assert.match(HTML, /function updateRotateHint\(/);
  assert.match(HTML, /a === 'help'/);
});

test('电脑端适配与移动端稳健性：桌面侧栏、键盘棋盘光标、指针反馈、滚动链与输入框字号', () => {
  assert.match(HTML, /id="menuHint"/);
  // 移动端稳健性：禁止 iOS 自动放大文字、允许滚动容器手势、控件自身禁滚动、左右安全区、输入框 ≥16px
  assert.match(HTML, /-webkit-text-size-adjust:100%;text-size-adjust:100%/);
  assert.match(HTML, /font-size:max\(16px,\.92em\)/);
  assert.match(HTML, /#hud\{[^}]*touch-action:none/);
  assert.doesNotMatch(HTML, /html,body\{[^}]*touch-action:none/);
  assert.doesNotMatch(HTML, /#stage\{[^}]*touch-action:none/);
  assert.match(HTML, /#hud\{[^}]*safe-area-inset-left/);
  assert.match(HTML, /\.screen\{[^}]*safe-area-inset-left/);
  // 紧凑菜单：标题让开顶部角标，底部战役/四宫格/星章/提示/版本号拉开间距
  assert.match(HTML, /\.screen\.menu\{[^}]*padding-top:calc\(var\(--u\)\*16 \+ env\(safe-area-inset-top,0px\) \+ 2\.6em \+ 1\.05em\)\}/);
  assert.match(HTML, /\.compact \.logo\{font-size:min\(3\.8em,15\.5vw\)\}/);
  assert.match(HTML, /\.compact \.menu-grid\{width:100%;gap:\.72em;margin-top:1em\}/);
  assert.match(HTML, /\.compact \.hint\{margin-top:\.7em\}/);
  assert.match(HTML, /\.compact \.verline\{margin-top:\.55em\}/);
  // 键盘棋盘光标与操作
  assert.match(HTML, /let[^;\n]*keyCursor = null/);
  assert.match(HTML, /function defaultCursor\(/);
  assert.match(HTML, /function moveCursor\(/);
  assert.match(HTML, /function cursorAct\(/);
  assert.match(HTML, /function syncCanvasCursor\(/);
  assert.match(HTML, /c === 'ArrowUp'/);
  assert.match(HTML, /c === 'KeyU'/);
  assert.match(HTML, /c === 'KeyX' \|\| c === 'Delete'/);
  assert.match(HTML, /已取消选塔/);
  const scripts = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
  scripts.forEach((s, i) => assert.doesNotThrow(() => new Function(s), 'script ' + i + ' 语法错误'));
});

test('桌面宽屏布局：舞台铺满窗口、棋盘随可用高度放大、HUD 拆成左右栏、菜单与面板两栏化', () => {
  // 宽屏判定：≥900×520、宽高比 ≥1.15、精细指针（hover + fine），触屏平板不进宽屏
  assert.match(HTML, /function isWideLayout\(vw, vh\)\{/);
  assert.match(HTML, /vw < 900 \|\| vh < 520 \|\| vw \/ vh < 1\.15/);
  assert.match(HTML, /\(hover:hover\)'\)\.matches && window\.matchMedia\('\(pointer:fine\)'\)\.matches/);
  assert.match(HTML, /stageEl\.classList\.toggle\('wide', wide\)/);
  assert.match(HTML, /stageEl\.classList\.toggle\('compact', !wide && sw >= 300 && sw < 480\)/);
  // 几何：宽屏舞台 = 窗口，缩放由逻辑高度 740 决定，棋盘水平居中
  assert.match(HTML, /const WIDE_H = 740, WIDE_BOARD_Y = 74;/);
  assert.match(HTML, /sw = vw; sh = vh;\s*\n\s*curH = WIDE_H;\s*\n\s*u = sh \/ curH;\s*\n\s*boardX = Math\.max\(10, \(sw \/ u - BOARD_W\) \/ 2\);/);
  assert.match(HTML, /view\.w = sw \/ u;/);
  assert.match(HTML, /let curH = \d+, boardY = \d+, boardX = BOARD_X;/);
  assert.match(HTML, /let view = \{ s: 1, oy: 0, sw: 540, sh: 960, dpr: 1, w: 540 \};/);
  // 绘制 / 命中统一走可变 boardX 与 view.w（不再写死 540 / BOARD_X）
  assert.match(HTML, /function gx\(x\)\{ return boardX \+ x \* TILE; \}/);
  assert.match(HTML, /function gy\(y\)\{ return boardY \+ y \* TILE; \}/);
  assert.match(HTML, /const c = Math\.floor\(\(x - boardX\) \/ TILE\), r = Math\.floor\(\(y - boardY\) \/ TILE\);/);
  assert.match(HTML, /rrect\(ctx, boardX - 5, boardY - 5, BOARD_W \+ 10, BOARD_H \+ 10, 18\);/);
  assert.match(HTML, /const W = view\.w, H = fh;/);
  assert.match(HTML, /ctx\.fillRect\(-80, -80, view\.w \+ 160, curH \+ 160\);/);
  assert.equal((HTML.match(/BOARD_X/g) || []).length, 3, 'BOARD_X 只保留引擎常量、初始值与窄屏回退');
  // HUD 分栏：默认 display:contents 保持移动端/窄屏结构不变，宽屏下左栏波次+提示+键鼠说明、右栏四塔+出击+塔信息
  assert.match(HTML, /<div class="side-col side-col-left">\s*\n\s*<div class="waveline" id="waveLine"><\/div>\s*\n\s*<div class="tip hidden" id="tip"><\/div>/);
  assert.match(HTML, /<div class="side-col side-col-right">\s*\n\s*<div class="towerbar" id="towerBar"><\/div>\s*\n\s*<div class="tinfo hidden" id="towerInfo">/);
  assert.match(HTML, /class="side-ops"/);
  assert.match(HTML, /\.side-col\{display:contents\}/);
  assert.match(HTML, /#stage\.wide \.side-col\{[^}]*position:absolute[^}]*flex-direction:column/);
  assert.match(HTML, /#stage\.wide \.side-col-left\{right:calc\(50% \+ var\(--u\)\*276\)\}/);
  assert.match(HTML, /#stage\.wide \.side-col-right\{left:calc\(50% \+ var\(--u\)\*276\)\}/);
  assert.match(HTML, /#stage\.wide \.towerbar\{[^}]*flex-direction:column/);
  assert.match(HTML, /#stage\.wide \.tbtn\{display:grid;grid-template-columns:auto 1fr auto;grid-template-areas:"ti tn tc" "td td td"/);
  assert.match(HTML, /#stage\.wide \.tbtn \.td\{display:block;/);
  assert.match(HTML, /#stage\.wide \.tinfo\{[^}]*margin-top:auto/);
  assert.match(HTML, /#stage\.wide \.tip\{position:static;/);
  assert.match(HTML, /stageEl\.style\.setProperty\('--gx', boardX\.toFixed\(1\)\)/);
  // 塔栏按钮带说明文字（宽屏右栏直接当四塔速查用）
  assert.match(HTML, /<small class="td">' \+ d\.desc \+ '<\/small>/);
  assert.match(HTML, /\.tbtn \.td\{display:none\}/);
  // 菜单 / 选关 / 成就 / 图鉴 / 设置 / 结算在宽屏下的两栏化规则
  assert.match(HTML, /#stage\.wide \.screen\.menu\{flex-direction:row;justify-content:center;align-items:center;/);
  assert.match(HTML, /#stage\.wide \.screen\.menu \.t-mid\{display:none\}/);
  assert.match(HTML, /#stage\.wide \.stage-list,#stage\.wide \.ach-list\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(HTML, /#stage\.wide \.panel-screen > :not\(\.aurora\)\{width:min\(100%,58em\)\}/);
  assert.match(HTML, /#stage\.wide \.result-card\{width:min\(100%,28em\)\}/);
  // 宽屏文案与旧装饰侧栏清理
  assert.match(HTML, /stageEl\.classList\.contains\('wide'\) \? '右侧'/);
  assert.match(HTML, /'右侧塔栏' : '下方'/);
  assert.doesNotMatch(HTML, /desk-side|deskTowers|renderDeskTowers/);
});

test('回归：贪心机器人能通关全部战役、硬核与每日三张图（数值平衡基线）', () => {
  for (let i = 0; i < 5; i++){
    const r = simulate(E, 'campaign', i);
    assert.equal(r.status, 'won', E.STAGES[i].no + ' 未通关：' + JSON.stringify(r));
    assert.ok(r.hp >= 9, E.STAGES[i].no + ' 机器人剩血过低：' + JSON.stringify(r));
    assert.equal(r.rating, 'S', E.STAGES[i].no + ' 满血通关应能拿到 S：' + JSON.stringify(r));
  }
  const hard = simulate(E, 'hard', 0);
  assert.equal(hard.status, 'won', '硬核模式应可通关：' + JSON.stringify(hard));
  assert.ok(hard.hp >= 3, '硬核剩余血量过低：' + JSON.stringify(hard));
  for (const ds of ['2027-01-01', '2027-01-03', '2027-01-04', '2027-01-05']){
    const r = simulate(E, 'daily', 0, { date: ds });
    assert.equal(r.status, 'won', '每日 ' + ds + ' 未通关：' + JSON.stringify(r));
  }
  for (const seed of [1, 42, 99]){
    const r = simulate(E, 'endless', 0, { seed });
    assert.ok(r.wavesCleared >= 20, '无尽 seed ' + seed + ' 清波数过低：' + JSON.stringify(r));
    assert.ok(r.wavesCleared <= 60, '无尽 seed ' + seed + ' 过于简单：' + JSON.stringify(r));
  }
});

test('主菜单入口：链接到台球新作《一杆清台》', () => {
  assert.match(HTML, /<a class="xlink" id="linkCue" href="billiards\/index\.html">[^<]*一杆清台[^<]*<\/a>/);
  assert.match(HTML, /\.xlink\{[^}]*pointer-events:auto/);
  assert.match(HTML, /#stage\.wide \.xlink\{align-self:flex-start\}/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'billiards', 'index.html'), 'utf8');
  assert.match(html, /<title>[^<]*一杆清台[^<]*<\/title>/, '链接目标应为台球游戏');
});

test('主菜单入口：链接到西游文字塔防新作《字阵西游》', () => {
  assert.match(HTML, /<a class="xlink" id="linkWukong" href="game_wukong\/index\.html">[^<]*字阵西游[^<]*<\/a>/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'game_wukong', 'index.html'), 'utf8');
  assert.match(html, /<title>[^<]*字阵西游[^<]*<\/title>/, '链接目标应为字阵西游');
  // 两个外链都使用 .xlink 且不会互相遮挡
  assert.equal((HTML.match(/class="xlink"/g) || []).length, 2);
});
