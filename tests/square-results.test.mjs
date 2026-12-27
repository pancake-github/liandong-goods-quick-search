import assert from "node:assert/strict"; // 检查用户看见的控件和实际调用。
import { readFileSync } from "node:fs"; // 加载扩展本身的代码。
import test from "node:test"; // 使用 Node 内置测试，不依赖在线服务。
import { createContext, runInContext } from "node:vm"; // 为每个用例隔离页面和扩展消息。

class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.listeners = new Map(); this.style = {}; this.value = ""; // 普通控件及表格共用最小 DOM。
    this.validity = { valid: true, badInput: false }; // 本组用例输入合法整数。
    this.classList = { toggle() {} }; // 此处通过文字和按钮状态检验，不依赖 CSS。
  }
  append(...items) { this.children.push(...items); for (const item of items) if (item instanceof Element) item.parent = this; } // 保留父节点以支持事件冒泡。
  replaceChildren(...items) { this.children = []; this.append(...items); if (this.tag === "select") this.value = items[0]?.value ?? ""; } // 下拉框预选第一项。
  get textContent() { return this.children.map(item => item instanceof Element ? item.textContent : item).join(""); } // 使用真实的可见文案定位控件。
  set textContent(text) { this.replaceChildren(String(text)); } // 不从测试代码读取工作台闭包。
  setAttribute(key, value) { this[key] = value; } // 记录 aria-label 等可访问属性。
  getAttribute(key) { return this[key] ?? null; } // 读取按钮在异步请求期间的忙碌标记。
  toggleAttribute(key, value) { this[key] = value; } // 对应结果行的勾选状态。
  focus() {} // 搜索框获取焦点由真实浏览器处理，夹具单独模拟标签页是否在前台。
  showModal() { this.open = true; } // 支持从真实的 openSquarePanel 入口启动查询。
  close() { this.open = false; } // 关闭对话框时解除其打开状态。
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); } // 关闭后查找不到旧结果。
  child(tag) { const child = new Element(tag); this.append(child); return child; } // 行列严格按实际层级构造。
  createTHead() { return this.child("thead"); } createTBody() { return this.child("tbody"); } // 原生表格视图。
  insertRow() { return this.child("tr"); } insertCell() { return this.child("td"); } // 表格内的结果和操作。
  get cells() { return this.children; } // 表头设置排序状态时读取 cells。
  get firstChild() { return this.children[0] ?? null; } // 更新状态只替换首个徽标。
  replaceChild(next, previous) {
    const index = this.children.indexOf(previous); assert.notEqual(index, -1); // 只能替换属于本行的旧节点。
    this.children[index] = next; next.parent = this; previous.parent = null; // 保留相邻的核对按钮。
  }
  addEventListener(type, handler) { this.listeners.set(type, handler); } // 当前面板每种事件只注册一个监听器。
  fire(type) {
    const event = { isTrusted: true, stopPropagation() { this.stopped = true; } }; // 模拟点击和输入，内容脚本仍检查可信事件。
    for (let node = this; node; node = node.parent) { node.listeners.get(type)?.(event); if (event.stopped) break; } // 输入更改会冒泡到查询栏。
  }
  *descendants() { yield this; for (const child of this.children) if (child instanceof Element) yield* child.descendants(); } // 查找实际挂载的控件，避开旧表格。
  querySelector(selector) { return [...this.descendants()].find(item => "." + item.className === selector) ?? null; } // 本地排序后找到重新绘制的价格表头。
}

const settle = () => new Promise(resolve => setImmediate(resolve)); // 等待可见性事件引发的只读回执和界面更新。

