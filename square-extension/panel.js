// 每次操作只选一次动效。刷新同一行的状态不会改变动画，也不参与接口计时。
function setSquareButtonBusy(control, busy) {
  if (!control) return; // 自动回查没有固定的发起按钮，仍有顶部状态栏。
  if (busy && control.getAttribute("aria-busy") !== "true") {
    const styles = ["ring", "dots", "bars"]; // 圆环、跳动的三点和起伏的短柱。
    control.setAttribute("data-motion", styles[Math.floor(Math.random() * styles.length)]);
  }
  control.setAttribute("aria-busy", String(busy)); // 辅助技术和动画共用同一个忙碌状态。
}

// 独立弹窗的生命周期。关闭后丢弃查询、勾选、报表和会话引用。
function openSquarePanel(root, route, gateway, onClosed) {
  "use strict"; // 所有状态只属于这一个工作台。
  const source = route === "square"; // 不与原有快查目录、缓存或脚本通信。
  const view = createSquareView(); // 控件只在用户点开时创建。
  const model = createSquareCatalog(); // 筛选与预览使用相同的金额规则。
  const tasks = createSquareTasks(route, model, gateway(route)); // 会话限定于当前页面。
  const { node, button, icon, spacer, link } = view; // 所有交互使用原生控件。
  const dialog = node("dialog"); // 让浏览器管理焦点、键盘和底层页面的交互隔离。
  const header = node("header"); // 固定工作台标题。
  const logo = node("div", "brand"); // 自绘图标区分来源。
  logo.append(icon(source ? "search" : "goods")); // 不加载第三方图标。
  const heading = node("div"); // 主标题与站点范围。
  const title = node("h2"); // 切换页面时同步更新读屏标题。
  title.id = "square-heading"; // 只在当前影子树内使用。
  dialog.setAttribute("aria-labelledby", title.id); // 弹窗名称与可见标题一致。
  const context = source ? "货源广场" : route === "goods:1" ? "代销商品" : "自营商品"; // 特别标明店铺查询范围。
  heading.append(title, node("p", "muted", "链动小铺 · " + context + "　/　仅连接 wzyp.cn")); // 提示本次目标站点。
  const jump = source ? link("商品管理 ↗", "https://wzyp.cn/merchant/goods/list?is_proxy=1") : link("货源广场 ↗", "https://wzyp.cn/merchant/my_parent/source_square"); // 在独立标签页切换。
  const close = button("", "close plain", () => exit(true)); // 右上角直接退出。
  close.setAttribute("aria-label", "关闭工具"); // 读屏器说明。
  close.append(icon("close")); // 无外部图片。
  header.append(logo, heading, spacer(), jump, close); // 标题右侧保留切换和关闭。
  const notice = node("div", "note"); // 不遮挡操作的状态栏。
  const message = node("span"); // 所有提示只放文本。
  message.setAttribute("role", "status"); // 异步进度由辅助技术朗读。
  const meter = node("div", "batch-meter"); // 进度常驻提示栏，收起查询条件后仍然可见。
  const track = node("div", "batch-track"); // 淡色光带仅表示正在等待。
  const fill = node("div", "batch-fill"); // 实色部分只显示本批已经核对完成的页数。
  const counter = node("span"); // 与正在访问的官网页码区分。
  track.append(fill);
  meter.append(track, counter);
  meter.setAttribute("role", "progressbar"); // 辅助技术可直接取得当前页数和本批上限。
  meter.setAttribute("aria-label", "本批已读页数");
  meter.hidden = true; // 没有多页任务时让出空间。
  let retryHiddenRow = null; // 仅保留当前提示中被筛选隐藏的待核实商品。
  const retry = button("再次核对", "plain", () => retryHiddenRow?.()); // 隐藏结果也能单独重查。
  retry.hidden = true; // 正常的行内核对无需占用提示栏。
  const stop = button("停止", "stop", () => exit(false)); // 用户主动中止，已确认页仍保留。
  stop.hidden = true; // 空闲时不显示。
  notice.append(message, meter, ...(source ? [retry] : []), stop); // 读取中可停止，广场隐藏的待核实记录可以重查。
  const content = node("div", "workspace"); // 工作区在列表、报表和预览之间切换。
  const footer = node("footer"); // 操作栏独立于结果滚动。
  const layout = source ? createSquareLayout(dialog, header, content, view, text => notify(text, true), createSquareWindowSession) : null; // 广场的按钮和触底手势均支持显示器全屏。
  const lifetime = new AbortController(); // 关闭工作台时解除键盘和标签可见性监听。
  const batch = { rows: [], selected: new Set(), locked: new Set(), uncertain: new Set(), groups: new Map(), query: null, through: 0, done: false, total: null }; // 不写入任何持久化存储。
  let controller = null, writing = false, destroyed = false, previous = null; // 正在执行的任务与返回行为。

  function notify(text, error = false, retryAction = null) {
    if (destroyed) return; // 旧会话回调不能污染新面板。
    message.textContent = text; // 不回显原始接口、账号或隐私字段。
    meter.hidden = true; // 其他操作和错误提示不沿用上次的进度。
    retryHiddenRow = retryAction; retry.hidden = !retryAction; // 新提示自动释放上一件商品的操作。
    notice.classList.toggle("error", error); // 颜色与文字共同说明问题。
    notice.hidden = !text && !controller; // 没有状态时给结果区更多空间。
  }

  function progress(text, completed = 0, total = 0) {
    notify(text); // 单页及没有确定总量的操作只显示当前步骤。
    if (destroyed || total <= 1) return;
    meter.hidden = false; // 一批有多页时，等待首页也能看到 0 页起点。
    meter.setAttribute("aria-valuemax", String(total)); // 以已知的本批末页为准。
    meter.setAttribute("aria-valuenow", String(completed)); // 成功收到并确认一页后才推进。
    counter.textContent = "本批已读 " + completed + " / " + total + " 页";
    fill.style.transform = "scaleX(" + completed / total + ")"; // 由 CSS 补间，无需定时器。
  }

  function screen(label, blocks, actions, backAction = null) {
    if (destroyed) return; // 在途请求返回时可能已离开该页面。
    previous = backAction; // 子页面的 Esc 先回列表。
    title.textContent = label; // 更新可见标题。
    content.replaceChildren(...blocks); // 不通过未信任的 HTML 插入页面。
    footer.replaceChildren(...actions); // 清理上一页按钮，不保留隐式提交。
    footer.hidden = !actions.length; // 商家名单没有商品批量操作。
    layout?.setScreen(!backAction); // 报表和确认页退出结果浏览模式。
    content.scrollTop = 0; // 新页面从上方开始。
    notify(""); // 丢弃上一页的临时提示。
  }

  async function run(job, edit = false, after = null, trigger = null) {
    if (controller || destroyed) return; // 双击、连按和过期事件不会并发执行。
    controller = new AbortController(); // 一次用户操作对应一个停止信号。
    setSquareButtonBusy(trigger, true); // 队列等待开始即反馈，回车搜索与点击使用同一个按钮。
    notice.toggleAttribute("data-running", true); // 没有固定触发按钮的自动核对也有可见反馈。
    writing = edit; // 区分只读与已经可能改变店铺的动作。
    content.inert = footer.inert = true; // 请求期间锁定输入，禁止替换已核对目标。
    stop.hidden = false; // 可随时请求停止。
    stop.disabled = false; // 新任务重新开放。
    stop.textContent = edit ? "停止后续提交" : "停止读取"; // 不暗示能撤销已发送的请求。
    notify("处理中…"); // 执行前清除旧提示。
    try {
      await job(controller.signal, progress); // 逐页或逐项提供真实进度。
    } catch (error) {
      notify(controller.signal.aborted ? "已停止，已读内容仍保留在本次列表。" : error.message, true); // 不启动自动重试。
    } finally {
      setSquareButtonBusy(trigger, false); // 异常、停止和正常结束都恢复原按钮。
      notice.toggleAttribute("data-running", false); // 在下一次自动核对之前停止本次动画。
      controller = null; // 本次任务已结束。
      writing = false; // 恢复普通关闭行为。
      if (!destroyed) {
        content.inert = footer.inert = false; // 解除操作锁。
        stop.hidden = true; // 没有运行的任务时隐藏。
        notice.hidden = !message.textContent; // 回归普通页面。
        after?.(); // 只更新当前任务需要的显示内容。
        list.flushChecks(); // 正在读取或提交时收到的单件回查在空闲后再执行。
      }
    }
  }

  function destroy() {
    if (destroyed) return; // 允许页面关闭和路由切换同时清理。
    destroyed = true; // 在通知任务前使异步 UI 回调失效。
    lifetime.abort(); // 已关闭的面板不再响应窗口键盘或返回标签页的事件。
    controller?.abort(); // 排队中的页面与写操作就此停止。
    layout?.destroy(); // 解除当前弹窗的滚轮监听。
    if (dialog.open) dialog.close(); // 释放浏览器焦点和页面交互。
    dialog.remove(); // 不保留任何结果 DOM。
    batch.selected.clear(); batch.locked.clear(); batch.uncertain.clear(); batch.groups.clear(); // 清空临时选择及分类。
    batch.rows.length = 0; // 页面销毁后不缓存商品资料。
    onClosed(); // 释放入口持有的工作台句柄。
  }

  function exit(closeRequested) {
    if (controller && (!closeRequested || writing)) {
      controller.abort(); // 已发送的写请求还要等待本次回执。
      stop.disabled = true; // 防止重复停止。
      notify(writing ? "正在停止后续操作，已发出的请求可能已生效，请等待回执。" : "正在停止读取…"); // 不把已发送的动作误报为已撤销。
    } else if (!closeRequested && previous) previous(); // Esc 先退回前一层。
    else destroy(); // 退出时丢弃本次数据。
  }

  function escape() {
    if (!layout?.restoreOnCancel()) exit(false); // 先恢复全屏，普通窗口沿用原来的返回或关闭操作。
  }
  if (source) {
    dialog.setAttribute("closedby", "none"); // 广场自行处理 Esc，避免 Edge 还原窗口时又自动关闭同一个弹窗。
    function escapeKey(event) {
      if (!dialog.open || !event.isTrusted || event.defaultPrevented || event.isComposing || event.key !== "Escape") return; // 输入法和控件可先处理各自的取消操作。
      event.preventDefault(); // 此键只执行一次工作台的退出或返回。
      event.stopPropagation(); // 避免原站同时处理相同按键。
      if (!event.repeat) escape(); // 长按 Esc 不连续关闭多层界面。
    }
    dialog.addEventListener("keydown", escapeKey); // 焦点在筛选区或表格时由弹窗响应。
    window.addEventListener("keydown", event => {
      if (!event.composedPath().includes(root.host)) escapeKey(event); // Edge 切换窗口状态后可能暂时将焦点放在页面本身。
    }, { capture: true, signal: lifetime.signal });
  }
  dialog.addEventListener("cancel", event => { event.preventDefault(); escape(); }); // 兼容原生弹窗取消请求。
  for (const name of ["keydown", "keyup", "input", "change", "click"]) dialog.addEventListener(name, event => event.stopPropagation()); // 不触发页面快捷键。
  dialog.append(header, notice, content, footer); // 保证“停止”始终可用。
  root.append(dialog); // 与站点样式隔离。
  const panel = { view, source, model, tasks, batch, screen, run, notify, footer,
    signal: lifetime.signal, get busy() { return destroyed || !!controller || !!previous; } }; // 核对要等原搜索页可用。
  const list = createSquareResults(panel); // 一次构建，返回时不丢失滚动与选择。
  panel.back = list.show; // 报表、预览、回执共用返回入口。
  list.show(); // 初始阶段不发起任何站点请求。
  dialog.showModal(); // 焦点与 Tab 导航只留在面板内。
  list.focus(); // 方便直接输入关键词。
  return destroy; // 外层路由变动时可立即销毁。
}

