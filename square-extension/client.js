// 站点适配层。只在商家后台的两个目标页面建立临时会话，不在后台运行。
function squareRoute(location) {
  if (location.origin !== "https://wzyp.cn") return ""; // 不允许子域、仿冒域或其他端口。
  if (/^\/merchant\/my_parent\/source_square\/?$/u.test(location.pathname)) return "square"; // 官方货源广场。
  if (!/^\/merchant\/goods\/list\/?$/u.test(location.pathname)) return ""; // 排除编辑、订单及已关联商家页面。
  const proxies = new URLSearchParams(location.search).getAll("is_proxy"); // 仅识别商品列表的代销范围。
  if (proxies.length > 1 || (proxies.length && !["0", "1"].includes(proxies[0]))) return ""; // 拒绝有歧义的请求。
  return proxies[0] === "0" ? "goods:0" : "goods:1"; // 普通列表的工具默认查询代销商品，面板内明确展示。
}

// 所有广场标签页使用同源 Web Lock，接口调用和可能发请求的官网自动操作共用一个间隔。
async function withSquareRequestSlot(signal, action) {
  signal.throwIfAborted(); // 离开页面、关闭面板或停止操作后不进入队列。
  if (!globalThis.navigator?.locks?.request) throw new Error("浏览器无法协调多个标签页的请求间隔，本次操作已停止。");
  return navigator.locks.request("liandong-square-request-interval", { signal }, async () => {
    signal.throwIfAborted(); // 浏览器交接锁时，操作可能已经被取消。
    const waitMs = 1200 + Math.floor(Math.random() * 1001); // 每次取得锁后独立抽取 1200～2200 毫秒，包含两端。
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel); // 等待结束后解除监听，避免持有旧页面。
        resolve();
      }, waitMs); // 等待期间保留锁，其他标签页不会与本次同时发送。
      function cancel() {
        clearTimeout(timer); // 取消发生在等待阶段时不会触发请求或官网点击。
        reject(signal.reason);
      }
      signal.addEventListener("abort", cancel, { once: true });
    });
    signal.throwIfAborted(); // 计时结束与执行操作之间再核对一次取消状态。
    return action(); // 操作完成或失败后浏览器自动释放锁，轮到下一个标签页。
  });
}

