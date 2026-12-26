// 直接运行扩展脚本，所有网页、标签、时间与账号均由本地测试构造，不连接站点。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = name => fs.readFileSync(path.join(__dirname, "../extension", name), "utf8"); // 直接执行随仓库发布的脚本。
const directory = "https://wzyp.cn/merchant/my_parent/user"; // 只用来验证路由，不发起请求。
const catalog = "https://wzyp.cn/merchant/my_parent/parent_goods?agent_key=test";
const account = "测试账号";
const list = { cmd:"directoryPage", account, page:6 };
const shop = { cmd:"shop", account, shop:{ name:"测试商家", key:"/shop/sample", page:2 } };

// 推进到下一次定时回调，每一步先让异步消息与微任务执行完。
function clock() {
  let now = 0, id = 0;
  const timers = new Map();
  const globals = {
    Date:class extends Date { static now() { return now; } },
    setTimeout(fn, ms) { timers.set(++id, {fn, at:now + ms}); return id; },
    clearTimeout(key) { timers.delete(key); }
  };
  async function drive(task) {
    let done = false;
    task.then(() => {done = true;}, () => {done = true;}); // 先挂上失败回调，避免提前报告未处理拒绝。
    for (let i = 0; i < 2000; i++) {
      await new Promise(resolve => setImmediate(resolve));
      if (done) return task;
      const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0];
      assert.ok(next, "未完成的任务缺少唤醒机制");
      timers.delete(next[0]); now = next[1].at; next[1].fn();
    }
    assert.fail("恢复次数或时间超过测试上限");
  }
  return { globals, drive, now:() => now };
}

// 1 号是来源页，2 号是工作台。只有本轮新建的临时页可以被刷新或关闭。
function background() {
  const time = clock(), events = [], session = {};
  const desk = "chrome-extension://test/desk.html";
  const tabs = new Map([[1,{id:1,url:directory}],[2,{id:2,url:desk,windowId:1}]]);
  let id = 2, onMessage, onRemoved, onUpdated;
  const sim = { time, events, tabs, answer:() => null };
  const event = { addListener() {} };
  function edit(op, tabId) {
    assert.ok(tabId > 2, "不得修改来源页或工作台");
    events.push(op); // 记录实际调用，避免把等待时间误认为已经发过刷新请求。
  }
  const chrome = {
    runtime:{ id:"test", getURL:() => desk, onConnect:event, onMessage:{addListener(fn) {onMessage = fn;}} },
    storage:{session:{
      async get(key) { return key ? {[key]:session[key]} : {...session}; },
      async set(values) { Object.assign(session, values); },
      async remove(keys) { for (const key of [keys].flat()) delete session[key]; }
    }},
    tabs:{
      onRemoved:{addListener(fn) {onRemoved = fn;}}, onUpdated:{addListener(fn) {onUpdated = fn;}},
      async get(key) { if (!tabs.has(key)) throw new Error("无此标签"); return {...tabs.get(key)}; },
      async create(options) {
        edit("create", id + 1); assert.equal(options.active, false);
        const tab = {...options, id:++id, status:"complete", doc:1};
        tabs.set(id,tab); sim.created?.(tab); return {...tab};
      },
      async reload(key) {
        edit("reload", key);
        const tab = tabs.get(key);
        if (sim.reload) sim.reload(tab); else { tab.doc++; onUpdated(key,{status:"complete"}); } // 默认同地址产生新文档并报告导航。
      },
      async update(key, options) { edit("update",key); Object.assign(tabs.get(key), options); },
      async remove(key) { edit("remove",key); tabs.delete(key); onRemoved(key); }
    },
    scripting:{async executeScript({target,files,args}) {
      const tab = tabs.get(target.tabId);
      if (sim.inject) sim.inject(tab, {files,args}); // 模拟浏览器在网页脚本开始执行前直接拒绝注入。
      if (files) return [{}]; // 适配器单独测试，这里模拟浏览器的跨文档回执。
      if (!args) return [{documentId:String(tab.doc)}];
      const [cmd,arg] = args;
      events.push(cmd);
      const value = await sim.answer(cmd, arg, tab); // 仅读写本进程中的模拟表格。
      if (value === "lost") return []; // 导航时浏览器可能不返回脚本结果。
      if (value instanceof Error) return [{documentId:String(tab.doc),result:{ok:false,error:value.message}}];
      if (cmd === "enter") tab.url = catalog;
      return [{result:{ok:true,value:value ?? (cmd === "account" ? account : "已完成")}}];
    }}
  };
  const ctx = vm.createContext({chrome, crypto, URL, ...time.globals, importScripts() {}});
  vm.runInContext(source("background.js"),ctx);
  ctx.notify = message => sim.notify?.(message);
  vm.runInContext('sourceToDesk.set(1,2); deskToSource.set(2,1); desks.set(2,{postMessage:notify})',ctx);
  sim.request = message => new Promise(resolve => onMessage(message,{id:"test",frameId:0,tab:{id:2},url:desk},resolve));
  sim.read = data => ctx.readGoods(2,data);
  sim.cancel = () => ctx.closeReader(2);
  sim.count = name => events.filter(value => value === name).length;
  sim.run = data => time.drive(sim.read(data));
  sim.chrome = chrome;
  return sim;
}

