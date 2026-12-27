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
  const stop = button("停止", "stop", () => exit(false)); // 用户主动中止，已确认页仍保留。
  stop.hidden = true; // 空闲时不显示。
  notice.append(message, stop); // 仍在执行时始终有停止按钮。
  const content = node("div", "workspace"); // 工作区在列表、报表和预览之间切换。
  const footer = node("footer"); // 操作栏独立于结果滚动。
  const batch = { rows: [], selected: new Set(), locked: new Set(), uncertain: new Set(), groups: new Map(), query: null, through: 0, done: false, total: null }; // 不写入任何持久化存储。
  let controller = null, writing = false, destroyed = false, previous = null; // 正在执行的任务与返回行为。

  function notify(text, error = false) {
    if (destroyed) return; // 旧会话回调不能污染新面板。
    message.textContent = text; // 不回显原始接口、账号或隐私字段。
    notice.classList.toggle("error", error); // 颜色与文字共同说明问题。
    notice.hidden = !text && !controller; // 没有状态时给结果区更多空间。
  }

  function screen(label, blocks, actions, backAction = null) {
    if (destroyed) return; // 在途请求返回时可能已离开该页面。
    previous = backAction; // 子页面的 Esc 先回列表。
    title.textContent = label; // 更新可见标题。
    content.replaceChildren(...blocks); // 不通过未信任的 HTML 插入页面。
    footer.replaceChildren(...actions); // 清理上一页按钮，不保留隐式提交。
    content.scrollTop = 0; // 新页面从上方开始。
    notify(""); // 丢弃上一页的临时提示。
  }

  async function run(job, edit = false, after = null) {
    if (controller || destroyed) return; // 双击、连按和过期事件不会并发执行。
    controller = new AbortController(); // 一次用户操作对应一个停止信号。
    writing = edit; // 区分只读与已经可能改变店铺的动作。
    content.inert = footer.inert = true; // 请求期间锁定输入，禁止替换已核对目标。
    stop.hidden = false; // 可随时请求停止。
    stop.disabled = false; // 新任务重新开放。
    stop.textContent = edit ? "停止后续提交" : "停止读取"; // 不暗示能撤销已发送的请求。
    notify("处理中…"); // 执行前清除旧提示。
    try {
      await job(controller.signal, text => notify(text)); // 逐页或逐项提供真实进度。
    } catch (error) {
      notify(controller.signal.aborted ? "已停止，已读内容仍保留在本次列表。" : error.message, true); // 不启动自动重试。
    } finally {
      controller = null; // 本次任务已结束。
      writing = false; // 恢复普通关闭行为。
      if (!destroyed) {
        content.inert = footer.inert = false; // 解除操作锁。
        stop.hidden = true; // 没有运行的任务时隐藏。
        notice.hidden = !message.textContent; // 回归普通页面。
        after?.(); // 只更新当前任务需要的显示内容。
      }
    }
  }

  function destroy() {
    if (destroyed) return; // 允许页面关闭和路由切换同时清理。
    destroyed = true; // 在通知任务前使异步 UI 回调失效。
    controller?.abort(); // 排队中的页面与写操作就此停止。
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

  dialog.addEventListener("cancel", event => { event.preventDefault(); exit(false); }); // Esc 不跳过在途操作的结果提示。
  for (const name of ["keydown", "keyup", "input", "change", "click"]) dialog.addEventListener(name, event => event.stopPropagation()); // 不触发页面快捷键。
  dialog.append(header, notice, content, footer); // 保证“停止”始终可用。
  root.append(dialog); // 与站点样式隔离。
  const panel = { view, source, model, tasks, batch, screen, run, notify }; // 只传递当前界面需要的方法。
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
  const keyword = input(source ? "输入商品名称，按 Enter 搜索" : "按商品名称查询，留空读取全部"); // 不预填商家数据。
  const kind = select(Object.entries(model.types)); // 按站点商品类型查询。
  const count = select([1, 3, 5, 10, 20].map(n => [n, n + " 页"])); // 默认一页，明确增加才翻页。
  let choices = new Map(), groupType = ""; // 尚未执行的查询与已加载结果各自保留分类，避免更换类型时串用。
  const category = groupPicker("筛选分类", "全部分类", () => choices); // 支持按层级、名称、编号筛选。
  const fetchGroups = button("读取分类", "", () => run(async (signal, progress) => {
    progress("正在读取当前类型的店铺分类"); // 不必先加载全部商品。
    const groups = await loadGroups(signal); // 查询栏可以先于商品列表单独加载当前类型的分类。
    notify("已读取 " + groups.size + " 个" + model.types[groupType] + "分类" + (groups.size ? "，可输入名称或编号查找。" : "。")); // 直接统计本次返回的分类，不读取旧商品批次。
  }, false, render));
  const start = button(source ? "搜索货源" : "加载商品", "primary", () => load(false)); // 重新查询会替换本次集合。
  queryBar.append(field("商品类型", kind, "narrow"), field(source ? "广场搜索" : "店铺查询", keyword, "grow")); // 当前查询条件。
  if (!source) queryBar.append(...category.fields, fetchGroups); // 广场不读取店铺分类。
  queryBar.append(field("每次读取", count, "narrow"), start); // 读取范围位于搜索按钮旁。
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
  filters.append(field("在已读结果中找", text, "grow"), field("最低价（元）", min, "narrow"), field("最高价（元）", max, "narrow"), field("库存", stock), field("上架状态", status)); // 价格只取当前列的金额。
  if (source) filters.append(field("对接状态", linked)); // 店铺管理不显示不适用的条件。
  filters.append(reset); // 始终提供一键恢复排序和筛选。
  const bar = node("div", "bar"); // 显示当前查询结果范围。
  const collapse = button("收起条件", "plain", () => {
    const hide = !filters.hidden; // 在小屏幕上可将结果区扩展到整个工作台。
    queryBar.hidden = filters.hidden = hide; // 不销毁输入或筛选状态。
    collapse.textContent = hide ? "展开条件" : "收起条件"; // 说明下一次点击的行为。
    collapse.setAttribute("aria-expanded", String(!hide)); // 同步读屏器状态。
  });
  collapse.setAttribute("aria-expanded", "true"); // 初次打开保留所有查询条件。
  const stats = node("strong"); // 已读数字和筛选件数分开。
  const range = node("span", "muted"); // 显示数据来源，不因用户输入新词而变成新查询。
  const nextRead = button("继续读取", "soft", () => load(true)); // 从已完成的最后一页接着读。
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
  pager.append(node("span", "muted", "点击价格表头切换升序、降序和原顺序"), spacer(), prev, pageText, next); // 解释价格排序。
  const selected = node("strong"); // 已勾选数量及隐藏件数。
  const supplement = button("补全分类", "", () => run(async (signal, progress) => {
    const targets = batch.selected.size ? selectedItems() : matches; // 有勾选时只补勾选项。
    const n = await tasks.enrich(targets, "category", batch.groups, signal, progress); // 手动按需查询。
    notify("已补齐 " + n + " 件商品的分类，其余保留原值。"); // 未返回的不制造虚假分类。
  }, false, render));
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
    return !batch.locked.size && batch.query && batch.query.type === kind.value && batch.query.keyword === model.clean(keyword.value)
      && (batch.query.category || "") === (Number(category.choice.value) || ""); // 续读不得混入另一个查询。
  }

  function load(more) {
    run(async (signal, progress) => {
      if (more && (!unchanged() || batch.done)) throw new Error("官网查询条件已改变，请重新搜索。"); // 变更后不能把两批记录合并。
      if (!more) {
        const q = tasks.query(kind.value, keyword.value, category.choice.value); // 先检查合法性再创建新目录。
        if (!source && groupType !== q.type) {
          progress("正在读取店铺分类"); // 单次获取分类表，避免逐条重复请求。
          await loadGroups(signal); // 分类可随后在界面内搜索。
        }
        Object.assign(batch, { query: q, rows: [], groups: choices, through: 0, done: false, total: null }); // 独立的新查询结果。
        batch.selected.clear(); batch.locked.clear(); batch.uncertain.clear(); // 不把上次勾选带到新批次。
        localPage = 1; // 从本地第一页开始。
        grid.scrollTop = 0; // 回到表顶。
        render(); // 清空原查询，避免异常结果被误用于新词。
      }
      await tasks.read(batch, Number(count.value), signal, message => {
        notify(message); // 明确当前页码。
        if (message.startsWith("已读")) render(); // 每确认一页就更新结果。
      });
      notify(batch.done ? "官网本次查询已读完。" : "已读完本次选择的页数，可点击「继续读取」追加结果。"); // 不将分段读取误报为全量。
    }, false, render);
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
    if (kind.value !== batch.query.type) return notify("当前条件中的商品类型已改变，请切回原类型或重新查询。", true); // 阻止用其他类型的分类提交。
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
    try {
      matches = model.filter(batch.rows, { text: text.value, min: min.value, max: max.value, availability: stock.value, state: status.value, linked: linked.value, order }); // 全集筛选排序后才分页。
    } catch (error) {
      listingError = error.message; // 输入错误在表格位置显示。
      matches = []; // 清除过期展示，不误操作。
    }
    stats.textContent = "符合 " + matches.length + " 件"; // 不将过滤后的条数当作站内商品总数。
    const q = batch.query; // 始终展示已经执行的查询。
    range.textContent = q ? model.types[q.type] + (q.keyword ? " · " + q.keyword : "") + (q.category ? " · " + (batch.groups.get(q.category) || "#" + q.category) : "")
      + " · 已读 " + batch.rows.length + (batch.total === null ? "" : "/" + batch.total) + " 件 · " + batch.through + " 页" : "尚未查询"; // 标注当前覆盖范围。
    nextRead.hidden = !q || batch.done || batch.locked.size > 0; // 提交后原站分页可能已发生变化，不能在旧结果上继续翻页。
    collapse.hidden = !q && !filters.hidden; // 尚未查询时保留输入条件。
    nextRead.disabled = !unchanged(); // 只有原查询可以续读。
    draw(); // 绘制当前页。
  }

  function draw() {
    selection(); // 同步选择数、按钮可用性。
    const total = Math.max(1, Math.ceil(matches.length / pageLength)); // 空结果使用占位视图。
    localPage = Math.max(1, Math.min(localPage, total)); // 过滤后页码不能越界。
    pageText.textContent = localPage + " / " + total; // 明确是本地页码。
    prev.disabled = localPage === 1; next.disabled = localPage === total; // 首尾页禁用相应方向。
    pager.hidden = !matches.length; // 没有结果时不显示空分页。
    if (!matches.length) {
      const title = listingError || (!batch.query ? (source ? "输入商品名，查找货源" : "加载店铺商品，按需批量处理") : !batch.rows.length ? (batch.through ? "官网本次查询没有结果" : "暂无已确认的商品") : "没有符合筛选的商品"); // 区分未查询与筛选为空。
      grid.replaceChildren(empty(title, batch.rows.length ? "尝试放宽价格、库存或上架条件。" : "默认只读一页。筛选、排序和勾选均在本地完成。")); // 不展示误导性统计。
      return; // 空结果没有可操作商品行。
    }
    const startAt = (localPage - 1) * pageLength; // 已排序后的当前页起点。
    const visible = matches.slice(startAt, startAt + pageLength); // 不一次创建数百行 DOM。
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
      titleCell(row.insertCell(), item); // 只展示安全的站内商品链接。
      row.insertCell().textContent = item.label; // 分类采用路径或原编号。
      const price = row.insertCell(); price.className = "number"; price.textContent = model.display(item.price); // 两位小数金额。
      row.insertCell().append(badge(state[item.state], item.state === "on" ? "good" : "")); // 状态单独展示。
      row.insertCell().append(item.availability === "out" ? badge("缺货", "warn") : item.stock); // 非卡密项展示无需库存。
      if (source) row.insertCell().append(badge({ yes: "已对接", no: "未对接", unknown: "未提供" }[item.linked], item.linked === "yes" ? "good" : "")); // 不能将状态未知等同未对接。
      const action = button(batch.uncertain.has(item.id) ? "待核实" : batch.locked.has(item.id) ? "已核实" : source ? "对接" : "编辑", "soft", () => review([item])); // 单项也需预览。
      action.disabled = !eligible(item); // 不对已发出的商品重复写入。
      if (action.disabled) action.title = batch.locked.has(item.id) ? "请重新查询核对最新结果" : "仅可对接未对接、未下架且成本明确的商品"; // 说明不可用原因。
      row.insertCell().append(action); // 操作列不含删除、购买等无关功能。
    }
    grid.replaceChildren(list.element); // 一次性更新结果区。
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
  queryBar.addEventListener("input", () => { nextRead.disabled = !unchanged(); }); // 条件变动时禁用原页续读。
  filters.addEventListener("input", firstPage); // 即时过滤已读结果。
  function show() {
    screen(source ? "货源增强搜索" : "商品批量工具", [queryBar, filters, bar, grid, pager], actions); // 原生商品页面没有被替换。
    render(); // 显示查询状态。
    grid.scrollTop = position; // 从报表或预览返回时恢复之前浏览的位置。
    if (batch.locked.size) notify("本次操作已发出，原站分页可能变化。请重新查询获取最新列表。", !!batch.uncertain.size); // 防止在旧范围继续批量操作。
  }
  return { show, focus: () => keyword.focus() }; // 打开时可以立即输入。
}
