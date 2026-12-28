// 《字阵西游 · 神将文字塔防》引擎与发布物测试：node --test tests/wk.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadEngine, simulate, defaultEquip } = require('./bot.js');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
const E = loadEngine();
const EQ = defaultEquip(E);
const DATE = '2026-12-28';

function mk(over){
  return E.createRun(Object.assign({ mode: 'stage', stageId: 's1', seed: 42, date: DATE, equip: EQ }, over || {}));
}
function put(m, tok, c, r, lv){ return E.placeTowerRaw(m, tok, c, r, lv || 1); }
function makeGen(m, gid, c, r, lv){
  const g = E.GENERALS_BY_ID[gid];
  const t = E.placeTowerRaw(m, g.chars[0], c, r, 1);
  const res = E.tryMerge(m, t, g.chars[1]);
  assert.equal(res.ok, true, '合成 ' + gid + ' 失败: ' + res.msg);
  if (lv) t.lv = lv;
  return t;
}
function putEnemyAt(m, type, x, y, over){
  const e = E.spawnEnemy(m, type, 0, 1);
  e.x = x; e.y = y;
  if (over) Object.assign(e, over);
  return e;
}

/* ================= 1. 发布物结构 ================= */
test('index.html 结构：双脚本、引擎分段、版本号与标题一致', () => {
  assert.equal(SCRIPTS.length, 2);
  assert.equal((HTML.match(/<\/script>/g) || []).length, 2);
  SCRIPTS.forEach((s, i) => assert.doesNotThrow(() => new Function(s), 'script ' + i + ' 语法错误'));
  assert.equal((HTML.match(/\/\/ ===ENGINE_START===/g) || []).length, 1);
  assert.equal((HTML.match(/\/\/ ===ENGINE_END===/g) || []).length, 1);
  assert.equal((HTML.match(/\/\/ ===MAIN_START===/g) || []).length, 1);
  assert.equal((HTML.match(/\/\/ ===MAIN_END===/g) || []).length, 1);
  assert.ok(HTML.indexOf('// ===ENGINE_START===') < HTML.indexOf('// ===ENGINE_END==='));
  assert.ok(HTML.indexOf('// ===MAIN_START===') < HTML.indexOf('// ===MAIN_END==='));
  const ver = /<meta name="version" content="([^"]+)">/.exec(HTML);
  assert.ok(ver, '缺少 version meta');
  assert.ok(SCRIPTS[1].includes("const VERSION = '" + ver[1] + "'"));
  assert.match(HTML, /<title>[^<]*字阵西游[^<]*<\/title>/);
  // 所有 $('id') 引用的元素都存在
  const ids = new Set([...HTML.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  const refs = [...HTML.matchAll(/(?<!\$)\$\('([^']+)'\)/g)].map(m => m[1]);
  assert.ok(refs.length > 30);
  for (const r of new Set(refs)) assert.ok(ids.has(r), '缺少元素 #' + r);
});

test('图鉴只能从「砚台」打开；底部/顶部结构与页签正确', () => {
  const main = SCRIPTS[1];
  assert.match(main, /\$\('btnYantai'\)\.addEventListener\('click', openCodex\)/);
  assert.ok(!/id="btnCodex"/.test(HTML), '不应有独立的顶栏图鉴按钮');
  const hudTop = HTML.slice(HTML.indexOf('id="hudTop"'), HTML.indexOf('id="battleMain"'));
  assert.ok(!hudTop.includes('图鉴'), '顶栏不应出现图鉴入口');
  const hudBottom = HTML.slice(HTML.indexOf('id="hudBottom"'), HTML.indexOf('id="towerPanel"'));
  assert.ok(hudBottom.includes('砚台'), '底部应有砚台');
  assert.ok(main.includes("codexTab === 'gods'") && main.includes("codexTab === 'lib'"));
  assert.ok(main.includes('神将图鉴') && main.includes('本局字库'));
  assert.ok(main.includes('run.dist') && main.includes('pctStr'), '图鉴应实时读取本局概率表');
  assert.ok(main.includes('run.genSeen'), '本局字库应展示本局已合成神将');
  assert.ok(HTML.includes('body.wide') && main.includes('(hover: hover) and (pointer: fine)'));
  assert.ok(main.includes("const SAVE_KEY = 'wkz_v1'"));
});

/* ================= 2. 数据表 ================= */
test('数据表：普通字、12 神将、武器、道具、敌人完整', () => {
  assert.deepEqual(E.ORD_IDS.map(k => E.ORD_CHARS[k].char), ['枪', '棍', '弓', '营', '桃']);
  for (const k of E.ORD_IDS){
    const d = E.ORD_CHARS[k];
    assert.ok(d.role && d.desc, k + ' 缺少说明');
    if (k === 'qiang' || k === 'gun' || k === 'gong'){ assert.equal(d.dmg.length, 3); assert.equal(d.range.length, 3); }
    if (k === 'ying') assert.equal(d.spdBuff.length, 3);
    if (k === 'tao') assert.equal(d.produce.length, 3);
  }
  assert.equal(E.GENERALS.length, 12);
  assert.equal(new Set(E.GENERALS.map(g => g.id)).size, 12);
  const orange = E.GENERALS.filter(g => g.tier === 'orange');
  const purple = E.GENERALS.filter(g => g.tier === 'purple');
  assert.equal(orange.length, 6);
  assert.equal(purple.length, 6);
  const usedChars = new Set();
  for (const g of E.GENERALS){
    assert.equal(g.chars.length, 2, g.name);
    for (const ch of g.chars){ assert.ok(E.GEN_CHARS.includes(ch), g.name + ' 使用了未定义的神将字 ' + ch); usedChars.add(ch); }
    assert.ok(E.WEAPONS[g.weapon], g.name + ' 默认武器缺失 ' + g.weapon);
    assert.ok(g.skill && g.skill.name && g.skill.desc && g.skill.kind, g.name + ' 技能不完整');
    assert.ok(g.atk > 0 && g.range > 0 && g.period > 0);
  }
  assert.equal(usedChars.size, E.GEN_CHARS.length, '19 个神将字都应被用到');
  assert.equal(E.GEN_CHARS.length, 19);
  // 悟空技能文案对齐截图
  assert.equal(E.GENERALS_BY_ID.wukong.skill.name, '棍卷风云');
  assert.ok(E.GENERALS_BY_ID.wukong.skill.desc.includes('眩晕'));

  assert.equal(E.WEAPON_LIST.length, 33);
  assert.equal(new Set(E.WEAPON_LIST.map(w => w.id)).size, 33);
  assert.equal(Math.ceil(E.WEAPON_LIST.length / E.ARMORY_PAGE_SIZE), 3, '武器库应为 3 页');
  const kinds = new Set(['double', 'splash', 'crit', 'pierce', 'stun', 'slow', 'chain', 'execute', 'sword', 'spin', 'spd']);
  const qs = new Set(['green', 'blue', 'purple', 'orange']);
  for (const w of E.WEAPON_LIST){
    assert.ok(qs.has(w.quality), w.name + ' 品质非法');
    assert.ok(E.QUALITY_INFO[w.quality], w.name + ' 品质未定义');
    assert.ok(w.atk > 0 && w.desc, w.name + ' 数据不完整');
    assert.ok(w.proc && kinds.has(w.proc.kind), w.name + ' 特效非法');
  }
  assert.ok(E.WEAPONS.qiXing && E.WEAPONS.qiXing.atk === 6 && E.WEAPONS.qiXing.desc.includes('诛仙剑阵'));

  const itemNames = ['乾坤袋', '三昧真火', '攻速符', '幻魂镜', '补元丹', '上古令', '灌顶符', '镇宅牌', '还魂丹', '铲子', '桃'];
  for (const n of itemNames) assert.ok(Object.values(E.ITEMS).some(it => it.name === n), '缺道具 ' + n);
  assert.equal(E.ITEMS.qianKunDai.type, 'active');
  assert.equal(E.ITEMS.sanMei.type, 'active');
  assert.equal(E.ITEMS.gongSu.type, 'active');
  assert.equal(E.ITEMS.huanHunJing.type, 'active');
  assert.equal(E.ITEMS.buYuan.type, 'consumed');
  assert.equal(E.ITEMS.shangGu.type, 'consumed');
  assert.equal(E.ITEMS.guanDing.type, 'consumed');
  assert.equal(E.ITEMS.zhenZhai.type, 'passive');
  assert.equal(E.ITEMS.huanHun.type, 'passive');
  assert.equal(E.ITEMS.chanZi.type, 'passive');
  assert.equal(E.ITEMS.taoItem.type, 'passive');
  assert.equal(E.WHEEL_ITEMS.length, 8);
  for (const id of E.WHEEL_ITEMS) assert.ok(E.ITEMS[id], '转盘道具缺失 ' + id);
  for (const id of E.INIT_ACTIVES.concat(E.INIT_PASSIVES)) assert.ok(E.ITEMS[id]);

  assert.deepEqual(Object.keys(E.ENEMIES).sort(), ['guai', 'hou', 'liu', 'mo', 'nian', 'niu', 'tu', 'yao']);
  for (const k of Object.keys(E.ENEMIES)){
    const e = E.ENEMIES[k];
    assert.ok(e.hp > 0 && e.speed > 0 && e.drop >= 1 && e.char && e.color, k + ' 敌人数据不完整');
  }
});

/* ================= 3. 地图与波次 ================= */
test('地图合法：10×12、路径正交连通、终点一致、福字石不压路径', () => {
  const defs = E.STAGES.concat([E.SURROUND_STAGE]);
  assert.equal(E.STAGES.length, 5);
  assert.deepEqual(E.STAGES.map(s => s.id), ['s1', 's2', 's3', 's4', 's5']);
  assert.deepEqual(E.STAGES.map(s => s.name), ['花果山', '流沙河', '火焰山', '蟠桃园', '元旦灯集']);
  for (const def of defs){
    assert.equal(def.grid.length, 12, def.name + ' 行数');
    for (const row of def.grid) assert.equal(row.length, 10, def.name + ' 列数');
    const map = E.buildMap(def);
    assert.equal(map.grid.length, 12);
    assert.equal(map.paths.length, def.paths.length);
    const base = map.baseCell.join(',');
    for (const p of map.paths){
      assert.ok(p.cells.length >= 10, def.name + ' 路径过短 ' + p.cells.length);
      assert.equal(p.total, p.cells.length - 1);
      assert.equal(p.cells[p.cells.length - 1].join(','), base, def.name + ' 多路终点不一致');
      for (let i = 0; i < p.cells.length; i++){
        const [c, r] = p.cells[i];
        assert.ok(c >= 0 && c < 10 && r >= 0 && r < 12);
        assert.equal(map.grid[r][c].t, 'P', def.name + ' 路径格未标记 P');
        if (i > 0){
          const [pc, pr] = p.cells[i - 1];
          assert.equal(Math.abs(c - pc) + Math.abs(r - pr), 1, def.name + ' 路径不连续');
        }
      }
    }
    // 福字石：不能落在路径/水上，数量与定义一致（跳过冲突格）
    for (const [c, r] of def.stones || []){
      assert.ok(map.grid[r][c].t !== 'P', def.name + ' 福字石压到路径 (' + c + ',' + r + ')');
      assert.ok(map.grid[r][c].t !== 'W', def.name + ' 福字石落在水面');
    }
  }
  // 双路关卡两条路都不能太短（回归：曾因第二路 11 格导致前期必漏）
  const s2 = E.buildMap(E.STAGE_BY_ID.s2);
  for (const p of s2.paths) assert.ok(p.total >= 15, 's2 路径过短 ' + p.total);
  // 包围关四路都通向中央
  const sr = E.buildMap(E.SURROUND_STAGE);
  assert.equal(sr.paths.length, 4);
  for (const p of sr.paths) assert.ok(p.total >= 10 && p.cells[p.cells.length - 1].join(',') === '4,5');
});

test('波次表合法：波数对齐、敌人类型与路径下标存在', () => {
  for (const st of E.STAGES){
    assert.equal(st.waveDef.length, st.waves, st.id + ' 波数不一致');
    for (const wave of st.waveDef){
      assert.ok(wave.length >= 1);
      for (const g of wave){
        assert.ok(E.ENEMIES[g.t], st.id + ' 未定义敌人 ' + g.t);
        assert.ok(g.n >= 1 && g.gap > 0 && g.delay >= 0);
        assert.ok(g.path >= 0 && g.path < st.paths.length, st.id + ' 路径下标越界');
      }
    }
  }
  assert.equal(E.SURROUND_STAGE.waveDef.length, 10);
  for (const wave of E.SURROUND_STAGE.waveDef) for (const g of wave) assert.ok(g.path >= 0 && g.path < 4);
  assert.equal(E.COOP_WAVES.length, 12);
  for (const st of E.STAGES) assert.ok(st.coins > 0 && E.WEAPONS[st.weapon], st.id + ' 首通奖励缺失');
  for (const w of E.STAGES[0].waveDef) for (const g of w) assert.ok(g.path === 0);
});

/* ================= 4. 本局随机概率表 ================= */
test('本局概率表：随机、合计恰好 100%、同种子可复现', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++){
    const d = E.rollDist(E.mulberry32(seed));
    const ordSum = E.ORD_IDS.reduce((a, k) => a + d.ord[k], 0);
    assert.equal(ordSum + d.genTotal, 10000, 'seed ' + seed + ' 合计不是 10000');
    const genSum = E.GEN_CHARS.reduce((a, ch) => a + d.genChars[ch], 0);
    assert.equal(genSum, d.genTotal, 'seed ' + seed + ' 神将字合计不等于神将字总概率');
    for (const k of E.ORD_IDS) assert.ok(d.ord[k] > 0, k + ' 概率应大于 0');
    for (const ch of E.GEN_CHARS) assert.ok(d.genChars[ch] >= 0);
    assert.equal(d.mult.length, 19);
    for (const mv of d.mult) assert.ok(mv >= 1 && mv <= 3);
    assert.ok(d.genTotal >= 1500 && d.genTotal <= 2000);
    // 两位小数展示合计 = 100.00% ± 0.05（四舍五入误差）
    let shown = ordSum / 100;
    shown = Number(shown.toFixed(2));
    for (const ch of E.GEN_CHARS) shown += Number((d.genChars[ch] / 100).toFixed(2));
    const allShown = E.ORD_IDS.reduce((a, k) => a + Number((d.ord[k] / 100).toFixed(2)), 0) + Number((d.genTotal / 100).toFixed(2));
    assert.ok(Math.abs(allShown - 100) <= 0.05, '展示合计 ' + allShown);
    seen.add(E.ORD_IDS.map(k => d.ord[k]).join(','));
  }
  assert.ok(seen.size >= 35, '不同种子的概率表应不同，实际只有 ' + seen.size + ' 种');
  const a = E.rollDist(E.mulberry32(777)), b = E.rollDist(E.mulberry32(777));
  assert.deepEqual(a, b, '同种子必须得到同一套概率');
  assert.equal(E.pctStr(2052), '20.52%');
  assert.equal(E.pctStr(1764), '17.64%');
});

