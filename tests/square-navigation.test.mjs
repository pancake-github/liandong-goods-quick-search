import { strict as assert } from "node:assert";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";

// 测试只执行扩展本机脚本，不打开真实店铺，不发网络请求。
const code = readFileSync(new URL("../square-extension/square-navigation.js", import.meta.url), "utf8");
const square = "https://wzyp.cn/merchant/my_parent/source_square";
const goods = "https://wzyp.cn/merchant/my_parent/parent_goods?agent_key=paper";
const item = { id: 12, name: "硬笔练习册", type: "card", sourceLink: "/item/paper-12", agentKey: "paper" };

function setup(chrome) {
  const context = createContext({ URL, chrome, crypto: webcrypto });
  runInContext(code, context);
  return context.createSquareNavigation();
}

test("商家仅用官网对接码导航，商品使用独立商家页或广场原表", () => {
  const nav = setup();
  assert.equal(nav.merchantURL(item), goods);
  assert.equal(nav.merchantURL({ name: "纸品厂", agentKey: " " }), "");
  assert.equal(nav.productURL({ ...item, agentKey: null }), square);
  assert.equal(new URL(nav.merchantURL({ agentKey: "paper&agent_key=other" })).searchParams.getAll("agent_key").length, 1);
});

test("定位匹配原商品路径或明确行编号，不接受只有同名、错编号、错链接或重复行", () => {
  const nav = setup();
  const row = { name: item.name, path: "/item/paper-12", id: null };
  assert.equal(nav.directRow([row], item), row);
  assert.equal(nav.directRow([{ ...row, path: "", id: item.id }], item).id, item.id);
  assert.equal(nav.directRow([{ ...row, path: "" }], item), null);
  assert.equal(nav.directRow([{ ...row, id: 999 }], item), null);
  assert.equal(nav.directRow([{ ...row, id: item.id, path: "/item/unrelated" }], item), null);
  assert.equal(nav.directRow([row, { ...row }], item), null);
});

test("无商品路径的原表必须核实同页顺序、商品编号和唯一名称，分页重绘或同名时停止", () => {
  const nav = setup();
  const list = [{ id: 7, name: "软笔练习册", goods_type: "card" }, { id: item.id, name: item.name, goods_type: item.type }];
  const records = nav.verifiedRecords({ current: 1, list, total: 2 }, item, 1);
  const rows = list.map(g => ({ id: null, path: "", name: g.name }));
  assert.equal(nav.verifiedRow(rows, records, item), rows[1]);
  assert.equal(nav.verifiedRow([...rows].reverse(), records, item), null);
  assert.throws(() => nav.verifiedRecords({ current: 2, list, total: 2 }, item, 1));
  assert.throws(() => nav.verifiedRecords({ list, total: 24 }, item, 1));
  assert.throws(() => nav.verifiedRecords({ list: [list[1], list[1]], total: 2 }, item, 1));
  assert.throws(() => nav.verifiedRecords({ list: [{ ...list[1], user: { agent_key: "other" } }], total: 1 }, item, 1));
  assert.throws(() => nav.verifiedRecords({ list: [{ ...list[1], user_id: 6 }], total: 1 }, { ...item, agentKey: "", merchantId: 7 }, 1));
  const names = [{ ...list[0], name: item.name }, list[1]];
  assert.equal(nav.verifiedRow(names.map(g => ({ name: g.name, id: null, path: "" })), nav.verifiedRecords({ list: names, total: 2 }, item, 1), item), null);
  const sameNameWrongLink = [{ name: item.name, id: null, path: item.sourceLink }, { name: item.name, id: null, path: "" }];
  assert.equal(nav.verifiedRow(sameNameWrongLink, nav.verifiedRecords({ list: names, total: 2 }, item, 1), item), null);
});

