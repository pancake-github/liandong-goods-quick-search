// 便签使用独立数据库，与货源目录及其自动缓存清理完全分开。
const DATABASE = "linked-goods-personal-notes"; // 固定数据库名称，更新扩展不会改变已有便签。
const STORE = "notes"; // 每条便签独立保存，不因另一条的修改而覆盖。
const VERSION = 1; // 导出的备份使用相同的结构版本。
const MAX_HTML = 1024 * 1024; // 限制单条内容大小，避免无意粘贴过大的富文本。
const MAX_BACKUP = 20 * 1024 * 1024; // 限制单次导入文件大小，避免浏览器失去响应。
const colors = new Set(["yellow", "cream", "pink", "green", "blue"]); // 背景只接受界面提供的颜色。
const textColors = new Set(["#26332c", "#ba3d37", "#2b678d", "#247856", "#8a58a0"]); // 文本颜色只接受安全预设。
const fontSizes = new Set(["12px", "14px", "16px", "18px", "24px", "32px"]); // 文字大小只接受界面提供的安全预设。
let connection; // 同一个页面重复访问时复用数据库连接。

function database() {
  if (connection) return connection; // 已打开或正在打开时共用同一结果。
  connection = new Promise((resolve, reject) => { // IndexedDB 请求失败时明确通知调用方。
    const request = indexedDB.open(DATABASE, 1); // 此数据库不在商品目录的存储空间或清理规则中。
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" }); // ID 是唯一主键。
    request.onsuccess = () => { // 成功后处理来自其他页面的后续数据库升级。
      const db = request.result; // 本次连接属于独立便签库。
      db.onversionchange = () => { db.close(); connection = null; }; // 关闭旧连接，避免阻塞升级。
      resolve(db); // 将连接交给后续事务。
    };
    request.onerror = () => { connection = null; reject(new Error("无法打开本地便签，请检查浏览器存储。")); }; // 不误报保存成功。
    request.onblocked = () => { connection = null; reject(new Error("便签数据库被其他页面占用，请关闭其他便签窗口后重试。")); }; // 避免无限等待升级。
  });
  return connection; // 共享打开过程和最终连接。
}

function completion(tx) {
  return new Promise((resolve, reject) => { // 只在事务真正提交后报告成功。
    tx.oncomplete = () => resolve(); // 提交成功表示本地记录已写入。
    tx.onabort = () => reject(tx.failure || tx.error || new Error("便签保存失败，请检查浏览器存储空间。")); // 冲突和空间不足都交给界面提示。
    tx.onerror = () => {}; // 事务中止统一由 onabort 处理。
  });
}

