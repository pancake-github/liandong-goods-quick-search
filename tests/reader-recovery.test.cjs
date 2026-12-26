// 直接运行扩展脚本，所有网页、标签、时间与账号均由本地测试构造，不连接站点。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = name => fs.readFileSync(path.join(__dirname, "../extension", name), "utf8");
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
  const time = clock(), events = [], retries = [], session = {};
  const desk = "chrome-extension://test/desk.html";
  const tabs = new Map([[1,{id:1,url:directory}],[2,{id:2,url:desk,windowId:1}]]);
  let id = 2, onMessage, onRemoved, onUpdated;
  const sim = { time, events, retries, tabs, busy:{}, answer:() => null };
  const event = { addListener() {} };
  function edit(op, tabId) {
    assert.ok(tabId > 2, "不得修改来源页或工作台");
    if (sim.busy[op] > 0) {
      sim.busy[op]--;
      throw new Error("Tabs cannot be edited right now (user may be dragging a tab).");
    }
    events.push(op);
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
      const pulse = (tabId=tab.id, readId=arg.readId) => onMessage({type:"goods-read-progress",readId},
        {id:"test",frameId:0,tab:{id:tabId},url:tab.url}, () => {});
      const value = await sim.answer(cmd, arg, tab, pulse);
      if (value === "lost") return []; // 导航时浏览器可能不返回脚本结果。
      if (value instanceof Error) return [{result:{ok:false,error:value.message}}];
      if (cmd === "enter") tab.url = catalog;
      if (cmd === "returnList") {
        if (value === true) tab.url = directory; // 站内成功返回后只改地址，不替换整页文档。
        return [{result:{ok:true,value:value === true}}];
      }
      return [{result:{ok:true,value:value ?? (cmd === "account" ? account : "已完成")}}];
    }}
  };
  const ctx = vm.createContext({chrome, crypto, URL, ...time.globals, importScripts() {}});
  vm.runInContext(source("background.js"),ctx);
  ctx.notify = message => { retries.push(message); sim.notify?.(message); };
  vm.runInContext('sourceToDesk.set(1,2); deskToSource.set(2,1); desks.set(2,{postMessage:notify})',ctx);
  sim.request = message => new Promise(resolve => onMessage(message,{id:"test",frameId:0,tab:{id:2},url:desk},resolve));
  sim.read = data => ctx.readGoods(2,data);
  sim.cancel = () => ctx.closeReader(2);
  sim.count = name => events.filter(value => value === name).length;
  sim.run = data => time.drive(sim.read(data));
  sim.chrome = chrome;
  sim.updated = (tab, status) => onUpdated(tab.id,{status}); // 让测试选择真实导航事件的触发时刻。
  return sim;
}

test("名单第 6 页丢失回执，只刷新临时页，旧文档未替换时不读旧行", async () => {
  const sim = background();
  sim.answer = (cmd,arg,tab) => {
    if (cmd !== "directoryPage") return;
    assert.equal(arg.page,6);
    if (sim.count(cmd) === 1) return "lost";
    assert.equal(tab.doc,2);
  };
  sim.reload = tab => sim.time.globals.setTimeout(() => tab.doc++, 500); // 旧表仍短暂停留。
  assert.equal(await sim.run(list),"已完成");
  assert.equal(sim.count("reload"),1);
  assert.equal(sim.count("directoryPage"),2);
  assert.equal(sim.retries.length,1);
});

test("商品表第一次网络错误直接刷新原表，第二次失败重新从商家名单进入", async () => {
  const sim = background();
  sim.answer = (cmd,arg,tab) => {
    if (cmd !== "catalog") return;
    assert.equal(arg.url,catalog); assert.equal(tab.url,catalog);
    if (sim.count(cmd) < 3) return new Error("读取页网络请求失败。");
  };
  assert.equal(await sim.run(shop),"已完成");
  assert.equal(sim.count("reload"),1); assert.equal(sim.count("create"),2);
  assert.equal(sim.count("enter"),2); assert.equal(sim.count("catalog"),3);
  assert.equal(sim.tabs.size,3); // 最多保留一个本通道的私有页。
});

