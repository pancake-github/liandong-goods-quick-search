// 目录不直接操作平台，通过已验证账号的控制器执行绑定、读取和官方页操作。
import "./scope.js"; // 店铺导航与业务入口沿用和本地目录相同的商品范围。
import { orderByCost } from "./cost-sort.js"; // 只对已收录的本地结果排序，不调用读取控制器。
let execute, shopNavigation, officialRecordURL, checkedOmissionReasons; // 界面与控制器共用来源核验和匿名计数规则。

const byId = id => document.getElementById(id); // 按静态页面内的标识找到对应控件。
const view = byId("viewport"); // 表格有自己的滚动区，打开官方页时单独记忆位置。
const body = byId("rows"); // 仅替换结果行，保留输入框和其他键盘焦点。
const costButton = byId("cost-sort"); // 同一个表头按钮在普通、展开和翻页状态下持续可用。
const costModes = {
  none: { next: "ascending", hint: "当前为默认顺序，点击从低到高排序" }, // 首次点击优先显示价格最低的商品。
  ascending: { next: "descending", hint: "当前从低到高，点击从高到低排序" }, // 再次点击显示高价在前。
  descending: { next: "none", hint: "当前从高到低，点击恢复默认顺序" } // 第三次点击恢复相关度或目录原序。
};
const validCostMode = value => typeof value === "string" && Object.hasOwn(costModes, value) ? value : "none"; // 兼容原版已保存的视图及异常值。
const resultsSlot = byId("results-slot"), resultsPane = byId("results-pane"); // 展开时仍使用同一张表和同一组分页控件。
const returnToFilters = byId("catalog-return"), outerScroll = document.scrollingElement; // 内层滚动与网页外层分别判断。
const edgeTolerance = 2; // 缩放后的滚动位置允许有小数误差。
const topReturnWheelGap = 90; // 间隔更短的连续事件视为同一次滚轮输入，合并触控板惯性。
let expandedCatalog = false, catalogMotion = null; // 逻辑状态与还在播放的动画分别记录。
let outerOffset = outerScroll.scrollTop, previousOuter = outerOffset; // 保留进入前的页面位置并记录外层滚动方向。
let topReturnSteps = 0, lastUpWheelAt = -Infinity; // 只累计已经到顶后分开的向上滚动。
const batchSize = 35; // 每页渲染的行数，所有其他结果都能通过分页查看。
const defaultFilters = { scope: "all", query: "", stock: "all", listed: "all", linked: "all", merchant: "all" }; // 新用户和恢复默认时展示全部可搜索商品；老账号保存过的筛选继续沿用。
const scopeNames = { all: "商品名或商家昵称", product: "商品名称", supplier: "商家昵称" }; // 明确区分综合、商品和商家三种查询。
const pending = new Set(); // 跟踪已提交但尚未回来的同一命令，允许中途停止全量读取。
const officialBusy = () => pending.has("official") || state?.actionBusy === true || state?.humanPaused === true; // 人工验证期间仅可本地检索，业务按钮等待恢复。
let state = null; // 由控制器推送的当前授权状态。
let storageKey = ""; // 未验证账号时不读取或写入任何账号的界面记录。
let settings = null; // 当前账号的筛选、页码及最近一次官方页操作。
let catalog = new Map(); // 按商家和商品组合标识保存当前已读取的唯一记录。
let locatableShops = new Set(); // 仅标记可以在官方关联名单精确定位的商家。
let unindexed = null; // 当前已读商品中未纳入搜索的条数；旧数据缺少真实总数时保留未知。
let linkedMerchants = new Set(); // 此集合根据全部商品计算，不受查询或库存筛选影响。
let merchantIndex = []; // 从账号当前已关联名单单独建立商家索引，包含暂时没有可展示商品的商家。
let merchantRowCount = 0; // 同表商家行独立计数，综合模式不会把商家计作商品。
let legacyMerchants = false; // 部分旧目录缺少联系方式显示名时提示补读。
let matches = []; // 当前筛选下排序后的全量结果。
let hiddenMatches = 0; // 只统计当前已收录目录中命中所选搜索字段、但被状态或商家筛选隐藏的商品。
let page = 1; // 当前正在显示的结果页，从一开始计数。
let partial = true; // 仅在有可靠标志时说明已列货源商全部读取完毕。
let saveTimer = 0; // 合并连续滚动产生的会话保存。

function raw(value) {
  return value == null ? "" : String(value).trim(); // 原样保留数字零、链接、中文等页面字段。
}

function fold(value) {
  return raw(value).normalize("NFKC").toLowerCase().replace(/\s+/gu, ""); // 搜索时忽略宽窄字符、大小写和空白。
}

function score(text, term, words) {
  if (!term || text === term) return 0; // 空查询保留原顺序，全名命中排在首位。
  if (text.startsWith(term)) return 1; // 对应商品名开头的输入优先。
  if (text.includes(term)) return 2; // 名称中间的连续片段亦可快速命中。
  if (words.length > 1 && words.every(word => text.includes(word))) return 3; // 用空格输入多个关键词时允许顺序不同。
  let start = 0; // 隔字匹配必须保持输入顺序。
  for (const char of term) { // 从左到右查找每个输入字符。
    const index = text.indexOf(char, start); // 从上个命中字符之后继续。
    if (index < 0) return Infinity; // 此字段不包含所需字符序列。
    start = index + char.length; // 兼容由两个编码单元组成的字符。
  }
  return 4; // 隔字命中放在连续或完整词组之后。
}

function allows(value, mode) {
  if (mode === "all") return true; // 明确选择全部时包含未知值。
  if (mode === "unknown") return typeof value !== "boolean"; // 未识别的库存、上架或对接状态单独归类。
  return value === (mode === "yes"); // 只用控制器确认的布尔状态，未知不当作缺货或未对接。
}

function node(tag, value, className) {
  const result = document.createElement(tag); // 所有外部名称都按纯文本显示，避免当成 HTML。
  if (value != null) result.textContent = value; // 支持显示零库存和零成本。
  if (className) result.className = className; // 类名仅由本页静态选择。
  return result; // 返回构建好的节点。
}

function locateButton(label, supplier, role) {
  const control = node("button",label,"locate-shop"); // 商家操作回到确切的名单页和商家行，不借用商品链接。
  control.type = "button"; control.dataset.locateShop = supplier.key; control.dataset.locateRole = role;
  control.disabled = officialBusy(); control.title = `定位到官方名单对应行（第 ${supplier.page} 页）`; // 直接点击昵称即可在原名单核对这家店。
  control.setAttribute("aria-label",`${label}，${control.title}`); // 键盘及读屏用户也能区分名单定位和商品原页。
  control.addEventListener("click",() => {
    if (!officialBusy() && locatableShops.has(supplier.key)) { save(); void command("locateShop",{supplierKey:supplier.key}); }
  });
  return control;
}

function accountInfo(account) {
  if (!account) return { key: "", label: "" }; // 无账号标识时不显示已有目录。
  if (typeof account !== "object") return { key: String(account), label: String(account) }; // 控制器可直接提供唯一账号字符串。
  const key = account.key ?? account.id ?? account.name; // 优先使用稳定的账号值来区分会话。
  return { key: raw(key), label: raw(account.label ?? account.name ?? key) }; // 人类可读的昵称独立于存储键。
}

function readSettings(key) {
  let saved = {}; // 未保存过的会话使用默认筛选。
  let stored = null; // 同一账号的两个已打开工作台各自保留当前视图。
  try { stored = sessionStorage.getItem(key); } catch { /* 当前标签页的存储不可用时，尝试同账号上次的位置。 */ }
  try { stored ??= localStorage.getItem(key); } catch { /* 本地副本不可用时仍能使用已读到的会话值。 */ }
  try { saved = JSON.parse(stored || "{}") || {}; } catch { /* 历史记录损坏时从默认筛选开始。 */ }
  return { filters: { ...defaultFilters, ...saved.filters }, costSort: validCostMode(saved.costSort), spot: saved.spot || null, page: Number(saved.page) || 1, last: saved.last || null }; // 排序与页码按账号一起恢复。
}

