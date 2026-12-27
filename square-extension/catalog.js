// 本文件只处理普通数据。所有筛选、排序和价格预览都在内存中完成。
function createSquareCatalog() {
  "use strict"; // 不向网页或其他扩展写入全局变量。
  const types = Object.freeze({ card: "卡密", article: "知识", resource: "资源", equity: "权益" }); // 只接受站内四个商品类型。
  const clean = value => typeof value === "string" ? value.replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim() : ""; // 禁止换行和双向控制符伪造报表字段。
  const fold = text => clean(text).normalize("NFKC").toLowerCase(); // 全半角和英文大小写不影响本地搜索。

  function integer(value) {
    if (!["string", "number"].includes(typeof value) || !/^\d+$/u.test(String(value))) return null; // 空串、浮点数及布尔值不能充当数量。
    const n = Number(value); // 接受站点返回的十进制整数字符串。
    return Number.isSafeInteger(n) ? n : null; // 超出整数精度时不参与定位或提交。
  }

  function cents(value) {
    if (!["number", "string"].includes(typeof value)) return null; // 缺失成本不得当成零元。
    const parts = /^([+-]?)(\d{1,10})(?:\.(\d{1,2})0*)?$/u.exec(String(value).trim()); // 允许接口传来的尾零，拒绝截断有效小数。
    if (!parts) return null; // 范围价格、科学计数法和带单位的文字不参与改价。
    const n = Number(parts[2]) * 100 + Number((parts[3] || "").padEnd(2, "0")); // 用分计价，避免二进制小数误差。
    return parts[1] === "-" ? -n : n; // 有符号值只供加减金额和比例调整使用。
  }

  function display(n) {
    return n === null ? "未提供" : "¥" + (n / 100).toFixed(2); // 保留零元与缺价的区别。
  }

  function adjust(base, mode, value) {
    if (mode === "keep") return base; // 仅修改状态或分类时保留原价。
    const amount = cents(value); // 对比例而言单位是百分之一百分点。
    if (amount === null) throw new Error("请填写金额或百分比，最多保留两位小数。"); // 防止空值被当作免费。
    if (base === null) throw new Error("存在价格不明确的商品，请先取消勾选。"); // 不用未知价格生成写入计划。
    let next; // 所有模式统一产生以分为单位的整数。
    if (mode === "fixed") next = amount; // 统一售价。
    else if (mode === "add") next = base + amount; // 加减固定金额。
    else if (mode === "percent") {
      const numerator = BigInt(base) * BigInt(10000 + amount); // 先做整数乘法，最后只舍入一次。
      next = Number((numerator + 5000n) / 10000n); // 正数按四舍五入保留到分。
    } else throw new Error("无法识别调价方式。"); // 不依赖下拉框默认值。
    if (!Number.isSafeInteger(next) || next <= 0 || next >= 1e12) throw new Error("调整后有售价超出范围或不大于零，请检查选品和金额。"); // 不静默改成零。
    return next; // 预览与提交共用同一个结果。
  }

  function listed(item) {
    const raw = item.is_listed ?? item.is_on_sale ?? item.is_on_shelf ?? item.on_sale ?? item.on_shelf ?? item.status; // 先看明确的上架字段。
    const key = String(raw).trim().toLowerCase(); // 兼容布尔值、数字和文字。
    if (["1", "true", "selling", "on_sale", "listed", "on_shelf", "active", "sale", "销售中", "上架", "已上架", "正常"].includes(key)) return "on"; // 只接受完整标签。
    if (["0", "false", "unlisted", "off_sale", "off_shelf", "inactive", "warehouse", "下架", "已下架", "仓库中", "未上架"].includes(key)) return "off"; // 不将未知状态并入下架。
    return "unknown"; // 允许用户单独检查缺失值。
  }

  function itemLink(raw) {
    if (typeof raw !== "string" || !raw.trim()) return ""; // 缺少链接时不构造首页或猜测商品地址。
    try {
      const url = new URL(raw, "https://wzyp.cn/"); // 站内相对路径只按固定域名解析。
      if (url.origin !== "https://wzyp.cn" || url.username || url.password) return ""; // 排除跳转站、账号和可执行协议。
      if (!/^\/item\/[A-Za-z0-9_-]+\/?$/u.test(url.pathname)) return ""; // 只接受独立商品页，不接受后台、登录和跳转链接。
      return url.origin + url.pathname; // 不保留可能包含用户标识的查询或片段。
    } catch { return ""; } // 异常地址不影响其余商品。
  }

  function categories(list) {
    if (!Array.isArray(list)) throw new Error("未识别分类列表，请核对站点页面。"); // 不把异常响应当作空分类。
    const index = new Map(); // 以数字 ID 对应完整路径，同名分类不相互覆盖。
    function visit(items, parents, depth) {
      if (depth > 20) throw new Error("商品分类层级异常。"); // 避免异常嵌套耗尽页面调用栈。
      for (const node of items) {
        const id = integer(node?.id ?? node?.value); // 支持普通列表和级联选择器格式。
        const name = clean(node?.name) || clean(node?.label); // 不从任意对象生成 HTML。
        const path = name ? [...parents, name] : parents; // 没有名称的父节点只承担分组作用。
        if (id && name) {
          const label = path.join(" / "); // 便于区分不同分组下的相同名称。
          if (index.has(id) && index.get(id) !== label) throw new Error("同一分类编号对应多个名称，无法安全选择。"); // 分类歧义时不改店铺。
          index.set(id, label); // 只输出可验证的分类。
        }
        const sub = node?.children ?? node?.child ?? node?.list; // 兼容三种常见的子节点名称。
        if (Array.isArray(sub)) visit(sub, path, depth + 1); // 深度优先保留网站顺序。
      }
    }
    visit(list, [], 0); // 从一级分类开始。
    return index; // 不保留站点分类对象中的无关数据。
  }

  function categoryId(item) {
    return integer(item.category_id ?? item.goods_category_id ?? item.categoryId ?? item.cate_id ?? item.category?.id ?? item.category?.value ?? item.category); // 分类名不会被强制转成数字。
  }

  function row(item, query, page, index) {
    const id = integer(item?.id); // 后续选择、对接及修改都使用站内商品编号。
    const name = clean(item?.name); // 商品名可能来自其他商家，只作为文字使用。
    const type = item?.goods_type ?? query.type; // 缺失时仅采用本批固定的查询类型。
    if (!id || !name || type !== query.type || !Object.hasOwn(types, type)) throw new Error("返回的商品编号、名称或类型异常，已停止读取。"); // 不猜测记录归属。
    const source = query.mode === "square"; // 广场显示个人成本，店铺显示售价。
    const price = cents(source ? item.cost_price : item.price); // 多档代理价不能代替本账号的成本。
    const stock = integer(source ? item.stock_count ?? item.extend?.stock_count : item.extend?.stock_count ?? item.stock_count); // 广场优先取货源库存，店铺优先取商品扩展字段，零库存不能被另一字段覆盖。
    const availability = type !== "card" ? "na" : stock === null ? "unknown" : stock > 0 ? "in" : "out"; // 无需库存、未知和零库存分别处理。
    const category = categoryId(item) ?? query.category ?? null; // 有明确查询分类时允许使用已选范围。
    const direct = clean(item.category_name) || clean(item.category_title) || clean(item.category?.name) || clean(item.category?.label) || (integer(item.category) === null ? clean(item.category) : ""); // 保留官网直显名称。
    const linked = source ? (item.child ? "yes" : Object.hasOwn(item, "child") ? "no" : "unknown") : ""; // 缺少对接字段时拒绝猜测。
    return {
      id, name, type, page, category, linked, availability, // 只保留展示、筛选和核对所需字段。
      label: index.get(category) || direct || (category === 0 ? "未分类" : category ? "分类 #" + category : "未提供"), // 无名称时展示真实编号。
      merchant: source ? clean(item.user?.nickname) : "", // 不索取联系方式或用户资料。
      price: price !== null && price >= 0 ? price : null, // 负价不参与计算。
      stock: availability === "na" ? "无需库存" : stock === null ? "未提供" : String(stock), // 报表也用这个显示值。
      state: listed(item), // 与库存独立，避免把售罄理解为下架。
      link: itemLink(item.link) || itemLink(item.child?.link) // 只保留经过限制的站内商品地址。
    };
  }

  function filter(rows, options) {
    const terms = fold(options.text).split(" ").filter(Boolean); // 多个关键字取交集。
    const bounds = [options.min, options.max].map(value => {
      if (!value?.trim()) return null; // 空边界表示不限制。
      const n = cents(value); // 与商品价格使用同一单位。
      if (n === null || n < 0) throw new Error("价格区间请填非负数，最多两位小数。"); // 不接受负数或无法识别的输入。
      return n; // 上下限都包含端点。
    });
    const [min, max] = bounds; // 先校验再筛选，避免把输入问题误报为无结果。
    if (min !== null && max !== null && min > max) throw new Error("最低价不能高于最高价。"); // 提示用户直接更正。
    const items = rows.filter(item => {
      if (min !== null && (item.price === null || item.price < min)) return false; // 缺价不通过有边界的筛选。
      if (max !== null && (item.price === null || item.price > max)) return false; // 最高价同理。
      if (["state", "linked", "availability"].some(key => options[key] && item[key] !== options[key])) return false; // 多个筛选同时生效。
      const haystack = fold([item.name, item.merchant, item.label, item.id].join(" ")); // 不读其他字段。
      return terms.every(word => haystack.includes(word)); // 允许跨字段匹配。
    });
    if (options.order) items.sort((a, b) => {
      if (a.price === null || b.price === null) return Number(a.price === null) - Number(b.price === null); // 升降序均把未知价放在最后。
      return (options.order === "asc" ? 1 : -1) * (a.price - b.price); // 稳定排序保留同价商品原站顺序。
    });
    return items; // 不改变原始分页和选择记录。
  }

  function report(items, source) {
    return items.map(item => [
      "商品名称：" + item.name, // 仅输出报表约定的四项。
      "库存：" + item.stock, // 无库存要求的商品单独标识。
      (source ? "我的成本价：" : "价格：") + display(item.price), // 广场成本不可误作本店售价。
      "链接：" + (itemLink(item.link) || "未提供") // 再次校验，绝不输出带登录参数的链接。
    ].join("\n")).join("\n──────────────────\n"); // 商品之间只有一条分隔线。
  }
  return { types, clean, integer, cents, display, adjust, listed, itemLink, categories, categoryId, row, filter, report }; // 向界面和业务层提供纯函数。
}