/* ================= 5. 对局创建与确定性 ================= */
test('createRun 初始状态、默认装备与确定性', () => {
  const m = mk();
  assert.equal(m.peach, 24);
  assert.equal(m.baseHp, 10);
  assert.deepEqual(m.hand, ['qiang']);
  assert.equal(m.towers.length, 2);
  assert.ok(m.towers.every(t => t.kind === 'ord' && t.key === 'tao'));
  assert.equal(m.wave, 0);
  assert.equal(m.inWave, false);
  assert.deepEqual(m.dist, E.rollDist(E.mulberry32(42)), '对局概率表应来自本局种子');
  // 不传装备时用默认
  const m2 = E.createRun({ mode: 'stage', stageId: 's1', seed: 42, date: DATE });
  for (const g of E.GENERALS) assert.equal(m2.equip[g.id], g.weapon);
  // 同种子同状态
  const h1 = E.stateHash(mk()), h2 = E.stateHash(mk());
  assert.equal(h1, h2);
  const other = mk({ seed: 43 });
  assert.notEqual(h1, E.stateHash(other));
  // 不同装备影响神将攻击
  const m3 = mk(); const tw = makeGen(m3, 'wukong', 2, 0);
  const atkDefault = E.towerStats(m3, tw).atk;
  m3.equip.wukong = 'ruYi';
  const atkRuYi = E.towerStats(m3, tw).atk;
  assert.ok(atkRuYi > atkDefault, '换上更强武器攻击应更高');
  // 娱乐模式配置
  const end = E.createRun({ mode: 'endless', seed: 1, date: DATE, equip: EQ });
  assert.equal(end.wavesTotal, Infinity);
  assert.equal(end.name, '无尽怪潮');
  const sur = E.createRun({ mode: 'surround', seed: 1, date: DATE, equip: EQ });
  assert.equal(sur.paths.length, 4);
  assert.equal(sur.baseHp, 10);
  const co = E.createRun({ mode: 'coop', seed: 1, date: DATE, equip: EQ });
  assert.equal(co.baseHp, 12);
  assert.equal(co.wavesTotal, 12);
  assert.equal(co.theme, 'liusha');
  assert.equal(end.theme, 'huaguo');
  assert.equal(sur.theme, 'surround');
});

