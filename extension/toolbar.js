// 此文件由 MV3 后台工作线程 importScripts 加载，避免在网页中注册浏览器事件。
(() => {
  "use strict"; // 各入口均使用后台自己的局部变量。
  const url = "https://wzyp.cn/merchant/my_parent/user"; // 工具栏只唤出实际商家列表。
  const prefix = "productDesk:openTab:"; // 将待打开标记与商品目录账号缓存隔离。
  const opening = new Set(); // 合并同一标签页加载及查询回调同时到达的情况。

  function isTarget(raw) {
    try { const u = new URL(raw); return u.origin + u.pathname.replace(/\/$/u, "") === url; } // 只有精确列表路径可执行脚本。
    catch { return false; } // 标签页未提交页面或浏览器限制读取地址时另开列表。
  }

  async function inject(tabId) {
    for (const wait of [0, 150, 600]) { // 仅在安装或重载交接时短暂重试。
      if (wait) await new Promise(resolve => setTimeout(resolve, wait)); // 给 Edge 时间建立新的扩展执行环境。
      const tab = await chrome.tabs.get(tabId); // 每次都核对仍停留在正式名单页。
      if (!isTarget(tab.url) || (tab.pendingUrl && !isTarget(tab.pendingUrl))) return; // 已关闭或离开名单的页面不挂入口。
      const frames = await chrome.scripting.executeScript({ target: { tabId }, world: "ISOLATED", files: ["launcher.js"] }); // 只在本扩展的隔离环境执行。
      if (frames.some(frame => frame.frameId === 0 && frame.result === true)) return; // 成功接手便停止，不重载官方页面。
    }
  }

  async function report(tabId) {
    if (typeof tabId !== "number") return; // 已关闭的标签页无需保留提示。
    try {
      await chrome.action.setBadgeText({ tabId, text: "!" }); // 仅在当前标签页标注打开失败。
      await chrome.action.setTitle({ tabId, title: "商品快查未能打开，请回到已关联货源商页面重试" }); // 工具栏提示可执行的恢复动作。
    } catch { /* 用户可能已关闭这个标签页。 */ }
  }

  async function consume(tabId) {
    if (opening.has(tabId)) return; // 回调同时到达时只执行一次注入。
    opening.add(tabId); // 先占用本标签页再读取暂存标记。
    try {
      const key = prefix + tabId; // 每个新官方标签页都有独立的一次性意图。
      const saved = await chrome.storage.session.get(key); // 工作线程重启后仍可继续刚才的打开操作。
      if (!saved[key]) return; // 普通浏览官方页面仅显示入口，不自动打开工作台。
      const tab = await chrome.tabs.get(tabId); // 核验跳转后的正式提交地址和加载状态。
      if (tab.status !== "complete" || !isTarget(tab.url)) return; // 登录跳转时等用户回到官方列表后再打开。
      await chrome.storage.session.remove(key); // 在真正执行前消费一次意图。
      await openDeskForSource(tabId); // 与源页按钮走同一个校验、绑定与独立标签复用流程。
    } catch { await report(tabId); } // 无法注入时保持原页面并反馈给用户。
    finally { opening.delete(tabId); } // 释放本标签页的单次处理标记。
  }

  chrome.action.onClicked.addListener(async tab => { // 浏览器工具栏与页内入口实现同一功能。
    try {
      await bindingsReady;
      if (deskToSource.has(tab.id) && await realDesk(tab)) { await openDeskForSource(deskToSource.get(tab.id)); return; }
      const session = await chrome.storage.session.get(null); // 筛掉扩展私有的后台读取标签，避免绑定错误来源。
      const readers = new Set(Object.entries(session).filter(([key]) => key.startsWith("goods-reader:")).map(([,v]) => v?.id));
      if (typeof tab.id === "number" && isTarget(tab.url) && !readers.has(tab.id)) {
        await openDeskForSource(tab.id); // 已打开列表时直接唤出独立工作台，无需改变来源页面。
        await chrome.action.setBadgeText({ tabId: tab.id, text: "" }); // 成功后清掉上一次的失败提示。
        await chrome.action.setTitle({ tabId: tab.id, title: "打开链动商品快查" }); // 恢复常规工具提示。
        return; // 不另开官方页面。
      }
      const existing = (await chrome.tabs.query({ windowId: tab.windowId, url: url + "*" }))
        .filter(t => isTarget(t.url) && !readers.has(t.id)).sort((a,b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
      if (existing) { await openDeskForSource(existing.id); return; } // 无需另开来源时，复用本窗口最近的正式商家列表。
      const next = await chrome.tabs.create({ url: "about:blank", active: true }); // 先取得新标签页标识再开始导航。
      await chrome.storage.session.set({ [prefix + next.id]: true }); // 在列表可能加载完成之前，先登记这次主动打开的意图。
      await chrome.tabs.update(next.id, { url }); // 打开实际列表并沿用当前浏览器的登录状态。
      await consume(next.id); // 兼容导航已经很快完成的情况。
    } catch { await report(tab.id); } // 浏览器权限或导航失败时在图标上提示。
  });

  chrome.tabs.onUpdated.addListener((tabId, change, tab) => { // 浏览器加载完毕时检查是否有待展开工作台。
    if ((change.status === "complete" || change.url) && isTarget(tab.url)) void consume(tabId); // 也支持登录后的站内路由返回列表。
  });
  chrome.tabs.onRemoved.addListener(tabId => { void chrome.storage.session.remove(prefix + tabId); }); // 新页被提前关掉时清理一次性标记。
  chrome.runtime.onInstalled.addListener(async () => { // 安装或本地更新后把入口挂回已有名单的标题栏。
    const tabs = await chrome.tabs.query({ url: url + "*" }); // 仅访问当前网站的货源商列表页。
    await Promise.allSettled(tabs.filter(tab => isTarget(tab.url) && typeof tab.id === "number").map(tab => inject(tab.id))); // 每页单独安装入口，保留已有工作状态。
  });
})();
