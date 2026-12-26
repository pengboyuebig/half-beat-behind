// 无头贪心机器人：读取 index.html 中的引擎块，按「每金币有效 DPS × 覆盖」自动放塔/升级，
// 用于校准每关 par 与做回归验证。
// 用法：node tests/bot.js        → 打印各关结果
'use strict';
const fs = require('fs');
const path = require('path');

function loadEngine(file){
  const html = fs.readFileSync(file || path.join(__dirname, '..', 'index.html'), 'utf8');
  const a = html.indexOf('// ===ENGINE_START===');
  const b = html.indexOf('// ===ENGINE_END===');
  if (a < 0 || b < 0) throw new Error('engine block not found');
  const code = html.slice(a, b);
  return new Function(code + '\nreturn { STAGES, TOWERS, ENEMIES, ENDLESS_STAGE, createMatch, makeRunCfg, advanceBeat, startWave, placeTower, upgradeTower, sellTower, towerStats, upgradeCost, sellValue, pickTarget, canPlace, towerAt, rockAt, scoreOf, stateHash, endlessWave, ratingFor, clamp, TILE, COLS, ROWS, BOARD_W, BOARD_H, BOARD_X, spawnEnemy, resolveShot, hurtEnemy, destroyRock };')();
}

function cellCoverage(m, c, r, range){
  let n = 0;
  for (const p of m.paths) for (const pt of p.pts){
    if (Math.hypot(pt.x - (c + 0.5), pt.y - (r + 0.5)) <= range) n++;
  }
  // 飞行单位走首尾直线：采样直线点让机器人也照顾这条路
  for (const p of m.paths){
    const a = p.pts[0], b = p.pts[p.pts.length - 1];
    for (let i = 0; i <= 8; i++){
      const x = a.x + (b.x - a.x) * i / 8, y = a.y + (b.y - a.y) * i / 8;
      if (Math.hypot(x - (c + 0.5), y - (r + 0.5)) <= range) n += 0.5;
    }
  }
  return n;
}

// 下一波的平均敌人画像（用来让机器人按护甲选塔）
function waveMix(m, eng){
  const groups = m.groupsFor(m.wave + 1) || [];
  let n = 0, armor = 0, count = 0;
  for (const g of groups){ n += g.n; armor += eng.ENEMIES[g.t].armor * g.n; }
  if (!n) return { n: 0, armor: 0, multi: 0 };
  return { n, armor: armor / n, multi: n };
}

function typeScore(eng, type, lv, mix, extraArmor){
  const def = eng.TOWERS[type];
  const dmg = def.dmg[lv];
  const armor = Math.max(0, mix.armor + (extraArmor || 0));
  const perHit = def.pierce ? dmg : Math.max(1, dmg - armor);
  let mult = 1 / def.period;
  if (def.splash) mult *= (def.splash ? (mix.n >= 6 ? 2.2 : 1.4) : 1);
  if (def.chain) mult *= Math.min(def.chain[lv], Math.max(1, Math.min(3, mix.n)));
  if (def.slow) mult *= 1.35;
  return perHit * mult;
}

function botBuild(m, eng){
  const E = eng, mix = waveMix(m, E);
  for (let guard = 0; guard < 120; guard++){
    let best = null;
    for (const tw of m.towers){
      if (tw.level >= 2) continue;
      const cost = E.upgradeCost(tw);
      if (cost > m.coins) continue;
      const gain = typeScore(E, tw.type, tw.level + 1, mix, m.armorBonus) - typeScore(E, tw.type, tw.level, mix, m.armorBonus);
      const val = 0.7 * gain * cellCoverage(m, tw.c, tw.r, E.TOWERS[tw.type].range[tw.level + 1]) / cost;
      if (!best || val > best.val) best = { val, kind: 'up', id: tw.id };
    }
    for (let r = 0; r < E.ROWS; r++) for (let c = 0; c < E.COLS; c++){
      if (!E.canPlace(m, c, r)) continue;
      for (const type of Object.keys(E.TOWERS)){
        const def = E.TOWERS[type];
        if (def.cost > m.coins) continue;
        const cov = cellCoverage(m, c, r, def.range[0]);
        if (cov < 4) continue;
        const val = typeScore(E, type, 0, mix, m.armorBonus) * cov / def.cost;
        if (!best || val > best.val) best = { val, kind: 'new', c, r, type };
      }
    }
    if (!best) break;
    if (best.kind === 'up'){ if (!E.upgradeTower(m, best.id)) break; }
    else if (!E.placeTower(m, best.c, best.r, best.type)) break;
  }
}

function simulate(eng, kind, stageIdx, opts){
  const E = eng;
  opts = opts || {};
  const cfg = E.makeRunCfg(kind || 'campaign', stageIdx || 0, opts.seed || 1, opts.date || '2026-12-26', 960);
  const m = E.createMatch(cfg);
  if (opts.pref) m.pref = opts.pref;
  let guard = 0;
  while (m.status === 'playing' && guard++ < 50000){
    if (m.phase === 'build'){
      botBuild(m, E);
      if (!E.startWave(m)) break;
    }
    E.advanceBeat(m);
  }
  return {
    status: m.status, hp: Math.max(0, m.carrotHp), maxHp: m.carrotMax, wave: m.wave,
    wavesCleared: m.wavesCleared, score: E.scoreOf(m), rating: E.ratingFor(E.scoreOf(m), cfg.par),
    par: cfg.par, towers: m.towers.length, kills: m.kills, leaked: m.leaked
  };
}

if (require.main === module){
  const E = loadEngine();
  for (let i = 0; i < E.STAGES.length; i++){
    const r = simulate(E, 'campaign', i);
    console.log(E.STAGES[i].no, E.STAGES[i].name, JSON.stringify(r));
  }
}

module.exports = { loadEngine, simulate, botBuild };