/* ================= 6. 召唤 / 放置 / 合成 ================= */
test('召唤：价格随波数（第 1 波 10、第 4 波 18，对齐截图）、卷轴上限 5、上古令必出神将字', () => {
  const costs = [0, 1, 2, 3, 4, 5, 10, 14].map(w => { const m = mk(); m.wave = w; return E.summonCost(m); });
  assert.deepEqual(costs, [10, 10, 14, 16, 18, 20, 30, 38], '召唤价 = 第 1 波 10，之后 8 + 2×(波数+1)');
  for (let w = 1; w < 14; w++){ const m = mk(); m.wave = w; const n = mk(); n.wave = w + 1; assert.ok(E.summonCost(n) >= E.summonCost(m), '召唤价应随波数递增'); }
  const m = mk();
  m.peach = 100;
  m.hand = [];
  const r = E.summon(m);
  assert.equal(r.ok, true);
  assert.equal(m.peach, 90);
  assert.equal(m.hand.length, 1);
  assert.equal(m.stats.summons, 1);
  assert.ok((m.lib[r.tok] || 0) >= 1);
  // 卷轴满
  while (m.hand.length < 5){ m.peach += 50; assert.equal(E.summon(m).ok, true); }
  m.peach += 100;
  const full = E.summon(m);
  assert.equal(full.ok, false);
  assert.match(full.msg, /卷轴已满/);
  // 桃不够
  const m2 = mk(); m2.peach = 5; m2.hand = [];
  const poor = E.summon(m2);
  assert.equal(poor.ok, false);
  assert.equal(m2.peach, 5);
  // 上古令
  const m3 = mk({ items: { actives: ['qianKunDai'], passives: ['chanZi', 'taoItem'], consumables: { shangGu: 1 } } });
  m3.peach = 100; m3.hand = [];
  assert.equal(E.useConsumable(m3, 'shangGu').ok, true);
  assert.equal(m3.items.consumables.shangGu, 0);
  assert.equal(m3.flags.guaranteeGen, true);
  const g = E.summon(m3);
  assert.equal(g.ok, true);
  assert.ok(E.GEN_CHARS.includes(g.tok), '上古令后应出神将字，实际 ' + g.tok);
  assert.equal(m3.flags.guaranteeGen, false);
});

test('放置与合成：草地才能放、同名升级、配对成神将、满级与错误提示', () => {
  const m = mk();
  m.hand = ['qiang', 'qiang', 'gong', '悟', '空'];
  // 路径 / 水面 / 福字石 不能放
  assert.equal(E.placeFromHand(m, 0, 0, 1).ok, false, '路径不能放');
  assert.equal(E.placeFromHand(m, 0, 0, 5).ok, false, '水面不能放');
  assert.equal(E.placeFromHand(m, 0, 4, 2).ok, false, '福字石不能放');
  assert.equal(m.hand.length, 5);
  // 放到草地
  const r1 = E.placeFromHand(m, 0, 2, 0);
  assert.equal(r1.ok, true);
  assert.equal(r1.kind, 'place');
  const tw = E.towerAt(m, 2, 0);
  assert.equal(tw.kind, 'ord'); assert.equal(tw.key, 'qiang'); assert.equal(tw.lv, 1);
  // 同名放到同格 → 升级
  const r2 = E.placeFromHand(m, 0, 2, 0);
  assert.equal(r2.ok, true);
  assert.equal(r2.kind, 'upgrade');
  assert.equal(tw.lv, 2);
  // 不同名 → 失败且手牌保留
  const handBefore = m.hand.length;
  const r3 = E.placeFromHand(m, 0, 2, 0); // 此时 hand[0] = 'gong'
  assert.equal(r3.ok, false);
  assert.equal(m.hand.length, handBefore);
  // 满级
  m.hand.unshift('qiang');
  assert.equal(E.placeFromHand(m, 0, 2, 0).ok, true);
  assert.equal(tw.lv, 3);
  m.hand.unshift('qiang');
  const maxRes = E.placeFromHand(m, 0, 2, 0);
  assert.equal(maxRes.ok, false);
  assert.match(maxRes.msg, /满级/);
  // 神将字配对：手牌「悟」放到场上「空」
  m.hand = ['悟', '空'];
  assert.equal(E.placeFromHand(m, 1, 7, 0).ok, true); // 放下「空」→ 神将字休眠
  const gc = E.towerAt(m, 7, 0);
  assert.equal(gc.kind, 'genchar');
  assert.equal(E.towerStats(m, gc).dormant, true);
  const fuse = E.placeFromHand(m, 0, 7, 0);
  assert.equal(fuse.ok, true);
  assert.equal(fuse.kind, 'gen');
  assert.equal(fuse.gen, 'wukong');
  assert.equal(gc.kind, 'gen'); assert.equal(gc.key, 'wukong'); assert.equal(gc.lv, 1);
  assert.equal(m.genSeen.wukong, true);
  // 神将 + 配对字 → 升阶
  m.hand = ['悟', '悟', '悟'];
  assert.equal(E.placeFromHand(m, 0, 7, 0).ok, true);
  assert.equal(gc.lv, 2);
  assert.equal(E.placeFromHand(m, 0, 7, 0).ok, true);
  assert.equal(gc.lv, 3);
  assert.equal(E.placeFromHand(m, 0, 7, 0).ok, false);
  // 不配对的字不能给神将升阶
  m.hand = ['哪'];
  assert.equal(E.placeFromHand(m, 0, 7, 0).ok, false);
  // 两个不配对的神将字放到同一格不能合成
  m.hand = ['李', '哪'];
  assert.equal(E.placeFromHand(m, 0, 9, 0).ok, true);
  const bad = E.placeFromHand(m, 0, 9, 0);
  assert.equal(bad.ok, false);
  assert.equal(m.towers.find(t => t.c === 9 && t.r === 0).kind, 'genchar');
});

