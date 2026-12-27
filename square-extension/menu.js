// 只处理站内导航和菜单渲染，不接触账号、表单、商品目录或其他扩展。
function installSquareMenu(currentLocation) {
  "use strict"; // 在扩展的隔离环境中运行。
  const destination = "https://wzyp.cn/merchant/my_parent/source_square"; // 目标固定，绝不拼接当前页的查询参数。
  const marker = "ldqs-square-entry"; // 只识别本扩展创建的节点。
  const events = new AbortController(); // 重装或退出时统一释放监听器。
  let host = null; // 尚未进入「货源」时不创建任何页面节点。
  let frame = 0; // 合并同一帧中的多次菜单重绘。

  function isApplyPage() {
    const { origin, pathname } = currentLocation(); // 不读取搜索参数、片段或表单。
    return origin === "https://wzyp.cn" && /^\/merchant\/my_parent\/apply\/?$/u.test(pathname); // 允许尾斜杠，排除名单、广场及路径前缀相同的其他页面。
  }

  function createEntry() {
    const node = document.createElement("div"); // 在原有两项下方单独占一行。
    node.id = marker; // 方便检测重复挂载。
    const root = node.attachShadow({ mode: "closed" }); // 样式和内容不影响站点原有菜单。
    const style = document.createElement("style"); // 只使用本地样式与系统字体。
    style.textContent = `
      :host { all:initial; display:flex; align-items:center; min-height:38px; font:inherit; }
      a { box-sizing:border-box; display:inline-flex; align-items:center; gap:6px; min-height:30px;
          padding:0 9px; border:1px solid #cee6db; border-radius:7px; background:#edf7f1;
          color:#205941; font:600 12px/1.4 "Microsoft YaHei UI",sans-serif; white-space:nowrap;
          text-decoration:none; transition:background-color .14s, border-color .14s; }
      a:hover { background:#dff2e7; border-color:#94c5aa; }
      a:active { background:#cde8d9; }
      a:focus-visible { outline:2px solid #27654c; outline-offset:2px; }
      span { font:600 14px/1 system-ui,sans-serif; }
      :host([data-inline]) { display:inline-flex; min-height:0; margin-inline-start:10px; vertical-align:middle; }
      @media (prefers-reduced-motion:reduce) { a { transition:none; } }
    `; // 常规菜单按原站 38 像素行高排版，窄屏标题栏使用紧凑模式。
    const link = document.createElement("a"); // 使用原生链接，保留键盘、右键和中键操作。
    link.href = destination; // 唯一目标是网站原有的货源广场。
    link.target = "_blank"; // 在新标签页打开，保留对接码输入和原页位置。
    link.rel = "noopener noreferrer"; // 新页面不持有原窗口引用，也不接收来源地址。
    link.title = "在新标签页打开链动小铺货源广场"; // 鼠标悬停时解释箭头。
    link.textContent = "货源广场"; // 与官方页面名称保持一致。
    const arrow = document.createElement("span"); // 提示该入口会打开新标签。
    arrow.setAttribute("aria-hidden", "true"); // 读屏器只朗读链接名称。
    arrow.textContent = "↗"; // 不加载外部图标。
    link.append(arrow); // 箭头和名称属于同一个可点击区域。
    root.append(style, link); // 不复制页面节点、点击事件或网页传来的 HTML。
    return node; // 返回可随菜单重绘移动的独立容器。
  }

  function sync() {
    frame = 0; // 本轮更新已经开始。
    if (!isApplyPage()) return; // 等待绘制期间也可能已经切换到了别的页面。
    const groups = document.querySelectorAll(".app-menu .styles_secondGroupContainer"); // 只在官方二级菜单内匹配。
    for (const group of groups) {
      const names = [...group.children].map(item => item.textContent.trim()); // 只核对同组的直接菜单项。
      if (!names.includes("我要对接货源") || !names.includes("已关联货源商")) continue; // 不向别的业务菜单添加入口。
      if (!group.getClientRects().length) continue; // 侧栏被折叠时尝试标题栏。
      if (names.includes("货源广场")) { host?.remove(); return; } // 如果原站将来提供同名菜单，优先保留原生入口。
      place(group, false); // 不替换前两项，也不劫持「货源」的原有点击。
      return; // 只放置一个可见入口。
    }
    const titles = document.querySelectorAll(".arco-card-header-title > .card-title"); // 兼容侧栏异步加载或折叠。
    const title = [...titles].find(item => item.textContent.trim() === "对接货源商" && item.getClientRects().length); // 只用当前页标题。
    if (title) place(title, true); // 标题内联入口不会遮挡搜索表单。
    else host?.remove(); // 页面尚未就绪时不使用悬浮遮罩。
  }

  function place(parent, inline) {
    const previous = document.getElementById(marker); // 兼容从不同目录重复加载扩展的情况。
    if (previous && previous !== host) return; // 不争抢或删除其他实例和站点的节点。
    if (!host) host = createEntry(); // 只有确认找到目标位置后才生成入口。
    host.toggleAttribute("data-inline", inline); // 复用同一入口，切换到合适的样式。
    if (host.parentElement !== parent) parent.append(host); // 原菜单完整时不反复写入页面。
  }

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(sync); // 在本轮站点渲染后再确定最终挂载位置。
  }

  const observer = new MutationObserver(() => {
    if (!window.navigation && isApplyPage() !== active) route(); // 旧浏览器通过站内重绘识别路径变化。
    else if (active) schedule(); // 只在目标页检查被替换或延迟出现的菜单。
  });
  let active = false; // 其他页面仅关心站内导航。
  function route() {
    active = isApplyPage(); // 每次前进、后退或站内切换都重新核对路径。
    observer.disconnect(); // 页面切换时不保留旧菜单的观察任务。
    if (active) {
      observer.observe(document.documentElement, { // 只关心菜单显示、文字和节点的更新，不监听输入框值。
        childList: true, subtree: true, characterData: true, attributeFilter: ["hidden", "class", "style"]
      });
    } else if (!window.navigation) {
      observer.observe(document.documentElement, { childList: true, subtree: true }); // 仅旧版浏览器需依靠页面重绘得知已进入货源页。
    }
    if (active) schedule(); // 打开页面只显示入口，不发起广场请求。
    else {
      window.cancelAnimationFrame(frame); // 撤销上一页尚未执行的挂载。
      frame = 0; // 下次进入可以重新安排绘制。
      host?.remove(); // 不把广场入口留在已关联货源商、商品页等页面。
    }
  }

  const options = { signal: events.signal }; // 所有监听器都属于当前实例。
  window.navigation?.addEventListener("currententrychange", route, options); // 处理无需刷新文档的站内导航。
  window.addEventListener("popstate", route, options); // 处理历史记录切换。
  window.addEventListener("pageshow", route, options); // 返回缓存页面时重新核对。
  window.addEventListener("resize", () => { if (active) schedule(); }, options); // 侧栏恢复后将入口移回原处。
  route(); // 支持直接打开「我要对接货源」及从其他菜单进入。
  return () => {
    events.abort(); // 释放该实例的所有导航监听。
    observer.disconnect(); // 停止处理后续页面重绘。
    window.cancelAnimationFrame(frame); // 不允许退出后补挂入口。
    host?.remove(); // 只移除当前实例的入口。
  };
}
