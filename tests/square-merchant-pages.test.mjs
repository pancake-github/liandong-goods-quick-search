import assert from "node:assert/strict"; // 只检查模拟名片的读取范围和字段。
import { readFileSync } from "node:fs"; // 使用实际发布目录中的业务脚本。
import test from "node:test"; // 与其余测试一起运行。
import { createContext, runInContext } from "node:vm"; // 所有输入均来自隔离的虚构官网。
import { webcrypto } from "node:crypto"; // 为站点适配器提供等同浏览器的摘要功能。
import { squareTestNavigator } from "./fixtures/square-shop.mjs"; // 广场读取和商家定位共用浏览器的排队规则。

function environment(globals = {}) {
  const context = createContext({ URL, URLSearchParams, navigator: squareTestNavigator(), ...globals }); // 不赋予任何真实浏览器会话。
  for (const file of ["catalog.js", "client.js", "workflow.js"]) {
    const path = new URL("../square-extension/" + file, import.meta.url); // 与项目主测试使用同一版实现。
    runInContext(readFileSync(path, "utf8"), context, { filename: file }); // 每个测试独立运行。
  }
  return context; // 只向当前测试开放业务入口。
}

function directory(total = 69, respond = page => page) {
  const context = environment(), calls = []; // 单独观察每一页的官方查询参数。
  const model = context.createSquareCatalog(); // 采用实际名片字段规则。
  const cards = Array.from({ length: total }, (_, i) => ({
    id: i + 500, user: { id: i + 200, agent_key: "店" + i, nickname: "同名手作社" },
    goods_count: i, title: "手作名片", private_info: "无关字段"
  })); // 刻意使用同名商家，只有商家身份或名片编号可以去重。
  const request = async (action, args) => {
    assert.equal(action, "merchants"); // 不借用商品关键词、店铺信息或写接口。
    calls.push({ ...args }); // 留下一份普通 JS 对象供断言。
    const offset = (args.current - 1) * args.pageSize; // 模拟官方名片列表的每页 20 家。
    return respond({ current: args.current, total: cards.length, list: cards.slice(offset, offset + args.pageSize) }); // 可单独模拟某页的格式、缺项或缺总数。
  };
  const tasks = context.createSquareTasks("square", model, request); // 和真实工作台共用分页逻辑。
  const batch = (first, last, word = "") => ({ query: tasks.query("merchant", word, null, first, last), rows: [], groups: new Map(), through: 0, done: false }); // 直接从任意合法页开始。
  return { tasks, calls, cards, batch, model }; // 不访问官网。
}

const active = () => new AbortController().signal; // 每次点击新建停止信号。
const quiet = () => {}; // 模拟读取时无需输出明细。

test("第五页混有缺昵称、缺标识和空名片时，保留可展示的记录，续读进入第六页", async () => {
  const { tasks, cards, batch, calls } = directory(120); // 前四页共 80 张完整名片。
  cards[80] = { user: { agent_key: "有入口无昵称" }, goods_count: 2 }; // 官网提供了可核对的跳转目标。
  cards[81] = { user: { nickname: "仅昵称的手作社" }, goods_count: 7 }; // 可展示原文，不能从昵称猜商家入口。
  cards[82] = { user: { nickname: "仅昵称的手作社" }, goods_count: 9 }; // 同名且没有身份信息的两张名片不能合并。
  cards[83] = null; // 没有可展示或定位的字段。
  cards[84] = {}; // 没有昵称、商家编号或名片编号。
  cards[105] = null; // 确认下一次续读的缺项数会累加。
  const result = batch(1, 6); // 与截图中从起始页 1 开始的操作相同。
  await tasks.read(result, 4, active(), quiet); // 首批只读前四页。
  assert.equal(result.rows.length, 80);
  await tasks.read(result, 1, active(), quiet); // 第五页有两张完全无数据的名片。
  assert.equal(result.through, 5); assert.equal(result.done, false);
  assert.equal(result.rows.length, 98); assert.equal(result.skippedMerchants, 2);
  const noNickname = result.rows.find(row => row.agentKey === "有入口无昵称");
  assert.ok(noNickname?.name.trim()); // 缺昵称时应有可理解的显示文本，链接目标沿用官网原值。
  assert.equal(noNickname.page, 5);
  const nameOnly = result.rows.filter(row => row.name === "仅昵称的手作社");
  assert.equal(nameOnly.length, 2); assert.notEqual(nameOnly[0].id, nameOnly[1].id);
  assert.ok(nameOnly.every(row => !row.agentKey && row.page === 5)); // 这些名片只能作为文字展示。
  await tasks.read(result, 1, active(), quiet); // 续读不得再次请求同一张异常名片。
  assert.deepEqual(calls.map(call => call.current), [1, 2, 3, 4, 5, 6]);
  assert.equal(result.rows.length, 117); assert.equal(result.skippedMerchants, 3);
  assert.equal(result.through, 6); assert.equal(result.done, true);
});