// 构造有明确总数的空名单，并允许测试在其上覆盖加载层或错误提示。
function adapter(time = clock()) {
  const page = {account, notices:[], loading:false, time}; // 可在等待期间改变网络、顶栏或加载状态。
  const visible = {isConnected:true, getClientRects:() => [1], closest:() => null, querySelector:() => null};
  const table = {
    ...visible, rows:[{cells:["货源商昵称","操作"].map(textContent => ({tagName:"TH",textContent}))}], tBodies:[],
    querySelectorAll(selector) {
      if (selector.includes(".arco-spin-loading") && page.loading) return [visible];
      if (selector.includes(".arco-empty") && !table.tBodies.length) return [visible];
      if (selector === ".arco-pagination-total") return [{...visible,textContent:table.tBodies.length ? "共 1 条" : "共 0 条"}];
      return [];
    }
  };
  const observers = new Set(); // 用虚拟 DOM 变化模拟短暂出现后自动消失的提示。
  const document = { documentElement:{}, querySelectorAll(selector) {
    if (selector === ".index_headerShopName") return page.account ? [{...visible,textContent:page.account}] : [];
    if (selector.includes(".arco-message-error")) return page.notices.map(node => ({...visible,...node}));
    if (selector === "table.arco-table-element") return [table];
    if (selector === "table.arco-table-element tbody tr") return table.tBodies.flatMap(body => body.rows);
    return [];
  }};
  const ctx = vm.createContext({ ...time.globals, document, URL, location:new URL(directory),
    MutationObserver:class {
      constructor(callback) { this.callback=callback; }
      observe() { observers.add(this.callback); }
      disconnect() { observers.delete(this.callback); }
      takeRecords() { return []; }
    },
    getComputedStyle:() => ({visibility:"visible"})
  });
  vm.runInContext(source("adapter.js"),ctx);
  page.read = () => time.drive(ctx.GoodsAdapter.run("directoryPage",{page:1,account,reader:true}));
  page.owner = () => time.drive(ctx.GoodsAdapter.run("account",{}));
  page.run = (cmd,arg) => ctx.GoodsAdapter.run(cmd,arg); // 将模拟 DOM 接到真实的后台流程。
  page.document = document; // 可模拟浏览器或平台的错误标题。
  page.changed = () => { for (const callback of [...observers]) callback([]); }; // 唤醒本轮仍在工作的观察器。
  page.watching = () => observers.size; // 结束后不应遗留后台观察器。
  page.paint = name => {
    const row = {...visible}; // 每次绘制创建一个新节点，未绘制时保留同一个旧行。
    const link = {...visible,innerText:name,getAttribute:()=>"/shop/simulated"};
    const button = {...visible,textContent:"查看商品（0）"};
    row.cells = [link,button].map(node => ({...visible,closest:()=>row,querySelectorAll:()=>[node]}));
    table.tBodies=[{rows:[row]}];
  };
  return page;
}

