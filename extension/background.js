/* 商品快查后台只受理本扩展工作台的消息，并以独立标签页读取官方页面。 */
"use strict";
const goodsOrigin = "https://wzyp.cn"; // 目标商家平台。
const goodsDirectory = goodsOrigin + "/merchant/my_parent/user"; // 绑定和读取都从这个列表出发。
const goodsCatalogPath = "/merchant/my_parent/parent_goods"; // 真实按钮进入的企业商品目录。
const deskURL = chrome.runtime.getURL("desk.html"); // 只允许扩展自己的工作台发起业务消息。
const reading = new Map(); // 一个名单专用标签和按名单页分配的商品标签各自只执行一个读取任务。
const acting = new Set(); // 防止同一工作台重复触发对接或联系。
const lifecycles = new Map(); // 每个工作台按页保存标签操作队列，null 键用于整个工作台的核验与回收。
const closing = new Map(); // 回收过程进行中时，不允许旧任务再次打开标签页。
const cancelEpoch = new Map(), deskOpening = new Map(); // 拦截取消前的迟到读取，并合并重复打开。
const desks = new Map(); // 独立工作台标签 ID 对应它最新的前端连接。
const sourceToDesk = new Map(), deskToSource = new Map(), sourceQueues = new Map(); // 双向绑定只包含本扩展创建的工作台。
const sourcePrefix = "goods-desk-for-source:", deskPrefix = "goods-source-for-desk:"; // 各来源和工作台使用对应的会话存储键。
const bindingsReady = chrome.storage.session.get(null).then(records => {
  for (const [key, desk] of Object.entries(records)) {
    if (!key.startsWith(sourcePrefix) || !Number.isInteger(desk)) continue; // 跳过其他会话设置。
    const source = Number(key.slice(sourcePrefix.length));
    if (Number.isInteger(source) && records[deskPrefix + desk] === source) {
      sourceToDesk.set(source, desk); deskToSource.set(desk, source); // 只恢复双向一致的绑定。
    }
  }
});
const accountReads = new Map(); // 同时到达的操作共用同一次前台账号核验。
const pauseGoods = ms => new Promise(resolve => setTimeout(resolve, ms)); // 等待页面导航及加载。
const readerKey = (owner, lane) => lane === 0 ? `goods-reader:${owner}` : `goods-reader:${owner}:${lane}`; // 名单用零号键，每个正整数页号对应自己的标签。
async function readerRecords(owner) {
  const prefix = readerKey(owner, 0); // 连同分隔符匹配，工作台 12 的读取页不能误算到工作台 1。
  const records = await chrome.storage.session.get(null); // 服务线程重启后也能找回全部仍登记的读取标签。
  return Object.entries(records).filter(([key]) => key === prefix || key.startsWith(prefix + ":")); // 沿用工具栏和旧版本的登记格式。
}

function route(href) {
  try {
    const url = new URL(href); // 不从用户文本或店铺首页推导目标地址。
    if (url.origin !== goodsOrigin || url.username || url.password) return null;
    if (url.pathname.replace(/\/$/, "") === "/merchant/my_parent/user") return { kind: "directory" };
    const keys = url.searchParams.getAll("agent_key"); // 必须是一个明确的官方商家商品目录参数。
    if (url.pathname === goodsCatalogPath && keys.length === 1 && keys[0].trim()) return { kind: "catalog", key: keys[0] };
  } catch { /* 无法解析的地址不具备目标页面身份。 */ }
  return null;
}

function senderOwner(sender) {
  if (sender?.id !== chrome.runtime.id || sender.url !== deskURL || !Number.isInteger(sender.tab?.id) || sender.frameId !== 0) {
    throw new Error("此操作需要从已绑定的独立商品工作台发起。"); // 只接受本扩展真正的顶层 desk.html 文档。
  }
  return sender.tab.id; // 独立工作台的标签 ID 决定其专用读取页。
}

function sameDesk(sender, owner) {
  const bound = desks.get(owner)?.sender; // 同一标签可能刷新，新的工作台文档拥有新的 documentId。
  if (bound?.documentId && sender.documentId && bound.documentId !== sender.documentId) {
    throw new Error("工作台已重新打开，请在当前工作台操作。"); // 过期文档不能控制新工作台任务。
  }
}

async function sourceTab(source) {
  const tab = await chrome.tabs.get(source).catch(() => null); // 核实实际的官方来源标签。
  if (!tab) throw new Error("绑定的商家列表已关闭，请从已关联货源商页面重新打开工作台。");
  if (route(tab.url)?.kind !== "directory" || (tab.pendingUrl && route(tab.pendingUrl)?.kind !== "directory")) {
    throw new Error("绑定的来源标签页已离开已关联货源商列表，请从列表重新打开工作台。");
  }
  return tab; // 另开的查询或操作标签应位于同一浏览器窗口。
}

async function realDesk(tab) {
  if (!tab || (tab.pendingUrl && tab.pendingUrl !== deskURL)) return false; // 即将跳出工作台的标签不接受任务。
  if (tab.url === deskURL || tab.pendingUrl === deskURL) return true;
  if (tab.url && tab.url !== "about:blank") return false;
  const contexts = await chrome.runtime.getContexts?.({ contextTypes: ["TAB"], tabIds: [tab.id], documentUrls: [deskURL] });
  return !!contexts?.some(ctx => ctx.frameId === 0); // 未授予全局 tabs 时也能验证本扩展自己的顶层文档。
}