function syncInputs(filters) {
  if (!Object.hasOwn(scopeNames, filters.scope)) filters.scope = "all"; // 旧 name、kind、category 迁为新版综合搜索，旧 supplier 仍按商家搜索。
  for (const field of Object.keys(defaultFilters)) { // 只恢复当前版本支持的控件。
    const input = byId(field); // 查询文本或下拉筛选项。
    input.value = typeof filters[field] === "string" ? filters[field] : defaultFilters[field]; // 仅接受字符串化的历史值。
    if (input.tagName === "SELECT" && input.selectedIndex < 0) input.value = defaultFilters[field]; // 陈旧选项回到对应默认值。
    filters[field] = input.value; // 将实际采用的值写回设置。
  }
  const label = scopeNames[filters.scope]; // 明确说明输入当前搜索的是哪一列。
  byId("query-label").textContent = "搜索" + label; // 标签与当前实际检索字段保持一致。
  const merchantOnly = filters.scope === "supplier"; // 只搜商家时切换同一张表，商品筛选原值保留给切回时使用。
  byId("workspace").classList.toggle("merchant-only", merchantOnly);
  byId("directory-title").textContent = merchantOnly ? "商家目录" : "商品目录";
  byId("query").placeholder = merchantOnly ? "输入商家昵称；留空查看名单" : "输入" + label + "；留空查看全部已收录商品";
}

function rebuild() {
  catalog = new Map(); // 删除前一轮中已不存在的商品。
  locatableShops = new Set(); // 清除可能已经失去定位依据的旧店铺。
  linkedMerchants = new Set(); // 每轮都重新核实整个商家的已对接状态。
  merchantIndex = []; legacyMerchants = false; // 重新核实当前账号的商家昵称与别名来源。
  for (const supplier of state.suppliers || []) { // 只处理控制器已授权展示的商家。
    if (supplier.key == null) continue; // 缺少来源标识时避免把同名店铺错误合并。
    const primary = fold(supplier.name); // 名单昵称独立参与搜索。
    const aliases = new Map(); // 同一家店多种拼写只保留一份，同时保留平台原始显示文字。
    const navigation = shopNavigation?.(supplier); // 同一商家的来源、身份和定位资格在本轮只需核实一次。
    if (navigation?.canLocate) locatableShops.add(supplier.key);
    const addAlias = value => {
      if (typeof value !== "string") return; // 只接收读端已经分离出的昵称字符串，不从联系方式猜测。
      const text = globalThis.GoodsScope.merchantDisplayName(value), normalized = fold(text); // 显示及检索纯昵称，去掉旧数据中可能附带的联系渠道。
      if (normalized && text !== raw(supplier.name) && !aliases.has(normalized)) aliases.set(normalized, text); // 原始写法不同就保留显示名，即使仅空格或大小写有别。
    };
    if (Array.isArray(supplier.contactMerchants)) supplier.contactMerchants.forEach(addAlias); // 还可以收录没有可展示商品的店铺显示名。
    else if (supplier.complete) legacyMerchants = true; // 旧缓存只有名单昵称和个别已读行的别名。
    if (supplier.hasLinked === true) linkedMerchants.add(supplier.key); // 不纳入商品检索的记录也可由平台证实该商家已有合作。
    for (const product of supplier.products || []) { // 保留同名但标识不同的商品。
      const kind = globalThis.GoodsScope.classify(product); // 本地缓存或新商品都由同一规则判定，再尊重已有的展示限制。
      if (!kind || product.id == null) continue;
      const access = product.titleOnly || kind === "title" ? "title" : product.referenceOnly || kind === "reference" ? "reference" :
        product.metadataOnly || kind === "metadata" ? "metadata" : "catalogue"; // 展示名称、可用元数据与可办理商品分别遵守各自范围。
      const readableItem = (access === "catalogue" && kind === "catalogue") ||
        (access === "metadata" && kind === "metadata" && product.metadataOnly === true); // 按当前分类和缓存级别定位商品表行，不触发商品交易。
      const itemURL = readableItem && navigation?.itemSource ? officialRecordURL(product.id,"item") : null; // 只使用已读官方商品表中的有效 /item/ 标识，不能根据关键词猜地址。
      const locateAllowed = Boolean(navigation?.readOnlySource && product.name && officialRecordURL(product.id,"item") &&
        Number.isSafeInteger(product.page) && product.page > 0); // 原表行定位仅依赖真实来源、行身份和原页码。
      const key = JSON.stringify([String(supplier.key), String(product.id)]); // 不同商家使用相同商品号时仍可区分。
      const alias = access === "title" ? "" : globalThis.GoodsScope.merchantDisplayName(product.contactMerchant); // 仅标题行不使用价格、联系字段或业务状态。
      addAlias(alias); // 官方行的另一显示名仍可定位到其来源商家。
      const fields = { name: fold(product.name), supplier: primary, contactMerchant: fold(alias) }; // 商品按本行昵称匹配，不把同店其他行的别名附到无关商品上。
      catalog.set(key, { key, product, supplier, fields, alias, access, itemURL, locateAllowed }); // 只读行定位与原有业务能力分别核实。
      if (access !== "title" && product.linked === true) linkedMerchants.add(supplier.key); // 标题行不从旧字段推断对接关系。
    }
    merchantIndex.push({ supplier, primary, aliases }); // 即使商家此刻只有名单信息，也能按其昵称找到。
  }
}

function drawOmissions(complete, known) {
  const labels = globalThis.GoodsScope.omissionLabels; // 展示名只从扩展自带的固定词表取得。
  const totals = new Map(Object.keys(labels).map(code => [code,0])); // 整个账号的原因汇总，不携带店名、商品名或链接。
  let verified = 0, countedOmissions = 0; // 区分已核对原因的条数和仅有未收录总数的旧记录。
  for (const shop of complete) {
    if (!Number.isSafeInteger(shop.omitted) || shop.omitted < 0) continue; // 旧目录未记件数时不估算。
    countedOmissions += shop.omitted;
    const reasons = checkedOmissionReasons(shop.omissionReasons,shop.omitted); // 每店原因之和必须与该次完整读取的未收录数一致。
    if (!reasons) continue; // 缺少或无法核验的旧分布只计作待核对。
    verified += shop.omitted;
    for (const [code,count] of Object.entries(reasons)) totals.set(code,totals.get(code) + count);
  }
  const unknownTotal = unindexed === null && known && complete.some(shop => !Number.isSafeInteger(shop.omitted) || shop.omitted < 0); // 少数旧店连总数也没有时，只给已知下限。
  const pendingCount = Math.max(0,(unindexed ?? countedOmissions) - verified); // 只有能核实的剩余条数才显示为待核对。
  const report = byId("omission-report"); report.hidden = !known || !(verified || pendingCount || unknownTotal);
  if (report.hidden) { report.open = false; byId("omission-counts").replaceChildren(); byId("omission-note").textContent = ""; return; }
  const groups = [];
  function add(label, quantity) {
    const entry = node("div"); entry.append(node("dt",label),node("dd",quantity)); groups.push(entry); // 同一组读出原因与数量。
  }
  if (verified) for (const [code,count] of totals) add(labels[code],count + " 件"); // 尚无任何已核对原因时，只显示真实的待核对数。
  const pendingLabel = unknownTotal ? (pendingCount ? "至少 " + pendingCount + " 件" : "件数待核实") : pendingCount + " 件";
  add("待核对",pendingLabel); byId("omission-counts").replaceChildren(...groups);
  const notes = [];
  if (verified) notes.push("按已读商品的名称、分类和类型判断，每件只计一个原因。");
  if (unknownTotal) notes.push("部分旧目录缺少总数，以上仅计已知件数。");
  if (pendingCount && complete.some(shop => shop.scopeRefreshPending)) notes.push("点击“继续读取”按需补查；符合当前规则的商品会进入搜索。");
  else if (pendingCount) notes.push("这些条目的原因尚待核对。");
  byId("omission-note").textContent = notes.join(""); // 不从被排除的原文生成任何说明或入口。
}

