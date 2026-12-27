// 文字报表默认只用已经加载的数据，补齐缺失链接和复制都需要单独点击。
function showSquareReport(panel, items) {
  "use strict"; // 本页没有提交店铺变更的入口。
  const { view, model, source, batch, tasks, screen, run, notify, back } = panel; // 复用当前会话。
  const { node, button, spacer } = view; // 与列表使用同一组原生控件。
  const body = node("div", "report"); // 报表单独显示，便于检查内容。
  const content = node("textarea"); // 只复制用户能逐行检查的纯文本。
  content.readOnly = true; // 防止选中复制时意外改动。
  content.spellcheck = false; // 不调用拼写检查服务。
  content.setAttribute("aria-label", "商品文字报表"); // 键盘可定位到完整内容。
  body.append(node("p", "", source ? "这份报表包含你的成本价，请仅作内部核对。" : "报表按当前排序生成，包含商品名称、库存、售价和站内链接。"), content); // 区分商务敏感字段。
  const fill = button("补齐缺失链接", "", () => run(async (signal, progress) => {
    const n = await tasks.enrich(items, "link", batch.groups, signal, progress); // 只有明确请求时才向站点逐项补读。
    refresh(); // 使用可验证的新链接。
    notify("已补齐 " + n + " 个链接。其余未提供的地址不会猜测。"); // 告知实际结果。
  }, false, refresh, fill)); // 补读官网链接时在原按钮上显示等待状态。
  const copy = button("复制报表", "primary", async () => {
    try {
      await navigator.clipboard.writeText(content.value); // 不读取用户原剪贴板，不申请额外权限。
      notify("已复制 " + items.length + " 件商品的文字报表。"); // 只有复制成功才提示。
    } catch {
      content.focus(); // 站点限制写入剪贴板时仍可使用键盘。
      content.select(); // 直接选中完整报表。
      notify("浏览器未允许自动复制，已选中报表，可按 Ctrl+C 复制。", true); // 不自动修改系统权限。
    }
  });
  function refresh() {
    content.value = model.report(items, source); // 文字始终与当前顺序一致。
    const missing = items.filter(item => !item.link).length; // 统计还缺少网址的记录。
    fill.hidden = source || !missing; // 广场商品未开放详情页时不抓取其他地址。
    fill.textContent = "补齐缺失链接（" + missing + "）"; // 用户提前知道请求规模。
  }
  refresh(); // 首次生成不访问接口。
  screen("文字报表 · " + items.length + " 件", [body], [button("返回列表", "", back), spacer(), fill, copy], back); // 返回后保留原有勾选。
}