async function ownerTab(owner) {
  await bindingsReady;
  const source = deskToSource.get(owner); // 不接受桌面页 URL 查询参数或调用方传入的标签 ID。
  if (!Number.isInteger(source) || sourceToDesk.get(source) !== owner ||
      !await realDesk(await chrome.tabs.get(owner).catch(() => null))) {
    throw new Error("此工作台未绑定有效的来源，请从已关联货源商页面重新打开。");
  }
  return await sourceTab(source); // 所有账号核验都只读绑定的官方来源。
}

async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true }); // 回到现有标签，保留原页面与滚动位置。
  if (Number.isInteger(tab.windowId)) await chrome.windows.update(tab.windowId, { focused: true }); // 即使两个标签在不同窗口也能正确返回。
}

function sourceQueue(source, work) {
  const next = (sourceQueues.get(source) || Promise.resolve()).catch(() => {}).then(work); // 创建和解绑只锁同一来源。
  sourceQueues.set(source, next);
  const done = () => { if (sourceQueues.get(source) === next) sourceQueues.delete(source); };
  next.then(done, done);
  return next;
}

function notifyLost(port) {
  if (!port) return; // 休眠后若端口不存在，在工作台重连时也会重新核实并告知。
  try { port.postMessage({ type: "goods-source-lost" }); } catch { /* 标签可能已关闭。 */ }
  try { port.disconnect(); } catch { /* 已断开的端口无需再次处理。 */ }
}

async function detach(source, desk, sourceLost) {
  if (sourceToDesk.get(source) !== desk || deskToSource.get(desk) !== source) return;
  sourceToDesk.delete(source); deskToSource.delete(desk); // 同步撤销旧工作台的工作权限。
  if (sourceLost) notifyLost(desks.get(desk)); // 主动汇报确实发生的来源关闭或导航。
  desks.delete(desk);
  await Promise.all([closeReader(desk), chrome.storage.session.remove([sourcePrefix + source, deskPrefix + desk])]);
}

async function openDeskForSource(source) {
  await bindingsReady;
  if (deskOpening.has(source)) return deskOpening.get(source); // 两次点击合并为同一次打开，而不是等空白页导航刚开始就再次创建。
  const task = sourceQueue(source, async () => {
    const tab = await sourceTab(source); // 无论是官方入口还是工具栏都走相同的真实来源校验。
    if (Number.isInteger(tab.openerTabId) && deskToSource.has(tab.openerTabId)) {
      const owner = tab.openerTabId; // 所有后台读取标签都不能作为新的工作台来源。
      const readers = await lifecycle(owner, null, () => readerRecords(owner)); // 等各页创建登记结束，再检查是否为私有读取标签。
      if (readers.some(([,record]) => record?.id === source)) throw new Error("此标签正在后台读取，请从原来的商家列表打开工作台。");
    }
    const old = sourceToDesk.get(source);
    if (Number.isInteger(old)) {
      if (await realDesk(await chrome.tabs.get(old).catch(() => null))) { await focusTab(old); return; } // 重复点击复用原来的筛选和任务。
      await detach(source, old, false); // 旧工作台被关闭或改作别用时，只回收本扩展的读取任务。
    }
    const desk = await chrome.tabs.create({ windowId: tab.windowId, openerTabId: source, active: false, url: "about:blank" });
    try {
      await chrome.storage.session.set({ [sourcePrefix + source]: desk.id, [deskPrefix + desk.id]: source }); // 导航前一次写入绑定双向索引。
      sourceToDesk.set(source, desk.id); deskToSource.set(desk.id, source);
      await sourceTab(source); // 兼容新建标签的同时关闭了来源。
      await chrome.tabs.update(desk.id, { url: deskURL, active: true }); // 顶层原生扩展页面不受网站子框架策略影响。
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch (error) {
      await detach(source, desk.id, false); await dropTab(desk.id); throw error; // 创建失败时回收仅为本次打开创建的空页。
    }
  });
  deskOpening.set(source, task);
  try { return await task; } finally { if (deskOpening.get(source) === task) deskOpening.delete(source); }
}

async function invoke(tabId, cmd, arg, job) {
  if (cmd !== "returnList") {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["scope.js", "adapter.js"] }); // 站内快速返回只复用已读商品表自己的适配器。
  }
  if (job && job.watch?.id !== arg.readId) throw new Error("本次读取已停止。"); // 注入文件迟到时，不再向旧文档发起翻页。
  const results = await chrome.scripting.executeScript({ // 通过显式入口执行商家/商品表格任务。
    target: { tabId },
    func: async (command, payload) => {
      try {
        if (command === "returnList" && !globalThis.GoodsAdapter) return { ok:true, value:false }; // 文档已替换，本次走完整加载。
        if (payload?.readId && !globalThis.GoodsAdapter) return null; // 两次注入之间发生刷新，新文档尚未装载适配器。
        return { ok: true, value: await globalThis.GoodsAdapter.run(command, payload) }; // 返回可序列化的数据。
      } catch (error) {
        return { ok: false, error: error.message || String(error) }; // 保留具体页面核实失败原因。
      }
    },
    args: [cmd, arg]
  });
  const packet = results?.[0]?.result; // 导航期间整个回执或顶层结果都有可能缺失。
  if (!packet?.ok) throw new Error(packet?.error || "官方页面已刷新或关闭，未取得该次操作的结果。");
  return packet.value;
}