function updateProgress(refreshDetails = false) {
  const suppliers = state.suppliers || []; // 汇总当前账号的实际进度。
  const complete = suppliers.filter(item => item.complete === true), finished = complete.length; // 商品数只汇总已核实整店，避免估算未读部分。
  const known = typeof state.catalogueKnown === "boolean" ? state.catalogueKnown : suppliers.length > 0; // 明确区别已核实的零商家与尚未全量更新。
  partial = state.busy || !known || state.directoryComplete === false || finished !== suppliers.length || suppliers.some(s => s.scopeRefreshPending); // 规则变化待补的商家仍可查原商品，目录尚未补全。
  const scope = partial ? "部分目录" : "已列货源商读取完毕"; // 不把一个商家的未读页当作没有商品。
  const counted = known && complete.every(s => Array.isArray(s.products) && Number.isSafeInteger(s.observed) &&
    Number.isSafeInteger(s.omitted) && s.omitted >= 0 && s.observed === s.products.length + s.omitted);
  const observed = counted ? complete.reduce((n,s) => n + s.observed,0) : null; // 历史目录若缺少原站行数，就不把索引量冒充原站总量。
  unindexed = observed !== null && observed >= catalog.size ? observed - catalog.size : null;
  const pendingCount = complete.filter(s => s.scopeRefreshPending).reduce((n,s) => n + (s.omitted || 0),0); // 只描述旧规则尚未收录过的条数，不承诺补读后全部会进入搜索。
  const coverage = [scope, `${finished}/${suppliers.length} 家已读完`, observed === null ? "已读官方商品总数待核实" : `已读官方商品 ${observed} 件`,
    `可搜索 ${catalog.size} 件`, unindexed === null ? "未纳入搜索数量待核实" : `未纳入搜索 ${unindexed} 件`];
  if (pendingCount) coverage.push(`其中 ${pendingCount} 件待复核收录范围或原因` + (state.busy ? "，补读后更新统计" : "，点“继续读取”按需补查"));
  if (complete.some(s => s.scopeRefreshPending)) coverage.push(state.busy ? "正在补读原表信息" : "部分原表信息待补读，点“继续读取”更新"); // 补读也可能只用于补齐对接明细，不等同于有商品漏收。
  byId("coverage").textContent = coverage.join(" · "); // 全局数字不随当前关键词或状态筛选变化。
  if (refreshDetails) drawOmissions(complete,known); // 仅目录实际变化时更新明细；纯进度消息不打断阅读或折叠状态。
  byId("progress").textContent = [...new Set([state.status, state.progress].filter(value => typeof value === "string" && value.trim()))].join(" · "); // 补充控制器报告的进度和跳过原因。
}

function selectRows() {
  const filters = settings.filters; // 本次仅按当前账号自己的条件检索。
  const query = fold(filters.query); // 支持全角、半角及大小写交叉输入。
  const words = filters.query.trim().split(/\s+/u).map(fold).filter(Boolean); // 支持分词输入并忽略多余空格。
  const selected = []; // 后续稳定排序保持同分商品的原目录顺序。
  hiddenMatches = 0; // 每次搜索或切换账号时重新计算，避免沿用旧提示。
  const merchantHits = []; // 昵称模式按一家一行处理；综合模式只补没有可见商品的已命中商家。
  const merchantOnly = filters.scope === "supplier"; // 切换至昵称名单时完全跳过商品检索和商品状态筛选。
  const searchMerchants = filters.scope !== "product"; // 明确选择仅搜商品时只匹配标题。
  if (searchMerchants && (query || filters.scope === "supplier")) {
    for (const shop of merchantIndex) {
      const mainScore = score(shop.primary, query, words); // 名单昵称和实际显示名均能找到所属商家。
      let weight = mainScore; // 使用最佳匹配决定同组商家的排列顺序。
      const aliases = []; // 若只命中别名，只展示实际匹配的联系方式显示名。
      for (const [normalized, text] of shop.aliases) {
        const aliasScore = score(normalized, query, words); // 复用整词、连续、多词及顺序隔字规则。
        if (query && Number.isFinite(aliasScore)) aliases.push(text); // 仅在搜索时展示实际命中的别名，浏览完整名单时保持紧凑。
        weight = Math.min(weight, aliasScore); // 任意一个别名命中，就能识别所属的已关联商家。
      }
      if (!Number.isFinite(weight)) continue; // 不命中的商家既不展示也不计入隐藏数。
      if (filters.merchant === "linked" && !linkedMerchants.has(shop.supplier.key)) {
        if (merchantOnly) hiddenMatches++; // 商家模式的隐藏数以家计，唯一影响名单的条件是合作筛选。
        continue;
      }
      merchantHits.push({ key: JSON.stringify([String(shop.supplier.key)]), supplier: shop.supplier, aliases, weight, shown: 0, filtered: 0 }); // 单元素商家键与双元素商品键永久区分。
    }
    merchantHits.sort((a, b) => a.weight - b.weight); // 精确昵称排在隔字模糊命中之前。
  }
  if (merchantOnly) {
    matches = merchantHits; merchantRowCount = matches.length; return; // 空词保留官方名单顺序；筛选条件只使用货源商合作状态。
  }
  const hitsByShop = new Map(merchantHits.map(hit => [hit.supplier.key, hit])); // 实际商品命中数按来源商家独立汇总。
  for (const row of catalog.values()) { // 所有页都参与检索，不受当前显示页限制。
    const titleScore = score(row.fields.name, query, words); // 商品及综合模式均保留原标题匹配顺序。
    const shopScore = searchMerchants ? Math.min(score(row.fields.supplier, query, words), score(row.fields.contactMerchant, query, words)) : Infinity; // 来源昵称和本行联系显示名均可命中。
    const weight = Math.min(titleScore * 2, shopScore * 2 + 1); // 优先更准确的匹配，准确度相同则商品名优先。
    if (!Number.isFinite(weight)) continue; // 标题不命中的商品不会误计入隐藏匹配数。
    const p = row.product; // 仅检查已纳入本账号可查目录的商品。
    const merchantAllowed = filters.merchant !== "linked" || linkedMerchants.has(row.supplier.key); // 商家级合作条件独立于某一商品的对接状态。
    const hit = hitsByShop.get(row.supplier.key); // 只有已经按昵称命中的商家才需要展开店级说明。
    const source = row.access === "title" ? {} : p; // 仅标题记录的三个业务状态始终未知，即使旧行残留了状态也不能当作有货。
    if (merchantAllowed && allows(source.available, filters.stock) && allows(source.listed, filters.listed) && allows(source.linked, filters.linked)) {
      selected.push({ row, weight }); // 可见结果仍遵守全部原有筛选。
      if (hit) hit.shown++; // 跨商品页累加，不受当前页页码影响。
    } else {
      if (hit) hit.filtered++; // 仅已收录且已匹配字段的商品能计入筛选隐藏数。
      hiddenMatches++; // 空关键词表示查看整个索引，仍可看出有多少商品被已保存的条件隐藏。
    }
  }
  if (query) selected.sort((a, b) => a.weight - b.weight); // 优先精确和连续匹配；空输入保留平台顺序。
  matches = orderByCost(selected.map(item => item.row), settings.costSort); // 全部筛选结果先排序再分页，同价保留上面的匹配顺序。
  const extraShops = merchantHits.filter(hit => !hit.shown); // 只有综合搜索有实际关键词且商家全表没有可见匹配商品时，才补一条商家行。
  matches.push(...extraShops); merchantRowCount = extraShops.length; // 保持原有商品顺序；同一商家至多补一次。
}

