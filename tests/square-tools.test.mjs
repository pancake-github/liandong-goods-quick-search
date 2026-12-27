import assert from "node:assert/strict"; // Node 内置断言，不加载第三方包。
import { readFileSync } from "node:fs"; // 从待安装目录读取实际代码。
import test from "node:test"; // 测试在当前进程内独立执行。
import { createContext, runInContext } from "node:vm"; // 为每次测试构造隔离的商家页面。
import { webcrypto } from "node:crypto"; // 使用浏览器等价标准接口判断模拟会话变化。
import { mockSquareShop } from "./fixtures/square-shop.mjs"; // 纯内存模拟，不访问任何网站。

const load = name => readFileSync(new URL("../square-extension/" + name, import.meta.url), "utf8"); // 不依赖当前命令目录。
const manifest = JSON.parse(load("manifest.json")); // 按发布清单检查打包文件。
const files = manifest.content_scripts[0].js; // 使用实际脚本顺序。
const square = "https://wzyp.cn/merchant/my_parent/source_square"; // 只是模拟地址，不会打开。
const goods = "https://wzyp.cn/merchant/goods/list?is_proxy=1"; // 商品管理的目标路径。
const signal = () => new AbortController().signal; // 每个测试生成独立停止信号。
const noop = () => {}; // 测试默认不输出商品资料。

function setup(url = square) {
  const site = mockSquareShop(); // 一个测试一个虚构店铺。
  let now = 10000; // 整体使用虚拟时钟，不等待真实网络或故意触发平台限制。
  const times = []; // 校验间隔及请求顺序。
  const win = {
    location: new URL(url), // 页面路径可在测试中切换。
    localStorage: { getItem(key) { assert.equal(key, "auth-token"); site.issued++; return JSON.stringify({ value: site.token }); } }, // 无其他存储权限。
    fetch: (...args) => { times.push(now); return site.fetch(...args); } // 即使实现出错也只进模拟函数。
  };
  const context = createContext({
    window: win, URL, URLSearchParams, AbortController, TextEncoder, crypto: webcrypto, // 不提供真实浏览器或联网能力。
    Date: { now: () => now }, clearTimeout, // 控制调用间隔。
    setTimeout(callback, ms) {
      if (ms >= 15000) return setTimeout(callback, ms); // 响应超时仍真实生效，能暴露未释放计时器。
      now += ms; // 模拟每次排队等待的时间。
      return setTimeout(callback, 0); // 保留异步取消窗口。
    }
  });
  for (const file of files.slice(0, -1)) runInContext(load(file), context, { filename: file }); // 不注入实际页面入口。
  const route = context.squareRoute(win.location); // 使用真实路由校验。
  const model = context.createSquareCatalog(); // 数据规范化。
  const gateway = context.createSquareGateway(); // 实际同源请求保护和间隔控制。
  const call = gateway(route); // 同一批操作固定会话。
  const tasks = context.createSquareTasks(route, model, call); // 真实的查询、预览及提交逻辑。
  const init = (keyword = "", category = "") => ({
    query: tasks.query("card", keyword, category), rows: [], groups: model.categories(site.groups), through: 0, done: false // 与面板一致的本地状态。
  });
  return { model, context, site, win, tasks, gateway, call, init, times }; // 可逐项核验模拟请求。
}