async function ownerAccount(owner, expected) {
  let promise = accountReads.get(owner); // 用户同时查询账号和触发验证时复用后台任务。
  if (!promise) {
    promise = (async () => {
      const source = await ownerTab(owner); // 仅在已绑定的官方商家列表读取账号。
      let timer;
      try {
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("读取不到当前登录店铺，来源页长时间没有响应，请检查原名单页后重新绑定。")), 21000);
        });
        return await Promise.race([invoke(source.id, "account", {}), timeout]); // 来源页无响应时明确停止，不自动刷新用户原页。
      } catch (error) {
        if (errorDocument.test(error.message)) throw new Error("读取不到当前登录店铺，原名单页显示浏览器错误，请检查原页后重新绑定。");
        throw error; // 来源校验单独处理，绝不尝试替用户刷新原始标签页。
      } finally { clearTimeout(timer); } // 不让已完成的账号检查影响后续轮次。
    })();
    accountReads.set(owner, promise);
    const done = () => { if (accountReads.get(owner) === promise) accountReads.delete(owner); };
    promise.then(done, done); // 成功或失败后下次操作都重新读取真实顶栏。
  }
  const account = await promise;
  if (expected !== undefined && expected !== account) throw new Error("登录账号已变化，请重新绑定后更新。");
  return account;
}

function lifecycle(owner, key, work) {
  const lanes = lifecycles.get(owner) ?? new Map(); // 同一工作台的各页可独立创建、复用和回收标签。
  lifecycles.set(owner, lanes); // 在首次等待前登记，防止同时停止时漏掉尚未创建完的标签。
  const pending = key === null ? [...lanes.values()] : [lanes.get(null), lanes.get(key)]; // 整体回收等全部页，单页只等整体操作和自己的上一项。
  const current = Promise.allSettled(pending).then(work); // 单页创建失败也应允许后续清理继续。
  lanes.set(key, current); // 后到的任务会等待这个操作，即使它还在等待更早的任务。
  const done = () => {
    if (lanes.get(key) === current) lanes.delete(key); // 不删除已排在后面的新任务。
    if (!lanes.size && lifecycles.get(owner) === lanes) lifecycles.delete(owner); // 所有标签操作结束后释放工作台记录。
  };
  current.then(done, done); // 成功或异常都要释放。
  return current; // 调用方仍能获知本次操作的结果。
}

function pauseReader(job, ms) {
  if (!job) return pauseGoods(ms); // 普通标签关闭没有关联任务。
  activeJob(job);
  return new Promise(resolve => {
    const timer = setTimeout(wake, ms);
    function wake() { clearTimeout(timer); job.wake = null; resolve(); } // 停止时直接唤醒，循环入口会检查取消标记。
    job.wake = wake;
  });
}

async function editReaderTab(job, edit) {
  const waits = [120, 300, 650, 1300, 2000]; // 浏览器拖动标签等短暂占用期间，先等候再重试同一条标签指令。
  for (let attempt = 0; ; attempt++) {
    activeJob(job); // 停止后不再创建、刷新或导航，关闭专用页时不传 job。
    try { return await edit(); }
    catch (error) {
      if (!/tabs? cannot be edited right now|(?:目前|现在|当前)无法编辑(?:标签页|选项卡)/iu.test(error.message)) throw error;
      if (attempt >= waits.length) throw new Error("浏览器暂时无法操作标签页，请结束标签拖动后继续读取。");
      await pauseReader(job, waits[attempt]); // 只对确定尚未执行的标签操作退避，不重复点击任何业务按钮。
    }
  }
}

async function dropTab(tabId) {
  if (!Number.isInteger(tabId)) return true;
  try { await editReaderTab(null, () => chrome.tabs.remove(tabId)); return true; }
  catch { return !await chrome.tabs.get(tabId).catch(() => null); } // 只把确实不存在的标签视为已关闭。
}

async function retireReader(owner, key, record) {
  const id = record?.id; // 回收前再次区分工作台、来源和私有标签。
  if (Number.isInteger(id) && id !== owner && id !== deskToSource.get(owner)) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab && (tab.openerTabId === owner || !deskToSource.has(owner) && tab.openerTabId === undefined)) {
      if (!await dropTab(id)) {
        await chrome.storage.session.set({ [key]:{id, retired:true} }); // 持续拖动导致未关闭时保留登记，只能再回收，不能读旧表。
        return false;
      }
    }
  }
  await chrome.storage.session.remove(key); // 已由用户关闭或脱离该工作台的标签也要移除旧登记。
  return true;
}

function cancelRead(job) {
  job.cancelled = true; // 后续导航和保存均会检查这个标记。
  job.wake?.(); // 不必等候剩余的重试间隔。
  job.watch?.stop(); // 页内脚本没有返回时也能及时解除等待。
}

async function watchReader(job, task) {
  activeJob(job);
  const id = crypto.randomUUID(); // 每次注入单独编号，旧页迟到的消息不能替另一页延时。
  let timer, rejectWait;
  const stopped = new Promise((_, reject) => { rejectWait = reject; });
  function progress() {
    clearTimeout(timer); // 只有校验了顶栏或一整页数据才重新计时。
    timer = setTimeout(() => {
      job.replace = true; // 旧文档可能仍在执行，必须隔离后才可以重读。
      rejectWait(new Error("后台读取页连续 21 秒没有可核实的进度。"));
    }, 21000);
  }
  job.watch = { id, progress, stop:() => rejectWait(new Error("本次读取已停止。")) };
  progress();
  try { return await Promise.race([task(id), stopped]); } // 不用整店总耗时判定卡死，允许正常跨很多页读取。
  finally { clearTimeout(timer); job.watch = null; } // 超时、取消和完成后都拒收迟到的进度。
}

