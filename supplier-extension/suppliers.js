/* 链动小铺 · 在当前标签页读取商家表格，并操作该表格的分页栏。 */
(() => {
  "use strict";
  if (globalThis.SupplierQuickList) return; // 再次打开面板时沿用已有操作，防止同时翻页。

  const origin = "https://wzyp.cn"; // 店铺链接与列表均须属于已核对的平台域名。
  const listPath = "/merchant/my_parent/user"; // 只在用户指定的已关联货源商页工作。
  const loadingSelector = '.arco-spin-loading, .arco-spin-mask, [aria-busy="true"]'; // 平台加载中时不能采纳旧行。
  const disableSelector = '.arco-pagination-item-disabled, [disabled], [aria-disabled="true"]'; // 已禁用的翻页按钮不能点击。
  let busy = false; // 刷新与定位共用真实分页栏，因此一次只执行其中一项。

  function checkContext(signal) {
    if (signal?.aborted) throw new DOMException("操作已停止。", "AbortError"); // 取消后不再点击或滚动。
    if (location.origin !== origin || location.pathname.replace(/\/$/, "") !== listPath) {
      throw new Error("已离开已关联货源商页面，请重新打开并绑定列表。"); // 包括登录过期后跳往登录页。
    }
  }

  function shopURL(href) {
    if (!href) return ""; // 名称列尚未出现可打开的店铺链接。
    try {
      const url = new URL(href, location.href); // 同时支持相对链接与完整链接。
      if (url.origin !== origin || !/^\/shop\/[^/]+\/?$/.test(url.pathname)) return ""; // 只接受明确的商家店铺。
      url.hash = ""; // 网页内锚点不改变商家身份。
      return url.href; // 保留真实店铺地址供定位与打开店铺使用。
    } catch {
      return ""; // 不完整的地址留给就绪等待处理。
    }
  }

  function readPage() {
    for (const table of document.querySelectorAll("table.arco-table-element")) {
      const headers = Array.from(table.rows[0]?.cells ?? []); // 页面上可能有别的表，先确认列名。
      const col = headers.findIndex(cell => cell.tagName === "TH" && cell.textContent.trim() === "货源商昵称");
      if (col < 0) continue; // 不是货源商表格，继续查找。
      const region = table.closest(".arco-table") || table; // 仅检查此表的加载、空态与分页。
      if (table.closest(loadingSelector) || region.querySelector(loadingSelector)) return null; // 正在重绘。
      const pagers = region.querySelector(".arco-pagination-list") ? region.querySelectorAll(".arco-pagination-list")
        : document.querySelectorAll(".arco-pagination-list"); // 当前站点可把分页栏放在表格外。
      if (pagers.length > 1) throw new Error("页面出现多个分页栏，无法确认货源商所在页。");
      const pager = pagers[0]; // 平台在单页或空表时可能隐藏分页栏。
      const empty = region.querySelector(".arco-empty, .arco-table-empty"); // 仅接受网页明确展示的空表。
      const active = pager?.querySelector(".arco-pagination-item-active"); // 当前页使用 Arco 的选中标记。
      const emptyPager = empty && pager && !active && !pager.querySelector("li") &&
        !Array.from(pager.querySelectorAll(".arco-pagination-item")).some(item => !item.matches(disableSelector)); // 空表可能只剩禁用箭头。
      const numbered = pager && !emptyPager; // 有数字按钮时须读取有效页码及页数。
      const page = numbered ? Number(active?.textContent.trim()) : 1; // 优先读取真实选中页。
      const total = numbered ? Number(active?.getAttribute("pages")) : 1; // pages 是平台给出的真实总页数，包括省略页。
      if (!Number.isSafeInteger(page) || !Number.isSafeInteger(total) || page < 1 || total < page) return null;
      const entries = []; // 每个商家保留独立的商店地址，同名商家可同时存在。
      for (const body of table.tBodies) {
        for (const tr of body.rows) {
          if (empty && (tr.contains(empty) || empty.contains(tr))) continue; // 空态提示行不是商家。
          const link = tr.cells[col]?.querySelector("a[href]"); // 只读取昵称单元格的店铺链接。
          const url = shopURL(link?.getAttribute("href")); // 网址用于区分同名商家及复核行身份。
          const name = link?.textContent.trim(); // 保留昵称原文，不取成交额、进货费等其他数据。
          if (!name || !url) return null; // 任意一行解析不全，整页重试而不遗漏该行。
          entries.push({ name, url, page, tr }); // 行节点只在本页定位时使用，不进入索引。
        }
      }
      if (!entries.length && !(empty && total === 1)) return null; // 区分未返回的数据与确实没有关联的列表。
      const signature = JSON.stringify(entries.map(entry => entry.url)); // 按行顺序记录身份，用于识别旧页数据。
      return { page, total, pager, entries, signature }; // 该快照只代表此刻渲染的列表。
    }
    return null; // 刷新后应用还没有渲染商家列标题。
  }

  async function stablePage(signal, before = null, target = null) {
    const deadline = Date.now() + 20000; // 给页面请求留出时间，始终没有完整数据就明确报错。
    let sampled = ""; // 记录上次完整、有效的页码与内容签名。
    let since = 0; // 内容连续稳定后再读取，可避免把逐行渲染中的列表收进索引。
    do {
      checkContext(signal); // 在每轮等待中检查取消或页面跳转。
      const view = readPage(); // 重新读取 DOM，不能复用 Vue 更新前的行节点。
      if (view && before && view.total !== before.total) throw new Error("检索期间总页数已变化，请重新更新列表。");
      if (view && before && view.page !== before.page && view.page !== target) {
        throw new Error("当前页已被切换，请重新更新列表。"); // 手动跳到了计划之外的页码。
      }
      const ready = view && (!before || (view.page === target && view.signature !== before.signature));
      const key = ready ? JSON.stringify([view.page, view.total, view.signature]) : ""; // 页码先变、商家未变时为空。
      if (key !== sampled) { // 内容变化后重新开始计时，避免读到上一页或半页数据。
        sampled = key;
        since = Date.now();
      }
      const settle = view?.entries.length ? 240 : 1400; // 空表留较长观察期，防止初始加载闪现空态。
      if (ready && Date.now() - since >= settle) return view; // 返回最后一次读到的全新行节点。
      await new Promise(resolve => setTimeout(resolve, 90)); // 让页面完成网络回调及表格更新。
    } while (Date.now() < deadline);
    checkContext(signal); // 在超时报错前再次识别用户主动停止或退出。
    const where = target ? `第 ${target} 页` : "当前页";
    throw new Error(`${where}未加载出可核对的商家列表，请检查登录和网络后再更新。`);
  }

  async function goTo(view, target, signal) {
    if (!Number.isSafeInteger(target) || target < 1 || target > view.total) {
      throw new Error("记录所在页已变化，请重新更新列表。"); // 索引值已超过当前分页范围。
    }
    while (view.page !== target) {
      checkContext(signal); // 每次点击前检查文件绑定的页面仍有效。
      const live = readPage(); // 不能操作已被 Vue 替换的旧页码控件。
      if (!live || live.page !== view.page || live.total !== view.total || live.signature !== view.signature) {
        throw new Error("翻页前列表已变化，请重新更新列表。"); // 避免点击其他页或后台刚替换的数据。
      }
      const number = Array.from(live.pager.querySelectorAll("li")).find(item => item.textContent.trim() === String(target));
      const direction = target > live.page ? 1 : -1; // 若中间页码折叠，就朝目标逐页前进。
      const arrow = direction > 0 ? ".arco-pagination-item-next" : ".arco-pagination-item-previous";
      const control = number || live.pager.querySelector(arrow); // 可以直接跳页时只需要点一次。
      if (!control || control.matches(disableSelector)) throw new Error("分页按钮不可用，请重新更新列表。");
      const expected = number ? target : live.page + direction; // 核对按钮本次应到达的实际页码。
      control.click(); // 仅点击分页区域的数字/箭头，不操作商家业务按钮。
      view = await stablePage(signal, live, expected); // 必须同时看到目标页和更换后的商家链接。
    }
    return view; // 返回目标页的稳定快照。
  }

  async function exclusive(work) {
    if (busy) throw new Error("正在读取商家列表，请等待当前操作结束。"); // 防止两个操作互相切走页面。
    busy = true; // 获取当前标签页内的操作权。
    try {
      return await work(); // 将可验证的结果或具体错误返回给面板。
    } finally {
      busy = false; // 即使网络超时或手动取消，下一次刷新也能正常开始。
    }
  }

  async function scan({ signal, onProgress } = {}) {
    return exclusive(async () => {
      const start = await stablePage(signal); // 上层已刷新列表页；这里等待真实首屏。
      let view = await goTo(start, 1, signal); // 无论从哪一页开始，都按完整页序读取。
      const total = view.total; // 整次扫描期间总页数必须保持一致。
      const rows = []; // 仅在全部读取且通过校验后才把索引交给面板。
      const urls = new Set(); // 避免跨页重复表明的页码错位或列表变化。
      for (let page = 1; page <= total; page += 1) {
        view = await goTo(view, page, signal); // 每次只进入预期页。
        for (const { name, url } of view.entries) {
          if (urls.has(url)) throw new Error(`第 ${page} 页出现重复店铺链接，请重新更新列表。`);
          urls.add(url); // 根据店铺链接保持身份唯一，昵称相同不受影响。
          rows.push({ name, url, page }); // 不将页面节点或平台其他列保存到索引。
        }
        onProgress?.({ page, total, count: rows.length }); // 向面板报告已经核实的页与商家数。
      }
      checkContext(signal); // 即使最后一页完成，也要尊重已经发出的停止操作。
      const restored = await goTo(view, start.page, signal); // 完整扫描后将分页栏恢复到开始页。
      if (restored.signature !== start.signature) throw new Error("更新期间开始页的商家已变化，请重新更新列表。");
      return { rows, total }; // 此时才向上层发布完整结果。
    });
  }

  async function locate(row, { signal } = {}) {
    return exclusive(async () => {
      const current = await stablePage(signal); // 先读取用户当前所在页，可能与上次查询不同。
      const view = await goTo(current, row.page, signal); // 通过平台原有分页栏返回记录所在页。
      const match = view.entries.find(item => item.url === shopURL(row.url) && item.name === row.name);
      if (!match) throw new Error("该页已找不到原记录，商家可能已改名或移动，请重新更新列表。");
      checkContext(signal); // 在滚动和高亮前最后核对页面。
      match.tr.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }); // 将正确的商家行带入视野。
      for (const cell of match.tr.cells) { // 逐个单元格高亮，让表格原有的背景样式不会遮住提示。
        cell.animate?.([{ backgroundColor: "#c4f4da" }, { backgroundColor: "#c4f4da", offset: 0.72 }, {}],
          { duration: 4500, easing: "ease-out" }); // 动画结束后自动恢复原来的颜色。
      }
      return true; // 面板可在确认定位成功后收起。
    });
  }

  globalThis.SupplierQuickList = Object.freeze({ scan, locate }); // 只向同一扩展的界面脚本公开这两个入口。
})();
