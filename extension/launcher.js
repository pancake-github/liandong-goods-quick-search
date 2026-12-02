// 入口只在商家列表上展现，工作台在用户明确打开后才加载。
(() => {
  "use strict"; // 不向宿主网页的脚本环境泄漏变量。
  if (window.top !== window) return false; // 仅在标签页顶层创建入口。
  let runtime, extensionId, version; // 重载交接期间，旧内容脚本可能还在但扩展 API 已经撤销。
  try {
    runtime = globalThis.chrome?.runtime; // 普通网页环境中可能只有 chrome 对象。
    extensionId = runtime?.id; // 必须由当前浏览器提供可用的扩展身份。
    version = extensionId && runtime.getManifest?.()?.version; // 仅在有效的扩展上下文读取版本。
  } catch { return false; } // 已失效的扩展上下文可能直接抛错，由新后台在自己的上下文重挂。
  if (!version || typeof runtime.sendMessage !== "function") return false; // 不创建无法打开工作台的入口，也不移除新实例。
  const previous = globalThis.LinkedProductLauncher; // 热重载时回收上一实例的观察器和路由监听。
  if (previous?.version === version && previous.placement === "header") { previous.sync(); return true; } // 同一个有效版本重复注入时复用。
  previous?.dispose?.(); // 有清理接口的旧实现先退出，再创建新实例。
  const listUrl = "https://wzyp.cn/merchant/my_parent/user"; // 绑定用户实际使用的商家列表。
  const isList = () => location.origin + location.pathname.replace(/\/$/u, "") === listUrl; // 接受查询参数，拒绝相似前缀的其他页面。
  const legacyId = "product-quick-desk-" + extensionId; // 旧版观察器在扩展重载后仍可能把先前的按钮重新挂到网页上。
  const hostId = "product-quick-desk-entry-" + extensionId; // 使用独立标识，旧观察器重新进入名单时不能移除新版入口。
  const titleSelector = ".arco-card-header > .arco-card-header-title > div.card-title"; // 精确识别官方关联名单的卡片标题。
  const titleText = "已关联货源商"; // 不把相似名称的其他卡片作为挂载目标。
  const listeners = new AbortController(); // 更新或卸载时统一释放本实例的事件监听。
  let ui = null; // 页面离开列表时清理按钮和提示。
  let legacyGuard = null; // 仅在接手仍有旧版脚本的现存页面时保留兼容节点。
  let queued = false, retired = false; // 多次列表重绘只安排一次定位，旧实例不会重新挂回页面。
  let lastPath = location.pathname; // 兼容缺少 Navigation API 的站内跳转。

  function make(tag, cls, text) {
    const node = document.createElement(tag); // 构建静态本地界面，不执行网页传入的内容。
    if (cls) node.className = cls; // 样式仅作用于本扩展的 Shadow DOM。
    if (text) node.textContent = text; // 文案作为纯文本插入。
    if (tag === "button") node.type = "button"; // 隔离原页可能存在的表单提交。
    return node; // 返回供装配的本地控件。
  }

  const css = `
    :host{all:initial;position:static;display:inline-flex;flex:0 1 auto;align-items:center;gap:6px;min-width:0;max-width:100%;vertical-align:middle;margin-inline-start:8px;font:13px/1.4 "Microsoft YaHei UI",sans-serif;color-scheme:light} /* 与标题栏内的普通控件一同占位，不覆盖表格。 */
    :host([data-fallback]){display:flex;width:fit-content;max-width:100%;margin:4px 8px} /* 标题尚未渲染时，在页面开头的文档流中提供入口。 */
    :host([data-title-space]){flex-basis:calc(100% - var(--product-title-space));min-width:min-content} /* 原标题本身会伸展时，按钮在余下空间的开头与标题相邻。 */
    *,*::before,*::after{box-sizing:border-box}[hidden]{display:none!important} /* 未展开的内容不占用空间和焦点。 */
    button{font:inherit;cursor:pointer;border-radius:7px;padding:3px 10px;white-space:nowrap} button:focus-visible{outline:2px solid #33876f;outline-offset:1px} /* 控件高度适合标题栏，并可使用键盘。 */
    .entry{border:1px solid #164d3b;color:#fff;background:#205941;font-weight:650;box-shadow:0 3px 12px #243c312b} .entry:hover{background:#28664a} /* 与原页操作保持区分。 */
    .entry:disabled{opacity:.78;cursor:wait} /* 请求正在处理时防止重复打开标签页。 */
    .notice{margin:0;color:#714921;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} /* 失败提示随标题控件占位，窄窗口不向表格或页码浮出。 */
  `; // 此 CSS 不包含网络字体或外部资源。

  async function open() {
    sync(); // 工具栏从既有标签页唤出时也先核对地址并补装入口。
    if (!ui || !isList()) return false; // 拒绝在其他页面加载目录。
    const owner = ui; // 异步结果只更新发起请求时的入口。
    if (owner.entry.disabled) return false; // 同一按钮的一次点击只派发一次打开请求。
    owner.notice.hidden = true; owner.entry.disabled = true; owner.entry.textContent = "正在打开…"; // 即时显示启动状态。
    let timer; // 等待后台响应超时时恢复操作，不让入口一直禁用。
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 12000); }); // 为本机后台唤起留出时间。
      const response = await Promise.race([runtime.sendMessage({ type: "goods-open" }), timeout]); // 后台在独立的本机扩展标签页打开或聚焦目录。
      if (!response?.ok) throw new Error("open failed"); // 工作台未确认打开时给出可重试的提示。
      return true; // 后台已经成功处理这次打开请求。
    } catch {
      if (ui === owner) { owner.notice.textContent = "未打开，请重试"; owner.notice.hidden = false; owner.entry.title = "点击重试。若刚更新扩展，请先刷新本页。"; } // 标题栏内显示简短反馈，完整恢复方法可在提示中查看。
      return false; // 工具栏可据此标记打开失败。
    } finally {
      clearTimeout(timer); // 及时释放超时定时器。
      if (ui === owner) { owner.entry.disabled = false; owner.entry.textContent = "商品快查"; if (owner.notice.hidden) owner.entry.title = "在独立标签页打开商品快查"; } // 成功后恢复常规入口，失败可重试。
    }
  }

  function hideLegacy(node) {
    node.inert = true; node.hidden = true; // 退出键盘和鼠标交互，读屏器也只会看到新入口。
    node.style.setProperty("display", "none", "important"); // 旧版 Shadow 样式显式设置了 display，需确保完全退出布局。
    node.removeAttribute("id"); node.removeAttribute("data-product-desk"); // 旧观察器保留的节点可以继续留在原文档中。
    node.dataset.productDeskRetired = extensionId; // 仅标记自己的旧节点，保留原生标题栏和同页其他扩展。
  }

  function retireLegacy(records) {
    if (!legacyGuard?.isConnected) {
      const old = document.getElementById(legacyId); // 正常的新页面只需一次 ID 查询。
      if (!old) return; // 新打开的商家名单不需要旧版兼容节点。
      const marker = "retired-" + extensionId; // 必须与旧脚本失效后的 undefined 身份不同。
      if (old.tagName === "META" && old.dataset.productDesk === marker) legacyGuard = old; // 同一来源多次更新时复用。
      else if (old.dataset.productDesk === extensionId) {
        for (const legacy of document.querySelectorAll('[id="' + legacyId + '"]')) {
          if (legacy.dataset.productDesk === extensionId) hideLegacy(legacy); // 接管此前连续重载产生的同 ID 旧入口。
        }
        legacyGuard = document.createElement("meta"); legacyGuard.id = legacyId; // 旧脚本站内返回时假定旧 ID 对应的节点存在。
        legacyGuard.dataset.productDesk = marker; document.head.append(legacyGuard); // 元数据元素无可见界面，保证旧脚本不会调用 null.remove()。
      } else return; // 不接管同名的外部节点。
    }
    for (const record of records || []) { // 仅在确实有旧脚本的页面中检查新插入的节点。
      if (record.type !== "childList") continue; // 旧脚本只会从标题栏或正文重新插入宿主。
      for (const node of record.addedNodes) {
        if (node.id === legacyId && node !== legacyGuard && [extensionId, "undefined"].includes(node.dataset?.productDesk)) hideLegacy(node); // 旧实例在站内返回后可能以已失效的身份重建按钮。
      }
    }
  }
  function build() {
    const orphan = document.getElementById(hostId); // 扩展热重载后可能留有旧入口。
    if (orphan?.dataset.productDesk === extensionId) orphan.remove(); // 只移除当前扩展自己标记的旧节点。
    const host = make("div"); host.id = hostId; // 把商品快查放在独立的页面宿主上。
    host.dataset.productDesk = extensionId; // 用本扩展标记避免误删原站元素。
    const root = host.attachShadow({ mode: "closed" }); // 将按钮及反馈样式与原页面隔离。
    const entry = make("button", "entry", "商品快查"); // 默认仅有入口，未启动任何目录读取。
    entry.title = "在独立标签页打开商品快查"; entry.addEventListener("click", open); // 支持鼠标和键盘启动。
    const notice = make("p", "notice"); notice.setAttribute("role", "status"); notice.hidden = true; // 只在打开失败时显示反馈。
    root.append(make("style", "", css), entry, notice); // 原站页面只放按钮和状态提示。
    return { host, entry, notice, title: null }; // 页面重绘时移动此节点，保留响应中的按钮状态。
  }

  function validTitle(element) {
    return element?.isConnected && element.matches(titleSelector) && element.textContent.trim() === titleText; // Shadow DOM 的文字不会混入官方原始标题。
  }

  function align(title) {
    const host = ui.host, header = title?.parentElement?.parentElement; // 标题、原有的伸展容器、卡片标题栏。
    host.removeAttribute("data-title-space"); // 若标题栏有其他原生操作，采用其原本的末尾控件布局。
    if (!header || [...header.children].some(child => child !== host && child !== title.parentElement && child.dataset.productDeskRetired !== extensionId)) return; // 为原站已有的其他按钮保留空间。
    const style = getComputedStyle(header); // 只读官方样式，不向原站标题添加任何属性。
    if (!style.display.includes("flex") || style.flexDirection !== "row" || style.direction !== "ltr" || +getComputedStyle(title.parentElement).flexGrow <= 0) return; // 普通紧凑标题不需要额外调整。
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT); // 用原始文字占用的宽度预留标题空间，忽略包围文字的整行 div。
    const range = document.createRange(), left = header.getBoundingClientRect().left + header.clientLeft + parseFloat(style.paddingLeft); // 以官方标题栏的内容起点为准。
    let right = left; // 零宽或隐藏标题保持默认布局。
    for (let textNode = walker.nextNode(); textNode; textNode = walker.nextNode()) {
      if (!textNode.data.trim()) continue; // 排除仅用于格式化的换行和缩进。
      range.selectNodeContents(textNode); right = Math.max(right, range.getBoundingClientRect().right); // 原有装饰或缩进已包含在文字偏移里。
    }
    if (right <= left) return; // 首屏隐藏时不猜测标题文字尺寸。
    host.style.setProperty("--product-title-space", Math.ceil(right - left + 14) + "px"); // 标题后留出可读间距，余量随窗口宽度自动伸缩。
    host.setAttribute("data-title-space", ""); // 只调整扩展宿主自己的 flex 占位。
  }

  function sync() {
    if (retired) return; // 已经热替换的调度任务保持失效。
    if (!runtimeAlive()) { dispose(); return; } // 已卸载的脚本不得抢回新版入口或继续处理页面变化。
    lastPath = location.pathname; // 记录本次已处理的路由。
    if (!isList()) { ui?.host.remove(); ui = null; return; } // 离开名单页面时移除标题入口。
    if (!document.body) return; // 初始文档尚未创建正文时等就绪事件。
    retireLegacy(); // 保留原文档和浏览进度，同时让旧入口永久退出交互。
    if (!ui) ui = build(); // 同一文档仅创建一个可点击入口。
    const title = validTitle(ui.title) ? ui.title : [...document.querySelectorAll(titleSelector)].find(validTitle); // 正常翻页复用已验证的标题，重建时才重新识别。
    ui.title = title || null; // 保留官方标题节点以便监测标题重绘。
    const target = title?.closest(".arco-card-header") || document.body; // 优先追加到原卡片标题栏的末尾。
    ui.host.toggleAttribute("data-fallback", !title); // 标题延迟出现时，入口按普通文档流排在正文前。
    align(title); // 保持按钮在标题文字附近，兼容已含其他原生控件的标题栏。
    if (ui.host.parentElement === target) return; // 已在正确位置时不写 DOM，避免触发循环。
    if (title) target.append(ui.host); else target.prepend(ui.host); // 不替换原标题、原有子控件、事件或样式。
  }

  function schedule() {
    if (queued || retired) return; // 同一批变化只执行一次定位。
    queued = true; queueMicrotask(() => { queued = false; sync(); }); // 在站点这一批 DOM 更新完成后挂载。
  }

  const observer = new MutationObserver(records => {
    if (retired) return; // 旧实例已经停止监听。
    if (!runtimeAlive()) { dispose(); return; } // 首次后续 DOM 变化即清理失效实例。
    if (legacyGuard || isList()) retireLegacy(records); // 站内后退触发的首批插入也须在重新定位之前接管。
    if (location.pathname !== lastPath) { schedule(); return; } // 没有原生导航事件时也识别站内切页。
    if (!isList()) return; // 其他路由不做页面扫描。
    if (!ui?.host.isConnected || (ui.title && !ui.title.isConnected)) { schedule(); return; } // 官方整体替换标题或按钮被移除时查回位置。
    for (const record of records) {
      if (ui.title) {
        if (record.target === ui.host.parentElement || record.target === ui.title || ui.title.contains(record.target)) { schedule(); return; } // 标题文字或同栏原有操作变化时重验。
        continue; // 在表格插入、更新多行或分页时不查询全页。
      }
      const parent = record.target.nodeType === 1 ? record.target : record.target.parentElement; // 兼容 Vue 原地更新现有文本节点。
      if (parent?.closest(".arco-card-header")) { schedule(); return; } // 标题内容稍后填入时能从临时位置迁入。
      if (parent?.closest("table,.arco-table,.arco-pagination")) continue; // 查找标题期间也忽略表格行及分页产生的更新。
      for (const added of record.addedNodes) {
        if (added.nodeType === 1 && added !== ui.host && (added.matches(".arco-card-header") || added.querySelector(".arco-card-header"))) { schedule(); return; } // 只检查这次新增的子树是否包含标题栏。
      }
    }
  });
  function runtimeAlive() {
    try { return globalThis.chrome?.runtime?.id === extensionId; } catch { return false; } // 重载期间属性被移除或访问失败都表示已失效。
  }
  function dispose() {
    retired = true; observer.disconnect(); listeners.abort(); ui?.host.remove(); ui = null; // 防止热重载后旧入口和旧监听再次出现。
  }
  globalThis.LinkedProductLauncher = Object.freeze({ version, placement: "header", sync, open, dispose }); // 保持工具栏原有打开与重注入接口。
  window.navigation?.addEventListener("currententrychange", sync, { signal: listeners.signal }); // 捕捉 pushState 等站内导航。
  window.addEventListener("popstate", sync, { signal: listeners.signal }); // 兼容浏览器后退、前进。
  window.addEventListener("pageshow", sync, { signal: listeners.signal }); // 从浏览器缓存恢复时重新确认路径。
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true }); // 观察现有标题和新增标题的最小必要变化类型。
  sync(); // 安装或进入列表后只显示一个轻量入口。
  return true; // 通知安装回调当前顶层内容脚本已成功接手。
})();
