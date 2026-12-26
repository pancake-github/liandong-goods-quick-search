import { load, begin, appendDirectoryPage, saveShop, patchProduct, checkedOmissionReasons } from "./cache.js"; // 名单按页保存，商品与匿名原因只按完整商家保存。

const pref = "linked-goods:enabled", pendingKey = "linked-goods:last-dock"; // 开关及上次操作仅在这个绑定标签页的会话里保留。
const humanKey = "linked-goods:human-pause", humanSignal = "平台要求真人验证", humanPrompt = "请在官方名单页完成验证后继续读取。"; // 只处理适配器明确给出的整条协议错误。
const officialOrigin = "https://wzyp.cn"; // 对外链接只从本次官方读取的路径构建。
const state = { enabled:false, ready:false, busy:false, status:"", progress:"", account:"", suppliers:[] };
let publish = () => {}, generation = 0, run = "", stamp = 0, catalogueKnown = false; // 代次用于隔离停止或重绑前的异步返回。
let directory = null; // 1.2 版有独立的名单页检查点；已存在但没有此字段的旧目录已完整取得商家名单。
let port = null, checking = false, lastDock = null, currentJob = null; // 同一工作台一次只执行一个采集任务。
let pageActive = true; // 文档离开后不再为迟到的请求重新建立后台连接。
let humanPause = null; // 保留需要人工恢复的账号与读取方式，不保存验证码或平台页面内容。
let catalogueRevision = 0, actionBusy = false, leftDuringAction = false, backDuringAction = false; // 目录变化标记与独占的官方操作各自管理。
const directoryComplete = () => catalogueKnown && (!directory || directory.pages.length === directory.total);
const emit = () => publish({ ...state, catalogueKnown, catalogueRevision, actionBusy, humanPaused:!!humanPause, resumeAfterHuman:!!humanPause?.account, directoryComplete:directoryComplete() }); // 验证期间已确认同账号的目录可离线检索。
const time = ms => new Date(ms).toLocaleString("zh-CN", {month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
function prefRead(key) { try { return sessionStorage.getItem(key); } catch { return null; } } // 浏览器限制会话存储时仍允许使用当前页面。
function prefWrite(key,val) { try { if (val === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key,val); } catch {} }
function connectDesk() {
  if (port) return; // 同一工作台只保留一个连接，后台休眠断开后由下次操作重连。
  const connection = chrome.runtime.connect({name:"goods-desk"}); // 后台会核对顶层工作台与来源标签的绑定。
  port = connection; // 所有监听器都对应这一次连接，避免旧端口覆盖新端口。
  connection.onMessage.addListener(message => {
    if (port === connection && message?.type === "goods-read-retry") {
      currentJob?.onRetry?.(message); // 同一工作台当前轮次的只读进度，旧连接不可改写新进度。
      return;
    }
    if (port === connection && message?.type === "goods-source-lost") {
      forgetBinding("绑定的货源商列表已关闭或离开，请从“已关联货源商”重新打开商品快查。", false); // 来源失效时立即收起旧账号数据。
    }
  });
  connection.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // 扩展重载也会触发断开；下一次实际操作会显示连接情况。
    if (port === connection) port = null; // 后台自然休眠时允许按需重连。
  });
}
async function rpc(op, data = {}, probe = false) {
  if (!pageActive) throw new Error("工作台已关闭。"); // 刷新或关闭时由原端口的断开事件释放读取页。
  const epoch = generation; // 旧文档或上一账号的错误不能暂停新任务。
  connectDesk(); // 页面长时间保持打开时也能重新连接已唤醒的后台。
  const answer = await chrome.runtime.sendMessage({ type:"goods-rpc", op, data }); // 只通过本扩展访问已绑定的官方标签页。
  if (!answer?.ok) {
    if (!probe && answer?.error === humanSignal && epoch === generation && ["account","read","action","locateShop","locateProduct"].includes(op)) {
      pauseForHuman(op); throw new Error(humanPrompt); // 其他错误建议或商品名出现类似词语都不触发。
    }
    throw new Error(answer?.error || "与商品快查的连接已断开，请重新打开工作台。");
  }
  return answer.value;
}
function clearHumanPause() {
  humanPause = null; prefWrite(humanKey,null); // 只有人工重验成功、明确换号/解绑或停用才清理。
}
function pauseForHuman(op) {
  const job = currentJob, account = state.ready ? state.account : humanPause?.account || "";
  humanPause ||= {account, command:job ? (job.fresh && job.originalRun === run ? "start" : "resume") : ""}; // 全量更新尚未取得第一页时记住原操作；其余仅补缺项。
  prefWrite(humanKey,JSON.stringify(humanPause)); // 刷新工作台不会自动重试验证或继续采集。
  const epoch = ++generation; // 立即使并发的商品、名单、操作回执失效，再请求释放专用读取页。
  state.ready = false; state.account = ""; state.busy = !!job; state.status = humanPrompt;
  adopt(null); emit(); // 来源身份暂不可核实时，原账号数据仍在 IndexedDB，先从界面隐藏。
  if (job) void job.closeReaders(); // 所有队列仍由本轮任务持锁等候退出。
  if (op !== "account" && account) void confirmPausedSource(epoch,account,job); // 读取页出现挑战时，只核对一次独立来源是否仍为同一账号。
}
async function confirmPausedSource(epoch,account,job) {
  try {
    const name = await rpc("account",{},true); // 只核对原官方名单账号，不重试刚才受阻的页面，不打开新标签。
    if (epoch !== generation) return;
    if (name !== account) { forgetBinding("当前登录店铺已变化，请重新绑定。",false); return; }
    await job?.done.catch(() => {}); // 等待已经开始的合法事务结束后，取回这代完整的单店检查点。
    if (epoch !== generation) return;
    const saved = await load(account);
    if (epoch !== generation || !pageActive || document.hidden) return;
    state.account = account; state.ready = true; adopt(saved); state.status = humanPrompt; emit(); // 相同来源已证实，可搜索此前的数据，但读取仍暂停。
  } catch (error) {
    if (epoch === generation && error.message !== humanSignal) forgetBinding(error.message,false); // 来源也被遮挡时保留人工恢复入口，其他失效按原逻辑退出绑定。
  }
}
function summary() {
  const finished = state.suppliers.filter(s => s.complete); // 任何读取失败的商家都留在待续读集合。
  const pendingScope = finished.filter(s => s.scopeRefreshPending).length; // 旧目录已核实的明细仍可查，曾遗漏商品的商家另行补读。
  const pageProgress = directory ? `名单已确认 ${directory.pages.length}/${directory.total ?? "?"} 页 · ` : "";
  state.progress = catalogueKnown ? `${pageProgress}已读 ${finished.length}/${state.suppliers.length} 家${pendingScope ? " · " + pendingScope + " 家待补读收录范围或未收录原因" : ""} · 目录建立于 ${time(stamp)}` : ""; // 补查原因时保留旧商品和已读店数。
}
function adopt(snapshot) {
  catalogueRevision++; // 切换已验证账号或装入整份快照时刷新目录内容。
  catalogueKnown = !!snapshot; run = snapshot?.run || ""; stamp = snapshot?.started || 0;
  directory = snapshot?.directory || null; // 旧版名单沿用原有顺序和单店检查点，无须全量重建。
  state.suppliers = snapshot?.shops || []; // 界面只见实际经过账户校验的索引。
  summary();
}
function forgetBinding(message, releaseReader = true) {
  clearHumanPause(); // 真正失去或切换账号时不再保留原账号的待恢复任务。
  generation++; // 使旧绑定下的读取及回写立即失效。
  state.ready = false; state.busy = false; state.account = ""; state.status = message;
  lastDock = null; adopt(null); emit(); // 即时隐藏旧账号的商家、价格与联系方式。
  if (releaseReader) void (currentJob?.closeReaders() || rpc("closeReader").catch(() => {})); // 同轮的名单通道和商品通道一起回收。
}
async function bind(expectedAccount) {
  const epoch = ++generation;
  const previousJob = currentJob; // 换号后马上重绑时，旧的名单或商品队列可能仍在退出。
  state.enabled = true; state.ready = false; state.busy = !!previousJob; state.status = "正在核实当前登录店铺…"; emit();
  try {
    if (previousJob) {
      await previousJob.closeReaders(); await previousJob.done.catch(() => {}); // 旧收尾不能关闭新账号刚创建的读取页。
      if (epoch !== generation) return; // 等候时用户已经停用或再次重绑。
    }
    const account = await rpc("account"); // 仅读取当前官方页面可见的店铺标识。
    if (epoch !== generation) return false;
    if (typeof account !== "string" || !account.trim()) throw new Error("请先在关联货源商页面登录。");
    if (expectedAccount && expectedAccount !== account) throw new Error("当前登录店铺已变化，请重新绑定。"); // 用户在人工验证过程中换号，不能替新账号继续旧任务。
    const saved = await load(account); // 另一账号的本地目录不会载入。
    if (epoch !== generation) return;
    clearHumanPause(); state.account = account; state.ready = true; state.busy = false; adopt(saved);
    state.status = saved ? "已绑定，正在显示本机上次读取的目录。" : "已绑定。点击“全量更新”获取商品目录。";
    prefWrite(pref, "1"); // 仅在当前页签内记忆开启状态。
    try { lastDock = JSON.parse(prefRead(pendingKey) || "null"); } catch { lastDock = null; }
    if (lastDock?.account !== account) lastDock = null;
    emit(); return true;
  } catch (error) {
    if (epoch !== generation && humanPause && error.message === humanPrompt) return false; // 暂停界面已经显示明确提示；自动恢复绑定时不把真人验证误报为模块加载失败。
    if (epoch === generation) forgetBinding(error.message); // 失败时没有可见的旧目录。
    throw error;
  }
}
async function verify(epoch) {
  let name; // 在显示原有目录前重新确认来源标签及其登录身份。
  try { name = await rpc("account"); }
  catch (error) {
    if (epoch === generation && state.ready) forgetBinding(error.message); // 来源关闭、退出登录或页面无法核实时，立刻收起旧数据。
    throw error; // 保留后台给出的具体原因。
  }
  if (epoch !== generation || !state.enabled) throw new Error("本次操作已停止。");
  if (name !== state.account) {
    forgetBinding("当前登录店铺已变化，请重新绑定。");
    throw new Error("当前登录店铺已变化，请重新绑定。");
  }
}
function live(epoch) {
  if (epoch !== generation || !state.enabled || !state.ready) throw new Error("本次操作已停止。"); // 丢弃迟到的旧结果。
}
function place(shop) {
  const i = state.suppliers.findIndex(s => s.key === shop.key); // 永远用店铺链接作键，允许昵称相同。
  if (i !== -1) { state.suppliers[i] = shop; catalogueRevision++; } // 单店原子替换成功后，工作台重新索引新内容。
}
const bindingLost = /账号已变化|账号已改变|账号已切换|登录(?:状态)?已(?:失效|过期)|已退出登录|未登录|读取不到当前登录店铺|当前登录店铺已变化|多个当前店铺名称|绑定的商家列表已关闭|绑定的来源标签页已离开|未绑定有效的来源|标签页已离开链动小铺|官方页面已跳转，请检查链动小铺登录状态/; // 仅明确的失去身份或来源才隐藏旧数据；单页的建议性“请检查登录”会复核实际账号。
const readInterrupted = /已停止|已中止|已取消|工作台已关闭|工作台已刷新|工作台已重新打开|目录已被另一个工作台|上一次读取仍在结束|读取通道正忙|商家名册正在更新/; // 普通的“请检查登录或重试”会复核实际账号，单页错误不会误停全部队列。
const rateLimited = /\b429\b|too many requests|rate[ -]?limit|限流|频率限制|(?:请求|操作|访问).{0,8}(?:频繁|过快|太快)|(?:请勿|不要)频繁(?:请求|操作|访问)/i; // 平台明确限制频率时不叠加请求。
const pageWorkerLimit = 12; // 每页一条独立队列。9 页可同时采集；更大名单按页排队，限制浏览器标签占用。
function directoryShops(reply, page, account, previous, known) {
  if (reply?.account && reply.account !== account) throw new Error("当前登录店铺已变化，请重新绑定。");
  if (reply?.account !== account || reply.page !== page || !Number.isSafeInteger(reply.total) || reply.total < page ||
      !Array.isArray(reply.shops)) throw new Error("平台返回的名单页码或商家行未能核实。");
  const declared = reply.declared ?? previous.declared ?? null; // 只有页面明确标示的整份名单总条数参与校验。
  if ((previous.total !== null && previous.total !== reply.total) ||
      (declared !== null && (!Number.isSafeInteger(declared) || declared < 0 || (previous.declared != null && declared !== previous.declared)))) {
    throw new Error("当前名单总数发生变化，请全量更新。");
  }
  const keys = new Set(known.map(s => s.key)); // 已确认页之间不能出现重复商家；相同昵称仍按不同官方链接区分。
  const shops = reply.shops.map(s => {
    if (!s || typeof s.key !== "string" || !/^\/shop\/[^/]+\/?$/.test(s.key) || typeof s.name !== "string" || !s.name.trim() ||
        s.page !== page || keys.has(s.key)) throw new Error("名单上有重复或无法核实来源的商家，请全量更新。");
    keys.add(s.key); return { key:s.key, name:s.name, page, expected:s.expected, complete:false, products:[] }; // 只持久化这次名单实际提供的字段。
  });
  const pages = [...previous.pages, page].sort((a,b) => a - b); // 即使先取得第 3 页，补得的第 2 页也可放回官方位置。
  if ((!shops.length && reply.total > 1) || (declared !== null && (keys.size > declared || (pages.length === reply.total && keys.size !== declared)))) {
    throw new Error("本页商家数与官方名单总数不一致，请全量更新。");
  }
  return { shops, checkpoint:{total:reply.total, pages, declared} };
}
async function collect(epoch, fresh, account, closeReaders, job) {
  live(epoch); await verify(epoch); // 在取得同账号锁后重新核对官方来源。
  const previous = await load(account); live(epoch); // 其他工作台先前的已提交进度也能用于断点续读。
  if (!fresh && previous) adopt(previous);
  const newRun = fresh || !previous, currentRun = newRun ? crypto.randomUUID() : previous.run;
  const started = newRun ? Date.now() : previous.started;
  let created = !newRun, pages = newRun ? {total:null, pages:[], declared:null} : directory;
  const waiting = [], scheduled = new Set(), running = new Set(), active = new Map(); // 一页只入队一次，其内部的官方商家行串行。
  const missing = new Map(), shopFailures = new Map(); // 原因只用于本轮界面；缓存只保存已确认的名单页和可重试商家的次数。
  const reads = new Map(); // 每条队列只追踪当前一项，便于丢弃上一个商家的迟到消息。
  let retries = 0, recovered = 0; // 统计发起重读的次数和最终通过检查的任务数，不写入商品目录。
  let readingPage = 0, fatal = null;
  function guard() {
    live(epoch);
    if (fatal) throw fatal; // 任一队列发现账号、限流或写库问题后全轮永久停派。
  }
  function abortAll(error) {
    if (!fatal) {
      fatal = error;
      if (epoch === generation && bindingLost.test(error.message)) forgetBinding(error.message, false);
      void closeReaders(); // 回收名单页及全部在途商品页；外层持锁等候所有返回。
    }
    return fatal;
  }
  async function recoverable(error) {
    guard();
    if (error.name === "AbortError" || bindingLost.test(error.message) || readInterrupted.test(error.message) || rateLimited.test(error.message)) throw abortAll(error);
    await verify(epoch); guard(); // 暂时无法读取一页时，先确认真实账号未变，再留下缺项。
  }
  function report() {
    guard();
    const groups = [];
    const retrying = [...reads.values()].filter(item => item.attempt); // 只有正在重读时才列出所在页，避免保留过时提示。
    if (retrying.length) {
      const first = retrying[0];
      groups.push(first.reason + "，正在自动重读" + first.label + "（第 " + first.attempt + " 次）" + (retrying.length > 1 ? " 等 " + retrying.length + " 项" : ""));
    }
    if (readingPage) groups.push("正在核对名单第 " + readingPage + " 页");
    if (active.size) {
      const names = [...active.entries()].sort((a,b) => a[0]-b[0]).slice(0, 2).map(([page,s]) => "第" + page + "页「" + s.name + "」");
      groups.push("正在读取 " + active.size + " 个名单页的商家 · " + names.join("、") + (active.size > 2 ? " 等" : ""));
    }
    if (missing.size) groups.push("名单第 " + [...missing.keys()].join("、") + " 页待补读");
    if (shopFailures.size) groups.push(shopFailures.size + " 家待重试");
    state.status = groups.join(" · ") || "正在汇总本次进度…"; summary(); emit(); // 新确认的商家和已落地的商品立即进入原检索区。
  }
  job.onRetry = message => {
    const item = reads.get(message.lane);
    if (epoch !== generation || fatal || !item || item.id !== message.scanId || message.attempt <= item.attempt) return;
    item.reason = message.reason; item.attempt = message.attempt; retries++; report(); // 消息只更新文字，不打断筛选或重建商品索引。
  };
  async function readChecked(lane, label, data, validate) {
    const item = { id:crypto.randomUUID(), label, attempt:0 }; // 一次请求覆盖同一项的全部后台尝试。
    reads.set(lane,item);
    try {
      const result = await rpc("read", { ...data, scanId:item.id }); // 标识只用于接收这项任务的恢复提示。
      guard();
      const checked = validate(result); // 通过原有结构和数量核验后，才计入恢复项。
      if (item.attempt) recovered++;
      return checked;
    } finally { reads.delete(lane); } // 成功和失败都不能污染同一页的下一家。
  }
  async function releaseLane(lane) {
    if (fatal || epoch !== generation) return; // 中止时统一回收，旧队列不得关闭新文档创建的页。
    try { await rpc("closeLane",{lane}); } catch (error) { throw abortAll(error); }
  }
  async function readOne(shop, page) {
    const source = { key:shop.key, name:shop.name, page, expected:shop.expected }; // 原页、原行商家身份绑定到专属通道。
    const readStarted = Date.now(); // 区分此次商家读取与随后才发生的官方单行核对。
    let checkpoint;
    try {
      checkpoint = await readChecked(page, "第 " + page + " 页的商家", {cmd:"shop",account,shop:source,lane:page}, result => {
        if (!Array.isArray(result?.products) || !Number.isSafeInteger(result.observed) || !Number.isSafeInteger(result.omitted) ||
            result.omitted < 0 || result.products.length + result.omitted !== result.observed) throw new Error("商品行数未能核实。");
        if (Object.hasOwn(result,"omissionReasons") && !checkedOmissionReasons(result.omissionReasons,result.omitted)) {
          throw new Error("未收录原因计数与商品行数未能核实。"); // 匿名计数必须通过白名单与总数核对。
        }
        return { ...result, ...source, complete:true, checked:Date.now() }; // 只有整店行数核实后，商品才可进入索引。
      });
    } catch (error) {
      await recoverable(error);
      const count = Number.isSafeInteger(shop.failedReads) && shop.failedReads > 0 ? shop.failedReads : 0;
      checkpoint = shop.scopeRefreshPending ? { ...shop, scopeRefreshPending:true, failedReads:count + 1 } :
        { ...source, complete:false, products:[], failedReads:count + 1 }; // 规则补读失败保留上版已核实商品；新店只保留失败次数，不保存半份商品。
      shopFailures.set(shop.key,"第" + page + "页「" + shop.name + "」：" + error.message);
    }
    guard();
    try { checkpoint = await saveShop(account, currentRun, checkpoint, readStarted); } catch (error) { throw abortAll(error); } // 使用事务合并后的最新明细更新界面。
    guard(); place(checkpoint); // 提交期间即使其他页已追加到名单中，也只更新这个已核实商家。
  }
  async function worker(page, shops) {
    try {
      for (const shop of shops) {
        guard(); active.set(page,shop); report();
        await readOne(shop,page); // 单店失败已经留待续读，随即读取本页下一行；同页不会并发打开多个商家。
      }
    } catch (error) { abortAll(error); }
    finally {
      active.delete(page);
      if (!fatal && epoch === generation) report(); // 页尾最后一家立即可查，无需等待较慢页或回收动作。
      await releaseLane(page); // 名单很大时也只保留正在使用的后台标签。
    }
  }
  function pump() {
    while (!fatal && epoch === generation && running.size < pageWorkerLimit && waiting.length) {
      const {page, shops} = waiting.shift();
      const task = worker(page,shops).catch(abortAll).finally(() => { running.delete(task); pump(); }); // 空出名额后自动取下一页。
      running.add(task); // 持锁直到此页所有在途商品、写库及关闭任务均结束。
    }
  }
  function enqueue(page, rows) {
    if (scheduled.has(page)) return;
    scheduled.add(page);
    const shops = rows.filter(s => !s.complete || s.scopeRefreshPending); // 已完成且无需补读规则的店跳过，其余按官方行序读取。
    if (shops.length) { waiting.push({page,shops}); pump(); }
  }
  async function readDirectoryPage(page) {
    readingPage = page; report();
    let batch;
    try {
      batch = await readChecked(0, "名单第 " + page + " 页", {cmd:"directoryPage",account,page},
        reply => directoryShops(reply,page,account,pages,created ? state.suppliers : [])); // 名单通道独立核对官方页码、商家和总数。
    } catch (error) {
      await recoverable(error); missing.set(page,error.message); return; // 后台已处理本页的短时重试，其他已知页无需等它成功。
    }
    guard(); // 旧目录直到新一代首个页面的行、页码及数量都已核实后才会被替换。
    try {
      if (created) await appendDirectoryPage(account,currentRun,batch.shops,batch.checkpoint);
      else await begin(account,currentRun,batch.shops,started,batch.checkpoint);
    } catch (error) { throw abortAll(error); } // 名单检查点写入失败时，不派发未落地的商品队列。
    guard(); pages = batch.checkpoint;
    if (!created) { created = true; adopt({run:currentRun,started,shops:batch.shops,directory:pages}); }
    else {
      directory = pages;
      state.suppliers = [...state.suppliers, ...batch.shops].sort((a,b) => a.page - b.page); // 保留并发写回的商品行，把新名单放入官方顺序。
      catalogueRevision++; // 新名单已持久化；相比纯进度通知，这次需要重建可检索内容。
    }
    report(); enqueue(page,batch.shops); // 此时即使其他名单页还在加载，本页商家已可被搜到并开始读取商品。
  }
  try {
    if (created) {
      const groups = new Map();
      for (const shop of state.suppliers) {
        if (!groups.has(shop.page)) groups.set(shop.page,[]); // 已有目录立即按官方来源页分组。
        groups.get(shop.page).push(shop);
      }
      for (const [page,shops] of groups) enqueue(page,shops); // 与缺失名单页的读取并行，旧目录无须再走名单。
    }
    if (pages && (pages.total === null || pages.pages.length < pages.total)) {
      for (let page = 1; page <= (pages.total ?? 1); page++) {
        guard();
        if (!pages.pages.includes(page)) await readDirectoryPage(page); // 总页数来自首次成功的官方回执。缺第 2 页不影响继续读第 3 页。
      }
      readingPage = 0; await releaseLane(0); // 名单通道完成后马上回收，商品队列继续运行。
    }
    if (!created && !previous) {
      guard(); await begin(account,currentRun,[],started,pages); // 首次连第 1 页都未确认，保存“页数未知”，可从“继续读取”重试。
      guard(); created = true; adopt({run:currentRun,started,shops:[],directory:pages});
    }
  } catch (error) { abortAll(error); }
  while (running.size) await Promise.race(running); // 开始时未确认的页会动态入队；等全部在途任务安全退出再归还账号锁。
  if (fatal) throw fatal;
  guard(); summary();
  const messages = [];
  if (missing.size) messages.push("名单第 " + [...missing.keys()].join("、") + " 页未确认。" + missing.values().next().value);
  if (!created && previous) messages.push("保留上次目录，可点“全量更新”重试。");
  else {
    const remaining = state.suppliers.filter(s => !s.complete || s.scopeRefreshPending).length;
    if (remaining) messages.push("还有 " + remaining + " 家待续读。" + (shopFailures.values().next().value || ""));
    if (missing.size || remaining) messages.push("点击“继续读取”可补读缺项。");
    else messages.push(state.suppliers.length ? "已读完本次名单中所有商家的官方商品页。" : "平台显示当前没有已关联货源商。");
  }
  if (retries) messages.push("本轮自动重读 " + retries + " 次，恢复 " + recovered + " 项。"); // 不把同一项的两次重试算作两次成功。
  state.status = messages.join(" ");
}
async function scan(fresh) {
  if (!state.ready || !state.enabled || currentJob) return;
  const epoch = ++generation, account = state.account;
  state.busy = true; emit();
  let closing; // 即使用户停止、队列中断和最终清理同时发生，也只请求一次全轮回收。
  const closeReaders = () => closing ||= rpc("closeReader").catch(() => {});
  const job = { closeReaders, done:null, fresh, originalRun:run }; // 需要真人验证时据此恢复尚未开始的全量，或已建立目录的剩余部分。
  job.done = navigator.locks.request("linked-goods-scan:" + account, {ifAvailable:true}, async lock => {
    if (!lock) throw new Error("同一账号已有工作台正在读取商品。");
    try { await collect(epoch, fresh, account, closeReaders, job); }
    finally { await closeReaders(); } // 先等所有页队列停止，再等后台清理，最后归还账号锁。
  });
  currentJob = job;
  try { await job.done; }
  catch (error) {
    if (epoch === generation) {
      if (bindingLost.test(error.message)) forgetBinding(error.message, false);
      else { state.status = "读取中断。" + error.message; summary(); }
    }
  } finally {
    if (currentJob === job) { currentJob = null; if (humanPause) { state.busy = false; emit(); } } // 只有所有通道退出并归还锁后才恢复人工继续按钮。
    if (epoch === generation) { state.busy = false; emit(); }
  }
}
async function stop(disable) {
  const job = currentJob;
  const epoch = ++generation; // 先撤销写入权，再关闭全部读取页。
  if (disable) {
    clearHumanPause(); // 停用后不在下一次打开时延续人工恢复请求。
    prefWrite(pref, null); prefWrite(pendingKey,null); lastDock = null;
    Object.assign(state,{enabled:false,ready:false,busy:false,account:"",status:"已停用。"}); adopt(null);
  } else {
    state.busy = !!job; state.status = "正在停止，本机保留已读完的商家。"; summary();
  }
  emit();
  await (job?.closeReaders() || rpc("closeReader").catch(() => {}));
  await job?.done.catch(() => {}); // 释放所有读取页和旧账号锁后，再开放继续按钮。
  if (!disable && epoch === generation && state.enabled) {
    if (humanPause) { state.busy = false; state.status = humanPrompt; emit(); return; } // 人工暂停期间“停止”不会顺带发起账号或读取请求。
    if (!state.ready) { state.busy = false; state.status = "已停止，请重新绑定当前登录店铺。"; emit(); return; } // 用户也可能在重绑等待读取页退出时点停止。
    try {
      if (job) { await verify(epoch); const saved = await load(state.account); live(epoch); adopt(saved); } // 还原点击停止前已开始并成功落地的完整事务。
      state.busy = false; state.status = "已停止，可以继续读取剩余商家。"; emit();
    } catch (error) {
      if (epoch === generation) { state.busy = false; state.status = "已停止，未能核对本机进度。" + error.message; emit(); }
    }
  }
}
export function officialRecordURL(key, kind) {
  if (typeof key !== "string" || !["shop","item"].includes(kind)) return null;
  const match = /^\/(shop|item)\/([^/?#\\]+)\/?$/u.exec(key); // 仅允许对应类型的单段官方路径；不接受地址、参数及片段。
  if (!match || match[0] !== key || match[1] !== kind) return null;
  try {
    const slug = decodeURIComponent(match[2]); // 解码后再次检查，拦下编码分隔符、点段、控制字符和双重编码。
    if (!slug || slug === "." || slug === ".." || /[^\p{L}\p{N}_.~-]/u.test(slug)) return null;
    return new URL(key,officialOrigin).href;
  } catch { return null; }
}

export function shopNavigation(shop) {
  const rows = Array.isArray(shop?.products) ? shop.products : [];
  const scope = globalThis.GoodsScope;
  const names = [...(Array.isArray(shop?.contactMerchants) ? shop.contactMerchants : []), ...rows.map(p => p?.contactMerchant)].map(scope.merchantDisplayName).filter(Boolean);
  const safeNames = shop?.name && [shop.name,...names].every(name => scope.classify({name})); // 真实店名或官方别名带有明确风险时，不直接定位或办理。
  let trustedCatalog = false;
  try {
    const url = new URL(shop.url), shopKeys = url.searchParams.getAll("agent_key");
    trustedCatalog = url.origin === officialOrigin && !url.username && !url.password && url.pathname === "/merchant/my_parent/parent_goods" &&
      shopKeys.length === 1 && !!shopKeys[0].trim(); // 商品主键还须来自该商家已核实的实际官方商品表。
  } catch { /* 老记录缺少可信来源时仍可按名称检索。 */ }
  const canLocate = Boolean(safeNames && officialRecordURL(shop.key,"shop") && Number.isSafeInteger(shop.page) && shop.page > 0); // 原名单本身已给出昵称、店铺键和页码；定位只高亮此行，无需先读完这家店。
  const itemSource = canLocate && shop.complete === true && trustedCatalog; // 商品原页与业务操作还需该店实际读过的官方商品表，不能拿名单路径推算商品网址。
  const readOnlySource = Boolean(shop?.complete && shop?.name && officialRecordURL(shop.key,"shop") &&
    Number.isSafeInteger(shop.page) && shop.page > 0 && trustedCatalog); // 查看已关联商品表只需要核实原名单及该商家的真实官方商品表来源。
  return {itemSource,canLocate,readOnlySource};
}

function target(payload) {
  const shop = state.suppliers.find(s => s.key === payload.supplierKey && s.complete);
  const product = shop?.products.find(p => p.id === payload.id);
  if (!shop || !product) throw new Error("此商品已不在当前目录中，请更新目录。");
  if (product.titleOnly || product.referenceOnly || product.metadataOnly || globalThis.GoodsScope.classify(product) !== "catalogue" ||
      !shopNavigation(shop).itemSource || !officialRecordURL(product.id,"item")) {
    if (lastDock?.account === state.account && lastDock.supplierKey === shop.key && lastDock.id === product.id) {
      lastDock = null; prefWrite(pendingKey,null); // 旧版留下的待核对商品已降为仅查阅时，停止对它自动访问业务页。
    }
    throw new Error("此记录仅供查阅，请通过官方已关联货源商名单查看。");
  }
  return { shop, product };
}
async function readOfficialAction(action,payload) {
  const account = state.account, epoch = generation;
  const pendingAtStart = lastDock; // 异步核对只消费开始时的待办，不覆盖用户后来新开的对接操作。
  await verify(epoch);
  if (action === "locateShop") {
    const shop = state.suppliers.find(s => s.key === payload.supplierKey), expectedRun = run; // 只从当前已核实账号的名单取出完整行身份。
    if (!shopNavigation(shop).canLocate) throw new Error("当前目录无法核实这家商家的名单定位条件。");
    const located = await rpc("locateShop",{account,shop:{key:shop.key,name:shop.name,page:shop.page}}); // 后台在单独的官方名单标签定位到真实商家行。
    live(epoch);
    if (run !== expectedRun || located?.key !== shop.key || located.page !== shop.page) throw new Error("官方名单未确认原商家行，请重新读取名单。");
    state.status = `已在官方名单第 ${shop.page} 页定位到「${shop.name}」。`; emit(); return located;
  }
  if (action === "locateProduct") {
    const shop = state.suppliers.find(s => s.key === payload.supplierKey && s.complete);
    const product = shop?.products.find(p => p.id === payload.id);
    const expectedRun = run; // 读取最新目录中的真实商品身份及官方来源。
    if (!product || !product.name || !shopNavigation(shop).readOnlySource || !officialRecordURL(product.id,"item") ||
        !Number.isSafeInteger(product.page) || product.page < 1) {
      throw new Error("当前目录无法核实该商品在官方表中的位置。");
    }
    const located = await rpc("locateProduct",{account,shop:{key:shop.key,name:shop.name,page:shop.page,url:shop.url},product});
    live(epoch);
    if (run !== expectedRun || located?.id !== product.id || located.page !== product.page) throw new Error("官方商品表未确认原商品行，请重新读取目录。");
    state.status = `已在官方商品表第 ${product.page} 页定位到「${product.name}」。`; emit(); return located;
  }
  const { shop, product } = target(payload), operationRun = run; // 操作一个商品时不跳转或重建搜索工作台。
  const result = await rpc("action",{action,account,shop:{key:shop.key,name:shop.name,page:shop.page,url:shop.url},product}); // 一并保留商家所在目录页和已观察到的真实商品页。
  live(epoch);
  if (run !== operationRun || result?.product?.id !== product.id) throw new Error("目录已变化，请重新核对此商品。");
  if (action !== "recheck" && result.opened !== action) throw new Error("未能确认官方操作窗口已打开，请检查官方页面。"); // 只有适配器核实本次对应弹窗才算成功。
  if (action === "dock") {
    lastDock = { account, ...payload }; prefWrite(pendingKey, JSON.stringify(lastDock)); // 等实际返回工作台后再核对官方状态。
    state.status = "已打开官方对接弹窗。处理后回到此页，可继续原来的筛选。";
  } else {
    const details = action === "contact" ? result.contactDetails : ""; // 仅联系动作的真实弹窗可以提供新渠道字段。
    const saved = await patchProduct(account, run, shop.key, result.product, details); // 二维码弹窗没有文本时，也将真实的库存、上架及对接状态写回。
    live(epoch); place(saved);
    if (action === "recheck" && lastDock === pendingAtStart && pendingAtStart?.account === account &&
        pendingAtStart.id === product.id && pendingAtStart.supplierKey === shop.key) {
      lastDock = null; prefWrite(pendingKey, null); // 官方状态已核实一次，包括用户取消后仍未对接的情况；失败会在上方抛出，待办继续保留。
    }
    state.status = action === "contact" ? "已在官方页面打开联系方式。" : `已核对「${product.name}」 · ${result.product.linkedText || "对接状态未知"}`; // 手动核对入口继续使用同一流程。
  }
  emit(); return result;
}
async function operate(action,payload) {
  if (actionBusy) throw new Error("已有商品操作正在执行，请等待页面反馈。"); // 自动核对、手动核对、联系和对接均共用后台同一操作位。
  const epoch = generation;
  actionBusy = true; leftDuringAction = false; backDuringAction = false; emit(); // 在交给异步账号核验之前立即占位。
  try { return await readOfficialAction(action,payload); }
  finally {
    const recheck = backDuringAction && epoch === generation && !document.hidden && lastDock; // 仅处理在本次操作中确实离开又回到工作台的用户。
    actionBusy = false; leftDuringAction = false; backDuringAction = false; emit();
    if (recheck && action !== "recheck") void returned(); // 极快返回时，等官方对接回执建立待办后补查一次。
  }
}
async function returned() {
  if (humanPause) {
    if (document.hidden) { generation++; state.ready = false; state.account = ""; adopt(null); state.status = humanPrompt; emit(); } // 去官方网站期间可能换号，回来后由用户手动重新核实；不自动重试。
    return;
  }
  if (!state.ready || !state.enabled) return; // 停用后没有后台核对。
  if (document.hidden) { if (actionBusy) leftDuringAction = true; return; } // 只记录真实的隐藏事件，不在后台复查。
  if (actionBusy) { if (leftDuringAction) backDuringAction = true; return; } // 已经返回但官方回执未到时，由本次操作结束处接手。
  if (checking) return; // 同一笔待办正在核对，避免多次可见事件，又开一个官方页面。
  checking = true;
  try {
    if (lastDock) await operate("recheck",lastDock); // 只有回到工作台且有刚打开的业务项时才读那一条。
    else await verify(generation); // 从别的标签页回来时识别已切换的登录身份。
  } catch (error) {
    if (state.ready) { state.status = "返回后未能核对最新状态。" + error.message; emit(); }
  } finally { checking = false; }
}
export async function init(onChange) {
  try { humanPause = JSON.parse(prefRead(humanKey) || "null"); } catch { humanPause = null; } // 同一标签刷新后仍等待人工处理。
  if (humanPause) { state.enabled = true; state.status = humanPrompt; }
  publish = onChange; emit(); // 默认静止，尚未绑定时不打开读取页。
  connectDesk(); // 单独的工作台标签直接连接扩展后台。
  window.addEventListener("pagehide", () => { pageActive = false; generation++; port?.disconnect(); port = null; }); // 离开时撤销全部任务；后台在端口断开后统一回收。
  window.addEventListener("pageshow", event => { // 浏览器前进或后退可能恢复先前冻结的工作台。
    pageActive = true; // 恢复的文档可以建立新连接；旧代次仍永久失效。
    if (event.persisted && !humanPause && prefRead(pref) === "1") void bind().catch(() => {}); // 人工暂停不因浏览器缓存恢复而重试。
  });
  document.addEventListener("visibilitychange", returned); // 只在用户主动返回时核对。
  if (!humanPause && prefRead(pref) === "1") await bind();
}
export async function execute(cmd,payload = {}) {
  if (cmd === "returnToSource") return rpc("returnToSource"); // 尚未启用时也可以切回绑定的商家页登录或查看原表。
  if (humanPause && ["enable","start","resume"].includes(cmd)) {
    const paused = humanPause;
    if (await bind(paused.account)) {
      if (paused.command || cmd !== "enable") return scan(cmd === "start" || paused.command === "start"); // 手动证实仍属同账号后才能补读。
    }
    return;
  }
  if (cmd === "enable") return bind();
  if (cmd === "disable" || cmd === "stop") return stop(cmd === "disable");
  if (humanPause) throw new Error(humanPrompt); // 等候真人处理时只接受人工恢复、返回名单或停用，其他业务不会发给平台。
  if (!state.ready || !state.enabled) throw new Error("请先启用并绑定当前登录店铺。");
  if (cmd === "start" || cmd === "resume") return scan(cmd === "start");
  if (["contact","dock","recheck","locateShop","locateProduct"].includes(cmd)) return operate(cmd,payload);
  throw new Error("无法识别此操作。");
}
