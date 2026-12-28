// 无头贪心机器人：读取 index.html 中的引擎块，自动召唤 / 放置 / 合成 / 用道具，
// 用于校准关卡难度与回归验证。
// 用法：node tests/bot.js → 打印 5 关 + 3 个娱乐模式的结果
'use strict';
const fs = require('fs');
const path = require('path');

const EXPORTS = [
  'COLS', 'ROWS', 'HAND_MAX', 'MAX_LV', 'PREP_TIME', 'FIRST_PREP', 'LV_MUL',
  'ORD_CHARS', 'ORD_IDS', 'GEN_CHARS', 'GENERALS', 'GENERALS_BY_ID', 'genForPair',
  'QUALITY_INFO', 'WEAPON_LIST', 'WEAPONS', 'ARMORY_PAGE_SIZE', 'ITEMS', 'WHEEL_ITEMS', 'INIT_ACTIVES', 'INIT_PASSIVES',
  'ENEMIES', 'STAGES', 'STAGE_BY_ID', 'SURROUND_STAGE', 'COOP_WAVES', 'FUN_DEFS', 'FUN_IDS',
  'funOpen', 'dayNames', 'pctStr', 'mulberry32', 'hashStr', 'clamp', 'randInt', 'todayStr', 'weekdayOf', 'G',
  'rollDist', 'rollGenChar', 'rollChar', 'expandPath', 'buildMap', 'pathPos', 'runSpec', 'addFx', 'mergeFx',
  'createRun', 'wavesFor', 'endlessWave', 'startWave', 'startNextWave', 'waveClear', 'scoreOfRun', 'finishRun',
  'spawnEnemy', 'removeEnemy', 'enemiesWithin', 'applySlow', 'applyStun', 'applyRoot', 'hurtEnemy', 'killEnemy',
  'leakEnemy', 'collectDrop', 'collectDrops', 'isOrdTok', 'isGenChar', 'towerAt', 'cellAt', 'weaponOf',
  'placeTowerRaw', 'removeTowerRaw', 'towerStats', 'stoneInRange', 'hitStone', 'applyWeaponProc', 'towerTick',
  'tick', 'aiTeammate', 'summonCost', 'summon', 'tryMerge', 'placeFromHand', 'combineTowers', 'recallTower',
  'shovelTower', 'useActive', 'useConsumable', 'stateHash', 'resetWheel', 'newMeta', 'normalizeMeta',
  'wheelCost', 'wheelDraw', 'equippedCount', 'recycleWeapon', 'equipWeapon', 'applyStageResult', 'applyFunResult'
];

function loadEngine(file){
  const html = fs.readFileSync(file || path.join(__dirname, '..', 'index.html'), 'utf8');
  const a = html.indexOf('// ===ENGINE_START===');
  const b = html.indexOf('// ===ENGINE_END===');
  if (a < 0 || b < 0) throw new Error('engine block not found');
  const code = html.slice(a, b);
  return new Function(code + '\nreturn { ' + EXPORTS.join(', ') + ' };')();
}

function coverage(eng, m, c, r, range){
  // 已覆盖路径点降权：让新塔去补没有覆盖的路径
  let cov = 0;
  for (const p of m.paths) for (const pt of p.pts){
    const d = Math.hypot(pt.x - (c + 0.5), pt.y - (r + 0.5));
    if (d > range) continue;
    let covered = false;
    for (const t of m.towers){
      if (t.kind === 'genchar' || (t.kind === 'ord' && (t.key === 'ying' || t.key === 'tao'))) continue;
      const st = eng.towerStats(m, t);
      if (Math.hypot(pt.x - (t.c + 0.5), pt.y - (t.r + 0.5)) <= st.range) { covered = true; break; }
    }
    cov += (1 - d / (range * 1.15)) * (covered ? 0.35 : 1);
  }
  return cov;
}