// 让真实控制器与后台按扩展消息协议交互。缓存用内存快照替代，方便检查每一项写入。
async function workbench() {
  const sim = background(), states = [], saved = [];
  let snapshot = null;
  const cache = {
    async load() { return structuredClone(snapshot); },
    async begin(name,run,shops,started,directory) { snapshot = structuredClone({run,shops,started,directory}); },
    async appendDirectoryPage(name,run,shops,directory) {
      snapshot.shops.push(...structuredClone(shops)); snapshot.directory = structuredClone(directory);
    },
    async saveShop(name,run,record) {
      const index = snapshot.shops.findIndex(item => item.key === record.key);
      assert.ok(index >= 0); saved.push(record); snapshot.shops[index] = structuredClone(record);
      return record;
    }
  };
  const connect = () => ({onMessage:{addListener(fn) {sim.notify = fn;}},onDisconnect:{addListener() {}}});
  const ctx = vm.createContext({
    ...cache, ...sim.time.globals, crypto, URL, window:{addEventListener() {}}, document:{addEventListener() {}},
    navigator:{locks:{async request(name,options,run) { await Promise.resolve(); return run({name}); }}},
    chrome:{runtime:{connect,sendMessage:sim.request}}
  });
  // 用上面的缓存接口代替模块导入，保留完整的扫描、续读、校验和状态发布逻辑。
  vm.runInContext(source("controller.js").replace(/^import .*cache\.js.*$/m,"").replace(/^export /gm,""),ctx);
  await ctx.init(state => states.push(structuredClone(state)));
  await ctx.execute("enable");
  sim.scan = cmd => sim.time.drive(ctx.execute(cmd));
  sim.states = states; sim.saved = saved;
  return sim;
}

const network = () => new Error("读取页网络请求失败。"); // 只用于测试后台消息，不发送真实请求。
const first = {...list,page:1}; // 模拟 DOM 只有一页空名单。

function localTable() {
  const sim = background(), page = adapter(sim.time); // 适配器与后台共用同一个虚拟时钟。
  sim.answer = async (cmd,arg,tab) => {
    if (tab.id === 1) return account; // 用户的原始标签永远只读账号。
    try { return await page.run(cmd,arg); } // 真的调用页面判断、翻页和稳定性检查。
    catch (error) { return new Error(error.message); } // 用主进程的错误对象模拟浏览器跨文档消息。
  };
  const refreshed = [];
  sim.reload = tab => {
    refreshed.push(sim.time.now()); // 记录刷新发生的实际模拟时间，不能只检查是否出现了计时器。
    tab.doc++; page.loading = false; page.notices = []; // 新文档有明确的空表和总数。
  };
  return {sim,page,refreshed};
}

test("网络通知出现后至少等八秒，不能先收下通知下面的空名单", async () => {
  const {sim,page,refreshed} = localTable();
  page.notices = [{textContent:"网络请求失败"}]; // 通知先消失，表格仍是未能确认的空态。
  sim.time.globals.setTimeout(() => {page.notices=[];},1200);
  assert.equal((await sim.run(first)).declared,0);
  assert.deepEqual(refreshed,[8000]); assert.equal(sim.count("create"),1);
});

test("网络通知一直显示到八秒复查时，也应刷新一次后重新核实表格", async () => {
  const {sim,page,refreshed} = localTable(); // 这一组不主动清除报错，直到真正刷新才恢复。
  page.notices = [{textContent:"网络请求失败"}];
  assert.equal((await sim.run(first)).declared,0);
  assert.deepEqual(refreshed,[8000]); assert.equal(page.watching(),0);
});

test("短暂转圈与等待中自行恢复都不刷新，持续转圈只刷新一次", async () => {
  for (const finish of [700,5000,Infinity]) {
    const {sim,page,refreshed} = localTable();
    page.loading = true;
    if (Number.isFinite(finish)) sim.time.globals.setTimeout(() => {page.loading=false;},finish);
    assert.equal((await sim.run(first)).declared,0);
    if (finish < Infinity) assert.deepEqual(refreshed,[]);
    else { assert.equal(refreshed.length,1); assert.ok(refreshed[0] >= 10000 && refreshed[0] < 10300); }
  }
});