function setup({ search, openOfficial, random = Math.random } = {}) {
  const messages = [], calls = [], previews = []; // 仅记录模拟业务动作，测试进程不连接网络。
  const window = new EventTarget(), document = new EventTarget(); // 模拟用户切换浏览器标签，使用实际事件订阅和注销机制。
  window.location = new URL("https://wzyp.cn/merchant/my_parent/source_square"); // 官网导航在取得时段后核对来源页面。
  let focused = true; // 初始打开货源广场时页面可见且有焦点。
  Object.assign(document, { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag), visibilityState: "visible", hidden: false, hasFocus: () => focused });
  const context = createContext({
    Math: Object.assign(Object.create(Math), { random }), // 控制单个面板的动画抽样，不修改全局随机数。
    URL, document, window, AbortController, setTimeout, clearTimeout, queueMicrotask, // 正式面板接收与浏览器相同的离开、返回和任务取消信号。
    Option: class extends Element { constructor(name, value) { super("option"); this.textContent = name; this.value = value; } }, // 真实下拉选项语义。
    chrome: { runtime: { async sendMessage(message) { messages.push(message); return openOfficial ? openOfficial(message) : { ok: true }; } } }, // 导航只记录打开目标。
    createSquareLayout: () => ({ setScreen() {}, destroy() {} }), createSquareWindowSession() {}, // 全屏由独立测试覆盖，这里保留弹窗生命周期。
    showSquareReview: (_, products) => previews.push(Array.from(products, item => item.id)) // 验证批量入口交给既有核对页。
  });
  for (const name of ["client.js", "view.js", "catalog.js", "workflow.js", "square-navigation.js", "panel.js"]) {
    runInContext(readFileSync(new URL("../square-extension/" + name, import.meta.url), "utf8"), context, { filename: name }); // 使用实际界面及业务逻辑。
  }
  context.withSquareRequestSlot = async (signal, action) => { signal.throwIfAborted(); return action(); }; // 这里只模拟排队已结束，跨标签间隔另有专门测试。
  const root = new Element("main"); // 一个用例一个全新的工作台。
  const gateway = () => async (action, args, signal) => {
    calls.push([action, args.current, args.goods_type, args.keywords]); // 真实工作流生成查询和页码。
    if (action === "merchants") {
      assert.equal(args.pageSize, 20); // 商家名片与官网页码保持一致。
      const list = Array.from({ length: args.pageSize }, (_, i) => {
        const id = (args.current - 1) * args.pageSize + i + 1; // 每页不同的二十张商家名片。
        return { id, user: { id, nickname: "纸品店" + id, agent_key: "paper-" + id }, goods_count: 4, desc: "文具" };
      });
      return { current: args.current, total: 200, list }; // 官网总页数大于指定结束页。
    }
    assert.equal(action, "search"); // 读取路径之外的提交会直接令测试失败。
    assert.equal(args.pageSize, 50); // 商品搜索、续读和单件对接回查使用相同的搜索页大小。
    if (search) return search(args, signal); // 用例可模拟官网确认、未确认或暂时无回包。
    return { current: args.current, total: 1, list: [{ id: 27, name: "硬壳本", goods_type: args.goods_type, user: { id: 9, nickname: "纸品店9", agent_key: "paper-9" }, cost_price: "3", stock_count: 8, child: null, status: 1 }] }; // 有资格单项或批量对接。
  };
  const destroy = context.openSquarePanel(root, "square", gateway, () => {}); // 从实际入口打开，包含只读回查和面板关闭路径。
  const footer = [...root.descendants()].find(node => node.tag === "footer"); // 检查它是否随名单或商品切换。
  const find = (tag, label) => [...root.descendants()].find(node => node.tag === tag && node.textContent === label); // 精确区分商家、商品和同名按钮。
  const field = label => [...root.descendants()].find(node => node.tag === "label" && node.children[0]?.textContent === label)?.children[1]; // 按用户看见的名称找输入框。
  const fill = (label, value) => { const control = field(label); control.value = value; control.fire("input"); }; // 连带更新自动模式与续读状态。
  const click = async (name, scope = root) => {
    const button = [...scope.descendants()].find(node => node.tag === "button" && node.textContent === name); // 支持在同名商品的指定行内操作。
    assert.ok(button && !button.disabled && !button.hidden, name); button.fire("click"); await settle(); // 用户只能点启用的按钮。
  };
  const row = id => [...root.descendants()].find(node => node.tag === "tr" && [...node.descendants()].some(child => child["aria-label"]?.endsWith(" #" + id))); // 使用真实的商品编号，重名仍能分辨。
  function emit(target, name) {
    const event = new Event(name); Object.defineProperty(event, "isTrusted", { value: true }); target.dispatchEvent(event); // 模拟来自浏览器的前后台切换事件。
  }
  function away() {
    focused = false; emit(window, "blur"); document.visibilityState = "hidden"; document.hidden = true; emit(document, "visibilitychange"); // 打开官网表单后广场标签不可见。
  }
  function back() {
    document.visibilityState = "visible"; document.hidden = false; emit(document, "visibilitychange"); focused = true; emit(window, "focus"); // 两个返回事件只能触发一次查询。
  }
  return { calls, previews, messages, root, footer, find, field, fill, click, row, away, back, destroy }; // 用例只依赖用户可见状态与模拟官网请求。
}