function bestCell(eng, m, tok){
  const isTao = tok === 'tao';
  const isYing = tok === 'ying';
  let range = 2.8;
  if (eng.ORD_CHARS[tok] && eng.ORD_CHARS[tok].range) range = eng.ORD_CHARS[tok].range[0];
  let best = null;
  for (let r = 0; r < eng.ROWS; r++) for (let c = 0; c < eng.COLS; c++){
    if (m.grid[r][c].t !== 'B' || eng.towerAt(m, c, r)) continue;
    let score;
    if (isTao) score = 5 - Math.abs(c - 1) * 0.2 - Math.abs(r - 11) * 0.2;
    else if (isYing){
      score = 0;
      for (const t of m.towers){
        if (t.kind !== 'genchar' && !(t.kind === 'ord' && (t.key === 'tao' || t.key === 'ying')) && Math.hypot(t.c - c, t.r - r) <= 2.0) score += 1;
      }
      score += coverage(eng, m, c, r, 2.2) * 0.3;
    } else {
      score = coverage(eng, m, c, r, range);
      if (eng.isGenChar(tok)) score += 0.3;
    }
    if (!best || score > best.score) best = { c, r, score };
  }
  return best;
}

function processHand(eng, m){
  for (let hi = m.hand.length - 1; hi >= 0; hi--){
    const tok = m.hand[hi];
    if (!tok) continue;
    if (!eng.isOrdTok(tok)){
      const tw = m.towers.find(t => t.kind === 'genchar' && eng.genForPair(t.key, tok));
      if (tw){ eng.placeFromHand(m, hi, tw.c, tw.r); continue; }
      const tw2 = m.towers.find(t => t.kind === 'gen' && eng.GENERALS_BY_ID[t.key].chars.indexOf(tok) >= 0 && t.lv < eng.MAX_LV);
      if (tw2){ eng.placeFromHand(m, hi, tw2.c, tw2.r); continue; }
    } else {
      const cand = m.towers.filter(t => t.kind === 'ord' && t.key === tok && t.lv < eng.MAX_LV).sort((a, b) => b.lv - a.lv)[0];
      if (cand){ eng.placeFromHand(m, hi, cand.c, cand.r); continue; }
    }
    const cell = bestCell(eng, m, tok);
    if (cell) eng.placeFromHand(m, hi, cell.c, cell.r);
  }
}

function boardCombine(eng, m){
  let changed = true, guard = 0;
  while (changed && guard++ < 30){
    changed = false;
    // genchar 配对
    for (let i = 0; i < m.towers.length && !changed; i++){
      const a = m.towers[i];
      if (a.kind !== 'genchar') continue;
      for (let j = 0; j < m.towers.length; j++){
        const b = m.towers[j];
        if (a === b) continue;
        if (b.kind === 'genchar' && eng.genForPair(a.key, b.key)){ if (eng.combineTowers(m, a.id, b.id).ok){ changed = true; break; } }
        if (b.kind === 'gen' && b.lv < eng.MAX_LV && eng.GENERALS_BY_ID[b.key].chars.indexOf(a.key) >= 0){ if (eng.combineTowers(m, a.id, b.id).ok){ changed = true; break; } }
      }
    }
    if (changed) continue;
    // 同名同阶普通字 / 神将合并
    outer:
    for (let i = 0; i < m.towers.length; i++){
      const a = m.towers[i];
      if (a.lv >= eng.MAX_LV) continue;
      for (let j = i + 1; j < m.towers.length; j++){
        const b = m.towers[j];
        if (a.kind === b.kind && a.key === b.key && a.lv === b.lv){
          if (eng.combineTowers(m, a.id, b.id).ok){ changed = true; break outer; }
        }
      }
    }
  }
}