test("官网缺少总数且整页二十张空名片时，仍按原始分页长度进入下一页", async () => {
  const { tasks, cards, batch, calls } = directory(101, ({ current, list }) => ({ current, list })); // 官网不返回 total。
  cards.fill(null, 80, 100); // 第五页有二十条记录，但没有一条可展示。
  const result = batch(5); // 用户指定从第五页开始。
  await tasks.read(result, 1, active(), quiet);
  assert.equal(result.rows.length, 0); assert.equal(result.skippedMerchants, 20);
  assert.equal(result.through, 5); assert.equal(result.done, false); // 一整页未收录不等于到达末页。
  await tasks.read(result, 1, active(), quiet);
  assert.deepEqual(calls.map(call => call.current), [5, 6]);
  assert.equal(result.rows.length, 1); assert.equal(result.rows[0].page, 6);
  assert.equal(result.skippedMerchants, 20); assert.equal(result.done, true); // 第六页原始响应只有一条。
});

test("列表结构异常或官网返回错页时，保留已有记录、缺项统计及续读页码", async () => {
  for (const malformed of [page => ({ ...page, list: null }), page => ({ ...page, current: page.current + 1 })]) {
    let broken = true; // 模拟一次响应故障和随后恢复。
    const { tasks, cards, batch, calls } = directory(120, page => page.current === 5 && broken ? malformed(page) : page);
    cards[60] = null; // 先制造一个已经统计的缺项。
    const result = batch(4, 5); // 第四页的读取应正常提交。
    await tasks.read(result, 1, active(), quiet);
    await assert.rejects(tasks.read(result, 1, active(), quiet), /列表格式|页码不符/u);
    assert.equal(result.through, 4); assert.equal(result.done, false);
    assert.equal(result.rows.length, 19); assert.equal(result.skippedMerchants, 1); // 整页错误不能计作已读或跳过二十条。
    broken = false; // 同样的续读操作在响应恢复后只重试未确认页。
    await tasks.read(result, 1, active(), quiet);
    assert.deepEqual(calls.map(call => call.current), [4, 5, 5]);
    assert.equal(result.rows.length, 39); assert.equal(result.skippedMerchants, 1); assert.equal(result.done, true);
  }
});

test("商家页段从指定页起读，每次续读只到本次上限或指定终页", async () => {
  const { tasks, calls, batch } = directory(); // 四页同名商家。
  const result = batch("2", "3", "手作社"); // 用户可在商家模式填写本地名称条件。
  await tasks.read(result, 1, active(), quiet); // 读取第 2 页即停。
  assert.equal(result.through, 2); assert.equal(result.rows.length, 20); assert.equal(result.done, false);
  await tasks.read(result, 5, active(), quiet); // 实际只剩第 3 页。
  await tasks.read(result, 1, active(), quiet); // 已到终点后的读取也不能多发一次。
  assert.deepEqual(calls, [{ current: 2, pageSize: 20, tags_id: 0 }, { current: 3, pageSize: 20, tags_id: 0 }]); // 不访问第 1 页或第 4 页，也不发本地关键词。
  assert.equal(result.rows.length, 40); assert.equal(result.through, 3); assert.equal(result.done, true); assert.equal(result.total, 69);
  assert.equal(new Set(result.rows.map(row => row.id)).size, 40); // 同名商家保留不同的可定位身份。
  assert.equal(result.rows[0].agentKey, "店20"); assert.equal(result.rows[0].merchantId, 220);
  assert.equal(result.rows[0].goodsCount, 20); assert.equal(result.rows[0].description, "手作名片");
  assert.ok(!JSON.stringify(result.rows).includes("无关字段")); // 不保留外部账号字段。
  assert.throws(() => tasks.preview([result.rows[0]], result, {}), /商家名片/u); // 读取商家不能误进商品对接流程。
});

test("中途停止后从最后成功页继续，指定范围超过实际末页时自然结束", async () => {
  const { tasks, batch, calls } = directory(); // 最后一页仅 9 家。
  const result = batch(2, 8), controller = new AbortController(); // 用户要求到第 8 页，但网站只有 4 页。
  await assert.rejects(tasks.read(result, 5, controller.signal, () => { if (result.through === 2) controller.abort(); }), /aborted/iu); // 第一页段完成后停止。
  assert.equal(result.through, 2); assert.equal(result.rows.length, 20); // 已确认页仍有效。
  await tasks.read(result, 20, active(), quiet); // 从第三页续读。
  assert.deepEqual(calls.map(p => p.current), [2, 3, 4]); assert.equal(result.rows.length, 49); assert.equal(result.done, true);
});

test("起止页无效不访问官网，起始页超出实际范围不计入空页", async () => {
  const { batch, calls, tasks } = directory(); // 官网最多第 4 页。
  for (const [first, last] of [[0, 2], [2, 1], [1, 0], ["两页", 3], [1, 2.3], [1, "结束"]]) {
    assert.throws(() => batch(first, last), /正整数/u); // 校验通过前不得读取。
  }
  assert.equal(calls.length, 0);
  const result = batch(8, 10); // 不猜测商家广场固定的页数。
  await assert.rejects(tasks.read(result, 3, active(), quiet), /超出官网列表范围.*4 页/u);
  assert.equal(result.through, 0); assert.equal(result.rows.length, 0); assert.equal(result.done, true);
  assert.deepEqual(calls.map(p => p.current), [8]); // 不跳回首页代替用户所选页。
});