test("持续故障最多重读两次，最终保留缺项并回收专用页", async () => {
  const sim = background();
  sim.answer = cmd => cmd === "directoryPage" ? new Error("读取页表格持续加载超过 10 秒。") : null;
  await assert.rejects(sim.run(list),/持续加载/);
  assert.equal(sim.count("directoryPage"),3); assert.equal(sim.tabs.size,2);
  assert.deepEqual(sim.retries.map(item => item.attempt),[1,2]);
});

test("浏览器拖动标签时，延迟重试创建、刷新、切换与关闭，不重复读取成功项", async () => {
  const sim = background();
  sim.busy = {create:2, reload:2, update:1, remove:2};
  sim.answer = cmd => cmd === "catalog" && sim.count(cmd) === 1 ? "lost" : null;
  await sim.run(shop); await sim.run(shop); await sim.time.drive(sim.cancel());
  for (const op of ["create","reload","update","remove"]) assert.equal(sim.count(op),1);
  assert.equal(sim.retries.length,1); assert.equal(sim.tabs.size,2);
});

test("首屏导航卡住时在新页恢复，不重复使用半载入的文档", async () => {
  const sim = background();
  sim.created = tab => { if (tab.id === 3) tab.status = "loading"; };
  await sim.run(list);
  assert.equal(sim.count("create"),2); assert.equal(sim.count("directoryPage"),1);
});

test("无进度脚本有时限，其他标签或旧调用的进度不会续期", async () => {
  const sim = background();
  sim.answer = (cmd,arg,tab,pulse) => {
    if (cmd !== "catalog" || sim.count(cmd) > 1) return;
    sim.time.globals.setTimeout(() => {pulse(1);pulse(tab.id,"过期");},18000);
    return new Promise(() => {}); // 模拟渲染进程无响应。
  };
  await sim.run(shop);
  assert.ok(sim.time.now() >= 21000 && sim.time.now() < 24000);
  assert.equal(sim.count("create"),2);
});

test("连续有有效分页进度时允许长耗时整店读取", async () => {
  const sim = background();
  sim.answer = (cmd,arg,tab,pulse) => {
    if (cmd !== "catalog") return;
    for (const ms of [14000,28000,42000]) sim.time.globals.setTimeout(() => pulse(), ms);
    return new Promise(resolve => sim.time.globals.setTimeout(() => resolve("整店完整"),55000));
  };
  assert.equal(await sim.run(shop),"整店完整");
  assert.equal(sim.retries.length,0);
});

test("真人验证、限流和登录变更不重读", async () => {
  for (const reason of ["平台要求真人验证","平台提示请求过于频繁，请稍后再继续读取。","登录已失效","绑定账号已改变","官方页面已跳转，请检查链动小铺登录状态。"]) {
    const sim = background();
    sim.answer = cmd => cmd === "directoryPage" ? new Error(reason) : null;
    await assert.rejects(sim.run(list),error => error.message === reason);
    assert.equal(sim.retries.length,0); assert.equal(sim.tabs.size,2);
  }
});

test("等待无响应脚本期间主动停止，立即结束并回收", async () => {
  const sim = background();
  sim.answer = cmd => {
    if (cmd !== "catalog") return;
    sim.time.globals.setTimeout(() => sim.cancel(),400);
    return new Promise(() => {});
  };
  await assert.rejects(sim.run(shop),/已停止/);
  assert.equal(sim.time.now(),400); assert.equal(sim.tabs.size,2); assert.equal(sim.retries.length,0);
});

test("退避期间出现验证或切换账号，禁止重新加载原页", async () => {
  for (const reason of ["平台要求真人验证","绑定账号已改变，请重新绑定后更新。","平台提示请求过于频繁，请稍后再继续读取。"]) {
    const sim = background();
    sim.answer = cmd => {
      if (cmd === "directoryPage") return new Error("读取页网络请求失败。");
      if (cmd === "verification") return new Error(reason);
    };
    await assert.rejects(sim.run(list),error => error.message === reason);
    assert.equal(sim.count("reload"),0); assert.equal(sim.count("create"),1);
  }
});

