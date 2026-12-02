// 此脚本运行在扩展隔离环境，只与当前已关联货源商页面交互。
(() => {
  if (globalThis.SupplierQuickRefresh) return; // 工具图标重复注入时沿用现有面板。
  const isList = () => location.origin === "https://wzyp.cn" && location.pathname.replace(/\/$/, "") === "/merchant/my_parent/user"; // 拒绝名称相似的其他页面。
  let mounted = false; // 记录当前文档是否已经显示快查入口。
  let refreshing = false; // 防止双击同步触发多次重载。

  // 用户点击绑定或更新后，先记录本次请求，再由浏览器重载当前列表。
  globalThis.SupplierQuickRefresh = async () => {
    if (!isList()) throw new Error("请先打开链动小铺的已关联货源商页面。"); // 防止在其他页面启动读取。
    if (refreshing) return; // 重载前仅接收第一次点击。
    refreshing = true; // 在首次异步等待前锁定更新按钮的行为。
    try {
      const result = await chrome.runtime.sendMessage({ type: "supplier-prepare-refresh" }); // 请求只对当前标签页生效。
      if (!result?.ok) throw new Error(); // 未登记时保留当前页面，允许再次操作。
      location.reload(); // 重新加载网站，以当前登录账号的最新首页作为数据来源。
    } catch {
      throw new Error("未能绑定此标签页，请刷新浏览器页面后重试。"); // 让界面清楚显示下一步。
    } finally {
      refreshing = false; // 如果用户取消浏览器重载，面板超时后仍可重新绑定。
    }
  };

  // 同一标签页站内切换时，及时清理旧索引并在返回列表时重新显示入口。
  async function syncRoute() {
    if (!isList()) {
      if (mounted) globalThis.SupplierQuickPanel.unmount(); // 离开列表立即取消读取并丢弃旧数据。
      mounted = false; // 返回列表后重新挂载。
      return;
    }
    if (mounted) return; // 普通页内操作不会重新创建面板。
    mounted = true; // 领取刷新任务前先建立唯一入口。
    globalThis.SupplierQuickPanel.mount(); // 单纯打开列表不自动翻页。
    try {
      const result = await chrome.runtime.sendMessage({ type: "supplier-claim-refresh" }); // 查询刚才是否主动要求更新。
      if (isList() && result?.scan) await globalThis.SupplierQuickPanel.open({ startFresh: true }); // 只有重载后的文档开始全量同步。
    } catch {
      // 扩展更新或页面关闭时消息可能失效，用户可从入口重新绑定。
    }
  }

  void syncRoute(); // 首次载入或点击扩展图标时立即检查。
  window.addEventListener("pageshow", event => {
    if (event.persisted) { // 浏览器可能从后退缓存恢复上一账号或上一时刻的页面。
      globalThis.SupplierQuickPanel.unmount(); // 丢弃冻结前的列表索引。
      mounted = false; // 使恢复的页面重新显示初始入口。
      refreshing = false; // 允许重新绑定。
    }
    void syncRoute(); // 在历史恢复后根据实际路径处理。
  });
  window.addEventListener("popstate", syncRoute); // 后退和前进时立即校验页面。
  window.setInterval(syncRoute, 700); // 兼容网站使用 pushState 的站内菜单跳转。
})();
