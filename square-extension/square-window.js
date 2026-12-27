// 广场按钮和触底共用当前标签的全屏会话，结束时恢复同一个窗口。
function createSquareWindowSession(onLeave = () => {}) {
  let port = null, heartbeat = null; // 通道和保活计时只存在于本次窗口会话中。
  let ready = null, pendingExit = null; // 分别接收进入和还原的异步回执。
  let owned = false, closed = false, preexisting = false; // 记录当前控制权和用户此前的 F11 状态。

  function finish(channel, restored) {
    if (port !== channel) return; // 迟到的旧通道事件不影响再次打开的窗口。
    port = null; // 先释放引用，随后的断开通知即可忽略。
    clearInterval(heartbeat); heartbeat = null; // 只在显示器全屏期间唤醒后台。
    ready?.(false); ready = null; // 没收到进入确认就结束的请求视为未进入。
    pendingExit?.(restored); pendingExit = null; // 还原失败由调用者显示操作提示。
    preexisting = false; // 下次进入重新获取窗口状态。
    if (owned && !closed) onLeave(); // 主动退出时已经交还控制权，其他情况通知界面。
    owned = false;
    channel.disconnect(); // 离开后不能使用已经结束的后台会话。
  }

  function connect() {
    const channel = chrome.runtime.connect({ name: "square-window-session" }); // 长连接保证后台会话与当前标签页绑定。
    port = channel;
    channel.onMessage.addListener(message => {
      if (port !== channel) return; // 弹窗退出后到达的回执不再处理。
      if (message?.type === "entered") {
        if (!message.ok) { finish(channel, true); return; } // 没改变过窗口，无需额外还原。
        preexisting = message.preexisting === true; // 收到原窗口状态后再更新按钮标签。
        owned = !pendingExit; // 已在等待还原时不重新接管界面。
        ready?.(owned); ready = null; // 让调用者结束等待。
        heartbeat = setInterval(() => { // 全屏停留较久时，保持后台的原窗口状态可用。
          try { channel.postMessage({ type: "heartbeat" }); }
          catch { finish(channel, false); }
        }, 20000);
      }
      if (message?.type === "left") finish(channel, message.ok !== false); // 外部退出、切换标签和主动退出共用清理。
    });
    channel.onDisconnect.addListener(() => finish(channel, false)); // 标签关闭或扩展重载时也释放本地等待者。
    return channel;
  }
  async function enter() {
    if (closed) return false;
    if (owned) return true;
    if (ready) return false; // 不并发发送多个进入命令。
    try {
      const channel = port || connect();
      return await new Promise(resolve => { ready = resolve; channel.postMessage({ type: "enter" }); });
    } catch { if (port) finish(port, false); return false; }
  }
  async function exit() {
    if (!port) return;
    const channel = port;
    owned = false; // 主动退出由调用方自身处理，不再触发外部退出回调。
    let restored = false;
    try { restored = await new Promise(resolve => { pendingExit = resolve; channel.postMessage({ type: "exit" }); }); }
    catch { finish(channel, false); } // 用户已经关窗时不会挂住按钮。
    if (!restored) throw new Error("未能恢复原窗口，请按 F11 退出全屏。"); // 恢复失败时交由界面提示用户。
  }
  function destroy() {
    closed = true; // 组件销毁后不允许再次打开通道。
    if (port) finish(port, false); // 后台收到端口断开事件会恢复进入前的窗口。
  }
  return { enter, exit, destroy, get preexisting() { return preexisting; } }; // 向界面说明是否由用户事先启用全屏。
}

// 服务工作线程为端口建立独立会话，仅能控制发送方当前所在窗口。
function listenSquareWindowSessions() {
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== "square-window-session") return;
    const sender = port.sender;
    let valid = sender?.id === chrome.runtime.id && sender.frameId === 0 && Number.isInteger(sender.tab?.id);
    try { const url = new URL(sender.url); valid &&= url.origin === "https://wzyp.cn" && url.pathname.replace(/\/$/u, "") === "/merchant/my_parent/source_square"; } catch { valid = false; }
    if (!valid) { port.disconnect(); return; }
    const tabId = sender.tab.id, windowId = sender.tab.windowId;
    let original = null, active = false, stopped = false, entering = false;
    const send = value => { try { port.postMessage(value); } catch { /* 页面已卸载。 */ } };
    const removeListeners = () => { chrome.tabs.onActivated.removeListener(onActivated); chrome.windows.onBoundsChanged.removeListener(onBounds); };
    async function leave(notify = true) {
      if (stopped) return;
      stopped = true; removeListeners();
      if (entering) return; // 异步进入结束后由 enter 收尾恢复。
      let ok = true;
      if (active && original !== "fullscreen") {
        const current = await chrome.windows.get(windowId).catch(() => null);
        if (current?.state === "fullscreen") {
          try { await chrome.windows.update(windowId, { state: original }); }
          catch { const after = await chrome.windows.get(windowId).catch(() => null); ok = after?.state !== "fullscreen"; } // 窗口已关闭或用户已手动退出则视为结束。
        }
      }
      active = false; if (notify) send({ type: "left", ok });
    }
    function onActivated(info) { if (info.windowId === windowId && info.tabId !== tabId) void leave(); }
    function onBounds(win) {
      if (active && win.id === windowId && typeof win.state === "string" && win.state !== "fullscreen") { active = false; void leave(); } // 用户按 F11 退出时尊重其选择。
    }
    chrome.tabs.onActivated.addListener(onActivated); chrome.windows.onBoundsChanged.addListener(onBounds);
    port.onDisconnect.addListener(() => { void leave(false); });
    port.onMessage.addListener(message => {
      if (message?.type === "exit") { void leave(); return; }
      if (message?.type !== "enter" || entering || stopped) return;
      entering = true;
      (async () => {
        const tab = await chrome.tabs.get(tabId);
        if (!tab.active || tab.windowId !== windowId) throw new Error("标签页已切换");
        const win = await chrome.windows.get(windowId);
        if (!["normal", "maximized", "fullscreen"].includes(win.state)) throw new Error("窗口状态不可恢复");
        original = win.state;
        if (original !== "fullscreen") await chrome.windows.update(windowId, { state: "fullscreen" });
        active = true; entering = false;
        if (stopped) { stopped = false; await leave(); return; } // 切换标签或关闭发生在进入过程中，也必须恢复窗口。
        send({ type: "entered", ok: true, preexisting: original === "fullscreen" });
      })().catch(() => { entering = false; if (stopped) send({ type: "left", ok: true }); else { send({ type: "entered", ok: false }); void leave(false); } });
    });
  });
}

if (typeof document === "undefined" && typeof chrome !== "undefined" && chrome.runtime?.onConnect && chrome.windows) listenSquareWindowSessions();