test("重读等待期间用户手动关闭临时页，不重新打开", async () => {
  const sim = background();
  sim.answer = (cmd,arg,tab) => {
    if (cmd !== "catalog") return;
    sim.time.globals.setTimeout(() => sim.chrome.tabs.remove(tab.id),200);
    return "lost";
  };
  await assert.rejects(sim.run(shop),/已停止/);
  assert.equal(sim.time.now(),200); assert.equal(sim.count("create"),1); assert.equal(sim.count("reload"),0);
});

test("交付前来源刷新或失去响应，保留原页且不重读商家", async () => {
  for (const answer of ["lost",new Promise(() => {})]) {
    const sim = background();
    sim.answer = cmd => cmd === "account" && sim.count("account") > 1 ? answer : null;
    await assert.rejects(sim.run(shop),/官方页面已刷新|来源页长时间没有响应/);
    assert.equal(sim.count("catalog"),1); assert.equal(sim.retries.length,0);
    assert.equal(sim.tabs.size,2);
  }
});

test("标签持续被占用时有限退出，提示可继续读取", async () => {
  const sim = background(); sim.busy.create = 100;
  await assert.rejects(sim.run(shop),/暂时无法操作标签页/);
  assert.equal(sim.busy.create,94); assert.equal(sim.tabs.size,2);
});

test("关闭时标签暂时不可编辑，恢复后先释放旧文档再启动新任务", async () => {
  const sim = background();
  await sim.run(shop);
  sim.busy.remove = 6; // 覆盖一次完整重试窗口。
  await sim.time.drive(sim.cancel());
  assert.equal(sim.tabs.size,3);
  await sim.run(shop);
  assert.equal(sim.count("remove"),1); assert.equal(sim.count("create"),2);
  await sim.time.drive(sim.cancel()); assert.equal(sim.tabs.size,2);
});

test("读取完成时发现账号变化，不把刚采集的内容交给另一个账号", async () => {
  const sim = background();
  sim.answer = cmd => cmd === "account" && sim.count(cmd) > 1 ? "另一个测试账号" : null;
  await assert.rejects(sim.run(shop),/账号已变化/);
  assert.equal(sim.count("catalog"),1); assert.equal(sim.retries.length,0); assert.equal(sim.tabs.size,2);
});

// 构造有明确总数的空名单，并允许测试在其上覆盖加载层或错误提示。
function adapter() {
  const time = clock(), messages = [], page = {account, notices:[], loading:false, time, messages};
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
  const document = { querySelectorAll(selector) {
    if (selector === ".index_headerShopName") return page.account ? [{...visible,textContent:page.account}] : [];
    if (selector.includes(".arco-message-error")) return page.notices.map(node => ({...visible,...node}));
    if (selector === "table.arco-table-element") return [table];
    return [];
  }};
  const ctx = vm.createContext({ ...time.globals, document, URL, location:new URL(directory),
    chrome:{runtime:{async sendMessage(message) { messages.push(message); }}},
    MutationObserver:class { observe() {} disconnect() {} takeRecords() {return [];} },
    getComputedStyle:() => ({visibility:"visible"})
  });
  vm.runInContext(source("adapter.js"),ctx);
  page.read = () => time.drive(ctx.GoodsAdapter.run("directoryPage",{page:1,account,readId:"test"}));
  page.owner = () => time.drive(ctx.GoodsAdapter.run("account",{}));
  page.enterAndRead = async () => {
    const origin = {url:directory, key:"list", index:0, sameDocument:true}; // 只模拟这个临时文档自己的名单位置。
    ctx.navigation = {
      currentEntry:origin,
      traverseTo(key) {
        assert.equal(key,origin.key);
        ctx.location.href = directory;
        return {committed:Promise.resolve(origin),finished:Promise.resolve()};
      }
    };
    const link = {...visible,innerText:shop.shop.name,getAttribute:() => shop.shop.key};
    const action = {...visible,textContent:"查看商品（0）",matches:() => false,click() {
      ctx.location.href = catalog;
      ctx.navigation.currentEntry = {key:"catalog",index:1};
    }};
    const cells = [link,action].map(node => ({...visible,querySelectorAll:() => [node]}));
    table.tBodies = [{rows:[{...visible,cells}]}];
    await time.drive(ctx.GoodsAdapter.run("enter",{account,readId:"enter",shop:{...shop.shop,page:1}}));
    table.tBodies = []; // 进入同一文档的空商品表。
    table.rows[0].cells = ["商品信息","我的成本价","状态/库存","联系方式","对接状态","操作"].map(textContent => ({tagName:"TH",textContent}));
    ctx.GoodsScope = {inspect() {}};
    await time.drive(ctx.GoodsAdapter.run("catalog",{account,url:catalog,readId:"catalog"}));
    return origin;
  };
  page.back = () => time.drive(ctx.GoodsAdapter.run("returnList",{account,readId:"back",url:catalog}));
  return page;
}

