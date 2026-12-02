import "./scope.js"; // 读旧目录和写新商品时使用与网页适配器一致的范围规则。
// 将每家商家的完整商品页作为一个事务保存在本机，停止后可以继续读取剩余商家。
let connection;
function database() {
  if (connection) return connection; // 同一工作台复用数据库连接。
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open("linked-goods-desk", 1); // 数据属于第二个扩展，按已核实账号隔离。
    request.onupgradeneeded = () => request.result.createObjectStore("records", { keyPath: ["account", "key"] }); // 空键是目录，其余键是店铺路径。
    request.onsuccess = () => resolve(request.result); // 打开已有数据库或完成首次建表。
    request.onerror = () => { connection = null; reject(request.error); }; // 浏览器拒绝存储时允许下一次重试。
  });
  return connection;
}
const range = account => IDBKeyRange.bound([account, ""], [account, "\uffff"]); // 只扫描当前账号的记录。
const CACHE_MAX_BYTES = 1024 * 1024 * 1024, CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 目录按一周和 1 GiB 的逻辑数据上限管理。
const ledgerKey = ["\u0000", "\u0000"], encoder = new TextEncoder(); // 单独的账本不会落在任何账号的键范围内。
const txFailures = new WeakMap(); // 保存主动中止事务时的可读原因。
const bytes = value => value == null ? 0 : encoder.encode(JSON.stringify(value)).byteLength; // 序列化字节是逻辑估算，不能代表浏览器磁盘文件大小。
let ledgerReady; // 一个页面仅在首次访问时迁移旧缓存账本。
async function ensureLedger() {
  if (ledgerReady) return ledgerReady;
  ledgerReady = (async () => {
    const db = await database(), tx = db.transaction("records", "readwrite"), store = tx.objectStore("records"), finished = done(tx);
    const check = store.get(ledgerKey);
    check.onsuccess = () => {
      if (check.result?.format === 1) return; // 已初始化的账本由所有读写事务共同维护。
      const accounts = Object.create(null), request = store.openCursor(); // 迁移只扫描一次，逐条计算，避免把整库装入内存。
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { store.put({account:ledgerKey[0], key:ledgerKey[1], format:1, accounts}); return; }
        const row = cursor.value;
        if (row.account !== ledgerKey[0]) {
          const entry = accounts[row.account] ||= {size:0, updated:0};
          entry.size += bytes(row); // 同账号所有商家记录合计。
          if (row.key === "") entry.updated = Number.isFinite(row.started) && row.started > 0 ? row.started : Date.now(); // 旧目录有建立时间则使用；无法核实时从迁移时起算。
        }
        cursor.continue();
      };
    };
    await finished;
  })().catch(error => { ledgerReady = null; throw error; });
  return ledgerReady;
}
function totalBytes(ledger) { return Object.values(ledger.accounts).reduce((sum, item) => sum + item.size, 0); } // 汇总全部账号的逻辑数据。
async function growthHint(account,key,next) {
  await ensureLedger(); // 读取旧记录后只估算增量，避免覆盖时重复计入整份记录。
  const db=await database(), store=db.transaction("records").objectStore("records"), req=store.get([account,key]), ledgerReq=store.get(ledgerKey);
  const [old,ledger]=await Promise.all([req,ledgerReq].map(item=>new Promise((resolve,reject)=>{item.onsuccess=()=>resolve(item.result);item.onerror=()=>reject(item.error);}))); // 估算前同时核对该账号已有总量。
  const delta=bytes(next)-bytes(old);
  if ((ledger.accounts[account]?.size || 0)+delta > CACHE_MAX_BYTES) throw new Error("当前账号的本地目录超过 1 GiB 上限，无法完整保存。"); // 单账号已超限时，清理其他账号也无法腾出足够空间。
  return Math.max(0,delta); // 并发变化时由写入事务的最终容量核查兜底。
}
async function resetHint(account,next) {
  await ensureLedger(); // 全量更新先核对本账号旧目录的整体大小。
  const db=await database(), req=db.transaction("records").objectStore("records").get(ledgerKey);
  const ledger=await new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  if (bytes(next)>CACHE_MAX_BYTES) throw new Error("当前账号的本地目录超过 1 GiB 上限，无法完整保存。"); // 过大的单个目录不应先清除其他账号。
  return Math.max(0,bytes(next)-(ledger.accounts[account]?.size || 0)); // 替换整份目录只预留可能增加的字节。
}
async function directoryHint(account,run,shops,directory) {
  await ensureLedger(); // 先核对目录头，避免无效请求触发容量清理。
  const db=await database(), store=db.transaction("records").objectStore("records"), req=store.get([account,""]), ledgerReq=store.get(ledgerKey);
  const [old,ledger]=await Promise.all([req,ledgerReq].map(item=>new Promise((resolve,reject)=>{item.onsuccess=()=>resolve(item.result);item.onerror=()=>reject(item.error);}))); // 同时核对账户的全部缓存大小。
  if (!old || old.run !== run) return 0; // 无效代次由真正的写事务拒绝。
  const next={...old,shops:[...old.shops,...shops],directory}; // 名单页只增加实际新增的记录。
  const delta=bytes(next)-bytes(old); if ((ledger.accounts[account]?.size || 0)+delta>CACHE_MAX_BYTES) throw new Error("当前账号的本地目录超过 1 GiB 上限，无法完整保存。"); // 单账号超限无需清除其他账号。
  return Math.max(0,delta);
}
function changeLedger(tx, store, ledger, account, before, after, reset = false) {
  const old = ledger.accounts[account] || {size:0, updated:0};
  const next = reset ? bytes(after) : old.size - bytes(before) + bytes(after); // 覆盖只计新旧差值，全量刷新重置本账号。
  if (next < 0 || totalBytes(ledger) - old.size + next > CACHE_MAX_BYTES) {
    txFailures.set(tx, new Error("本地缓存已达到 1 GiB 上限。请停止其他账号的读取并重试；若当前账号仍超过上限，则无法完整保存目录。")); tx.abort(); return false;
  }
  ledger.accounts[account] = {size:next, updated:Date.now()}; store.put(ledger); return true; // 账本和实际记录同事务提交。
}
async function maintain(account, hint = 0) {
  await ensureLedger(); // 先把旧数据按当前规则计入账本。
  if (!navigator.locks?.request) return; // 无法排除其他窗口正在读取时，保守地不自动删除。
  const db = await database(), read = db.transaction("records").objectStore("records").get(ledgerKey);
  const ledger = await new Promise((resolve,reject) => { read.onsuccess=()=>resolve(read.result); read.onerror=()=>reject(read.error); });
  const now=Date.now(), candidates=Object.entries(ledger.accounts).sort((a,b)=>a[1].updated-b[1].updated);
  let projected=totalBytes(ledger);
  for (const [name,entry] of candidates) {
    const expired = !entry.updated || now-entry.updated >= CACHE_TTL_MS;
    if (!expired && (name === account || projected+hint <= CACHE_MAX_BYTES)) continue; // 未过期的当前账号不可因容量清理。
    await navigator.locks.request("linked-goods-scan:"+name,{ifAvailable:true},async lock => {
      if (!lock) return; // 其他工作台持有读取锁时不动该账号。
      const tx=db.transaction("records","readwrite"), store=tx.objectStore("records"), finished=done(tx), request=store.get(ledgerKey);
      request.onsuccess=()=>{
        const fresh=request.result, item=fresh.accounts[name]; if (!item) return;
        const oldEnough=!item.updated || Date.now()-item.updated >= CACHE_TTL_MS;
        if (!oldEnough && (name === account || totalBytes(fresh)+hint <= CACHE_MAX_BYTES)) return; // 再次检查，防止取得锁前数据已更新。
        store.delete(range(name)); delete fresh.accounts[name]; store.put(fresh); projected=totalBytes(fresh); // 删除整份账号缓存和账本条目。
      };
      await finished;
    });
  }
}
function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(); // 以事务提交作为成功凭据。
    tx.onabort = () => reject(txFailures.get(tx) || tx.error || new Error("目录已被另一个工作台更新，请重新绑定。"));
    tx.onerror = () => {}; // 请求错误由事务回滚统一报告。
  });
}
function titleRecord(row) {
  const { id, name, kind, category, page } = row;
  return { id, name, kind, category, page, titleOnly: true }; // 仅保留标题检索、身份核对及复读需要的字段。
}
function storedAccess(row) {
  return row.titleOnly ? "title" : row.referenceOnly ? "reference" : row.metadataOnly ? "metadata" : "catalogue"; // 明细保留级别与可执行权限分别从缓存标志校验。
}
export function checkedOmissionReasons(value, omitted) {
  if (!Number.isSafeInteger(omitted) || omitted < 0) return null;
  if (value === undefined && omitted === 0) return {}; // 旧版全部收录时可以直接确认没有排除项。
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.some(([reason,count]) => !Object.hasOwn(globalThis.GoodsScope.omissionLabels,reason) ||
      !Number.isSafeInteger(count) || count < 0 || count > omitted)) return null; // 只保留约定原因和数量。
  return entries.reduce((total,[,count]) => total+count,0) === omitted ? Object.fromEntries(entries) : null;
}
function reviewScope(shop) {
  const scope = globalThis.GoodsScope; // 规则修订独立于数据库及目录格式，已读进度可以继续使用。
  if (!shop?.complete || shop.scopeRevision === scope.revision) return shop;
  const previousOmitted = shop.omitted ?? 0;
  const reasons = checkedOmissionReasons(shop.omissionReasons,previousOmitted);
  let refresh = shop.scopeRefreshPending || previousOmitted > 0; // 新规则读取全部商品；旧规则曾排除的行必须重新读取才能补入。
  const rows = shop.products || [], kept = []; // IndexedDB 返回的是当前事务自己的副本。
  for (const row of rows) {
    if (row.linked === true && typeof row.linkedDetail !== "string") refresh = true; // 旧版没有保存加价与销售价，保留现有结果并补读该商家的原表。
    const {access,reason} = scope.inspect(row); // 旧明细在进入搜索界面或参与单行更新前重新核实。
    if (!access) {
      if (reasons && reason) reasons[reason] = (reasons[reason] || 0) + 1;
      continue;
    }
    if (access === "title" || row.titleOnly) {
      if (access !== "title") refresh = true; // 索引可保留，补读后才有可核实的商品数据。
      kept.push(titleRecord(row)); // 旧缓存同样只保留标题索引所需字段。
      continue;
    }
    if (access === "reference" || access === "metadata") {
      row.referenceOnly = access === "reference"; row.metadataOnly = access === "metadata";
      row.canDock = false; row.canContact = false; row.contact = ""; // 规则改为只读时不沿用历史操作或联系字段。
      delete row.contactDetails;
    } else if (row.referenceOnly || row.metadataOnly) refresh = true; // 补读前不能推断可办理。
    kept.push(row); // 已保存且仍可检索的明细立即可用，补读期间也能查询。
  }
  shop.omitted = previousOmitted + rows.length - kept.length; // 保持官方观察总数和可查数量一致。
  if (reasons) shop.omissionReasons = reasons;
  else delete shop.omissionReasons; // 旧版只有数字时不猜测原因。
  shop.products = kept; shop.scopeRefreshPending = refresh;
  if (!shop.scopeRefreshPending) shop.scopeRevision = scope.revision; // 原来没有漏收或缺明细的行时，本地复核已覆盖整店。
  return shop;
}
export async function load(account) {
  await maintain(account); // 绑定时优先清除已过期且没有正在读取的账号目录。
  const db = await database(); // 只有绑定当前店铺后才能调用此处。
  const store = db.transaction("records").objectStore("records"); // 同一事务中核实目录版本再读已完成商家。
  const records = await new Promise((ok,no) => {
    const head = store.get([account,""]); // 先读目录头，避免把旧范围中的商品载入内存。
    head.onerror = () => no(head.error);
    head.onsuccess = () => {
      if (head.result?.scopeVersion !== globalThis.GoodsScope.version) { ok([]); return; } // 旧缓存须在新范围下重新读取。
      const req = store.getAll(range(account)); // 在该事务期间快照不会被并行的全量刷新替换。
      req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error);
    };
  });
  const meta = records.find(r => r.key === ""); // 目录顺序来自平台，不能使用数据库的键排序。
  if (!meta) return null;
  const details = new Map(records.filter(r => r.key && r.run === meta.run).map(r => [r.key, r.shop])); // 过滤过期代次。
  for (const shop of details.values()) {
    reviewScope(shop); // 新规则可在已有目录上生效，只有旧版漏收过明细的店需要补读。
    if (Array.isArray(shop.contactMerchants)) continue; // 新版已经从官方昵称节点采集，无需解释旧文本。
    for (const product of shop.products || []) {
      if (product.contactMerchant || product.referenceOnly || !product.canContact || typeof product.contact !== "string") continue; // 只识别旧版官方“联系TA”按钮前的显示名。
      const matched = product.contact.match(/^(.+?)\s*联系\s*TA\s*$/iu); // 兼容网页将按钮和昵称拼接成同一段文本。
      if (matched) product.contactMerchant = globalThis.GoodsScope.merchantDisplayName(matched[1]); // 真实客服字段或空白都不作为商家名称。
    }
  }
  return { ...meta, shops: meta.shops.map(s => details.get(s.key) || s) }; // 尚未读过的商家依然保留。
}
export async function begin(account, run, shops, started, directory) {
  const head = { account, key: "", run, started, shops, ...(directory ? {directory} : {}), scopeVersion:globalThis.GoodsScope.version }; // 先计算新目录的逻辑大小。
  await maintain(account,await resetHint(account,head)); // 新目录替换整份旧目录，只预留可能增加的部分。
  const db = await database();
  const tx = db.transaction("records", "readwrite"); // 换代与新名单同时成功，或同时回滚。
  const result = done(tx), store = tx.objectStore("records");
  const request=store.get(ledgerKey);
  request.onsuccess=()=>{ if (!changeLedger(tx,store,request.result,account,null,head,true)) return; store.delete(range(account)); store.put(head); }; // 换代、容量核对和账本更新同时提交。
  await result;
}
export async function appendDirectoryPage(account, run, shops, directory) {
  await maintain(account,await directoryHint(account,run,shops,directory)); // 名单更新只预留相对旧目录头的增量。
  const db = await database(), tx = db.transaction("records", "readwrite"); // 只改目录头，不覆盖其他页正在写入的商家商品明细。
  const result = done(tx), store = tx.objectStore("records"), current = store.get([account, ""]);
  current.onsuccess = () => {
    const head = current.result, previous = head?.directory?.pages;
    if (head?.run !== run || head.scopeVersion !== globalThis.GoodsScope.version || !Array.isArray(previous) ||
        directory.pages.length !== previous.length + 1 || !previous.every(p => directory.pages.includes(p))) { tx.abort(); return; } // 旧代次或另一份页码快照不可以覆盖现有进度。
    const before=structuredClone(head); // 留下更新前的值计算差额。
    head.shops.push(...shops); head.shops.sort((a,b) => a.page - b.page); // 补回较早的缺页时仍按官方名单页、原行序排列。
    head.directory = directory;
    const budget=store.get(ledgerKey); // 数据准备好之后再读取事务中的最新账本。
    budget.onsuccess=()=>{ if (changeLedger(tx,store,budget.result,account,before,head)) store.put(head); }; // 此页名单、账本与确认标记同事务落地。
  };
  await result;
}
export async function saveShop(account, run, shop, readStarted) {
  const incompatible = !shop.scopeRefreshPending && shop.products.some(product => {
    const access = globalThis.GoodsScope.classify(product);
    return access !== storedAccess(product); // 不提交旧脚本读到的跨范围字段。
  });
  if (incompatible) throw new Error("商品目录范围已更新，请重新读取。");
  const reasons = checkedOmissionReasons(shop.omissionReasons,shop.omitted);
  if (shop.omissionReasons !== undefined && !reasons) throw new Error("未收录原因与商品行数不一致。"); // 异常回执不可持久化为已确认。
  await maintain(account,await growthHint(account,shop.key,{account,key:shop.key,run,shop})); // 覆盖同商家只预留增长部分。
  const db = await database(), tx = db.transaction("records", "readwrite");
  const result = done(tx), store = tx.objectStore("records"), current = store.get([account, ""]);
  let saved; // 交回实际落库的明细，避免工作台覆盖并行的联系或核对结果。
  current.onsuccess = () => {
    const head = current.result, source = head?.shops.find(s => s.key === shop.key); // 必须是同一版名单上同页、同名、同身份的商家。
    if (head?.run !== run || head.scopeVersion !== globalThis.GoodsScope.version || source?.page !== shop.page || source?.name !== shop.name) { tx.abort(); return; } // 旧任务不得写进另一版目录。
    const before = store.get([account, shop.key]); // 在同一事务里取得此刻最新的单店明细。
    before.onsuccess = () => {
      const original = structuredClone(before.result); // 范围复核可能修改缓存对象，计量须保留原始记录。
      const previous = before.result?.run === run ? reviewScope(before.result.shop) : null;
      if (shop.scopeRefreshPending && !previous?.complete) { tx.abort(); return; } // 不用失去来源的旧快照重新造出一家已完成的商家。
      if (shop.scopeRefreshPending) {
        saved = { ...previous, failedReads: shop.failedReads }; // 补读失败时保留旧商品，以及等待期间新增的官方核对信息。
      } else {
        const products = shop.products.map(row => row.titleOnly ? titleRecord(row) : row);
        saved = { ...shop, products, scopeRevision: globalThis.GoodsScope.revision }; // 成功整店读回时采用当前规则；普通读取失败仍按未完成处理。
        if (reasons) saved.omissionReasons = reasons; // 只写计数，不从原商品数据拼接原因。
        delete saved.scopeRefreshPending; // 当前规则已经实际运行过，旧版漏收提示不再适用。
        if (saved.complete && previous?.complete) {
          const existing = new Map(previous.products.map(row => [row.id, row])); // 只匹配同商家同商品的两次公开目录行。
          saved.products = saved.products.map(row => {
            const old = existing.get(row.id);
            if (!old || old.name !== row.name || storedAccess(row) !== "catalogue" || storedAccess(old) !== "catalogue") return row;
            const sameMerchant = (old.contactMerchant || "") === (row.contactMerchant || "");
            if (!sameMerchant || row.kind !== old.kind || row.category !== old.category) return row; // 商家联系人或商品分类改变时以新核实的数据为准。
            let latest = row;
            if (Number.isFinite(readStarted) && Number.isFinite(old.verifiedAt) && old.verifiedAt >= readStarted) {
              latest = { ...row, linked:old.linked, linkedText:old.linkedText, verifiedAt:old.verifiedAt }; // 在长读取期间逐行核实的对接结果应保留。
              latest.canDock = Boolean(row.canDock && old.canDock && latest.linked === false); // 后续仍由原站核实当前按钮、库存和操作条件。
            }
            if (row.canContact && old.canContact && old.contactDetails) latest = { ...latest, contactDetails:old.contactDetails }; // 补读同一对象时沿用用户已从官方弹窗查看的联系方式。
            return latest;
          });
          if (saved.products.some(row => row.linked === true)) saved.hasLinked = true; // 将同时完成的单行核对计入已有合作商家的筛选。
        }
      }
      const next={ account, key:shop.key, run, shop:saved }; // 新目录结果或保留下来的失败检查点作为整体提交。
      const budget=store.get(ledgerKey); // 在上一条读取完成后再请求账本，确保监听器按事务顺序安装。
      budget.onsuccess=()=>{ if (changeLedger(tx,store,budget.result,account,original,next)) store.put(next); }; // 覆盖同店时只计增量。
    };
  };
  await result;
  return saved;
}
export async function patchProduct(account, run, supplierKey, fresh, popupDetails = "") {
  if (!fresh || storedAccess(fresh) !== "catalogue" || globalThis.GoodsScope.classify(fresh) !== "catalogue") throw new Error("此商品的交付类型无法核实，请更新目录。");
  await maintain(account); // 旧操作接口只作事务内容量校验，避免按整行重复计量而误删其他账号。
  const db = await database(), tx = db.transaction("records", "readwrite");
  const result = done(tx), store = tx.objectStore("records"), record = store.get([account, supplierKey]), budget=store.get(ledgerKey);
  let saved = null;
  record.onsuccess = () => {
    const entry = record.result, before=structuredClone(entry); // 从最新记录改动商品状态，不以旧界面覆盖整家店。
    if (entry?.shop) reviewScope(entry.shop); // 单商品回写不能把旧规则已移除的邻近商品重新送回工作台。
    const index = entry?.shop.products.findIndex(p => p.id === fresh.id) ?? -1;
    if (entry?.run !== run || index < 0 || entry.shop.products[index].name !== fresh.name) { tx.abort(); return; } // 重读期间旧操作结果或已变更身份的商品不能回写。
    saved = entry.shop;
    const previous = saved.products[index]; // 此事务已核对账号、目录代次、来源商家、商品标识和名称。
    const updated = { ...fresh, verifiedAt:Date.now() }; // 记录逐行核对的提交时刻，合并同时进行的整店补读时可保留新对接结果。
    delete updated.contactDetails; // 新弹窗信息必须来自本次经过核实的官方响应，不能信任目录行附带的标记。
    if (!fresh.referenceOnly && fresh.canContact === true && globalThis.GoodsScope.classify(fresh) === "catalogue") {
      const sameMerchant = (previous.contactMerchant || "") === (fresh.contactMerchant || ""); // 联系对象变化时，清掉旧对象的弹窗字段。
      const verified = typeof popupDetails === "string" ? popupDetails.trim() : ""; // 只有核实过的联系弹窗会传回渠道字段。
      if (verified) updated.contactDetails = verified; // 独立保存这次明确读到的联系方式，保留目录 contact 的原始值。
      else if (sameMerchant && !previous.referenceOnly && previous.contactDetails) updated.contactDetails = previous.contactDetails; // 普通状态核对不冲掉同一对象此前明确显示的联系信息。
    }
    saved.products[index] = updated; // 新行变为仅查阅或失去联系入口时不会携带历史弹窗字段。
    if (fresh.linked === true) saved.hasLinked = true; // 新品对接后，店铺成为有合作商品的商家。
    budget.onsuccess=()=>{ if (changeLedger(tx,store,budget.result,account,before,entry)) store.put(entry); }; // 单行更新和账本一并提交。
  };
  await result;
  return saved;
}
