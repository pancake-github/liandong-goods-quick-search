import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../square-extension/square-layout.js", import.meta.url), "utf8"); // 直接加载扩展的实际布局代码。
const settle = () => new Promise(resolve => setImmediate(resolve)); // 等待事件监听启动的异步窗口操作完成。

class Surface extends EventTarget {
  constructor(height = 400, total = height) {
    super(); // 使用原生事件派发、取消和解绑机制。
    this.clientHeight = height; this.scrollHeight = total; this.position = 0; // 模拟内容与可视区域的高度。
    this.children = new Map(); this.classes = new Set(); // 记录当前子控件和布局样式。
    this.classList = {
      add: name => this.classes.add(name), // 设置初始弹窗样式。
      toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name) // 记录窗口展开与筛选显示状态。
    };
  }
  get scrollTop() { return this.position; } // 暴露当前滚动位置。
  set scrollTop(value) { this.position = Math.min(Math.max(value, 0), this.scrollHeight - this.clientHeight); } // 限制在可滚动范围内。
  querySelector(selector) { return this.children.get(selector) || null; } // 按选择器获取模拟子控件。
  getRootNode() { return { activeElement: null }; } // 鼠标悬停无需先取得输入焦点。
  setAttribute(name, value) { this[name] = value; } // 记录工作台设置的可访问属性。
}

function setup(enter = async () => true) {
  let time = 12_000; // 给每个弹窗独立的时钟，事件间隔不用实际等待。
  const advance = milliseconds => { time += milliseconds; }; // 控制浏览器还原与收到 cancel 之间的时间。
  const createLayout = runInNewContext(script + "\ncreateSquareLayout", { AbortController, Date: { now: () => time } }); // 用测试时钟驱动实际布局。
  const dialog = new Surface(), header = new Surface(), content = new Surface(), grid = new Surface(200, 800); // 默认仅结果表格可滚动。
  grid.children.set("tbody tr", {}); content.children.set(".grid", grid); // 标记存在一行实际结果。
  const controls = [], notices = [], calls = []; // 分别观察控件、报错和窗口请求。
  let leave; // 由 Edge 窗口会话通知工具外部退出。
  header.insertBefore = control => controls.push(control); // 收集插入标题栏的操作按钮。
  const button = label => controls.find(control => !control.hidden && control.textContent === label); // 按可见文字使用工作台。
  const view = { button(title, kind, action) {
    const control = Object.assign(new Surface(), { textContent: title }); // 模拟浏览器按钮起始状态。
    control.click = () => control.disabled ? undefined : action(); // 与浏览器相同，禁用期间不能重复点击。
    return control;
  } };
  const createSession = onLeave => {
    leave = onLeave; // 允许测试模拟 F11 等外部退出通知。
    return {
      enter: () => { calls.push("enter"); return enter(); }, // 使用指定回执或正常立即成功。
      exit: async () => { calls.push("exit"); }, // 核对工作台何时还原 Edge 窗口。
      destroy: () => { calls.push("destroy"); } // 核对关闭时把清理责任移交窗口会话。
    };
  };
  const layout = createLayout(dialog, header, content, view, message => notices.push(message), createSession); // 手动与触底使用同一会话。
  layout.setScreen(true); // 第一次打开搜索结果。
  function wheel(deltaY, time, options = {}) {
    const { path = [header, dialog], isTrusted = true, ...rest } = options; // 默认模拟实际用户悬停标题处滚动。
    const event = new Event("wheel", { cancelable: true }); // 可检查滚轮是否会传给网页。
    Object.assign(event, { deltaY, deltaX: 0, deltaMode: 0, composedPath: () => path, ...rest }); // 指定方向、单位和鼠标位置。
    Object.defineProperty(event, "timeStamp", { value: time }); // 区分真实独立滚动与触控板惯性尾段。
    Object.defineProperty(event, "isTrusted", { value: isTrusted }); // Node 测试专用，Edge 会自行决定该值。
    dialog.dispatchEvent(event); // 执行生产滚轮处理程序。
    return event.defaultPrevented; // 为 true 表示浏览器不会再滚外层页面。
  }
  return { dialog, content, grid, button, notices, calls, leave, layout, wheel, advance }; // 每次创建独立测试会话。
}

test("手动全屏进入 Edge 窗口会话，结果触底后返回筛选仍可保持全屏", async () => {
  const { dialog, button, wheel, layout, calls } = setup();
  await button("全屏").click(); // 从显示筛选的普通窗口进入全屏。
  assert.ok(button("退出全屏")); assert.ok(!button("返回筛选")); // 手动展开没有自动收起筛选栏。
  wheel(800, 10); // 结果触底，此时已有全屏会话。
  assert.ok(button("退出全屏")); assert.ok(button("返回筛选")); // 两个操作独立可用。
  await button("返回筛选").click();
  assert.ok(!button("返回筛选")); assert.ok(dialog.classes.has("square-maximized")); // 仅展开筛选区。
  assert.deepEqual(calls, ["enter"]); // 没有重复申请全屏或提前退出。
  await button("退出全屏").click();
  assert.deepEqual(calls, ["enter", "exit"]); assert.ok(button("全屏")); // 手动退出进入前的窗口。
  assert.ok(!dialog.classes.has("square-maximized")); assert.equal(layout.restore(), false); // 普通布局下 Esc 继续归工作台处理。
});