test("加载中出现网络错误立即拒收，不把加载层下面的空态当成完整名单", async () => {
  const page = adapter(); page.loading = true;
  page.time.globals.setTimeout(() => {page.notices = [{textContent:"网络请求失败"}];}, 520);
  await assert.rejects(page.read(),/网络请求失败/);
  assert.ok(page.time.now() < 1000); assert.equal(page.messages.length,1);
});

test("转圈超过十秒触发恢复，正常加载成功后确认零条和页面进度", async () => {
  const page = adapter(); page.loading = true;
  await assert.rejects(page.read(),/持续加载/);
  assert.ok(page.time.now() >= 10000 && page.time.now() < 10500);
  page.time.globals.setTimeout(() => {page.loading = false;}, 2000);
  assert.equal((await page.read()).shops.length,0);
  assert.equal(page.messages.length,3); // 首次只有顶栏，第二次顶栏和完整表格各有一次进度。
});

test("表内文字、不可见提示及用户的来源页不会触发网络恢复", async () => {
  const page = adapter();
  page.notices = [{textContent:"网络错误",closest:() => ({})},{textContent:"请求超时",isConnected:false}];
  assert.equal((await page.read()).declared,0);
  page.notices = [{textContent:"网络请求失败"}]; assert.equal(await page.owner(),account);
});

test("网络提示不能覆盖限流、登录失效或账号不一致", async () => {
  const page = adapter(); page.notices = [{textContent:"网络请求失败"},{textContent:"请求太频繁"}];
  await assert.rejects(page.read(),/频繁/);
  page.notices.push({textContent:"请重新登录"}); await assert.rejects(page.read(),/登录已失效/);
  page.account = "另一个测试账号"; await assert.rejects(page.read(),/账号已改变/);
});

test("后台顶栏未载入和来源账号缺失分别处理", async () => {
  const page = adapter(); page.account = "";
  await assert.rejects(page.read(),/读取页店铺顶栏加载超时/);
  await assert.rejects(page.owner(),/读取不到当前登录店铺/);
});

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

test("九页并发，单店故障不阻塞其他页，恢复后每家只提交一次", async () => {
  const sim = await workbench();
  sim.answer = (cmd,arg,tab) => {
    if (cmd === "directoryPage") {
      const page = arg.page;
      return {account,page,total:9,declared:9,shops:[{key:"/shop/test"+page,name:"样例"+page,page}]};
    }
    if (cmd === "enter") tab.page = arg.shop.page;
    if (cmd === "catalog") {
      if (tab.page === 2 && tab.doc === 1) return new Error("读取页网络请求失败。");
      return {products:[],omitted:0,observed:0};
    }
  };
  await sim.scan("start");
  assert.equal(sim.saved.length,9); assert.equal(new Set(sim.saved.map(item => item.key)).size,9);
  assert.equal(sim.saved.at(-1).page,2); // 故障页退避期间其他页已先写入。
  assert.ok(sim.states.some(s => s.status.includes("网络请求失败，正在自动重读第 2 页") && s.suppliers.some(item => item.complete)));
  assert.match(sim.states.at(-1).status,/自动重读 1 次，恢复 1 项/);
  assert.equal(sim.tabs.size,2);
});

