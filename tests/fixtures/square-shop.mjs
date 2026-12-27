// 新版 Node 使用原生 Web Locks，旧版 Node 用同名独占队列模拟多个同源标签页。
export function squareTestNavigator() {
  if (globalThis.navigator?.locks?.request) return { locks: globalThis.navigator.locks }; // 仅提供被测浏览器接口。
  const queues = new Map(); // 不同名字的锁分别排队，共用这一对象的模拟页面才共享同一队列。
  function request(name, { signal }, callback) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted(); // 已取消的请求不会加入队列。
      const cancel = () => reject(signal.reason); // 排队期间取消无需等到前项释放。
      signal.addEventListener("abort", cancel, { once: true }); // 只监听本次排队。
      const previous = queues.get(name) || Promise.resolve(); // 等待之前持有相同名字的锁。
      const next = previous.then(async () => {
        signal.removeEventListener("abort", cancel); // 获锁以后，取消由实际回调处理。
        try { signal.throwIfAborted(); resolve(await callback({ name })); } // 回调兑现后才能向下放行。
        catch (error) { reject(error); } // 当前项出错不影响之后排队的页面。
      });
      queues.set(name, next); // 更新同一锁的队尾，测试结束即可丢弃整个模拟器。
    });
  }
  return { locks: { request } }; // 向 VM 暴露与浏览器相同的嵌套接口。
}

// 纯内存模拟店铺，既没有真实账号，也不会访问任何网站。
export function mockSquareShop() {
  const state = {
    calls: [], token: "local-demo-session", issued: 0, // 记录每次请求及模拟的会话变化。
    groups: [{ id: 7, name: "文具", children: [{ value: 11, label: "纸品" }, { value: 12, label: "书写" }] }, { id: 8, name: "礼品" }], // 兼容级联和扁平分类。
    items: Array.from({ length: 63 }, (_, i) => ({
      id: 1001 + i, name: ["方格笔记本", "晨光记录本", "横线练习本", "软皮手账本"][i % 4] + " · " + String(i + 1).padStart(2, "0"), // 虚构商品，足够覆盖两页接口、四页展示。
      goods_type: "card", status: i % 7 === 3 ? 0 : 1, category_id: i % 3 ? 12 : 11, // 独立分类及上架状态。
      price: i === 0 ? "12.50" : (6.5 + i / 4).toFixed(2), cost_price: i === 62 ? "0.08" : (3.25 + (i % 12) * 0.5).toFixed(2), // 最低成本刻意放在最后一页。
      stock_count: i % 4 === 1 ? 0 : 35 + i, child: i % 6 === 4 ? { id: i + 100 } : null, // 有库存、缺货、已对接、未对接均有覆盖。
      user: { nickname: ["溪岸纸品", "春风文具", "橘子书屋"][i % 3] }, link: i % 3 ? "/item/paper-" + i : "", // 部分链接需要手动补齐。
      description: "原商品说明", settings: { color: "green" } // 检查编辑时未选择字段是否原样保留。
    }))
  };
  state.reply = (path, args) => {
    const item = state.items.find(record => record.id === args.id); // 提交只改变本地对象。
    switch (path) {
      case "/merchantApi/MyParent/searchGoodsList":
      case "/merchantApi/Goods/list": {
        const word = args.keywords || args.name || ""; // 模拟站内按名称搜索。
        const all = state.items.filter(row => row.name.includes(word) && (!args.category_id || args.category_id === row.category_id)); // 只保留请求分类。
        const start = (args.current - 1) * args.pageSize; // 按实际请求页码切片。
        const list = all.slice(start, start + args.pageSize).map(row => ({ ...row, goods_type: args.goods_type })); // 模拟四种类型。
        state.type = args.goods_type; // 编辑明细与最近查询保持相同类型。
        return { current: args.current, list, total: all.length }; // 总数允许判断末页。
      }
      case "/merchantApi/GoodsCategory/listAll": return state.groups; // 本地分类树。
      case "/merchantApi/Goods/info": return item ? { ...item, goods_type: state.type } : null; // 当前店铺编辑数据。
      case "/merchantApi/Goods/getLink": return { link: "https://wzyp.cn/item/demo-" + item.id }; // 只返回文本，从不请求该链接。
      case "/merchantApi/MyParent/fetchConnectGoods": {
        for (const row of state.items) if (args.goods_ids.includes(row.id)) row.child = { id: row.id + 5000 }; // 确认后标记对接。
        return true; // 让生产代码再回读核对。
      }
      case "/merchantApi/Goods/update": Object.assign(item, args); return true; // 模拟编辑整份表单。
      case "/merchantApi/Goods/statusUpdate": item.status = args.status; return true; // 模拟单项上下架。
      default: throw new Error("模拟站点拒绝未知请求。"); // 不回退到任何网络调用。
    }
  };
  state.fetch = async (url, init) => {
    if (new URL(url).origin !== "https://wzyp.cn") throw new Error("模拟站点拒绝站外地址。"); // 只比较字符串。
    const path = new URL(url).pathname; // 标记已调用的业务路径。
    const args = JSON.parse(init.body); // 校验站点实际收到的 JSON。
    const call = { path, args, init, url }; // 测试环境保存模拟请求，正式扩展没有该记录。
    state.calls.push(call); // 用来断言没有额外的接口调用。
    const data = state.intercept ? await state.intercept(path, args, init) : undefined; // 可注入超时、访问受限或站点变更。
    if (data !== undefined) return data; // 只返回本次构造的响应。
    const reply = structuredClone(state.reply(path, args)); // 响应与站内对象相互独立。
    return { status: 200, ok: true, json: async () => ({ code: 1, data: reply }) }; // 模拟成功业务回执。
  };
  return state; // 测试可检查修改前后的临时数据。
}