test("悬停即可滚结果，触底进入窗口全屏，到顶后三次独立上滚才退出", async () => {
  const { dialog, content, grid, wheel, button, calls } = setup();
  assert.equal(wheel(120, 0), true); assert.equal(grid.scrollTop, 120); assert.equal(content.scrollTop, 0); // 未点击结果表也没有滚动外层页面。
  wheel(600, 200); await settle(); // 这一下触底就会申请 Edge 窗口全屏。
  assert.deepEqual(calls, ["enter"]); assert.ok(button("返回筛选")); assert.ok(button("退出全屏"));
  wheel(-800, 300); assert.equal(grid.scrollTop, 0); // 列表滚回顶部的这一下不计入三次。
  for (const time of [305, 315, 335, 345]) wheel(-4, time); // 同一段惯性不足以退出全屏。
  wheel(-100, 460); wheel(-100, 580); assert.ok(dialog.classes.has("square-results-only"));
  assert.deepEqual(calls, ["enter"]); // 第二下之后窗口继续全屏。
  wheel(-100, 705); await settle();
  assert.deepEqual(calls, ["enter", "exit"]); assert.ok(!dialog.classes.has("square-maximized")); // 第三下同时恢复筛选和窗口。
});

test("脚本合成的滚轮不会触发窗口全屏，之后的实际滚动仍可进入", async () => {
  const { dialog, grid, wheel, calls } = setup();
  grid.scrollTop = grid.scrollHeight - grid.clientHeight; // 模拟结果已经滚到末行。
  wheel(120, 100, { isTrusted: false }); await settle();
  assert.deepEqual(calls, []); assert.ok(!dialog.classes.has("square-results-only"));
  wheel(120, 250); await settle();
  assert.deepEqual(calls, ["enter"]); assert.ok(dialog.classes.has("square-results-only")); // 后续用户手势保持可用。
});

for (const mode of ["手动", "触底"]) {
  test(mode + "全屏可通过工作台 Esc 退出，Edge 外部退出也会同步按钮和筛选", async () => {
    const { dialog, button, wheel, calls, leave, layout } = setup();
    const enter = () => mode === "手动" ? button("全屏").click() : wheel(800, 100); // 同一验证覆盖两种进入方式。
    await enter(); await settle(); assert.ok(button("退出全屏"));
    assert.equal(layout.restore(), true); await settle(); // 模拟工作台收到 Esc。
    assert.deepEqual(calls, ["enter", "exit"]); assert.ok(button("全屏")); assert.ok(!button("返回筛选"));
    await enter(); await settle(); leave(); // 外部已经退出，模拟窗口会话送达通知。
    assert.ok(button("全屏")); assert.ok(!dialog.classes.has("square-maximized")); assert.ok(!button("返回筛选"));
    assert.deepEqual(calls, ["enter", "exit", "enter"]); assert.equal(layout.restore(), false); // 不重复向 Edge 发送退出请求。
  });
}

for (const first of ["Edge 先通知外部退出", "工作台先处理 Esc"]) {
  test(first + "时只消费一次迟到的 cancel，超过间隔仍可直接关闭", async () => {
    const { layout, button, leave, advance, calls } = setup();
    assert.equal(layout.restoreOnCancel(), false); // 初次打开的普通弹窗应正常响应关闭。
    async function exitFullscreen() {
      await button("全屏").click(); // 每次进入全屏后模拟两种实际退出顺序。
      if (first === "Edge 先通知外部退出") leave(); // Edge 已完成窗口还原。
      else { assert.equal(layout.restoreOnCancel(), true); await settle(); } // 原生 dialog 首先收到 Esc，工作台通过 cancel 入口完成还原。
    }
    await exitFullscreen(); assert.ok(button("全屏")); // 界面已经回到普通窗口。
    assert.equal(layout.restore(), false); // 常规还原与 dialog.cancel 的保护窗口各有语义。
    assert.equal(layout.restoreOnCancel(), true); // 同一次 Esc 随后派发的 cancel 应保留弹窗。
    assert.equal(layout.restoreOnCancel(), false); // 仅消费一条迟到事件，下一个独立 cancel 可以关闭。
    await exitFullscreen(); advance(2_000); // 时间已经明显超过一次按键的事件间隔。
    assert.equal(layout.restoreOnCancel(), false); // 即使之前没有迟到事件，也不能吞掉新的关闭操作。
    const expected = first === "Edge 先通知外部退出" ? ["enter", "enter"] : ["enter", "exit", "enter", "exit"];
    assert.deepEqual(calls, expected); // 同一个 Esc 绝不触发二次退出请求。
  });
}