test("名单一页持续失败后保留已完成商家，继续读取只补缺页", async () => {
  const sim = await workbench();
  let fail = true;
  sim.answer = (cmd,arg) => {
    if (cmd === "directoryPage") {
      const page = arg.page;
      if (page === 2 && fail) return "lost";
      return {account,page,total:3,declared:3,shops:[{key:"/shop/test"+page,name:"样例"+page,page}]};
    }
    if (cmd === "catalog") return {products:[],omitted:0,observed:0};
  };
  await sim.scan("start");
  assert.equal(sim.states.at(-1).directoryComplete,false);
  assert.match(sim.states.at(-1).status,/名单第 2 页未确认/);
  assert.deepEqual(sim.saved.map(item => item.page),[1,3]);
  fail = false;
  await sim.scan("resume");
  assert.deepEqual(sim.saved.map(item => item.page),[1,3,2]);
  assert.equal(sim.states.at(-1).directoryComplete,true); assert.equal(sim.tabs.size,2);
});

test("同页第一家持续失败，不跳过后一家，续读时仅重试失败商家", async () => {
  const sim = await workbench();
  let fail = true;
  sim.answer = (cmd,arg,tab) => {
    if (cmd === "directoryPage") {
      const shops = [1,2].map(i => ({key:"/shop/test"+i,name:"样例"+i,page:1}));
      return {account,page:1,total:1,declared:2,shops};
    }
    if (cmd === "enter") tab.first = arg.shop.key.endsWith("1");
    if (cmd === "catalog") {
      if (tab.first && fail) return new Error("读取页网络请求失败。");
      return {products:[],omitted:0,observed:0};
    }
  };
  await sim.scan("start");
  assert.deepEqual(sim.saved.map(item => item.complete),[false,true]);
  assert.match(sim.states.at(-1).status,/还有 1 家待续读/);
  fail = false; await sim.scan("resume");
  assert.deepEqual(sim.saved.map(item => item.key),["/shop/test1","/shop/test2","/shop/test1"]);
  assert.equal(sim.states.at(-1).suppliers.every(item => item.complete),true);
});

// 用页内顺序生成虚构商家，不使用真实站点记录。不同页的行号不会相互碰撞。
function samplePage(page, size) {
  const shops = Array.from({length:size}, (_,index) => {
    const n = (page - 1) * size + index + 1;
    return {key:"/shop/sample"+n, name:"模拟商家"+n, page, expected:8};
  });
  return {account, page, total:9, declared:9 * size, shops};
}

function sampleProducts(n) {
  const products = Array.from({length:8},(_,i) => ({id:"/item/sample"+n+"_"+i, name:"模拟样品"+i}));
  return {products, observed:products.length, omitted:0};
}

test("九页大名单混合故障，每家只保存一次，商品无漏项，临时页全部回收", async () => {
  const sim = await workbench();
  sim.busy = {create:2, reload:1, update:2, remove:1}; // 同时覆盖几种标签操作的短暂占用。
  const attempts = new Map(), pageAttempts = new Map();
  sim.answer = (cmd,arg,tab) => {
    if (cmd === "directoryPage") {
      const page = arg.page, attempt = (pageAttempts.get(page) || 0) + 1;
      pageAttempts.set(page,attempt);
      if (page === 6 && attempt === 1) return "lost";
      if (page === 9 && attempt < 3) return new Error("第 9 页没有出现可核对的完整列表");
      return samplePage(page,19);
    }
    if (cmd === "enter") tab.n = Number(arg.shop.key.slice("/shop/sample".length));
    if (cmd !== "catalog") return;
    const n = tab.n, attempt = (attempts.get(n) || 0) + 1;
    attempts.set(n,attempt); // 用固定的商家序号分配可重复的故障，无须连接网络。
    if (n % 23 === 0 && attempt === 1) return new Promise(() => {});
    if (n % 17 === 0 && attempt <= 2) return new Error("读取页网络请求失败。");
    if (n % 11 === 0 && attempt === 1) return new Error("读取页表格持续加载超过 10 秒。");
    if (n % 13 === 0 && attempt === 1) return "lost";
    return sampleProducts(n);
  };
  await sim.scan("start");
  const out = sim.states.at(-1);
  assert.equal(out.directoryComplete,true); assert.equal(out.suppliers.length,171);
  assert.equal(sim.saved.length,171); assert.equal(new Set(sim.saved.map(s => s.key)).size,171);
  for (const item of sim.saved) {
    assert.ok(item.complete);
    const n = Number(item.key.slice("/shop/sample".length));
    assert.deepEqual(item.products, sampleProducts(n).products); // 逐店比较商品身份，不只比较全局总数。
  }
  assert.match(out.status,/自动重读 57 次，恢复 46 项/);
  assert.equal(sim.count("create"), sim.count("remove")); assert.equal(sim.tabs.size,2);
});