function button(label, cmd, row, cls) {
  const item = node("button", label, cls); // 每个操作清楚注明原功能。
  item.type = "button"; // 避免触发页面表单提交。
  item.dataset.rowCommand = cmd; // 让请求结束时能在原位置恢复每一行的同类按钮。
  item.disabled = officialBusy(); // 联系、对接、手动核对均占用同一个官方操作位。
  item.addEventListener("click", () => productCommand(cmd, row)); // 只派发本行已核实的商家和商品标识。
  return item; // 返回独立按钮。
}

function drawRow(row) {
  const p = row.product, tr = node("tr"); // 每件商品一行，原商品名称、成本和状态按实际可用范围展示。
  tr.dataset.key = row.key; // 商家、商品联合标识用于恢复附近行和键盘焦点。
  tr.dataset.resultKind = "product"; // 区分商品记录和综合搜索中补入的商家行。
  const shop = node("td");
  const name = raw(row.supplier.name) || "昵称未标明", canLocate = ["catalogue","metadata"].includes(row.access) && locatableShops.has(row.supplier.key);
  shop.append(canLocate ? locateButton(name,row.supplier,"name") : name); // 普通商品和只读明细的商家格可回名单；不把商家名变成店面链接。
  if (row.alias && fold(row.alias) !== fold(row.supplier.name)) {
    shop.append(node("span","显示名 · " + row.alias,"meta")); // 别名仍可搜索，保持本行只提供一个商家定位入口。
  }
  const title = node("td",null,"product"), label = raw(p.name) || "名称未标明";
  if (row.locateAllowed) {
    const control = button(label,"locateProduct",row,"locate-shop");
    control.title = "在官方已关联商品表中定位此行";
    title.append(control);
  } else title.append(label); // 记录没有官方来源时保留可查标题。
  tr.append(shop,title);
  if (row.access === "title") {
    tr.append(node("td","本地未采集","muted"),node("td","本地未采集","muted"),node("td","本地未采集","muted")); // 官方表格可能有值；这个收录层只保存标题，不能说成官方未填写。
  } else {
    const listing = raw(p.status) || (p.listed === true ? "已上架" : p.listed === false ? "已下架" : "上架未知");
    const stock = node("td",listing), inventory = raw(p.stock); // 沿用官方状态和库存实读值。
    const stockLabel = p.available === true ? "有货" : p.available === false ? "缺货" : "库存未知";
    stock.append(node("span",inventory && inventory !== stockLabel ? stockLabel + " · " + inventory : stockLabel,"meta"));
    const linked = p.linked === true ? "已对接" : p.linked === false ? "未对接" : "对接未知";
    const linkedCell = node("td",linked,p.linked === true ? "positive" : "muted"), linkedText = raw(p.linkedText); // 原表可能给出审核中等无法归为已对接或未对接的状态。
    if (typeof p.linked !== "boolean" && linkedText && !/^[-—–]+$/u.test(linkedText) && linkedText !== linked) linkedCell.append(node("span",linkedText,"meta"));
    if (p.linked === true && raw(p.linkedDetail)) linkedCell.append(node("span",raw(p.linkedDetail),"meta")); // 加价与销售价严格沿用原表中该行的只读文字。
    else if (p.linked === true && !Object.hasOwn(p,"linkedDetail")) linkedCell.append(node("span","对接明细待补读","meta")); // 旧缓存缺字段时不猜测官网是否提供。
    const cost = raw(p.cost); // 仍使用“我的成本价”本列，不用其他价格代填。
    tr.append(node("td",cost && !/^[-—–]+$/u.test(cost) ? cost : "原表未标明"),stock,linkedCell);
  }
  return tr; // 商品行仅显示五个检索字段，名称仍可定位原表。
}

function tableTop() {
  return view.getBoundingClientRect().top + view.querySelector("thead").getBoundingClientRect().height; // 粘性表头下沿为可见数据区起点。
}

function snapshot(target) {
  const top = tableTop(); // 使用真实行位置处理商品长名导致的不同高度。
  const displayed = [...body.rows]; // 只检查当前页的少量结果。
  const tr = target || displayed.find(item => item.getBoundingClientRect().bottom > top + 1); // 可指定点击行，默认记住第一条可见行。
  const key = tr?.dataset.key; // 商品标识比滚动像素更能耐受目录更新。
  const index = key ? matches.findIndex(row => row.key === key) : -1; // 同时记住其在完整结果中的顺序。
  return { key, next: matches[index + 1]?.key, prev: matches[index - 1]?.key, index, offset: tr ? tr.getBoundingClientRect().top - top : 0, top: view.scrollTop, left: view.scrollLeft }; // 原商品被移出时可定位相邻记录。
}

function save() {
  if (!storageKey || !settings || !state?.ready || !state.enabled) return; // 验证失效时不访问会话缓存。
  settings.page = page; // 保存当前结果页。
  settings.spot = snapshot(); // 记忆垂直和水平滚动及邻近行。
  const serialized = JSON.stringify(settings); // 只保存视图，启用状态和待执行的操作仍由当前工作台独立管理。
  try { sessionStorage.setItem(storageKey, serialized); } catch { /* 会话存储不可用时，本页在内存中继续工作。 */ }
  try { localStorage.setItem(storageKey, serialized); } catch { /* 本地副本不可用时仍可刷新当前工作台。 */ }
}

function queueSave() {
  clearTimeout(saveTimer); // 合并一次滚动中的多次事件。
  saveTimer = setTimeout(save, 150); // 停稳后立即记住准确位置。
}

function alignExpandedCatalog() {
  const slot = resultsSlot.getBoundingClientRect(); // 以占位框为准，窄窗口中也保持原表的横向位置。
  resultsPane.style.setProperty("--pane-left", `${slot.left}px`);
  resultsPane.style.setProperty("--pane-width", `${slot.width}px`);
}