test('棋盘合成、收回、铲除', () => {
  const m = mk();
  const a = put(m, 'qiang', 2, 0, 1);
  const b = put(m, 'qiang', 3, 0, 1);
  const up = E.combineTowers(m, a.id, b.id);
  assert.equal(up.ok, true);
  assert.equal(up.kind, 'upgrade');
  assert.equal(b.lv, 2);
  assert.equal(E.towerAt(m, 2, 0), null, '被合成方应移除');
  // 不同级不能合成
  const c = put(m, 'qiang', 4, 0, 1);
  assert.equal(E.combineTowers(m, c.id, b.id).ok, false);
  // 同名同级普通字
  const d = put(m, 'gun', 5, 0, 1), e2 = put(m, 'gun', 6, 0, 1);
  assert.equal(E.combineTowers(m, d.id, e2.id).ok, true);
  assert.equal(e2.lv, 2);
  // 神将字配对（棋盘上合成）
  const g1 = put(m, '哪', 2, 3, 1), g2 = put(m, '吒', 3, 3, 1);
  const fr = E.combineTowers(m, g1.id, g2.id);
  assert.equal(fr.ok, true);
  assert.equal(fr.kind, 'gen');
  assert.equal(g2.kind, 'gen'); assert.equal(g2.key, 'nezha');
  // 同名同级神将合成升阶
  const n1 = makeGen(m, 'nezha', 5, 3, 1), n2 = makeGen(m, 'nezha', 6, 3, 1);
  assert.equal(E.combineTowers(m, n1.id, n2.id).ok, true);
  assert.equal(n2.lv, 2);
  // 神将 + 自己的神将字（棋盘）
  const w1 = makeGen(m, 'wukong', 2, 4, 1), wc = put(m, '空', 3, 4, 1);
  assert.equal(E.combineTowers(m, wc.id, w1.id).ok, true);
  assert.equal(w1.lv, 2);
  // 收回：Lv1 普通字回卷轴；升级过 / 神将 / 卷轴满 都不行
  const m2 = mk(); m2.hand = [];
  const t1 = put(m2, 'gong', 2, 0, 1);
  const rc = E.recallTower(m2, t1.id);
  assert.equal(rc.ok, true);
  assert.deepEqual(m2.hand, ['gong']);
  assert.equal(E.towerAt(m2, 2, 0), null);
  const t2 = put(m2, 'qiang', 3, 0, 2);
  assert.equal(E.recallTower(m2, t2.id).ok, false);
  const t3 = makeGen(m2, 'wukong', 4, 0, 1);
  assert.equal(E.recallTower(m2, t3.id).ok, false);
  const t4 = put(m2, 'gun', 5, 0, 1);
  m2.hand = ['qiang', 'qiang', 'qiang', 'qiang', 'qiang'];
  assert.equal(E.recallTower(m2, t4.id).ok, false);
  // 铲除：消耗由被动「铲子」提供；返还 2+Lv 桃
  const m3 = mk();
  const before = m3.peach;
  const tt = put(m3, 'qiang', 2, 0, 2);
  const sh = E.shovelTower(m3, 2, 0);
  assert.equal(sh.ok, true);
  assert.equal(sh.back, 4);
  assert.equal(m3.peach, before + 4);
  assert.equal(E.towerAt(m3, 2, 0), null);
  m3.items.passives = [];
  put(m3, 'qiang', 2, 0, 1);
  assert.equal(E.shovelTower(m3, 2, 0).ok, false);
});

test('字塔数值：等级成长、营光环、王母光环、攻速符、武器攻速', () => {
  const m = mk();
  const q = put(m, 'qiang', 2, 0, 1);
  assert.equal(E.towerStats(m, q).atk, 10);
  q.lv = 3;
  assert.equal(E.towerStats(m, q).atk, 28);
  assert.equal(E.towerStats(m, q).range, 3.1);
  assert.equal(E.towerStats(m, q).spd, 1);
  // 营光环
  const ying = put(m, 'ying', 3, 0, 1);
  assert.ok(E.towerStats(m, q).spd > 1, '营应提升周围塔攻速');
  ying.lv = 3;
  assert.equal(E.towerStats(m, q).spd, 1.4);
  // 攻速符
  m.buffs.speedT = 8;
  assert.equal(E.towerStats(m, q).spd, 1.4 * 1.5);
  m.buffs.speedT = 0;
  // 王母光环 + 每波桃
  const m2 = mk();
  const q2 = put(m2, 'qiang', 2, 0, 1);
  const baseAtk = E.towerStats(m2, q2).atk;
  const wm = makeGen(m2, 'wangmu', 3, 0, 1);
  assert.ok(E.towerStats(m2, q2).atk > baseAtk, '王母应提升周围友塔伤害');
  assert.ok(E.towerStats(m2, wm).atk > 0);
  // 每波 +2（王母）+1（被动桃）
  const before = m2.peach;
  E.startWave(m2);
  assert.equal(m2.peach, before + 3);
  // 桃字塔产桃
  const m3 = mk();
  const tao = E.towerAt(m3, 0, 0);
  assert.equal(tao.kind, 'ord'); assert.equal(tao.key, 'tao');
  const p0 = m3.peach;
  tao.cd = 6;
  for (let i = 0; i < 70; i++) E.towerTick(m3, tao, 0.1);
  assert.equal(m3.peach, p0 + 1);
  tao.lv = 3; tao.cd = 6;
  for (let i = 0; i < 70; i++) E.towerTick(m3, tao, 0.1);
  assert.equal(m3.peach, p0 + 4);
  // 武器攻速（弯弓 +10%）
  const m4 = mk();
  const g = makeGen(m4, 'wukong', 2, 0, 1);
  m4.equip.wukong = 'wanGong';
  assert.ok(E.towerStats(m4, g).period < E.GENERALS_BY_ID.wukong.period);
});