function readPage(job, cmd, data) {
  return watchReader(job, readId => invoke(job.tabId, cmd, { ...data, readId }, job)); // 监测范围仅限当前后台读取页。
}

function closeReader(owner) {
  cancelEpoch.set(owner, (cancelEpoch.get(owner) || 0) + 1); // 包括正在验证来源、尚未创建读取页的旧请求。
  for (const job of reading.values()) if (job.owner === owner) cancelRead(job); // 同步撤销名单和各页队列，包含尚未创建标签的任务。
  if (closing.has(owner)) return closing.get(owner); // 重复的收起或取消合并到第一次回收。
  const done = lifecycle(owner, null, async () => { // 取消时等到各页登记完毕，再统一回收。
    const records = await readerRecords(owner); // 读取此工作台完整的标签登记，不依赖当前内存里的任务数。
    await Promise.all(records.map(([key, record]) => retireReader(owner,key,record))); // 页队列收尾未能关闭的标签，在这里再尝试清理。
    for (const [key, job] of reading) if (job.owner === owner) reading.delete(key); // 迟到的旧任务无权释放新建的页。
    return true;
  });
  closing.set(owner, done);
  const release = () => { if (closing.get(owner) === done) closing.delete(owner); };
  done.then(release, release);
  return done;
}

function activeJob(job) {
  if (job?.cancelled) throw new Error("本次读取已停止。"); // 典型原因是取消、收起面板或宿主已关闭。
}

function releaseLane(owner, lane) {
  if (!Number.isSafeInteger(lane) || lane < 0) throw new Error("需要有效的读取页码。");
  const key = readerKey(owner, lane); // 页队列结束时只释放这一页，全局停止另外统一撤销。
  return lifecycle(owner, key, async () => { // 关闭该页时遇到浏览器占用，不阻塞其余页继续读取。
    if (reading.has(key)) return false; // 迟到的回收消息不能关闭新任务正在用的标签。
    const records = await chrome.storage.session.get(key);
    return records[key] ? retireReader(owner,key,records[key]) : true; // 在归还通道后再丢弃登记。
  });
}

function acquireReader(owner, windowId, key, job) {
  return lifecycle(owner, key, async () => { // 同页标签操作串行，其他页可同时获取各自的标签。
    activeJob(job); // 取消已经发生时，不要为了处理旧请求再打开浏览器。
    const records = await readerRecords(owner), record = records.find(([storedKey]) => storedKey === key)?.[1];
    activeJob(job);
    const duplicate = record && records.some(([otherKey, other]) => otherKey !== key && other?.id === record.id); // 不复用有重复登记的旧标签，避免两页操作同一份 DOM。
    if (job.tabId !== null && (duplicate || record?.id !== job.tabId)) throw new Error("读取页登记已改变，请继续读取。");
    if (!duplicate && Number.isInteger(record?.id) && record.id !== owner) {
      const tab = await chrome.tabs.get(record.id).catch(() => null); // 后台唤醒后优先复用自己的读取页。
      if (tab && tab.openerTabId === owner) {
        activeJob(job);
        if (!job.replace && !record.retired) {
          job.tabId = tab.id;
          return { tab, created: false };
        }
        job.tabId = null; // 主动回收卡死文档，旧标签的关闭事件不应取消替代它的新任务。
        await editReaderTab(job, () => chrome.tabs.remove(tab.id)); // 确认释放后才创建新页，不额外增加并发数。
        await chrome.storage.session.remove(key); // 失败页不再可复用。
      } else if (job.tabId !== null) throw new Error("官方页面标签已被关闭。"); // 不在用户关闭临时标签后盲目重开。
    }
    activeJob(job);
    const tab = await editReaderTab(job, () => chrome.tabs.create({ windowId, openerTabId: owner, active: false, url: goodsDirectory }));
    job.tabId = tab.id;
    job.replace = false; // 新文档从官方名单起步，重新核对之前失败的那页或那家店。
    try {
      await chrome.storage.session.set({ [key]: { id: tab.id } }); // 在释放创建锁之前登记，取消流程一定找得到新页。
    } catch (error) {
      await dropTab(tab.id); // 登记失败时不遗留无人管理的读取页。
      throw error;
    }
    return { tab, created: true };
  });
}

async function documentID(tabId) {
  const result = await chrome.scripting.executeScript({ target: { tabId }, func: () => true }); // 让浏览器提供当前主文档标识。
  if (!result?.[0]?.documentId) throw new Error("读取页未能核实文档标识。"); // 拒绝使用空标识判断刷新已经结束。
  return result[0].documentId; // 在同一地址真正重载后，主文档标识也会变化。
}

