// 业务层只接收已限制站点和路径的调用函数，不能指定网址，也接触不到登录令牌。
function createSquareTasks(route, model, call) {
  "use strict"; // 每个面板使用独立的查询与确认记录。
  const source = route === "square"; // 广场和店铺采用不同的字段与操作。
  const pageSizeFor = type => source && type === "merchant" ? 20 : 50; // 商品搜索和店铺列表每次取 50 件，商家名片仍按官网每页 20 家。
  const proposals = new WeakSet(); // 只允许执行本面板生成且尚未消费的预览。

  function query(type, text, group, startPage = 1, endPage = null) {
    const merchants = source && type === "merchant"; // 商家名片有独立列表，不通过无关键词的商品检索获得。
    if (!merchants && !Object.hasOwn(model.types, type)) throw new Error("请重新选择商品类型。"); // 不拼接未识别的类型。
    const keyword = model.clean(text); // 去除多余空白，保留用户输入的实际词语。
    if (source && !merchants && !keyword) throw new Error("按商品类型搜索需要输入商品名称，留空可选择读取商家。"); // 与广场商品搜索的官网规则一致。
    const category = !source && group ? model.integer(group) : null; // 只在店铺页面提交分类条件。
    if (!source && group && !category) throw new Error("请选择有效的商品分类。"); // 无效编号不能退化为搜索全部。
    const first = startPage === "" ? 1 : model.integer(startPage); // 留空起始页表示从第一页开始。
    const last = endPage === "" || endPage == null ? null : model.integer(endPage); // 无结束页时允许分批继续到官网末页。
    const pageSize = pageSizeFor(type); // 页码与每页件数一起保存，切换搜索对象后仍能准确回查原页。
    if (!first || !Number.isSafeInteger(first * pageSize) || (endPage != null && endPage !== "" && (!last || last < first || !Number.isSafeInteger(last * pageSize)))) {
      throw new Error("起始页和结束页需为正整数，结束页不能小于起始页。"); // 无效页段在发送请求前提示。
    }
    return Object.freeze({ mode: merchants ? "merchants" : source ? "square" : "goods", type, keyword, category, startPage: first, endPage: last, pageSize }); // 续读固定在同一查询及页段。
  }

  async function groups(type, signal) {
    if (source || !Object.hasOwn(model.types, type)) throw new Error("当前页面无法读取店铺分类。"); // 不跨页面调用。
    const result = await call("groups", { goods_type: type }, signal); // 由用户点击读取或发起商品查询。
    return model.categories(Array.isArray(result) ? result : result?.list); // 转成只含分类编号与完整名称的表。
  }

  async function page(q, current, index, signal, { unknownOnInvalidPage = false } = {}) {
    const merchants = q.mode === "merchants"; // 商家名片分页与商品搜索不共用接口。
    const { pageSize } = q; // 首次读取、续读、单行核对和批量核价都使用原查询的分页方式。
    const paging = { current, pageSize }; // 本地展示页和官网原表定位不参与这里的计算。
    const args = merchants ? { ...paging, tags_id: 0 } : source ? { ...paging, goods_type: q.type, keywords: q.keyword, name: "" }
      : { ...paging, goods_type: q.type, name: q.keyword, status: 999, is_proxy: route.slice(-1) }; // 店铺查询保留全部状态，用本地条件随时切换。
    if (q.category) args.category_id = q.category; // 只在选择了具体分类时发送。
    const data = await call(merchants ? "merchants" : source ? "search" : "inventory", args, signal); // 一页一请求，不开新标签。
    try {
      if (!Array.isArray(data?.list)) throw new Error((merchants ? "商家" : "商品") + "列表格式与预期不符，已停止读取。"); // 结构变化时不显示错误的空列表。
      if (data.current != null && model.integer(data.current) !== current) throw new Error("返回页码不符，已保留确认过的页面。"); // 拒绝错页。
      const received = data.list.length; // 末页与空页按官网实际返回的名片数判断。
      const total = model.integer(data.total); // 某些查询没有返回总数。
      if (q.mode === "square") {
        const declared = data.pageSize ?? data.page_size ?? data.per_page; // 部分回包会明确给出服务端实际采用的页大小。
        const expected = total === null ? null : Math.max(0, Math.min(pageSize, total - (current - 1) * pageSize)); // 末页只应返回余下的商品。
        if ((declared != null && model.integer(declared) !== pageSize) || received > pageSize || (expected !== null && received !== expected)) {
          throw new Error("官网返回的商品数量与搜索分页不符，第 " + current + " 页未计入，已停止读取。"); // 不能把截短的中间页当作末页，也不自动重试。
        }
      }
      const rows = merchants ? data.list.map((item, slot) => model.merchantRow(item, current, slot + 1)).filter(Boolean)
        : data.list.map(item => model.row(item, q, current, index)); // 仅商家名片可按行跳过缺项。
      if (!received && total !== null && (current - 1) * pageSize < total) throw new Error("官网返回空页，与列表总数不符。"); // 收到空响应时保留原进度供续读。
      if (new Set(rows.map(item => item.id)).size !== rows.length) throw new Error("同一页出现重复记录，已停止。"); // 避免同一商家或商品重复计数。
      return { rows, total, received }; // 只带回用于判断末页和统计缺项的数量。
    } catch (error) {
      if (unknownOnInvalidPage) return null; // 单件核对遇到错页、重复编号或异常列表时，保留待核实状态。
      throw error; // 正常读取和批量操作继续给出原来的具体错误。
    }
  }

  async function checkLink(q, item, signal) {
    signal.throwIfAborted(); // 关闭面板后不发起新的复核。
    if (!source || q?.mode !== "square" || !Object.hasOwn(model.types, q.type) || !q.keyword ||
        !item || item.type !== q.type || !Number.isSafeInteger(item.id) || item.id < 1 || !item.name ||
        !Number.isSafeInteger(item.page) || item.page < (q.startPage ?? 1) || (q.endPage != null && item.page > q.endPage)) return "unknown"; // 只接收本次广场商品查询中的原记录。
    const lastPage = await page(q, item.page, new Map(), signal, { unknownOnInvalidPage: true }); // 只读取命中商品的原始页，沿用当时的查询类型和关键词。
    signal.throwIfAborted(); // 切换账号或关闭工作台后不消费旧结果。
    const fresh = lastPage?.rows.find(row => row.id === item.id); // page 已核实同一页编号唯一，同名商品不能替代原商品。
    if (!fresh || fresh.name !== item.name || fresh.type !== item.type) return "unknown"; // 移页、改名或类型冲突均不能判断对接结果。
    if (item.merchantId && fresh.merchantId !== item.merchantId) return "unknown"; // 已掌握的官方商家编号必须继续匹配。
    if (item.agentKey && fresh.agentKey && fresh.agentKey !== item.agentKey) return "unknown"; // 搜索记录未返回对接码时仍可按唯一商品编号核验。
    if (item.sourceLink && fresh.sourceLink && fresh.sourceLink.replace(/\/$/u, "") !== item.sourceLink.replace(/\/$/u, "")) return "unknown"; // 官网页地址末尾的斜线不改变商品身份。
    return fresh.linked; // 单件核对沿用官网的已对接、未对接、未提供三种状态。
  }

  async function read(batch, count, signal, progress) {
    if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("每次可选 1 至 20 页。"); // 限制一次任务规模。
    const known = new Set(batch.rows.map(item => item.id)); // 续读只接在原来确认的页后面。
    const { startPage = 1, endPage = null, mode, pageSize } = batch.query; // 用同一次查询的页长判定末页，包含续读和指定区间。
    for (let i = 0; i < count && !batch.done; i++) {
      signal.throwIfAborted(); // 只在用户明确继续时才重启。
      const current = Math.max(startPage, batch.through + 1); // 可直接从指定页开始，避免先访问前面无关的名片或商品。
      progress("正在读取第 " + current + " 页"); // 显示真实页码。
      const { rows, total, received } = await page(batch.query, current, batch.groups, signal); // 不并发获取。
      signal.throwIfAborted(); // 等待时关闭面板则丢弃这次回包。
      if (rows.some(item => known.has(item.id))) throw new Error("分页中出现重复记录，官网排序可能已变化，请重新查询。"); // 页边界变化时不合并错页。
      if (total !== null && !received && current > Math.max(1, Math.ceil(total / pageSize))) {
        batch.total = total; batch.done = true; // 范围超出官网实际页数时不计入空页，不继续请求。
        throw new Error("第 " + current + " 页已超出官网列表范围，共 " + Math.ceil(total / pageSize) + " 页。"); // 提示用户调整起始页。
      }
      rows.forEach(item => known.add(item.id)); // 已检查过的页只计一次。
      batch.rows.push(...rows); // 新结果追加到本次查询，保持原顺序。
      if (mode === "merchants") batch.skippedMerchants = (batch.skippedMerchants || 0) + received - rows.length; // 与页码一起提交，重试不重复累计。
      batch.through = current; // 只有成功页才推进续读位置。
      batch.total = total; // 与已读数分开展示。
      batch.done = current === endPage || !received || (total !== null ? current >= Math.ceil(total / pageSize) : received < pageSize); // 缺项不缩短原始页长，继续读取下一页。
      progress("已读第 " + startPage + " 至 " + current + " 页，共 " + known.size + (mode === "merchants" ? " 家" : " 件")); // 汇报本次页段内实际确认的记录数。
    }
  }

  async function detail(item, signal) {
    const info = await call("detail", { id: item.id }, signal); // 提交前读取最新原值，避免覆盖查询后别人刚做的修改。
    if (model.integer(info?.id) !== item.id || model.clean(info?.name) !== item.name || (info.goods_type != null && info.goods_type !== item.type)) {
      throw new Error("商品编号、名称或类型已变化，请重新查询。"); // 同名也必须核对唯一编号。
    }
    return info; // 只在本次操作所需的短作用域内使用原对象。
  }

  async function enrich(items, field, index, signal, progress) {
    if (source || !["link", "category"].includes(field)) throw new Error("当前页面不能补读此字段。"); // 不能传入任意接口。
    const pending = items.filter(item => field === "link" ? !item.link : item.category === null); // 已有字段不重复请求。
    let filled = 0; // 区分已查询和确实获取到结果。
    for (const [i, item] of pending.entries()) {
      signal.throwIfAborted(); // 逐件查询，可随时停止。
      progress("正在补读 " + (i + 1) + " / " + pending.length); // 无需暴露商品详细资料。
      if (field === "link") {
        const result = await call("link", { id: item.id }, signal); // 只补选中商品的缺失地址。
        item.link = model.itemLink(result?.link) || model.itemLink(result?.short_link); // 站外或非商品地址仍留空。
        if (item.link) filled++; // 不猜测地址。
      } else {
        const info = await detail(item, signal); // 使用核实过的商品信息。
        const id = model.categoryId(info); // 只摘取分类相关字段。
        if (id === null) continue; // 接口确实不提供时保留原来的缺失提示。
        item.category = id; // 更新当前页面内存，不写入站点。
        item.label = index.get(id) || model.clean(info.category_name) || (id ? "分类 #" + id : "未分类"); // 优先显示完整路径。
        filled++; // 汇报本轮实际补齐数。
      }
    }
    return filled; // 不在后台持续补读。
  }

  function preview(items, batch, options) {
    if (batch.query?.mode === "merchants") throw new Error("商家名片仅用于浏览，请选择具体商品对接。"); // 商家名片标识不能交给商品写接口。
    if (!items.length) throw new Error("请先选择商品。"); // 空选择不触发操作。
    const ids = new Set(items.map(item => item.id)); // 同一个商品只能参与一次。
    if (ids.size !== items.length || items.some(item => !batch.rows.includes(item))) throw new Error("选择已失效，请重新勾选。"); // 不接受上一轮搜索的数据。
    const rate = source ? model.cents(options.rate) : null; // 对接加价只支持非负百分比。
    if (source && (rate === null || rate < 0)) throw new Error("请填写非负加价百分比，最多两位小数。"); // 空值不隐式赋零。
    const category = !source && options.group ? model.integer(options.group) : null; // 保持原分类时不改动。
    if (!source && options.group && (!category || !batch.groups.has(category))) throw new Error("目标分类不可用，请重新查询分类。"); // 不直接接受任意手填编号。
    const state = source ? "" : options.state; // 广场只负责对接，不能同时批量上下架。
    if (!["", "on", "off"].includes(state)) throw new Error("请检查目标上架状态。"); // 未识别值不得提交。
    const changes = []; // 保存逐项变更，供最终确认时逐行核对。
    for (const record of items) {
      const item = Object.freeze({ ...record }); // 锁定确认时的快照，后续调整筛选不能更换目标。
      if (source && (item.linked !== "no" || item.state === "off")) throw new Error("只能对接明确未对接且未下架的商品。"); // 不重复对接。
      const price = source ? model.adjust(item.price, "percent", options.rate) : model.adjust(item.price, options.mode, options.value); // 所有金额在确认前一次算好。
      const priceChanged = !source && price !== item.price; // 不重复写入原售价。
      const groupChanged = category !== null && category !== item.category; // 分类一致时不重复保存。
      const stateChanged = !!state && state !== item.state; // 状态一致时不重复切换。
      if (stateChanged && item.state === "unknown") throw new Error("所选商品中有上架状态不明确的记录，请先核对。"); // 不对未知状态盲写。
      if (groupChanged && item.category === null) throw new Error("请先补齐所选商品的原分类，再预览修改。"); // 预览必须能展示原分类。
      if (source || priceChanged || groupChanged || stateChanged) changes.push(Object.freeze({ item, price, priceChanged, groupChanged, stateChanged })); // 只保留真正要提交的项。
    }
    if (!changes.length) throw new Error("尚未设置改动，或所有商品已经符合目标条件。"); // 避免空提交。
    const plan = Object.freeze({
      query: batch.query, changes: Object.freeze(changes), skipped: items.length - changes.length, // 明确列出跳过数。
      category, label: batch.groups.get(category) || "", state, rate: source ? rate / 100 : null, // 预览与写入共用同一套数据。
      syncName: !!options.syncName, syncDescription: !!options.syncDescription // 同步选项会在确认界面再次展示。
    });
    proposals.add(plan); // 预览仅在当前面板本轮有效。
    return plan; // 原始行不会通过弹窗返回给网页。
  }

  async function execute(plan, signal, progress) {
    if (!proposals.delete(plan)) throw new Error("本次预览已经使用，请重新核对。"); // 双击和网络不确定时均禁止重发同一份计划。
    const completed = new Set(); // 仅回读核对成功才计为已完成。
    const submitted = new Set(); // 已经发出的操作即使没有收到回执也单独保留。
    const receipts = []; // 按字段记录已收到的站内成功回执，便于区分部分成功。
    const changes = plan.changes; // 固定在预览中列出的目标上。
    let current = ""; // 出错时显示具体阶段与站内编号。
    const step = text => { current = text; progress(text); }; // 保留当前步骤供结果展示。
    const finish = error => ({ completed, submitted, receipts, error }); // 不含登录信息及原始回包。
    try {
      signal.throwIfAborted(); // 尚未发送时取消不改变店铺。
      if (source) {
        const pages = new Map(); // 按来源页分组，核价只需每个来源页一次。
        for (const { item } of changes) {
          if (!pages.has(item.page)) pages.set(item.page, []); // 同一页复用查询。
          pages.get(item.page).push(item); // 按 ID 核对，不使用排序后行号。
        }
        for (const [number, items] of pages) {
          step("正在核对货源第 " + number + " 页"); // 发生价格变化时要求重新预览。
          const latest = await page(plan.query, number, new Map(), signal); // 重新取相同关键字与类型。
          for (const old of items) {
            const fresh = latest.rows.find(row => row.id === old.id); // 不根据商品名模糊匹配。
            if (!fresh || fresh.linked !== "no" || fresh.name !== old.name || fresh.merchant !== old.merchant || fresh.price !== old.price || fresh.state !== old.state) {
              throw new Error("商品 #" + old.id + " 已变动或不在原页，未提交，请重新查询。"); // 一项不符则整批暂停。
            }
          }
        }
        const ids = changes.map(change => change.item.id); // 全部通过核对后才创建站内请求。
        step("正在提交 " + ids.length + " 件商品的对接申请"); // 一个批次只发送一次。
        const answer = await call("connect", {
          goods_ids: ids, add_type: 1, add_rate: plan.rate, add_price: 0, // 比例加价，不附加固定金额。
          name_sync: Number(plan.syncName), description_sync: Number(plan.syncDescription) // 显式选择名称和说明同步。
        }, signal, () => ids.forEach(id => submitted.add(id)));
        if (answer === false) throw new Error("平台未确认对接结果。"); // 不把否定结果当作已成功。
        receipts.push("平台已返回本批对接回执"); // 不把整批受理等同于逐个成功。
        for (const [number, items] of pages) {
          step("正在复核对接结果，第 " + number + " 页"); // 不对未确认的项自动重发。
          const latest = await page(plan.query, number, new Map(), signal); // 一次检查每个相关页。
          for (const item of items) {
            if (latest.rows.some(row => row.id === item.id && row.name === item.name && row.linked === "yes")) completed.add(item.id); // 只统计可见已对接记录。
          }
        }
        if (completed.size !== ids.length) throw new Error("有商品未显示为已对接，请在官网核对，勿重复提交。"); // 处理平台延迟和部分失败。
      } else {
        if (plan.category) {
          step("正在核对目标分类"); // 防止类别被重命名、删除或合并。
          const fresh = await groups(plan.query.type, signal); // 不使用过期分类缓存提交。
          if (fresh.get(plan.category) !== plan.label) throw new Error("目标分类已变动，请重新查询。"); // 不按名称相似度替换。
        }
        for (const [i, change] of changes.entries()) {
          signal.throwIfAborted(); // 一次处理一个商品，停止后不再开下一项。
          const { item, price, priceChanged, groupChanged, stateChanged } = change; // 必须严格遵循确认范围。
          const tag = (i + 1) + "/" + changes.length + " · #" + item.id + " "; // 不把商家商品名放进异常日志。
          step(tag + "核对原值"); // 每个商品都检查最新状态。
          const info = await detail(item, signal); // 短暂保留官网编辑所需的完整原始对象。
          if ((priceChanged && model.cents(info.price) !== item.price) || (groupChanged && model.categoryId(info) !== item.category)) throw new Error("价格或分类已变化，请重新核对。"); // 不用缺失的列表分类阻止纯改价，未修改字段取最新原值。
          if ((stateChanged || item.state !== "unknown") && model.listed(info) !== item.state) throw new Error("上架状态已变化，请重新核对。"); // 不覆盖其他窗口的操作。
          const mark = () => submitted.add(item.id); // 已发但未核实的商品也会锁定，不能直接重发。
          if (priceChanged || groupChanged) {
            const payload = { ...info }; // 站点按整份编辑表单接收，未选择的字段保持本次原值。
            if (priceChanged) payload.price = price / 100; // 与确认页显示的金额完全一致。
            if (groupChanged) payload.category_id = plan.category; // 使用已核对的分类编号。
            step(tag + "保存" + [priceChanged && "售价", groupChanged && "分类"].filter(Boolean).join("和")); // 展示实际修改字段。
            if (await call("save", payload, signal, mark) === false) throw new Error("平台未确认编辑结果。"); // 写入回包异常就停止。
            receipts.push(current); // 即使下一步失败，也能看到已经收到的回执。
          }
          if (stateChanged) {
            step(tag + (plan.state === "on" ? "上架" : "下架")); // 不根据原值反转，明确目标状态。
            if (await call("status", { id: item.id, status: Number(plan.state === "on") }, signal, mark) === false) throw new Error("平台未确认上下架结果。"); // 只提交指定商品。
            receipts.push(current); // 标记已收到站点确认。
          }
          step(tag + "回读核对"); // 核实平台保存后的实际值。
          const saved = await detail(item, signal); // 不以网络请求成功替代数据验证。
          if ((priceChanged && model.cents(saved.price) !== price) || (groupChanged && model.categoryId(saved) !== plan.category)
            || (stateChanged && model.listed(saved) !== plan.state)) throw new Error("回读值与预览不一致，请检查原站。"); // 不重复写入。
          completed.add(item.id); // 一件商品的所有目标字段均已核实。
        }
      }
      return finish(""); // 只有全部完成时返回空错误信息。
    } catch (error) {
      return finish(current + " · " + (signal.aborted ? "已停止，后续操作没有继续发送。" : error.message)); // 保留已完成项、未核实项和未提交项。
    }
  }
  return { pageSizeFor, query, groups, read, checkLink, enrich, preview, execute }; // 查询前即可提示不同搜索对象的每页数量。
}