function setExpandedCatalog(expand, animate = true) {
  const root = document.documentElement;
  if (expandedCatalog === expand && (animate || !catalogMotion)) return; // 避免重复切换。账号失效时可立即结束正在收起的动画。
  const paneState = () => ({rect:resultsPane.getBoundingClientRect(), shadow:getComputedStyle(resultsPane).boxShadow}); // 记录当前位置和阴影，即使正在反向切换。
  const before = paneState();
  const wasFixed = root.classList.contains("catalog-expanded");
  catalogMotion?.cancel();
  catalogMotion = null;
  expandedCatalog = expand;
  topReturnSteps = 0;
  lastUpWheelAt = -Infinity;
  if (expand && !wasFixed) {
    outerOffset = outerScroll.scrollTop; // 返回时露出此前的筛选区。
    const pagesHeight = resultsPane.querySelector(".pages").getBoundingClientRect().height;
    resultsSlot.style.setProperty("--pages-height", `${pagesHeight}px`); // 先记录正常分页高度，为原位置保留空间。
  }
  const restore = () => {
    returnToFilters.hidden = true;
    root.classList.remove("catalog-expanded");
    outerScroll.scrollTop = outerOffset;
    previousOuter = outerScroll.scrollTop; // 布局恢复产生的滚动不触发再次展开。
  };
  if (!expand) restore(); // 实测此时的原位，窗口尺寸变化后仍能正确返回。
  if (expand) {
    returnToFilters.hidden = false;
    alignExpandedCatalog(); // 固定前先设好宽度，避免窄窗口的横向滚动被重置。
    root.classList.add("catalog-expanded");
    if (document.activeElement !== document.body && !resultsPane.contains(document.activeElement)) view.focus({preventScroll:true}); // 避免键盘焦点留在被覆盖的筛选区。
  }
  const after = paneState();
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!animate || reduceMotion || !before.rect.height || !after.rect.height) return;
  if (!expand) {
    alignExpandedCatalog();
    root.classList.add("catalog-expanded"); // 收起动画期间仍保持面板独立，结束后回到正常文档流。
    returnToFilters.hidden = false; // 保持分页的起始布局，直到表头回到原位。
  }
  const viewportBottom = root.clientHeight;
  const frame = ({rect, shadow}) => ({top:`${rect.top}px`, bottom:`${viewportBottom - rect.bottom}px`, boxShadow:shadow}); // 让边缘与阴影一起过渡，文字保持原大小。
  const motion = resultsPane.animate([frame(before), frame(after)], {duration:300, easing:"cubic-bezier(.25, .1, .25, 1)", fill:"both"});
  catalogMotion = motion;
  motion.onfinish = () => {
    if (catalogMotion !== motion) return; // 更早的动画不能收起新展开的列表。
    catalogMotion = null;
    if (!expandedCatalog) restore();
    motion.cancel(); // 先让文档接管末帧的位置，再清掉动画，避免收尾闪回顶部。
  };
}

function outerAtEnd() {
  return outerScroll.scrollHeight - outerScroll.clientHeight - outerScroll.scrollTop <= edgeTolerance;
}

function canExpandCatalog() {
  return !byId("workspace").hidden && body.rows.length > 0 && view.scrollHeight - view.clientHeight > edgeTolerance;
}

function findSpot(spot) {
  if (!spot || !matches.length) return null; // 空结果没有可锚定的行。
  for (const key of [spot.key, spot.next, spot.prev].filter(Boolean)) { // 优先原商品，其次下一条和上一条。
    const index = matches.findIndex(item => item.key === key); // 在新结果顺序中查找真实行。
    if (index >= 0) return { index, key }; // 即使跨页也能回到同一位置。
  }
  if (!Number.isInteger(spot.index) || spot.index < 0) return null; // 没有可靠的历史顺位时沿用页码。
  const index = Math.min(spot.index, matches.length - 1); // 列表缩短时选择最接近的有效序号。
  return { index, key: matches[index].key }; // 无共同邻居时仍保留大致位置。
}

function merchantDetail({ supplier, shown, filtered }) {
  if (!supplier.complete) return "本店商品尚未读完"; // 不能从读取中的空数组推断无货或未收录。
  const { observed, omitted, products } = supplier; // 单店整页采集的数字独立于本次关键词。
  const kept = Array.isArray(products) ? products.length : null; // 缺少明细数组时也不能假设已读到零件。
  const counted = kept !== null && Number.isSafeInteger(observed) && Number.isSafeInteger(omitted) && omitted >= 0 && observed === kept + omitted; // 三项相符才能使用全店总计。
  if (counted && observed === 0) return "已读完整店，商品页显示 0 件"; // 只有经核实的空商品页才给出真实零值。
  const notes = []; // 待解释的全店覆盖情况与按关键词匹配的结果分开表述。
  if (supplier.scopeRefreshPending) notes.push("等待按新收录规则补读，当前显示此前已核实的明细"); // 旧规则遗漏的商品还不能判作当前范围外。
  else if (counted && omitted > 0) notes.push(kept ? `全店读到 ${observed} 件，收录 ${kept} 件，另 ${omitted} 件未收录` : `全店读到 ${observed} 件，均未收录明细`); // 不披露未收录项的任何明细。
  else if (!counted && !shown && !filtered) notes.push("本店的全店计数未核实，可全量更新"); // 旧缓存没有完整数字时不反推未收录数或商品总数。
  if (filtered) notes.push(`有 ${filtered} 件匹配商品被当前筛选隐藏`); // 只报告本商家实际命中关键词的已收录商品。
  else if (kept > 0 && !shown) notes.push("已收录商品中没有匹配明细"); // 可命中商家的联系昵称，即使已收录的商品行均未命中。
  return notes.join("。"); // 正常、完整且没有隐藏商品时不增加提示。
}

function drawMerchantRow(hit) {
  const {supplier, aliases} = hit, tr = node("tr"), name = node("td",null,"merchant-name"); // 名单和综合结果都在同一张表内渲染。
  tr.dataset.key = hit.key; tr.dataset.resultKind = "merchant"; tr.dataset.supplierKey = supplier.key; // 即使显示名相同，也能各自分页、记住位置和精确定位。
  const label = raw(supplier.name) || "昵称未标明"; // 一个昵称对应一个已核实的名单行。
  name.append(locatableShops.has(supplier.key) ? locateButton(label,supplier,"merchant") : node("strong",label)); // 昵称本身直接定位，不再并列重复按钮。
  if (aliases.length) name.append(node("span","显示名 · " + aliases.join("、"),"meta")); // 别名只说明命中原因，不另建一行。
  tr.append(name);
  if (settings.filters.scope !== "supplier") {
    const detail = node("td",merchantDetail(hit) || "已匹配商家昵称，当前没有可显示的匹配商品。","muted merchant-detail"); // 综合模式解释为何此处只显示商家。
    detail.colSpan = 4; tr.append(detail); // 与五列表头对齐，不补造价格、库存或业务操作。
  }
  return tr;
}

function draw(spot = null, highlight = false) {
  const mode = settings.costSort; // 表头始终与本次完整结果的排序方向一致。
  byId("cost-heading").setAttribute("aria-sort", mode); // 标记当前方向，也控制箭头样式。
  costButton.title = costModes[mode].hint; // 鼠标悬停时说明当前顺序及下次操作。
  costButton.setAttribute("aria-label", "我的成本价，" + costButton.title); // 无需辨认箭头也能知道下一次切换的效果。
  const anchor = findSpot(spot); // 在重新分页前定位应恢复的结果。
  const pages = Math.max(1, Math.ceil(matches.length / batchSize)); // 空结果的按钮仍然有确定的禁用状态。
  if (anchor) page = Math.floor(anchor.index / batchSize) + 1; // 处理更新后结果跨页的情况。
  page = Math.min(Math.max(1, page), pages); // 目录缩短时不会停在不存在的一页。
  const offset = (page - 1) * batchSize; // 计算当前页起始结果位置。
  const elements = matches.slice(offset, offset + batchSize).map(row => row.product ? drawRow(row) : drawMerchantRow(row)); // 商品和商家共用每页 35 行的窗口。
  body.replaceChildren(...elements); // 避免隐藏行仍响应操作。
  describeResults(); // 数据或筛选发生变化时，按真实可见结果刷新文字。
  const unit = settings.filters.scope === "supplier" ? "家" : merchantRowCount ? "条" : "件"; // 混排使用条数，商家名单和纯商品目录各用自己的单位。
  byId("range").textContent = matches.length ? `第 ${offset + 1}–${Math.min(offset + batchSize, matches.length)} ${unit}` : "0 " + unit;
  byId("page").textContent = `${page} / ${pages} 页`; // 结果分页独立于商家原始商品页。
  byId("prev").disabled = page <= 1; byId("next").disabled = page >= pages; // 只开放有目标的翻页方向。
  view.scrollTop = spot?.top || 0; view.scrollLeft = spot?.left || 0; // 先恢复原有像素位置。
  const target = anchor && elements.find(tr => tr.dataset.key === anchor.key); // 再核对实际行，处理换行和排序变化。
  if (target) {
    view.scrollTop += target.getBoundingClientRect().top - tableTop() - (spot.offset || 0); // 用相对位置微调到历史视口。
    if (highlight) target.classList.add("picked"); // 用户明确返回位置时突出定位结果。
  }
  if (!elements.length && expandedCatalog) setExpandedCatalog(false, false); // 空结果回到筛选区。
  topReturnSteps = 0; // 新结果页从零开始计数，程序引起的回顶不算滚轮输入。
  lastBar(); // 同步显示上一笔操作现在的实际情况。
}