async function waitPage(tabId, kind, job, catalogURL, previousDocument) {
  const deadline = Date.now() + (job ? 16000 : 25000); // 后台导航单独限时，不缩短用户定位的等待时间。
  let nextVerificationCheck = Date.now() + 800; // 正常跳转先等浏览器完成，只有滞留在原名单页才检查官网提示。
  const wanted = catalogURL && route(catalogURL); // 用户动作须保持指定的真实商家目录。
  do {
    activeJob(job);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error(job?.cancelled ? "本次读取已停止。" : "官方页面标签已被关闭。");
    const actual = route(tab.url); // 只有两种官方页面可以继续注入。
    if (tab.status === "loading" && job) job.awaitingReload = false; // 确认浏览器确实离开了错误文档。
    if (tab.status === "complete" && !tab.pendingUrl && !job?.awaitingReload) {
      if (actual?.kind === kind && (!wanted || actual.key === wanted.key) &&
        (!previousDocument || (await watchReader(job, () => documentID(tabId))) !== previousDocument)) return tab.url;
      if (tab.url && tab.url !== "about:blank" && !actual) throw new Error("官方页面已跳转，请检查链动小铺登录状态。");
      if (job?.cmd === "shop" && kind === "catalog" && actual?.kind === "directory" && Date.now() >= nextVerificationCheck) {
        try { await readPage(job, "verification", {}); } // 还停在名单时检查平台的验证和错误提示。
        catch (error) {
          activeJob(job);
          if (job.replace || errorDocument.test(error.message) || requiresHumanVerification(error) || /网络请求失败|请求过于频繁|登录已失效/u.test(error.message)) throw error;
        } // 原名单正好离开时，继续等待新地址。
        nextVerificationCheck = Date.now() + 2000; // 仅读取此文档已有提示，正常导航不触发新的页面请求。
      }
    }
    await pauseReader(job, 160); // 等待 Arco 应用的同标签页导航，不能猜测 agent_key。
  } while (Date.now() < deadline);
  if (job) { job.replace = true; throw new Error("后台读取页打开超时。"); } // 下一次从干净的名单文档重进。
  throw new Error("等待官方页面打开超时，请重新绑定后再试。");
}

function requireAccount(account) {
  if (typeof account !== "string" || !account.trim()) throw new Error("工作台尚未绑定可核实的店铺。");
}

function requireShop(shop, needPage = true) {
  if (!shop || typeof shop.name !== "string" || !shop.name.trim() || typeof shop.key !== "string" ||
    !/^\/shop\/[^/]+\/?$/.test(shop.key) || (needPage && (!Number.isSafeInteger(shop.page) || shop.page < 1))) {
    throw new Error("缺少可用于核实来源的商家名称、链接或页码，请重新更新。");
  }
}

async function reloadReader(job, catalogURL) {
  const tabId = job.tabId, kind = catalogURL ? "catalog" : "directory"; // 只接受已核实过的原商品表或名单。
  const before = job.errorPage ? null : await watchReader(job, () => documentID(tabId)); // 浏览器错误页拒绝脚本，不能用脚本获取其旧文档 ID。
  await editReaderTab(job, async () => {
    const tab = await chrome.tabs.get(tabId); // 标签拖动期间页面也可能已改变，每次下令前都再核对。
    const actual = route(tab.url);
    if (tab.openerTabId !== job.owner || tab.pendingUrl || actual?.kind !== kind ||
        (catalogURL && actual.key !== route(catalogURL)?.key)) throw new Error("读取页位置已改变，请继续读取。"); // 只保留该项待补，避免错误中断其他页。
    activeJob(job);
    job.awaitingReload = job.errorPage; // 错误页用浏览器的导航事件作交接凭据，刷新前不再注入。
    await chrome.tabs.reload(tabId); // 和手动刷新一样，只加载这个临时页，保留浏览器正常缓存策略。
  });
  job.errorPage = false; // 新文档仍须通过原账号、商家、分页和完整行检查。
  return waitPage(tabId, kind, job, catalogURL, before); // 旧文档即使仍有完整行，也不能当作刷新结果。
}

async function openDirectoryReader(tabId, job, refresh) {
  activeJob(job);
  const tab = await chrome.tabs.get(tabId); // 只在该任务自己的标签上前进或重新加载。
  if (tab.openerTabId !== job.owner) throw new Error("后台读取页的归属已改变，已取消读取。");
  if (route(tab.url)?.kind === "directory" && !tab.pendingUrl) {
    if (refresh) return reloadReader(job); // 只有主动更新或恢复时才重载已经打开的名单。
  } else if (route(tab.pendingUrl)?.kind !== "directory") {
    if (tab.url && !route(tab.url)) throw new Error("官方页面已跳转，请检查链动小铺登录状态。");
    const returned = !refresh && job.cmd === "shop" && !tab.pendingUrl && tab.status === "complete" &&
      route(tab.url)?.kind === "catalog" && await readPage(job, "returnList", {account:job.account, url:tab.url});
    if (returned !== true) await editReaderTab(job, () => chrome.tabs.update(tabId, { url: goodsDirectory })); // 只有明确确认站内返回才跳过整页加载。
  }
  await waitPage(tabId, "directory", job);
  activeJob(job);
}

function requiresHumanVerification(error) {
  return /^平台要求真人验证(?:$|[。！：:])/.test(error?.message || ""); // 与页面适配器的明确提示匹配，商品标题不作为停止依据。
}

const errorDocument = /^Frame with ID 0 is showing error page\.?$/iu; // Edge 已显示浏览器错误文档，此时连只读脚本也无法运行。