test("名单和商家原表只重载当前临时页，商品表不重复点击查看商品", async () => {
  for (const task of [list,shop]) {
    const sim = background(), kind = task === list ? "directoryPage" : "catalog";
    sim.answer = (cmd,arg,tab) => {
      if (cmd === "verification") return false; // 首次等待结束时仍未恢复。
      if (cmd !== kind) return;
      if (!arg.rechecking) return network();
      assert.equal(tab.doc,2); // 只有新文档才允许重读，不能采信刷新之前的残留内容。
      assert.equal(tab.url, task === list ? directory : catalog);
      if (task === list) assert.equal(arg.page,list.page);
    };
    assert.equal(await sim.run(task),"已完成");
    assert.equal(sim.count("reload"),1); assert.equal(sim.count("update"),0);
    assert.equal(sim.count("create"),1); assert.equal(sim.count("enter"),task === shop ? 1 : 0);
  }
});

test("等待期间停止、手动刷新、关页或离开当前商品表都不再刷新", async () => {
  for (const event of ["stop","manual","close","leave"]) {
    const sim = background();
    sim.answer = (cmd,arg,tab) => {
      if (cmd === "verification") return false;
      if (cmd !== "catalog") return;
      sim.time.globals.setTimeout(() => {
        if (event === "stop") void sim.cancel();
        if (event === "manual") tab.doc++;
        if (event === "close") void sim.chrome.tabs.remove(tab.id);
        if (event === "leave") tab.url = directory;
      },500);
      return network();
    };
    await assert.rejects(sim.run(shop),/已停止/);
    if (["stop","close"].includes(event)) assert.equal(sim.time.now(),500); // 取消无需等待倒计时。
    assert.equal(sim.count("reload"),0); assert.equal(sim.count("create"),1);
  }
});

test("限流、拦截、登录失效和账号变化优先于网络错误，零刷新", async () => {
  for (const notice of ["网络错误，请求过于频繁","访问被拦截","HTTP 429","403 Forbidden","请重新登录"]) {
    const {sim,page,refreshed} = localTable();
    page.notices = [{textContent:notice}];
    await assert.rejects(sim.run(first),/访问受限|登录已失效/);
    assert.equal(sim.time.now(),0); assert.deepEqual(refreshed,[]);
  }
  for (const event of ["rate","account","title"]) {
    const {sim,page,refreshed} = localTable();
    page.notices = [{textContent:"网络请求失败"}];
    sim.time.globals.setTimeout(() => {
      if (event === "rate") page.notices.push({textContent:"请勿频繁操作"});
      if (event === "account") page.account = "其他账号";
      if (event === "title") page.document.title = "429 Too Many Requests";
    },3000);
    await assert.rejects(sim.run(first),/访问受限|账号无法确认/);
    assert.deepEqual(refreshed,[]);
  }
});

test("隐藏通知、商品标题和原始标签不能触发自动刷新", async () => {
  const page = adapter();
  page.notices = [{textContent:"网络请求失败",closest:() => ({})},{textContent:"访问被拦截",isConnected:false}];
  assert.equal((await page.read()).declared,0);
  page.notices = [{textContent:"网络请求失败"}];
  assert.equal(await page.owner(),account); // 绑定时可核对原账号，读取前另做保护。
  await assert.rejects(page.run("account",{sourceCheck:true}),/本轮已停止/);
});

test("人工验证、浏览器原生错误页、普通列表不完整都不自动重放", async () => {
  for (const reason of ["平台要求真人验证","Frame with ID 0 is showing error page","第 6 页没有出现可核对的完整列表"]) {
    const sim = background();
    sim.answer = cmd => cmd === "directoryPage" ? new Error(reason) : null;
    await assert.rejects(sim.run(list),/真人验证|浏览器显示错误页|第 6 页/);
    assert.equal(sim.count("reload"),0); assert.equal(sim.count("create"),1);
  }
});

