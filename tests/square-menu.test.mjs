import assert from "node:assert/strict"; // 使用 Node 自带断言，不引入网页端依赖。
import { readFileSync } from "node:fs"; // 只从仓库读取本地扩展文件。
import test from "node:test"; // 每个场景使用独立的模拟窗口。
import { createContext, runInContext } from "node:vm"; // 按清单中的顺序运行真正的内容脚本。

const load = file => readFileSync(new URL("../square-extension/" + file, import.meta.url)); // 与执行命令时的工作目录无关。
const manifest = JSON.parse(load("manifest.json")); // 直接核对将要安装的清单。
const apply = "https://wzyp.cn/merchant/my_parent/apply"; // 官方货源菜单默认页。
const square = "https://wzyp.cn/merchant/my_parent/source_square"; // 唯一允许打开的页面。

function element(tag, textContent = "") {
  const attrs = new Set(); // 记录扩展节点标识与紧凑样式。
  return {
    tag, textContent, children: [], visible: true, // 在内存中模拟菜单的必要部分。
    append(...nodes) {
      for (const node of nodes) {
        node.remove(); // 模拟真实 DOM 在移动节点时先从旧位置卸载。
        node.parentElement = this; // 记录入口当前所在的容器。
        this.children.push(node); // 原生菜单项目顺序必须保持不变。
      }
    },
    remove() {
      if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); // 移除自身。
      this.parentElement = null; // 不再占用旧菜单。
    },
    attachShadow() { return this.root = element("shadow"); }, // 模拟环境保留引用以核对链接目标。
    getClientRects() { return this.visible ? [{}] : []; }, // 允许模拟折叠和恢复。
    hasAttribute(name) { return attrs.has(name); }, // 区分旧入口和站点普通元素。
    setAttribute(name) { attrs.add(name); }, // 记录无障碍属性。
    toggleAttribute(name, on) { if (on) attrs.add(name); else attrs.delete(name); } // 模拟布尔属性。
  };
}

function fixture(url = apply, { top = true, navigation = true } = {}) {
  const group = element("div"); // 模拟核对过的站点二级菜单。
  const title = element("div", "对接货源商"); // 侧栏折叠时仍可使用的标题。
  group.append(element("div", "我要对接货源"), element("div", "已关联货源商")); // 只用公开菜单标签。
  const hosts = () => [...group.children, ...title.children].filter(node => node.id === "ldqs-square-entry"); // 统计两处挂载点。
  const document = {
    createElement: element, documentElement: element("html"), // 整个测试不需要网页或账号。
    getElementById: id => hosts().find(node => node.id === id), // 查找已挂载入口。
    querySelectorAll: selector => ({ ".app-menu .styles_secondGroupContainer": [group], ".arco-card-header-title > .card-title": [title], "main .tabs-wrapper .arco-tabs-nav-extra": [] })[selector] // 旧菜单场景中不含标签栏。
  };
  const window = new EventTarget(); // 模拟前进、后退和站内导航。
  window.top = top ? window : {}; // 嵌套文档不得挂载。
  window.location = new URL(url); // 保存当前路径。
  if (navigation) window.navigation = new EventTarget(); // 同时覆盖旧版浏览器。
  const frames = new Map(); // 手动控制绘制时机，复现快速切页。
  let number = 0; // 同一个测试内各次绘制使用不同编号。
  window.requestAnimationFrame = fn => { frames.set(++number, fn); return number; }; // 排队等待下一帧。
  window.cancelAnimationFrame = id => frames.delete(id); // 取消过期绘制。
  const paint = () => { for (const [id, fn] of frames) { frames.delete(id); fn(); } }; // 执行仍有效的绘制。
  const observers = new Set(); // 测试实例退出后是否仍持有监听。
  class MutationObserver {
    constructor(callback) { this.fn = callback; } // 绑定模拟重绘。
    observe() { observers.add(this.fn); } // 记录活动监听。
    disconnect() { observers.delete(this.fn); } // 停止监测。
  }
  const redraw = () => { for (const fn of [...observers]) fn(); paint(); }; // 先通知变化，再绘制一帧。
  const go = path => { window.location = new URL(path, apply); window.navigation?.dispatchEvent(new Event("currententrychange")); }; // 不产生网络访问。
  const context = createContext({ window, document, AbortController, MutationObserver, URL, URLSearchParams }); // 没有网络、扩展 API 或持久化存储。
  const inject = () => { for (const file of manifest.content_scripts[0].js) runInContext(load(file).toString(), context); }; // 与清单一致。
  inject(); // 首次进入。
  paint(); // 等待第一帧。
  return { group, title, hosts, go, inject, paint, redraw, observers }; // 各断言只检查当前模拟窗口。
}