/* ================= 7. 战斗、技能、武器特效 ================= */
test('敌人：护甲 / 穿透 / 击杀掉落 / 收取 / 漏怪 / 胜负判定与星章', () => {
  const m = mk();
  m.hand = [];
  const e = putEnemyAt(m, 'mo', 2.5, 0.5, { armor: 6, hp: 100, maxHp: 100 });
  const d1 = E.hurtEnemy(m, e, 10, {});
  assert.equal(d1, 4, '普通伤害应扣护甲');
  assert.equal(e.hp, 96);
  const d2 = E.hurtEnemy(m, e, 10, { pierce: true });
  assert.equal(d2, 10, '穿透应无视护甲');
  const d3 = E.hurtEnemy(m, e, 2, {});
  assert.equal(d3, 1, '伤害至少为 1');
  const drops0 = m.drops.length;
  const d4 = E.hurtEnemy(m, e, 999, {});
  assert.equal(d4, 993, '999 - 护甲 6');
  assert.equal(m.enemies.length, 0);
  assert.equal(m.stats.kills, 1);
  assert.equal(m.drops.length, drops0 + 1);
  const p0 = m.peach;
  const col = E.collectDrops(m);
  assert.equal(col.total, E.ENEMIES.mo.drop);
  assert.equal(m.peach, p0 + E.ENEMIES.mo.drop);
  assert.equal(m.drops.length, 0);
  // 漏怪扣血
  const m2 = mk(); m2.hand = []; m2.baseHp = 4; m2.prepLeft = 999;
  E.startWave(m2); m2.queue = []; m2.queueIdx = 0;
  const le = E.spawnEnemy(m2, 'mo', 0, 1);
  le.dist = m2.paths[0].total - 0.005;
  E.tick(m2, 0.1);
  assert.equal(m2.baseHp, 2, '魔咬 2 口');
  assert.equal(m2.enemies.length, 0);
  assert.equal(m2.over, null, '还有 2 血不应结束');
  // 归零判负
  const e2 = E.spawnEnemy(m2, 'mo', 0, 1);
  e2.dist = m2.paths[0].total - 0.005;
  E.tick(m2, 0.1);
  assert.equal(m2.over.win, false);
  assert.equal(m2.over.stars, 0);
  // 通关星章按剩余生命比例
  const cases = [[10, 3], [8, 3], [7, 2], [5, 2], [4, 1], [1, 1]];
  for (const [hp, stars] of cases){
    const mm = mk(); mm.baseHp = hp;
    E.finishRun(mm, true);
    assert.equal(mm.over.win, true);
    assert.equal(mm.over.stars, stars, '剩余 ' + hp + ' 血应得 ' + stars + ' 星');
  }
});

test('普通字塔攻击、眩晕、拆福字石', () => {
  const m = mk();
  m.hand = []; m.prepLeft = 999;
  const q = put(m, 'qiang', 2, 0, 1);
  const e = putEnemyAt(m, 'hou', 2.5, 1.5, { hp: 30, maxHp: 30 });
  E.towerTick(m, q, 0.01);
  assert.ok(e.hp < 30, '枪应攻击射程内敌人');
  assert.ok(m.fx.some(f => f.k === 'thrust'));
  // 棍：范围 + 眩晕
  const m2 = mk();
  m2.hand = []; m2.prepLeft = 999;
  const gun = put(m2, 'gun', 2, 0, 3);
  const a = putEnemyAt(m2, 'hou', 2.5, 0.5, { hp: 200, maxHp: 200 });
  const b = putEnemyAt(m2, 'hou', 1.5, 0.5, { hp: 200, maxHp: 200 });
  E.towerTick(m2, gun, 0.01);
  assert.ok(a.hp < 200 && b.hp < 200, '棍应同时命中范围内多个敌人');
  // 多次触发总会出现眩晕（种子确定）
  let stunned = 0;
  for (let i = 0; i < 40; i++){ E.towerTick(m2, gun, 0.1); if (a.stunT > 0) stunned++; }
  assert.ok(stunned > 0, '棍应概率眩晕');
  // 拆福字石：射程内没有敌人时攻击石头，打碎变草地并给桃
  const m3 = mk();
  m3.hand = []; m3.prepLeft = 999;
  const stoneCell = m3.grid[2][4];
  assert.equal(stoneCell.t, 'S');
  const q3 = put(m3, 'qiang', 4, 1, 3); // 紧邻 (4,2) 的福字石
  const p0 = m3.peach;
  for (let i = 0; i < 30 && m3.grid[2][4].t === 'S'; i++) E.towerTick(m3, q3, 0.8);
  assert.equal(m3.grid[2][4].t, 'B', '福字石应被打碎');
  assert.ok(m3.peach > p0, '打碎福字石应得桃');
});