test("多页读取遇到明确限流就整轮停派，保留此前提交的商家", async () => {
  const sim = await workbench();
  sim.answer = (cmd,arg,tab) => {
    if (cmd === "directoryPage") return samplePage(arg.page,1);
    if (cmd === "enter") tab.page = arg.shop.page;
    if (cmd === "catalog") {
      if (tab.page === 4) return new Error("平台提示请求过于频繁，请稍后再继续读取。");
      return sampleProducts(tab.page);
    }
  };
  await sim.scan("start");
  const end = sim.states.at(-1);
  assert.equal(end.busy,false); assert.match(end.status,/请求过于频繁/);
  assert.equal(sim.retries.length,0); assert.equal(sim.tabs.size,2);
  assert.ok(sim.saved.length > 0 && sim.saved.length < 9);
});

test("五页持续网络故障时其余四页可查，恢复后只补五家", async () => {
  const sim = await workbench();
  let failing = true;
  sim.answer = (cmd,arg,tab) => {
    if (cmd === "directoryPage") return samplePage(arg.page,1);
    if (cmd === "enter") tab.page = arg.shop.page;
    if (cmd === "catalog") {
      if (failing && tab.page % 2 === 1) return new Error("读取页网络请求失败。");
      return sampleProducts(tab.page);
    }
  };
  await sim.scan("start");
  const partial = sim.states.at(-1);
  assert.equal(partial.suppliers.filter(s => s.complete).length,4);
  assert.equal(sim.retries.length,10); assert.match(partial.status,/还有 5 家待续读/);
  failing = false; await sim.scan("resume");
  assert.equal(sim.states.at(-1).suppliers.filter(s => s.complete).length,9);
  assert.equal(sim.saved.filter(s => s.complete).length,9); // 续读没有重复保存已完成的商家。
  assert.equal(sim.count("directoryPage"),9); assert.equal(sim.tabs.size,2);
});

const errorFrame = "Frame with ID 0 is showing error page"; // 浏览器拦截注入时的真实错误形式。

test("浏览器错误页上不能执行任何脚本，直接刷新并等新导航后再读", async () => {
  for (const task of [list,shop]) {
    const sim = background();
    const target = task === list ? directory : catalog;
    let blocked = true, rejected = 0;
    sim.inject = tab => {
      if (tab.id > 2 && tab.url === target && blocked) {
        rejected++; throw new Error(errorFrame); // 包括文档 ID 探测和验证在内的所有脚本都被浏览器拒绝。
      }
    };
    sim.reload = tab => {
      assert.equal(tab.url,target); // 商品表已核实地址时不折返名单。
      sim.time.globals.setTimeout(() => { blocked = false; tab.doc++; sim.updated(tab,"complete"); },650);
    };
    assert.equal(await sim.run(task),"已完成");
    assert.equal(rejected,1); assert.equal(sim.count("reload"),1); assert.equal(sim.count("create"),1);
    assert.equal(sim.retries[0].reason,"浏览器显示错误页");
    assert.equal(sim.count("enter"), task === shop ? 1 : 0);
  }
});

test("原生错误页刷新仍无效，只重建出错的一个临时页并核实同一商家", async () => {
  const sim = background();
  sim.inject = tab => { if (tab.id === 3 && tab.url === catalog) throw new Error(errorFrame); };
  sim.answer = (cmd,arg) => { if (cmd === "enter") assert.equal(arg.shop.key,shop.shop.key); };
  assert.equal(await sim.run(shop),"已完成");
  assert.equal(sim.count("create"),2); assert.equal(sim.count("remove"),1);
  assert.equal(sim.count("reload"),1); assert.equal(sim.count("enter"),2);
  assert.equal(sim.count("catalog"),1); assert.equal(sim.retries.length,2);
});