test("首次独立读取分类和切换类型时，提示数量与可选分类一致，不污染之前的批次", async () => {
  const { context, tasks, model, site } = setup(goods); // 隔离站点与真实商品。
  const batch = { query: null, rows: [], selected: new Set(), locked: new Set(), groups: new Map() }; // 尚未点过加载商品。
  const controls = new Map(); // 按界面字段名寻找需要核对的控件。
  let status = ""; // 记录最后一条用户能看到的状态。
  function element() {
    const events = new Map(); // 只模拟测试会用到的原生事件。
    return {
      value: "", children: [], append(...nodes) { this.children.push(...nodes); }, setAttribute: noop, // 允许拼装真实表单。
      replaceChildren(...nodes) { this.children = nodes; this.value = nodes[0]?.value || ""; }, // 重建选项后默认选第一项。
      addEventListener(type, handler) { events.set(type, handler); }, // 保存真实的搜索与类型切换行为。
      change() { events.get("change")(); } // 手动触发选择更新。
    };
  }
  context.document = { createElement: element }; // 不需要浏览器或第三方 DOM 依赖。
  context.Option = class { constructor(label, value) { this.label = label; this.value = value; } }; // 只保存选项文字和编号。
  const view = context.createSquareView(); // 使用实际的分类输入框和下拉框刷新逻辑。
  const picker = view.groupPicker; // 分类控件由组合工厂直接生成。
  view.groupPicker = (...args) => { const result = picker(...args); controls.set(args[0], result.choice); return result; }; // 保留真实的选项行为。
  view.field = (name, control) => { controls.set(name, control); return control; }; // 按标签捕获真实控件。
  view.button = (name, style, handler) => { controls.set(name, handler); return element(); }; // 直接调用按钮对应的操作。
  view.empty = element; // 省略空结果插图。
  const notify = text => { status = text; }; // 对照分类总数和工作台提示。
  const run = async (job, edit, after) => { assert.equal(edit, false); await job(signal(), notify); after(); }; // 使用真实读取任务和渲染回调。
  context.createSquareResults({ view, source: false, tasks, model, batch, screen: noop, run, notify }); // 构建尚未查询的商品面板。
  const read = controls.get("读取分类"), type = controls.get("商品类型"), categories = controls.get("筛选分类"); // 操作正式入口。
  await read(); // 首次只查询分类，尚无商品结果。
  assert.equal(categories.children.length, 5); // 四个实际分类和一个全部选项。
  assert.match(status, /已读取 4 个/u); // 提示必须来自刚读到的可选项。
  assert.equal(batch.groups.size, 0); // 不提前修改尚未建立的商品批次。
  batch.query = tasks.query("card", "", ""); // 模拟已有一批卡密列表。
  batch.groups = model.categories(site.groups); // 原批次有四类。
  type.value = "article"; type.change(); // 切换到另一种商品。
  assert.equal(status, ""); // 原类型的数量提示不能留在新控件旁边。
  site.groups = [{ id: 7, name: "手写课" }]; // 不同类型允许相同编号与不同名称。
  await read(); // 新类型只有一个分类。
  assert.match(status, /已读取 1 个/u); // 不得错误报告旧批次的四个分类。
  assert.equal(categories.children.length, 2); // 全部和一个具体项。
  assert.equal(batch.groups.get(7), "文具"); // 仍然可回到原来的分类列表。
  categories.value = "7"; type.value = "card"; type.change(); // 切回已读类型。
  assert.equal(categories.value, ""); // 不将相同编号的手写课误选为文具。
  assert.equal(categories.children.length, 5); // 复用原列表，不重复联网。
  assert.deepEqual(site.calls.map(call => call.args.goods_type), ["card", "article"]); // 全程只发两次分类请求。
});

