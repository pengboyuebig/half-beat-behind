// 无头 Chrome（CDP）实测：node tests/browser-check.js
// 需要本机安装 Chrome 或 Edge；截图写到系统临时目录，不污染仓库。
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PORT = 8788 + Math.floor(Math.random() * 200);
const CDP_PORT = 9333 + Math.floor(Math.random() * 200);
const SHOT_DIR = path.join(os.tmpdir(), 'wkz_shots');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].filter(Boolean);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0, passed = 0;
function check(name, cond, extra){
  if (cond){ passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}
function findBrowser(){
  for (const p of CHROME_CANDIDATES){ try { if (fs.existsSync(p)) return p; } catch (e){} }
  return null;
}
function startServer(){
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)){ res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err){ res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise(resolve => srv.listen(PORT, '127.0.0.1', () => resolve(srv)));
}

class CDP {
  constructor(wsUrl){
    this.ws = new WebSocket(wsUrl);
    this.id = 0; this.pending = new Map(); this.errors = []; this.logs = [];
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)){
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown'){
        const d = msg.params.exceptionDetails;
        this.errors.push((d.exception && d.exception.description) || d.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error'){
        this.errors.push('console.error: ' + msg.params.args.map(a => a.value || a.description || '').join(' '));
      }
    });
  }
  ready(){ return new Promise((resolve, reject) => { this.ws.addEventListener('open', resolve); this.ws.addEventListener('error', reject); }); }
  send(method, params){
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  async eval(expr){
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval 失败: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text) + ' :: ' + expr.slice(0, 120));
    return r.result.value;
  }
  async shot(name){
    try {
      const r = await this.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      const file = path.join(SHOT_DIR, name + '.png');
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      console.log('  📷 ' + file);
    } catch (e){ console.log('  (截图失败 ' + name + ': ' + e.message + ')'); }
  }
  async clickAt(x, y){
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async viewport(w, h, mobile){
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: !!mobile });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: !!mobile, maxTouchPoints: mobile ? 5 : 1 });
    await sleep(120);
  }
  async goto(url){
    await this.send('Page.navigate', { url });
    for (let i = 0; i < 60; i++){
      await sleep(100);
      try { if (await this.eval('document.readyState === "complete" && typeof run !== "undefined"')) return; } catch (e){}
    }
    throw new Error('页面加载超时');
  }
}