test("单项打开仅接受顶层站内广场，目标只供指定新标签领取一次，地址不带商品名和商品编号", async () => {
  let listener, url;
  const chrome = { runtime: { id: "square-extension", onMessage: { addListener: fn => { listener = fn; } } }, tabs: {
    onRemoved: { addListener() {} }, async create(options) { assert.equal(options.url, "about:blank"); return { id: 15 }; },
    async update(id, options) { assert.equal(id, 15); url = options.url; assert.equal(options.active, true); }
  } };
  setup(chrome);
  const source = { id: chrome.runtime.id, url: square, frameId: 0, tab: { id: 14 } };
  const message = { op: "square-open-product", target: { ...item, intent: "connect" } };
  const invoke = (msg, sender) => new Promise(resolve => { if (!listener(msg, sender, resolve)) resolve(null); });
  assert.equal(await invoke(message, { ...source, frameId: 1 }), null);
  assert.equal(await invoke(message, { ...source, id: "another-extension" }), null);
  assert.equal((await invoke(message, { ...source, url: "https://outside.example/" })).ok, false);
  assert.equal((await invoke(message, source)).ok, true);
  assert.match(url, /#square-locate-[a-f\d-]{36}$/u);
  assert.equal(url.split("#")[0], goods);
  const claim = { op: "square-take-product" };
  const dest = { ...source, tab: { id: 15 }, url };
  assert.equal((await invoke(claim, { ...dest, tab: { id: 16 } })).ok, false);
  assert.equal((await invoke(claim, { ...dest, url: goods })).ok, false);
  assert.equal((await invoke(claim, dest)).target.id, item.id);
  assert.equal((await invoke(claim, dest)).ok, false);
});

test("从广场打开官网商品页先排队，等待中关闭面板不创建新标签", async () => {
  const sent = [], waiting = []; // 分别记录后台导航消息和正在排队的动作。
  const context = createContext({
    URL, window: { location: new URL(square) }, squareRoute: () => "square",
    chrome: { runtime: { sendMessage: async message => { sent.push(message.op); return { ok: true }; } } },
    withSquareRequestSlot: (signal, action) => new Promise((resolve, reject) => waiting.push(() => {
      try { signal.throwIfAborted(); resolve(action()); } catch (error) { reject(error); }
    }))
  });
  runInContext(code, context);
  const navigation = context.createSquareNavigation(), stop = new AbortController(); // 两次点击分别保留和取消。
  const opening = navigation.openProduct(item, "locate", stop.signal);
  const closed = navigation.openProduct(item, "connect", stop.signal);
  assert.deepEqual(sent, []); // 时段未到，不启动官网导航。
  waiting.shift()(); await opening;
  stop.abort(); waiting.shift()(); await assert.rejects(closed, { name: "AbortError" });
  assert.deepEqual(sent, ["square-open-product"]);
});

test("从商家页按原商品路径定位，仅打开原行「立即对接」，不触碰分类、描述或最终确认", async () => {
  const location = new URL(goods + "#square-locate-00000000-0000-4000-8000-000000000000");
  const calls = [];
  let opened = false;
  const element = (innerText, more = {}) => ({ innerText, isConnected: true, getClientRects: () => [{ width: 100, height: 28 }], ...more });
  const modal = element("商品对接 所属分类 商品描述 自动同步 确定 取消");
  const confirm = element("确定", { matches: () => false, click: () => calls.push("提交") });
  const action = element("立即对接", { matches: () => false, click() { calls.push("打开表单"); opened = true; } });
  const name = element(item.name, { getAttribute: () => item.sourceLink });
  const row = element("", { getAttribute: () => null, cells: [
    { querySelector: selector => selector === ".name" ? name : null },
    { querySelectorAll: () => [action, confirm] }
  ], scrollIntoView() { calls.push("定位"); } });
  const table = element("", { tHead: { rows: [{ cells: [element("商品信息"), element("操作")] }] }, tBodies: [{ rows: [row] }], closest: () => null });
  const document = {
    addEventListener() {}, // 此例没有真人操作官网表单。
    querySelectorAll: selector => selector.includes("main table") ? [table] : opened && selector.includes("dialog") ? [modal] : [],
    createElement() { return { style: {}, setAttribute() {}, remove() {} }; }, documentElement: { append() {} }
  };
  const context = createContext({
    AbortController, URL, document, location, window: { location, addEventListener() {} }, getComputedStyle: () => ({ visibility: "visible" }),
    chrome: { runtime: { sendMessage: async () => ({ ok: true, target: { ...item, intent: "connect" } }) } },
    setTimeout, history: { replaceState(_, unused, path) { location.href = new URL(path, location); } },
    withSquareRequestSlot: (signal, action) => { signal.throwIfAborted(); calls.push("等待时段"); return action(); },
    createSquareGateway: () => () => () => { throw new Error("直接定位已有原商品路径无需补读"); }
  });
  // 清理提示的十秒计时不阻止 Node 测试退出。
  context.setTimeout = (cb, ms) => { const timer = setTimeout(cb, ms); timer.unref(); return timer; };
  runInContext(code, context);
  const dispose = context.createSquareNavigation().install();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(location.href, goods);
  assert.deepEqual(calls, ["定位", "等待时段", "打开表单"]);
  dispose();
});

// 广场原站在搜索前后切换两块内容，搜索框会被卸载或缩到零高度。
async function squareFallback({ detached = false, changeType = false, leave = false, beforeSlot, secondPage = false } = {}) {
  const location = new URL(square + "#square-locate-00000000-0000-4000-8000-000000000000");
  const record = { ...item, type: "article", agentKey: "", merchantId: 7, sourceLink: "" };
  let results = false, opened = false, checked = "card", selectedTab = false, prompted = "";
  const calls = [], windowListeners = {}, documentListeners = {};
  let slots = 0, page = 1;
  const el = (innerText, more = {}) => ({
    innerText, isConnected: true, closest: () => null, getClientRects: () => [{ width: 120, height: 24 }], ...more
  });
  const back = el("返回"), confirm = el("确定", { click: () => calls.push("提交") });
  const choices = ["card", "article"].map(type => el(type === "card" ? "卡密" : "知识", {
    click: () => { checked = type; },
    querySelector: () => ({ value: type, checked: checked === type })
  }));
  const card = el("商品搜索", {
    querySelectorAll: selector => !results ? [] : selector === ".tab-left" ? [back] : selector.includes("arco-radio") ? choices : [],
    addEventListener() {}
  });
  const submit = el("搜索商品", {
    click() {
      calls.push("官网搜索");
      results = true;
      if (detached) input.isConnected = false;
    }
  });
  const form = el("", { querySelectorAll: selector => selector === "button" ? [submit] : [] });
  const input = el("", {
    value: "", dispatchEvent() {},
    getClientRects: () => [{ width: 120, height: results || !selectedTab ? 0 : 24 }],
    closest: selector => selector.includes(".arco-form") ? form : selector === ".general-card" ? card : null
  });
  const tab = el("商品搜索", { classList: { contains: () => false }, getAttribute: () => "false", click() { selectedTab = true; } });
  const action = el("立即对接", { matches: () => false, click() { opened = true; calls.push("打开表单"); } });
  const name = el(item.name, { getAttribute: () => null });
  const row = el("", { getAttribute: () => null, cells: [
    { querySelector: () => name }, { querySelectorAll: () => [action, confirm] }
  ], scrollIntoView: () => calls.push("定位") });
  const paging = el("", { querySelectorAll: () => [el("2", { matches: () => false, click: () => { page = 2; calls.push("官网翻页"); } })] });
  const wrapper = el("", { querySelectorAll: selector => selector === ".arco-pagination" ? [paging] : [el(String(page))] });
  const table = el("", {
    tHead: { rows: [{ cells: [el("商品信息"), el("操作")] }] }, tBodies: [{ rows: [row] }],
    closest: selector => selector === ".arco-table" ? wrapper : null
  });
  const document = {
    addEventListener(event, fn) { documentListeners[event] = fn; }, // 可模拟等待中真人接管原表。
    querySelectorAll(selector) {
      if (selector.includes(".tabs-wrapper")) return [tab];
      if (selector.startsWith("input[")) return detached && results ? [] : [input];
      if (selector.includes("main table")) return results ? [table] : [];
      if (opened && selector.includes("dialog")) return [el("商品对接 所属分类 商品描述")];
      return [];
    },
    createElement: () => ({ style: {}, setAttribute() {}, remove() {}, set textContent(message) { prompted = message; } }),
    documentElement: { append() {} }
  };
  const context = createContext({
    AbortController, Event, URL, document, location, window: { location, addEventListener(event, fn) { windowListeners[event] = fn; } },
    getComputedStyle: () => ({ visibility: "visible" }), chrome: { runtime: { sendMessage: async () => ({ ok: true, target: { ...record, intent: "connect" } }) } },
    setTimeout: (fn, ms) => { const timeout = setTimeout(fn, ms); timeout.unref(); return timeout; },
    history: { replaceState(_, unused, path) { location.href = new URL(path, location); } },
    withSquareRequestSlot: async (signal, action) => {
      slots++; // 每个自动动作经过同一个时段入口，单独模拟期间发生的界面事件。
      beforeSlot?.(slots, {
        editInput: () => { input.value = "刚输入的内容"; },
        changeRow: () => { name.innerText = "另一商品"; },
        leave: () => windowListeners.pagehide(),
        edit: () => documentListeners.click({ isTrusted: true, target: { closest: () => choices[0] } }),
        pageRoundTrip: () => {
          const target = { closest: selector => selector.includes(".arco-pagination-item") ? paging : null }; // 模拟官网页码控件真实点击。
          const original = page; page++; documentListeners.click({ isTrusted: true, target });
          page = original; documentListeners.click({ isTrusted: true, target }); // 即使页码恢复，原任务已被取消。
        },
        typeRoundTrip: () => {
          const target = { closest: selector => selector.includes("label.arco-radio") ? choices[0] : null }; // 覆盖商品类型控件的输入事件。
          const original = checked; checked = "card"; documentListeners.input({ isTrusted: true, target });
          checked = original; documentListeners.input({ isTrusted: true, target });
        },
        movePage: () => { page = 3; }
      });
      signal.throwIfAborted(); return action();
    },
    createSquareGateway: () => route => async (op, body) => {
      calls.push("核对原表");
      assert.equal(route, "square");
      assert.equal(op, "search");
      assert.equal(body.goods_type, checked);
      assert.equal(body.keywords, record.name);
      if (changeType) checked = "card";
      if (leave) windowListeners.pagehide();
      if (secondPage && body.current === 1) return { current: 1, total: 21, list: Array.from({ length: 20 }, (_, i) => ({ id: i + 100, name: "其他商品" })) };
      return { current: body.current, total: secondPage ? 21 : 1, list: [{ id: record.id, name: record.name, goods_type: record.type, user_id: record.merchantId }] };
    }
  });
  runInContext(code, context);
  context.createSquareNavigation().install();
  await new Promise(resolve => setImmediate(resolve));
  return { calls, prompted, slots };
}

test("广场后备搜索在输入框卸载或隐藏后，仍能按真实商品类型和编号打开官网单项表单", async () => {
  for (const detached of [true, false]) {
    const { calls, slots } = await squareFallback({ detached });
    assert.deepEqual(calls, ["官网搜索", "核对原表", "定位", "打开表单"]);
    assert.equal(slots, 4); // 页签、官网搜索、切换商品类型、打开单项表单均各占一个时段。
  }
});

test("排队期间编辑条件、换行或离开官网，原表不执行过期搜索及对接", async () => {
  const typed = await squareFallback({ beforeSlot: (n, ui) => { if (n === 2) ui.editInput(); } });
  assert.deepEqual(typed.calls, []); assert.match(typed.prompted, /搜索条件已变化/u);
  const edited = await squareFallback({ beforeSlot: (n, ui) => { if (n === 3) ui.edit(); } });
  assert.deepEqual(edited.calls, ["官网搜索"]); // 真人接管后不覆盖新的选项。
  const replaced = await squareFallback({ beforeSlot: (n, ui) => { if (n === 4) ui.changeRow(); } });
  assert.deepEqual(replaced.calls, ["官网搜索", "核对原表", "定位"]); assert.match(replaced.prompted, /已变化/u);
  const closed = await squareFallback({ beforeSlot: (n, ui) => { if (n === 4) ui.leave(); } });
  assert.deepEqual(closed.calls, replaced.calls);
  for (const change of ["pageRoundTrip", "typeRoundTrip"]) {
    const restored = await squareFallback({ beforeSlot: (n, ui) => { if (n === 4) ui[change](); } });
    assert.deepEqual(restored.calls, replaced.calls); // 条件最终相同也不再打开对接表单。
  }
});

test("官网翻页单独排队，实际页码改变就停止", async () => {
  const success = await squareFallback({ secondPage: true });
  assert.deepEqual(success.calls, ["官网搜索", "核对原表", "核对原表", "官网翻页", "定位", "打开表单"]);
  assert.equal(success.slots, 5);
  const changed = await squareFallback({ secondPage: true, beforeSlot: (n, ui) => { if (n === 4) ui.movePage(); } });
  assert.deepEqual(changed.calls, ["官网搜索", "核对原表", "核对原表"]); assert.match(changed.prompted, /页码已变化/u);
});

test("广场后备结果在定位期间改了类型或已离开页面，就停止并跳过原生对接按钮", async () => {
  const edited = await squareFallback({ changeType: true });
  assert.deepEqual(edited.calls, ["官网搜索", "核对原表"]);
  assert.match(edited.prompted, /搜索条件已变化/u);
  const left = await squareFallback({ leave: true });
  assert.deepEqual(left.calls, ["官网搜索", "核对原表"]);
});