function recoverablePageError(error) {
  const message = error?.message || ""; // 平台身份、取消和频率限制均不能视作一次普通翻页失败。
  if (requiresHumanVerification(error) || error.name === "AbortError") return false;
  if (errorDocument.test(message) || /^Frame with ID 0 is not ready\.?$/iu.test(message)) return true;
  if (message === "官方页面已刷新或关闭，未取得该次操作的结果。") return true; // 回执丢失时另行核实标签仍然存在，用户关闭则不恢复。
  if (/429|too many requests|rate[ -]?limit|限流|频繁|频率限制|账号已|登录(?:状态)?已|未登录|已退出|已跳转|已停止|已取消|已关闭|已离开|货源商已变化/iu.test(message)) return false;
  return /分页|页码|第\s*\d+\s*页|表格|列表|名单页|当前页|读取页(?:网络请求失败|店铺顶栏|未能核实文档标识|连续|打开超时)|frame (?:with id \d+ )?was removed|frame was detached|execution context was destroyed|net::ERR_(?:CONNECTION|TIMED_OUT|NETWORK_CHANGED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED)/iu.test(message);
}

function recoveryReason(message) {
  if (errorDocument.test(message)) return "浏览器显示错误页";
  if (/网络|net::ERR_/iu.test(message)) return "网络请求失败";
  if (/加载|超时|没有可核实的进度/u.test(message)) return "页面加载超时";
  if (/刷新|文档标识|frame|context/iu.test(message)) return "页面刷新后没有返回结果";
  return "表格尚未核实"; // 只显示固定类别，不传回网页文案或地址。
}

async function readGoods(owner, data) {
  const { cmd, account, shop, page } = data;
  requireAccount(account);
  if (!["directoryPage", "directory", "shop"].includes(cmd)) throw new Error("未知的商品读取任务。");
  if (cmd === "directoryPage" && (!Number.isSafeInteger(page) || page < 1)) throw new Error("需要指定有效的名单页码。");
  if (cmd === "shop") requireShop(shop);
  const lane = cmd === "shop" ? shop.page : 0; // 同一个名单页的商家共享一个独占标签，名单自身始终使用零号。
  if (data.lane !== undefined && data.lane !== lane) throw new Error("商家的来源页与读取通道不符，请从当前名单重试。");
  const key = readerKey(owner, lane);
  if (closing.has(owner) || reading.has(key)) throw new Error("这一页的读取尚未结束，请稍后再试。");
  const job = { owner, cmd, account, cancelled:false, tabId:null, replace:false, watch:null, errorPage:false, awaitingReload:false };
  let discardTab = true, catalogURL = null; // 仅成功通过账号复核的文档才能交给下一家复用。
  reading.set(key, job); // 在首次等待前占用此槽，防止两次请求把同一个标签导航到不同商家。
  try {
    const parent = await chrome.tabs.get(owner); // 读取页沿用工作台所在窗口。
    const delays = [800, 2600]; // 每个名单页或单店至多恢复两次，持续失败交回原有的断点续读。
    let value;
    for (let attempt = 0; ; attempt++) {
      activeJob(job);
      await ownerAccount(owner, account); // 来源验证放在恢复范围之外，换号、登录失效或验证不能被重试吞掉。
      activeJob(job);
      try {
        if (attempt && !job.replace && !job.errorPage) {
          await readPage(job, "verification", { account, recovering:true }); // 退避期间若出现验证、限流或换号，刷新前先停止。
          if (attempt > 1) job.replace = true; // 已经在原页恢复过一次，第二次改从新名单重进。
        }
        const {tab, created} = await acquireReader(owner, parent.windowId, key, job);
        activeJob(job);
        if (created) { job.errorPage = false; job.awaitingReload = false; } // 替换后的新标签不能继承旧页的等待状态。
        if (attempt && !created && catalogURL) {
          catalogURL = await reloadReader(job, catalogURL); // 已确认商家地址时，首次恢复直接刷新同一商品表。
        } else {
          catalogURL = null; // 新文档不得沿用上一次的商品表身份。
          if (created) await waitPage(tab.id, "directory", job); // 包括新标签首屏也受超时恢复保护。
          else await openDirectoryReader(tab.id, job, attempt > 0 || cmd === "directory" || (cmd === "directoryPage" && page === 1));
          if (cmd === "shop") {
            await readPage(job, "enter", { account, shop }); // 从官方名单按页码、昵称、店铺链接重新核实行。
            catalogURL = await waitPage(tab.id, "catalog", job); // 只接受官网“查看商品”实际到达的地址。
          }
        }
        value = cmd === "shop"
          ? await readPage(job, "catalog", { account, url:catalogURL, expected:shop.expected })
          : await readPage(job, cmd, { account, page }); // 重新读完整单店或指定名单页，不合并两次尝试中的残缺行。
        break; // 成功后跳出恢复循环，来源页故障不能导致重复采集商家。
      } catch (error) {
        activeJob(job); // 停止或主动关闭读取页之后，绝不重开。
        if (!recoverablePageError(error) || !Number.isInteger(job.tabId)) throw error;
        const nativeError = errorDocument.test(error.message);
        if (attempt >= delays.length) {
          if (nativeError) throw new Error("浏览器显示错误页，刷新和重新打开后仍未能读取。");
          throw error;
        }
        const live = await chrome.tabs.get(job.tabId).catch(() => null);
        activeJob(job);
        if (!live || live.openerTabId !== owner) throw error; // 回执丢失不等于标签还在，确认所有权后才可恢复。
        if (live.url && live.url !== "about:blank" && !route(live.url)) throw new Error("官方页面已跳转，请检查链动小铺登录状态。");
        job.errorPage = nativeError;
        const location = route(live.url); // 只在同一个任务已经确认的官方地址上执行直接刷新。
        const sameTarget = catalogURL ? location?.kind === "catalog" && location.key === route(catalogURL)?.key : location?.kind === "directory";
        job.replace ||= !!live.pendingUrl || live.status !== "complete" || (nativeError && (attempt > 0 || !sameTarget));
        try {
          desks.get(owner)?.postMessage({ type:"goods-read-retry", scanId:data.scanId, lane, reason:recoveryReason(error.message), attempt:attempt + 1 });
        } catch { /* 工作台重连不影响原来的结果回执。 */ }
        const stagger = (lane % 12) * 85 + Math.floor(Math.random() * 300); // 错开失败页的刷新起点，健康队列无须等待。
        await pauseReader(job, delays[attempt] + stagger);
      }
    }
    activeJob(job);
    await ownerAccount(owner, account); // 通过来源复核后才向工作台交付。
    activeJob(job);
    discardTab = false;
    return value;
  } finally {
    if (reading.get(key) === job) {
      reading.delete(key); // 旧任务迟到时，不能释放已经被新任务使用的槽位。
      if (discardTab && !closing.has(owner)) await releaseLane(owner, lane); // 下一项读取将使用新的专属文档。
    }
  }
}