// 一个请求实例共用登录校验和停止状态，接口实际发送由跨标签页的队列协调。
function createSquareGateway() {
  "use strict"; // 由扩展的隔离内容脚本调用，不向页面暴露消息接口。
  const origin = "https://wzyp.cn"; // 绝对地址避免被网页的 base 标签重定向。
  const routes = Object.freeze({
    merchants: "/merchantApi/GoodsPool/list", // 官网页面的货源名片列表，分页和商品搜索各自独立。
    locateGoods: "/merchantApi/MyParent/parentGoodsList", // 只在已打开的货源商商品页核对当前商家要定位的商品。
    search: "/merchantApi/MyParent/searchGoodsList", // 搜索广场商品。
    connect: "/merchantApi/MyParent/fetchConnectGoods", // 按明确的商品编号对接。
    inventory: "/merchantApi/Goods/list", // 读取商品列表。
    groups: "/merchantApi/GoodsCategory/listAll", // 查询当前类型下的分类。
    detail: "/merchantApi/Goods/info", // 补齐分类，或在写入前核对原始值。
    save: "/merchantApi/Goods/update", // 保存已核对的分类和售价。
    status: "/merchantApi/Goods/statusUpdate", // 单独切换上架状态。
    link: "/merchantApi/Goods/getLink" // 仅在生成文字报表且缺少网址时使用。
  });
  const writes = new Set(["connect", "save", "status"]); // 区分读请求和结果可能不确定的写请求。
  let busy = false; // 一个页面同一时间只允许一个请求。
  let restricted = false; // 平台明确提示限频后，本页不再发起调用。

  function readSession() {
    let raw; // 只读取站内登录项，绝不遍历存储、读取其他应用或尝试提取 Cookie。
    try { raw = window.localStorage.getItem("auth-token"); } catch { throw new Error("浏览器禁止读取当前站点的登录状态。"); }
    let value = raw; // 老版本站点可能使用纯文本。
    try {
      const stored = JSON.parse(raw); // 识别站点的字符串或封装对象。
      value = typeof stored === "string" ? stored : stored?.value ?? stored?.token; // 只取本次站内认证需要的字段。
    } catch { /* 非 JSON 的登录项由下面的字符检查处理。 */ }
    if (typeof value !== "string" || !/^[\x21-\x7e]{1,8192}$/u.test(value) || /^[{["]/u.test(value)) {
      throw new Error("当前站点登录状态不可用，请在链动小铺重新登录。"); // 禁止向用户索要或显示令牌。
    }
    return value; // 仅在同源请求的局部作用域内使用。
  }

  async function identify(value) {
    const data = new TextEncoder().encode(value); // 将当前会话转换为临时字节数组。
    const digest = await crypto.subtle.digest("SHA-256", data); // 内存只保留会话摘要用于识别切换账号。
    return new Uint8Array(digest); // 不打印、不持久化、不发送该摘要。
  }

  return function session(route) {
    const square = route === "square"; // 广场不能通过该会话修改店铺商品。
    const locating = route === "parent-goods"; // 定位器只能读当前商家的商品列表。
    const allowed = new Set(locating ? ["locateGoods"] : square ? ["merchants", "search", "connect"] : ["inventory", "groups", "detail", "save", "status", "link"]); // 每个页面只启用对应子集。
    let identity = null; // 关闭面板或更换会话即丢弃摘要。
    function verify(body) {
      if (locating) {
        const location = window.location; // 检查真实页面地址而非跳转时保存的网址。
        const keys = new URLSearchParams(location.search).getAll("agent_key"); // 页面跳到另一商家时丢弃本次结果。
        if (location.origin !== origin || !/^\/merchant\/my_parent\/parent_goods\/?$/u.test(location.pathname)
          || keys.length !== 1 || !body?.agent_key || keys[0] !== body.agent_key) throw new Error("货源商页面已切换，定位已停止。"); // 临时定位会话不能读取其他商家。
      } else if (!route || squareRoute(window.location) !== route) throw new Error("页面已切换，操作已停止。"); // 逐次核对站点及页面类型。
      if (restricted) throw new Error("站点已提示访问受限，请等平台恢复后再操作。"); // 不自动刷新、换地址或循环重试。
    }

    return async function request(action, body, signal, sent) {
      verify(body); // 先检查目标，避免从其他网站读取登录信息。
      if (!allowed.has(action) || !Object.hasOwn(routes, action)) throw new Error("此页面不支持该操作。"); // 不接受外部传入的网址。
      if (writes.has(action) && typeof sent !== "function") throw new Error("缺少提交确认。"); // 读操作不能误调用写接口。
      if (busy) throw new Error("上一次请求尚未结束，请稍后再试。"); // 阻止重入和双击。
      busy = true; // 从等待间隔开始独占本次调用。
      try {
        signal.throwIfAborted(); // 取消后不再开始下一次请求。
        const token = readSession(); // 将本次操作绑定到排队前的登录状态。
        const fingerprint = await identify(token); // 令牌本身不存入面板或业务数据。
        if (identity && !identity.every((byte, i) => byte === fingerprint[i])) throw new Error("登录账号或会话已变化，请关闭工具重新查询。"); // 跨账号不能复用旧选择。
        identity = fingerprint; // 同一批操作固定同一会话。
        return await withSquareRequestSlot(signal, () => sendRequest(token)); // 同一站点内的所有广场标签页依次执行。
      } finally {
        busy = false; // 取消、失败或正常返回都会释放本页的防重复提交标记。
      }

      async function sendRequest(token) {
        verify(body); // 最后一次核对当前页面。
        if (token !== readSession()) throw new Error("登录状态刚刚变化，请重新打开工具。"); // 防止切换账号后向错误店铺写入。
        const url = origin + routes[action]; // 只允许上面声明的固定站内路径。
        const controller = new AbortController(); // 每次调用都有独立超时。
        const stop = () => controller.abort(); // 查询可随时停止，写入等待本次回执再停止。
        if (!writes.has(action)) signal.addEventListener("abort", stop, { once: true }); // 用户中止后不取消已发出的写请求。
        const timer = setTimeout(stop, 15000); // 失败时不自动重试。
        let response, result; // 原始回包不交给日志或页面。
        try {
          const payload = JSON.stringify(body); // 仅序列化指定的业务字段。
          if (writes.has(action)) sent(); // 标记确认的请求已进入发送阶段，发生异常时不盲目重发。
          response = await window.fetch(url, {
            method: "POST", body: payload, signal: controller.signal, // 限定 JSON 请求。
            mode: "same-origin", credentials: "same-origin", redirect: "error", // 拒绝跨域和重定向，包括同域跳转。
            referrerPolicy: "no-referrer", cache: "no-store", // 不附带当前页面网址、不使用响应缓存。
            headers: { "Content-Type": "application/json", "Merchant-Token": token } // 站点认证只存在于此次站内请求。
          });
          if (response.ok) result = await response.json(); // 只接受可解析的站内 JSON。
        } catch {
          if (signal.aborted && !writes.has(action)) signal.throwIfAborted(); // 保持主动停止的准确语义。
          throw new Error(controller.signal.aborted ? "站点响应超时。" : "网络异常、站点跳转或响应格式不符。"); // 不回显网络报错中可能包含的私有数据。
        } finally {
          clearTimeout(timer); // 回包后释放超时任务。
          signal.removeEventListener("abort", stop); // 移除本次停止监听。
        }
        verify(body); // 路由变化后不消费旧数据。
        if (readSession() !== token) throw new Error("登录状态已变化，请关闭工具后重新读取。"); // 不把上个账号的数据带到新会话。
        if ([403, 429].includes(response.status) || (result?.code !== 1 && /频繁|限流|验证码|人机验证|访问受限|请求过多|安全验证/u.test(String(result?.msg)))) {
          restricted = true; // 本文档停下，交回网站处理。
          throw new Error("链动小铺提示限频、验证或访问受限，已停止。"); // 不自动解除限制。
        }
        if (response.status === 401 || (result?.code !== 1 && /登录|登陆|未授权/u.test(String(result?.msg)))) throw new Error("登录已失效，请回到官网检查登录状态。"); // 不索取账号信息。
        if (!response.ok) throw new Error("站点响应异常（HTTP " + response.status + "）。"); // 不展示响应正文。
        if (result?.code !== 1) throw new Error("网站没有返回成功回执，请回官网核对商品和操作条件。"); // 不能仅以 HTTP 成功判断业务成功。
        return result.data; // 调用方只提取所需字段。
      }
    };
  };
}