test("广场自动模式在商家和卡密间切换，指定页段可改变每批页数续读", async () => {
  const ui = setup(); // 初始词为空，应提供商家入口。
  assert.equal(ui.field("搜索对象").value, "auto"); assert.ok(ui.find("button", "读取商家")); // 已准备好默认查询。
  ui.fill("起始页", "3"); ui.fill("结束页", "5"); await ui.click("读取商家"); // 初次只读一页。
  assert.ok(ui.find("a", "纸品店41")); assert.equal(ui.footer.hidden, true); // 商家列表隐藏商品操作条。
  assert.equal(ui.find("button", "对接"), undefined); assert.equal(ui.find("button", "全选筛选结果").hidden, true); // 名单也没有单项对接或勾选入口。
  assert.equal(ui.find("a", "纸品店41").href, "https://wzyp.cn/merchant/my_parent/parent_goods?agent_key=paper-41"); // 每张名片链接到自己的官网商品页。
  ui.fill("每次读取（页）", "4"); await ui.click("继续读取"); // 本批最多四页，但只能读到指定第 5 页。
  assert.deepEqual(ui.calls.map(([action, page]) => [action, page]), [["merchants", 3], ["merchants", 4], ["merchants", 5]]); // 不回读第 1、2 页，不越过末页。
  assert.match(ui.root.textContent, /已读 60\/200 家/u); assert.equal(ui.find("button", "继续读取").hidden, true); // 已确认三页名片。
  ui.fill("起始页", "1"); ui.fill("结束页", ""); ui.fill("广场搜索", "硬壳本"); await ui.click("搜索商品"); // 自动转为卡密。
  assert.deepEqual(ui.calls.at(-1), ["search", 1, "card", "硬壳本"]); assert.equal(ui.footer.hidden, false); // 商品操作条恢复。
  ui.fill("广场搜索", ""); ui.fill("每次读取（页）", "1"); await ui.click("读取商家"); // 清空后再次读取名片。
  assert.equal(ui.calls.at(-1)[0], "merchants"); assert.equal(ui.footer.hidden, true); // 已读的卡密行不残留于名单。
});

test("商品名和单项对接分别导航与打开官网表单，商家链接和批量核对仍独立", async () => {
  const ui = setup(); ui.fill("广场搜索", "硬壳本"); await ui.click("搜索商品"); // 列表里存在同一条用于两种操作的测试商品。
  assert.equal(ui.find("a", "纸品店9").href, "https://wzyp.cn/merchant/my_parent/parent_goods?agent_key=paper-9"); // 商家列直达货源商商品。
  await ui.click("硬壳本"); await ui.click("对接"); // 两个入口只要求打开站内页面。
  assert.deepEqual(ui.messages.map(m => [m.op, m.target.id, m.target.agentKey, m.target.intent]), [
    ["square-open-product", 27, "paper-9", "locate"], ["square-open-product", 27, "paper-9", "connect"] // 目标商家、商品和动作均准确。
  ]);
  assert.deepEqual(ui.previews, []); await ui.click("全选筛选结果"); await ui.click("批量对接"); // 单项不会经过简化批量表单。
  assert.deepEqual(ui.previews, [[27]]); assert.equal(ui.messages.length, 2); assert.equal(ui.calls.length, 1); // 批量预览既不导航，也不提交或重复查询。
});