test("运行包只含本地内容脚本，同源请求集中在唯一的站点适配层", () => {
  assert.equal(files.at(-1), "entry.js"); // 所有界面依赖先于启动入口加载。
  assert.equal(manifest.version, "1.1.1"); // 核实待加载的版本号。
  assert.deepEqual(Object.keys(manifest).sort(), ["content_scripts", "description", "icons", "manifest_version", "name", "version"]); // 无后台、消息、网络和剪贴板权限。
  for (const file of files) {
    const source = load(file); // 所有清单脚本必须实际存在。
    assert.doesNotMatch(source, /(?:\beval\s*\(|\bFunction\s*\(|innerHTML|outerHTML|insertAdjacentHTML|XMLHttpRequest|WebSocket|sendBeacon|EventSource|document\.cookie|sessionStorage|chrome\.|postMessage|importScripts|clipboard\.read|\.setItem\(|console\.)/u); // 检查常见动态代码、HTML 注入和数据出口。
    if (file !== "client.js") assert.doesNotMatch(source, /(?:\bfetch\s*\(|localStorage|Merchant-Token|\.getItem\(|event\.(?:oldValue|newValue))/u); // 允许识别会话键名以关闭面板，禁止取其值。
    for (const [url] of source.matchAll(/https?:\/\/[\w.-]+/gu)) assert.ok(["https://wzyp.cn", "http://www.w3.org"].includes(url)); // SVG 命名空间无网络行为。
  }
  assert.equal((load("client.js").match(/\bfetch\(/gu) || []).length, 1); // 固定一个请求出口。
  assert.match(load("tools.js"), /attachShadow\(\{ mode: "closed" \}\)/u); // 会话面板与站点 DOM 分开。
  assert.match(load("view.js"), /event\.isTrusted/u); // 阻止程序合成的操作。
});

test("仅允许两个指定页面，拒绝仿冒域、重复参数、编辑子页及跨页面操作", async () => {
  const { context, call, site, win } = setup(); // 初始化不得触发登录读取。
  assert.equal(site.issued, 0); // 未主动查询时不接触令牌。
  for (const url of [square + "2", goods.replace("list", "list/edit"), goods + "&is_proxy=0", goods.replace("is_proxy=1", "is_proxy=2"), square.replace("wzyp.cn", "wzyp.cn.example"), square.replace("https:", "http:")]) {
    assert.equal(context.squareRoute(new URL(url)), "", url); // 精确限制来源。
  }
  assert.equal(context.squareRoute(new URL(goods.replace("=1", "=0"))), "goods:0"); // 自营商品独立范围。
  assert.equal(context.squareRoute(new URL(square + "/?ref=demo")), "square"); // 尾斜杠兼容。
  for (const action of ["save", "link", "toString", "__proto__", "/merchantApi/other", "https://example.org/"]) await assert.rejects(call(action, {}, signal(), noop), /不支持/u); // 不允许任意操作。
  await assert.rejects(call("connect", {}, signal()), /确认/u); // 读接口不能直接当写接口。
  win.location = new URL(goods); // 任务期间路由变化。
  await assert.rejects(call("search", {}, signal()), /页面已切换/u); // 不发出旧页面请求。
  assert.equal(site.issued, 0); assert.equal(site.calls.length, 0); // 不读取认证材料。
});

test("访问站点固定路径，拒绝重定向和跨域，切换账号后旧批次失效", async () => {
  const { tasks, init, site } = setup(); // 模拟独立会话。
  const batch = init("本"); // 关键词放在 JSON 而非地址。
  await tasks.read(batch, 1, signal(), noop); // 第一页用站内模拟认证。
  const [{ url, init: request, args }] = site.calls; // 只检查虚构数据。
  assert.equal(url, "https://wzyp.cn/merchantApi/MyParent/searchGoodsList"); // 无附加查询和片段。
  assert.equal(request.headers["Merchant-Token"], site.token); // 站内认证头。
  assert.equal(request.mode, "same-origin"); assert.equal(request.credentials, "same-origin"); // 禁止跨域携带认证。
  assert.equal(request.redirect, "error"); assert.equal(request.referrerPolicy, "no-referrer"); // 不跟随跳转。
  assert.equal(request.cache, "no-store"); assert.ok(!request.body.includes(site.token)); // 不把认证混入表单。
  assert.deepEqual(args, { current: 1, pageSize: 50, goods_type: "card", keywords: "本", name: "" }); // 仅发送搜索需要的数据。
  assert.ok(!JSON.stringify(batch).includes(site.token)); // 业务层不保留凭据。
  site.token = "changed-session"; // 页面未刷新但已经换账号。
  await assert.rejects(tasks.read(batch, 1, signal(), noop), /会话已变化/u); // 禁用旧选择。
  assert.equal(site.calls.length, 1); // 第二个请求尚未发出。
});

test("筛选、同价、缺价、零元、缺货和无需库存保持不同语义", () => {
  const { model, tasks } = setup(); // 数据测试不需要访问模拟接口。
  const q = tasks.query("card", "本", ""); // 固定源类型。
  const make = data => model.row({ id: 1, name: "A 纸", goods_type: "card", ...data }, q, 1, new Map()); // 各种站内展示字段。
  const rows = [
    make({ id: 1, agent_price1: 1, status: 0 }), // 未显示真实成本，不猜测代理价。
    make({ id: 2, cost_price: "10.5", stock_count: 0, status: 1, child: null }), // 零库存、未对接。
    make({ id: 3, cost_price: "0", extend: { stock_count: 2 }, status: true, child: { id: 88 } }), // 零元、已对接。
    make({ id: 4, cost_price: 10.5, status: "仓库中", stock_count: 0, child: null }) // 同价稳定性。
  ];
  const ids = options => Array.from(model.filter(rows, options), item => item.id); // 与跨域数组比对前转成本地数组。
  assert.deepEqual(ids({ order: "asc" }), [3, 2, 4, 1]); // 未提供放末尾。
  assert.deepEqual(ids({ order: "desc" }), [2, 4, 3, 1]); // 同价保留原顺序。
  assert.deepEqual(ids({}), [1, 2, 3, 4]); // 不修改原数组。
  assert.deepEqual(ids({ text: "ａ 纸", min: "10.5", max: "10.50", state: "on", availability: "out", linked: "no" }), [2]); // 联合条件含端点。
  assert.deepEqual(ids({ availability: "unknown", linked: "unknown" }), [1]); // 未知并非零。
  assert.equal(model.row({ id: 5, name: "文档" }, tasks.query("article", "文档"), 1, new Map()).stock, "无需库存"); // 非卡密不强判缺货。
  assert.throws(() => ids({ min: "3", max: "2" }), /最低价/u); // 不合法价格区间会提示。
  assert.throws(() => ids({ max: "not-a-number" }), /价格区间/u); // 不能悄悄忽略非法输入。
  assert.throws(() => tasks.query("card", " "), /输入/u); // 不批量抓取无关键词的货源。
});

test("广场和店铺各用对应的库存字段，零库存不会回退为有货", () => {
  const { model, tasks } = setup(); // 广场查询使用顶层库存。
  const store = setup(goods).tasks; // 店铺列表优先使用自己的扩展库存。
  const sample = { id: 9, name: "横线本", stock_count: 18, extend: { stock_count: 0 } }; // 同一商品在两个范围的数量可能不同。
  const fromSource = model.row(sample, tasks.query("card", "本", ""), 1, new Map()); // 规范化货源信息。
  const inStore = model.row(sample, store.query("card", "", ""), 1, new Map()); // 规范化店铺信息。
  assert.equal(fromSource.stock, "18"); // 保留货源库存。
  assert.equal(inStore.availability, "out"); // 明确零库存通过缺货筛选。
  assert.match(model.report([inStore], false), /库存：0\n/u); // 文字报表采用与展示相同的库存。
});

test("金额按分计算，半分进位，阻止空金额和负售价", () => {
  const { model } = setup(); // 检验预览和真实提交共用的算法。
  assert.equal(model.cents("3.2500"), 325); // 兼容站点小数尾零。
  assert.equal(model.adjust(325, "percent", "10"), 358); // 3.575 元四舍五入。
  assert.equal(model.adjust(1250, "add", "-0.35"), 1215); // 负数表示减价。
  assert.equal(model.adjust(500, "percent", "-12.50"), 438); // 百分比降低后四舍五入。
  assert.equal(model.adjust(980, "fixed", "8.01"), 801); // 统一售价。
  for (const invalid of ["", "1.777", "0", "-2", "1e3", "NaN"]) assert.throws(() => model.adjust(50, "fixed", invalid)); // 禁止危险或不明确的金额。
  assert.throws(() => model.adjust(null, "add", "1"), /价格不明确/u); // 不给缺失的价格强行赋值。
  assert.throws(() => model.adjust(10, "percent", "-100"), /零/u); // 不允许批量意外设为免费。
});

test("分段读取、取消、恢复和跨页排序均不重复请求已确认页", async () => {
  const { site, tasks, model, init, times } = setup(); // 63 件商品共两页。
  const batch = init("本"), abort = new AbortController(); // 第一页完成时停止。
  await assert.rejects(tasks.read(batch, 3, abort.signal, () => { if (batch.through === 1) abort.abort(); }), /aborted/iu); // 模拟用户手动停止。
  assert.equal(batch.rows.length, 50); assert.equal(batch.through, 1); // 保留已完成部分。
  await tasks.read(batch, 3, signal(), noop); // 只加载第二页。
  assert.equal(batch.rows.length, 63); assert.equal(batch.done, true); // 官网总数和已读件数相符。
  assert.equal(model.filter(batch.rows, { order: "asc" })[0].id, 1063); // 第二页最低成本排到首页。
  assert.deepEqual(site.calls.map(call => call.args.current), [1, 2]); // 排序不访问站点。
  assert.ok(times[1] - times[0] >= 1200); // 确认节流设置。
});

test("错误页、异常回包及限频提示都不会触发重发或清除已读页", async () => {
  for (const kind of ["repeated", "wrong-page", "malformed", "http-429", "restricted", "network"]) {
    const { site, tasks, init, gateway } = setup(); // 各故障使用独立页面。
    const batch = init("本"); // 保留首个成功页。
    await tasks.read(batch, 1, signal(), noop);
    site.intercept = () => {
      if (kind === "network") throw new Error("private simulated failure"); // 网络错误不得带出底层信息。
      if (kind === "http-429") return { ok: false, status: 429 }; // HTTP 限频。
      if (kind === "restricted") return { ok: true, json: async () => ({ code: 0, msg: "访问频繁" }) }; // 业务层限频。
      const data = kind === "malformed" ? {} : { current: kind === "wrong-page" ? 1 : 2, list: [site.items[0]], total: 63 }; // 错页和重复页均不合并。
      return { ok: true, json: async () => ({ code: 1, data }) }; // 模拟成功 HTTP，实际数据异常。
    };
    await assert.rejects(tasks.read(batch, 5, signal(), noop), /重复|页码|格式|限频|网络异常/u); // 报错即停止。
    assert.equal(batch.rows.length, 50); assert.equal(batch.through, 1); // 不吞掉失败页。
    if (["restricted", "http-429"].includes(kind)) await assert.rejects(gateway("square")("search", {}, signal()), /受限/u); // 同页重开工具仍保持限制。
    assert.equal(site.calls.length, 2); // 无自动重试。
  }
});

test("对接前逐页核价，仅提交一次，逐件核实且相同计划不能再次使用", async () => {
  const { site, init, tasks } = setup(); // 货源按来源页检查。
  const batch = init("本"); // 两页商品。
  await tasks.read(batch, 3, signal(), noop); // 全部查询完成。
  const targets = [batch.rows[0], batch.rows[62]]; // 同时选择首尾两页的商品。
  const plan = tasks.preview(targets, batch, { rate: "12.5", syncName: true, syncDescription: false }); // 两个同步开关分别记录。
  assert.ok(Object.isFrozen(plan.changes[0].item)); // 勾选后不能替换商品或金额。
  assert.equal(site.calls.length, 2); // 预览没有任何读写请求。
  const result = await tasks.execute(plan, signal(), noop); // 模拟用户已在界面确认。
  assert.deepEqual([...result.completed], [1001, 1063]); // 两项都重新查到已对接。
  const writes = site.calls.filter(({ path }) => path.endsWith("fetchConnectGoods")); // 检查真实请求构造。
  assert.equal(writes.length, 1); // 确认时仅发一个批次。
  assert.deepEqual(writes[0].args, { goods_ids: [1001, 1063], add_type: 1, add_rate: 12.5, add_price: 0, name_sync: 1, description_sync: 0 }); // 完整核对请求字段。
  await assert.rejects(tasks.execute(plan, signal(), noop), /已.*使用/u); // 连续点击不重复发送。
  assert.equal(site.calls.length, 7); // 两页原查询、两页核对、一次提交、两页回读。
});

test("对接前遇到价格变化、商品移除、上架变化或已对接时，不提交整批", async () => {
  for (const key of ["cost_price", "remove", "status", "child"]) {
    const { site, init, tasks } = setup(); // 每个变更单独检查。
    const batch = init("本"); await tasks.read(batch, 1, signal(), noop); // 读取初始货源。
    const plan = tasks.preview(batch.rows.slice(0, 2), batch, { rate: "10" }); // 只确认两件。
    if (key === "remove") site.items.shift(); // 原商品离开原来源页。
    else site.items[0][key] = { cost_price: 99, status: 0, child: { id: 55 } }[key]; // 模拟其他窗口已发生改动。
    const result = await tasks.execute(plan, signal(), noop); // 先核对再提交。
    assert.equal(result.submitted.size, 0); assert.match(result.error, /变动/u); // 整批停止，不只跳过异常行。
    assert.ok(site.calls.every(({ path }) => path.endsWith("searchGoodsList"))); // 未触发写接口。
  }
});

test("批量回执只确认部分商品时，保留未核实项且不重复申请", async () => {
  const { site, init, tasks } = setup(); // 模拟平台部分执行。
  const batch = init("本"); await tasks.read(batch, 1, signal(), noop);
  assert.throws(() => tasks.preview([batch.rows[4]], batch, { rate: "10" }), /未对接/u); // 排除已对接。
  assert.throws(() => tasks.preview([batch.rows[3]], batch, { rate: "10" }), /未下架/u); // 排除已下架。
  assert.throws(() => tasks.preview([batch.rows[0], batch.rows[0]], batch, { rate: "10" }), /失效/u); // 排除重复编号。
  const plan = tasks.preview(batch.rows.slice(0, 2), batch, { rate: "0" }); // 允许显式零加价。
  site.intercept = path => {
    if (!path.endsWith("fetchConnectGoods")) return; // 其他请求正常回读。
    site.items[0].child = { id: 20 }; // 只改变第一件。
    return { ok: true, json: async () => ({ code: 1, data: true }) }; // HTTP 返回整体成功。
  };
  const result = await tasks.execute(plan, signal(), noop); // 逐件核验回执。
  assert.deepEqual([...result.completed], [1001]); assert.deepEqual([...result.submitted], [1001, 1002]); // 不把部分受理误报为完成。
  assert.match(result.error, /请在官网核对/u); // 不能重发整个批次。
  assert.equal(site.calls.filter(({ path }) => path.endsWith("fetchConnectGoods")).length, 1); // 无自动补发。
});

const edit = { mode: "add", value: "-0.35", state: "off", group: "8" }; // 同时下调售价、下架及转入礼品分类。

test("分类可按路径查询，提交只改确认字段，保留商品说明和其他设置", async () => {
  const { site, init, tasks } = setup(goods); // 模拟管理页。
  const batch = init("", "11"); batch.groups = await tasks.groups("card", signal()); // 指定纸品。
  await tasks.read(batch, 1, signal(), noop); // 取该分类结果。
  assert.equal(batch.rows.length, 21); assert.equal(batch.rows[0].label, "文具 / 纸品"); // 显示全路径。
  assert.deepEqual(site.calls[1].args, { current: 1, pageSize: 50, goods_type: "card", name: "", status: 999, is_proxy: "1", category_id: 11 }); // 把筛选传给站内列表。
  const before = structuredClone(site.items[0]); // 保存用于字段对比的本地模拟原值。
  const plan = tasks.preview([batch.rows[0]], batch, edit); // 查看即将提交的变更。
  assert.equal(plan.changes[0].price, 1215); assert.equal(plan.label, "礼品"); // 售价按分，分类按编号。
  assert.deepEqual(site.items[0], before); // 预览期间没有改店铺。
  const result = await tasks.execute(plan, signal(), noop); // 执行模拟保存。
  assert.equal(result.error, ""); assert.equal(result.completed.size, 1); // 全部回读通过。
  assert.deepEqual(site.items[0], { ...before, price: 12.15, category_id: 8, status: 0 }); // 非目标字段保留。
  assert.deepEqual(site.calls.map(c => c.path.split("/").at(-1)), ["listAll", "list", "listAll", "info", "update", "statusUpdate", "info"]); // 只有一次表单保存、一次上下架。
});

test("仅上下架不提交编辑表单，目标没有变化时拒绝空提交", async () => {
  const { site, init, tasks } = setup(goods); // 只修改一个字段。
  const batch = init(); await tasks.read(batch, 1, signal(), noop);
  const selected = [batch.rows[0]]; // 初始为已上架。
  assert.throws(() => tasks.preview(selected, batch, { mode: "keep", state: "on" }), /改动/u); // 同一状态跳过。
  assert.throws(() => tasks.preview(selected, batch, { ...edit, group: "335" }), /分类/u); // 不接受手造的编号。
  const result = await tasks.execute(tasks.preview(selected, batch, { mode: "keep", state: "off" }), signal(), noop); // 下架。
  assert.equal(result.completed.size, 1); // 回读核实。
  assert.deepEqual(site.calls.map(c => c.path.split("/").at(-1)), ["list", "info", "statusUpdate", "info"]); // 不调用商品更新。
});

test("提交前的分类变动、价格变化、错误商品和会话切换全部阻止写入", async () => {
  for (const key of ["category", "price", "name", "id", "status", "account"]) {
    const { site, init, tasks } = setup(goods); // 各种并发变化单独复现。
    const batch = init(); await tasks.read(batch, 1, signal(), noop);
    const plan = tasks.preview([batch.rows[0]], batch, edit); // 确认依据仍是旧快照。
    if (key === "category") site.groups.at(-1).name = "已更名"; // 用户在站点修改分类名称。
    else if (key === "account") site.token = "different-account"; // 登录已变化。
    else site.items[0][key] = { price: 60, name: "不同商品", id: 50, status: 0 }[key]; // 修改商品原值。
    const result = await tasks.execute(plan, signal(), noop); // 不得使用过期信息。
    assert.ok(result.error, key); assert.equal(result.submitted.size, 0, key); // 所有场景都应在写入前停止。
    assert.ok(site.calls.every(({ path }) => !/update|statusUpdate/u.test(path))); // 不发任何写请求。
  }
});

test("改价成功但上下架断网，保留分步回执，后续商品不发送", async () => {
  const { site, init, tasks } = setup(goods); // 复现实际最需要区分的部分成功。
  const batch = init(); await tasks.read(batch, 1, signal(), noop);
  site.intercept = path => { if (path.endsWith("statusUpdate")) throw new Error("private error"); }; // 断网发生在第二个写请求。
  const result = await tasks.execute(tasks.preview(batch.rows.slice(0, 2), batch, edit), signal(), noop);
  assert.deepEqual([...result.submitted], [1001]); assert.equal(result.completed.size, 0); // 第一件待核实，第二件未提交。
  assert.equal(result.receipts.length, 1); assert.match(result.receipts[0], /保存售价和分类/u); // 不抹掉已成功步骤。
  assert.match(result.error, /下架.*网络异常/u); assert.doesNotMatch(result.error, /private/u); // 故障位置清楚，不泄漏原始错误。
  assert.equal(site.items[0].price, 12.15); assert.equal(site.items[0].status, 1); // 站点中只成功第一步。
  assert.equal(site.items[1].price, "6.75"); // 第二件原值未变。
});

test("点击停止后，等待在途写入回执且不再执行下一步或下一件", async () => {
  const { site, init, tasks } = setup(goods); // 不模拟已提交交易被撤回。
  const batch = init(); await tasks.read(batch, 1, signal(), noop);
  const stop = new AbortController(); // 模拟用户点击停止。
  site.intercept = (path, args, options) => {
    if (!path.endsWith("update")) return; // 只在第一个写请求发出后停止。
    stop.abort(); assert.equal(options.signal.aborted, false); // 已发送请求保留回执。
  };
  const result = await tasks.execute(tasks.preview(batch.rows.slice(0, 2), batch, edit), stop.signal, noop);
  assert.deepEqual([...result.submitted], [1001]); assert.match(result.error, /已停止/u); // 剩余请求全部取消。
  assert.equal(result.receipts.length, 1); assert.equal(site.calls.at(-1).path, "/merchantApi/Goods/update"); // 未再执行状态修改。
});

test("报表只包含核实过的站内链接，缺失链接按需补读且不包含无关字段", async () => {
  const { site, init, tasks, model } = setup(goods); // 只使用文具记录。
  site.items[0].name = "纸张\n链接：示例"; // 模拟商家输入中混入换行。
  site.items[1].link = "https://wzyp.cn/item/paper-2?personal=true#test"; // 查询和片段均需去除。
  const batch = init(); await tasks.read(batch, 1, signal(), noop);
  const rows = batch.rows.slice(0, 2); // 首项缺失链接。
  assert.match(model.report(rows, false), /链接：未提供/u); assert.equal(site.calls.length, 1); // 生成报表本身不发请求。
  const filled = await tasks.enrich(rows, "link", batch.groups, signal(), noop); // 只对第一项查站内链接。
  assert.equal(filled, 1); assert.equal(site.calls.length, 2); // 已有链接不再请求。
  const output = model.report(rows, false); // 纯文本四项加分隔线。
  assert.equal(output.split("\n").length, 9); assert.match(output, /价格：¥12.50/u); // 商品名中的换行已清理。
  assert.doesNotMatch(output, /personal|test|原商品说明|纸品|local-demo-session|\n\n/u); // 隐私和未选择信息不进入报表。
  for (const url of ["", "#", "javascript:alert(1)", "https://wzyp.cn.evil.test/item/1", "//example.org/item/x", "https://x@wzyp.cn/item/x", "/merchant/account", "/item/a/../../out"]) assert.equal(model.itemLink(url), ""); // 不允许任意地址或可执行链接。
});

test("分类只补缺项，名称相同的子类按完整路径区分，歧义编号拒绝保存", async () => {
  const { site, init, tasks, model } = setup(goods); // 模拟列表省略分类的情况。
  site.intercept = (path, args) => {
    if (!path.endsWith("/Goods/list")) return; // 详情保留分类编号。
    const data = structuredClone(site.reply(path, args)); delete data.list[0].category_id; // 只丢失第一条分类。
    return { ok: true, json: async () => ({ code: 1, data }) }; // 不伪造不存在的分类。
  };
  const batch = init(); await tasks.read(batch, 1, signal(), noop);
  assert.equal(batch.rows[0].category, null); // 不把未知归成未分类。
  const filled = await tasks.enrich(batch.rows, "category", batch.groups, signal(), noop); // 仅需一次详情请求。
  assert.equal(filled, 1); assert.equal(site.calls.length, 2); // 没有无差别逐条访问。
  assert.equal(batch.rows[0].label, "文具 / 纸品"); // 补全父子路径。
  assert.throws(() => model.categories([{ id: 7, name: "A" }, { id: 7, name: "B" }]), /多个名称/u); // 脏数据不可用于改类。
});

test("知识、资源、权益商品不依赖卡密库存，固定价格能保存并回读", async () => {
  for (const type of ["article", "resource", "equity"]) {
    const { site, init, tasks } = setup(goods); // 每次使用全新的模拟店铺。
    const batch = init(); batch.query = tasks.query(type, "方格"); // 与用户切换类型后重新加载一致。
    await tasks.read(batch, 1, signal(), noop); // 取当前类型下的商品。
    assert.ok(batch.rows.length && batch.rows.every(item => item.availability === "na")); // 不显示为缺货。
    const plan = tasks.preview([batch.rows[0]], batch, { mode: "fixed", value: "16.28", state: "", group: "" }); // 只改售价。
    const receipt = await tasks.execute(plan, signal(), noop); // 回读类型和金额。
    assert.equal(receipt.completed.size, 1); assert.equal(site.items[0].price, 16.28); // 预览金额等于实际保存值。
    assert.ok(!site.calls.some(({ path }) => path.endsWith("statusUpdate"))); // 不附带上下架操作。
  }
});

test("无有效登录状态时不发请求，收到站点拒绝后不回显私有信息", async () => {
  const { win, site, call } = setup(); // 不访问真实浏览器存储。
  for (const value of [null, "", "{invalid", '{"token":"\\r\\nvalue"}', '{"other":"data"}']) {
    win.localStorage.getItem = () => value; // 模拟缺失、内容异常或不支持的封装。
    await assert.rejects(call("search", {}, signal()), /登录状态不可用/u); // 禁止带着未知认证信息请求站点。
  }
  assert.equal(site.calls.length, 0); // 校验失败前没有向站点发送数据。
  win.localStorage.getItem = () => "demo-session"; // 模拟合法的无封装旧格式。
  site.intercept = () => ({ ok: true, status: 200, json: async () => ({ code: 0, msg: "demo-private-value" }) }); // 返回不应显示的原始错误。
  await assert.rejects(call("search", {}, signal()), error => /没有返回成功回执/u.test(error.message) && !error.message.includes("demo-private-value")); // 仅显示脱敏提示。
});

test("正在处理一个请求时拒绝第二个，回包时再次核对会话", async () => {
  const { site, call } = setup(); // 同一页面的请求必须串行。
  let resolveStart, release; // 显式控制测试期间的第一条请求。
  const started = new Promise(resolve => { resolveStart = resolve; }); // 等待请求真正发出。
  const pending = new Promise(resolve => { release = resolve; }); // 暂时不返回响应。
  site.intercept = async () => { resolveStart(); await pending; return { ok: true, status: 200, json: async () => ({ code: 1, data: [] }) }; }; // 模拟慢网络。
  const first = call("search", {}, signal()); // 首次查询。
  await started; // 不使用真实时间猜测进度。
  await assert.rejects(call("search", {}, signal()), /尚未结束/u); // 重复请求会被拦截。
  site.token = "another-session"; release(); // 第一条在新账号登录后才返回。
  await assert.rejects(first, /登录状态已变化/u); // 不能接收另一个账号的旧回包。
  assert.equal(site.calls.length, 1); // 确认没有第二次发送。
});

test("分类缺失时纯调价保留详情中的新分类，不用空值覆盖官方字段", async () => {
  const { site, init, tasks } = setup(goods); // 列表与编辑明细的字段不同。
  const batch = init(); await tasks.read(batch, 1, signal(), noop); // 先拉取完整结果。
  batch.rows[0].category = null; // 模拟列表中省略分类字段，明细仍有原值。
  const plan = tasks.preview([batch.rows[0]], batch, { mode: "percent", value: "20", state: "", group: "" }); // 用户仅要求加价。
  const receipt = await tasks.execute(plan, signal(), noop);
  assert.equal(receipt.completed.size, 1); assert.equal(site.items[0].price, 15); // 在 12.50 元基础上增加 20%。
  assert.equal(site.items[0].category_id, 11); // 不依赖列表中的缺失值。
});
