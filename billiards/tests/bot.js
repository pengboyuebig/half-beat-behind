// 无头清台机器人：读取 index.html 中的引擎块，用 planShot 逐杆清台。
// 用法：node tests/bot.js            → 打印 20 关 + 今日每日一杆的机器人杆数
//       node tests/bot.js 2026-12-27 → 打印指定日期的每日一杆
'use strict';
const fs = require('fs');
const path = require('path');

const EXPORTS = [
  'TAU', 'TABLE_W', 'TABLE_H', 'R', 'DT', 'FRICTION', 'STOP_V', 'MAX_SPEED', 'POCKETS', 'CORNER_R', 'SIDE_R', 'MAX_SHOT_T',
  'CHAPTERS', 'LEVELS', 'clamp', 'groupOf', 'makeBalls', 'cloneBalls', 'newEvents', 'anyMoving', 'stepPhysics', 'runShot',
  'stateHash', 'aimPreview', 'isValidCuePos', 'findFreeSpot', 'segDist2', 'pathBlocked', 'legalTargets', 'evalOutcome',
  'potGeom', 'bestPotGeom', 'planShot', 'botClear', 'starsFor', 'hashStr', 'mulberry32', 'validObjPos', 'randomLayout', 'dailyConfig',
  'RACK_IDS', 'eightRack', 'eightNewGame', 'eightTargets', 'resolveEight', 'eightAiPlace', 'eightBotShot',
  'FREE_IDS', 'freeNextId', 'freeCanPlace', 'freeAddBall', 'freeMoveBall', 'freeRemoveBall', 'freeCompact'
];

function loadEngine(file){
  const html = fs.readFileSync(file || path.join(__dirname, '..', 'index.html'), 'utf8');
  const a = html.indexOf('// ===ENGINE_START===');
  const b = html.indexOf('// ===ENGINE_END===');
  if (a < 0 || b < 0) throw new Error('engine block not found');
  const code = html.slice(a, b);
  return new Function(code + '\nreturn { ' + EXPORTS.join(', ') + ' };')();
}

function levelBalls(lv){
  return [{ id: 0, x: lv.cue.x, y: lv.cue.y }].concat(lv.balls.map(b => ({ id: b.id, x: b.x, y: b.y })));
}

function playLevel(eng, lv){
  return eng.botClear(levelBalls(lv), { maxShots: 40 });
}

function playDaily(eng, date){
  const cfg = eng.dailyConfig(date);
  const bot = eng.botClear(cfg.balls, { maxShots: cfg.balls.length + 8 });
  return { cfg, bot };
}

if (require.main === module){
  const eng = loadEngine();
  console.log('=== 闯关清台（机器人） ===');
  let ok = true;
  for (const lv of eng.LEVELS){
    const t0 = Date.now();
    const r = playLevel(eng, lv);
    const ms = Date.now() - t0;
    const pass = r.cleared && r.shots <= lv.limit;
    if (!pass) ok = false;
    console.log(
      lv.id.padEnd(4) + lv.name.padEnd(6, '　') +
      ' 球数 ' + String(lv.balls.length).padStart(2) +
      ' 标准 ' + lv.par + ' / 宽松 ' + lv.two + ' / 限 ' + String(lv.limit).padStart(2) +
      ' → 机器人 ' + String(r.shots).padStart(2) + ' 杆' +
      ' 落袋 ' + r.scratches + ' 次 ' + (r.cleared ? '清台' : '未清') +
      (r.shots <= lv.par ? ' ★★★' : r.shots <= lv.two ? ' ★★' : ' ★') +
      '  [' + ms + 'ms]' + (pass ? '' : '  ✗ 超限'));
    if (!pass || process.argv.includes('-v')){
      console.log('     杆序: ' + r.log.map((s, i) => (i + 1) + ':' + s.targetId + '→' + s.pocket + '[' + s.potted.join(',') + ']').join('  '));
    }
  }
  const date = process.argv[2] || (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
  const t0 = Date.now();
  const { cfg, bot } = playDaily(eng, date);
  console.log('=== 每日一杆 ' + date + ' ===');
  console.log('球数 ' + (cfg.balls.length - 1) + ' · 标准 ' + cfg.par + ' · 机器人 ' + bot.shots + ' 杆 · 清台 ' + bot.cleared + ' · ' + (Date.now() - t0) + 'ms');
  if (!ok) process.exitCode = 1;
}

module.exports = { loadEngine, levelBalls, playLevel, playDaily, EXPORTS };