test('十二神将技能与武器特效（确定性）', () => {
  // 悟空 · 棍卷风云：范围多段 + 眩晕
  const m = mk(); m.hand = []; m.prepLeft = 999;
  const wk = makeGen(m, 'wukong', 4, 3, 1);
  const e1 = putEnemyAt(m, 'mo', 4.5, 4.5, { hp: 500, maxHp: 500 });
  const e2 = putEnemyAt(m, 'mo', 3.6, 3.6, { hp: 500, maxHp: 500 });
  for (let i = 0; i < 5; i++) E.towerTick(m, wk, 0.2);
  assert.ok(e1.hp < 500 && e2.hp < 500, '棍卷风云应范围伤害');
  assert.ok(e1.stunT > 0, '棍卷风云应眩晕');
  // 哪吒 · 三头六臂：同时打 3 个
  const m2 = mk(); m2.hand = []; m2.prepLeft = 999;
  const nz = makeGen(m2, 'nezha', 4, 3, 1);
  const ts = [0, 1, 2].map(i => putEnemyAt(m2, 'mo', 5.5, 2.5 + i * 0.6, { hp: 500, maxHp: 500 }));
  E.towerTick(m2, nz, 0.01);
  assert.ok(ts.every(t => t.hp < 500), '哪吒应同时攻击 3 个目标');
  // 杨戬 · 天眼破妄：无视护甲
  const m3 = mk(); m3.hand = []; m3.prepLeft = 999;
  const yj = makeGen(m3, 'yangjian', 4, 3, 1);
  const st = E.towerStats(m3, yj);
  const te = putEnemyAt(m3, 'mo', 5.5, 3.5, { hp: 500, maxHp: 500, armor: 10 });
  E.towerTick(m3, yj, 0.01);
  const dmg = 500 - te.hp;
  assert.ok(dmg >= st.atk, '杨戬应无视护甲（伤害 ≥ 攻击力），实际 ' + dmg + ' / atk ' + st.atk);
  // 阎王 · 生死簿：残血直接斩杀（非 Boss）
  const m4 = mk(); m4.hand = []; m4.prepLeft = 999;
  const yw = makeGen(m4, 'yanwang', 4, 3, 1);
  const low = putEnemyAt(m4, 'yao', 5.5, 3.5, { hp: 5, maxHp: 100 });
  E.towerTick(m4, yw, 0.01);
  assert.equal(m4.enemies.includes(low), false, '阎王应直接斩杀残血敌人');
  // Boss 不被直接斩杀
  yw.cd = 0;
  const boss = putEnemyAt(m4, 'niu', 5.5, 3.5, { hp: 50, maxHp: 900 });
  E.towerTick(m4, yw, 0.01);
  assert.ok(m4.enemies.includes(boss) && boss.hp < 50, 'Boss 应改受额外伤害');
  // 玉帝 · 天威浩荡：天雷（无视护甲高伤）
  const m5 = mk(); m5.hand = []; m5.prepLeft = 999;
  const yd = makeGen(m5, 'yudi', 4, 3, 1);
  const yst = E.towerStats(m5, yd);
  const ye = putEnemyAt(m5, 'mo', 5.5, 3.5, { hp: 500, maxHp: 500, armor: 10 });
  E.towerTick(m5, yd, 0.01);
  assert.ok(500 - ye.hp >= Math.round(yst.atk * 3) - 5, '玉帝天雷应造成高额伤害');
  assert.ok(m5.fx.some(f => f.k === 'bolt'));
  // 嫦娥 · 月华寒霜：减速
  const m6 = mk(); m6.hand = []; m6.prepLeft = 999;
  const ce = makeGen(m6, 'change', 4, 3, 1);
  const fe = putEnemyAt(m6, 'mo', 5.5, 3.5, { hp: 500, maxHp: 500 });
  E.towerTick(m6, ce, 0.01);
  assert.ok(fe.slowT > 0 && fe.slowPct === 0.4, '嫦娥应附加范围减速');
  // 悟净 · 流沙护体：光环减速
  const m7 = mk(); m7.hand = []; m7.prepLeft = 999;
  makeGen(m7, 'wujing', 4, 3, 1);
  const we = putEnemyAt(m7, 'yao', 4.5, 4.2, { hp: 100, maxHp: 100 });
  E.startWave(m7); m7.queue = []; m7.queueIdx = 0;
  E.tick(m7, 0.1);
  assert.ok(we.slowT > 0 && we.slowPct === 0.25, '悟净光环应减速身边敌人');
  // 王母：攻击 + 光环已在数值用例覆盖；这里验证技能数据
  assert.equal(E.GENERALS_BY_ID.wangmu.skill.perWave, 2);

  // 武器特效：把 rng 固定为 0（必定触发）逐个验证
  const procKinds = ['crit', 'double', 'splash', 'stun', 'slow', 'chain', 'execute', 'sword', 'spin', 'pierce', 'spd'];
  for (const kind of procKinds){
    const wp = E.WEAPON_LIST.find(w => w.proc.kind === kind);
    assert.ok(wp, '缺少特效 ' + kind);
    if (kind === 'spd') continue;
    const mm = mk(); mm.hand = []; mm.prepLeft = 999;
    mm.rng = () => 0;
    const tw = makeGen(mm, 'wukong', 4, 3, 1);
    const st = Object.assign({}, E.towerStats(mm, tw), { atk: 50 });
    const tgt = putEnemyAt(mm, 'yao', 5.5, 3.5, { hp: 400, maxHp: 400, armor: 0 });
    const near = putEnemyAt(mm, 'yao', 6.2, 3.5, { hp: 400, maxHp: 400, armor: 0 });
    if (kind === 'execute'){ tgt.hp = 40; tgt.maxHp = 400; }
    const tgtHp = tgt.hp, nearHp = near.hp;
    E.applyWeaponProc(mm, tw, tgt, st, wp.proc);
    if (kind === 'splash' || kind === 'chain'){
      assert.ok(near.hp < 400, wp.name + ' 应波及周围敌人');
    } else if (kind === 'stun'){
      assert.ok(tgt.stunT > 0, wp.name + ' 应眩晕');
    } else if (kind === 'slow'){
      assert.ok(tgt.slowT > 0 && tgt.slowPct > 0, wp.name + ' 应减速');
    } else if (kind === 'pierce' && !wp.proc.crit){
      assert.ok(tgt.hp === tgtHp, wp.name + ' 为常驻穿透，只在普攻结算中生效');
    } else {
      assert.ok(tgt.hp < tgtHp || !mm.enemies.includes(tgt), wp.name + ' 特效未生效');
      if (kind === 'sword' || kind === 'spin') assert.ok(near.hp < nearHp, wp.name + ' 应波及周围敌人');
    }
  }
});

/* ================= 8. 道具 ================= */
test('道具：主动 / 消耗品 / 被动', () => {
  // 乾坤袋
  const m = mk();
  const empty = E.useActive(m, 'qianKunDai');
  assert.equal(empty.ok, false, '没有掉落物时不应空放');
  assert.equal(m.cds.qianKunDai || 0, 0, '空放不应进入冷却');
  m.drops.push({ x: 1, y: 1, amount: 3, ttl: 5 }, { x: 2, y: 2, amount: 4, ttl: 5 });
  const p0 = m.peach;
  const a = E.useActive(m, 'qianKunDai');
  assert.equal(a.ok, true);
  assert.equal(m.peach, p0 + 7);
  assert.equal(m.drops.length, 0);
  assert.equal(m.cds.qianKunDai, 8);
  assert.equal(E.useActive(m, 'qianKunDai').ok, false, '冷却中不能再次使用');
  // 三昧真火
  const m2 = mk({ items: { actives: ['qianKunDai', 'sanMei'], passives: ['chanZi'], consumables: {} } });
  m2.hand = []; m2.enemies = [];
  assert.equal(E.useActive(m2, 'sanMei').ok, false, '没有敌人不能放');
  const e1 = putEnemyAt(m2, 'mo', 2, 2, { hp: 300, maxHp: 300 });
  const e2 = putEnemyAt(m2, 'yao', 5, 5, { hp: 100, maxHp: 100 });
  const fire = E.useActive(m2, 'sanMei');
  assert.equal(fire.ok, true);
  assert.ok(m2.enemies.length < 2 || (e1.hp < 300 && e2.hp < 100));
  // 攻速符
  const m3 = mk({ items: { actives: ['qianKunDai', 'gongSu'], passives: [], consumables: {} } });
  assert.equal(E.useActive(m3, 'gongSu').ok, true);
  assert.equal(m3.buffs.speedT, 8);
  const q = put(m3, 'qiang', 2, 0, 1);
  assert.equal(E.towerStats(m3, q).spd, 1.5);
  // 幻魂镜
  const m4 = mk({ items: { actives: ['qianKunDai', 'huanHunJing'], passives: [], consumables: {} } });
  m4.hand = [];
  const hh = E.useActive(m4, 'huanHunJing');
  assert.equal(hh.ok, true);
  assert.equal(m4.hand.length, 1);
  assert.ok(E.isOrdTok(m4.hand[0]) || E.isGenChar(m4.hand[0]));
  m4.hand = ['qiang', 'qiang', 'qiang', 'qiang', 'qiang'];
  assert.equal(E.useActive(m4, 'huanHunJing').ok, false, '卷轴满不能复制');
  const m4b = mk({ items: { actives: ['huanHunJing'], passives: [], consumables: {} } });
  m4b.hand = []; m4b.towers = [];
  makeGen(m4b, 'wukong', 4, 0, 1);
  const hh2 = E.useActive(m4b, 'huanHunJing');
  assert.equal(hh2.ok, false, '只有神将时幻魂镜不能复制');
  assert.equal(m4b.hand.length, 0);
  assert.equal(m4b.cds.huanHunJing || 0, 0);
  // 消耗品：补元丹 / 灌顶符 / 上古令
  const m5 = mk({ items: { actives: ['qianKunDai'], passives: ['chanZi'], consumables: { buYuan: 1, guanDing: 1, shangGu: 1 } } });
  m5.baseHp = 7;
  assert.equal(E.useConsumable(m5, 'buYuan').ok, true);
  assert.equal(m5.baseHp, 10);
  assert.equal(m5.items.consumables.buYuan, 0);
  assert.equal(E.useConsumable(m5, 'buYuan').ok, false);
  const tw = put(m5, 'qiang', 2, 0, 1);
  const noArg = E.useConsumable(m5, 'guanDing');
  assert.equal(noArg.ok, false);
  assert.equal(noArg.needTarget, true);
  assert.equal(m5.items.consumables.guanDing, 1, '未指定目标不应消耗');
  const gd = E.useConsumable(m5, 'guanDing', tw.id);
  assert.equal(gd.ok, true);
  assert.equal(tw.lv, 2);
  assert.equal(m5.items.consumables.guanDing, 0);
  const gc = put(m5, '悟', 3, 0, 1);
  const m5b = mk({ items: { actives: [], passives: [], consumables: { guanDing: 1 } } });
  const gc2 = put(m5b, '悟', 3, 0, 1);
  assert.equal(E.useConsumable(m5b, 'guanDing', gc2.id).ok, false, '未合成神将字不能灌顶');
  assert.ok(m5b.items.consumables.guanDing === 1);
  assert.equal(E.useConsumable(m5, 'shangGu').ok, true);
  assert.equal(m5.flags.guaranteeGen, true);
  // 镇宅牌：每波首次漏怪不扣血
  const m6 = mk({ items: { actives: ['qianKunDai'], passives: ['chanZi', 'zhenZhai'], consumables: {} } });
  m6.hand = []; m6.prepLeft = 999;
  E.startWave(m6); m6.queue = []; m6.queueIdx = 0;
  assert.equal(m6.flags.shieldWave, true);
  const l1 = E.spawnEnemy(m6, 'mo', 0, 1); l1.dist = m6.paths[0].total - 0.005;
  E.tick(m6, 0.1);
  assert.equal(m6.baseHp, 10, '镇宅牌应挡下本波第一次漏怪');
  assert.equal(m6.flags.shieldWave, false);
  const l2 = E.spawnEnemy(m6, 'mo', 0, 1); l2.dist = m6.paths[0].total - 0.005;
  E.tick(m6, 0.1);
  assert.equal(m6.baseHp, 8, '第二次漏怪正常扣血');
  // 还魂丹：首次归零复活 +5
  const m7 = mk({ items: { actives: ['qianKunDai'], passives: ['chanZi', 'huanHun'], consumables: {} } });
  m7.hand = []; m7.baseHp = 1; m7.prepLeft = 999;
  E.startWave(m7); m7.queue = []; m7.queueIdx = 0;
  const l3 = E.spawnEnemy(m7, 'nian', 0, 1); l3.dist = m7.paths[0].total - 0.005;
  E.tick(m7, 0.1);
  assert.equal(m7.baseHp, 5);
  assert.equal(m7.flags.reviveUsed, true);
  assert.equal(m7.over, null, '还魂丹复活后不应结束');
  const l4 = E.spawnEnemy(m7, 'nian', 0, 1); l4.dist = m7.paths[0].total - 0.005;
  E.tick(m7, 0.1);
  assert.equal(m7.over.win, false, '第二次归零正常失败');
  // 被动桃：每波 +1（无王母）
  const m8 = mk();
  const p8 = m8.peach;
  E.startWave(m8);
  assert.equal(m8.peach, p8 + 1);
});