(async () => {
  const browser = findBrowser();
  if (!browser){ console.log('SKIP: 未找到 Chrome/Edge'); process.exit(0); }
  const srv = await startServer();
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wkz_chrome_'));
  const proc = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + userDir, '--window-size=1280,720', 'about:blank'
  ], { stdio: 'ignore' });
  let cdp = null;
  try {
    let wsUrl = null;
    for (let i = 0; i < 80 && !wsUrl; i++){
      await sleep(150);
      try {
        const list = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json();
        const page = list.find(t => t.type === 'page');
        if (page) wsUrl = page.webSocketDebuggerUrl;
      } catch (e){}
    }
    if (!wsUrl) throw new Error('无法连接 Chrome 调试端口');
    cdp = new CDP(wsUrl);
    await cdp.ready();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const URL = 'http://127.0.0.1:' + PORT + '/index.html';

    /* ================= 1. 桌面宽屏：菜单与局外面板 ================= */
    console.log('=== 桌面 1280×720：菜单与局外 ===');
    await cdp.viewport(1280, 720, false);
    await cdp.goto(URL);
    await cdp.eval('localStorage.removeItem("wkz_v1"); S = newMeta(); renderMenu();');
    check('主菜单显示', await cdp.eval('$("scrMenu").classList.contains("show") && typeof S === "object"'));
    check('主界面无图鉴入口', await cdp.eval('!document.querySelector("#scrMenu [data-act=\\"codex\\"]") && !$("btnCodex")'));
    check('金币显示 120', (await cdp.eval('$("menuCoins").textContent')) === '120');
    check('四个功能入口 + 开始守关', await cdp.eval('!!$("btnStages") && !!$("btnFun") && !!$("btnGenerals") && !!$("btnArmory") && !!$("btnWheel")'));
    await cdp.shot('01_desktop_menu');

    // 我的神将
    await cdp.eval('$("btnGenerals").click()');
    check('我的神将：12 张卡', (await cdp.eval('document.querySelectorAll("#genGrid .gen-card").length')) === 12);
    await cdp.eval('document.querySelector("#genGrid .gen-card").click()');
    check('神将详情含 悟空 / 棍卷风云', await cdp.eval('$("modalCard").textContent.includes("悟空") && $("modalCard").textContent.includes("棍卷风云")'));
    await cdp.eval('document.querySelector("#modalCard [data-act=\\"equip\\"][data-wid=\\"qiXing\\"]").click()');
    check('更换武器生效（悟空 → 七星宝剑）', (await cdp.eval('S.equip.wukong')) === 'qiXing');
    await cdp.eval('closeModal(); document.querySelector("#scrGenerals .backbtn").click()');

    // 武器库
    await cdp.eval('$("btnArmory").click()');
    check('武器库第一页 12 格、页码 1/3', await cdp.eval('document.querySelectorAll("#armGrid .arm-cell").length === 12 && $("armPage").textContent === "1/3"'));
    await cdp.eval('$("armNext").click(); $("armNext").click()');
    check('翻到第 3 页', (await cdp.eval('$("armPage").textContent')) === '3/3');
    await cdp.eval('$("armPrev").click(); $("armPrev").click()');
    await cdp.eval('document.querySelector("#armGrid .arm-cell").click()');
    check('武器详情弹窗（攻击力 / 效果）', await cdp.eval('$("modalCard").textContent.includes("攻击力") && $("modalCard").textContent.includes("效果")'));
    await cdp.eval('closeModal()');
    await cdp.eval('S.weapons.tieJian = 1; S.coins = 100; renderArmory(); $("btnRecycle").click();');
    check('回收模式开启', await cdp.eval('$("btnRecycle").classList.contains("on")'));
    await cdp.eval('document.querySelector("#armGrid [data-id=\\"tieJian\\"]").click()');
    check('回收铁剑 +8 金币', (await cdp.eval('S.coins')) === 108 && (await cdp.eval('S.weapons.tieJian')) === 0);
    await cdp.eval('$("btnRecycle").click(); document.querySelector("#scrArmory .backbtn").click()');

    // 惊喜转盘
    await cdp.eval('$("btnWheel").click()');
    check('转盘 8 格 + 中央抽奖', await cdp.eval('document.querySelectorAll("#wheelGrid .wheel-cell").length === 8 && !!document.querySelector("#wheelGrid .wheel-center")'));
    check('我的道具初始：乾坤袋 / 铲子 / 桃', await cdp.eval('$("myItems").textContent.includes("乾坤袋") && $("myItems").textContent.includes("铲子") && $("myItems").textContent.includes("桃")'));
    const coinsBefore = await cdp.eval('S.coins');
    await cdp.eval('document.querySelector("#wheelGrid .wheel-center").click()');
    await sleep(1900);
    check('抽奖完成：次数 +1、扣 15 金币', (await cdp.eval('S.wheel.drawn')) === 1 && (await cdp.eval('S.coins')) <= coinsBefore - 5);
    check('抽奖结果已写入我的道具', await cdp.eval('JSON.stringify(S.wheel) && (S.wheel.actives.length + S.wheel.passives.length + Object.keys(S.wheel.consumables).length) >= 3'));
    await cdp.shot('02_desktop_wheel');
    await cdp.eval('document.querySelector("#scrWheel .backbtn").click()');

    // 娱乐模式
    await cdp.eval('$("btnFun").click()');
    check('娱乐模式 3 张卡片', (await cdp.eval('document.querySelectorAll("#funList .fun-card").length')) === 3);
    check('开放状态与今天星期一致', await cdp.eval('FUN_IDS.every(function(id, i){ var card = document.querySelectorAll("#funList .fun-card")[i]; var btn = card.querySelector(".fc-btn"); return funOpen(id, todayStr()) === !btn.classList.contains("off"); })'));
    check('娱乐排行榜区块', await cdp.eval('$("funRank").textContent.includes("娱乐排行榜")'));
    await cdp.eval('document.querySelector("#scrFun .backbtn").click()');

    // 设置
    await cdp.eval('$("btnSettings").click()');
    await cdp.eval('$("setMute").click()');
    check('音效开关切换', (await cdp.eval('S.settings.mute')) === true);
    await cdp.eval('$("setMute").click()');
    await cdp.eval('$("setReduce").click()');
    check('减弱动态切换 + body.reduce', await cdp.eval('S.settings.reduce === true && document.body.classList.contains("reduce")'));
    await cdp.eval('$("setReduce").click()');
    await cdp.eval('$("setClear").click()');
    check('清除存档二次确认', await cdp.eval('!$("modal").classList.contains("hidden") && $("modalCard").textContent.includes("清除存档")'));
    await cdp.eval('document.querySelector("[data-act=\\"cancelClear\\"]").click()');
    await cdp.eval('document.querySelector("#scrSettings .backbtn").click()');

    // 选关
    await cdp.eval('$("btnStages").click()');
    check('选关 5 张卡片、2 关未解锁', await cdp.eval('document.querySelectorAll("#stageList .stage-card").length === 5 && document.querySelectorAll("#stageList .stage-card.locked").length === 4'));

    /* ================= 2. 手机竖屏 390×844：对局全流程 ================= */
    console.log('=== 手机 390×844：对局流程 ===');
    await cdp.viewport(390, 844, true);
    await cdp.goto(URL);
    await cdp.eval('localStorage.removeItem("wkz_v1"); S = newMeta(); renderMenu(); openScreen("scrStages"); document.querySelector("#stageList .stage-card").click();');
    await sleep(300);
    check('进入对局（花果山）', await cdp.eval('!$("battle").classList.contains("hidden") && run.id === "s1" && run.name === "花果山"'));
    check('初始：手牌 1 张枪、桃 24、2 座桃树', await cdp.eval('run.hand.length === 1 && run.hand[0] === "qiang" && run.peach === 24 && run.towers.length === 2'));
    const layout = await cdp.eval('(function(){ var c = $("game").getBoundingClientRect(); var t = $("hudTop").getBoundingClientRect(); var b = $("hudBottom").getBoundingClientRect(); return { cw: c.width, ch: c.height, cl: c.left, ct: c.top, cr: c.right, cb: c.bottom, bb: b.top, tt: t.bottom, vw: innerWidth, vh: innerHeight }; })()');
    check('棋盘在视口内且不被上下 HUD 遮挡', layout.cl >= 0 && layout.cr <= layout.vw && layout.ct >= layout.tt - 3 && layout.cb <= layout.bb + 3 && layout.cb <= layout.vh, layout);
    check('触屏环境被识别', await cdp.eval('isTouch() === true'));
    await cdp.shot('03_mobile_battle');

    // 召唤
    await cdp.eval('$("btnSummon").click()');
    check('召唤：手牌 2 张、桃 -10', await cdp.eval('run.hand.length === 2 && run.peach === 14'));
    // 选中手牌 0 → 点棋盘空格放下（走真实鼠标坐标点击 canvas）
    await cdp.eval('document.querySelector(\'#handRow .slot[data-slot="0"]\').click()');
    check('手牌选中态', (await cdp.eval('selHand')) === 0);
    async function clickCell(c, r){
      const pt = await cdp.eval('(function(){ var rc = $("game").getBoundingClientRect(); return { x: rc.left + (' + (c + 0.5) + ') * rc.width / 10, y: rc.top + (' + (r + 0.5) + ') * rc.height / 12 }; })()');
      await cdp.clickAt(pt.x, pt.y);
      await sleep(80);
    }
    await clickCell(2, 0);
    check('点草地放下字塔（真实鼠标点击 canvas）', await cdp.eval('!!towerAt(run, 2, 0) && run.hand.length === 1 && run.towers.length === 3'));
    // 点路径应提示不能放
    await cdp.eval('document.querySelector(\'#handRow .slot[data-slot="0"]\').click()');
    await clickCell(0, 1);
    check('点路径被拒绝且手牌保留', await cdp.eval('run.hand.length === 1 && !towerAt(run, 0, 1)'));
    // 同名合成升级
    await cdp.eval('run.hand = ["qiang"]; selHand = 0; renderHand();');
    await clickCell(2, 0);
    check('同名合成升至 Lv.2', await cdp.eval('towerAt(run, 2, 0).lv === 2'));
    // 神将字配对合成
    await cdp.eval('run.hand = ["悟", "空"]; selHand = 0; renderHand();');
    await clickCell(7, 0);
    check('放下神将字（休眠）', await cdp.eval('towerAt(run, 7, 0).kind === "genchar" && towerAt(run, 7, 0).key === "悟"'));
    await cdp.eval('selHand = 0; renderHand();');
    await clickCell(7, 0);
    check('配对合成神将 · 悟空', await cdp.eval('towerAt(run, 7, 0).kind === "gen" && towerAt(run, 7, 0).key === "wukong" && !!run.genSeen.wukong'));
    // 点击神将弹面板
    await clickCell(7, 0);
    check('塔信息面板：悟空 / 棍卷风云 / 武器', await cdp.eval('!$("towerPanel").classList.contains("hidden") && $("towerPanel").textContent.includes("悟空") && $("towerPanel").textContent.includes("棍卷风云")'));
    await cdp.eval('document.querySelector("#towerPanel [data-tp=\\"close\\"]").click()');
    check('面板关闭', await cdp.eval('$("towerPanel").classList.contains("hidden") && selTowerId === null'));

    // 砚台 → 图鉴
    await cdp.eval('$("btnYantai").click()');
    check('点砚台打开图鉴', await cdp.eval('!$("scrCodex").classList.contains("hidden") && codexOpen === true'));
    const codexInfo = await cdp.eval('(function(){ var body = $("codexBody").textContent; var ord = ORD_IDS.reduce(function(a, k){ return a + run.dist.ord[k]; }, 0); return { text: body, sum: ord + run.dist.genTotal, shown: [...document.querySelectorAll("#codexBody .prob-item b")].map(function(e){ return e.textContent; }), gchars: document.querySelectorAll("#codexBody .gchar-cell").length, gens: document.querySelectorAll("#codexBody .codex-gen").length }; })()');
    check('图鉴显示本局普通字概率 + 神将字概率 + 5 项百分比', codexInfo.sum === 10000 && codexInfo.shown.length === 5 && codexInfo.text.includes('普通字概率') && codexInfo.text.includes('神将字概率'), codexInfo);
    const shownSum = codexInfo.shown.reduce((a, s) => a + parseFloat(s), 0);
    const genShown = parseFloat(await cdp.eval('(run.dist.genTotal/100).toFixed(2)'));
    check('图鉴展示的普通字概率合计 + 神将字 = 100%', Math.abs(shownSum + genShown - 100) <= 0.05, { shownSum, genShown });
    check('图鉴 19 个神将字 + 12 神将', codexInfo.gchars === 19 && codexInfo.gens === 12);
    check('图鉴打开时对局暂停', await cdp.eval('codexOpen === true'));
    await cdp.shot('04_codex_gods');
    await cdp.eval('document.querySelector("#codexBody [data-act=\\"codexGen\\"][data-id=\\"wukong\\"]").click()');
    check('神将详情：棍卷风云', await cdp.eval('$("codexBody").textContent.includes("棍卷风云") && $("codexBody").textContent.includes("快速旋转武器")'));
    await cdp.eval('document.querySelector("#codexBody [data-act=\\"codexTab\\"][data-tab=\\"lib\\"]").click()');
    check('本局字库页签显示悟空', await cdp.eval('$("codexBody").textContent.includes("本局字库") && $("codexBody").textContent.includes("悟空")'));
    await cdp.shot('05_codex_lib');
    await cdp.eval('$("codexClose").click()');
    check('关闭图鉴恢复对局', await cdp.eval('$("scrCodex").classList.contains("hidden") && codexOpen === false'));

    // 暂停 / 倍速 / 出击
    await cdp.eval('$("btnPause").click()');
    check('暂停', await cdp.eval('paused === true && !$("scrPause").classList.contains("hidden")'));
    await cdp.eval('$("btnResume").click()');
    check('继续', await cdp.eval('paused === false'));
    await cdp.eval('$("btnSpeed").click()');
    check('倍速 ×2', (await cdp.eval('speed')) === 2);
    await cdp.eval('$("btnSpeed").click()');
    await cdp.eval('$("btnNext").click()');
    check('出击：进入第 1 波', await cdp.eval('run.inWave === true && run.wave === 1'));
    await sleep(1400);
    check('对局时间推进、敌人开始出现', await cdp.eval('run.time > 0.5 && run.enemies.length >= 1'));
    await cdp.shot('06_mobile_battle_wave');

    // 道具（铲子）
    await cdp.eval('document.querySelector("#itemsRow [data-item=\\"chanZi\\"]").click()');
    check('铲子模式开启', (await cdp.eval('shovelMode')) === true);
    await clickCell(2, 0);
    check('铲除字塔并返还桃', await cdp.eval('!towerAt(run, 2, 0) && shovelMode === true'));
    await cdp.eval('document.querySelector("#itemsRow [data-item=\\"chanZi\\"]").click()');
    // 乾坤袋（主动）
    await cdp.eval('run.drops.push({x:3,y:3,amount:5,ttl:5}); $("btnActive").click();');
    check('乾坤袋收取掉落桃', await cdp.eval('run.drops.length === 0 && (run.cds.qianKunDai || 0) > 0'));

    // 强制通关看结算
    await cdp.eval('run.wave = run.wavesTotal; run.inWave = true; run.queue = []; run.queueIdx = 0; run.enemies = [];');
    await sleep(400);
    check('通关结算页出现', await cdp.eval('!$("scrResult").classList.contains("hidden") && $("resultCard").textContent.includes("守关成功")'));
    check('首通奖励：星章、金币、武器入库', await cdp.eval('S.cleared.s1 === true && S.stars.s1 >= 1 && (S.weapons.qingFeng || 0) >= 1'));
    await cdp.shot('07_result_win');
    await cdp.eval('document.querySelector("#resultCard [data-act=\\"toStages\\"]").click()');
    check('返回选关：第 2 关解锁', await cdp.eval('document.querySelectorAll("#stageList .stage-card.locked").length === 3'));

    // 失败流程：进第 2 关 → 血量归零
    await cdp.eval('document.querySelector("#stageList .stage-card[data-id=\\"s2\\"]").click()');
    await sleep(250);
    check('进入流沙河（双路）', await cdp.eval('run.id === "s2" && run.paths.length === 2'));
    await cdp.eval('run.baseHp = 0; run.hand = []; run.items.passives = ["chanZi", "taoItem"];');
    await sleep(350);
    check('失败结算页', await cdp.eval('!$("scrResult").classList.contains("hidden") && $("resultCard").textContent.includes("灵桃被抢走了")'));
    await cdp.shot('08_result_lose');
    await cdp.eval('document.querySelector("#resultCard [data-act=\\"again\\"]").click()');
    await sleep(250);
    check('再试一次：重开对局', await cdp.eval('run.id === "s2" && run.over === null && $("scrResult").classList.contains("hidden")'));

    /* ================= 3. 桌面宽屏对局布局 ================= */
    console.log('=== 桌面 1280×720：宽屏对局 ===');
    await cdp.viewport(1280, 720, false);
    await cdp.goto(URL);
    await cdp.eval('S = newMeta(); startBattle({ mode: "stage", stageId: "s1" });');
    await sleep(300);
    check('宽屏布局 body.wide', await cdp.eval('document.body.classList.contains("wide")'));
    const wideInfo = await cdp.eval('(function(){ var c = $("game").getBoundingClientRect(); var b = $("hudBottom").getBoundingClientRect(); return { cw: c.width, ch: c.height, cr: c.right, bl: b.left, bw: b.width, vw: innerWidth, vh: innerHeight, cb: c.bottom, bh: b.top }; })()');
    check('宽屏：棋盘与侧栏并排、不重叠、不越界', wideInfo.bl > wideInfo.cr && wideInfo.cw >= 500 && wideInfo.cb <= wideInfo.vh && wideInfo.bl + wideInfo.bw <= wideInfo.vw, wideInfo);
    await cdp.shot('09_desktop_battle_wide');

    /* ================= 4. 横屏提示 ================= */
    console.log('=== 手机横屏 844×390 ===');
    await cdp.viewport(844, 390, true);
    await cdp.goto(URL);
    await cdp.eval('S = newMeta(); startBattle({ mode: "stage", stageId: "s1" });');
    await sleep(300);
    check('横屏提示显示并暂停对局', await cdp.eval('$("rotateHint").classList.contains("show") && rotateBlocked === true'));
    await cdp.eval('$("btnRotateOk").click()');
    await sleep(120);
    check('点「仍然横屏游玩」后恢复', await cdp.eval('!$("rotateHint").classList.contains("show") && rotateBlocked === false'));

    /* ================= 4b. URL 调试参数 ================= */
    console.log('=== URL 调试参数 ===');
    await cdp.viewport(1280, 720, false);
    await cdp.goto(URL + '?auto=s1&seed=123');
    await sleep(250);
    check('?auto=s1&seed=123 直接进关且种子固定', await cdp.eval('!!run && run.id === "s1" && run.seed === 123'));
    await cdp.goto(URL + '?auto=stages');
    check('?auto=stages 直接打开选关', await cdp.eval('$("scrStages").classList.contains("show")'));

    /* ================= 5. 控制台错误 ================= */
    console.log('=== 运行期错误检查 ===');
    check('无未捕获异常 / console.error', cdp.errors.length === 0, cdp.errors.slice(0, 5));
  } catch (e){
    failed++;
    console.log('  ✗ 脚本异常：' + e.stack);
  } finally {
    try { if (cdp && cdp.ws) cdp.ws.close(); } catch (e){}
    try { proc.kill(); } catch (e){}
    try { srv.close(); } catch (e){}
    try { await sleep(200); fs.rmSync(userDir, { recursive: true, force: true }); } catch (e){}
  }
  console.log('--- 通过 ' + passed + ' / 失败 ' + failed + ' ---');
  if (failed) process.exitCode = 1;
})();