function describeResults() {
  const {scope, query} = settings.filters, searching = Boolean(fold(query)), goods = matches.length - merchantRowCount;
  const merchantOnly = scope === "supplier", empty = byId("empty"); // 无结果提示只针对当前搜索范围。
  byId("merchant-legacy").hidden = !(legacyMerchants && searching && scope !== "product"); // 昵称搜索找不到旧别名时提供补读途径。
  byId("reveal-matches").hidden = hiddenMatches === 0; // 唯有清除状态筛选能带回已知结果时才显示按钮。
  empty.hidden = !!matches.length; // 有可见结果时收起提示。
  if (merchantOnly) {
    const count = searching ? `${merchantRowCount} 家匹配` : `共 ${merchantRowCount} 家货源商`;
    byId("matches").textContent = count + (hiddenMatches ? ` · 合作筛选隐藏了 ${hiddenMatches} 家` : "") + (state.directoryComplete === false ? " · 当前已读名单" : ""); // 名单已读完时不因商品仍在读取而把该名单误报为不完整。
    empty.textContent = hiddenMatches ? "当前合作筛选隐藏了匹配商家，点击“查看这些结果”可查看全部。" :
      !merchantIndex.length ? (state.directoryComplete === true || state.catalogueKnown && state.directoryComplete !== false ? "已关联名单中没有货源商。" : "尚未读到商家名单。") : "当前名单中没有匹配的商家昵称。";
    return; // 商品专用价格、库存、对接状态和商品说明均不进入昵称名单。
  }
  const count = hiddenMatches ? `显示 ${goods} 件 · 当前筛选隐藏了 ${hiddenMatches} 件匹配商品` :
    searching ? `${goods} 件匹配` : `显示全部 ${goods} 件已收录商品`; // 商家占位不能膨胀可搜索商品数量。
  const shops = merchantRowCount ? ` · 另有 ${merchantRowCount} 家匹配商家` : "";
  byId("matches").textContent = count + shops + (partial ? " · 仅计已读内容" : ""); // 目录更新时可见商品和额外商家分别计数。
  if (hiddenMatches) empty.textContent = "点击“查看这些结果”即可保留关键词，查看所有状态的匹配商品。"; // 有商品命中时明确下一步，无需重输商品名。
  else if (!catalog.size) empty.textContent = unindexed > 0 ? "已读官方商品中暂时没有纳入搜索的标题。" + (partial ? "可继续补读当前目录。" : "") :
    partial ? "当前尚无可搜索商品，请读取或继续更新目录。" : "已读取的货源商没有可搜索商品。";
  else if (fold(settings.filters.query)) empty.textContent = `已收录目录内没有匹配这个关键词的${scopeNames[settings.filters.scope]}。${unindexed > 0 ? "未纳入搜索的条目不参与匹配。" : ""}${partial ? "仍有待补读内容。" : ""}`; // 没有关键词命中与命中被筛选隐藏分别反馈。
  else empty.textContent = `当前条件未找到商品。${partial ? "目录尚有未读取内容。" : "可调整库存、上架或对接状态。"}`; // 未输入关键词时保留常规筛选提示。
}

function lastBar() {
  const last = settings?.last; // 仅从当前账号的会话恢复历史操作。
  byId("last").hidden = !last || settings.filters.scope === "supplier"; // 商家名单不混入上次商品操作，切回商品检索时原样恢复。
  if (!last) return; // 尚未从任何商品进入官方页。
  const row = catalog.get(last.spot?.key), product = row?.product; // 使用最新索引核实可读状态。
  const info = row?.access === "catalogue" && product?.linked === true ? " · 已对接" : ""; // 仅确认普通商品的实际对接状态，旧的仅标题字段不出现在历史栏。
  byId("last-name").textContent = product ? `上次操作：${raw(product.name)}${info}` : "上次操作的商品已不在当前目录。"; // 仅显示当前可查目录的原名，避免重新展示已移出范围的旧记录。
  byId("recheck").disabled = row?.access !== "catalogue" || !row.itemURL || officialBusy(); // 可只读地打开原页并不授予回写对接状态权限。
  byId("back-row").disabled = !catalog.size; // 尚无可用目录时无法定位邻近结果。
}

function setControls() {
  const locked = officialBusy();
  for (const item of document.querySelectorAll("#rows button[data-row-command],button[data-locate-shop]")) {
    if (item.disabled !== locked) item.disabled = locked; // 定位与对接共用业务锁，纯进度推送不改既有按钮状态。
  }
  const enabled = !!state?.enabled; // 当前授权来自控制器。
  const ready = enabled && !!state?.ready && !!storageKey; // 控制所有可能展示缓存数据的入口。
  byId("notes-open-header").hidden = ready; // 未绑定时仍可打开便签，绑定后入口显示在筛选区。
  const busy = !!state?.busy; // 反映真实读取状态。
  byId("returnToSource").disabled = !execute || pending.has("returnToSource"); // 即使未绑定账号，也可以返回发起本次打开的商家页。
  const enable = byId("enable"); // 未绑定时保留一键进入入口。
  enable.hidden = ready || (enabled && busy); enable.textContent = state?.humanPaused ? (state.resumeAfterHuman ? "验证后继续" : "验证后绑定") : enabled ? "重新绑定" : "启用并绑定"; // 已绑定与首次无法核实账号分别给出合适入口。
  enable.disabled = !state || pending.has("enable"); // 防止重复启动绑定。
  for (const cmd of ["start", "resume", "stop", "disable"]) byId(cmd).disabled = pending.has(cmd); // 各命令只限制自身重复提交。
  byId("start").hidden = !ready || busy; // 忙碌时显示停止按钮代替重复开始。
  const unfinished = state.humanPaused || (state.suppliers || []).some(s => !s.complete || s.scopeRefreshPending) || (state.catalogueKnown && state.directoryComplete === false);
  byId("resume").hidden = !ready || busy || !unfinished; // 首次未能确认第 1 页、或仅缺名单页时，也能补读。
  byId("stop").hidden = !enabled || !busy; // 停止操作也适用于正在验证或枚举的读取任务。
  byId("disable").hidden = !enabled; // 已停用无需重复停用。
  byId("workspace").hidden = !ready; byId("gate").hidden = ready; // 验证与资料显示互斥。
  byId("account").hidden = !ready; // 账号切换前不显示旧身份。
  byId("account").textContent = ready ? `当前账号 · ${accountInfo(state.account).label}` : ""; // 验证后才展示当前账号。
  if (!ready && state) {
    byId("gate-title").textContent = enabled ? "等待绑定当前账号" : "启用商品快查"; // 提示此刻能进行的操作。
    byId("gate-body").textContent = enabled ? (typeof state.status === "string" && state.status ? state.status : "请在链动小铺打开已关联货源商页面。") : "打开已登录的链动小铺后，点击“启用并绑定”。"; // 不展示先前账号的目录计数。
  }
}

