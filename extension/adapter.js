/* 只读取链动小铺实际显示的表格，商家与商品地址均来自页面上的官方入口。 */
(() => {
  "use strict";
  if (globalThis.GoodsAdapter) return; // 重复注入时复用同一把表格操作锁。
  const site = "https://wzyp.cn"; // 数据与操作仅限用户指定的平台。
  const directoryPath = "/merchant/my_parent/user"; // 已关联货源商的真实页面。
  const catalogPath = "/merchant/my_parent/parent_goods"; // “查看商品”按钮进入的真实目录。
  const disabled = ':disabled, [disabled], [aria-disabled="true"], .arco-btn-disabled, .arco-pagination-item-disabled';
  const clean = node => node?.textContent?.replace(/\s+/g, " ").trim() || ""; // 只取页面文字。
  const norm = value => value.replace(/\s/g, ""); // 识别平台按钮时忽略其装饰性空白。
  const visible = node => Boolean(node?.isConnected && node.getClientRects().length &&
    getComputedStyle(node).visibility !== "hidden"); // 脱离页面、折叠或不可见的节点不能用于执行操作。
  let busy = false; // 防止同一个标签页的两个任务同时翻页或点击。
  let pendingTurn = null; // 已点击但尚未核实的新页可继续等待，后一次请求不能误认迟到的旧行。
  const verificationSelector = ["WAF_NC_WRAPPER", "aliyunCaptcha-sliding-body"]
    .map(name => `#${name}, .${name}, [aria-label="${name}"]`).join(", "); // 只接受平台验证容器的已知标识。
  const verificationRoots = new Set(); // 普通列表绝大多数时候为空，不在每行或每次翻页时搜索整页文案。
  let verificationObserver;
  const noticeSelector = '.arco-message-error, .arco-notification-error, .arco-alert-error, .arco-message-warning, .arco-notification-warning, [role="alert"]'; // 只识别官网通知区域。
  const networkFailure = "读取页网络请求失败。"; // 固定消息供后台判断，不回传网页上的原始提示。
  const spinning = "读取页表格持续转圈。"; // 短暂加载仍由原来的稳定性检查处理。
  let pause = null; // 仅在当前临时文档内保留等待期间的提示。

  function networkNotice() {
    const notices = Array.from(document.querySelectorAll(noticeSelector)) // 不用商家昵称或商品名判断网络状态。
      .filter(node => visible(node) && !node.closest("table, [hidden], [aria-hidden='true']") && !node.querySelector("table"))
      .map(clean).join("\n"); // 忽略已隐藏的旧提示和包含表格的整页容器。
    if (/登录(?:状态)?已(?:失效|过期)|请重新登录|未登录|登录超时|已退出登录/u.test(notices)) throw new Error("登录已失效，请重新绑定。");
    if (/\b(?:403|429)\b|too many requests|rate[ -]?limit|访问受限|被拦截|限制访问|限流|频繁|频率限制|(?:访问|操作|请求).{0,8}(?:过快|太快)/iu.test(notices) ||
        /^(?:403\b|429\b|too many requests|访问受限|访问被拦截|操作频繁)/iu.test(document.title || "")) {
      throw new Error("平台提示访问受限，本轮已停止。请等限制解除后再继续读取。"); // 即使同时有普通网络错误也不自动刷新。
    }
    return /网络(?:连接|请求)?(?:失败|错误|异常|超时|中断)|请求超时|连接超时|network\s*error|failed to fetch/iu.test(notices); // 仅明确网络故障可触发延迟刷新。
  }

  function readFault(message) {
    pause?.stop(); // 不在同一标签叠加监听。
    const oldRows = new WeakSet(document.querySelectorAll("table.arco-table-element tbody tr")); // 不保存商品内容，只识别报错时已经显示的旧行。
    const record = {oldRows, network:message === networkFailure}; // 转圈期间也可能先后出现普通故障和限流。
    const observer = new MutationObserver(() => {
      try {
        assertNoVerification(); // 等待中曾要求真人验证也不再刷新。
        if (networkNotice()) record.network = true; // 在错误提示自行消失后仍保留本次故障标记。
      } catch (error) { record.blocked = error; record.stop(); } // 曾显示限流或账号失效时，即使复检时已消失也要停。
    });
    const timer = setTimeout(() => observer.disconnect(), 20000); // 后台关闭或重载导致收不到复检时也能自行清理。
    record.stop = () => { clearTimeout(timer); observer.disconnect(); };
    observer.observe(document.documentElement, {subtree:true, childList:true, characterData:true}); // 仅监听本地变化，不轮询站点。
    pause = record;
    return new Error(message); // 定时和是否刷新由后台统一决定。
  }

  function trackVerification(records) {
    for (const change of records) {
      if (change.target.closest?.("table")) continue; // 商品名和商家行均不是平台的验证框。
      if (change.type === "attributes") {
        if (change.target.matches(verificationSelector)) verificationRoots.add(change.target);
        else verificationRoots.delete(change.target); // 页面可能复用或重命名旧的容器。
        continue;
      }
      for (const node of change.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || node.matches("table, script, style, template")) continue;
        if (node.matches(verificationSelector)) verificationRoots.add(node);
        if (node.firstElementChild) for (const inner of node.querySelectorAll(verificationSelector)) verificationRoots.add(inner); // 仅检查新挂入的子树。
      }
    }
  }

  function assertNoVerification() {
    let roots = verificationRoots;
    if (!busy) roots = document.querySelectorAll(verificationSelector); // 单独探测是同步的一次读取，不在来源页留下监听。
    else if (!verificationObserver) {
      for (const node of document.querySelectorAll(verificationSelector)) verificationRoots.add(node); // 每次持续任务只做一次初次定位。
      verificationObserver = new MutationObserver(trackVerification);
      verificationObserver.observe(document, { childList: true, subtree: true, attributeFilter: ["id", "class", "aria-label"] });
    } else trackVerification(verificationObserver.takeRecords()); // 点击前也能看到本次事件循环中刚添加的提示。
    for (const root of roots) {
      if (!root.isConnected) { verificationRoots.delete(root); continue; }
      if (root.closest("table, [hidden], [aria-hidden='true']")) continue; // 隐藏备用布局和目录内容不会触发停止。
      const options = { checkOpacity: true, checkVisibilityCSS: true };
      if (root.checkVisibility && !root.checkVisibility(options) && getComputedStyle(root).display !== "contents") continue;
      const parts = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
          return node.matches("table, script, style, template, [hidden], [aria-hidden='true']") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
      }); // 若容器内仍保留旧表，跳过整棵表格子树。
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (!parent || (parent.checkVisibility && !parent.checkVisibility(options))) continue;
        if (!visible(parent)) continue;
        parts.push(walker.currentNode.nodeValue); // 仅从验证容器收集实际显示的提示文字，不接触或触发验证控件。
      }
      const prompt = parts.join("").replace(/[\s,，。:：]/gu, "");
      if (/请完成以下操作验证您是真人|请按住滑块拖动到最右边/u.test(prompt)) throw new Error("平台要求真人验证");
    }
  }

  function catalogKey(href) {
    const url = new URL(href, site); // 只解析已观察到的官方地址，不拼接商家参数。
    const keys = url.searchParams.getAll("agent_key"); // 一个地址只能对应一个明确的货源商参数。
    return url.origin === site && !url.username && !url.password && url.pathname === catalogPath &&
      keys.length === 1 && keys[0].trim() ? keys[0] : ""; // 其他页面或空参数都不可作为商家商品页。
  }

  function checkRoute(mode, href) {
    if (location.origin !== site) throw new Error("标签页已离开链动小铺，请重新绑定。");
    if ((mode === "directory" && location.pathname === directoryPath) ||
        (mode === "catalog" && catalogKey(location.href) && (!href || catalogKey(href) === catalogKey(location.href)))) {
      assertNoVerification(); return; // 已确认目标页面上的真人验证优先于缺少账号、表格或按钮。
    }
    throw new Error("页面或货源商已变化，请重新打开对应的官方列表。"); // 杜绝跨店执行操作。
  }

  function accountNow() {
    const names = new Set(Array.from(document.querySelectorAll(".index_headerShopName"))
      .filter(visible).map(clean).filter(Boolean)); // 顶栏中可能有隐藏的移动布局副本。
    if (names.size > 1) throw new Error("页面上出现多个当前店铺名称，请重新绑定。");
    return names.values().next().value || ""; // 页面尚未加载账号时暂时返回空值。
  }

  async function initialAccount(mode, arg) {
    const end = Date.now() + 16000; // 初次打开或刷新时给顶栏留出加载时间。
    do {
      checkRoute(mode, arg.url); // 登录失效或页面导航时立即退出。
      const account = accountNow(); // 每轮只读取当前界面右上角的店铺名称。
      if (arg.sourceCheck && networkNotice()) throw new Error("原名单页提示网络异常，本轮已停止。请检查原页。"); // 原始标签出现异常时不派发后台请求。
      if (arg.reader && (!account || account === arg.account) && networkNotice()) throw readFault(networkFailure); // 顶栏加载期间也要识别官网提示。
      if (account) {
        if (arg.account && arg.account !== account) throw new Error("绑定账号已改变，请重新绑定后更新。");
        return account; // 成功读取后，后续每轮翻页及点击都需要重新验证该值。
      }
      await waitForTable(120); // 顶栏或验证框出现时提前唤醒。
    } while (Date.now() < end);
    checkRoute(mode, arg.url); // 后台定时器迟到时，也先识别已显示的验证。
    throw new Error("读取不到当前登录店铺，请在链动小铺登录后重新绑定。");
  }

  function guard(ctx) {
    checkRoute(ctx.mode, ctx.url); // 商家商品目录同时核对真实 agent_key。
    if (accountNow() !== ctx.account) throw new Error("绑定账号已变化或登录已失效，操作已停止。");
    if (ctx.reader && networkNotice()) throw readFault(networkFailure); // 只监测后台读表，原名单与用户定位不会进入重试。
  }

  function recordPath(link, prefix) {
    const href = link?.getAttribute("href"); // 字段来自当前表格行内的原始链接。
    if (!href) return ""; // 行尚未绘制完成。
    let url;
    try { url = new URL(href, location.href); } catch { return ""; } // 畸形链接不能作为店铺或商品的身份。
    return url.origin === site && !url.username && !url.password && url.pathname.startsWith(prefix) &&
      /^([^/]+)\/?$/.test(url.pathname.slice(prefix.length)) ? url.pathname : ""; // 只保留商家或商品唯一的页面路径。
  }

  function button(cell, match) {
    return Array.from(cell.querySelectorAll('button, [role="button"], a.arco-btn'))
      .find(node => visible(node) && match(norm(clean(node)))); // 只识别可见且文字明确的官方按钮。
  }

  function readShop(cells, page) {
    const links = Array.from(cells["货源商昵称"].querySelectorAll("a[href]")).filter(visible);
    const shops = links.map(link => ({ key: recordPath(link, "/shop/"), name: link.innerText.replace(/\s+/g, " ").trim() }))
      .filter(item => item.key); // 同一格可能另有图标或其他链接，仅接受可见官方店铺身份。
    const identities = new Set(shops.map(item => item.key)), names = new Set(shops.map(item => item.name).filter(Boolean));
    if (identities.size !== 1 || names.size !== 1) return null; // 同名不同店可以跨行存在，单行内的身份必须唯一。
    const [{ key }] = shops, [name] = names;
    const enter = button(cells["操作"], value => /^查看商品(?:[（(][\d,]+[）)])?$/.test(value)); // 仅允许这一行的官方入口。
    const count = norm(clean(enter)).match(/[（(]([\d,]+)[）)]/); // 数量提示可缺失，不影响商家身份。
    const value = count ? Number(count[1].replaceAll(",", "")) : null;
    const expected = Number.isSafeInteger(value) ? value : null; // 未显示数量与平台明确显示零件有区别。
    return { key, data: { key, name, page, expected }, enter, row:cells["货源商昵称"].closest("tr") }; // 行节点仅供本页核实、滚动定位。
  }

  function stockFlag(value) {
    const text = norm(value).replace(/^库存[:：]?/, ""); // 接受“3张”“库存：3 张”等页面表示。
    const number = text.match(/^([\d,]+)(?:张|件|个|份|条|台|套|次|组)?$/); // 只认完整、单一的库存量。
    if (number) return Number(number[1].replaceAll(",", "")) > 0; // 零库存与正库存分开。
    if (/^(?:无货|缺货|无库存|售罄|已售罄|已售完|已抢光)$/.test(text)) return false;
    if (/^(?:有货|库存充足|充足|不限|无限|无限库存|不限量)$/.test(text)) return true;
    return null; // 未见过的状态保留未知，不能自行断定有库存。
  }

  function linkFlag(text) {
    if (/^(已对接|已关联|对接成功)$/.test(text)) return true; // 只统计平台明确标为已对接的商品。
    if (/^(未对接|未关联|未对接商品|待对接)$/.test(text)) return false; // 可确认尚未对接。
    return null; // 其他平台状态留给用户核实。
  }

  function contactMerchantName(cell) {
    for (const node of cell.querySelectorAll("div.index_userName")) { // 只识别联系方式列里平台专门呈现昵称的节点。
      if (!visible(node)) continue; // 隐藏的备用布局不参与索引。
      const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); // 避免读入隐藏文本或按钮文字。
      const pieces = [];
      while (text.nextNode()) {
        const parent = text.currentNode.parentElement;
        if (visible(parent) && !parent.closest('button, [role="button"], input, textarea, select, a[href^="mailto:"], a[href^="tel:"]')) {
          pieces.push(text.currentNode.nodeValue); // 保留昵称原有的内部空格。
        }
      }
      const nickname = globalThis.GoodsScope.merchantDisplayName(pieces.join("")); // 统一剥离联系号码、对接码等尾注。
      if (nickname) return nickname;
    }
    return ""; // 没有平台显示昵称时，不用附近的按钮、联系信息或商品名替代。
  }

  function productTitle(info) {
    const candidates = [], identities = new Set(); // 只辨认本单元格内可见、指向官方商品的锚点。
    for (const anchor of info.querySelectorAll("a[href]")) {
      if (!visible(anchor)) continue;
      const id = recordPath(anchor, "/item/"); // 商品身份只能来自原站真实 /item/ 路径。
      if (!id) continue;
      identities.add(id); // 即使是同一格里的缩略图也要核实归属，两个不同商品不能任选其一。
      const actions = 'button, [role="button"], .arco-btn';
      if (anchor.closest(actions) || Array.from(anchor.querySelectorAll(actions)).some(visible)) continue; // 操作控件不作为标题。
      const name = anchor.innerText.replace(/\s+/gu, " ").trim(); // 保留可见分行处的分隔，不收录隐藏文字。
      if (!name || /^(?:查看|详情|查看详情|商品详情|查看商品(?:详情)?|点击查看|前往商品|打开商品|浏览商品|商品链接|复制(?:商品)?链接|立即对接|联系TA|(?:立即|马上)?购买|下单|更多|链接|打开|前往|访问|进入|编辑)$/iu.test(name)) continue;
      candidates.push({ id, name, named: anchor.classList.contains("name") }); // 官方名称标记优先于无标记锚点。
    }
    if (identities.size !== 1) return null;
    const named = candidates.filter(candidate => candidate.named);
    const titles = named.length ? named : candidates; // 缺少 .name 时只接受唯一可见、带有效商品路径的标题锚点。
    return titles.length === 1 ? titles[0] : null;
  }

  function readProduct(cells, page, contactMerchant) {
    const info = cells["商品信息"]; // 仅读取列表中的商品信息，不打开商品正文。
    const title = productTitle(info);
    if (!title) return null; // 无商品身份或出现歧义时不把这页标为完整。
    const { id, name } = title;
    const kind = clean(Array.from(info.querySelectorAll(".arco-tag")).find(visible)); // 缺少类型标签时保留空值，交由范围规则判断。
    const category = clean(cells["商品分类"]); // 平台未提供分类列时保持为空。
    const {access, reason} = globalThis.GoodsScope.inspect({ name, kind, category }); // 使用同一次范围判定取得索引级别或匿名原因。
    const linkedText = clean(cells["对接状态"].querySelector(".item-span")) || clean(cells["对接状态"]);
    const linked = linkFlag(linkedText); // 整店是否合作也应计入被排除行，仅保留匿名的布尔汇总。
    const linkedDetail = linked === true ? clean(cells["对接状态"]).replace(/^(?:已对接|已关联|对接成功)\s*/u, "").trim() : ""; // 从同一原表单元格保留加价比例和销售价，未对接时不推测。
    if (!access) return { key:id, data:null, linked, reason }; // 排除项只参与查重和原因计数，不保存标题、价格、联系信息或操作。
    if (access === "title") return { key: id, linked, row:info.closest("tr"), data: { id, name, kind, category, titleOnly: true, page } }; // 即使旧记录只有标题，也保留现场表格行以便只读定位。
    const stateCell = cells["状态/库存"]; // 状态与库存位于同一列的不同标签中。
    const status = clean(stateCell.querySelector(".item-span")); // 平台展示的上下架状态。
    const stock = clean(stateCell.querySelector(".arco-tag")); // 平台展示的库存及单位。
    const listed = /^(正常|已上架|上架|销售中|在售)$/.test(status) ? true :
      /^(未上架|已下架|下架|停售|已停售|禁售|已禁用|禁用|已删除)$/.test(status) ? false : null;
    const available = stockFlag(stock); // 保留独立的库存三态。
    const referenceOnly = access === "reference", metadataOnly = access === "metadata";
    const interactive = access === "catalogue"; // 部分普通条目仅能核对原表字段。
    const dock = interactive && button(cells["操作"], text => text === "立即对接"); // 只从可办理的商品行寻找官方按钮。
    const contactButton = interactive && button(cells["联系方式"], text => /^联系TA$/i.test(text));
    const contact = interactive ? clean(cells["联系方式"]) : ""; // 只读项不采集商家联系方式。
    const canContact = Boolean(contactButton && !contactButton.matches(disabled)); // 只有现有可用按钮才能打开。
    const canDock = Boolean(dock && !dock.matches(disabled) && listed === true && available === true && linked === false);
    const cost = clean(cells["我的成本价"]); // 购买方实际看到的成本价，保留原格式。
    const baseCost = clean(cells["成本价"]); // 保留平台的另一价格字段以便界面区分。
    return { key: id, linked, dock, contactButton, row:info.closest("tr"), data: { id, name, kind, category, cost, baseCost, status, stock,
      listed, available, linked, linkedText, linkedDetail, contact, contactMerchant, canContact, canDock, referenceOnly,
      ...(metadataOnly ? {metadataOnly:true} : {}), page } }; // 字段来自同一个已确认的官方商品行。
  }

  const columns = { directory: ["货源商昵称", "操作"], catalog: ["商品信息",
    "我的成本价", "状态/库存", "联系方式", "对接状态", "操作"] }; // 必需列保持严格，特别是本账号的成本价。

  function declaredRows(region, pager) {
    let totals = Array.from(region.querySelectorAll(".arco-pagination-total")).filter(visible); // 与当前表同区域的明确总条数。
    if (!totals.length && pager) totals = Array.from(pager.closest(".arco-pagination")?.querySelectorAll(".arco-pagination-total") || []).filter(visible);
    if (!totals.length && Array.from(document.querySelectorAll("table.arco-table-element")).filter(visible).length === 1) {
      totals = Array.from(document.querySelectorAll(".arco-pagination-total")).filter(visible); // 当分页栏独立于唯一表格时使用。
    }
    if (totals.length !== 1) return null; // 无法唯一对应当前表时不作为完成证据。
    const match = norm(clean(totals[0])).match(/^(?:共(?:计)?|合计|总计)?([\d,]+)(?:条(?:记录|数据)?|项|件|家)$/u);
    if (!match) return null; // 每页条数、进度或非总数文案均不能当作记录数。
    const count = Number(match[1].replaceAll(",", ""));
    return Number.isSafeInteger(count) ? count : null;
  }

  function paginationFor(table, region) {
    for (let node = region; node; node = node.parentElement) {
      const pagers = Array.from(node.querySelectorAll(".arco-pagination-list")).filter(visible);
      if (!pagers.length) continue; // 有些页面的分页栏是表格的兄弟节点。
      const tables = Array.from(node.querySelectorAll("table.arco-table-element")).filter(visible);
      if (pagers.length !== 1 || tables.some(other => other !== table)) throw new Error("分页栏不能唯一对应当前表格，请重试。");
      return pagers[0]; // 就近选择同一容器内唯一对应当前表的分页。
    }
    return null;
  }

  function pageControls(pager) {
    const area = pager?.closest(".arco-pagination") || pager; // 下一页箭头也可能是数字列表的兄弟节点。
    const items = Array.from(pager?.querySelectorAll("li, .arco-pagination-item") || []).filter(visible);
    const numbers = items.filter(node => /^\d+$/.test(clean(node))); // 展示的数字未必连续，中段可折叠。
    const next = area?.querySelector(".arco-pagination-item-next"), prev = area?.querySelector(".arco-pagination-item-previous");
    return { items, numbers, next, prev };
  }

  function pageCount(pager, controls, page) {
    const advertised = new Set([pager, ...controls.numbers].map(node => node?.getAttribute("pages"))
      .filter(value => value && /^[1-9]\d*$/.test(value)).map(Number)); // 优先核实原生 pages 属性；选中项重绘时它也可能仍在其他数字项上。
    if (advertised.size) return advertised.size === 1 ? [...advertised][0] : null;
    const last = controls.numbers.at(-1), highest = Number(clean(last));
    if (!last || !visible(controls.next) || !visible(controls.prev)) return null; // 无总数、无完整翻页控件时不能猜末页。
    const siblings = Array.from(last.parentElement.children);
    const tail = siblings.slice(siblings.indexOf(last) + 1).filter(visible);
    if (tail.some(item => !item.matches(".arco-pagination-item-next, .arco-pagination-item-previous"))) return null; // 末尾仍有省略按钮不是终页证据。
    if (controls.next.matches(disabled) !== (highest === page)) return null; // 当前抵达末页时，下一页必须确实不可用。
    return highest; // 标准 Arco 数字页序列保留终页号码，折叠的中段不用于计算页数。
  }

  function pageNow(ctx) {
    ctx.problem = "尚未看到对应的表头"; // 失败只报告结构或计数，不回传商品和商家的私有行内容。
    const needed = columns[ctx.mode]; // 根据当前目录选择表结构。
    for (const table of document.querySelectorAll("table.arco-table-element")) {
      if (!visible(table)) continue; // 跳过隐藏的布局副本或旧列表。
      const headers = Array.from(table.rows[0]?.cells || [], cell => cell.tagName === "TH" ? norm(clean(cell)) : "");
      if (!needed.every(name => headers.includes(name))) continue; // 获取正确的商家表或商品表。
      const fields = ctx.mode === "catalog" ? needed.concat(["商品分类", "成本价"].filter(field => headers.includes(field))) : needed;
      const positions = fields.map(field => [field, headers.indexOf(field)]); // 可选列只在确实出现时读取。
      const region = table.closest(".arco-table") || table; // 锁定此表对应的本地状态。
      const loading = '.arco-spin-loading, .arco-spin-mask, [aria-busy="true"]'; // Arco 加载指示器。
      if (table.closest(loading) || Array.from(region.querySelectorAll(loading)).some(visible)) { ctx.problem = "表格仍显示加载状态"; return null; }
      const pager = paginationFor(table, region); // 单页和空列表可以没有分页栏。
      const empty = Array.from(region.querySelectorAll(".arco-empty, .arco-table-empty")).find(visible); // 必须见到明确空态。
      const active = pager?.querySelector('.arco-pagination-item-active, [aria-current="page"]'); // 平台标示的选中页。
      const controls = pageControls(pager);
      const declared = declaredRows(region, pager); // 平台有时在空的数字分页栏旁独立显示「共 0 条」。
      const blankPager = empty && pager && !controls.numbers.length && (declared === 0 ||
        (visible(controls.next) && visible(controls.prev) && controls.next.matches(disabled) && controls.prev.matches(disabled))); // 原生双箭头均禁用也可核实空表分页终态。
      const numbered = pager && !blankPager; // 数字分页必须能确认当前页与总页数。
      const page = numbered ? Number(clean(active)) : 1;
      const total = numbered ? pageCount(pager, controls, page) : 1;
      if (!Number.isSafeInteger(page) || !Number.isSafeInteger(total) || page < 1 || total < page) { ctx.problem = "分页栏尚无可核实的当前页或末页"; return null; }
      const entries = [], merchants = new Set(); // 店铺的公开昵称在独立集合内汇总。
      for (const body of table.tBodies) {
        for (const tr of body.rows) {
          if (!visible(tr)) continue; // 隐藏的表格旧布局或辅助行并非当前可见记录。
          if (empty && (tr.contains(empty) || empty.contains(tr))) continue; // 空态占位行没有商品身份。
          const cells = Object.fromEntries(positions.map(([field, index]) => [field, tr.cells[index]]));
          if (needed.some(name => !cells[name])) { ctx.problem = "数据行缺少必需列"; return null; } // 仍在渲染或存在无法识别的行。
          const merchant = ctx.mode === "catalog" ? contactMerchantName(cells["联系方式"]) : "";
          if (merchant) merchants.add(merchant); // 范围外行的昵称只汇入店级集合，不与其商品身份一起输出。
          const entry = ctx.mode === "directory" ? readShop(cells, page) : readProduct(cells, page, merchant);
          if (!entry) { ctx.problem = `第 ${entries.length + 1} 行的名称与官方链接尚未唯一对应`; return null; }
          entries.push(entry); // 记录页面中的真实顺序。
        }
      }
      if (!entries.length && !(empty && total === 1)) { ctx.problem = "尚未出现数据行或已核实的空表"; return null; }
      const incomplete = declared !== null && (entries.length > declared || (total > 1 && declared < total) ||
        (total === 1 && entries.length !== declared)); // 明示总数与本页或非空分页相矛盾时等待重绘。
      const unpagedFull = !numbered && entries.length >= 20 && declared !== entries.length; // 首屏满20行时，不能把迟到的分页栏当作单页。
      const watchShort = !numbered && declared === null && (ctx.mode === "directory" || ctx.expected > entries.length); // 名单短首屏或商品提示数较大时，等候可能稍晚出现的分页栏。
      const unconfirmedEmpty = ctx.mode === "directory" && !entries.length && declared !== 0 && !numbered && !blankPager;
      return { entries, merchants, page, total, pager, controls, declared, watchShort, waitingForCount: incomplete || unpagedFull || unconfirmedEmpty,
        sig: JSON.stringify(entries.map(entry => entry.key)) };
    }
    if (ctx.reader && Array.from(document.querySelectorAll('.arco-table .arco-spin-loading, .arco-table .arco-spin-mask, .arco-table[aria-busy="true"]')).some(visible)) {
      ctx.problem = "表格仍显示加载状态"; // 有时加载层会在表头之前出现，只认表格区域内的提示。
    }
    return null; // 首屏尚在加载，或导航后的页面不包含目标表格。
  }

  function waitForTable(ms) {
    return new Promise(done => {
      const selectors = ".arco-table, .arco-table-element, .arco-pagination, .arco-pagination-list, .arco-pagination-total, .index_headerShopName, " + verificationSelector + ", " + noticeSelector; // 短暂的错误提示也应唤醒当前检查。
      const observer = new MutationObserver(records => {
        if (records.some(change => change.target.parentElement?.closest(selectors) || change.target.closest?.(selectors) ||
          Array.from(change.addedNodes).some(node => node.matches?.(selectors) || node.querySelector?.(selectors)))) finish();
      }); // 数据、分页或顶栏发生变化时直接唤醒，后台定时器迟到也能继续读表。
      const timer = setTimeout(finish, ms); // 页面不再变化时，定时复核稳定期或超时。
      function finish() { clearTimeout(timer); observer.disconnect(); done(); } // 两种唤醒方式只完成同一次等待。
      observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    });
  }

  async function stable(ctx, before, target, merchant) {
    const context = JSON.stringify([ctx.mode, ctx.account, ctx.url]); // 只在同一文档、同一账号和同一列表延续未完成翻页。
    if (pendingTurn && pendingTurn.context !== context) pendingTurn = null;
    if (!before && pendingTurn) ({ before, target } = pendingTurn);
    const oldKeys = new Set(before?.keys || []); // 前一页的全部身份用于拒绝只更换部分行的过渡画面。
    const end = Date.now() + 16000;
    let spinStart = null; // 连续显示加载层才算转圈，短暂出现和分开的多次加载不累加。
    let sampled = "", since = 0, uncertainCount = null, finalKey = "", finalDeadline = 0;
    for (;;) {
      guard(ctx); // 账号、平台、商家地址任何一项变化都会停止。
      const sample = pageNow(ctx); // 每次都从当前页面重新读取。
      if (ctx.reader && !ctx.rechecking && ctx.problem === "表格仍显示加载状态") {
        spinStart ??= Date.now(); // 先给正常加载两秒时间，然后由后台暂停新任务并再等八秒。
        if (Date.now() - spinStart >= 2000) throw readFault(spinning);
      } else spinStart = null; // 加载层消失，重新开始计时。
      uncertainCount = sample?.waitingForCount ? sample.entries.length : null;
      const view = sample?.waitingForCount ? null : sample; // 未知的满页只等待，不给扫描器一个伪造的总页数。
      const changedTotal = view && before && (view.total !== before.total ||
        (before.declared != null && view.declared != null && before.declared !== view.declared));
      const unexpected = view && before && view.page !== before.page && view.page !== target; // 分页栏重绘中可能短暂显示默认页，先等待最终状态。
      const keys = view?.entries.map(entry => entry.key) || [];
      const duplicates = new Set(keys).size !== keys.length;
      const overlap = before && keys.some(key => oldKeys.has(key));
      let rowCount = null; // 上一完整非末页和官方总数可以给出这一页应有的行数。
      if (before && before.page < before.total && oldKeys.size) {
        if (view?.declared != null && Math.ceil(view.declared / oldKeys.size) === view.total) {
          rowCount = target === view.total ? view.declared - oldKeys.size * (view.total - 1) : oldKeys.size;
        } else if (ctx.mode === "directory" && target < before.total) rowCount = oldKeys.size; // 名单相邻非末页采用平台固定页长。
      }
      const incomplete = view && view.page === target && rowCount !== null && keys.length !== rowCount; // 结构无效时保留原诊断，不把无快照误报为 0 行。
      const missingMerchant = view && merchant && view.page === merchant.page &&
        !view.entries.some(entry => entry.key === merchant.key && entry.data.name === merchant.name);
      const ready = view && !changedTotal && !unexpected && !duplicates && !missingMerchant &&
        (!before || (view.page === target && !overlap && !incomplete && view.sig !== before.sig));
      if (changedTotal) ctx.problem = "列表总页数或总条数与翻页前不同";
      else if (unexpected) ctx.problem = "分页栏显示了预期以外的页码";
      else if (duplicates) ctx.problem = "本页出现重复的官方记录链接";
      else if (view && before && view.page !== target) ctx.problem = "仍在等待原生分页切换到目标页";
      else if (overlap) ctx.problem = "页码已切换，但表内仍有上一页的记录";
      else if (incomplete) ctx.problem = `该页应有 ${rowCount} 行，当前显示 ${keys.length} 行`;
      else if (missingMerchant) ctx.problem = "目标商家尚未出现在该页，可能仍在加载或名单顺序已变";
      const key = ready ? JSON.stringify([view.page, view.total, view.sig]) : ""; // 同时检查页码、总数和所有行身份。
      if (key !== sampled) { sampled = key; since = Date.now(); } // 身份变化后重新观察短暂稳定期。
      const settle = view?.watchShort ? 2000 : view?.entries.length ? 180 : 2000; // 空态与缺少分页证据的短页需要较长的稳定期。
      const now = Date.now();
      if (ready && now - since >= settle) { pendingTurn = null; return view; }
      if (now >= end) { // 即使后台定时器晚醒，先真实采样，再决定是否超时。
        if (!ready || (finalKey && (key !== finalKey || now >= finalDeadline))) break;
        if (!finalKey) { finalKey = key; finalDeadline = now + settle + 300; } // 首次在截止时才看到完整新页，只给这一组行一次复核机会。
      }
      await waitForTable(ready ? Math.min(260, Math.max(1, settle - (now - since))) : 260);
    }
    const where = target ? "第 " + target + " 页" : "当前页";
    if (uncertainCount !== null) throw new Error(`${where}显示 ${uncertainCount} 条，分页或总条数尚未核实，未记为完整。请确认分页或总条数后重试。`);
    throw new Error(`${where}没有出现可核对的完整列表（${ctx.problem}），请检查登录或重试。`);
  }

  async function go(ctx, view, target, merchant) {
    if (!Number.isSafeInteger(target) || target < 1 || target > view.total) throw new Error("记录所在页已变化，请更新。");
    while (target !== view.page) {
      guard(ctx); // 点击之前还要核验一次账号与目标商家。
      const live = pageNow(ctx) || await stable(ctx); // 控件正在重绘时先等它就绪，不重复发出导航。
      if (!live || live.page !== view.page || live.total !== view.total || live.sig !== view.sig) {
        throw new Error("翻页前列表已变化，请重试。");
      }
      const num = live.controls.numbers.find(node => clean(node) === String(target));
      const step = target > live.page ? 1 : -1; // 页码折叠时逐页前进或后退。
      const control = num || (step > 0 ? live.controls.next : live.controls.prev); // 优先点击目标数字，否则点击一步箭头。
      if (!visible(control) || control.matches(disabled)) throw new Error("所需的分页按钮不可用。");
      const expectedPage = num ? target : live.page + step;
      const before = { page: live.page, total: live.total, declared: live.declared, sig: live.sig, keys: live.entries.map(entry => entry.key) };
      guard(ctx); // 就绪等待与原生分页点击之间也必须确认页面未出现验证。
      pendingTurn = { context: JSON.stringify([ctx.mode, ctx.account, ctx.url]), before, target: expectedPage };
      control.click(); // 仅点击一次，读取超时之后对同一文档重试时沿用这次导航。
      view = await stable(ctx, before, expectedPage, merchant); // 等完整行，且只有在目标商家真实出现后才接受目标页。
    }
    return view; // 返回当前可验证的真实表格。
  }

  async function scan(ctx) {
    const start = await stable(ctx); // 等待已确认账号的列表可以读取。
    let view = await go(ctx, start, 1); // 始终从第一页开始。
    const total = view.total, seen = new Set(), data = [], merchants = new Set(); // 商家公开昵称不与排除商品建立对应关系。
    const omissionReasons = {}; // 每条未收录商品只计一个原因，输出不含此商品的身份或内容。
    let hasLinked = false; // 以整家店为单位判断是否存在已对接商品。
    for (let page = 1; page <= total; page += 1) {
      view = await go(ctx, view, page); // 每一页都必须按预期出现。
      for (const merchant of view.merchants) merchants.add(merchant); // 跨页去重，并保留昵称首次出现的顺序。
      for (const entry of view.entries) {
        if (seen.has(entry.key)) throw new Error("列表中出现重复记录，可能正发生变动，请更新后重试。");
        seen.add(entry.key); // 排除项也必须参与完整性验证。
        if (entry.linked === true) hasLinked = true; // 不保留被排除商品的身份或标题。
        if (entry.data) data.push(entry.data);
        else if (ctx.mode === "catalog") {
          if (!Object.hasOwn(globalThis.GoodsScope.omissionLabels, entry.reason)) throw new Error("未能核对一条商品的收录原因。");
          omissionReasons[entry.reason] = (omissionReasons[entry.reason] || 0) + 1;
        }
      }
    }
    guard(ctx); // 返回任何结果之前确认操作仍在同一账号、同一商家页面。
    const restored = await go(ctx, view, start.page); // 恢复读取前的页码并检查开始页身份稳定。
    if (restored.sig !== start.sig) throw new Error("检索期间开始页已经变化，请重试。");
    if (restored.declared !== null && restored.declared !== seen.size) throw new Error("逐页读取的行数与本表显示的总条数不同，请重试。");
    return { data, observed:seen.size, omitted:seen.size-data.length, omissionReasons, hasLinked, contactMerchants:Array.from(merchants) };
  }

  function actionNodes() {
    return Array.from(document.querySelectorAll('[role="dialog"], .arco-modal, .arco-drawer, .arco-popover-content, .arco-popconfirm-content'))
      .filter(visible); // 仅核实平台已经呈现的弹窗或联系信息面板。
  }

  function contactDetails(panel) {
    const fields = new Set(); // 只返回能配对到明确渠道标签的公开客服联系方式。
    const label = /^(?:客服|联系)?(微信(?:号)?|QQ(?:号|群)?|手机(?:号(?:码)?)?|电话(?:号码)?|邮箱|电子邮箱|Telegram|TG)(?:客服)?$/i;
    const omit = 'input, textarea, [contenteditable="true"], [role="log"], [role="textbox"], .chat, .chat-message';
    function add(rawLabel, rawValue) {
      const caption = rawLabel.trim().replace(/[:：]\s*$/, ""); // 保留平台给出的联系字段名称。
      if (!label.test(caption)) return; // 不采集没有标注用途的账号、字符串或其他内容。
      const value = rawValue.trim(); // 不读取输入框、图片或超链接地址。
      let valid;
      if (/邮箱/.test(caption)) valid = /^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/.test(value);
      else if (/QQ/i.test(caption)) valid = /^[1-9]\d{4,14}$/.test(value);
      else if (/电话|手机/.test(caption)) valid = /^\+?\d[\d ()-]{5,22}$/.test(value);
      else valid = /^@?[A-Za-z0-9][A-Za-z0-9_.-]{2,39}$/.test(value); // 微信或 Telegram 只取明确的账号样式。
      if (valid && value.length <= 100) fields.add(caption + " " + value);
    }
    for (const node of panel.querySelectorAll("dt, dd, label, th, td, p, div, span, li")) {
      if (fields.size >= 5) break; // 弹窗中只接受少量明确的客服字段。
      if (!visible(node) || node.closest(omit) || node.querySelector(omit)) continue; // 输入区、聊天区不参与提取。
      const ownText = Array.from(node.childNodes).filter(child => child.nodeType === Node.TEXT_NODE)
        .map(child => child.textContent.trim()).join(" ").trim(); // 只读这个可见节点自己带的文字。
      const pair = ownText.match(/^([^:：]{1,12})[:：]\s*(\S.{0,98})$/); // “客服微信：标识”在同一个文本节点。
      if (pair) add(pair[1], pair[2]);
      if (!label.test(ownText.replace(/[:：]\s*$/, ""))) continue;
      const next = node.nextElementSibling; // 亦支持相邻的标签和值字段。
      if (visible(next) && !next.matches(omit) && !next.querySelector(omit)) add(ownText, clean(next));
      const tail = node.nextSibling; // 有的平台把值紧接在标签后的纯文本中。
      if (tail?.nodeType === Node.TEXT_NODE) add(ownText, tail.textContent);
    }
    return Array.from(fields).join(" · "); // 纯二维码或只有外部入口时保持为空。
  }

  async function confirmOverlay(ctx, old, action, name) {
    const end = Date.now() + 7000; // 点击后只观察新出现的官方界面，不继续操作。
    do {
      guard(ctx); // 弹窗等待期间仍持续确认账号和目录归属。
      for (const node of actionNodes().filter(node => !old.has(node))) {
        const text = clean(node); // 内容只用于本地核实，不传出弹窗内数据。
        const title = clean(node.querySelector('.arco-modal-title, .arco-drawer-title, [role="heading"]'));
        const dockForm = /对接/.test(title) || (text.includes(name) && /对接/.test(text));
        const confirm = button(node, value => /^(确定|确认|确定对接|确认对接|立即对接|提交|下一步)$/.test(value));
        if (action === "dock" && dockForm && confirm) return ""; // 核实官方对接窗口与确认入口，但不点击确认。
        if (action === "contact" && /联系|微信|QQ|邮箱|电话|客服|二维码|Telegram/i.test(text)) {
          return contactDetails(node); // 只回填弹窗中标明渠道的联系方式。
        }
      }
      await waitForTable(100); // 官方验证框中途出现时，停止等待业务弹窗。
    } while (Date.now() < end);
    guard(ctx);
    throw new Error("已点击官方入口，但未能核实页面反馈。请查看当前标签页后再操作。");
  }

  async function selectRow(ctx, value, key) {
    const merchant = ctx.mode === "directory" ? {page:value.page,key,name:value.name} : undefined; // 名单翻页时同时核对目标商家。
    const current = await stable(ctx, undefined, undefined, merchant);
    const view = await go(ctx, current, value.page, merchant); // 回到索引记录的真实页码。
    guard(ctx); // 读取动作所针对的行之前再检查账号。
    const live = pageNow(ctx); // 使用此刻页面上的控件和状态。
    if (!live || live.page !== view.page || live.sig !== view.sig) throw new Error("页面内容刚刚变化，请更新后重试。");
    const rows = live.entries.filter(entry => entry.key === key); // 同一行身份在该页只能出现一次。
    if (rows.length !== 1 || !rows[0].data || rows[0].data.name !== value.name) {
      throw new Error("未找到可核对的原记录，名称、位置或可用范围可能已变化，请更新。");
    }
    return rows[0]; // 此时得到的是重新核实的数据和真实 DOM 按钮。
  }

  async function act(ctx, arg) {
    const { product, action } = arg; // 调用者指定来自查询结果的商品及所需动作。
    if (!product || globalThis.GoodsScope?.classify(product) !== "catalogue") throw new Error("此记录不在可使用的商品范围内。");
    if (!["dock", "contact", "recheck"].includes(action)) throw new Error("无法识别此操作。");
    const entry = await selectRow(ctx, product, product.id); // 在已核实的商家目录中定位商品。
    const fresh = entry.data; // 后面的所有判断均以最新页面为准。
    if (fresh.referenceOnly || fresh.titleOnly || fresh.metadataOnly) throw new Error("此商品仅供查阅。"); // 现场重新归类后再允许操作或回填明细。
    if (action === "recheck") return { product: fresh }; // 返回重新读取的价格、库存及对接状态。
    if (action === "dock") {
      if (fresh.linked === true) throw new Error("该商品已对接，请刷新结果。");
      if (fresh.listed === false) throw new Error("该商品已下架。");
      if (fresh.available === false) throw new Error("该商品已无库存。");
      if (fresh.linked !== product.linked) throw new Error("该商品的对接状态已变化，请更新后重新选择。");
      if (!fresh.canDock) throw new Error("无法核实上架、库存和未对接状态，或官方“立即对接”按钮不可用。");
    } else if (!fresh.canContact) throw new Error("该行的“联系TA”入口不可用，请查看平台显示的联系方式。");
    const control = action === "dock" ? entry.dock : entry.contactButton; // 精确选择被用户请求的按钮。
    const old = new Set(actionNodes()); // 预先存在的其他弹窗不能作为本次操作成功的依据。
    guard(ctx); // 在唯一一次业务按钮点击前再次核实账号与商家。
    if (old.size) throw new Error("原页面已有弹窗，请先处理后再试。");
    control.click(); // 只打开平台入口，不点击“确定”或发送消息。
    const details = await confirmOverlay(ctx, old, action, fresh.name); // 核实出现官方界面，联系动作可取回明确字段。
    return { product: fresh, opened: action, contactDetails: details }; // 原标签页留给用户继续操作。
  }

  async function run(cmd, arg = {}) {
    if (cmd === "verification") { // 后台等待或刷新前只做本地核对，不点分页和商家按钮。
      const mode = location.pathname === directoryPath ? "directory" : "catalog";
      checkRoute(mode, arg.url); // 原有真人验证检查优先于任何恢复。
      if (arg.reader) {
        const network = networkNotice(); // 必须先排除限流和登录提示。
        if (!arg.recheck && network) throw readFault(networkFailure);
        if (arg.recheck) {
          const prior = pause; pause = null; prior?.stop(); // 同一份记录只能用于本次复检。
          if (prior?.blocked) throw prior.blocked; // 等候期间的短暂限流通知优先于表格恢复。
          const current = accountNow(); // 刷新前账号不一致或不可确认时停止。
          if (!current || current !== arg.account) throw new Error("读取页账号无法确认，本轮已停止。请检查登录状态。");
          if (network) return false; // 通知持续存在时没有可信表格，交由后台按刷新次数限制处理。
          const view = pageNow({mode, expected:arg.expected}); // 只看当前表是否自行恢复，不发送网络请求。
          if (!view || view.waitingForCount) return false; // 空白页、加载层和未核实的行数都不能当作已恢复。
          const failed = prior?.network || arg.failedNetwork; // 网络错误下的旧行和空态都不能直接用于判断恢复。
          if (!view.entries.length && (failed || arg.expected > 0)) return false; // 预期有商品时不能把故障后的空表当作读完。
          if (failed && view.entries.some(entry => prior?.oldRows.has(entry.row))) return false; // 错误发生前的行仍在显示。
          return !pendingTurn || (view.page === pendingTurn.target && view.sig !== pendingTurn.before.sig); // 翻页时必须看到新页。
        }
      }
      return true;
    }
    if (busy) throw new Error("当前标签页正在执行其他商品查询操作。");
    if (!["account", "directory", "directoryPage", "enter", "locate", "locateProduct", "catalog", "act"].includes(cmd)) throw new Error("未识别的商品查询指令。");
    const mode = (cmd === "account" ? location.pathname === directoryPath : ["directory", "directoryPage", "enter", "locate"].includes(cmd))
      ? "directory" : "catalog"; // 分离两种经过核实的页面。
    if (cmd !== "account" && !arg.account) throw new Error("缺少已绑定的店铺账号，请重新绑定。");
    if (cmd === "directoryPage" && (!Number.isSafeInteger(arg.page) || arg.page < 1)) throw new Error("商家名单页码必须为正整数。");
    if (["act","locateProduct"].includes(cmd) && (!arg.url || !catalogKey(arg.url))) throw new Error("未提供已核实的官方商家商品目录。");
    busy = true; // 串行执行，避免快速重复点击。
    try {
      const account = await initialAccount(mode, arg); // 取得并核实真实账号。
      if (cmd === "account") return account; // 首次绑定时只返回顶栏店铺名称。
      const expected = cmd === "catalog" && Number.isSafeInteger(arg.expected) && arg.expected >= 0 ? arg.expected : null;
      const ctx = { account, mode, url: mode === "catalog" ? location.href : null, expected, reader:arg.reader, rechecking:arg.rechecking }; // 刷新后的复核保留原版正常等待时间，不能再次触发延迟刷新。
      if (cmd === "directory") return { shops: (await scan(ctx)).data, account }; // 跨页读取所有商家。
      if (cmd === "directoryPage") {
        const view = await go(ctx, await stable(ctx), arg.page); // 从当前页继续，单页返回后不重放首页或原路折返。
        guard(ctx); // 提交这页之前最后核验顶栏与真实目录。
        const result = { account, page: view.page, total: view.total, shops: view.entries.map(entry => entry.data) };
        if (view.declared !== null) result.declared = view.declared; // 明示总记录数时保留，包括官网明确显示的零。
        return result;
      }
      if (cmd === "enter" || cmd === "locate") {
        const entry = await selectRow(ctx, arg.shop, arg.shop.key); // 链接、昵称与页码共同核实商家。
        guard(ctx); // 在进入货源商之前确认账号未改变。
        if (cmd === "locate") {
          if (!visible(entry.row)) throw new Error("目标商家行暂时不可见。");
          entry.row.scrollIntoView({ block:"center", inline:"nearest" });
          entry.row.animate([{outline:"3px solid #28785c",outlineOffset:"-3px"},{outline:"3px solid transparent",outlineOffset:"-3px"}],
            {duration:6500}); // 短暂突出准确的官网行，不点击原站任何业务按钮。
          return { page:entry.data.page, key:entry.key };
        }
        if (!entry.enter || entry.enter.matches(disabled)) throw new Error("该商家的官方“查看商品”按钮不可用。");
        entry.enter.click(); // 不拼接 agent_key，由调用者观察平台实际导航。
        return { clicked: true }; // DOM 可能在导航后立刻卸载，下一次命令在真实商品页中运行。
      }
      if (cmd === "act") return await act(ctx, arg); // 核对目标商品后才允许动作。
      if (cmd === "locateProduct") {
        const product = arg.product;
        if (!product || typeof product.id !== "string" || !product.name || !Number.isSafeInteger(product.page)) throw new Error("商品来源或页码无法核实。");
        const entry = await selectRow(ctx,product,product.id); // 使用原商品表的身份与页码再次核实。
        guard(ctx);
        if (!visible(entry.row)) {
          throw new Error("该商品已变化，请更新目录后重新定位。");
        }
        entry.row.scrollIntoView({block:"center",inline:"nearest"});
        entry.row.style.outline = "3px solid #28785c"; // 持续标记目标行，直到原表重新渲染或用户离开页面。
        entry.row.style.outlineOffset = "-3px"; // 轮廓放在行内，避免遮挡相邻商品。
        return {id:entry.key,page:entry.data.page}; // 仅滚动并突出原始行，保留官方页面供用户阅读。
      }
      if (typeof globalThis.GoodsScope?.inspect !== "function") throw new Error("商品范围规则未加载，无法读取商品。");
      const result = await scan(ctx); // 一律遍历真实商品页，即使上一层按钮提示为零。
      return { url: ctx.url, products: result.data, omitted: result.omitted, observed: result.observed,
        omissionReasons:result.omissionReasons, hasLinked:result.hasLinked, contactMerchants:result.contactMerchants };
    } finally {
      verificationObserver?.disconnect(); verificationObserver = null; // 成功、失败以及真人验证中断均不留下后台监听。
      verificationRoots.clear(); // 并行只读探测可以借用本任务的监听，但只有持锁的命令负责释放它。
      busy = false; // 无论完成、错误或导航，解除本页操作锁。
    }
  }

  globalThis.GoodsAdapter = Object.freeze({ run }); // 只暴露显式指令入口。
})();