// 单品和批量共用不可变的预览。修改任意一个选项，之前的确认都会失效。
function showSquareReview(panel, items) {
  "use strict"; // 不在打开预览时发送写请求。
  const { view, source, model, batch, tasks, screen, run, notify, back } = panel; // 只在当前页面作用域内使用。
  const { node, input, field, select, groupPicker, checkbox, check, button, table, titleCell, state, spacer } = view; // 所有文本均以纯文本渲染。
  const edit = node("div", "edit"); // 本地修改区。
  const rate = input("百分比", 12); // 广场对接默认按百分比加价。
  rate.value = "10"; // 实际提交前用户可以修改。
  const syncName = checkbox("同步商品名称", true); // 明示哪些字段会跟随上家。
  const syncDescription = checkbox("同步商品详情", true); // 与提交参数一一对应。
  const groups = groupPicker("改为分类", "保持分类", () => batch.groups); // 不同批次不混用分类。
  const mode = select([["keep", "保持售价"], ["fixed", "统一售价（元）"], ["percent", "加减比例（%）"], ["add", "加减金额（元）"]]); // 未选择时不修改价格。
  const value = input("可输入负数", 14); // 金额或比例，统一由业务层严格校验。
  const target = select([["", "保持状态"], ["on", "上架"], ["off", "下架"]]); // 不使用容易误解的反转开关。
  if (source) edit.append(field("加价比例（%）", rate, "grow"), check(syncName, "同步商品名称"), check(syncDescription, "同步商品详情")); // 广场只对接。
  else edit.append(...groups.fields, field("调整售价", mode), field("调整数值", value, "narrow"), field("上下架", target)); // 商品管理只对所选字段生效。
  const summary = node("div", "review"); // 列明影响件数及隐藏勾选。
  const grid = node("div", "grid"); // 长列表在弹窗内部滚动。
  const checked = checkbox("我已核对商品和改动"); // 必须由用户亲自勾选。
  let plan = null; // 保存当前画面实际显示的变更。
  const submit = button("确认提交", "primary", () => {
    if (!plan || !checked.checked) return; // 不能跳过预览。
    const confirmed = plan; // 在第一步就锁定目标，异步操作期间不能替换。
    plan = null; // 旧预览不可复用。
    submit.disabled = true; // 防止连点。
    checked.checked = false; // 下一次必须重新确认。
    run(async (signal, progress) => {
      const result = await tasks.execute(confirmed, signal, progress); // 执行完毕或停止后全部进入回执页面。
      for (const id of result.submitted) {
        batch.locked.add(id); // 不确定和已完成的记录均不重复提交。
        if (!result.completed.has(id)) batch.uncertain.add(id); // 结果不确定时禁止把旧信息用于报表。
        batch.selected.delete(id); // 保留未提交的勾选。
      }
      for (const change of confirmed.changes) {
        if (!result.completed.has(change.item.id)) continue; // 只在回读核对成功后更新本地显示。
        const current = batch.rows.find(item => item.id === change.item.id); // 同时核对当次记录所在批次。
        if (source) current.linked = "yes"; // 对接状态已通过站内重新查询核实。
        if (change.priceChanged) current.price = change.price; // 已确认的新售价。
        if (change.stateChanged) current.state = confirmed.state; // 已确认的上架状态。
        if (change.groupChanged) { current.category = confirmed.category; current.label = confirmed.label; } // 更新实际分类路径。
      }
      showSquareReceipt(panel, confirmed, result); // 不直接把一个 HTTP 响应当作全部成功。
    }, true, null, submit); // 确认后等待核对和回执的过程中显示本次操作的动效。
  });

  function paint() {
    checked.checked = false; // 每次改动参数必须重新核对。
    submit.disabled = true; // 尚未生成完整预览时不能提交。
    value.disabled = mode.value === "keep"; // 保持原价时不需要填写调整数值。
    plan = null; // 移除旧预览引用。
    grid.replaceChildren(); // 防止新输入无效时残留旧金额。
    try {
      plan = tasks.preview(items, batch, {
        rate: rate.value, syncName: syncName.checked, syncDescription: syncDescription.checked, // 广场参数。
        group: groups.choice.value, mode: mode.value, value: value.value, state: target.value // 店铺参数。
      });
    } catch (error) {
      summary.textContent = "已选 " + items.length + " 件，尚未提交。"; // 提醒当前仍是预览。
      grid.append(view.empty(error.message, "请先检查上方设置，再核对每一件商品。")); // 输入错误可就地修改。
      checked.disabled = true; // 错误状态不接受确认。
      return; // 不执行请求。
    }
    checked.disabled = false; // 有明确计划后才开放核对。
    const n = plan.changes.length; // 排除未变化商品后的真实数量。
    submit.textContent = (source ? "确认对接 " : "确认修改 ") + n + " 件"; // 写入按钮明确动作和数量。
    const intro = source ? "按成本加价 " + plan.rate + "%，预计售价以平台结算规则为准。" : "只改下表中有变化的字段。"; // 解释售价与价格预估。
    const outside = batch.outside ? "勾选中有 " + batch.outside + " 件在筛选范围外，请逐项核对。" : ""; // 提醒用户跨筛选选择的范围。
    summary.textContent = "将向链动小铺提交 " + n + " 件商品。" + outside + intro + (plan.skipped ? " 已跳过 " + plan.skipped + " 件无变化商品。" : "") + " 已提交的操作不会因停止而撤销。"; // 避免误解停止按钮。
    const columns = source ? ["货源商品与商家", "我的成本价", "加价比例", "预计售价"] : ["商品", "分类", "售价", "上架状态"]; // 来源不同，核对字段也不同。
    const review = table(columns, source ? ["", "18%", "16%", "18%"] : ["36%", "26%", "21%", "17%"]); // 预览逐件列出全部目标。
    for (const change of plan.changes) {
      const { item } = change; // 使用冻结的预览值。
      const line = review.body.insertRow(); // 每个商品独立一行。
      titleCell(line.insertCell(), item); // 带原始编号和站内详情。
      if (source) {
        line.insertCell().textContent = model.display(item.price); // 原成本。
        line.insertCell().textContent = plan.rate + "%"; // 预览加价比例。
        line.insertCell().append(node("span", "changed", model.display(change.price))); // 预计售价。
      } else {
        const compare = (previous, next, changed) => {
          const cell = line.insertCell(); // 未修改项也展示现值，避免误解为空。
          cell.append(previous); // 所有字段保留原始显示。
          if (changed) cell.append(node("div", "changed", "→ " + next)); // 明确新旧值。
        };
        compare(item.label, plan.label, change.groupChanged); // 目标分类路径。
        compare(model.display(item.price), model.display(change.price), change.priceChanged); // 单价变更。
        compare(state[item.state], state[plan.state], change.stateChanged); // 状态变更。
      }
    }
    grid.append(review.element); // 仅挂载可核对的预览。
  }

  checked.addEventListener("change", event => { submit.disabled = !(event.isTrusted && checked.checked && plan); }); // 合成勾选不能授权写入。
  edit.addEventListener("input", paint); // 文本、复选框和下拉框变更后重绘。
  edit.addEventListener("change", paint); // 兼容只发送 change 的原生选择器。
  screen(source ? "核对货源对接" : "核对商品修改", [edit, summary, grid], [button("取消并返回", "", back), spacer(), check(checked, "我已核对商品和改动"), submit], back); // Esc 仅返回列表。
  paint(); // 初次预览不会执行对接或编辑。
}