function goodsPage(args, total, linked = new Set()) {
  const first = (args.current - 1) * args.pageSize + 1; // 按搜索请求的页长生成商品，独立于本地表格页码。
  const list = [];
  for (let id = first; id <= total && id < first + args.pageSize; id++) {
    list.push({ id, name: "硬壳本", goods_type: args.goods_type, user: { id, nickname: "纸品店" + id, agent_key: "paper-" + id }, cost_price: "3", stock_count: 8, child: linked.has(id) ? { id: 800 + id } : null, status: 1 }); // 不同商家出售同名商品。
  }
  return { current: args.current, total, list }; // 每次生成独立回包，防止模拟官网提前改写旧结果。
}

function status(ui, id) {
  const row = ui.row(id); assert.ok(row, "找不到商品 #" + id); // 断言当前界面中的目标身份。
  return row.cells.at(-2).firstChild.textContent; // 只读对接状态徽标，旁边的核对按钮不属于状态文字。
}

function deferred() {
  let resolve;
  const promise = new Promise(accept => { resolve = accept; }); // 由用例控制导航、回查的先后顺序。
  return { promise, resolve };
}

test("单次操作随机选一种动效，首页回包修正批次总页数，静态操作不重新请求", async () => {
  const samples = [0, .5, .999]; // 三次主动读取应分别得到圆环、跳点、短柱。
  const first = deferred(), second = deferred(); // 控制前两页的回包时刻。
  const ui = setup({ random: () => samples.shift(), search: async args => {
    if (args.current === 1) await first.promise; // 点击后先等待，验证反馈无须等到回包。
    if (args.current === 2) await second.promise; // 留出观察首页真实进度的窗口。
    return goodsPage(args, 153); // 四个搜索页，最后一页只有三件。
  } });
  ui.fill("广场搜索", "本"); ui.fill("每次读取（页）", "5");
  const start = ui.find("button", "搜索商品"); // 使用和用户相同的发起按钮。
  const meter = [...ui.root.descendants()].find(item => item.className === "batch-meter");
  await ui.click("搜索商品");
  assert.equal(start["aria-busy"], "true"); assert.equal(start["data-motion"], "ring");
  assert.equal(meter.hidden, false); assert.equal(meter.textContent, "本批已读 0 / 5 页"); // 等待时不会虚报进度。
  first.resolve(); await settle();
  assert.equal(meter.textContent, "本批已读 1 / 4 页"); assert.equal(meter["aria-valuenow"], "1");
  assert.equal(meter["aria-valuemax"], "4"); assert.equal(start["data-motion"], "ring");
  second.resolve(); await settle();
  assert.equal(meter.textContent, "本批已读 4 / 4 页"); assert.equal(start["aria-busy"], "false");
  assert.match(ui.root.textContent, /已读 153\/153 件/u); // 进度按搜索页计，件数按真实回包累加。
  ui.fill("在已读结果中找", "硬壳本"); await ui.click("我的成本价 ↕"); await ui.click("下一页");
  assert.ok(ui.row(21)); assert.equal(ui.calls.length, 4); assert.equal(samples.length, 2); // 本地筛选、排序、翻页均不占用请求或动效。
  ui.fill("每次读取（页）", "1"); await ui.click("搜索商品");
  assert.equal(start["data-motion"], "dots"); assert.equal(meter.hidden, true); // 新任务不会沿用已完成的进度条。
  ui.fill("每次读取（页）", "5"); await ui.click("继续读取");
  assert.equal(ui.find("button", "继续读取")["data-motion"], "bars");
  assert.equal(meter.textContent, "本批已读 3 / 3 页"); // 续读以本批页数计量。
  ui.destroy();
});