function changed(next) {
  byId("retry-load").hidden = true; // 已经重新连上控制器时收起恢复按钮。
  const account = accountInfo(next.account); // 主动验证后才会形成可用账号键。
  const key = next.enabled && next.ready && account.key ? "quick-products:view:" + account.key : ""; // 不同账号隔离会话筛选与位置。
  const same = !!key && key === storageKey; // 相同账号的小更新保留当前结果位置。
  if (same && Number.isSafeInteger(next.catalogueRevision) && next.catalogueRevision === state?.catalogueRevision) {
    const wasPartial = partial; state = next; updateProgress(); // 同一批商品的纯状态更新不碰索引、滚动区和正在输入的搜索框。
    if (wasPartial !== partial) describeResults(); // 改变“部分目录”状态时只换相关文字。
    setControls(); lastBar(); return; // 按钮节点原样保留，键盘仍可接着操作。
  }
  const focused = same && body.contains(document.activeElement) ? document.activeElement.closest("button[data-row-command],button[data-locate-shop],a[data-source-link]") : null;
  const focusedRow = focused?.closest("tr"); // 有键盘焦点时按这行的实际高度和偏移定位，能跨结果页找回。
  const atSortedStart = same && settings.costSort !== "none" && settings.filters.scope !== "supplier" && !focusedRow && page === 1 && view.scrollTop <= edgeTolerance; // 仍在排序首行时，让新读到的首位商品及时出现。
  const previousSpot = atSortedStart ? { left: view.scrollLeft } : same ? snapshot(focusedRow) : null; // 其他位置仍以可见行或键盘焦点为锚点。
  if (!same && storageKey) { save(); showError(""); } // 退出或切换时记住旧视图，并清除可能提及上个账号商品的错误。
  if (!same) clearTimeout(saveTimer); // 保留同账号尚未写入的滚动变更。
  state = next; storageKey = key; // 切换到控制器核实过的新状态。
  if (!key) {
    setExpandedCatalog(false, false); // 账号切换或解绑时关闭展开视图。
    catalog.clear(); locatableShops.clear(); unindexed = null; linkedMerchants.clear(); matches = []; hiddenMatches = 0; settings = null; body.replaceChildren(); // 立即清除前一账号的可见内容、导航和内存索引。
    merchantIndex = []; merchantRowCount = 0; legacyMerchants = false; // 释放旧账号的所有联系显示名、名单行和计数。
    byId("merchant-legacy").hidden = true; // 未验证时不显示旧账号的目录提示。
    byId("omission-report").hidden = true; byId("omission-report").open = false; byId("omission-counts").replaceChildren(); byId("omission-note").textContent = ""; // 清除旧账号的匿名报表。
    byId("reveal-matches").hidden = true; byId("matches").textContent = ""; // 未绑定状态不保留旧账号的匹配数。
    byId("last-name").textContent = ""; byId("coverage").textContent = ""; byId("progress").textContent = ""; // 未验证时不残留账号统计及上次商品名。
    setControls(); return; // 停在绑定状态。
  }
  if (!same) {
    byId("omission-report").open = false; // 新账号从收起状态显示自己的原因汇总。
    settings = readSettings(key); page = settings.page; // 只恢复经过验证的同账号会话。
    syncInputs(settings.filters); // 输入框与实际筛选条件保持一致。
  }
  rebuild(); selectRows(); updateProgress(true); setControls(); // 确有目录变化时同时更新索引、筛选与匿名原因。
  draw(previousSpot || settings.spot); // 当原结果被对接或移出筛选时回到它附近。
  if (focused) {
    const replacement = [...body.rows].find(tr => tr.dataset.key === focusedRow.dataset.key); // 只恢复同一商家、同一商品、同一操作。
    const selector = focused.dataset.sourceLink ? `a[data-source-link="${focused.dataset.sourceLink}"]` :
      focused.dataset.locateRole ? `button[data-locate-role="${focused.dataset.locateRole}"]:not(:disabled)` : `button[data-row-command="${focused.dataset.rowCommand}"]:not(:disabled)`;
    replacement?.querySelector(selector)?.focus({preventScroll:true});
  }
}

function showError(value) {
  if (value && expandedCatalog) setExpandedCatalog(false, false); // 让原工作台的错误提示显示在表格外层。
  byId("error").hidden = !value; // 没有错误时不占据操作空间。
  byId("error").textContent = value || ""; // 错误文本不作为网页内容执行。
}

async function command(cmd, payload = {}, candidate = null) {
  const official = ["dock","recheck","locateShop","locateProduct"].includes(cmd), lock = official ? "official" : cmd;
  if (pending.has(lock) || (official && officialBusy())) return; // 各种官方操作不能相互抢占，只允许一个候选位置等待成功确认。
  const before = storageKey, viewAtStart = settings; // 即使先停用后重新绑定相同账号，新的视图也不接收旧回执。
  showError(""); pending.add(lock); setControls(); if (official) lastBar(); // 即刻同步行按钮和手动核对入口。
  try {
    const result = await execute(cmd, payload); // 参数只包含控制器定义的命令和该行标识。
    if (result?.ok === false) throw new Error(result.error || "操作未完成，请重试。"); // 适配显式失败返回。
    if (candidate && settings === viewAtStart && storageKey === before) {
      settings.last = candidate; save(); // 官方弹窗确实打开后，才记为上次操作。保存点击瞬间的筛选和原行坐标。
    }
  } catch (error) {
    if ((before === storageKey && (!official || settings === viewAtStart)) || cmd === "enable") showError(error?.message || String(error)); // 失败原样保留上次成功操作。
  } finally {
    pending.delete(lock); setControls(); // 所有官方动作共享的本页锁在最后释放。
    if (settings) lastBar(); // 恢复可能刚刚完成的核对按钮。
  }
}

function productCommand(cmd, row) {
  if (officialBusy()) return; // 联系或对接未结束时，其他行和其他官方动作都不能接管位置。
  const current = catalog.get(row.key); // 使用最新目录再次核对按钮绑定的商品。
  if (!settings || !current) return;
  if (cmd === "locateProduct") {
    if (!current.locateAllowed) return;
    save(); void command(cmd,{supplierKey:current.supplier.key,id:current.product.id}); return; // 查阅定位保留现有操作历史，不触发对接。
  }
  if (current.access !== "catalogue" || !current.itemURL) return; // 已降为只读的行不能因旧按钮触发办理。
  const tr = [...body.rows].find(item => item.dataset.key === row.key); // 记录点击瞬间的准确行位置。
  const candidate = { name: raw(current.product.name), filters: { ...settings.filters }, costSort: settings.costSort, spot: snapshot(tr) }; // 记录当前排序，便于按原顺序找回此行。
  save(); // 单独保留当前浏览进度，打开官方页失败时上次操作仍然可用。
  void command(cmd, { supplierKey: current.supplier.key, id: current.product.id }, candidate);
}