function showSquareReceipt(panel, plan, result) {
  "use strict"; // 回执页面只提供结果与返回路径。
  const { view, screen, notify, back } = panel; // 复用当前面板。
  const { node, table, titleCell, badge, button } = view; // 回执不使用外部内容。
  const { completed, submitted, receipts, error } = result; // 三种结果严格区分。
  const grid = node("div", "grid"); // 允许逐件核对。
  const summary = node("div", "bar"); // 汇总互不重复的件数。
  summary.append(badge("已核实 " + completed.size, "good"), badge("已发出待核实 " + (submitted.size - completed.size), "warn"), badge("未提交 " + (plan.changes.length - submitted.size), "")); // 避免把部分完成标为整批成功。
  const details = table(["商品", "提交结果"], ["70%", "30%"]); // 每行含商品原始 ID。
  for (const { item } of plan.changes) {
    const row = details.body.insertRow(); // 保留提交前顺序。
    titleCell(row.insertCell(), item); // 精确定位已发送的记录。
    row.insertCell().append(completed.has(item.id) ? badge("已核实", "good") : submitted.has(item.id) ? badge("已发出，请在官网核对", "warn") : badge("未提交", "")); // 未核实的商品不允许直接重发。
  }
  grid.append(details.element); // 结果可上下滚动。
  const steps = node("div", "receipt", receipts.length ? "站点成功回执\n" + receipts.join("\n") : "尚未收到成功回执。"); // 记录到具体字段。
  screen("提交结果", [summary, grid, steps], [button("返回列表", "primary", back)], back); // 不自动重新读取或覆盖原站列表。
  notify(error || "已回读核实全部变更。原站列表可能需要手动刷新。", !!error); // 保留遇到的第一个异常。
}