test("停止或遇到限制时立即收起进度与按钮动画，不再追加请求", async () => {
  for (const stop of [true, false]) {
    const pending = deferred(); // 确认首页后再让第二页停止或失败。
    const ui = setup({ search: async (args, signal) => {
      if (args.current === 1) return goodsPage(args, 105); // 共三个搜索页，首批已确认五十件。
      await pending.promise; signal.throwIfAborted(); throw new Error("访问受限，已停止。");
    } });
    ui.fill("广场搜索", "本"); ui.fill("每次读取（页）", "3"); await ui.click("搜索商品");
    const meter = [...ui.root.descendants()].find(item => item.className === "batch-meter");
    assert.equal(meter.textContent, "本批已读 1 / 3 页");
    if (stop) await ui.click("停止读取"); // 工作流只保留已成功确认的页。
    pending.resolve(); await settle();
    assert.equal(meter.hidden, true); assert.equal(meter.parent["data-running"], false);
    assert.equal(ui.find("button", "搜索商品")["aria-busy"], "false");
    assert.match(ui.root.textContent, stop ? /已停止，已读内容/u : /访问受限/u);
    assert.match(ui.root.textContent, /已读 50\/105 件/u); // 停止或限制都只保留已确认的首个搜索页。
    assert.ok(ui.row(20)); assert.equal(ui.row(21), undefined); // 本地第一页仍然展示二十件。
    await ui.click("下一页"); await ui.click("下一页"); // 已读部分可离线翻到本地第三页。
    assert.ok(ui.row(50)); assert.equal(ui.row(51), undefined); assert.equal(ui.calls.length, 2); // 翻页不会请求第三个搜索页。
    ui.destroy();
  }
});

test("打开官网对接并真正返回后只核查原商品，保留查询、筛选、勾选、滚动位置与续读", async () => {
  const linked = new Set();
  const ui = setup({ search: args => goodsPage(args, 103, linked) });
  ui.fill("广场搜索", "硬壳本"); ui.fill("每次读取（页）", "2"); await ui.click("搜索商品"); // 两个搜索页共一百件。
  assert.match(ui.root.textContent, /搜索第 1–2 页/u); assert.match(ui.root.textContent, /50 件\/页/u); // 读数明确区分搜索页和本地页。
  ui.fill("在已读结果中找", "硬壳本"); await ui.click("下一页"); await ui.click("下一页"); // 本地第 3 页横跨搜索第 1、2 页。
  assert.ok(ui.row(41)); assert.ok(ui.row(60)); assert.equal(ui.row(61), undefined); // 本地表格仍按二十件分页。
  const grid = [...ui.root.descendants()].find(node => node.className === "grid"); grid.scrollTop = 180;
  const peerBox = ui.row(53).cells[0].children[0]; peerBox.checked = true; peerBox.fire("change"); // 留一件同名商品待批量操作。
  await ui.click("硬壳本", ui.row(52)); ui.away(); ui.back(); await settle(); // 仅定位商品名称的标签不触发自动回查。
  await ui.click("对接", ui.row(52)); ui.back(); await settle(); // 当前广场尚未隐藏，单独焦点信号不应请求。
  assert.equal(ui.calls.length, 2);
  ui.away(); linked.add(52); linked.add(53); await settle(); // 官网两条同名记录都变了，工作台只能刷新刚才操作的编号。
  assert.equal(ui.calls.length, 2); ui.back(); await settle();
  assert.deepEqual(ui.calls, [["search", 1, "card", "硬壳本"], ["search", 2, "card", "硬壳本"], ["search", 2, "card", "硬壳本"]]);
  assert.equal(status(ui, 52), "已对接"); assert.equal(status(ui, 53), "未对接"); // 同名且同页的其他商家仍采用原列表状态。
  assert.ok([...ui.row(52).descendants()].some(node => node.tag === "button" && node.textContent === "再次核对" && !node.disabled));
  assert.ok(![...ui.row(52).descendants()].some(node => node.tag === "button" && node.textContent === "对接" && !node.disabled)); // 成功后不能误提交第二次。
  assert.equal(ui.field("广场搜索").value, "硬壳本"); assert.equal(ui.field("在已读结果中找").value, "硬壳本");
  assert.equal(grid.scrollTop, 180); assert.equal(ui.row(53).cells[0].children[0].checked, true);
  assert.match(ui.root.textContent, /结果页 3 \/ 5/u); assert.match(ui.root.textContent, /已读 100\/103 件/u); // 回查未推进搜索页码。
  ui.away(); ui.back(); await settle(); assert.equal(ui.calls.length, 3); // 无待核对目标，再次交替打开标签不轮询。
  await ui.click("继续读取"); assert.equal(ui.calls[3][1], 3); assert.match(ui.root.textContent, /已读 103\/103 件/u); // 原来的续读和勾选仍可用。
  ui.destroy();
});

