// 只导航到两种固定的官网页面。商品身份短暂留在扩展内存中，网址只携带一次性编号。
function createSquareNavigation() {
  "use strict";
  const site = "https://wzyp.cn";
  const squarePath = "/merchant/my_parent/source_square";
  const goodsPath = "/merchant/my_parent/parent_goods";
  const types = { card: "卡密", article: "知识", resource: "资源", equity: "权益" };
  const text = value => typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
  const unique = array => array.length === 1 ? array[0] : null;
  const visible = element => Boolean(element?.isConnected && !element.closest?.('[hidden], [aria-hidden="true"]') &&
    Array.from(element.getClientRects()).some(rect => rect.width > 0 && rect.height > 0) && getComputedStyle(element).visibility !== "hidden");
  const shown = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(visible);
  const label = element => text(element?.innerText ?? element?.textContent);
  const fail = message => { throw new Error(message); };

  function merchantURL(item) {
    const key = item?.agentKey;
    if (typeof key !== "string" || !/^[^\s\u0000-\u001f\u007f]{1,256}$/u.test(key)) return ""; // 不从商家昵称或编号猜对接码。
    const url = new URL(goodsPath, site);
    url.searchParams.set("agent_key", key);
    return url.href;
  }

  function productURL(item) {
    return merchantURL(item) || site + squarePath; // 广场商品缺少商家标识时仍可打开官方单项表单。
  }

  function itemPath(raw) {
    if (typeof raw !== "string" || !raw) return "";
    try {
      const url = new URL(raw, site);
      return url.origin === site && !url.username && !url.password && /^\/item\/[A-Za-z0-9_-]+\/?$/u.test(url.pathname)
        ? url.pathname.replace(/\/$/u, "") : "";
    } catch { return ""; }
  }

  function targetFor(item, intent) {
    if (!["locate", "connect"].includes(intent) || !Number.isSafeInteger(item?.id) || item.id < 1 || !Object.hasOwn(types, item.type))
      fail("无法核对原商品编号或类型，请重新搜索。");
    const name = text(item.name);
    if (!name || name.length > 1000) fail("无法核对原商品名称，请重新搜索。");
    const merchantId = Number.isSafeInteger(item.merchantId) && item.merchantId > 0 ? item.merchantId : null;
    return { id: item.id, name, type: item.type, agentKey: merchantURL(item) ? item.agentKey : "", merchantId, sourceLink: itemPath(item.sourceLink), intent };
  }

  async function openProduct(item, intent = "locate", signal = new AbortController().signal) {
    const target = targetFor(item, intent);
    const result = await withSquareRequestSlot(signal, () => {
      if (squareRoute(window.location) !== "square") fail("页面已切换，打开商品已停止。"); // 等候期间仍须停留在发起操作的货源广场。
      return chrome.runtime.sendMessage({ op: "square-open-product", target }); // 后台导航回执到达后才让出请求时段。
    });
    if (!result?.ok) fail("未能打开官网商品页，请重新点击商品。");
  }

  // 后台按真实标签页编号签发和核销定位任务。不接受外部扩展、网页 iframe 或自行访问的定位片段。
  function listen() {
    const waiting = new Map();
    chrome.tabs.onRemoved.addListener(id => waiting.delete(id));
    chrome.runtime.onMessage.addListener((message, sender, reply) => {
      if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return;
      if (!["square-open-product", "square-take-product"].includes(message?.op)) return;
      (async () => {
        const now = Date.now();
        for (const [id, task] of waiting) if (task.expires <= now) waiting.delete(id);
        const url = new URL(sender.url);
        if (url.origin !== site || url.username || url.password) return { ok: false };
        if (message.op === "square-take-product") {
          const task = waiting.get(sender.tab.id);
          if (!task || task.url !== url.href) return { ok: false };
          waiting.delete(sender.tab.id); // 即使刷新或后退也不能重复打开表单。
          return { ok: true, target: task.target };
        }
        if (url.pathname.replace(/\/$/u, "") !== squarePath) return { ok: false };
        const target = targetFor(message.target, message.target?.intent);
        const dest = productURL(target) + "#square-locate-" + crypto.randomUUID();
        const tab = await chrome.tabs.create({ url: "about:blank", active: false }); // 先取得独立标签编号，再允许目标页领取任务。
        waiting.set(tab.id, { url: dest, target, expires: now + 120000 });
        try { await chrome.tabs.update(tab.id, { url: dest, active: true }); }
        catch { waiting.delete(tab.id); await chrome.tabs.remove(tab.id).catch(() => {}); return { ok: false }; }
        return { ok: true };
      })().then(reply, () => reply({ ok: false }));
      return true; // 标签创建和导航均是异步操作。
    });
  }

  function rowsOnPage() {
    const tables = shown(document, "main table, .arco-table table").map(table => {
      const headers = Array.from(table.tHead?.rows[0]?.cells || [], label);
      return { table, info: headers.indexOf("商品信息"), action: headers.indexOf("操作") };
    }).filter(view => view.info >= 0 && view.action >= 0);
    const view = unique(tables);
    if (!view || view.table.closest('.arco-spin-loading, [aria-busy="true"]')) return null;
    const rows = Array.from(view.table.tBodies[0]?.rows || []).filter(visible).map(node => {
      const info = node.cells[view.info];
      const name = info?.querySelector(".name");
      const rawId = node.getAttribute("data-row-key") || node.getAttribute("data-key");
      const path = itemPath(name?.getAttribute("href"));
      return { node, name: label(name), path, id: /^\d+$/u.test(rawId || "") ? Number(rawId) : null, action: node.cells[view.action] };
    });
    return { table: view.table, rows };
  }

  function directRow(rows, item) {
    const hits = rows.filter(row => row.name === item.name && (row.id === item.id || (item.sourceLink && row.path === item.sourceLink))
      && (row.id === null || row.id === item.id) && (!row.path || !item.sourceLink || row.path === item.sourceLink));
    return unique(hits); // 同名、重复路径以及身份冲突都不能触发对接。
  }

  function verifiedRecords(data, item, page) {
    const list = data?.list;
    const total = Number(data?.total);
    if (!Array.isArray(list) || !Number.isSafeInteger(total) || total < 0 || (data.current != null && Number(data.current) !== page)
      || list.length !== Math.max(0, Math.min(20, total - (page - 1) * 20))) fail("官网分页和实际记录未能核对，请在原表查看。");
    const matches = list.filter(row => Number(row?.id) === item.id);
    if (matches.length > 1) fail("官网同页出现重复编号，请在原表查看。");
    const hit = matches[0];
    if (hit && (text(hit.name) !== item.name || hit.goods_type !== item.type
      || (item.agentKey && hit.user?.agent_key && hit.user.agent_key !== item.agentKey)
      || (item.merchantId && [hit.user?.id, hit.user_id].some(id => id != null && Number(id) !== item.merchantId))
      || (item.sourceLink && itemPath(hit.link) && itemPath(hit.link) !== item.sourceLink))) fail("原商品信息已变化，请重新搜索。");
    return { list, total, hit };
  }

  function verifiedRow(rows, records, item) {
    if (!records.hit || records.list.length !== rows.length) return null;
    if (!rows.every((row, index) => {
      const actual = records.list[index];
      return row.name === text(actual.name) && (row.id === null || row.id === Number(actual.id))
        && (!row.path || !itemPath(actual.link) || row.path === itemPath(actual.link));
    })) return null; // 先核实当前原表每一行与同一查询返回顺序一致。
    const index = records.list.indexOf(records.hit);
    const direct = directRow(rows, { ...item, sourceLink: item.sourceLink || itemPath(records.hit.link) });
    if (direct) return rows[index] === direct ? direct : null; // 即使名称、链接相同也不能代替另一家当前页中不同编号的记录。
    return rows.filter(row => row.name === item.name).length === 1 && rows[index]?.name === item.name ? rows[index] : null;
  }

  // DOM 重绘时每次重新查找控件。超时、页面离开及平台验证都终止本次动作。
  async function wait(check, signal, reason, timeout = 11000) {
    const end = Date.now() + timeout;
    for (;;) {
      signal.throwIfAborted();
      const result = check();
      if (result) return result;
      if (Date.now() >= end) fail(reason);
      await new Promise(resolve => setTimeout(resolve, 150)); // 只观察页面，不重发请求或点击。
    }
  }

  function forms() {
    return shown(document, 'input[placeholder="请输入商品名称"]').filter(input => !input.closest('[role="dialog"], .arco-modal, .arco-drawer')).map(input => {
      const form = input.closest("form, .arco-form");
      const submit = form && unique(shown(form, "button").filter(button => ["搜索", "搜索商品"].includes(label(button)) && !button.disabled));
      return submit && { input, submit };
    }).filter(Boolean);
  }

  async function queryOfficial(item, square, signal, paced) {
    if (square) {
      const searchTab = () => unique(shown(document, '.tabs-wrapper [role="tab"], .tabs-wrapper .arco-tabs-tab').filter(node => label(node) === "商品搜索"));
      const isSelected = tab => tab.getAttribute("aria-selected") === "true" || tab.classList.contains("arco-tabs-tab-active");
      const tab = await wait(searchTab, signal, "请在官网打开「商品搜索」。");
      if (!isSelected(tab)) await paced(() => {
        if (searchTab() !== tab) fail("官网页签已变化，请在原表手动搜索。"); // DOM 重绘后不点击旧节点。
        if (!isSelected(tab)) tab.click(); // 只选中可见的搜索页签。
      });
    }
    const { input, submit } = await wait(() => unique(forms()), signal, "未找到官网商品名称搜索框，请在原表手动搜索。");
    const card = square ? input.closest(".general-card") : null; // 广场从搜索框切换结果时，外层卡片保留，输入框可能卸载。
    if (square && !card) fail("未能核对官网商品搜索区域，请在原表查看。");
    const previousValue = input.value; // 用户在等待时输入的新内容不能被定位操作覆盖。
    await paced(() => {
      const form = unique(forms()); // 等到时段后重新核对可见的搜索表单。
      if (form?.input !== input || form.submit !== submit || input.value !== previousValue) fail("官网搜索条件已变化，请在原表手动搜索。");
      input.value = item.name;
      input.dispatchEvent(new Event("input", { bubbles: true })); // 使用官网控件本身更新搜索条件。
      submit.click(); // 只提交此次确认的搜索表单。
    });
    if (!square) return () => visible(input) && input.value === item.name; // 商家页查询栏保留，可以直接核实条件。
    const radios = () => shown(card, 'label.arco-radio-button, label.arco-radio');
    const radio = labelNode => labelNode.querySelector('input[type="radio"]');
    const choice = await wait(() => unique(radios().filter(el => label(el) === types[item.type] && radio(el)?.value === item.type)), signal, "未找到官网商品类型选项。");
    if (!radio(choice).checked) await paced(() => {
      if (!radios().includes(choice) || radio(choice)?.value !== item.type || label(choice) !== types[item.type]) fail("官网商品类型已变化，请在原表核对。");
      if (!radio(choice).checked) choice.click(); // 官网页面切换此类型会重新查询。
    });
    const current = () => {
      const checked = unique(radios().filter(el => radio(el)?.checked));
      const back = unique(shown(card, ".tab-left").filter(el => label(el) === "返回"));
      return visible(card) && Boolean(back && checked && radio(checked).value === item.type && label(checked) === types[item.type]);
    };
    await wait(current, signal, "未能确认官网商品搜索结果和当前类型。");
    return current;
  }

  function pageNumber(view) {
    const area = view?.table.closest(".arco-table");
    const active = area && unique(shown(area, '.arco-pagination-item-active, [aria-current="page"]'));
    return active ? Number(label(active)) : 1;
  }

  async function goPage(page, signal, paced) {
    let current = await wait(() => rowsOnPage(), signal, "官网商品表尚未准备好。");
    while (pageNumber(current) !== page) {
      const before = pageNumber(current);
      if (before > page || !before) fail("官网页码与定位目标不一致，请在原表核对。");
      const next = await paced(() => {
        const view = rowsOnPage(); // 在可发请求的时刻重新读取页码和当前分页控件。
        if (!view || pageNumber(view) !== before) fail("官网页码已变化，请在原表核对。");
        const area = view.table.closest(".arco-table");
        const pager = area && unique(shown(area, ".arco-pagination"));
        const controls = pager ? shown(pager, ".arco-pagination-item") : [];
        const exact = unique(controls.filter(el => label(el) === String(page)));
        const control = exact || unique(controls.filter(el => label(el) === String(before + 1)));
        if (!control || control.matches('.arco-pagination-item-disabled, [aria-disabled="true"]')) fail("无法核对官网下一页，请在原表查看。");
        control.click();
        return exact ? page : before + 1;
      });
      current = await wait(() => { const view = rowsOnPage(); return view && pageNumber(view) === next && view; }, signal, "官网翻页未完成，请在原表查看。");
    }
  }

  async function locate(item, signal, status) {
    const square = !item.agentKey;
    const route = square ? "square" : "parent-goods";
    const request = createSquareGateway()(route);
    const href = new URL(location.href);
    if (href.origin + href.pathname + href.search !== productURL(item)) fail("货源商页面已变化，定位已停止。");
    let row = null, currentQuery = null;
    let resolveRow = view => view && directRow(view.rows, item); // 直接定位使用当前商品标识，补读后切换为原表逐行核验。
    const overlay = () => shown(document, '[role="dialog"], .arco-modal, .arco-drawer').length > 0;
    const guard = () => {
      signal.throwIfAborted();
      if (location.origin + location.pathname + location.search !== productURL(item) || overlay()) fail("页面已变化或有其他表单打开，定位已停止。");
      if (currentQuery && !currentQuery()) fail("搜索条件已变化，定位已停止。");
    };
    const paced = action => withSquareRequestSlot(signal, () => { guard(); return action(); }); // 每次自动操作官网控件都与接口调用共用请求间隔。
    guard();
    if (!square && item.sourceLink) {
      const first = await wait(() => {
        guard();
        const view = rowsOnPage();
        return view && (view.rows.some(entry => entry.name) || shown(view.table, ".arco-empty").length) && view;
      }, signal, "官网商家商品表尚未就绪，请查看网页提示。");
      row = directRow(first.rows, item); // 首屏已有同一原商品时直接定位，不额外发起搜索或接口核对。
    }
    if (!row) {
      currentQuery = await queryOfficial(item, square, signal, paced);
      const body = square ? { name: "", keywords: item.name, goods_type: item.type } : { name: item.name, agent_key: item.agentKey, goods_type: "", category_id: 0 };
      for (let page = 1; page <= 20; page++) { // 单次用户定位最多核对二十页，逐页串行，找到即停止。
        guard();
        const data = await request(square ? "search" : "locateGoods", { ...body, current: page, pageSize: 20 }, signal);
        const records = verifiedRecords(data, item, page);
        if (records.hit) {
          await goPage(page, signal, paced);
          resolveRow = view => view && pageNumber(view) === page && verifiedRow(view.rows, records, item); // 保留匹配依据，等待对接时再核实一次。
          row = await wait(() => {
            guard();
            return resolveRow(rowsOnPage());
          }, signal, "无法唯一核对这件商品，已保留官网列表供你查看。");
          break;
        }
        if (page * 20 >= records.total) break;
        status("正在官网核对第 " + (page + 1) + " 页…");
      }
    }
    if (!row) fail("在官网当前可核对的结果中没有找到这件商品，请重新搜索。");
    guard();
    row.node.scrollIntoView({ block: "center", behavior: "instant" });
    row.node.animate?.([{ outline: "3px solid #356cce", outlineOffset: "-3px" }, { outline: "3px solid #356cce", outlineOffset: "-3px", offset: 0.78 }, { outline: "3px solid transparent", outlineOffset: "-3px" }], 6000);
    if (item.intent === "locate") return "已在官网定位到「" + item.name + "」。";
    await paced(() => {
      const latest = resolveRow(rowsOnPage()); // 等待期间原表可能翻页、重绘或换成同名商品。
      const action = latest?.action && unique(shown(latest.action, 'button, [role="button"]').filter(button => label(button) === "立即对接" && !button.matches(':disabled, [aria-disabled="true"], .arco-btn-disabled')));
      if (!action) fail("已定位的商品或「立即对接」按钮已变化，请在原表核对。");
      action.click(); // 只打开这行官网单项表单，最终确认由用户操作。
    });
    await wait(() => shown(document, '.arco-modal, [role="dialog"]').some(el => /商品对接/u.test(label(el)) && /所属分类/u.test(label(el)) && /商品描述/u.test(label(el))), signal, "已点击官网「立即对接」，请查看网页提示。");
    return ""; // 官网表单打开后移除定位消息，避免遮挡编辑控件。
  }

  function install() {
    if (!window.location.href || !/#square-locate-[a-f\d-]{36}$/iu.test(window.location.href)) return () => {}; // 普通页面既不建任务也不监听导航。
    const dest = new URL(window.location.href);
    if (dest.origin !== site || ![squarePath, goodsPath].includes(dest.pathname)) return () => {};
    const signal = new AbortController();
    let host;
    const status = message => {
      if (!message || signal.signal.aborted) { host?.remove(); return; }
      if (!host) {
        host = document.createElement("div");
        host.style.cssText = "position:fixed;z-index:10000;bottom:20px;left:50%;transform:translateX(-50%);background:#20334d;color:white;padding:9px 16px;border-radius:7px;font:14px/1.5 system-ui;max-width:75vw;pointer-events:none";
        host.setAttribute("role", "status");
        document.documentElement.append(host);
      }
      host.textContent = message;
    };
    const dispose = () => { signal.abort(); host?.remove(); };
    window.addEventListener("pagehide", dispose, { once: true, signal: signal.signal });
    const routeChanged = () => { if (location.origin + location.pathname + location.search !== dest.origin + dest.pathname + dest.search) dispose(); };
    window.navigation?.addEventListener("currententrychange", routeChanged, { signal: signal.signal });
    window.addEventListener("popstate", routeChanged, { signal: signal.signal });
    (async () => {
      const response = await chrome.runtime.sendMessage({ op: "square-take-product" });
      if (location.href !== dest.href || signal.signal.aborted) return;
      history.replaceState(history.state, "", dest.pathname + dest.search); // 一次性定位片段不留在浏览器地址栏或分享链接。
      if (!response?.ok) fail("定位任务已失效，请从货源增强搜索重新点击商品。");
      const target = targetFor(response.target, response.target?.intent);
      status("正在官网定位商品…");
      if (host && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
        // 在新标签页只为扩展的定位提示绘制一条流光，官网原表不参与动画。
        host.style.backgroundImage = "linear-gradient(100deg, transparent 36%, #5edfa438 50%, transparent 64%)";
        host.style.backgroundSize = "250% 100%"; // 高光从提示框左侧外部平滑经过。
        const sweep = host.animate?.([{ backgroundPosition: "100% 0" }, { backgroundPosition: "0% 0" }], { duration: 1550, iterations: Infinity, easing: "ease-in-out" });
        signal.signal.addEventListener("abort", () => sweep?.cancel(), { once: true }); // 定位成功、退出、报错均停止流光。
      }
      const userEdit = event => {
        if (event.isTrusted && event.target?.closest("input, button, [role='tab'], .arco-tabs-tab, .tab-left, label.arco-radio-button, label.arco-radio, .arco-pagination-item")) dispose();
      }; // 用户接管搜索、切换页签或翻页时取消排队，避免延迟动作覆盖用户选择。
      document.addEventListener("click", userEdit, { capture: true, signal: signal.signal });
      document.addEventListener("input", userEdit, { capture: true, signal: signal.signal });
      status(await locate(target, signal.signal, status));
    })().catch(error => { if (!signal.signal.aborted) status(error.message || "未能完成商品定位，请在原表查看。"); })
      .finally(() => { signal.abort(); setTimeout(() => host?.remove(), 10000); }); // 定位结束立即解除类型、输入和路由监听。
    return dispose;
  }
  return { merchantURL, productURL, openProduct, install, listen, directRow, verifiedRecords, verifiedRow };
}

// 同一份文件用于扩展隔离脚本和独立后台，只在后台安装消息处理器。
if (typeof document === "undefined" && typeof importScripts === "function") importScripts("square-window.js"); // 后台单独装载窗口会话处理器。
if (typeof document === "undefined" && typeof chrome !== "undefined" && chrome.runtime?.onMessage && chrome.tabs?.onRemoved) createSquareNavigation().listen();
