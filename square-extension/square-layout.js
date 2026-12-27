// 广场弹窗在普通尺寸、手动全屏和结果全屏之间切换，状态随这次弹窗关闭而释放。
function createSquareLayout(dialog, header, content, view, reportError, createWindowSession) {
  "use strict"; // 布局只作用于扩展自己的弹窗。
  const edge = 1; // scrollTop 可以是小数，给顶端、底端各留一个 CSS 像素的容差。
  let grid = null, focused = false; // 保留原表和筛选节点，只改变它们的显示方式。
  let manual = false; // 手动全屏期间，返回筛选仍可使用整块屏幕。
  let windowMode = "off", windowRevision = 0; // Edge 窗口切换是异步操作，用序号识别过期回执。
  let cancelUntil = 0; // 同一次 Esc 可能先还原 Edge 窗口，再向原生 dialog 发送 cancel。
  let upSteps = 0, lastUp = -Infinity; // 到顶后的独立上滚才计数。
  let lastIntent = -Infinity, previousGridTop = 0, previousContentTop = 0; // 区分指针或键盘滚动与翻页后程序恢复位置。
  const events = new AbortController(); // 关闭时集中撤销工作台的事件监听。
  const windowSession = createWindowSession(() => { // Edge 退出窗口全屏或切换标签后同步结果和筛选视图。
    cancelUntil = Date.now() + 400; // 留出窗口事件与随后 cancel 之间的一次交接时间。
    windowRevision++; windowMode = "off"; manual = false; // 已失效的进入请求无需更新这次布局。
    if (!events.signal.aborted) resetResults(); // 关闭弹窗后不再刷新 DOM。
  });
  const back = view.button("返回筛选", "plain", returnToFilters); // 在结果模式可以单独展开筛选区。
  const toggle = view.button("全屏", "square-size", toggleFullscreen); // 点击时直接向 Edge 请求显示器全屏。
  header.insertBefore(back, header.querySelector(".close")); // 保留独立的全屏按钮和筛选入口。
  header.insertBefore(toggle, header.querySelector(".close")); // 恢复或放大按钮紧邻关闭按钮。
  dialog.classList.add("square-layout"); // 店铺批量工具继续使用自身的布局。

  function paint() {
    const fullscreen = windowMode === "on"; // 使用 Edge 已确认的状态。
    const alreadyFullscreen = fullscreen && windowSession.preexisting; // 尊重用户进入工具前已打开的 F11 全屏。
    dialog.classList.toggle("square-maximized", fullscreen || focused); // 让对话框铺满新的显示区域。
    dialog.classList.toggle("square-results-only", focused); // 用 CSS 收起条件区，不销毁用户输入。
    back.hidden = !focused; // 普通布局已经显示筛选。
    toggle.textContent = alreadyFullscreen ? "还原窗口" : fullscreen ? "退出全屏" : "全屏"; // 恢复已有 F11 时只还原弹窗布局。
    toggle.title = alreadyFullscreen ? "恢复原来的弹窗大小" : fullscreen ? "退出显示器全屏" : "占满整个显示器，隐藏 Edge 标签栏和地址栏"; // 指明放大范围。
    toggle.disabled = windowMode === "entering" || windowMode === "leaving"; // 避免切换期间重复发起请求。
  }

  function resetResults() {
    focused = false; // 恢复原条件区，表格继续使用已有节点和查询。
    upSteps = 0; lastUp = lastIntent = -Infinity; // 切换视图后重新识别手势。
    paint(); // 同步标题栏与布局样式。
  }

  async function leaveWindow() {
    if (windowMode === "off" || windowMode === "leaving") return; // 已在原窗口或正在退出。
    const revision = ++windowRevision; // 使还在途中的自动放大回执失效。
    windowMode = "leaving"; manual = false; paint(); // 等待 Edge 还原进入前的窗口大小。
    try { await windowSession.exit(); } // 回到进入全屏前的 Edge 窗口状态。
    catch { if (!events.signal.aborted) reportError("Edge 未能还原窗口，可按 F11 退出全屏。"); } // 提供直接退出方式。
    finally { if (revision === windowRevision) { windowMode = "off"; paint(); } } // 外部退出可能已经更新过状态。
  }

  async function enterWindow(fromButton) {
    if (windowMode !== "off" || events.signal.aborted) return; // 正在切换或已有全屏时沿用当前窗口。
    manual = fromButton; // 记录进入原因，决定返回筛选时是否还原整个窗口。
    cancelUntil = 0; // 新的全屏不沿用上一次退出的按键。
    const revision = ++windowRevision; // 将浏览器回执与本次进入操作关联。
    windowMode = "entering"; paint(); // 发出进入请求前禁止重复切换。
    try {
      const entered = await windowSession.enter(); // 让 Edge 隐藏浏览器栏并保留进入前的窗口状态。
      if (revision !== windowRevision || events.signal.aborted) return; // 返回筛选、翻页或关闭后忽略旧回执。
      windowMode = entered ? "on" : "off"; // 只在浏览器确认后显示「退出全屏」。
      if (!entered) reportError("Edge 未进入窗口全屏，可以点击「全屏」。"); // 保留按钮供用户直接进入。
    } catch {
      if (revision !== windowRevision || events.signal.aborted) return; // 窗口已关闭时不用再提示。
      windowMode = "off"; reportError("Edge 未进入窗口全屏，可以点击「全屏」。"); // 不影响列表浏览。
    }
    paint(); // 更新当前屏幕的可用操作。
  }

  function toggleFullscreen() {
    if (windowMode === "off") return enterWindow(true); // 用户点击「全屏」时保留当前筛选和列表位置。
    if (windowMode === "on") { resetResults(); return leaveWindow(); } // 再次点击时恢复进入前的窗口。
  }

  function returnToFilters() {
    resetResults(); // 展开筛选区，继续使用当前列表。
    if (!manual) return leaveWindow(); // 手动全屏保留，触底全屏则一起退出。
  }

  function restore() {
    if (!focused && windowMode === "off") return false; // 普通窗口继续使用既有的 Esc 返回或关闭流程。
    resetResults(); void leaveWindow(); // Esc 结束本次全屏，并保持工作台打开。
    return true; // 已响应本次 Esc。
  }

  function restoreOnCancel() {
    if (restore()) { cancelUntil = Date.now() + 400; return true; } // 首个 cancel 用于恢复本次全屏。
    const handledByEdge = Date.now() < cancelUntil; // Edge 可能已经处理了同一按键的窗口切换。
    cancelUntil = 0; // 最多消耗一次迟到的 cancel，之后 Esc 仍可正常关闭弹窗。
    return handledByEdge;
  }

  function focusResults() {
    if (!grid || focused || !grid.querySelector("tbody tr")) return; // 空态和子页面不会因滚动进入结果模式。
    const active = dialog.getRootNode().activeElement; // Shadow DOM 内按实际焦点判断。
    focused = true; upSteps = 0; lastUp = -Infinity; // 第一次上滑到顶时才开始计算退出手势。
    paint(); // 扩大结果区域。
    void enterWindow(false); // 到底时同时申请整个 Edge 窗口全屏。
    if (active?.closest(".query, .filters, .conditions-toggle")) grid.focus({ preventScroll: true }); // 隐藏输入框后焦点回到可见表格。
  }

  function atEnd(surface) {
    const end = surface.scrollHeight - surface.clientHeight; // 用当前可视高度计算真实末端。
    return end > edge && surface.scrollTop >= end - edge; // 已经能一次看完的短列表不触发自动放大。
  }

  function wheel(event) {
    if (!event.isTrusted) return; // 只有用户实际滚动才会调整 Edge 的窗口状态。
    if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return; // 保留捏合缩放和横向滚动。
    event.stopPropagation(); // 滚轮只在弹窗内部处理。
    if (!event.cancelable) return; // 无法阻止默认滚动时交给浏览器，避免滚动两次。
    event.preventDefault(); // 不要求先点击获得焦点，也不把到达边界的滚动传给网站。
    const path = event.composedPath(); // 获取影子树内鼠标悬停的区域。
    const nested = path.find(el => el.matches?.("textarea, .receipt, footer") && el.scrollHeight > el.clientHeight + edge); // 报表文本和窄屏操作栏可以独立滚动。
    const localGrid = grid || content.querySelector(".grid"); // 报表、核对和回执页也优先滚动自己的表格。
    let surface = nested || content; // 默认先滚动弹窗自己的工作区。
    if (!nested && localGrid) {
      const room = event.deltaY > 0 ? content.scrollHeight - content.clientHeight - content.scrollTop : content.scrollTop; // 鼠标停在条件栏时优先滚动尚未到底的弹窗。
      if (focused || path.includes(localGrid) || room <= edge) surface = localGrid; // 结果区悬停即滚；无需点击表格。
    }
    const top = surface.scrollTop; // 到顶的那次手势不计入后续三下。
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1); // 统一像素、行和整页滚轮单位。
    surface.scrollTop = top + delta; // 只移动鼠标指向的内部滚动区域。
    if (!grid || (surface !== grid && surface !== content)) return; // 嵌套的文本区或操作栏不切换结果布局。
    if (event.deltaY > 0) {
      upSteps = 0; lastUp = -Infinity; // 向下滚会取消已有的返回计数。
      if (atEnd(surface)) focusResults(); // 本次下滚抵达底部就展开，无需再多滚一次。
    } else if (focused && surface === grid) {
      const gap = event.timeStamp - lastUp; // 连续的像素滚动事件通常来自同一段触控板惯性。
      lastUp = event.timeStamp; // 到顶前也记时，滚到顶的惯性尾段不会被算为第一下。
      if (top > edge || gap > 1500) upSteps = 0; // 离开顶端或长时间停顿后重新累计。
      if (top <= edge && gap >= 90 && ++upSteps === 3) returnToFilters(); // 三次分开的上滚才返回筛选。
    }
  }

  function trackScroll(event) {
    const surface = event.target; // 只关心当前列表和它的外层工作区。
    if (!grid || (surface !== grid && surface !== content)) return; // 忽略报表及子控件的滚动。
    const previous = surface === grid ? previousGridTop : previousContentTop; // 比较本次滚动是否向下。
    if (surface === grid) {
      previousGridTop = surface.scrollTop; // 拖动滚动条到下面也会清除返回计数。
      if (surface.scrollTop > edge) upSteps = 0; // 到顶后才能重新累计。
    } else previousContentTop = surface.scrollTop; // 工作区高度不足时单独判断其末端。
    if (surface.scrollTop > previous && event.timeStamp - lastIntent < 1200 && atEnd(surface)) focusResults(); // 仅触摸、拖动或键盘意图下的真实向下移动触发。
  }

  dialog.addEventListener("wheel", wheel, { passive: false, signal: events.signal }); // 可在悬停但未点击时接管垂直滚轮。
  content.addEventListener("scroll", trackScroll, { capture: true, passive: true, signal: events.signal }); // scroll 不冒泡，需要捕获内层列表事件。
  content.addEventListener("pointermove", event => {
    if (event.isTrusted && (event.buttons || event.pointerType === "touch")) lastIntent = event.timeStamp; // 实际拖动或触屏时才记录滚动意图。
  }, { passive: true, signal: events.signal });
  content.addEventListener("pointerdown", event => { if (event.isTrusted) lastIntent = event.timeStamp; }, { passive: true, signal: events.signal }); // 点击滚动条轨道也可直接到底。
  content.addEventListener("keydown", event => {
    if (event.isTrusted && ["PageDown", "End", "ArrowDown", " "].includes(event.key)) lastIntent = event.timeStamp; // 键盘向下浏览享有相同的全屏切换。
  }, { signal: events.signal });

  function setScreen(results) {
    grid = results ? content.querySelector(".grid") : null; // 每次替换屏幕都重新绑定当前的列表。
    if (grid) {
      grid.tabIndex = 0; // 可直接用键盘滚动结果，再用 Tab 选择某一条操作。
      grid.setAttribute("role", "region"); // 表格仍保有原生行列语义。
      grid.setAttribute("aria-label", "货源广场检索结果"); // 朗读出可滚动区域的用途。
    }
    returnToFilters(); // 报表与查询结果切换时恢复条件栏和手势状态。
    previousGridTop = grid?.scrollTop || 0; previousContentTop = content.scrollTop; // 旧表格滚动位置不能触发新屏幕展开。
  }

  function destroy() {
    events.abort(); windowRevision++; // 忽略关闭后的 DOM 事件和在途窗口回执。
    windowSession.destroy(); // 关闭或离开货源广场时，让 Edge 恢复原窗口。
  }
  return { setScreen, restore, restoreOnCancel, destroy }; // 每次打开建立独立的布局状态。
}