test("广场是独立扩展，仅匹配链动商家后台且不申请额外权限", () => {
  assert.equal(manifest.manifest_version, 3); // 确认扩展格式。
  assert.deepEqual(manifest.content_scripts.map(item => item.matches), [["https://wzyp.cn/merchant/*"]]); // 限制站点。
  assert.equal(manifest.content_scripts[0].all_frames, false); // 不注入子框架。
  assert.deepEqual(manifest.background, { service_worker: "square-navigation.js" }); // 用独立后台把定位信息交给对应的目标标签页。
  for (const key of ["host_permissions", "permissions", "externally_connectable"]) assert.equal(manifest[key], undefined); // 不新增站点权限或外部通信入口。
  for (const [size, file] of Object.entries(manifest.icons)) {
    const png = load(file); // 检查安装需要的四种图标。
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [+size, +size]); // 图片尺寸与清单相符。
  }
});

test("固定站内链接在新标签打开，不附带原页参数，反复注入和重绘没有重复入口", () => {
  const f = fixture(apply + "/?demo=1#tab"); // 尾斜杠、查询与片段同时出现。
  const originals = f.group.children.slice(0, 2); // 保留两个站点节点以检查身份。
  f.inject(); f.redraw(); f.redraw(); // 模拟重复装载和原生界面更新。
  assert.equal(f.hosts().length, 1); // 保留一个入口。
  assert.equal(f.observers.size, 1); // 只有一个有效观察者。
  assert.deepEqual(f.group.children.slice(0, 2), originals); // 不重建原生项。
  const link = f.group.children[2].root.children.find(item => item.tag === "a"); // 从实际内容脚本生成的节点取链接。
  assert.deepEqual([link.textContent, link.href, link.target, link.rel], ["货源广场", square, "_blank", "noopener noreferrer"]); // 保持链接边界。
  f.hosts()[0].remove(); f.redraw(); // 模拟原生站点重新生成菜单。
  assert.equal(f.hosts().length, 1); // 重绘后恢复入口。
});

test("只在目标路由顶层出现，快速离开取消挂载，回到货源重新出现", () => {
  const f = fixture("https://wzyp.cn/merchant/home"); // 从其他后台页开始。
  assert.equal(f.observers.size, 0); // 支持导航事件时不在其他页面监测 DOM。
  for (const url of ["user", "apply_more", "apply/extra", square, "https://example.org/merchant/my_parent/apply"]) {
    f.go(apply); f.go(url); f.paint(); // 绘制之前已离开。
    assert.equal(f.hosts().length, 0, url); // 不挂错页面。
    f.go(apply); f.paint(); // 正常返回。
    assert.equal(f.hosts().length, 1); // 入口恢复。
    f.go(url); f.paint(); // 离开后移除。
    assert.equal(f.hosts().length, 0); // 其他页面不残留。
  }
  assert.equal(fixture(apply, { top: false }).hosts().length, 0); // 内嵌窗口不显示。
});

test("折叠菜单时复用标题入口，原站有同名菜单时让位，旧版浏览器可以切换", () => {
  const f = fixture(apply, { navigation: false }); // 模拟缺少导航事件的旧环境。
  const entry = f.hosts()[0]; // 记住入口身份。
  f.group.visible = false; f.redraw(); // 侧栏隐藏。
  assert.equal(entry.parentElement, f.title); // 入口移动到标题。
  f.group.visible = true; f.redraw(); // 侧栏恢复。
  assert.equal(entry.parentElement, f.group); // 继续复用同一入口。
  f.group.append(element("div", "货源广场")); f.redraw(); // 平台自行增加同名入口。
  assert.equal(f.hosts().length, 0); // 优先显示站点菜单。
  f.group.children.at(-1).remove(); f.redraw(); // 平台撤掉同名入口。
  assert.equal(f.hosts().length, 1); // 扩展恢复。
  f.go("user"); f.redraw(); // 老版浏览器通过页面重绘感知路由。
  assert.equal(f.hosts().length, 0); // 不进入其他扩展工作区。
});