function cleanContent(html) {
  if (typeof html !== "string" || html.length > MAX_HTML) throw new Error("便签内容无效或超过单条大小限制。"); // 未保存的过长内容由界面保留。
  const template = document.createElement("template"); // 在未连接文档的模板中解析，避免加载或执行输入内容。
  template.innerHTML = html; // 内容随后逐节点重建，不直接展示原始 HTML。
  const output = document.createElement("div"); // 只向独立容器写入白名单节点。
  const allowed = new Set(["B", "STRONG", "BR", "DIV", "P", "SPAN"]); // 便签仅需要文字、加粗和换行。
  function copy(node, parent) {
    if (node.nodeType === Node.TEXT_NODE) { parent.append(document.createTextNode(node.nodeValue || "")); return; } // 普通文字始终作为文字保留。
    if (node.nodeType !== Node.ELEMENT_NODE) return; // 注释及其他非元素节点不参与渲染。
    if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "TEMPLATE"].includes(node.tagName)) return; // 不保留可执行或隐藏的富内容。
    let target = parent; // 未识别的普通容器只保留其文字及安全子节点。
    if (allowed.has(node.tagName)) { // 只创建已允许的标签，并忽略全部事件和链接属性。
      const tag = node.tagName === "STRONG" ? "b" : node.tagName.toLowerCase(); // 把加粗统一成 b 标签。
      target = document.createElement(tag); // 所有节点均新建，不继承源节点属性。
      if (tag === "span") { // 文字颜色和字号仅允许有限的明确预设。
        let color = "", size = ""; // 分别保留已经通过校验的颜色与字号。
        for (const declaration of (node.getAttribute("style") || "").split(";")) { // 独立检查每一条声明，不复制其他样式。
          const match = declaration.trim().match(/^(color|font-size)\s*:\s*(#[0-9a-f]{6}|\d+px)$/iu); // 只允许简单十六进制色值和像素，不接受函数、链接或附加声明。
          if (!match) continue; // 无法识别或含不安全内容的声明直接丢弃。
          const name = match[1].toLowerCase(), value = match[2].toLowerCase(); // 统一大小写后检查白名单。
          if (name === "color" && textColors.has(value)) color = value; // 不允许任意颜色或样式。
          if (name === "font-size" && fontSizes.has(value)) size = value; // 不允许任意字号或单位。
        }
        const safe = [color && `color:${color}`, size && `font-size:${size}`].filter(Boolean).join(";"); // 从已验证字段重新生成样式，不保留原始文本。
        if (safe) target.setAttribute("style", safe); // 两种格式可单独或一起保存。
      }
      parent.append(target); // 将新建的安全节点附到安全容器。
    }
    for (const child of node.childNodes) copy(child, target); // 递归重建子节点。
  }
  for (const child of template.content.childNodes) copy(child, output); // 不把未净化的节点加入页面。
  let searchText = ""; // 从净化结果派生搜索和预览文字，不信任外部提供的字段。
  function textOf(parent) { // 保留显式换行及块级段落之间的分隔。
    for (const child of parent.childNodes) { // 按内容先后顺序读取。
      if (child.nodeType === Node.TEXT_NODE) searchText += child.nodeValue || ""; // 文本节点原样追加。
      else if (child.nodeType === Node.ELEMENT_NODE && child.tagName === "BR") searchText += "\n"; // 显式换行保留。
      else if (child.nodeType === Node.ELEMENT_NODE) { // 其他安全元素递归展开。
        if (["DIV", "P"].includes(child.tagName) && searchText && !searchText.endsWith("\n")) searchText += "\n"; // 段落间插入换行。
        textOf(child); // 把文字样式内部的文本一并读取。
      }
    }
  }
  textOf(output); // 所有文字均来自已净化的节点。
  return { html: output.innerHTML, text: searchText.trim() }; // 返回可安全渲染的 HTML 与全文检索文字。
}

function validated(note) {
  if (!note || typeof note !== "object" || Array.isArray(note)) throw new Error("便签内容格式不正确。"); // 防止意外保存非对象。
  if (typeof note.title !== "string" || note.title.length > 500) throw new Error("便签标题不能超过 500 个字符。"); // 空标题允许，显示名由界面决定。
  if (!colors.has(note.color)) throw new Error("便签背景颜色无效。"); // 不允许从备份导入任意样式。
  const content = cleanContent(note.contentHtml); // 每一次保存和导入都独立净化内容。
  return { title: note.title, contentHtml: content.html, contentText: content.text, color: note.color }; // 不保留额外的外部属性。
}

function validId(id) { return typeof id === "string" && /^[0-9a-z-]{1,80}$/iu.test(id); } // 只接受应用自己的无歧义标识。

export async function loadNotes() {
  const db = await database(), tx = db.transaction(STORE, "readonly"); // 一次读取便签快照，避免混入目录缓存。
  const done = completion(tx), request = tx.objectStore(STORE).getAll(); // 数据由本地浏览器读取。
  const reading = new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); // 不吞掉读取失败。
  const [notes] = await Promise.all([reading, done]); // 同时处理请求与事务失败，且事务结束后才返回。
  return notes.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)); // 最近修改的便签排在前面。
}