async function actGoods(owner, data) {
  const { action, account, shop, product } = data;
  requireAccount(account);
  requireShop(shop, false); // 动作通过已观察目录 URL 进入，商家所在的目录页码不参与导航。
  if (!["dock", "contact", "recheck"].includes(action) || route(shop.url)?.kind !== "catalog" ||
      !product || !/^\/item\/[^/]+\/?$/.test(product.id) || !product.name) throw new Error("商品操作所需的真实来源信息不完整。");
  if (acting.has(owner)) throw new Error("已有商品操作正在执行，请等待页面反馈。");
  acting.add(owner); // 同一用户手势不能被快速重复触发成两次对接。
  let tabId, keep = false;
  try {
    await ownerAccount(owner, account); // 先核实工作台顶栏账号。
    const parent = await chrome.tabs.get(owner); // 从官方对接页关闭时优先返回独立工作台。
    const tab = await chrome.tabs.create({ windowId: parent.windowId, openerTabId: owner, active: action !== "recheck", url: shop.url });
    tabId = tab.id; // 用户动作页独立于后台批量读取页。
    const url = await waitPage(tabId, "catalog", null, shop.url); // 只允许上次观察到的同一官方商家目录。
    const result = await invoke(tabId, "act", { url, account, product, action }); // 由页面适配器当场确认商品身份和状态。
    keep = action !== "recheck"; // 已打开的官方对接或联系界面交给用户处理。
    return result;
  } catch (error) {
    if (action !== "recheck" && String(error.message).includes("请查看当前标签页")) keep = true; // 点击结果不明时保留现场。
    throw error;
  } finally {
    if (!keep) await dropTab(tabId); // 临时复查页和未执行动作的失败页面均及时回收。
    acting.delete(owner);
  }
}

async function locateShop(owner, data) {
  const { account, shop } = data;
  requireAccount(account); requireShop(shop); // 店铺路径和页码来自当前工作台已核实的目录。
  if (acting.has(owner)) throw new Error("已有商品操作正在执行，请等待页面反馈。");
  acting.add(owner);
  let tabId, located = false;
  try {
    await ownerAccount(owner, account); // 个人账号仍与发起定位的工作台一致。
    const parent = await chrome.tabs.get(owner);
    const tab = await chrome.tabs.create({windowId:parent.windowId,openerTabId:owner,active:true,url:goodsDirectory});
    tabId = tab.id;
    await waitPage(tabId, "directory", null);
    const result = await invoke(tabId, "locate", {account,shop}); // 只翻到原表准确行并滚动，不点击“查看商品”。
    if (result?.key !== shop.key || result?.page !== shop.page) throw new Error("暂未核实到该商家所在行。");
    located = true;
    return result;
  } finally {
    if (!located) await dropTab(tabId); // 定位失败时回到工作台，释放临时页。
    acting.delete(owner);
  }
}