test("申请全屏被拒绝或报错均可重试，成功后才显示退出按钮", async () => {
  const outcomes = [false, new Error("Edge 拒绝请求"), true]; // 分别模拟后台回绝、通信异常、成功。
  const { dialog, button, calls, notices } = setup(async () => {
    const result = outcomes.shift(); // 每次发起申请使用下一个回执。
    if (result instanceof Error) throw result;
    return result;
  });
  for (let attempt = 1; attempt <= 2; attempt++) {
    await button("全屏").click();
    assert.ok(button("全屏")); assert.ok(!button("退出全屏")); assert.ok(!dialog.classes.has("square-maximized"));
    assert.equal(notices.length, attempt); assert.ok(notices.at(-1).length > 0); // 用户可看到当前失败的原因。
  }
  await button("全屏").click(); assert.ok(button("退出全屏")); assert.deepEqual(calls, ["enter", "enter", "enter"]);
});

test("触底进入全屏尚待确认时返回筛选，迟到的成功回执不会重新放大窗口", async () => {
  let approve; // 人为延迟后台首次进入全屏的确认。
  const { dialog, button, calls, wheel, notices } = setup(() => new Promise(resolve => { approve = resolve; }));
  wheel(800, 0); assert.ok(button("全屏").disabled); button("全屏").click(); // 切换期间重复点击也只能发出一次请求。
  await button("返回筛选").click(); approve(true); await settle();
  assert.deepEqual(calls, ["enter", "exit"]); assert.ok(!button("退出全屏")); assert.equal(button("全屏").disabled, false);
  assert.ok(!dialog.classes.has("square-maximized")); assert.deepEqual(notices, []); // 旧回执不覆盖新界面。
});

test("关闭会释放会话，迟到的进入回执不改动关闭后的界面", async () => {
  const confirmed = setup(); await confirmed.button("全屏").click();
  confirmed.layout.destroy(); assert.deepEqual(confirmed.calls, ["enter", "destroy"]); // 关闭时让会话还原进入前的窗口。
  let approve; // 第二个弹窗在后台申请完成前关闭。
  const pending = setup(() => new Promise(resolve => { approve = resolve; }));
  const entering = pending.button("全屏").click(); pending.layout.destroy(); approve(true); await entering;
  assert.deepEqual(pending.calls, ["enter", "destroy"]); assert.ok(!pending.button("退出全屏"));
  assert.ok(!pending.dialog.classes.has("square-maximized")); assert.deepEqual(pending.notices, []);
  assert.equal(pending.wheel(800, 200), false); assert.equal(pending.grid.scrollTop, 0); // 已关闭的面板不会响应新滚轮事件。
});

test("窄窗先滚工作区，短列表与无结果不会触发自动全屏", async () => {
  const { button, content, grid, wheel, calls } = setup();
  content.scrollHeight = 700; wheel(100, 10); assert.equal(content.scrollTop, 100); assert.equal(grid.scrollTop, 0); // 标题处滚动先显示下面的筛选控件。
  wheel(300, 120); await settle(); assert.ok(button("返回筛选")); // 外层工作区触底也能切换到结果。
  await button("返回筛选").click(); content.scrollHeight = content.clientHeight; grid.scrollHeight = grid.clientHeight;
  wheel(120, 250); assert.ok(!button("返回筛选")); // 已能完整显示时不申请全屏。
  grid.children.delete("tbody tr"); grid.scrollHeight = 900; wheel(1000, 400);
  assert.ok(!button("返回筛选")); assert.deepEqual(calls, ["enter", "exit"]); // 空状态也不会自动全屏。
});

test("子表格和报表文本可独立滚动，缩放及横向滚轮仍交给浏览器", () => {
  const { dialog, grid, button, layout, wheel, calls } = setup();
  assert.equal(wheel(240, 10, { ctrlKey: true }), false); assert.equal(wheel(3, 20, { deltaX: 150 }), false); // 保留浏览器缩放和横向滚动。
  const textarea = new Surface(50, 200); textarea.matches = selector => selector.includes("textarea"); // 模拟可滚动的报表文本。
  wheel(400, 25, { path: [textarea, dialog] }); assert.equal(textarea.scrollTop, 150); assert.equal(grid.scrollTop, 0); // 嵌套区域触底不影响结果。
  layout.setScreen(false); wheel(800, 30); assert.equal(grid.scrollTop, 600); assert.ok(!button("返回筛选")); // 子页滚动不隐藏编辑控件。
  layout.destroy(); assert.equal(wheel(-800, 60), false); assert.equal(grid.scrollTop, 600); assert.deepEqual(calls, ["destroy"]); // 关闭后滚轮监听解除。
});