/* ================= 9. 波次流程 ================= */
test('波次流程：出怪、清波奖励、通关结算、无尽模式', () => {
  const m = mk({ stageId: 's1' });
  m.hand = []; m.prepLeft = 0.05;
  E.tick(m, 0.1);
  assert.equal(m.wave, 1);
  assert.equal(m.inWave, true);
  assert.equal(m.queue.length, 4);
  // 出怪
  for (let i = 0; i < 40; i++) E.tick(m, 0.1);
  assert.ok(m.enemies.length >= 1, '应已出怪');
  // 清掉全部敌人 → 清波奖励 + 进入准备
  const peach0 = m.peach;
  while (m.inWave && !m.over){
    for (const e of m.enemies.slice()) E.hurtEnemy(m, e, 99999, { pierce: true });
    E.tick(m, 0.1);
  }
  assert.equal(m.wave, 1);
  assert.equal(m.inWave, false);
  assert.equal(m.peach, peach0 + (5 + 2 * 1), '清波奖励 5+2×波数');
  assert.equal(m.prepLeft, E.PREP_TIME);
  // 手动开下一波
  assert.equal(E.startNextWave(m).ok, true);
  assert.equal(m.wave, 2);
  assert.equal(E.startNextWave(m).ok, false);
  // 最后一波清完 → 通关
  const m2 = mk();
  m2.wavesTotal = 1; m2.hand = []; m2.prepLeft = 0.05;
  E.tick(m2, 0.1);
  let guard = 0;
  while (!m2.over && guard++ < 2000){
    for (const e of m2.enemies.slice()) E.hurtEnemy(m2, e, 99999, { pierce: true });
    E.tick(m2, 0.1);
  }
  assert.ok(m2.over && m2.over.win === true);
  assert.equal(m2.over.stars, 3);
  // 最后一波漏怪把基地咬到 0：必须判负而不是通关
  const m3 = mk();
  m3.wavesTotal = 1; m3.hand = []; m3.baseHp = 1; m3.prepLeft = 0.01;
  E.tick(m3, 0.05);
  assert.equal(m3.wave, 1);
  m3.queue = []; m3.queueIdx = 0;
  const lastLeak = E.spawnEnemy(m3, 'hou', 0, 1);
  lastLeak.dist = m3.paths[0].total - 0.005;
  E.tick(m3, 0.1);
  assert.ok(m3.over, '应已结算');
  assert.equal(m3.over.win, false, '最后一波漏怪归零必须判负');
  assert.equal(m3.over.stars, 0);
  // 无尽模式：波数无限、血量 ×1.12 成长
  const en = E.createRun({ mode: 'endless', seed: 7, date: DATE, equip: EQ });
  en.hand = []; en.prepLeft = 0.05;
  E.tick(en, 0.1);
  assert.equal(en.wave, 1);
  assert.equal(en.waveMul, 1);
  while (en.inWave && !en.over){ for (const e of en.enemies.slice()) E.hurtEnemy(en, e, 99999, { pierce: true }); E.tick(en, 0.05); }
  E.startNextWave(en);
  assert.equal(en.wave, 2);
  assert.ok(Math.abs(en.waveMul - 1.12) < 1e-9);
  assert.equal(en.over, null, '无尽模式清波不应通关');
  const w1 = E.endlessWave(en, 1), w15 = E.endlessWave(en, 15);
  assert.ok(w1.length >= 1 && w15.some(g => g.t === 'niu' || g.t === 'liu' || g.t === 'nian'), '每 5 波应出现 Boss');
});

