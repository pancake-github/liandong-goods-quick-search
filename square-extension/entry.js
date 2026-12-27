// 当前标签可以从后台的其他页面切换到「货源」，因此每次定位时都要读取最新路径。
if (window === window.top) { // 不在内嵌页面重复放置入口。
  globalThis.disposeSquareMenu?.(); // 同一扩展重复注入时先移除旧监听和旧入口。
  globalThis.disposeSquareTools?.(); // 关闭旧工具面板，停止排队中的操作。
  globalThis.disposeSquareMenu = installSquareMenu(() => window.location); // 在扩展隔离环境中保留清理函数。
  globalThis.disposeSquareTools = installSquareTools(() => window.location); // 广场和商品列表分别显示自己的工具。
}