// 搜索条件、筛选和跨页选择。官网查询与本地筛选分开，避免每次打字都请求站点。
function createSquareResults(panel) {
  "use strict"; // 不保存或记录用户输入。
  const { view, source, model, tasks, batch, screen, run, notify } = panel; // 当前独立工作台。
  const { node, button, input, field, select, checkbox, check, groupPicker, table, titleCell, badge, state, spacer, empty } = view; // 复用本地样式。
  const queryBar = node("div", "query"); // 只有本栏的明确点击才会开始官网查询。
  const keyword = input(source ? "留空读商家，输入商品名查货源" : "按商品名称查询，留空读取全部"); // 自动模式按关键词决定查询对象。
  const kind = select([...(source ? [["auto", "自动"], ["merchant", "商家"]] : []), ...Object.entries(model.types)]); // 也可明确指定名单或商品类型。
  const navigation = source ? createSquareNavigation() : null; // 仅在广场提供站内商家页与原表定位。
  const checks = new Map(); // 仅保留本轮查询中实际点过单件对接的商品。
  const visibleLinks = new Map(); // 当前本地结果页各行的状态控件，翻页时重新建立。
  const knownMerchants = new Map(); // 仅在这次打开的工作台内，用官网已读名片补齐商品所属商家的入口。
  function rememberMerchants(rows) {
    for (const item of rows) {
      if (!item.merchantId || !item.agentKey) continue; // 不使用昵称或商品编号推算商家身份。
      const known = knownMerchants.get(item.merchantId); // 只接受同一商家编号对应唯一的对接码。
      knownMerchants.set(item.merchantId, known === undefined || known === item.agentKey ? item.agentKey : null);
    }
  }
  function withMerchant(item) {
    const key = !item.agentKey && item.merchantId ? knownMerchants.get(item.merchantId) : null; // 优先使用当前记录的官网入口。
    return key ? { ...item, agentKey: key } : item;
  }
  function pageInput(label, value) {
    const control = input(label); // 每个页码输入都对应一个可访问标签。
    control.type = "number"; control.min = "1"; control.step = "1"; // 页码从一开始。
    control.value = value; // 结束页可空，未设置时读到官网末页。
    return control;
  }
  const count = source ? pageInput("1–20", "1") : select([1, 3, 5, 10, 20].map(n => [n, n + " 页"])); // 每批读取任意 1 至 20 页。
  if (source) count.max = "20"; // 网站读取任务仍分批进行。
  const from = pageInput("1", "1"), until = pageInput("不限", ""); // 终页包含在本次范围内。
  const chosenType = () => kind.value === "auto" ? (model.clean(keyword.value) ? "card" : "merchant") : kind.value; // 自动商品查询默认卡密。
  const showingMerchants = () => source && (batch.query ? batch.query.mode === "merchants" : chosenType() === "merchant"); // 新输入不改变已经展示的结果类型。
  let choices = new Map(), groupType = ""; // 尚未执行的查询与已加载结果各自保留分类，避免更换类型时串用。
  const category = groupPicker("筛选分类", "全部分类", () => choices); // 支持按层级、名称、编号筛选。
  const fetchGroups = button("读取分类", "", () => run(async (signal, progress) => {
    progress("正在读取当前类型的店铺分类"); // 不必先加载全部商品。
    const groups = await loadGroups(signal); // 查询栏可以先于商品列表单独加载当前类型的分类。
    notify("已读取 " + groups.size + " 个" + model.types[groupType] + "分类" + (groups.size ? "，可输入名称或编号查找。" : "。")); // 直接统计本次返回的分类，不读取旧商品批次。
  }, false, render, fetchGroups));
  const start = button(source ? "搜索货源" : "加载商品", "primary", () => load(false)); // 重新查询会替换本次集合。
  start.setAttribute("data-loading-label", "加载中"); // 店铺查询也使用同宽的等待按钮。
  queryBar.append(field(source ? "搜索对象" : "商品类型", kind, "narrow"), field(source ? "广场搜索" : "店铺查询", keyword, "grow")); // 当前查询条件。
  if (!source) queryBar.append(...category.fields, fetchGroups); // 广场不读取店铺分类。
  if (source) queryBar.append(field("起始页", from, "page-field"), field("结束页", until, "page-field")); // 可直接从指定页开始。
  queryBar.append(field(source ? "每次读取（页）" : "每次读取", count, source ? "page-field" : "narrow"), start); // 范围与每批大小分别控制。
  const filters = node("div", "filters"); // 以下所有控件均只在内存中过滤。
  const text = input(source ? "名称、商家、分类或编号" : "名称、分类或编号"); // 多关键词空格分隔。
  const min = input("不限", 14), max = input("不限", 14); // 分别允许不设价格边界。
  const stock = select([["", "全部库存"], ["in", "有库存"], ["out", "缺货"], ["na", "无需库存"], ["unknown", "未提供"]]); // 不能把无库存要求的商品当作售罄。
  const status = select([["", "全部状态"], ["on", "已上架"], ["off", "未上架"], ["unknown", "未提供"]]); // 独立的上架条件。
  const linked = select([["", "全部对接"], ["no", "未对接"], ["yes", "已对接"], ["unknown", "未提供"]]); // 未知对接状态仍可查看。
  const reset = button("重置筛选", "plain", () => {
    for (const control of [text, min, max, stock, status, linked]) control.value = ""; // 不清空官网关键词和分类。
    order = ""; // 回到官方结果顺序。
    firstPage(); // 仅重新绘制本地结果。
  });
  const productFields = [field("最低价（元）", min, "narrow"), field("最高价（元）", max, "narrow"), field("库存", stock), field("上架状态", status)]; // 商家名单无需商品条件。
  if (source) productFields.push(field("对接状态", linked)); // 店铺管理不显示不适用的条件。
  filters.append(field("在已读结果中找", text, "grow"), ...productFields); // 所有条件只过滤当前已读范围。
  filters.append(reset); // 始终提供一键恢复排序和筛选。
  const bar = node("div", "bar"); // 显示当前查询结果范围。
  const collapse = button("收起条件", "plain conditions-toggle", () => {
    const hide = !filters.hidden; // 在小屏幕上可将结果区扩展到整个工作台。
    queryBar.hidden = filters.hidden = hide; // 不销毁输入或筛选状态。
    collapse.textContent = hide ? "展开条件" : "收起条件"; // 说明下一次点击的行为。
    collapse.setAttribute("aria-expanded", String(!hide)); // 同步读屏器状态。
  });
  collapse.setAttribute("aria-expanded", "true"); // 初次打开保留所有查询条件。
  const stats = node("strong"); // 已读数字和筛选件数分开。
  const range = node("span", "muted"); // 显示数据来源，不因用户输入新词而变成新查询。
  const nextRead = button("继续读取", "soft", () => load(true)); // 从已完成的最后一页接着读。
  nextRead.setAttribute("data-loading-label", "读取中"); // 只在续读期间显示。
  const choose = button("全选筛选结果", "plain", () => selectRows(matches, true)); // 跨显示页全选。
  const clear = button("清空勾选", "plain", () => { batch.selected.clear(); render(); }); // 同时取消筛选隐藏的勾选。
  const chooseAvailable = button("仅选可对接", "plain", () => {
    batch.selected.clear(); // 只保留本次筛选结果中可提交的货源，清除隐藏选择。
    selectRows(matches.filter(eligible), true); // 排除已对接或信息不完整的记录。
  });
  bar.append(stats, range, spacer(), nextRead, choose, ...(source ? [chooseAvailable] : []), clear, collapse); // 数据概览与选择操作同行。
  const grid = node("div", "grid"); // 独立滚动区域。
  const pager = node("div", "pager"); // 本地翻页不请求官网。
  const pageText = node("span"); // 当前可见结果页。
  const prev = button("上一页", "", () => { localPage--; draw(); grid.scrollTop = 0; }); // 本地上一页。
  const next = button("下一页", "", () => { localPage++; draw(); grid.scrollTop = 0; }); // 本地下一页。
  const sortTip = node("span", "muted", "点击价格表头切换升序、降序和原顺序"); // 名单模式没有价格栏。
  pager.append(sortTip, spacer(), prev, pageText, next); // 本地显示页与官网页分开。
  const selected = node("strong"); // 已勾选数量及隐藏件数。
  const supplement = button("补全分类", "", () => run(async (signal, progress) => {
    const targets = batch.selected.size ? selectedItems() : matches; // 有勾选时只补勾选项。
    const n = await tasks.enrich(targets, "category", batch.groups, signal, progress); // 手动按需查询。
    notify("已补齐 " + n + " 件商品的分类，其余保留原值。"); // 未返回的不制造虚假分类。
  }, false, render, supplement));
  const report = button("文字报表", "", () => {
    const items = selectedItems(); // 只有用户勾选的商品进入报表。
    if (items.some(item => batch.uncertain.has(item.id))) return notify("所选商品中仍有提交结果待核实，请重新查询后再生成报表。", true); // 不把旧价格当作已生效的售价。
    position = grid.scrollTop; // 在移除列表前保存浏览位置。
    showSquareReport(panel, items); // 不自动复制敏感内容。
  });
  const bulk = button(source ? "批量对接" : "批量编辑", "primary", () => review(selectedItems())); // 不直接调用写接口。
  const actions = [selected, spacer(), ...(!source ? [supplement] : []), report, bulk]; // 本页操作条。
  const priceTitle = source ? "我的成本价" : "售价"; // 避免混用代理价与商品价格。
  let order = "", matches = [], localPage = 1, position = 0; // 当前页面私有视图状态。
  const pageLength = 20; // 本地表格每页最多 20 件。
  let listingError = ""; // 输入价格非法时禁止继续使用旧列表。

  async function loadGroups(signal) {
    const type = kind.value; // 不复用不同类型的分类。
    const result = await tasks.groups(type, signal); // 分类无效时不改变现有数据。
    choices = result; // 先更新待查询类型，不能覆盖其他类型的结果。
    groupType = type; // 记录归属类型。
    category.refresh(); // 根据当前分类搜索词重建选项。
    if (batch.query?.type === type) {
      batch.groups = result; // 已读批次仅在相同类型时更新分类。
      for (const item of batch.rows) item.label = result.get(item.category) || item.label; // 完整路径优先。
    }
    return result; // 与查询栏刚刚展示的选项使用同一份数据。
  }

  function unchanged() {
    return !batch.locked.size && batch.query && batch.query.type === chosenType() && batch.query.keyword === model.clean(keyword.value)
      && (batch.query.category || "") === (Number(category.choice.value) || "")
      && (!source || (!from.validity.badInput && !until.validity.badInput && batch.query.startPage === Number(from.value || 1) && batch.query.endPage === (until.value ? Number(until.value) : null))); // 改分页范围后须重新查询，每批大小可随时调整。
  }

  function load(more) {
    run(async (signal, progress) => {
      const pages = Number(count.value); // 在清空旧列表前验证此次读取的数量。
      if (!Number.isInteger(pages) || pages < 1 || pages > 20) throw new Error("每次读取请填 1 至 20 之间的整数。");
      if (more && (!unchanged() || batch.done)) throw new Error("官网查询条件已改变，请重新搜索。"); // 变更后不能把两批记录合并。
      if (!more) {
        if (source && (!from.validity.valid || !until.validity.valid)) throw new Error("起始页和结束页请填写正整数。"); // 例如小数、零和负数不能作为官网页码。
        const q = tasks.query(chosenType(), keyword.value, category.choice.value, source ? (from.value || 1) : 1, source ? (until.value || null) : null); // 先核对起止页再清空旧列表。
        if (!source && groupType !== q.type) {
          progress("正在读取店铺分类"); // 单次获取分类表，避免逐条重复请求。
          await loadGroups(signal); // 分类可随后在界面内搜索。
        }
        checks.clear(); // 相同关键词重新搜索也视为新一轮，不接收旧窗口的核对结果。
        Object.assign(batch, { query: q, rows: [], groups: choices, through: (q.startPage || 1) - 1, done: false, total: null, skippedMerchants: 0 }); // 新查询从指定页开始，重新统计缺项。
        batch.selected.clear(); batch.locked.clear(); batch.uncertain.clear(); // 不把上次勾选带到新批次。
        localPage = 1; // 从本地第一页开始。
        grid.scrollTop = 0; // 回到表顶。
        render(); // 清空原查询，避免异常结果被误用于新词。
      }
      const before = batch.through; // 每次续读以本批开始前已确认的官网页码为起点。
      const last = Math.min(before + pages, batch.query.endPage ?? Infinity); // 请求页数和指定终页共同约束本批。
      let remembered = batch.rows.length; // 每个成功读取的商家页只登记一次。
      let renderedThrough = before; // 只在真正收到新页时重绘，不解析进度文案。
      await tasks.read(batch, pages, signal, message => {
        const end = batch.total === null ? last : Math.min(last, Math.ceil(batch.total / batch.query.pageSize)); // 使用当前查询的页大小，与本地表格翻页无关。
        progress(message, batch.through - before, (batch.done ? batch.through : end) - before);
        if (batch.through > renderedThrough) {
          renderedThrough = batch.through; // 执行下一次请求前继续保留已确认的进度。
          if (source && batch.query.mode === "merchants") rememberMerchants(batch.rows.slice(remembered)); // 为后续商品查询复用已核实的商家入口。
          remembered = batch.rows.length; // 停止读取时保留最后一个成功页。
          render(); // 每确认一页就更新结果。
        }
      });
      const completed = batch.through - before; // 官网提前结束时以实际读完的页数收尾。
      progress(batch.done ? (batch.query.endPage && batch.through >= batch.query.endPage ? "已读到指定结束页。" : "已到官网结果末页。") : "本批读取完成，可点击「继续读取」追加下一批。", completed, completed);
    }, false, render, more ? nextRead : start);
  }

  function selectedItems() {
    const chosen = batch.rows.filter(item => batch.selected.has(item.id)); // 保留被局部筛选暂时隐藏的勾选。
    return model.filter(chosen, { order }); // 报表及预览与页面使用相同的价格排序。
  }

  function eligible(item) {
    return !batch.locked.has(item.id) && (!source || (item.linked === "no" && item.state !== "off" && item.price !== null)); // 不能重复对接或提交缺价记录。
  }

  function review(items) {
    const pending = items.filter(eligible); // 只处理满足条件的商品。
    if (!pending.length) return notify("没有符合操作条件的商品。", true); // 不能创建空预览。
    if (pending.length !== items.length) return notify("所选含已提交、已对接、缺价或下架商品。请先取消这些勾选，再核对操作。", true); // 不静默缩小用户选择。
    if (chosenType() !== batch.query.type) return notify("当前条件中的商品类型已改变，请切回原类型或重新查询。", true); // 阻止用其他类型的分类提交。
    position = grid.scrollTop; // 切换前记录列表位置。
    batch.outside = pending.filter(item => !matches.includes(item)).length; // 确认页再次提醒隐藏勾选数。
    showSquareReview(panel, pending); // 单行按钮也必须进入确认视图。
  }

  function selectRows(items, checked) {
    for (const item of items) {
      if (checked) batch.selected.add(item.id); // 跨页使用站内唯一编号。
      else batch.selected.delete(item.id); // 取消当前范围，保留其他页。
    }
    draw(); // 不重新读取数据。
  }

  function selection() {
    const all = batch.selected.size; // 全部已勾选项。
    const hidden = all - matches.filter(item => batch.selected.has(item.id)).length; // 当前筛选隐藏的勾选也必须明示。
    selected.textContent = "已选 " + all + " 件" + (hidden ? "（含筛选外 " + hidden + " 件）" : ""); // 避免误提交隐藏项。
    clear.disabled = !all; // 无勾选时无须清空。
    choose.disabled = !matches.length || matches.every(item => batch.selected.has(item.id)); // 允许一键选中所有筛选结果。
    chooseAvailable.disabled = !matches.some(eligible); // 只对实际可对接的商品启用。
    bulk.disabled = report.disabled = !all || !!listingError; // 非法筛选时不使用旧选择。
    if (!source) {
      const missing = (all ? selectedItems() : matches).filter(item => item.category === null).length; // 表明需要逐项补读的请求数。
      supplement.hidden = !missing; // 有完整分类时不显示多余按钮。
      supplement.textContent = (all ? "补全所选分类" : "补全筛选分类") + "（" + missing + "）"; // 显示受影响数量。
    }
  }

  function firstPage() {
    localPage = 1; // 筛选和排序改变后从第一批结果展示。
    render(); // 不触发查询。
    grid.scrollTop = 0; // 滚回局部表头。
  }

  function render() {
    listingError = ""; // 重验所有本地条件。
    const merchants = showingMerchants(); // 整批按其来源渲染，避免筛选器串到新输入上。
    for (const control of productFields) control.hidden = merchants; // 名单只留下适用的本地搜索。
    for (const control of [choose, chooseAvailable, clear, sortTip]) control.hidden = merchants; // 商家不能作为商品勾选或对接。
    panel.footer.hidden = merchants; // 名单的可用空间全部给商家结果。
    text.placeholder = merchants ? "商家名称或简介" : source ? "名称、商家、分类或编号" : "名称、分类或编号"; // 明确本地搜索的字段。
    try {
      if (merchants) {
        const words = value => model.clean(value).normalize("NFKC").toLowerCase().split(" ").filter(Boolean); // 商家可按多个词筛查。
        const names = words(batch.query?.keyword || ""), terms = words(text.value); // 名单搜索限定昵称，本地框也可搜简介。
        matches = batch.rows.filter(item => {
          const name = words(item.name).join(" "); // 统一全角与大小写。
          const description = words(item.description || "").join(" "); // 简介以纯文本匹配。
          return names.every(word => name.includes(word)) && terms.every(word => (name + " " + description).includes(word));
        });
      } else matches = model.filter(batch.rows, { text: text.value, min: min.value, max: max.value, availability: stock.value, state: status.value, linked: linked.value, order }); // 全集筛选排序后才分页。
    } catch (error) {
      listingError = error.message; // 输入错误在表格位置显示。
      matches = []; // 清除过期展示，不误操作。
    }
    const unit = merchants ? " 家" : " 件"; // 货源商与商品分别计数。
    stats.textContent = "符合 " + matches.length + unit; // 不将过滤后的条数当作站内总数。
    const q = batch.query; // 始终展示已经执行的查询。
    const begin = q?.startPage || 1; // 只描述真实确认的页段。
    const pageLabel = q?.mode === "square" ? "搜索第 " : "官网第 "; // 搜索页的 50 件不等于定位时官网原表的 20 行。
    const pagesRead = batch.through >= begin ? pageLabel + begin + (batch.through === begin ? "" : "–" + batch.through) + " 页" : "尚无已确认页";
    range.textContent = q ? (merchants ? "商家" : model.types[q.type]) + (q.keyword ? " · " + q.keyword : "") + (q.category ? " · " + (batch.groups.get(q.category) || "#" + q.category) : "")
      + " · 已读 " + batch.rows.length + (batch.total === null ? "" : "/" + batch.total) + unit + " · " + pagesRead
      + (merchants && batch.skippedMerchants ? " · 已跳过 " + batch.skippedMerchants + " 张缺少昵称及标识的名片" : "") : "尚未查询"; // 缺项单独统计，便于核对页数和可显示的商家数。
    if (source) range.textContent += " · " + (q?.pageSize ?? tasks.pageSizeFor(chosenType())) + unit + "/页"; // 输入框切换后，已读列表仍标明原来的分页单位。
    nextRead.hidden = !q || batch.done || batch.locked.size > 0; // 提交后原站分页可能已发生变化，不能在旧结果上继续翻页。
    collapse.hidden = !q && !filters.hidden; // 尚未查询时保留输入条件。
    nextRead.disabled = !unchanged(); // 只有原查询可以续读。
    draw(); // 绘制当前页。
  }

  function draw() {
    visibleLinks.clear(); // 丢弃已离开结果页的 DOM 引用。
    selection(); // 同步选择数、按钮可用性。
    const total = Math.max(1, Math.ceil(matches.length / pageLength)); // 空结果使用占位视图。
    localPage = Math.max(1, Math.min(localPage, total)); // 过滤后页码不能越界。
    pageText.textContent = "结果页 " + localPage + " / " + total + (batch.query?.mode === "square" ? " · 本地每页 " + pageLength + " 件" : ""); // 搜索一页可在本地翻看多页。
    prev.disabled = localPage === 1; next.disabled = localPage === total; // 首尾页禁用相应方向。
    pager.hidden = !matches.length; // 没有结果时不显示空分页。
    if (!matches.length) {
      if (!batch.rows.length && start.getAttribute("aria-busy") === "true" && !batch.done) {
        grid.replaceChildren(empty(showingMerchants() ? "正在读取商家名片…" : "正在读取商品…", "每读完一页就会显示结果，随时可以停止。")); // 等待首页时不提前显示空结果。
        return;
      }
      if (!listingError && showingMerchants() && !batch.rows.length && batch.skippedMerchants > 0) {
        const tip = batch.done ? "可以更换页码范围。" : "可点击「继续读取」查看下一批商家。"; // 即使本页全是缺项，仍可正常续读。
        grid.replaceChildren(empty("已读页中的名片均缺少昵称及标识", tip));
        return;
      }
      const noun = showingMerchants() ? "商家" : "商品"; // 名单空态不提示商品价格筛选。
      const title = listingError || (!batch.query ? (source ? "留空读取商家，输入商品名搜索货源" : "加载店铺商品，按需批量处理") : !batch.rows.length ? (batch.done ? "所选范围没有结果" : "暂无已确认的" + noun) : "没有符合筛选的" + noun);
      grid.replaceChildren(empty(title, batch.rows.length ? (showingMerchants() ? "可调整关键词，或继续读取下一批商家。" : "可调整名称、价格或库存条件。") : "默认每次读取一页。")); // 不将尚未读取误报为零结果。
      return; // 空结果没有可操作商品行。
    }
    const startAt = (localPage - 1) * pageLength; // 已排序后的当前页起点。
    const visible = matches.slice(startAt, startAt + pageLength); // 不一次创建数百行 DOM。
    if (showingMerchants()) {
      const list = table(["商家", "商品数", "广场简介", "官网页码"], ["27%", "100px", "", "100px"]); // 对应官网商家名片。
      for (const item of visible) {
        const row = list.body.insertRow(); // 每张名片一行。
        const url = navigation.merchantURL(item); // 仅接受站内可核对的商家入口。
        row.insertCell().append(url ? view.link(item.name, url, "title") : item.name); // 另开官方商品表，保留当前名单位置。
        row.insertCell().textContent = item.goodsCount == null ? "未提供" : String(item.goodsCount); // 零件与缺值区分。
        row.insertCell().textContent = item.description || "—"; // 只显示文本，不执行名片中的内容。
        row.insertCell().textContent = "第 " + item.page + " 页"; // 可直接对应官方分页。
      }
      grid.replaceChildren(list.element); // 名单独立于商品批量操作。
      return;
    }
    const all = checkbox("勾选本页"); // 与全选筛选结果区分。
    const updateAll = () => {
      const n = visible.filter(item => batch.selected.has(item.id)).length; // 只统计当前展示页。
      all.checked = n === visible.length; all.indeterminate = n > 0 && !all.checked; // 半选和全选状态。
    };
    updateAll(); // 恢复跨页选择。
    all.addEventListener("change", () => selectRows(visible, all.checked)); // 只改变本页。
    const sort = button(priceTitle + (order === "asc" ? " ↑" : order === "desc" ? " ↓" : " ↕"), "price-head", () => {
      order = order === "" ? "asc" : order === "asc" ? "desc" : ""; // 三次点击恢复官网顺序。
      firstPage(); // 只重排已读数据。
      grid.querySelector(".price-head")?.focus({ preventScroll: true }); // 保持键盘焦点。
    });
    sort.title = order === "asc" ? "从高到低" : order === "desc" ? "恢复原顺序" : "从低到高"; // 表明下一步。
    const labels = [all, source ? "商品 / 商家" : "商品名称", "分类", sort, "上架状态", "库存", ...(source ? ["对接状态"] : []), "操作"]; // 上架与库存分列。
    const list = table(labels, ["52px", "", "14%", "126px", "94px", "100px", ...(source ? ["93px"] : []), "90px"]); // 留出足够空间给商品名。
    list.heading.cells[0].className = "select"; // 居中全选框。
    list.heading.cells[3].className = "number"; // 金额右对齐。
    list.heading.cells[3].setAttribute("aria-sort", order === "asc" ? "ascending" : order === "desc" ? "descending" : "none"); // 读屏器同步排序状态。
    for (const item of visible) {
      const row = list.body.insertRow(); // 可视页每个商品只绘制一次。
      const box = checkbox("选择 " + item.name + " #" + item.id, batch.selected.has(item.id)); // 同名商品也能区分。
      row.toggleAttribute("data-selected", box.checked); // 选中时整行着色。
      box.addEventListener("change", () => {
        if (box.checked) batch.selected.add(item.id); else batch.selected.delete(item.id); // 只更改内存中的勾选。
        row.toggleAttribute("data-selected", box.checked); // 不替换整表，保留键盘焦点。
        updateAll(); selection(); // 同步表头和操作区。
      });
      const selectCell = row.insertCell(); selectCell.className = "select"; selectCell.append(box); // 独立选择区。
      const identity = row.insertCell(); // 广场结果定位到商家原表，店铺结果沿用买家商品链接。
      if (source) {
        const locate = button(item.name, "title row-jump", async () => {
          if (locate.getAttribute("aria-busy") === "true") return; // 等候期间连点同一商品只打开一次。
          setSquareButtonBusy(locate, true); // 等待打开原表时提示正在定位的商品。
          try { await openOfficial(item, "locate"); }
          finally { setSquareButtonBusy(locate, false); } // 导航失败也恢复商品名。
        });
        locate.title = "在官方商品表定位此商品"; // 目标与点击商家区分。
        const details = node("div", "hint", "#" + item.id); // 同名商品可核对编号。
        const url = navigation.merchantURL(withMerchant(item)); // 优先当前记录，也可使用已读名片中核对过的同一商家。
        if (item.merchant) details.append(" · ", url ? view.link(item.merchant, url, "seller-link") : item.merchant);
        identity.append(locate, details); // 保留本页搜索、勾选和位置。
      } else titleCell(identity, item); // 店铺管理仍可按原方式查看商品。
      row.insertCell().textContent = item.label; // 分类采用路径或原编号。
      const price = row.insertCell(); price.className = "number"; price.textContent = model.display(item.price); // 两位小数金额。
      row.insertCell().append(badge(state[item.state], item.state === "on" ? "good" : "")); // 状态单独展示。
      row.insertCell().append(item.availability === "out" ? badge("缺货", "warn") : item.stock); // 非卡密项展示无需库存。
      const statusCell = source ? row.insertCell() : null; // 广场才需要单件对接状态。
      const action = button(batch.uncertain.has(item.id) ? "待核实" : batch.locked.has(item.id) ? "已核实" : source ? "对接" : "编辑", "soft", () => source ? openOfficial(item, "connect") : review([item])); // 广场单项对接交给官网完整表单。
      if (source) {
        const again = button("再次核对", "row-recheck", () => queueCheck(item)); // 手动重查同一商品，不打开新表单。
        const update = () => {
          const check = checks.get(item); // 重新绘制时沿用这一件商品本轮的核对状态。
          const unknown = item.linked === "unknown" && check?.checked;
          const label = unknown ? "待核实" : { yes: "已对接", no: "未对接", unknown: "未提供" }[item.linked];
          again.hidden = !check?.opened || batch.locked.has(item.id); // 只为用过官方单件表单的记录显示重查入口。
          again.disabled = check?.phase === "checking"; // 等本次请求结束才能再次读取。
          setSquareButtonBusy(again, again.disabled); // 只标记本行的核对入口。
          setSquareButtonBusy(action, !!check?.opening); // 单项对接打开官方表单前也会排队。
          action.disabled = batch.locked.has(item.id) || item.linked === "yes" || !!unknown || check?.opening === true;
          action.title = batch.locked.has(item.id) ? "请重新查询核对最新结果" : unknown ? "请先核对官网状态" : item.linked === "yes" ? "商品已经对接" : "在官网表单中对接"; // 保护尚未核实的提交。
          const mark = badge(label, unknown ? "warn" : item.linked === "yes" ? "good" : "");
          if (statusCell.firstChild) statusCell.replaceChild(mark, statusCell.firstChild); // 只替换状态标记，保留核对按钮和键盘焦点。
          else statusCell.append(mark, again); // 初次绘制时建立这一行的控件。
        };
        visibleLinks.set(item, update); update(); // 状态回执可以直接更新当前行。
      } else action.disabled = !eligible(item); // 店铺商品编辑继续使用自身条件。
      row.insertCell().append(action); // 操作列不含删除、购买等无关功能。
    }
    grid.replaceChildren(list.element); // 一次性更新结果区。
  }

  async function openOfficial(item, intent) {
    if (intent !== "connect") { // 单纯定位或阅读商品不安排返回核对。
      try { await navigation.openProduct(withMerchant(item), intent, panel.signal); }
      catch (error) { if (!panel.signal.aborted) notify(error.message, true); } // 关闭面板后丢弃等待中的导航提示。
      return;
    }
    const previous = checks.get(item);
    if (previous?.opening) return; // 防止双击打开两个官方表单。
    const check = { item, query: batch.query, phase: "waiting", opening: true, opened: !!previous?.opened, checked: !!previous?.checked };
    checks.set(item, check); visibleLinks.get(item)?.(); // 切换标签可能早于导航回执，先登记本件商品。
    try {
      await navigation.openProduct(withMerchant(item), intent, panel.signal); // 关闭面板可取消排队，最终确认仍由用户在官网完成。
      if (panel.signal.aborted || checks.get(item) !== check) return;
      check.opening = false; check.opened = true; // 已成功打开窗口，可允许手动核对。
      visibleLinks.get(item)?.(); flushChecks(); // 如果已经切回，补做这次核对。
    } catch (error) {
      if (panel.signal.aborted || checks.get(item) !== check) return;
      if (previous) checks.set(item, previous); else checks.delete(item); // 导航失败不遗留一次新的自动读取。
      visibleLinks.get(item)?.(); notify(error.message, true);
    }
  }

  function queueCheck(item) {
    const check = checks.get(item);
    if (!check?.opened || check.opening || check.phase === "checking") return; // 尚未打开单件表单时没有核对目标。
    check.phase = "due"; flushChecks(); // 手动点击无需再切换一次标签。
  }

  function flushChecks() {
    if (!source || panel.busy || panel.signal.aborted || document.visibilityState !== "visible") return; // 与查询、批量提交共用现有的串行请求通道。
    for (const check of checks.values()) {
      if (check.phase !== "due" || check.opening || !check.opened) continue; // 每次回到广场只对刚打开过表单的记录查一次。
      const { item, query } = check;
      check.phase = "idle"; // 即使读取被限制也不会随着切换焦点自动重试。
      if (query !== batch.query || batch.locked.has(item.id)) continue; // 批量回执由原来的流程单独管理。
      check.phase = "checking"; visibleLinks.get(item)?.();
      run(async (signal, progress) => {
        progress("正在核对商品 #" + item.id + " 的对接状态"); // 即使该行已被筛选隐藏，也能看到核对提示。
        let result = "unknown", reason = "";
        try { result = await tasks.checkLink(query, withMerchant(item), signal); } // 只读取原关键词、原类型和该商品的来源页。
        catch (error) { reason = signal.aborted ? "核对已停止" : error.message; }
        if (panel.signal.aborted || checks.get(item) !== check || batch.query !== query) return; // 过期回执不能改新目录或已关闭的面板。
        const old = item.linked;
        item.linked = result; check.checked = true; check.phase = "idle"; // 只写当前内存中这一件商品的对接状态。
        if (linked.value && old !== result && (linked.value === old || linked.value === result)) {
          const top = grid.scrollTop; render(); grid.scrollTop = top; // 该行进出当前筛选时重算结果数和分页，保留当前位置。
        } else { visibleLinks.get(item)?.(); selection(); } // 不重建其他行，也不移动滚动位置。
        const detail = result === "yes" ? "官网显示已对接" : result === "no" ? "官网显示未对接" : "待核实";
        const hidden = !matches.includes(item); // 刚确认对接成功的商品可能离开「未对接」筛选。
        const message = ["「" + item.name + "」" + (item.merchant ? "（" + item.merchant + "，#" + item.id + "）" : "（#" + item.id + "）") + detail + "。"]; // 同名商品可由商家和编号区分。
        if (reason) message.push(reason.replace(/[。.!！]+$/u, "") + "。"); // 保留官网限频等具体原因。
        if (hidden) message.push("当前筛选已隐藏这件商品。");
        if (result === "unknown") message.push("可再次核对。");
        notify(message.join(""), result === "unknown", result === "unknown" && !visibleLinks.has(item) ? () => queueCheck(item) : null); // 待核实行不在当前页时，保留提示栏重查入口。
      }, false);
      return; // 其他到期目标等当前任务结束后再执行。
    }
  }

  if (source) document.addEventListener("visibilitychange", () => {
    for (const check of checks.values()) {
      if (document.visibilityState === "hidden" && check.phase === "waiting") check.phase = "away"; // 仅记录打开官方表单之后的离开。
      else if (document.visibilityState === "visible" && check.phase === "away") check.phase = "due"; // 真正回到插件页才触发。
    }
    flushChecks(); // 普通切换标签、重复可见事件不会再读商品。
  }, { signal: panel.signal });

  function syncSearch() {
    if (source) {
      const merchants = chosenType() === "merchant"; // 输入后自动改为卡密，显式指定商家时允许按昵称过滤名单。
      const sizeHint = "起止页和每次读取按" + (merchants ? "商家名片" : "商品搜索") + "每页 " + tasks.pageSizeFor(chosenType()) + (merchants ? " 家" : " 件") + "计算"; // 在发起新查询前也能核对页码含义。
      from.title = until.title = count.title = sizeHint; // 三个控件共用提示，不增加筛选区高度。
      start.textContent = merchants ? "读取商家" : "搜索商品"; // 点击前明确访问的列表。
      start.setAttribute("data-loading-label", merchants ? "读取中" : "搜索中"); // 切换查询对象时同步等待提示。
      keyword.placeholder = kind.value === "auto" ? "留空读商家，输入商品名查卡密" : merchants ? "留空读商家，也可输入商家名称" : "输入" + model.types[chosenType()] + "商品名称";
      if (!batch.query) render(); // 有已读记录时继续展示原结果。
    }
    nextRead.disabled = !unchanged(); // 只有同一查询才能接着读。
  }

  keyword.addEventListener("keydown", event => {
    if (event.isTrusted && !event.isComposing && event.key === "Enter" && !event.repeat) { event.preventDefault(); load(false); } // 中文输入法确认候选词不会提交。
  });
  kind.addEventListener("change", () => {
    if (groupType !== kind.value) {
      groupType = batch.query?.type === kind.value ? kind.value : ""; // 切回已读类型时可继续使用其分类。
      choices = groupType ? batch.groups : new Map(); // 不改变已读批次中的分类。
      category.search.value = ""; category.choice.value = ""; // 不同商品类型可能有相同的分类编号，切换时清除旧选择。
      category.refresh(); // 恢复全部分类。
      if (!batch.locked.size) notify(""); // 清除原类型的读数，保留已提交商品的核对提醒。
    }
    nextRead.disabled = !unchanged(); // 需要重新查询不同类型。
  });
  queryBar.addEventListener("input", syncSearch); // 每批页数可以调整，改变搜索范围则重新查询。
  queryBar.addEventListener("change", syncSearch); // 兼容系统选择框和键盘操作。
  filters.addEventListener("input", firstPage); // 即时过滤已读结果。
  function show() {
    screen(source ? "货源增强搜索" : "商品批量工具", [queryBar, filters, bar, grid, pager], actions); // 原生商品页面没有被替换。
    syncSearch(); // 打开时立即标明默认查询对象。
    render(); // 显示查询状态。
    grid.scrollTop = position; // 从报表或预览返回时恢复之前浏览的位置。
    if (batch.locked.size) notify("本次操作已发出，原站分页可能变化。请重新查询获取最新列表。", !!batch.uncertain.size); // 防止在旧范围继续批量操作。
    flushChecks(); // 先前正在查看报表或预览时推迟的核对可在列表恢复后进行。
  }
  return { show, flushChecks, focus: () => keyword.focus() }; // 打开时可以立即输入。
}