function useItems(eng, m){
  const cons = m.items.consumables;
  if ((cons.guanDing || 0) > 0){
    const tw = m.towers.filter(t => t.kind !== 'genchar' && t.lv < eng.MAX_LV).sort((a, b) => (b.kind === 'gen') - (a.kind === 'gen') || b.lv - a.lv)[0];
    if (tw) eng.useConsumable(m, 'guanDing', tw.id);
  }
  if ((cons.buYuan || 0) > 0 && m.baseHp <= m.baseMax - 2) eng.useConsumable(m, 'buYuan');
  if ((cons.shangGu || 0) > 0 && m.hand.length < 4) eng.useConsumable(m, 'shangGu');
  if (m.items.actives.includes('qianKunDai') && m.drops.length >= 3) eng.useActive(m, 'qianKunDai');
  if (m.items.actives.includes('sanMei') && m.enemies.length >= 4) eng.useActive(m, 'sanMei');
  if (m.items.actives.includes('gongSu') && m.enemies.length >= 4) eng.useActive(m, 'gongSu');
  if (m.items.actives.includes('huanHunJing') && m.hand.length <= 3 && m.towers.length >= 3) eng.useActive(m, 'huanHunJing');
}

function botThink(eng, m){
  if (m.over) return;
  if (m.drops.length) eng.collectDrops(m);
  useItems(eng, m);
  processHand(eng, m);
  boardCombine(eng, m);
  let guard = 0;
  while (guard++ < 8 && m.hand.length < eng.HAND_MAX && m.peach >= eng.summonCost(m)){
    if (!eng.summon(m).ok) break;
    processHand(eng, m);
  }
  boardCombine(eng, m);
}

function simulate(eng, opts, maxTime){
  maxTime = maxTime || 1500;
  const m = eng.createRun(opts);
  const dt = 0.05;
  let acc = 0;
  while (!m.over && m.time < maxTime){
    eng.tick(m, dt);
    acc += dt;
    if (acc >= 0.15){ acc = 0; botThink(eng, m); }
  }
  return m;
}

function metaBundle(){
  return {
    equip: {}, items: undefined
  };
}
function defaultEquip(eng){
  const eq = {};
  for (const g of eng.GENERALS) eq[g.id] = g.weapon;
  return eq;
}

if (require.main === module){
  const eng = loadEngine();
  const equip = defaultEquip(eng);
  let ok = true;
  console.log('=== 战役关卡（机器人 · 默认装备） ===');
  for (const st of eng.STAGES){
    const t0 = Date.now();
    const m = simulate(eng, { mode: 'stage', stageId: st.id, seed: 100 + st.waves, date: '2026-12-28', equip });
    const ms = Date.now() - t0;
    const over = m.over || { win: false, stars: 0, wave: m.wave, hp: m.baseHp, kills: m.stats.kills, score: 0 };
    if (!over.win) ok = false;
    console.log(st.id + ' ' + st.name.padEnd(4, '　') + ' ' + (over.win ? '通关' : '失败') +
      ' 星 ' + over.stars + ' 波 ' + over.wave + '/' + st.waves +
      ' 生命 ' + over.hp + '/' + m.baseMax + ' 击杀 ' + over.kills + ' 得分 ' + over.score +
      ' 字塔 ' + m.towers.length + '  [' + ms + 'ms]');
  }
  console.log('=== 娱乐模式 ===');
  for (const id of ['surround', 'coop', 'endless']){
    const t0 = Date.now();
    const maxT = id === 'endless' ? 900 : 1500;
    const m = simulate(eng, { mode: id, seed: 7, date: '2026-12-28', equip }, maxT);
    const over = m.over || { win: false, wave: m.wave, hp: m.baseHp, score: 0 };
    if (id !== 'endless' && !over.win) ok = false;
    console.log(id.padEnd(9) + (over.win ? '通关' : '结束') + ' 波 ' + over.wave + ' 生命 ' + over.hp + '/' + m.baseMax + ' 得分 ' + over.score + '  [' + (Date.now() - t0) + 'ms]');
  }
  if (!ok) process.exitCode = 1;
}

module.exports = { loadEngine, simulate, botThink, defaultEquip, EXPORTS };