test("等待结束后复检已恢复，直接继续原商家，不重复刷新或进入", async () => {
  const sim = background();
  sim.answer = (cmd,arg) => {
    if (cmd === "verification") return true;
    if (cmd === "catalog" && !arg.rechecking) return network();
  };
  assert.equal(await sim.run(shop),"已完成");
  assert.equal(sim.time.now(),8000); assert.equal(sim.count("reload"),0);
  assert.equal(sim.count("enter"),1);
});

test("新商家等候异常处理，刷新后再失败就停止，不重建标签", async () => {
  const sim = background();
  sim.answer = cmd => cmd === "catalog" ? network() : null;
  const pending = sim.read(shop);
  const next = new Promise(resolve => sim.time.globals.setTimeout(() => resolve(sim.read(list)),1000));
  const answers = await sim.time.drive(Promise.allSettled([pending,next]));
  assert.ok(answers.every(a => a.status === "rejected" && /本轮已停止/.test(a.reason.message)));
  assert.equal(sim.count("reload"),1); assert.equal(sim.count("create"),1);
  assert.equal(sim.count("directoryPage"),0); assert.equal(sim.count("enter"),1);
});

test("不同临时页共享一分钟一次的自动刷新额度", async () => {
  const sim = background();
  sim.answer = (cmd,arg) => ["catalog","directoryPage"].includes(cmd) && !arg.rechecking ? network() : null;
  assert.equal(await sim.run(shop),"已完成");
  await assert.rejects(sim.run(list),/本轮已停止/);
  assert.equal(sim.count("reload"),1);
});

// 同时跑真实控制器和后台，九页各有两家虚构商家，第二家同时到达故障点。
async function concurrentScan(fault) {
  const sim = await workbench(), arrived = new Set(), visits = [];
  let begin, resumed = false;
  const all = new Promise(resolve => {begin = resolve;}); // 第一批已经保存时，第二批必须真正并发才能通过。
  sim.answer = async (cmd,arg,tab) => {
    if (cmd === "directoryPage") {
      const page = arg.page;
      const shops = [1,2].map(i => ({page,key:"/shop/fixture"+page+"_"+i,name:"模拟"+page+"_"+i,expected:1}));
      return {account,page,total:9,declared:18,shops};
    }
    if (cmd === "enter") { tab.item = arg.shop; visits.push(tab.item.key); }
    if (cmd === "verification") return false; // 模拟等待结束时仍需要刷新才可恢复。
    if (cmd !== "catalog") return;
    const {key,page} = tab.item;
    if (!resumed && key.endsWith("_2")) {
      arrived.add(page); if (arrived.size === 9) begin();
      await all; // 使同一时刻的故障真实竞争同一个刷新额度。
      if (!arg.rechecking) {
        if (fault === "multi" && [2,6].includes(page)) return network();
        if (fault === "limited" && page === 4) return new Error("平台提示访问受限，本轮已停止。");
        if (fault === "slow") return new Error("读取页表格持续转圈。");
        if (fault === "single" && page === 6) return network();
      }
    }
    return {products:[{id:key.replace("/shop/","/item/"),name:"示例"}],observed:1,omitted:0};
  };
  await sim.scan("start");
  assert.equal(arrived.size,9); assert.equal(sim.tabs.size,2); // 已释放所有临时页。
  const firstPass = sim.states.at(-1);
  const complete = new Set(sim.saved.filter(s=>s.complete).map(s=>s.key));
  assert.ok(complete.size>=9); // 每页已读完的第一家不会因中断丢失。
  if (fault === "single" || fault === "none") {
    assert.equal(complete.size,18); assert.equal(visits.length,18);
  } else {
    assert.match(firstPass.status,/已停止/); assert.ok(complete.size<18);
    resumed = true; visits.length = 0; // 模拟用户等待官网恢复后手动点继续。
    await sim.scan("resume");
    assert.equal(visits.length,18-complete.size);
    assert.ok(visits.every(key=>!complete.has(key))); // 已保存商家不再打开，未完成的才补读。
    assert.equal(sim.count("directoryPage"),9); assert.equal(sim.tabs.size,2);
  }
  assert.equal(sim.states.at(-1).suppliers.filter(s=>s.complete).length,18);
  assert.equal(sim.saved.filter(s=>s.complete).length,18);
  return sim;
}