test("货源定位仅使用原商品链接并校验独立的商家身份字段", () => {
  const { model, tasks } = directory(); // 商家和商品的站内身份有不同语义。
  const item = { id: 5, name: "手作纸", user: { id: 7, nickname: "纸店", agent_key: "00123" }, user_id: 7, child: { link: "/item/child" } };
  const q = tasks.query("card", "手作纸"); // 明确的货源搜索。
  const row = model.row(item, q, 2, new Map()); // 只核对本行公开的来源。
  assert.equal(row.agentKey, "00123"); assert.equal(row.merchantId, 7); assert.equal(row.link, "https://wzyp.cn/item/child"); assert.equal(row.sourceLink, "");
  const different = model.row({ ...item, user_id: 8, link: "/item/parent?tracking=value" }, q, 1, new Map());
  assert.equal(different.merchantId, null); assert.equal(different.sourceLink, "https://wzyp.cn/item/parent");
  const card = model.merchantRow({ id: 20, user: { nickname: "没有对接码的名片" }, goods_count: 0 }, 1); // 可展示有可靠名片编号的零商品商家。
  assert.equal(card.id, "card:20"); assert.equal(card.goodsCount, 0); assert.equal(card.agentKey, "");
});

test("真实网关路径与广场名片分页参数一致，店铺页不能借用名片列表请求", async () => {
  const calls = []; // 仅捕获本地测试参数，不连接网站。
  const win = { location: new URL("https://wzyp.cn/merchant/my_parent/source_square"),
    localStorage: { getItem: () => "mock-session" }, // 测试环境提供虚构的站内认证。
    fetch: async (url, options) => {
      calls.push([url, JSON.parse(options.body)]); // 捕获业务层实际发出的页号和范围。
      return { ok: true, status: 200, json: async () => ({ code: 1, data: { total: 0, list: [] } }) };
    }
  };
  const context = environment({ window: win, crypto: webcrypto, TextEncoder, AbortController, setTimeout, clearTimeout });
  const gateway = context.createSquareGateway(), model = context.createSquareCatalog();
  const tasks = context.createSquareTasks("square", model, gateway("square")); // 通过同一个真实网关走完商家查询。
  const batch = { query: tasks.query("merchant", "示例", null), rows: [], groups: new Map(), through: 0, done: false };
  await tasks.read(batch, 5, active(), quiet); // 首个空名单即完成，无额外探测页。
  assert.deepEqual(calls, [["https://wzyp.cn/merchantApi/GoodsPool/list", { current: 1, pageSize: 20, tags_id: 0 }]]);
  assert.equal(batch.done, true); assert.equal(batch.total, 0);
  win.location = new URL("https://wzyp.cn/merchant/goods/list?is_proxy=1"); // 店铺库存接口与广场列表有各自作用域。
  await assert.rejects(gateway("goods:1")("merchants", {}, active()), /不支持/u); assert.equal(calls.length, 1);
});

test("定位会话只访问当前商家的官网只读列表，其他会话不能调用定位接口", async () => {
  const calls = []; // 只记录 URL 与请求业务字段。
  const win = { location: new URL("https://wzyp.cn/merchant/my_parent/parent_goods?agent_key=demo"),
    localStorage: { getItem: () => "mock-session" }, // 测试数据无实际登录能力。
    fetch: async (url, options) => { calls.push([url, JSON.parse(options.body)]); return { ok: true, status: 200, json: async () => ({ code: 1, data: { list: [] } }) }; }
  };
  const context = environment({ window: win, crypto: webcrypto, TextEncoder, AbortController, setTimeout, clearTimeout });
  const gateway = context.createSquareGateway(), locate = gateway("parent-goods"); // 单独的只读定位入口。
  const body = { agent_key: "demo", current: 1, pageSize: 20, name: "手作纸", goods_type: "", category_id: 0 };
  await assert.rejects(locate("save", body, active()), /不支持/u); // 当前路由禁止店铺写入。
  await assert.rejects(locate("locateGoods", { ...body, agent_key: "other" }, active()), /货源商页面已切换/u);
  await locate("locateGoods", body, active()); // 只允许本页商家。
  assert.deepEqual(calls, [["https://wzyp.cn/merchantApi/MyParent/parentGoodsList", body]]);
  win.location = new URL("https://wzyp.cn/merchant/my_parent/source_square"); // 日常广场页面不能借定位器读取其他商家。
  await assert.rejects(gateway("square")("locateGoods", body, active()), /不支持/u);
  await assert.rejects(locate("locateGoods", body, active()), /货源商页面已切换/u); assert.equal(calls.length, 1);
});