test("官网明确未对接、条目移页及查询失败区分显示，支持手动重试", async () => {
  let response = "未对接";
  const ui = setup({ search: args => {
    if (response === "报错") throw new Error("官网暂时无法读取"); // 失败不能沿用上一轮的确定状态。
    const page = goodsPage(args, 2, response === "成功" ? new Set([1]) : new Set());
    if (response === "移页") { page.list.shift(); page.total = 1; } // 原位置只剩另一件同名商品。
    return page;
  } });
  ui.fill("广场搜索", "硬壳本"); await ui.click("搜索商品"); await ui.click("对接", ui.row(1));
  ui.away(); ui.back(); await settle(); assert.equal(status(ui, 1), "未对接"); // 用户只打开表单后取消。
  assert.equal(ui.calls.length, 2);
  for (const issue of ["移页", "报错"]) {
    response = issue; await ui.click("再次核对", ui.row(1)); // 失败后同一个入口仍可重试。
    assert.match(ui.row(1).textContent, /待核实/u); assert.equal(status(ui, 2), "未对接");
  }
  response = "成功"; await ui.click("再次核对", ui.row(1)); assert.equal(status(ui, 1), "已对接");
  assert.equal(ui.calls.length, 5); assert.equal(ui.messages.length, 1); // 三次手动核查均为只读，没重开对接窗口。
  ui.destroy();
});

test("导航回执晚于返回时仍核查一次，旧查询被替换或官网页未打开时丢弃目标", async () => {
  const opened = deferred();
  const ui = setup({ search: args => goodsPage(args, 2), openOfficial: () => opened.promise });
  ui.fill("广场搜索", "文具"); await ui.click("搜索商品"); await ui.click("对接", ui.row(1));
  ui.away(); ui.back(); await settle(); opened.resolve({ ok: true }); await settle();
  assert.deepEqual(ui.calls, [["search", 1, "card", "文具"], ["search", 1, "card", "文具"]]); // 返回事件早于导航回执也能安排回读。
  ui.destroy();
  const old = deferred();
  const changed = setup({ search: args => goodsPage(args, 2), openOfficial: () => old.promise });
  changed.fill("广场搜索", "旧查询"); await changed.click("搜索商品"); await changed.click("对接", changed.row(1));
  changed.fill("广场搜索", "新查询"); await changed.click("搜索商品"); changed.away(); old.resolve({ ok: true }); changed.back(); await settle();
  assert.deepEqual(changed.calls.map(call => call[3]), ["旧查询", "新查询"]); // 旧导航回执不能套用到包含同编号的新查询。
  changed.destroy();
  const failed = setup({ search: args => goodsPage(args, 2), openOfficial: () => ({ ok: false }) });
  failed.fill("广场搜索", "硬壳本"); await failed.click("搜索商品"); await failed.click("对接", failed.row(1));
  failed.away(); failed.back(); await settle(); assert.equal(failed.calls.length, 1); // 官网页未打开就不存在待核对操作。
  failed.destroy();
});