test("持续的浏览器错误页只重读两次，不把浏览器英文错误直接交给用户", async () => {
  const sim = background();
  sim.inject = tab => { if (tab.id > 2) throw new Error(errorFrame); };
  await assert.rejects(sim.run(list),/浏览器显示错误页/);
  assert.equal(sim.retries.length,2); assert.equal(sim.count("directoryPage"),0); assert.equal(sim.tabs.size,2);
});

test("九个名单页同时进入商品表，一页等待刷新不阻塞其余八页继续读下一家", async () => {
  const sim = background(), reached = new Set(), second = new Set();
  let open;
  const allStarted = new Promise(resolve => {open = resolve;}); // 屏障要求九页真正并行，降低为串行会使测试超时失败。
  sim.answer = async (cmd,arg,tab) => {
    if (cmd === "returnList") return true;
    if (cmd === "enter") tab.current = arg.shop;
    if (cmd !== "catalog") return;
    const {page,key} = tab.current;
    if (key.endsWith("b")) { second.add(page); return sampleProducts(page); }
    reached.add(page); if (reached.size === 9) open();
    await allStarted;
    if (page === 6 && tab.doc === 1) return new Error(errorFrame);
    return sampleProducts(page);
  };
  sim.reload = tab => {
    assert.equal(tab.current.page,6); assert.equal(second.size,8); // 出错页的退避时间内，健康页已经读完第二家。
    tab.doc++; sim.updated(tab,"complete");
  };
  const jobs = Array.from({length:9},async (_,i) => {
    const page = i + 1;
    for (const suffix of ["a","b"]) {
      const data = {key:"/shop/sample"+page+suffix,name:"样例"+page+suffix,page};
      await sim.read({cmd:"shop",account,shop:data});
    }
  });
  await sim.time.drive(Promise.all(jobs));
  assert.equal(reached.size,9); assert.equal(second.size,9);
  assert.equal(sim.count("create"),9); assert.equal(sim.count("reload"),1); assert.equal(sim.count("update"),0);
  await sim.time.drive(sim.cancel()); assert.equal(sim.tabs.size,2);
});

test("名单返回位置可用时连续读同页商家，不再逐家重新加载整个名单", async () => {
  const sim = background();
  sim.answer = cmd => cmd === "returnList" ? true : null;
  for (const [index,item] of samplePage(3,19).shops.entries()) {
    await sim.run({cmd:"shop",account,shop:item});
    assert.equal(sim.count("enter"),index+1); // 每次仍要验证商家行并从官方按钮进入。
  }
  assert.equal(sim.count("returnList"),18); assert.equal(sim.count("update"),0); assert.equal(sim.count("create"),1);
});

test("页面适配器只使用刚读完的站内名单位置，失效或跨文档时走完整加载", async () => {
  const page = adapter();
  await page.enterAndRead();
  assert.equal(await page.back(),true); assert.equal(await page.back(),false); // 不允许重复返回。
  for (const change of [{index:-1},{sameDocument:false},{url:catalog}]) {
    const other = adapter();
    const previous = await other.enterAndRead();
    Object.assign(previous,change);
    assert.equal(await other.back(),false);
  }
});

test("用户绑定的原始页面出现原生错误时不代为刷新或重建", async () => {
  const sim = background();
  sim.inject = tab => { if (tab.id === 1) throw new Error(errorFrame); };
  await assert.rejects(sim.run(shop),/原名单页显示浏览器错误/);
  assert.equal(sim.count("create"),0); assert.equal(sim.count("reload"),0);
});