export async function saveNote(note) {
  const fields = validated(note); // 保存前先校验并净化，失败时旧记录不受影响。
  const creating = note.id === undefined || note.id === null || note.id === ""; // 不提供 ID 时创建新条目。
  if (!creating && (!validId(note.id) || !Number.isSafeInteger(note.updatedAt))) throw new Error("便签版本无效，请重新打开后再编辑。"); // 更新必须携带原始版本。
  const id = creating ? crypto.randomUUID() : note.id; // 新条目使用浏览器生成的唯一 ID。
  const db = await database(), tx = db.transaction(STORE, "readwrite"), store = tx.objectStore(STORE), done = completion(tx); // 判断版本与写入处于同一事务。
  let saved; // 保存成功后返回完整记录及新的版本。
  if (creating) { // 新记录不使用界面或导入文件中的时间戳。
    const now = Date.now(); // 创建和修改时间使用本机当前时间。
    saved = { id, ...fields, createdAt: now, updatedAt: now }; // 一条便签对应一个数据库对象。
    store.add(saved); // 万一 ID 冲突，事务失败而不会覆盖旧记录。
  } else {
    const request = store.get(id); // 在写入事务内读取最新的持久化版本。
    request.onsuccess = () => { // 数据库请求依次完成，比较与修改保持原子性。
      const current = request.result; // 只接受与界面加载版本一致的现有记录。
      if (!current || current.updatedAt !== note.updatedAt) { tx.failure = new Error("便签已在其他窗口修改或删除，请先复制未保存内容，再重新打开便签。"); tx.abort(); return; } // 不覆盖其他窗口的内容。
      const now = Math.max(Date.now(), current.updatedAt + 1); // 快速连续保存也产生不同版本，兼容系统时钟回拨。
      saved = { id, ...fields, createdAt: current.createdAt, updatedAt: now }; // 保留创建时间并替换内容。
      store.put(saved); // 覆盖同一 ID 的记录。
    };
  }
  await done; // 浏览器拒绝写入时不会返回伪成功。
  return saved; // 界面用返回版本进行后续编辑。
}

export async function deleteNote(id, expectedUpdatedAt) {
  if (!validId(id) || !Number.isSafeInteger(expectedUpdatedAt)) throw new Error("便签版本无效，请重新打开后再删除。"); // 删除必须确认要删除的记录和版本。
  const db = await database(), tx = db.transaction(STORE, "readwrite"), store = tx.objectStore(STORE), done = completion(tx); // 校验与删除同一事务完成。
  const request = store.get(id); // 检查是否已被其他窗口更新或删除。
  request.onsuccess = () => { // 只有仍匹配的版本才删除。
    if (!request.result || request.result.updatedAt !== expectedUpdatedAt) { tx.failure = new Error("便签已在其他窗口修改或删除，请重新打开后再操作。"); tx.abort(); return; } // 避免删除别人刚刚更新的内容。
    store.delete(id); // 用户确认后删除该条记录。
  };
  await done; // 失败时界面仍可保留并重新载入。
}

export async function exportNotes() {
  const notes = await loadNotes(); // 使用同一份本地快照生成备份。
  return JSON.stringify({ format: "linked-goods-notes", version: VERSION, notes }, null, 2); // 明确格式版本，供后续导入校验。
}

export async function importNotes(json) {
  if (typeof json !== "string" || json.length > MAX_BACKUP) throw new Error("备份文件过大或格式无效。"); // 不解析超出上限的输入。
  let backup; // 保存经过 JSON 解析后的备份内容。
  try { backup = JSON.parse(json); } catch { throw new Error("无法解析便签备份，请选择正确的 JSON 文件。"); } // JSON 无效时不写入。
  if (backup?.format !== "linked-goods-notes" || backup.version !== VERSION || !Array.isArray(backup.notes) || backup.notes.length > 10000) throw new Error("便签备份格式或版本不受支持。"); // 拒绝未知格式和过大批次。
  const prepared = backup.notes.map(validated); // 先完整检查并净化全部便签，任何一条错误均不写入。
  if (!prepared.length) return 0; // 空备份无需创建写入事务。
  const db = await database(), tx = db.transaction(STORE, "readwrite"), store = tx.objectStore(STORE), done = completion(tx); // 所有记录作为单个事务导入。
  for (const fields of prepared) { // 所有导入便签始终使用新的 ID。
    const now = Date.now(); // 导入副本按本机当前时间排列。
    store.add({ id: crypto.randomUUID(), ...fields, createdAt: now, updatedAt: now }); // 添加而不覆盖现有记录。
  }
  await done; // 空间不足等错误将整批回滚。
  return prepared.length; // 告知界面实际导入条数。
}
