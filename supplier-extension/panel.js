// 只把入口暴露给扩展的其他脚本，搜索记录保存在本标签页内存中。
(() => {
  "use strict"; // 避免给页面创建意外的全局变量。
  if (globalThis.SupplierQuickPanel) return; // 重复注入时沿用原有面板和任务。

  const pageSize = 35; // 每批渲染的结果数，更多结果可继续展开。
  const sourceUrl = "https://wzyp.cn/merchant/my_parent/user"; // 使用实际核实过的货源商列表地址。
  const onSourcePage = () => location.origin + location.pathname.replace(/\/$/u, "") === sourceUrl; // 查询参数不影响识别。
  const normalize = value => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, ""); // 统一全半角、大小写和空白。
  let ui = null; // 面板在首次装载时创建。
  let rows = null; // null 代表尚未完成读取，空数组才代表真的没有商家。
  let totalPages = 0; // 保留最近一次成功读取的页数。
  let stage = "idle"; // 区分初始、重载、读取、定位、就绪和失败状态。
  let activeJob = null; // 保留当前异步操作的取消句柄。
  let limit = pageSize; // 记录本次查询已展开的结果数量。
  let reloadTimer = 0; // 重载未发生时恢复重试入口。
  let refreshVersion = 0; // 使过期的重载回调失效。

  // 返回匹配优先级，保持同分商家的原表顺序。
  function rank(name, whole, words) {
    if (!whole || name === whole) return 0; // 原名完全相同时优先。
    if (name.startsWith(whole)) return 1; // 输入的是商家名开头时次之。
    if (name.includes(whole)) return 2; // 名称中的连续片段也可以找到。
    if (words.length > 1 && words.every(word => name.includes(word))) return 3; // 空格分开的多个词都出现即可。
    let offset = 0; // 记录下一个字符允许出现的最早位置。
    for (const character of whole) { // 允许跳过名称中间的字符。
      const found = name.indexOf(character, offset); // 从前一个已命中字符后继续找。
      if (found < 0) return Infinity; // 缺字或次序不同就排除这条结果。
      offset = found + character.length; // 正确跳过由两个编码单元组成的字符。
    }
    return 4; // 顺序隔字匹配排在连续匹配之后。
  }

  // 按实际点击和输入内容渲染，用 textContent 保证商家名称只作为文字显示。
  function element(tag, className, text) {
    const node = document.createElement(tag); // 创建浏览器原生控件。
    if (className) node.className = className; // 只应用面板自己的样式。
    if (text) node.textContent = text; // 原样显示中文、数字、符号。
    if (tag === "button") node.type = "button"; // 隔离宿主页面的表单行为。
    return node; // 返回控件以便组装和绑定交互。
  }

  const styles = `
    :host{all:initial;position:fixed;top:clamp(12px,9vh,82px);right:16px;z-index:2147483646;display:block;color-scheme:light;font:14px/1.5 "DM Sans","Microsoft YaHei UI","PingFang SC",sans-serif;color:#182c29} /* 面板贴右上方，不挡住底部分页。 */
    *,*::before,*::after{box-sizing:border-box} [hidden]{display:none!important} /* 始终遵从折叠状态。 */
    button,input{font:inherit} button{cursor:pointer;color:inherit} button:disabled,input:disabled{cursor:default;opacity:.6} /* 统一输入设备和忙碌状态。 */
    :focus-visible{outline:3px solid #178b76;outline-offset:2px} /* 键盘操作时明确标出当前焦点。 */
    .launcher{display:block;margin-left:auto;border:1px solid #0d574d;border-radius:12px;padding:9px 15px;background:#145e51;color:#fff;box-shadow:0 3px 12px #132d2624;font-weight:650;touch-action:none;user-select:none} /* 折叠时可拖动位置，普通点击仍能打开。 */
    .launcher:active{cursor:grabbing} /* 按住入口时提示可移动。 */
    .panel{width:min(390px,calc(100vw - 32px));max-height:calc(90vh - 28px);overflow:auto;overscroll-behavior:contain;background:#fff;border:1px solid #c4d6d0;border-radius:15px;box-shadow:0 10px 40px #16302b32} /* 窄屏也保留可滚动空间。 */
    header{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:17px 19px 13px;background:#eef6f2;border-bottom:1px solid #d8e6df} /* 标题区域与结果区域分开。 */
    h2{font-size:18px;line-height:1.4;color:#143d33;margin:0;font-weight:700} /* 面板标题。 */
    .status{font-size:12px;color:#3e5b51;margin:5px 0 0;overflow-wrap:anywhere} .status.error{color:#94372a} /* 进度和失败原因均以文字反馈。 */
    .fold,.sync,.more{background:#fff;border:1px solid #bacdc5;border-radius:8px;padding:5px 10px;font-size:12px;white-space:nowrap} button:not(:disabled):hover{filter:brightness(.96)} /* 次要操作按钮。 */
    .tools{display:flex;gap:7px;align-items:center;padding:14px 16px 9px} /* 让搜索框和列表更新按钮处在同一行。 */
    input{min-width:0;flex:1;padding:9px 11px;background:#fff;border:1px solid #a6c1b4;border-radius:8px;color:#192f27} input::placeholder{color:#5f746b} /* 输入区使用清楚的控件边界。 */
    .sync{padding:9px 10px;background:#f4f8f5;color:#1a5744} /* 更新与停止操作共用同一位置。 */
    .count{padding:0 18px 8px;margin:0;font-size:12px;color:#4d6258} /* 显示总匹配数，不把分批渲染误认为全部。 */
    ul{list-style:none;max-height:min(46vh,420px);overflow:auto;overscroll-behavior:contain;padding:0 16px;margin:0} /* 长列表可单独滚动。 */
    li{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 1px;border-top:1px solid #e2ebe5} /* 一行对应原列表中的一家。 */
    .name{display:block;overflow-wrap:anywhere;font-weight:600;font-size:14px} .page{display:block;font-size:12px;color:#617469;margin-top:2px} /* 商家名和原页码分层展示。 */
    .locate{flex:none;background:#eaf5ef;color:#195a41;border:1px solid #c0d7c8;border-radius:7px;padding:4px 9px;font-size:12px} /* 定位按钮不随长名称挤压。 */
    .more{display:block;margin:8px auto} .bottom{height:7px} /* 结果末尾留出短间距。 */
  `; // 样式随 Shadow DOM 作用于当前工具。

  function mount() {
    if (ui || !onSourcePage() || !document.body) return; // 只在已关联货源商页面装载一次。
    const host = element("div"); // 作为浮动面板的独立宿主。
    const root = host.attachShadow({ mode: "open" }); // 把页面与工具的样式隔离。
    const style = element("style", "", styles); // 使用本地样式，不加载远程资源。
    const launcher = element("button", "launcher", "货源商快查"); // 默认仅显示这个绑定入口。
    const panel = element("section", "panel"); // 容纳搜索控件及结果。
    panel.hidden = true; // 首次进入网页时不自动展开。
    panel.id = "quick-panel"; // 供入口按钮标明它控制的区域。
    panel.setAttribute("aria-labelledby", "quick-heading"); // 读屏器使用标题作为面板名称。
    launcher.setAttribute("aria-controls", panel.id); // 描述折叠按钮与面板的关系。
    launcher.setAttribute("aria-expanded", "false"); // 与初始显示状态一致。
    launcher.title = "点击打开，按住拖动可移动位置"; // 提示移动方式，同时保留键盘打开能力。
    const header = element("header"); // 摆放标题、状态和收起按钮。
    const headingGroup = element("div"); // 标题与进度上下排列。
    const heading = element("h2", "", "货源商快查"); // 使用工具名称标明独立区域。
    heading.id = "quick-heading"; // 为面板提供可访问名称。
    const status = element("p", "status"); // 显示同步、定位或失败原因。
    status.setAttribute("role", "status"); // 让读屏器温和播报进度。
    const fold = element("button", "fold", "收起"); // 收起后可通过入口继续搜索。
    headingGroup.append(heading, status); // 组合标题与状态行。
    header.append(headingGroup, fold); // 将收起按钮放在标题右侧。
    const tools = element("div", "tools"); // 组合搜索框和更新按钮。
    const input = element("input"); // 允许使用中文输入法输入商家名。
    input.type = "search"; // 支持浏览器原生清空操作。
    input.placeholder = "输入商家名或几个关键字"; // 提示可输入部分名称。
    input.setAttribute("aria-label", "搜索货源商名称"); // 提供稳定的无障碍输入标签。
    input.autocomplete = "off"; // 不依赖浏览器的历史查询建议。
    const sync = element("button", "sync", "更新列表"); // 重新绑定读取最新列表。
    const count = element("p", "count"); // 搜索数量和空结果说明。
    const list = element("ul"); // 商家结果保持原生列表语义。
    list.setAttribute("aria-label", "匹配的货源商"); // 让读屏器识别搜索结果区。
    const more = element("button", "more", "显示更多"); // 按需展开全部匹配结果。
    tools.append(input, sync); // 将辅助按钮放在输入框之后。
    panel.append(header, tools, count, list, more, element("div", "bottom")); // 组装面板视觉顺序。
    root.append(style, launcher, panel); // 将工具界面装入独立样式作用域。
    document.body.append(host); // 挂到真实列表页面。
    const events = new AbortController(); // 卸载面板时统一释放窗口级监听。
    const initial = launcher.getBoundingClientRect(); // 记录默认入口坐标与尺寸。
    let position = { x: initial.left, y: initial.top }, buttonSize = { width: initial.width, height: initial.height }; // 入口位置独立于展开后的临时面板坐标。
    let pointer = null, dragged = false, positionChanged = false, suppressClick = false; // 区分真实拖动、普通点击和异步位置恢复。
    const positionKey = "supplier-quick-launcher-position"; // 只保存本机入口坐标，不保存商家信息。
    const clamp = (value, max) => Math.max(0, Math.min(value, Math.max(0, max))); // 小窗口中同样保证位置有效。
    function place() { // 根据当前按钮或面板的尺寸计算可视区域内的位置。
      if (!host.isConnected) return; // 站内离开后不再更新旧宿主。
      if (!launcher.hidden) { const rect = launcher.getBoundingClientRect(); if (rect.width && rect.height) buttonSize = { width: rect.width, height: rect.height }; } // 窗口缩放后更新按钮尺寸。
      const width = panel.hidden ? buttonSize.width : panel.getBoundingClientRect().width; // 展开时按面板实际宽度夹紧。
      const height = panel.hidden ? buttonSize.height : panel.getBoundingClientRect().height; // 展开时按面板实际高度夹紧。
      host.style.left = `${clamp(position.x, window.innerWidth - width)}px`; // 不改变原始入口位置，面板收起后仍回到拖放位置。
      host.style.top = `${clamp(position.y, window.innerHeight - height)}px`; // 面板靠近底边时向上放置。
      host.style.right = "auto"; // 改用可拖动的左侧坐标。
    }
    ui = { host, panel, launcher, status, input, sync, count, list, more, events, place }; // 复用控件并公开位置更新与清理方法。
    launcher.addEventListener("pointerdown", event => { // 记录单指或鼠标左键的拖动起点。
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return; // 其他按键或额外手指不参与拖动。
      const rect = launcher.getBoundingClientRect(); // 使用可见按钮的实际坐标，避免窗口缩小时产生跳动。
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, previous: position }; // 保存取消操作时可恢复的坐标。
      dragged = false; suppressClick = false; // 新的点击不继承上一次拖动的状态。
      try { launcher.setPointerCapture(event.pointerId); } catch {} // 将移动和释放继续交给该按钮。
    });
    launcher.addEventListener("pointermove", event => { // 按住入口移动超过阈值后才开始拖动。
      if (!pointer || event.pointerId !== pointer.id) return; // 只处理开始操作的那个指针。
      const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y; // 计算相对于起点的偏移。
      if (!dragged && Math.hypot(dx, dy) < 5) return; // 轻微手抖仍视为普通点击。
      dragged = true; positionChanged = true; // 防止稍后返回的旧位置覆盖用户拖动。
      position = { x: clamp(pointer.left + dx, window.innerWidth - buttonSize.width), y: clamp(pointer.top + dy, window.innerHeight - buttonSize.height) }; // 入口始终留在可见范围。
      place(); // 拖动时立即更新屏幕位置。
      event.preventDefault(); // 避免触屏把拖动误当作页面平移。
    });
    launcher.addEventListener("pointerup", event => { // 指针释放时保存完成的拖放位置。
      if (!pointer || event.pointerId !== pointer.id) return; // 无关指针不能结束操作。
      suppressClick = dragged; pointer = null; // 仅阻止本次拖动产生的点击，键盘点击不受影响。
      if (dragged) { try { void globalThis.chrome?.storage?.local?.set({ [positionKey]: position })?.catch(() => {}); } catch {} } // 扩展失效时保留本次页面位置。
      dragged = false; // 为下一次手势复位。
    });
    launcher.addEventListener("pointercancel", event => { // 系统取消手势时恢复拖动前位置。
      if (!pointer || event.pointerId !== pointer.id) return; // 只清理当前指针。
      position = pointer.previous; pointer = null; dragged = false; suppressClick = false; place(); // 不保存未完成的拖动。
    });
    launcher.addEventListener("lostpointercapture", event => { // 突然失去指针捕获时不留下半次拖动。
      if (!pointer || event.pointerId !== pointer.id) return; // 正常释放后已经清理，不重复回滚。
      position = pointer.previous; pointer = null; dragged = false; suppressClick = false; place(); // 恢复拖放前的位置并等待下一次手势。
    });
    launcher.addEventListener("click", event => { if (suppressClick && event.detail !== 0) { suppressClick = false; return; } open(); }); // 拖动不打开，普通点击及键盘激活照常打开。
    window.addEventListener("resize", place, { signal: events.signal }); // 窗口大小改变时重新限制可见区域。
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null; // 结果变化可能使面板高度改变。
    observer?.observe(panel); ui.observer = observer; // 展开后仍防止面板随内容增长超出屏幕。
    try { void globalThis.chrome?.storage?.local?.get(positionKey)?.then(saved => { // 异步恢复本机此前保存的位置。
      if (ui?.host !== host || positionChanged) return; // 旧页面或用户刚拖动时不覆盖当前意图。
      const value = saved?.[positionKey]; // 只接收保存过的坐标。
      if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) { position = { x: value.x, y: value.y }; place(); } // 不信任无效或缺失的存储值。
    }).catch(() => {}); } catch {} // 扩展上下文失效时沿用默认位置。
    fold.addEventListener("click", collapse); // 手动暂时收起面板。
    input.addEventListener("input", () => { limit = pageSize; list.scrollTop = 0; render(); }); // 输入变化时从首批结果开始。
    more.addEventListener("click", () => { limit += pageSize; render(); }); // 保留当前查询并展开下一批。
    sync.addEventListener("click", () => activeJob ? activeJob.abort() : refresh()); // 有任务时可停止，无任务时可更新。
    panel.addEventListener("keydown", event => { // 支持键盘操作且兼容中文输入法。
      if (event.isComposing || event.keyCode === 229) return; // 上屏确认不触发定位或收起。
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); collapse(); } // 使用 Esc 返回原表。
      if (event.key === "Enter" && event.target === input && ui.list.childElementCount === 1) { // 唯一结果时允许直接按回车定位。
        event.preventDefault(); // 避免冒泡到宿主页面表单。
        ui.list.querySelector("button")?.click(); // 复用按钮的验证和定位流程。
      }
    }); // 完成键盘事件注册。
    render(); // 初始化控件状态，但不启动读取。
  }

  function unmount() {
    activeJob?.abort(); // 站内切换栏目时停止当前导航和读取。
    clearTimeout(reloadTimer); // 取消已经不相关的重载提示。
    refreshVersion++; // 让旧标签页的延迟回调失效。
    ui?.events.abort(); ui?.observer?.disconnect(); // 释放窗口监听和面板尺寸观察器。
    ui?.host.remove(); // 移除入口按钮、面板和它们的事件监听。
    ui = null; rows = null; activeJob = null; // 离开已绑定列表时丢弃商家索引。
    stage = "idle"; totalPages = 0; limit = pageSize; // 下次进入时从未同步状态开始。
  }

  function collapse() {
    ui.panel.hidden = true; // 隐藏面板而保留本次查询。
    ui.launcher.hidden = false; // 保留重新打开的入口。
    ui.launcher.setAttribute("aria-expanded", "false"); // 同步无障碍展开状态。
    ui.place(); // 恢复拖放后的入口位置，而不是展开面板时的临时位置。
    ui.launcher.focus({ preventScroll: true }); // 交还键盘焦点且保持商家行的位置。
  }

  function open({ startFresh = false } = {}) {
    mount(); // 尚未创建面板时补建一次。
    if (!ui || !onSourcePage()) return; // 忽略不属于货源列表的注入。
    ui.panel.hidden = false; // 展开搜索区域。
    ui.launcher.hidden = true; // 避免同一工具出现两个入口。
    ui.launcher.setAttribute("aria-expanded", "true"); // 向辅助技术报告展开状态。
    ui.place(); // 面板在入口附近展开，并始终保持在当前窗口内。
    ui.input.focus({ preventScroll: true }); // 连续点击入口只重新聚焦。
    if (startFresh && (stage === "idle" || stage === "reloading")) void scan(); // 重载回到列表后才读取各页。
    else if (stage === "idle") void refresh(); // 首次手动打开时通过控制器取得最新首页。
  }

  function message(value, error = false) {
    if (!ui) return; // 用户已离开标签页时忽略旧任务消息。
    ui.status.textContent = value; // 用实际进度或原因替换旧状态。
    ui.status.classList.toggle("error", error); // 失败提示与正常进度在颜色上区分。
  }

  function render() {
    if (!ui) return; // 防止已卸载控件被异步任务访问。
    const { input, sync, count, list, more } = ui; // 复用输入框节点以保留选区。
    sync.disabled = stage === "reloading"; // 正在重载时避免反复提交刷新请求。
    sync.textContent = activeJob ? "停止" : stage === "error" ? "重新同步" : "更新列表"; // 根据任务状态显示相应操作。
    more.hidden = true; // 有剩余结果时再显示更多按钮。
    list.replaceChildren(); // 清除上一个查询的结果。
    count.hidden = rows === null; // 页面还在同步时不显示“未找到”。
    if (rows === null) return; // 不显示失效或读取了一半的索引。
    const whole = normalize(input.value); // 将整条查询作为首选匹配形式。
    const words = input.value.trim().split(/\s+/u).map(normalize).filter(Boolean); // 保留按词搜索的能力。
    const matches = rows.map(row => ({ row, score: rank(row.searchName, whole, words) })) // 先对每条原始记录评分。
      .filter(item => Number.isFinite(item.score)).sort((a, b) => a.score - b.score); // 排除不匹配条目并作稳定排序。
    count.textContent = !matches.length ? (rows.length ? "没有匹配的货源商，试试更短的关键词。" : "当前没有已关联货源商。") // 明确区分没有结果和当前列表为空。
      : whole ? `找到 ${matches.length} 家 · 共 ${rows.length} 家` : `全部货源商 · ${rows.length} 家`; // 正常显示筛选数量。
    const fragment = document.createDocumentFragment(); // 完成一批之后再更新列表。
    for (const { row } of matches.slice(0, limit)) { // 只为当前展开的结果创建控件。
      const item = element("li"); // 每条结果保留独立记录。
      const description = element("div"); // 名称与页码上下排列。
      const position = row.shopPath ? `第 ${row.page} 页 · ${row.shopPath}` : `第 ${row.page} 页`; // 重名时附上平台店铺路径，同一页的商家也能区分。
      description.append(element("span", "name", row.name), element("span", "page", position)); // 平常仅显示商家原名和页码。
      const locateButton = element("button", "locate", "定位"); // 用按钮定位原列表行。
      locateButton.disabled = !!activeJob; // 同时只允许一次分页导航。
      locateButton.setAttribute("aria-label", `定位到第 ${row.page} 页的${row.name}${row.shopPath ? "，店铺 " + row.shopPath : ""}`); // 读屏器也能读出重名商家的店铺标识。
      locateButton.addEventListener("click", () => locate(row)); // 使用该行原始链接核对商家身份。
      item.append(description, locateButton); // 结果右侧放置定位操作。
      fragment.append(item); // 加入本次渲染队列。
    }
    list.append(fragment); // 一次提交到面板 DOM。
    more.hidden = matches.length <= limit; // 仅在尚有结果时允许展开。
  }

  function fail(error) {
    stage = "error"; // 失败后仅在用户点击重新同步时重试。
    message(error?.message || String(error), true); // 展示分页模块反馈的准确原因。
    render(); // 恢复可用的操作按钮。
  }

  async function refresh() {
    if (stage === "reloading" || activeJob) return; // 防止对同一文档重复发起刷新。
    const version = ++refreshVersion; // 用版本号区分不同重载请求。
    rows = null; stage = "reloading"; limit = pageSize; // 丢弃旧索引，确保不会误用缓存。
    message("正在重新载入已关联货源商…"); // 告知原页将更新一次。
    render(); // 隐藏上一次结果，避免误点。
    reloadTimer = setTimeout(() => { // 重载被中断时为用户恢复重试入口。
      if (version === refreshVersion && stage === "reloading") fail(new Error("页面尚未完成重载，请重新同步。")); // 只处理仍在等待的当前请求。
    }, 18000); // 给浏览器留出完成页面切换的时间。
    try { await globalThis.SupplierQuickRefresh(); } // 由控制器标记当前标签页并触发重载。
    catch (error) { // 控制器可能拒绝非目标页面或报告浏览器错误。
      if (version !== refreshVersion || stage !== "reloading") return; // 忽略过期回调。
      clearTimeout(reloadTimer); // 不再继续等待原请求。
      fail(error); // 允许修复后重新同步。
    }
  }

  async function scan() {
    clearTimeout(reloadTimer); // 已进入新文档，无需重载超时提示。
    const job = new AbortController(); // 本次扫描拥有独立的停止信号。
    activeJob = job; stage = "scanning"; rows = null; // 完成全部页面后才发布可搜的索引。
    message("正在读取货源商列表…"); // 等待首页内容就绪。
    render(); // 显示停止按钮与读取状态。
    try {
      const { rows: fetched, total } = await globalThis.SupplierQuickList.scan({ // 逐页读取本账号的真实列表。
        signal: job.signal, // 允许用户从面板停止。
        onProgress({ page, total, count }) { // 分页模块完成一页就上报进度。
          if (activeJob === job) message(`已读取 ${page} / ${total} 页 · ${count} 家`); // 显示当前页数与累计商家数。
        },
      });
      if (activeJob !== job || job.signal.aborted) return; // 忽略离开页面或取消产生的迟到结果。
      rows = fetched.map(row => ({ ...row, searchName: normalize(row.name) })); // 一次性规范化名称，保留原名及同名独立行。
      const nameCounts = new Map(); // 统计同名商家，判断哪些结果需要额外标识。
      for (const row of rows) nameCounts.set(row.searchName, (nameCounts.get(row.searchName) || 0) + 1); // 按与搜索框相同的规则辨识重名。
      for (const row of rows) { // 只给确实重名的记录增加店铺路径。
        if (nameCounts.get(row.searchName) > 1) row.shopPath = new URL(row.url).pathname; // 使用网页上已经核实的真实链接。
      }
      totalPages = total; stage = "ready"; // 现在可以对完整列表进行筛选。
      const time = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }); // 显示本次同步的本地时间。
      message(`${time} 已同步 · ${totalPages} 页`); // 让用户可以判断数据的新旧。
    } catch (error) {
      if (activeJob === job && !job.signal.aborted) fail(error); // 扫描异常时让用户重新同步。
    } finally {
      if (activeJob === job) { // 只清理当前操作自己的状态。
        activeJob = null; // 解除按钮占用。
        if (job.signal.aborted) fail(new Error("已停止读取。点击重新同步可重新读取全部页面。")); // 明确说明不使用部分数据。
        else render(); // 展示完整结果或失败后的操作入口。
      }
    }
  }

  async function locate(row) {
    if (activeJob || !rows || !onSourcePage()) return; // 防止重复定位或跨页面使用索引。
    const job = new AbortController(); // 允许中断较慢的翻页导航。
    activeJob = job; stage = "locating"; // 暂时禁用其他结果的定位按钮。
    message(`正在定位到第 ${row.page} 页…`); // 反馈即将跳转的原页码。
    render(); // 避免同一次操作连续触发。
    try {
      await globalThis.SupplierQuickList.locate(row, { signal: job.signal }); // 按原页码和商家链接定位并高亮。
      if (activeJob !== job || job.signal.aborted) return; // 忽略已经取消的操作。
      stage = "ready"; // 保留本次搜索结果，可重复定位。
      message(`已定位到第 ${row.page} 页 · ${row.name}`); // 再次展开时可看到上次定位结果。
      collapse(); // 收起浮层，便于查看或操作原表。
    } catch (error) {
      if (activeJob === job && !job.signal.aborted) fail(error); // 列表位置变动时显示分页模块给出的提示。
    } finally {
      if (activeJob === job) { // 不影响可能启动的新文档任务。
        activeJob = null; // 恢复结果按钮。
        if (job.signal.aborted) { stage = "ready"; message("已停止定位。"); } // 手动中断定位不会破坏完整索引。
        render(); // 重设按钮与列表的交互状态。
      }
    }
  }

  globalThis.SupplierQuickPanel = Object.freeze({ mount, open, unmount }); // 向扩展控制器提供装载、展开和清理入口。
})();