test("关掉弹窗取消正在等待的回查，迟到的官方状态不能重绘旧行", async () => {
  const pending = deferred(); let checkSignal, wait = false; // 查询加载立即返回，关窗时的核查由用例控制。
  const ui = setup({ search: async (args, signal) => {
    if (wait) { checkSignal = signal; await pending.promise; } // 迟到回执沿用当时请求的页码和页长。
    return goodsPage(args, 2, wait ? new Set([1]) : new Set());
  } });
  ui.fill("广场搜索", "硬壳本"); await ui.click("搜索商品"); await ui.click("对接", ui.row(1));
  ui.away(); wait = true; ui.back(); await settle(); assert.ok(checkSignal && !checkSignal.aborted);
  ui.destroy(); assert.equal(checkSignal.aborted, true); // 查询停止，不涉及官网写请求。
  pending.resolve(); await settle(); ui.away(); ui.back(); await settle();
  assert.equal(ui.row(1), undefined); assert.equal(ui.calls.length, 2); // 监听已注销，迟到结果不能恢复已销毁弹窗。
});

test("续读占用时推迟单件回查，更新后按原对接筛选隐藏目标并给出确认提示", async () => {
  const continuation = deferred(), linked = new Set(); // 让第 2 页读取横跨离开和切回。
  const ui = setup({ search: async args => {
    if (args.current === 2) await continuation.promise; // 第二个搜索页只有一件商品。
    return goodsPage(args, 51, linked);
  } });
  ui.fill("广场搜索", "硬壳本"); await ui.click("搜索商品"); ui.fill("对接状态", "no");
  await ui.click("对接", ui.row(2)); await ui.click("继续读取"); // 用户点击续读时，官网确认尚未反馈给插件。
  ui.away(); linked.add(2); ui.back(); await settle();
  assert.deepEqual(ui.calls.map(call => call[1]), [1, 2]); // 正在读取第 2 页时不并发请求第 1 页。
  continuation.resolve(); await settle();
  assert.deepEqual(ui.calls.map(call => call[1]), [1, 2, 1]); // 续读完毕后自动处理待核对目标。
  assert.equal(ui.row(2), undefined); assert.equal(status(ui, 1), "未对接"); // 原「未对接」筛选即时生效。
  assert.equal(ui.field("对接状态").value, "no"); assert.match(ui.root.textContent, /硬壳本.*官网显示已对接/u); // 即使原行消失仍说明核对结果。
  ui.fill("对接状态", "yes"); assert.equal(status(ui, 2), "已对接"); assert.equal(ui.calls.length, 3); // 改筛选只用本地已核对记录。
  ui.destroy();
});

test("待核实的商品被当前筛选隐藏后，仍能从状态提示只复查该商品", async () => {
  let moved = false;
  const ui = setup({ search: args => {
    const page = goodsPage(args, 2); // 两件同名商品，分别属于不同商家。
    if (moved) { page.list.shift(); page.total = 1; } // 跳去官网期间目标移走，原页只返回同名商品。
    return page;
  } });
  ui.fill("广场搜索", "硬壳本"); await ui.click("搜索商品"); ui.fill("对接状态", "no");
  await ui.click("对接", ui.row(1)); ui.away(); moved = true; ui.back(); await settle();
  assert.equal(ui.row(1), undefined); assert.equal(status(ui, 2), "未对接"); // 未核实状态要遵循现有筛选。
  const notice = [...ui.root.descendants()].find(node => node.className === "note");
  assert.match(notice.textContent, /待核实/u); moved = false; await ui.click("再次核对", notice);
  assert.equal(status(ui, 1), "未对接"); assert.equal(ui.field("对接状态").value, "no"); // 无需切换筛选便能从官网确认后重新显示。
  assert.equal(ui.calls.length, 3); assert.equal(ui.messages.length, 1); // 顶部按钮仅请求目标原页一次。
  ui.destroy();
});
