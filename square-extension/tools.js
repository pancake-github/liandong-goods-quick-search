// 广场与商品管理入口复用同一个扩展，和「已关联货源商」的两款快查分离。
function installSquareTools(currentLocation) {
  "use strict"; // 内容脚本默认在扩展隔离环境中运行。
  const gateway = createSquareGateway(); // 仅初始化请求规则，此时没有网络访问。
  const events = new AbortController(); // 统一释放窗口级监听。
  const options = { signal: events.signal }; // 避免多次注入时残留回调。
  let route = "", frame = 0, host = null, destroyPanel = null; // 每个标签页最多一组按钮和一个工作台。
  const marker = "ldqs-square-tools"; // 不与旧版菜单的标记混用。

  function open() {
    if (destroyPanel || !route || route !== squareRoute(currentLocation())) return; // 页面切换过程中不打开旧面板。
    const layer = document.createElement("div"); // 站点重绘标签栏时不会销毁正在处理的对话框。
    const root = layer.attachShadow({ mode: "closed" }); // 过滤条件、报表和确认按钮不暴露给普通页面选择器。
    const style = document.createElement("style"); // 不加载 CDN 字体、图片或脚本。
    style.textContent = squareStyle() + "\n:host{position:fixed;width:0;height:0;margin:0;inset:0 auto auto 0}"; // 弹窗由浏览器顶层管理。
    root.append(style); // 样式只对本工具生效。
    document.body.append(layer); // 不嵌入原站表单。
    destroyPanel = openSquarePanel(root, route, gateway, () => {
      layer.remove(); // 使用结束即丢弃报表和明细。
      destroyPanel = null; // 允许下一次主动打开。
    });
  }

  function createLauncher() {
    const view = createSquareView(); // 仅当存在正确挂载位置时创建控件。
    const element = document.createElement("div"); // 原站已有按钮全部保留。
    element.id = marker; // 用于互斥检查。
    const root = element.attachShadow({ mode: "closed" }); // 隔离站内按钮样式和事件。
    const style = document.createElement("style"); // 样式表在本地扩展包内。
    style.textContent = squareStyle(); // 无远端依赖。
    const row = view.node("div", "launchers"); // 同一工具只挂载一行。
    const source = route === "square"; // 站点路由决定功能。
    const launch = view.button(source ? "货源增强搜索" : "商品批量工具", "launcher", open); // 不替换原站搜索按钮。
    launch.prepend(view.icon(source ? "search" : "goods")); // 简单图标方便识别。
    if (!source) row.append(view.link("货源广场 ↗", "https://wzyp.cn/merchant/my_parent/source_square")); // 从商品页直接打开站内广场。
    row.append(launch); // 主操作位于最后一项。
    root.append(style, row); // 不改写原生导航内容。
    return element; // 页面重绘可直接复用。
  }

  function sync() {
    frame = 0; // 合并同帧内多次站内重绘。
    if (!route || route !== squareRoute(currentLocation())) return; // 旧页面延迟绘制不再挂载。
    const targets = document.querySelectorAll("main .tabs-wrapper .arco-tabs-nav-extra"); // 已核实为两个目标页面的标签栏工具区。
    const target = [...targets].find(node => node.getClientRects().length); // 避免误挂在隐藏页面。
    if (!target) { host?.remove(); return; } // 等候正式标签栏渲染。
    const existing = document.getElementById(marker); // 同时加载两个副本时不争抢。
    if (existing && existing !== host) return; // 不修改其他扩展节点。
    if (!host) host = createLauncher(); // 未点击时只显示按钮。
    if (host.parentElement !== target) target.append(host); // 不重建站点按钮和原生监听器。
  }

  function schedule() {
    if (route && !frame) frame = window.requestAnimationFrame(sync); // 只有目标页才检查工具栏。
  }

  const observer = new MutationObserver(() => {
    if (!window.navigation && squareRoute(currentLocation()) !== route) navigate(); // 兼容旧版浏览器的站内路由。
    else schedule(); // 页面局部重绘时恢复按钮。
  });

  function leave() {
    observer.disconnect(); // 不在其他业务页面监听表格变化。
    window.cancelAnimationFrame(frame); frame = 0; // 撤销上次挂载。
    destroyPanel?.(); // 取消尚未发出的请求，释放所有工作台数据。
    host?.remove(); host = null; // 只移除自己的入口。
    route = ""; // 阻止过期事件继续操作。
  }

  function navigate() {
    const next = squareRoute(currentLocation()); // 只识别固定后台路径。
    if (next !== route) leave(); // 改变页面或代销范围后立即销毁旧工具。
    route = next; // 保存当前有效的工作范围。
    if (route || !window.navigation) observer.observe(document.documentElement, { childList: true, subtree: true }); // 不监听输入框或账号文字。
    schedule(); // 直接访问、前进和后退都能正确挂载。
  }

  window.navigation?.addEventListener("currententrychange", navigate, options); // 捕获单页应用的站内跳转。
  window.addEventListener("popstate", navigate, options); // 浏览器前进和后退。
  window.addEventListener("pageshow", navigate, options); // 从页面缓存恢复时重新定位。
  window.addEventListener("pagehide", leave, options); // 不在往返缓存里保留报表。
  window.addEventListener("resize", schedule, options); // 折叠和恢复浏览器宽度后检查入口。
  window.addEventListener("storage", event => {
    if (destroyPanel && (!event.key || event.key === "auth-token")) destroyPanel(); // 其他标签页更换登录后不能复用原选择。
  }, options);
  navigate(); // 只挂载按钮，无需立即读取登录状态。
  return () => { events.abort(); leave(); }; // 扩展重复注入时彻底清理上一实例。
}