test("单页回收被浏览器暂时拒绝时，其他八页可以先读完下一家", async () => {
  const sim = background(), finished = []; // 每一页都有自己的临时标签。
  sim.answer = cmd => cmd === "returnList" ? true : null; // 另外八页只需复用现有文档，不请求创建或关闭标签。
  const pages = Array.from({length:9}, (_,i) => i+1);
  const read = (page,suffix) => sim.read({cmd:"shop",account,shop:{
    key:"/shop/sample"+page+suffix,name:"样例"+page+suffix,page
  }}); // 两批使用不同商家，比较临时标签回收和下一家读完的先后次序。
  await sim.time.drive(Promise.all(pages.map(page => read(page,"a"))));
  let blocked;
  const firstClose = new Promise(resolve => {blocked = resolve;}); // 等到第 6 页的关闭指令真的到达浏览器，再派发下一批。
  const remove = sim.chrome.tabs.remove;
  sim.chrome.tabs.remove = id => { blocked(); return remove(id); };
  sim.busy.remove = 5; // 前五次关闭都遇到浏览器占用，第六次才能真正关闭。
  const task = sim.request({type:"goods-rpc",op:"closeLane",data:{lane:6}}).then(reply => {
    assert.equal(reply.ok,true); finished.push(6);
  });
  const reading = firstClose.then(() => Promise.all(pages.filter(page => page !== 6).map(async page => {
    await read(page,"b"); finished.push(page); // 健康页不得排在第 6 页的重试计时器后面。
  })));
  await sim.time.drive(Promise.all([task, reading]));
  assert.equal(finished.length,9); assert.equal(finished.at(-1),6);
  assert.equal(sim.count("create"),9); assert.equal(sim.count("catalog"),17);
  await sim.time.drive(sim.cancel()); assert.equal(sim.tabs.size,2);
});

test("同一名单页的新任务须等前一个临时标签确实关闭", async () => {
  const sim = background();
  await sim.run(shop); // 先在第 2 页留下一个可以复用的已读标签。
  let closing;
  const started = new Promise(resolve => {closing = resolve;});
  const remove = sim.chrome.tabs.remove;
  sim.chrome.tabs.remove = id => { closing(); return remove(id); }; // 只在旧标签已经进入关闭流程后模拟下一项到达。
  sim.busy.remove = 2;
  const release = sim.request({type:"goods-rpc",op:"closeLane",data:{lane:shop.shop.page}});
  const next = started.then(() => sim.read(shop)); // 相同页码不能越过已经在关闭的标签。
  const [reply,value] = await sim.time.drive(Promise.all([release,next]));
  assert.equal(reply.ok,true); assert.equal(value,"已完成");
  assert.deepEqual(sim.events.filter(op => ["create","remove"].includes(op)),["create","remove","create"]);
  await sim.time.drive(sim.cancel()); assert.equal(sim.tabs.size,2);
});

test("九页并发创建期间停止，等待迟到的标签逐个登记，再全部收回", async () => {
  const sim = background();
  const create = sim.chrome.tabs.create;
  let pending = 0;
  sim.chrome.tabs.create = async options => {
    const tab = await create(options); // 浏览器已经创建，后台尚未收到新标签 ID。
    const index = ++pending;
    await new Promise(resolve => sim.time.globals.setTimeout(resolve,index*100)); // 九个回执错时返回。
    return tab;
  };
  const jobs = Array.from({length:9},(_,index) => sim.read({...shop,shop:{...shop.shop,page:index+1}}));
  const stop = new Promise(resolve => sim.time.globals.setTimeout(() => resolve(sim.cancel()),50)); // 第一个创建回执之前同时取消九页。
  const [answers] = await sim.time.drive(Promise.all([Promise.allSettled(jobs),stop]));
  assert.equal(pending,9); assert.equal(sim.count("remove"),9); // 停止时应等最后一次登记完成。
  assert.ok(answers.every(item => item.status === "rejected" && /已停止/.test(item.reason.message)));
  assert.equal(sim.count("enter"),0); assert.equal(sim.tabs.size,2); // 停止后没有迟到的商品读取或遗留的临时页。
  assert.equal(await sim.run(shop),"已完成"); // 下一次启动也不能被上一轮未释放的操作阻塞。
  await sim.time.drive(sim.cancel()); assert.equal(sim.tabs.size,2);
});