async function locateProduct(owner, data) {
  const {account, shop, product} = data;
  requireAccount(account); requireShop(shop);
  if (route(shop.url)?.kind !== "catalog" || !product || !/^\/item\/[^/]+\/?$/.test(product.id) ||
      !product.name || !Number.isSafeInteger(product.page) || product.page < 1) throw new Error("商品来源或页码无法核实。");
  if (acting.has(owner)) throw new Error("已有商品操作正在执行，请等待页面反馈。");
  acting.add(owner);
  let tabId, located = false;
  try {
    await ownerAccount(owner,account);
    const parent = await chrome.tabs.get(owner);
    const tab = await chrome.tabs.create({windowId:parent.windowId,openerTabId:owner,active:true,url:goodsDirectory});
    tabId = tab.id;
    await waitPage(tabId,"directory",null); // 先核实商家在已关联名单中的位置。
    await invoke(tabId,"enter",{account,shop}); // 通过该行的“查看商品”进入，不访问商品详情。
    const url = await waitPage(tabId,"catalog",null,shop.url);
    const result = await invoke(tabId,"locateProduct",{url,account,product}); // 只定位官方商品表中的原行。
    if (result?.id !== product.id || result?.page !== product.page) throw new Error("未能核实到指定商品行。");
    located = true;
    return result;
  } finally {
    if (!located) await dropTab(tabId);
    acting.delete(owner);
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === "goods-read-progress") {
    if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !route(sender.url) || typeof message.readId !== "string") return false;
    for (const job of reading.values()) {
      if (!job.cancelled && job.tabId === sender.tab?.id && job.watch?.id === message.readId) {
        job.watch.progress(); reply(true); break; // 只有本次调用、专用顶层标签和扩展身份均一致才接受。
      }
    }
    return false; // 进度消息不接收表格内容，也不能触发任何读取操作。
  }
  if (message?.type === "goods-open") {
    if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
        route(sender.url)?.kind !== "directory") { reply({ ok: false, error: "请从官方已关联货源商页面打开工作台。" }); return false; }
    openDeskForSource(sender.tab.id).then(() => reply({ ok: true }), error => reply({ ok: false, error: error.message }));
    return true; // 官方页的顶层内容脚本请求打开一个真正的顶层扩展标签。
  }
  if (message?.type !== "goods-rpc") return false; // 其他扩展内部功能由各自的入口受理。
  (async () => {
    const owner = senderOwner(sender); // 必须由本扩展准确 desk.html 的顶层文档发起。
    const epoch = cancelEpoch.get(owner) || 0;
    sameDesk(sender, owner);
    const source = await ownerTab(owner); // 一律要求两侧仍是有效且互相绑定的来源和工作台。
    sameDesk(sender, owner); // 异步验证期间旧工作台文档可能被替换。
    const data = message.data || {}; // 输入只通过显式参数对象传递。
    switch (message.op) {
      case "account": return await ownerAccount(owner, data.account);
      case "read":
        if (epoch !== (cancelEpoch.get(owner) || 0)) throw new Error("工作台已刷新或本次读取已停止。");
        return await readGoods(owner, data);
      case "action": return await actGoods(owner, data);
      case "locateShop": return await locateShop(owner, data);
      case "locateProduct": return await locateProduct(owner, data);
      case "closeLane": return await releaseLane(owner, data.lane); // 该页已读完后立即回收，不等最慢的商家。
      case "closeReader": return await closeReader(owner);
      case "returnToSource": await focusTab(source.id); return true; // 仅切换标签；读取页和正在进行的任务继续运行。
      default: throw new Error("无法识别商品工作台操作。");
    }
  })().then(value => reply({ ok: true, value }), error => reply({ ok: false, error: error.message || String(error) }));
  return true; // 异步页面读取完成后，通过同一个消息通道应答。
});

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "goods-desk") return; // 不接管其他连接。
  let owner;
  try { owner = senderOwner(port.sender); } catch { port.disconnect(); return; } // 端口采用与消息相同的身份限制。
  const old = desks.get(owner);
  desks.set(owner, port); // 先登记新端口，再让旧端口退出，旧回调不能影响新绑定的读取页。
  if (old && old !== port) old.disconnect();
  port.onDisconnect.addListener(() => {
    if (desks.get(owner) !== port) return; // 已被替换的旧工作台不再拥有清理权。
    desks.delete(owner);
    // 端口也可能因服务线程休眠而断开；只在明确取消、页面关闭或绑定失效时回收读取页。
  });
  ownerTab(owner).catch(() => { if (desks.get(owner) === port) notifyLost(port); }); // 重连时若来源确实已消失，也明确告诉工作台。
});

chrome.tabs.onRemoved.addListener(tabId => {
  for (const job of reading.values()) if (job.tabId === tabId) cancelRead(job); // 用户关闭正在使用的读取页时终止任务。
  bindingsReady.then(() => {
    const source = deskToSource.get(tabId) ?? tabId, desk = sourceToDesk.get(source); // 只处理会话内已经登记的真实绑定。
    if (desk !== undefined) return sourceQueue(source, () => detach(source, desk, tabId === source));
  }).catch(() => {}); // 关闭任一侧就清理双向映射与私有读取页，保留已交给用户的官方操作页。
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url && !["loading", "complete"].includes(change.status)) return; // 普通焦点切换不会改变绑定，也不会中断读取。
  if (change.status === "loading" || change.status === "complete") {
    for (const job of reading.values()) if (job.tabId === tabId && job.awaitingReload) job.awaitingReload = false; // 只确认本标签已重新导航。
  }
  bindingsReady.then(() => {
    const source = deskToSource.get(tabId) ?? tabId, desk = sourceToDesk.get(source);
    if (desk === undefined) return; // 不检查其他标签的页面或内容。
    if (change.status === "loading" && tabId === desk) {
      closeReader(desk).catch(() => {}); // 工作台的主文档真正刷新或导航，停止旧文档的采集；仅切换焦点或线程休眠不会到这里。
    }
    if (!change.url && change.status !== "complete") return; // 来源普通重载继续保留绑定，只在提交后检查看到的页面。
    return sourceQueue(source, async () => {
      if (sourceToDesk.get(source) !== desk) return; // 绑定已经更新，丢弃旧事件。
      if (tabId === source) {
        try { await sourceTab(source); } catch { await detach(source, desk, true); }
      } else if (!await realDesk(await chrome.tabs.get(desk).catch(() => null))) {
        await detach(source, desk, false); // 用户把原工作台改用作其他页面。
      }
    });
  }).catch(() => {});
});

importScripts("toolbar.js"); // 工具栏上的扩展入口由启动模块管理。
