// 固定为在用户浏览器中核实过的商家列表地址。
const listURL = "https://wzyp.cn/merchant/my_parent/user";
// 用于区分同一标签页刷新前、刷新后的文档。商家名单始终留在页面内存。
const markerKey = tabId => "supplier-refresh-" + tabId;

// 仅把目标列表及其带参数、片段或末尾斜杠的形式视为可绑定页面。
function isListURL(address) {
  try {
    const url = new URL(address); // 浏览器内部页可能没有可访问的网址。
    return url.origin + url.pathname.replace(/\/$/, "") === listURL; // 精确限定来源和路径。
  } catch {
    return false; // 空标签页也可以通过工具图标打开列表。
  }
}

// 点击扩展图标时，优先使用用户正在看的列表。
chrome.action.onClicked.addListener(async tab => {
  try {
    if (!isListURL(tab.url)) {
      await chrome.tabs.create({ url: listURL }); // 在新标签页打开真实列表并显示快查入口。
      return;
    }
    await chrome.action.setBadgeText({ tabId: tab.id, text: "" }); // 清除这个标签页先前的失败标记。
    await chrome.action.setTitle({ tabId: tab.id, title: "打开链动货源商快查" }); // 重试时恢复正常工具提示。
    const target = { tabId: tab.id }; // 只绑定当前标签页的主文档。
    await chrome.scripting.executeScript({ target, files: ["suppliers.js", "panel.js", "entry.js"] }); // 兼容安装前已经打开的页面和站内导航。
    await chrome.scripting.executeScript({ target, func: () => { globalThis.SupplierQuickPanel.open({ startFresh: false }); } }); // 唤出本地搜索框。
  } catch {
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" }).catch(() => {}); // 标签页已关闭时无需提示。
    await chrome.action.setTitle({ tabId: tab.id, title: "请刷新已关联货源商页面，再打开快查" }).catch(() => {}); // 提供可执行的恢复方式。
  }
});

// 刷新前只记住标签页和文档，下一份文档领取一次扫描任务。
async function handleBinding(type, sender) {
  const key = markerKey(sender.tab.id); // 各标签页独立，互不取用扫描任务。
  if (type === "supplier-prepare-refresh") {
    await chrome.storage.session.set({ [key]: { documentId: sender.documentId, at: Date.now() } }); // 临时标记随浏览器退出清空。
    return { ok: true }; // 等标记写好后再让页面重载。
  }
  const pending = (await chrome.storage.session.get(key))[key]; // 首次打开列表通常没有待领取的刷新。
  if (!pending || pending.documentId === sender.documentId) return { ok: true, scan: false }; // 同一文档重复注入不再启动。
  await chrome.storage.session.remove(key); // 每次刷新只触发一次全量扫描。
  return { ok: true, scan: Date.now() - pending.at < 180000 }; // 长时间停留在登录页后需要手动重新绑定。
}

// 仅接受本扩展从目标页面主文档发来的绑定请求。
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!["supplier-prepare-refresh", "supplier-claim-refresh"].includes(message?.type)) return; // 不处理其他消息。
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab?.id || !isListURL(sender.url)) return; // 核对来源。
  handleBinding(message.type, sender).then(reply, () => reply({ ok: false })); // 让界面可以报告存储失败。
  return true; // 保留消息通道直到异步处理完成。
});

// 关闭列表或导航到其他地址时清理悬空的刷新标记。
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove(markerKey(id)));
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.url && !isListURL(info.url)) chrome.storage.session.remove(markerKey(id)); // 防止切换账号时继承扫描意图。
});