/* ================= 10. 局外系统 ================= */
test('存档与局外：每日重置、转盘、回收、装备、关卡结算、娱乐排行与开放日', () => {
  // 新档
  const meta = E.newMeta();
  assert.equal(meta.coins, 120);
  for (const g of E.GENERALS){
    assert.equal(meta.equip[g.id], g.weapon);
    assert.ok(meta.weapons[g.weapon] >= 1, g.name + ' 默认武器应在库中');
  }
  assert.deepEqual(meta.wheel.actives, ['qianKunDai']);
  assert.deepEqual(meta.wheel.passives, ['chanZi', 'taoItem']);
  assert.equal(meta.wheel.drawn, 0);
  assert.equal(meta.settings.mute, false);
  // 跨天重置道具（武器与金币保留）
  meta.weapons.qingFeng = 2; meta.coins = 50;
  meta.wheel.actives.push('sanMei'); meta.wheel.consumables.buYuan = 2; meta.wheel.drawn = 3;
  E.normalizeMeta(meta, '2099-01-02');
  assert.deepEqual(meta.wheel.actives, ['qianKunDai']);
  assert.deepEqual(meta.wheel.passives, ['chanZi', 'taoItem']);
  assert.deepEqual(meta.wheel.consumables, {});
  assert.equal(meta.wheel.drawn, 0);
  assert.equal(meta.wheel.date, '2099-01-02');
  assert.equal(meta.weapons.qingFeng, 2);
  assert.equal(meta.coins, 50);
  // 转盘：首抽 15，之后 30
  const wm = E.newMeta(); wm.coins = 100;
  assert.equal(E.wheelCost(wm), 15);
  const d1 = E.wheelDraw(wm, DATE, () => 0); // index 0 = sanMei（主动）
  assert.equal(d1.ok, true);
  assert.equal(d1.item, 'sanMei');
  assert.equal(wm.coins, 85);
  assert.ok(wm.wheel.actives.includes('sanMei'));
  assert.equal(E.wheelCost(wm), 30);
  // 重复主动 → 返还 10
  const d2 = E.wheelDraw(wm, DATE, () => 0.01);
  assert.equal(d2.ok, true);
  assert.equal(wm.coins, 85 - 30 + 10);
  // 抽到消耗品（index 1 = shangGu）
  const d3 = E.wheelDraw(wm, DATE, () => 0.2);
  assert.equal(d3.item, 'shangGu');
  assert.equal(wm.wheel.consumables.shangGu, 1);
  // 金币不足
  wm.coins = 5;
  assert.equal(E.wheelDraw(wm, DATE, () => 0).ok, false);
  // 转盘跨天自动重置
  E.wheelDraw(wm, '2099-03-03', () => 0);
  assert.equal(wm.wheel.date, '2099-03-03');
  // 回收武器
  const rm = E.newMeta();
  assert.equal(E.recycleWeapon(rm, 'huangJin').ok, false, '已装备且只有 1 把不能回收');
  rm.weapons.huangJin = 2;
  const c0 = rm.coins;
  const rr = E.recycleWeapon(rm, 'huangJin');
  assert.equal(rr.ok, true);
  assert.equal(rr.gain, E.QUALITY_INFO.blue.coins);
  assert.equal(rm.coins, c0 + rr.gain);
  assert.equal(rm.weapons.huangJin, 1);
  assert.equal(E.recycleWeapon(rm, 'huangJin').ok, false);
  assert.equal(E.recycleWeapon(rm, 'notExist').ok, false);
  // 装备
  assert.equal(E.equipWeapon(rm, 'wukong', 'jueXian').ok, false, '未获得不能装备');
  rm.weapons.jueXian = 1;
  assert.equal(E.equipWeapon(rm, 'wukong', 'jueXian').ok, true);
  assert.equal(rm.equip.wukong, 'jueXian');
  assert.equal(E.equipWeapon(rm, 'nobody', 'jueXian').ok, false);
  // 关卡结算：首通给武器 + 金币，重复不再给武器
  const sm = E.newMeta();
  const cs = sm.coins;
  const res1 = E.applyStageResult(sm, 's1', { win: true, stars: 3, score: 2000 });
  assert.equal(res1.first, true);
  assert.equal(res1.weapon, E.STAGE_BY_ID.s1.weapon);
  assert.equal(res1.coins, E.STAGE_BY_ID.s1.coins + 20);
  assert.equal(sm.cleared.s1, true);
  assert.equal(sm.stars.s1, 3);
  assert.equal(sm.weapons[E.STAGE_BY_ID.s1.weapon], 1);
  assert.equal(sm.coins, cs + res1.coins);
  const res2 = E.applyStageResult(sm, 's1', { win: true, stars: 2, score: 1500 });
  assert.equal(res2.first, false);
  assert.equal(res2.weapon, null);
  assert.equal(sm.stars.s1, 3, '低星不应覆盖高星');
  assert.equal(sm.best.s1, 2000);
  const res3 = E.applyStageResult(sm, 's1', { win: false, stars: 0, score: 300 });
  assert.equal(res3.coins, 5);
  // 娱乐模式结算与 Top5
  const fm = E.newMeta();
  for (let i = 0; i < 7; i++) E.applyFunResult(fm, 'endless', { win: false, wave: 5 + i, hp: 0, kills: i, score: (5 + i) * 100 });
  assert.equal(fm.funTop.endless.length, 5);
  assert.ok(fm.funTop.endless[0].score >= fm.funTop.endless[4].score, '排行榜应降序');
  assert.equal(fm.funBest.endless.wave, 11);
  const cf = fm.coins; E.applyFunResult(fm, 'coop', { win: true, wave: 12, hp: 8, kills: 100, score: 3000 });
  assert.equal(fm.coins, cf + E.FUN_DEFS.coop.coins);
  // 开放日
  for (const date of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']){
    const wd = E.weekdayOf(date);
    assert.equal(E.funOpen('surround', date), [1, 4, 7].includes(wd));
    assert.equal(E.funOpen('endless', date), [2, 5, 7].includes(wd));
    assert.equal(E.funOpen('coop', date), [3, 6, 7].includes(wd));
  }
  assert.equal(E.FUN_DEFS.surround.days.join(','), '1,4,7');
  assert.equal(E.FUN_DEFS.endless.days.join(','), '2,5,7');
  assert.equal(E.FUN_DEFS.coop.days.join(','), '3,6,7');
  // 存档归一化：坏数据/缺字段
  const broken = E.normalizeMeta({ coins: 9 }, DATE);
  assert.equal(broken.coins, 9);
  assert.equal(broken.wheel.date, DATE);
  assert.ok(Array.isArray(broken.funTop.endless));
});

/* ================= 11. 机器人回归 ================= */
test('机器人回归：5 关可通关、娱乐模式可通关、同种子结果可复现', () => {
  for (const st of E.STAGES){
    const m = simulate(E, { mode: 'stage', stageId: st.id, seed: 100 + st.waves, date: DATE, equip: EQ });
    assert.ok(m.over && m.over.win, st.id + ' ' + st.name + ' 机器人未能通关（第 ' + m.wave + ' 波）');
    assert.ok(m.over.stars >= 1 && m.over.stars <= 3);
    assert.ok(m.over.score > 0);
    assert.ok(m.over.kills >= 20);
  }
  const sur = simulate(E, { mode: 'surround', seed: 7, date: DATE, equip: EQ });
  assert.ok(sur.over && sur.over.win, '被妖怪包围了应可通关');
  const co = simulate(E, { mode: 'coop', seed: 7, date: DATE, equip: EQ });
  assert.ok(co.over && co.over.win, '合作守禅关应可通关');
  const en = simulate(E, { mode: 'endless', seed: 7, date: DATE, equip: EQ }, 400);
  assert.ok(en.wave >= 5, '无尽模式应能守到 5 波以上，实际 ' + en.wave);
  // 同种子两次模拟结果一致
  const a = simulate(E, { mode: 'stage', stageId: 's1', seed: 5, date: DATE, equip: EQ });
  const b = simulate(E, { mode: 'stage', stageId: 's1', seed: 5, date: DATE, equip: EQ });
  assert.equal(E.stateHash(a), E.stateHash(b));
  assert.deepEqual(a.over, b.over);
});