for (const cmd of ["enable", "disable", "start", "resume", "stop", "returnToSource"]) {
  byId(cmd).addEventListener("click", () => { save(); void command(cmd); }); // 操作前保存列表位置，变更后由控制器推送。
}
for (const field of Object.keys(defaultFilters)) {
  byId(field).addEventListener(field === "query" ? "input" : "change", () => { // 实时模糊匹配或重新应用选项。
    if (!settings) return; // 拒绝未绑定时的程序化输入。
    settings.filters[field] = byId(field).value; // 本次只改变用户操作的那一项。
    if (field === "scope") syncInputs(settings.filters); // 跟随字段切换改变准确的搜索说明。
    page = 1; selectRows(); draw(); save(); // 新条件从第一页开始并记忆。
  });
}
costButton.addEventListener("click", () => { // 原生按钮同时支持鼠标、触屏和键盘。
  if (!settings || settings.filters.scope === "supplier") return; // 商家名单始终按原来的昵称匹配顺序排列。
  settings.costSort = costModes[settings.costSort].next; // 依次切换升序、降序和默认顺序。
  page = 1; selectRows(); draw({ left: view.scrollLeft }); save(); // 回到第一页顶部，窄屏保留成本列的横向位置。
});
byId("reset").addEventListener("click", () => { // 用户可直接回到日常找货条件。
  settings.costSort = "none"; // 同时恢复默认相关度及平台目录顺序。
  settings.filters = { ...defaultFilters }; syncInputs(settings.filters); // 保留独立默认副本。
  page = 1; selectRows(); draw(); save(); // 立即更新并保存。
});
byId("reveal-matches").addEventListener("click", () => { // 一次展开关键词命中的所有已收录商品。
  if (!settings || !hiddenMatches) return; // 目录已切换或已无隐藏匹配时不更改条件。
  if (settings.filters.scope === "supplier") settings.filters.merchant = "all"; // 昵称名单只放宽商家条件，原商品筛选必须保留。
  else Object.assign(settings.filters, { stock: "all", listed: "all", linked: "all", merchant: "all" }); // 商品搜索放宽状态与商家筛选，保留关键词。
  syncInputs(settings.filters); // 让下拉框立即反映实际筛选条件。
  page = 1; selectRows(); draw(); save(); // 从首个匹配开始显示，并为再次打开当前账号工作台保存。
  byId("query").focus({ preventScroll: true }); // 按钮收起后把键盘焦点移回仍保有关键词的搜索框。
});
for (const [name, delta] of [["prev", -1], ["next", 1]]) {
  byId(name).addEventListener("click", () => { page += delta; draw(); save(); }); // 结果翻页无需重新读取官方目录。
}
byId("back-row").addEventListener("click", () => { // 即使用户改过筛选，也可回到那次操作的附近。
  const last = settings?.last; if (!last) return; // 仅处理当前账号已有的操作历史。
  settings.costSort = validCostMode(last.costSort); // 旧的历史记录没有排序字段，仍使用原来的顺序。
  settings.filters = { ...defaultFilters, ...last.filters }; syncInputs(settings.filters); // 恢复进入官方页前的查询。
  selectRows(); draw(last.spot, true); save(); // 已对接移出结果时选择相邻商品并标亮。
});
byId("recheck").addEventListener("click", () => { // 重新读取官方对接状态，而不推定跳转就已成功。
  const row = catalog.get(settings?.last?.spot?.key); if (row?.access !== "catalogue" || !row.itemURL) return; // 旧操作历史不能为目前的只读商品重新核对或回填对接状态。
  save(); void command("recheck", { supplierKey: row.supplier.key, id: row.product.id }); // 结果由状态推送回写。
});
view.addEventListener("scroll", () => {
  queueSave(); // 表格滚动后保留精确位置。
  if (view.scrollTop > edgeTolerance) topReturnSteps = 0; // 拖动或键盘离开顶端也清零。
}, {passive:true});
window.addEventListener("scroll", () => {
  const top = outerScroll.scrollTop;
  const down = top > previousOuter;
  previousOuter = top;
  if (!expandedCatalog && !catalogMotion && down && outerAtEnd() && canExpandCatalog()) setExpandedCatalog(true);
}, {passive:true}); // 外层向下滚到底时，表头和列表一起展开。
window.addEventListener("wheel", event => {
  if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return; // 保留浏览器缩放和表格横向滚动。
  if (expandedCatalog) {
    if (!view.contains(event.target)) return;
    if (event.deltaY > 0) {
      topReturnSteps = 0; // 从顶端往下翻，取消已有的向上计数。
      lastUpWheelAt = -Infinity;
      return;
    }
    const separated = event.timeStamp - lastUpWheelAt >= topReturnWheelGap;
    lastUpWheelAt = event.timeStamp; // 到顶前也记录，避免同一段上滑的后续事件被认作新输入。
    if (catalogMotion || !separated || view.scrollTop > edgeTolerance) return;
    if (++topReturnSteps === 3) requestAnimationFrame(() => {
      if (expandedCatalog && topReturnSteps >= 3) setExpandedCatalog(false); // 先结束本次内层滚轮，再收起，避免立即带动外层。
    });
  } else if (!catalogMotion && event.deltaY > 0 && outerAtEnd() && canExpandCatalog() &&
      (!view.contains(event.target) || view.scrollHeight - view.clientHeight - view.scrollTop <= edgeTolerance)) {
    setExpandedCatalog(true); // 外层没有可滚距离时，向下越过列表边缘也能展开。
  }
}, {passive:true});
returnToFilters.addEventListener("click", () => {
  const query = byId("query");
  setExpandedCatalog(false);
  query.focus({preventScroll:true}); // 让键盘用户回到筛选输入框。
  const revealQuery = () => query.scrollIntoView({block:"nearest"}); // 窄窗口需等动画恢复外层滚动，再露出筛选框。
  if (catalogMotion) catalogMotion.addEventListener("finish", revealQuery, {once:true});
  else revealQuery();
});
window.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !expandedCatalog) return;
  event.preventDefault();
  returnToFilters.click(); // 用同一个入口结束表格展开。
});
document.addEventListener("focusin", event => {
  if (expandedCatalog && !resultsPane.contains(event.target)) setExpandedCatalog(false, false); // Tab 移回筛选区时露出当前焦点。
});
window.addEventListener("resize", () => {
  if (catalogMotion) catalogMotion.finish(); // 用新窗口尺寸直接落到目标状态。
  if (expandedCatalog) alignExpandedCatalog();
});
for (const id of ["notes-open", "notes-open-header"]) byId(id).addEventListener("click", () => { // 两个入口都打开同一个独立的便签工作区。
  const notesWindow = window.open("", "linked-goods-notes", "popup,width=1200,height=820,resizable=yes,scrollbars=yes"); // 查找已打开的同名窗口，空地址不会重载正在编辑的内容。
  if (!notesWindow) { showError("未能打开备注窗口，请检查浏览器是否阻止弹出窗口。"); return; } // 弹窗被拦截时给出明确提示。
  try { // 只能读写属于本扩展的窗口，避免误操作其他来源。
    const expected = new URL("notes.html", location.href); // 将目标限定在本扩展便签页。
    if (notesWindow.location.href === "about:blank") notesWindow.location.href = expected.href; // 新窗口首次导航到本地页面。
    else if (notesWindow.location.href !== expected.href) { showError("已有同名窗口未显示备注页面，请关闭该窗口后重试。"); return; } // 不替换已打开的其他页面。
    notesWindow.focus(); // 已打开时只切换焦点，不触发未保存内容的离开确认。
  } catch { showError("无法访问已打开的同名窗口，请关闭该窗口后重试。"); } // 跨来源窗口不可访问时不导航或覆盖。
});
window.addEventListener("pagehide", save); // 关闭或刷新扩展页时保存最后一刻的视图。
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); }); // 打开官方标签页时同步保存。
byId("retry-load").addEventListener("click", () => location.reload()); // 使用常规页面刷新重试当前本地工作台。
try {
  const [controller,cache] = await Promise.all([import("./controller.js"),import("./cache.js")]); // 加载内部模块并捕获依赖错误；存储只在账号核验后读取。
  checkedOmissionReasons = cache.checkedOmissionReasons; // 界面与写入端使用同一匿名计数校验。
  shopNavigation = controller.shopNavigation; officialRecordURL = controller.officialRecordURL; // 展示和执行共用相同的路径与商家判定。
  execute = controller.execute; // 连接成功后才启用真实页面操作。
  await controller.init(changed); // 核实当前绑定及采集状态。
} catch (error) {
  byId("gate-title").textContent = "工作台连接未完成"; // 静态页面仍然显示明确状态。
  byId("gate-body").textContent = "可返回商家页确认登录，或重新载入工作台。"; // 告知当前可用的恢复动作。
  byId("retry-load").hidden = false; // 让用户直接重试。
  showError(error?.message || String(error)); // 反馈实际载入或绑定失败的原因。
}
