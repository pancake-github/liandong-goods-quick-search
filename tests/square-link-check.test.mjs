import assert from "node:assert/strict"; // 检查发出的站内动作及对接状态。
import { readFileSync } from "node:fs"; // 加载与发布包一致的脚本。
import test from "node:test"; // 使用项目现有的 Node 测试运行器。
import { createContext, runInContext } from "node:vm"; // 全部使用隔离环境和虚构商品。

const context = createContext({ URL }); // 模拟一页官网搜索结果即可完成复核。
for (const file of ["catalog.js", "workflow.js"]) {
  const path = new URL("../square-extension/" + file, import.meta.url);
  runInContext(readFileSync(path, "utf8"), context, { filename: file }); // 直接使用运行包内的字段规则和方法。
}

const rawItem = { id: 327, name: "乐谱夹", goods_type: "card", user: { id: 75, agent_key: "score", nickname: "文具社" }, link: "/item/score-3", child: null }; // 有三个可比对的商家及商品辅助标识。
const signal = () => new AbortController().signal; // 每次返回工作台都独立控制取消。

function fixture(reply, route = "square") {
  const requests = []; // 记录频率和接口，以便确认只读一次来源页。
  const model = context.createSquareCatalog(); // 映射官网的三种状态。
  const tasks = context.createSquareTasks(route, model, async (action, args, abortSignal, sent) => {
    assert.equal(action, "search"); // 任何与提交、写入或全量遍历有关的动作都应导致测试失败。
    assert.equal(sent, undefined); // 接口不携带写请求确认回调。
    requests.push({ ...args }); // 将跨 VM 的普通值复制到测试环境以供比较。
    return reply(abortSignal); // 回包可模拟搜索页变化、登录失效或中途取消。
  });
  const query = tasks.query("card", "乐谱", null, 3, 5); // 刻意从第三页开始，目标在第四页。
  const item = model.row({ ...rawItem }, { ...query, mode: "square" }, 4, new Map()); // 与界面保存的原始商品行一致。
  return { tasks, query, item, requests };
}

function page(list) {
  return { current: 4, total: 150 + list.length, list }; // 第四个搜索页之前每页 50 件，此处为末页。
}

test("仅按原关键词和原始页回读一次，以商品编号区分同名并返回当前对接状态", async () => {
  const sameName = { ...rawItem, id: 936, child: null }; // 同名同商家的另一个商品也不能替代目标。
  const official = { ...rawItem, link: rawItem.link + "/", child: { id: 8327 } }; // 官网尾斜线和新的子商品记录。
  const { tasks, query, item, requests } = fixture(() => page([sameName, official]));
  assert.equal(await tasks.checkLink(query, item, signal()), "yes"); // 查的是编号 327。
  assert.deepEqual(requests, [{ current: 4, pageSize: 50, goods_type: "card", keywords: "乐谱", name: "" }]); // 不重读前三页和后续页。
  assert.equal(item.linked, "no"); // 业务层不原地修改界面的旧行。
});

test("官网明确返回未对接才认定未对接，字段缺失、商品移页和身份冲突均为待核实", async () => {
  const { child, ...noState } = rawItem; // 模拟官网未提供对接状态。
  const cases = [
    [page([rawItem]), "no"],
    [page([noState]), "unknown"],
    [page([{ ...rawItem, id: 936 }]), "unknown"], // 改页只剩同名行。
    [page([{ ...rawItem, name: "乐谱夹新版" }]), "unknown"],
    [page([{ ...rawItem, goods_type: "article" }]), "unknown"],
    [page([{ ...rawItem, user: { ...rawItem.user, id: 39 } }]), "unknown"],
    [page([{ ...rawItem, user_id: 39 }]), "unknown"], // 官网同时给出的两个商家编号相互矛盾。
    [page([{ ...rawItem, user: { ...rawItem.user, agent_key: "OTHER" } }]), "unknown"],
    [page([{ ...rawItem, link: "/item/other" }]), "unknown"],
    [page([rawItem, { ...rawItem, child: { id: 8327 } }]), "unknown"], // 同一个编号有多个结果。
    [{ current: 3, list: [rawItem] }, "unknown"], // 请求的是第四页，却返回第三页。
    [{ current: 4, list: null }, "unknown"]
  ];
  for (const [reply, expected] of cases) {
    const { tasks, query, item, requests } = fixture(() => reply);
    assert.equal(await tasks.checkLink(query, item, signal()), expected);
    assert.equal(requests.length, 1); // 无法确认时也不自动追查剩余页面。
  }
});

test("只核对本次广场查询里的商品，已取消、店铺管理或商家名片不会触发查询", async () => {
  const { tasks, query, item, requests } = fixture(() => page([rawItem]));
  assert.equal(await tasks.checkLink({ ...query, mode: "merchants" }, item, signal()), "unknown");
  assert.equal(await tasks.checkLink(query, { ...item, page: 6 }, signal()), "unknown");
  assert.equal(await tasks.checkLink(query, { ...item, type: "article" }, signal()), "unknown");
  await assert.rejects(tasks.checkLink(query, item, AbortSignal.abort()), { name: "AbortError" }); // 出发前取消。
  assert.equal(requests.length, 0);
  const store = fixture(() => page([rawItem]), "goods:1");
  assert.equal(await store.tasks.checkLink(query, item, signal()), "unknown");
  assert.equal(store.requests.length, 0); // 商品管理页不会使用广场查询接口。
});

test("查询报错和在途取消均原样传给界面，避免显示未经核实的旧状态", async () => {
  const error = new Error("模拟登录会话已更换"); // 即使旧列表有结果，也要等待当前账号确认。
  const failed = fixture(() => { throw error; });
  await assert.rejects(failed.tasks.checkLink(failed.query, failed.item, signal()), e => e === error);
  assert.equal(failed.requests.length, 1); // 不自动重发。
  const controller = new AbortController(); // 请求发出后模拟工作台关闭。
  const cancelled = fixture(() => { controller.abort(); return page([rawItem]); });
  await assert.rejects(cancelled.tasks.checkLink(cancelled.query, cancelled.item, controller.signal), { name: "AbortError" });
  assert.equal(cancelled.requests.length, 1);
});