test("九页正常并发时没有额外刷新和等待，单页故障仅处理一次", async () => {
  const normal = await concurrentScan("none");
  assert.equal(normal.time.now(),0); assert.equal(normal.count("reload"),0);
  const one = await concurrentScan("single");
  assert.equal(one.time.now(),8000); assert.equal(one.count("reload"),1);
});

test("多页同时报网络错误或任一页提示受限时不刷新，手动续读仅补缺项", async () => {
  for (const fault of ["multi","limited"]) {
    const sim = await concurrentScan(fault);
    assert.equal(sim.count("reload"),0); assert.equal(sim.time.now(),0);
  }
});

test("九页都长时间转圈时不能九页一起刷新", async () => {
  const sim = await concurrentScan("slow");
  assert.ok(sim.count("reload")<=1); // 多个临时页共享同一上限。
});

test("等待期间出现过拦截提示，即使八秒前已消失也停止", async () => {
  const {sim,page,refreshed} = localTable();
  page.notices = [{textContent:"网络请求失败"}];
  sim.time.globals.setTimeout(() => {page.notices=[{textContent:"操作频繁"}]; page.changed();},2100);
  sim.time.globals.setTimeout(() => {page.notices=[]; page.changed();},3600);
  await assert.rejects(sim.run(first),/访问受限/);
  assert.deepEqual(refreshed,[]); assert.equal(page.watching(),0);
});

test("网络报错后旧行不能当作恢复，已换成新行则不重复刷新", async () => {
  for (const recovered of [false,true]) {
    const {sim,page,refreshed} = localTable();
    page.paint("原来显示的行");
    page.notices = [{textContent:"网络请求失败"}];
    sim.time.globals.setTimeout(() => {
      page.notices=[];
      if (recovered) page.paint("自行恢复的行");
      page.changed();
    },1400);
    const reload = sim.reload;
    sim.reload = tab => { reload(tab); page.paint("刷新后的行"); };
    const result = await sim.run(first);
    assert.equal(result.shops[0].name,recovered ? "自行恢复的行" : "刷新后的行");
    assert.equal(refreshed.length,recovered ? 0 : 1); assert.equal(page.watching(),0);
  }
});

test("刷新后正常加载超过两秒仍允许完成，不再走第二次刷新", async () => {
  const {sim,page,refreshed} = localTable();
  page.loading = true;
  const reload = sim.reload;
  sim.reload = tab => {
    reload(tab); page.loading = true; // 模拟新文档的第一次绘制耗时四秒。
    sim.time.globals.setTimeout(() => {page.loading=false;},4000);
  };
  assert.equal((await sim.run(first)).declared,0);
  assert.equal(refreshed.length,1); assert.ok(sim.time.now() >= 14000);
});

test("刷新后仍缺行时停止，不把检查登录的建议当作普通缺项继续发请求", async () => {
  const sim = background();
  sim.answer = (cmd,arg) => {
    if (cmd === "directoryPage") return !arg.rechecking ? network() : new Error("第 6 页没有出现可核对的完整列表，请检查登录或重试。");
  };
  await assert.rejects(sim.run(list),/本轮已停止/);
  assert.equal(sim.count("reload"),1); assert.equal(sim.count("create"),1);
});

test("临时页在等待期间显示原生错误或改变归属，不刷新或另开页面", async () => {
  for (const fault of ["owner","frame"]) {
    const sim = background();
    sim.inject = tab => {
      if (tab.id > 2 && fault === "frame" && sim.time.now() >= 4000) throw new Error("Frame with ID 0 is showing error page");
    };
    sim.answer = (cmd,arg,tab) => {
      if (cmd !== "catalog") return;
      if (fault === "owner") sim.time.globals.setTimeout(() => {tab.openerTabId=100;},500);
      return network();
    };
    await assert.rejects(sim.run(shop),/已停止/);
    assert.equal(sim.count("reload"),0); assert.equal(sim.count("create"),1);
    if (fault === "owner") assert.equal(sim.count("verification"),0); // 归属改变后不再向该标签发送复查。
  }
});
