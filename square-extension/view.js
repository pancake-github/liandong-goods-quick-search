// 构造工作台的通用控件。网页和接口提供的文本一律通过 textContent 显示。
function createSquareView() {
  "use strict"; // 不依赖站点组件库和第三方脚本。
  function node(tag, className = "", text = "") {
    const element = document.createElement(tag); // 使用自己的 DOM 节点。
    if (className) element.className = className; // 只设置扩展内部定义的样式类。
    if (text !== "") element.textContent = String(text); // 商家名称、标题及分类不会被解析为 HTML。
    return element; // 返回未挂载的控件。
  }

  function icon(name) {
    const paths = {
      search: "M20 20l-4.6-4.6M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z", // 放大镜。
      goods: "M3 7l9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4m-9 4v10M7.5 5l9 4", // 包装箱。
      close: "M6 6l12 12M18 6 6 18", // 关闭按钮。
      sheet: "M5 3h14v18H5ZM9 8h6M9 12h6M9 16h4" // 文字报表。
    };
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); // 命名空间仅用于创建矢量节点，不产生网络请求。
    const path = document.createElementNS(svg.namespaceURI, "path"); // 图形路径由本地常量组成。
    for (const [key, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-width": "1.9", "aria-hidden": "true" })) svg.setAttribute(key, value); // 图标不重复朗读。
    path.setAttribute("d", paths[name]); // 不加载外部资源。
    svg.append(path); // 图形跟随按钮颜色。
    return svg; // 所有尺寸由样式表控制。
  }

  function button(title, kind, handler) {
    const control = node("button", kind, title); // 原生按钮支持键盘。
    control.type = "button"; // 不提交站点所在页面的表单。
    control.addEventListener("click", event => {
      event.stopPropagation(); // 不触发原站导航或触发其他扩展。
      if (event.isTrusted && !control.disabled) handler(event); // 脚本合成的点击不能启动查询或提交。
    });
    return control; // 调用方按状态控制可用性。
  }

  function link(label, href, className = "plain") {
    const anchor = node("a", className, label); // 地址由调用方从固定站内路径或已核实的商品链接提供。
    anchor.href = href; // 不使用网页设置的相对基址。
    anchor.target = "_blank"; // 保留面板筛选与勾选。
    anchor.rel = "noopener noreferrer"; // 新标签不能操作当前窗口。
    return anchor; // 不主动预取链接。
  }

  function input(hint = "", size = 100) {
    const field = node("input"); // 使用文本框保证负数和金额的校验一致。
    field.type = "text"; // 不自动把空输入转换成数字零。
    field.placeholder = hint; // 提示仅作界面说明。
    field.autocomplete = "off"; // 不保存搜索词和调价输入。
    field.spellcheck = false; // 不请求浏览器拼写服务。
    field.maxLength = size; // 限制表单输入长度。
    return field; // 各控件位于独立的影子树内。
  }

  function field(title, control, size = "") {
    const label = node("label", "field " + size); // 包裹式标签便于单击和读屏。
    label.append(node("span", "", title), control); // 输入框保持原生行为。
    return label; // 额外大小只控制布局。
  }

  function options(select, choices) {
    const old = select.value; // 搜索分类选项时保留仍然可见的原选择。
    select.replaceChildren(...choices.map(([value, title]) => new Option(title, String(value)))); // 所有选项均为纯文本。
    if (choices.some(([value]) => String(value) === old)) select.value = old; // 不自动选中首个搜索结果。
  }

  function select(choices) {
    const control = node("select"); // 键盘、方向键和中文输入由系统处理。
    options(control, choices); // 生成可见选项。
    return control; // 第一个选项提供安全默认值。
  }

  function groupPicker(caption, allLabel, records) {
    const search = input("按名称或编号筛选"); // 分类搜索始终在本地完成。
    const choice = select([["", allLabel]]); // 未选择具体分类时不传分类参数。
    const refresh = () => {
      const word = search.value.trim().toLowerCase(); // 支持大小写不敏感的分类检索。
      const matches = [...records()].filter(([id, name]) => (name + " #" + id).toLowerCase().includes(word)); // 同名分类可按编号区分。
      options(choice, [["", word && !matches.length ? "没有匹配分类" : allLabel], ...matches.map(([id, name]) => [id, name + "  #" + id])]); // 不向后台请求更多内容。
    };
    search.addEventListener("input", refresh); // 先刷新选择框再执行预览。
    refresh(); // 默认列出已读分类。
    return { search, choice, refresh, fields: [field("查找分类", search, "groups"), field(caption, choice, "groups")] }; // 查询与批量编辑分别持有独立控件。
  }

  function checkbox(title, checked = false) {
    const box = node("input"); // 只允许用户操作原生选框。
    box.type = "checkbox"; // 操作不依赖页面自定义组件。
    box.checked = checked; // 确认框默认不勾选。
    box.setAttribute("aria-label", title); // 列表中的无文字选框也能准确朗读。
    return box; // 由界面绑定变化事件。
  }

  function check(box, text) {
    const label = node("label", "check"); // 扩大勾选区域。
    label.append(box, text); // 关联相应说明。
    return label; // 不触发其他控件的点击。
  }

  function table(headers, width) {
    const element = node("table"); // 保留表格的可访问语义。
    const heading = element.createTHead().insertRow(); // 表头在结果区域内固定。
    for (const [i, content] of headers.entries()) {
      const th = node("th"); // 使用独立的表头单元格。
      th.scope = "col"; // 明确对应列。
      if (width[i]) th.style.width = width[i]; // 可变列共享剩余宽度。
      th.append(content); // 允许放置排序按钮或复选框。
      heading.append(th); // 保留字段顺序。
    }
    return { element, heading, body: element.createTBody() }; // 调用方只渲染当前展示的记录。
  }

  function titleCell(cell, item) {
    const title = item.link ? link(item.name, item.link, "title") : node("span", "title", item.name); // 不提供无效链接。
    cell.append(title, node("div", "hint", "#" + item.id + (item.merchant ? " · " + item.merchant : ""))); // 用户可核对同名商品及货源商。
  }

  function badge(text, kind) {
    return node("span", "badge " + kind, text); // 颜色和文字同时表示状态。
  }

  function empty(title, tip) {
    const block = node("div", "empty"); // 空状态不冒充一行可选商品。
    block.append(icon("search"), node("strong", "", title), node("p", "", tip)); // 明确下一次可执行的操作。
    return block; // 供未查询、无结果和条件报错复用。
  }
  const state = { on: "已上架", off: "未上架", unknown: "未提供" }; // 单独显示上架状态。
  const spacer = () => node("span", "spacer"); // 弹性留白分开导航与操作。
  return { node, icon, button, link, input, field, select, groupPicker, checkbox, check, table, titleCell, badge, empty, state, spacer }; // 各面板共用界面行为。
}
