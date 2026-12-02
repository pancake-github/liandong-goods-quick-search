// 便签窗口与商品目录分开；所有输入仅在本机读写。
import { loadNotes, saveNote, deleteNote, exportNotes, importNotes } from "./notes-store.js"; // 单独的存储接口保证目录更新不会删除便签。

const byId = id => document.getElementById(id); // 只读取静态页面定义的控件。
const list = byId("notes-list"), title = byId("note-title"), body = byId("note-body"); // 复用编辑节点，保留输入和选区。
const palette = ["#26332c", "#ba3d37", "#2b678d", "#247856", "#8a58a0"]; // 所选文字只使用固定的安全色板。
const backgrounds = ["yellow", "cream", "pink", "green", "blue"]; // 每张便签的背景色来自固定选项。
const fontSizes = ["12px", "14px", "16px", "18px", "24px", "32px"]; // 编辑命令的数字与允许保存的像素字号一一对应。
const colorsByRgb = new Map(palette.map(value => [value, `rgb(${parseInt(value.slice(1,3),16)}, ${parseInt(value.slice(3,5),16)}, ${parseInt(value.slice(5,7),16)})`])); // 将浏览器返回的 rgb 颜色映射为稳定十六进制。
let notes = [], current = null, dirty = false, busy = false, savedRange = null; // 当前对象保留其版本，以免覆盖其他窗口的编辑。

function report(message, error = false) { // 保存错误与正常提示使用同一个状态区域。
  byId("status").textContent = message; // 不把用户输入当成 HTML。
  byId("status").classList.toggle("error", error); // 错误颜色便于辨认。
}
function safeColor(value) { // 只接受预设颜色，杜绝导入中的任意 CSS。
  const input = String(value || "").trim().toLowerCase(); // 清理颜色中的首尾空格。
  for (const [hex,rgb] of colorsByRgb) if (input === hex || input === rgb || input.replace(/\s/gu, "") === rgb.replace(/\s/gu, "")) return hex; // 兼容浏览器将十六进制转为 rgb。
  return ""; // 非预设值不保留样式。
}
function sanitized(html) { // 只重建有限的文字标签，不能引入链接、图片或脚本。
  const template = document.createElement("template"); // 模板内容在解析时不会执行脚本。
  template.innerHTML = String(html || ""); // 所有节点必须再次经过白名单重建。
  const target = document.createElement("div"); // 作为安全内容的临时容器。
  const forbidden = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "IMG", "LINK", "META"]); // 不保留可执行或外部资源节点。
  function copy(source, into) { // 递归保留文字及有限格式。
    for (const item of source.childNodes) { // 按原顺序处理内容。
      if (item.nodeType === Node.TEXT_NODE) { into.append(document.createTextNode(item.nodeValue || "")); continue; } // 文本永远不被当作标记执行。
      if (item.nodeType !== Node.ELEMENT_NODE || forbidden.has(item.tagName)) continue; // 丢弃注释及危险节点。
      const tag = item.tagName; // 根据标签选择安全格式。
      if (tag === "BR") { into.append(document.createElement("br")); continue; } // 换行单独保留。
      let element = null; // 无格式节点只展开其文字子节点。
      if (["B", "STRONG"].includes(tag)) element = document.createElement("b"); // 粗体统一为 b。
      else if (["DIV", "P"].includes(tag)) element = document.createElement(tag.toLowerCase()); // 保留自然段和换行。
      else if (["SPAN", "FONT"].includes(tag)) { // 浏览器加颜色可能生成 span 或 font。
        const color = safeColor(item.style?.color || item.getAttribute("color")); // 从样式或旧式 color 属性提取安全颜色。
        const legacySize = Number(item.getAttribute("size")); // Chromium 的原生字号命令使用 font size 属性。
        const size = fontSizes.includes(item.style?.fontSize) ? item.style.fontSize : Number.isInteger(legacySize) && legacySize >= 1 && legacySize <= fontSizes.length ? fontSizes[legacySize - 1] : ""; // 白名单外的字号不保留。
        if (color || size) { element = document.createElement("span"); element.setAttribute("style", [color && `color:${color}`, size && `font-size:${size}`].filter(Boolean).join(";")); } // 同时保留颜色和字号，供存储层重新验证。
      }
      if (element) { into.append(element); copy(item, element); } else copy(item, into); // 不认识的标签仅保留可见文字。
    }
  }
  copy(template.content, target); // 所有内容经重建后再允许显示或存储。
  return target; // 返回 DOM 节点以同时获取安全 HTML 和文本。
}
function plainText(container) { // 从安全节点生成用于检索和预览的文字。
  let output = ""; // 将换行与段落保留下来。
  function visit(parent) { for (const child of parent.childNodes) { // 遍历文本与段落结构。
    if (child.nodeType === Node.TEXT_NODE) output += child.nodeValue || ""; // 原样记录文字。
    else if (child.nodeType === Node.ELEMENT_NODE) { // 格式节点本身不产生内容。
      if (child.tagName === "BR") output += "\n"; // 显式换行保留。
      else { if (["DIV", "P"].includes(child.tagName) && output && !output.endsWith("\n")) output += "\n"; visit(child); } // 段落之间保留分隔。
    }
  } }
  visit(container); return output.trim(); // 不把首尾空白作为备注内容。
}
function fold(value) { return String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/gu, ""); } // 搜索忽略空白、大小写和全半角。
function matches(text, query) { // 支持连续匹配和按顺序隔字匹配。
  const haystack = fold(text), needle = fold(query); // 标题与正文以同一规则检索。
  if (!needle || haystack.includes(needle)) return true; // 空查询和连续匹配直接命中。
  let offset = 0; // 保存下一次查找的起点。
  for (const character of needle) { const found = haystack.indexOf(character, offset); if (found < 0) return false; offset = found + character.length; } // 按顺序查找每个字符。
  return true; // 所有字符均按顺序找到。
}
function noteText(note) { return typeof note.contentText === "string" ? note.contentText : plainText(sanitized(note.contentHtml)); } // 兼容历史备份缺少纯文本字段。
function setBusy(value) { // 写入期间避免切换或重复提交。
  busy = value; // 供列表及新建入口复核。
  for (const id of ["save-note", "delete-note", "new-note", "empty-new", "export-notes", "import-notes", "bold", "text-size", "text-color", "note-color", "note-title"]) byId(id).disabled = value; // 完成后统一恢复。
  body.contentEditable = value ? "false" : "true"; // 防止保存期间输入被异步回执覆盖。
}
function changed() { if (!current || busy) return; dirty = true; byId("save-state").textContent = "尚未保存"; } // 只在编辑内容发生变化时标记。
function confirmDiscard() { return !dirty || window.confirm("当前便签有未保存的修改，放弃修改并继续吗？"); } // 切换、删除和导入前保护未保存文本。
function renderList() { // 每次搜索或保存只重建左侧卡片。
  const query = byId("search").value; // 获取用户当前搜索词。
  const filtered = notes.filter(note => matches(`${note.title || ""}\n${noteText(note)}`, query)); // 同时按商家标题和正文匹配。
  byId("count").textContent = query.trim() ? `${filtered.length} / ${notes.length} 条` : `${notes.length} 条`; // 区分匹配数与总条数。
  list.replaceChildren(); // 清除旧列表节点，不修改编辑框。
  if (!filtered.length) { const empty = document.createElement("p"); empty.className = "list-empty"; empty.textContent = notes.length ? "没有找到匹配的便签。" : "还没有便签，点击右上方新建。"; list.append(empty); return; } // 空态给出明确说明。
  for (const note of filtered) { // 每个便签独立展示和选择。
    const item = document.createElement("button"), heading = document.createElement("strong"), preview = document.createElement("span"); // 按钮与文本均由本地创建。
    item.type = "button"; item.className = "note-item"; item.dataset.id = note.id; item.dataset.color = backgrounds.includes(note.color) ? note.color : "yellow"; // 背景采用固定色板。
    item.classList.toggle("selected", note.id === current?.id); heading.textContent = note.title?.trim() || "未命名便签"; // 标题作为纯文本显示。
    preview.className = "preview"; preview.textContent = noteText(note) || "暂无内容"; // 预览不运行便签中的格式或链接。
    item.append(heading, preview); item.addEventListener("click", () => { if (!busy && note.id !== current?.id && confirmDiscard()) openNote(note); }); list.append(item); // 切换前保护未保存修改。
  }
}
function openNote(note) { // 安全地把已保存内容放入编辑器。
  current = note ? { ...note } : { title:"", contentHtml:"", color:"yellow" }; // 新便签未保存时没有 id。
  dirty = false; savedRange = null; // 进入另一张便签时清空选区与未保存标记。
  title.value = current.title || ""; body.replaceChildren(...sanitized(current.contentHtml).childNodes); // 插入前重新净化缓存里的内容。
  byId("note-color").value = backgrounds.includes(current.color) ? current.color : "yellow"; body.dataset.color = byId("note-color").value; // 应用整张便签的安全背景色。
  byId("editor-empty").hidden = true; byId("editor-card").hidden = false; // 显示编辑区。
  byId("delete-note").hidden = !current.id; byId("save-state").textContent = current.id ? "已保存" : "新便签"; // 新记录不显示删除按钮。
  byId("updated").textContent = current.updatedAt ? `更新于 ${new Date(current.updatedAt).toLocaleString("zh-CN", {hour12:false})}` : ""; // 只显示已保存记录的真实时间。
  report(""); renderList(); // 重绘选中状态并清除旧提示。
}
function selectionInside() { // 保存位于备注正文中的最新文字选区。
  const selection = window.getSelection(); // 浏览器提供当前文档选区。
  if (selection?.rangeCount && body.contains(selection.anchorNode) && body.contains(selection.focusNode)) savedRange = selection.getRangeAt(0).cloneRange(); // 工具栏获取焦点后仍能对原选区操作。
}
function format(command, value) { // 格式按钮仅作用于备注编辑框内的选区。
  if (!current || busy || !savedRange || savedRange.collapsed || !body.contains(savedRange.commonAncestorContainer)) { report("请先在备注内容中选中需要调整的文字。", true); return; } // 未选中文字时不改变下一次输入的格式。
  body.focus(); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(savedRange); // 恢复因点击工具栏失去的选区。
  document.execCommand(command, false, value); // Chromium 在当前受控内容编辑区内执行原生文字格式操作。
  selectionInside(); changed(); report(""); // 后续保存时还会重新清理标签和颜色。
}
async function saveCurrent() { // 通过独立存储事务保存一条便签。
  if (!current || busy) return; // 防止重复保存。
  const clean = sanitized(body.innerHTML), text = plainText(clean); // 保存前仅保留安全格式和可搜索文字。
  const payload = { ...current, title:title.value.trim(), contentHtml:clean.innerHTML, contentText:text, color:byId("note-color").value }; // 版本号 updatedAt 随已有记录带回。
  if (!payload.title && !text) { report("请先填写标题或备注内容。", true); return; } // 空便签无需占用存储。
  setBusy(true); report("正在保存…"); // 明确显示保存过程。
  try { // 持久化成功后先更新当前版本，避免后续列表读取失败导致重复创建。
    const saved = await saveNote(payload); // 只有事务完成后才返回已保存记录。
    notes = [saved, ...notes.filter(note => note.id !== saved.id)]; openNote(saved); // 即使列表刷新失败也立即保留真实保存结果。
    try { notes = await loadNotes(); renderList(); report("便签已保存。"); } // 正常情况下刷新其他窗口可能加入的便签。
    catch { report("便签已保存，但列表暂未刷新；请重新打开便签窗口。", true); } // 不把已保存的记录误报成保存失败。
  } catch (error) { dirty = true; byId("save-state").textContent = "尚未保存"; report(error?.message || "保存失败，内容仍在编辑框中。", true); } // 写入失败保留正文供重试。
  finally { setBusy(false); } // 无论成功还是失败都可继续编辑。
}
async function removeCurrent() { // 删除前必须得到明确确认。
  if (!current?.id || busy || !window.confirm("确定删除这张便签吗？删除后无法从本机恢复。")) return; // 避免误删持久数据。
  setBusy(true); report("正在删除…"); // 不允许重复操作。
  try { await deleteNote(current.id, current.updatedAt); notes = await loadNotes(); current = null; dirty = false; byId("editor-card").hidden = true; byId("editor-empty").hidden = false; renderList(); report("便签已删除。"); } // 成功后才从界面移除。
  catch (error) { report(error?.message || "删除失败，请重试。", true); } // 冲突或故障不隐藏原便签。
  finally { setBusy(false); }
}
async function exportBackup() { // 用户主动选择导出，未保存内容不会伪装成已备份。
  if (busy || (dirty && !window.confirm("当前修改尚未保存，备份只包含已保存的便签。继续导出吗？"))) return; // 说明备份范围。
  setBusy(true); try { const data = await exportNotes(); const url = URL.createObjectURL(new Blob([data], {type:"application/json;charset=utf-8"})); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `链动备注便签-${new Date().toISOString().slice(0,10)}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); report("已导出备份文件，请妥善保存。"); } // 备份只下载到用户本机。
  catch (error) { report(error?.message || "导出失败，请重试。", true); } finally { setBusy(false); }
}
async function importBackup(file) { // 导入总是追加，避免覆盖现有便签。
  if (!file || busy) return; // 没有选择文件时不做任何事。
  if (file.size > 10 * 1024 * 1024) { report("备份文件超过 10 MB，请选择较小的备份。", true); return; } // 防止错误文件占用大量内存。
  if (!confirmDiscard()) return; // 导入前避免丢弃当前编辑。
  if (!window.confirm("导入会把备份中的便签追加到现有列表，不覆盖现有便签。继续吗？")) return; // 解释追加行为。
  setBusy(true); report("正在导入…"); // 单次操作期间禁用其他写入。
  try { const imported = await importNotes(await file.text()); notes = await loadNotes(); current = null; dirty = false; byId("editor-card").hidden = true; byId("editor-empty").hidden = false; renderList(); report(`已导入 ${imported} 条便签。`); } // 成功后显示更新后的列表。
  catch (error) { report(error?.message || "导入失败，请检查备份文件。", true); } // 保留当前编辑内容和原列表。
  finally { setBusy(false); byId("import-file").value = ""; } // 允许再次选择同一文件。
}

byId("new-note").addEventListener("click", () => { if (!busy && confirmDiscard()) { openNote(null); title.focus(); } }); // 创建新便签前检查未保存内容。
byId("empty-new").addEventListener("click", () => { if (!busy && confirmDiscard()) { openNote(null); title.focus(); } }); // 空页面也提供同样的新建入口。
byId("search").addEventListener("input", renderList); // 输入时即时模糊筛选。
title.addEventListener("input", changed); body.addEventListener("input", changed); // 标题和正文修改都需显式保存。
body.addEventListener("paste", event => { event.preventDefault(); document.execCommand("insertText", false, event.clipboardData?.getData("text/plain") || ""); }); // 粘贴采用纯文本，避免从网页带入脚本和外部资源。
body.addEventListener("drop", event => event.preventDefault()); // 拒绝拖入任意网页对象或文件。
document.addEventListener("selectionchange", selectionInside); // 在工具栏获取焦点前保存正文选区。
byId("bold").addEventListener("mousedown", event => event.preventDefault()); // 鼠标点击加粗时不破坏所选文字。
byId("bold").addEventListener("click", () => format("bold", null)); // 允许键盘和鼠标执行加粗。
byId("text-size").addEventListener("change", event => { if (event.target.value) format("fontSize", event.target.value); event.target.value = ""; }); // 所选字号仅作用于正文选区，恢复提示以支持连续使用相同字号。
byId("text-color").addEventListener("change", event => format("foreColor", event.target.value)); // 对已选文字应用预设颜色。
byId("note-color").addEventListener("change", event => { body.dataset.color = event.target.value; changed(); }); // 背景色应用于整张便签。
byId("save-note").addEventListener("click", () => void saveCurrent()); // 用户明确保存当前便签。
byId("delete-note").addEventListener("click", () => void removeCurrent()); // 删除需要浏览器确认。
byId("export-notes").addEventListener("click", () => void exportBackup()); // 仅在用户点击时导出本地备份。
byId("import-notes").addEventListener("click", () => { if (!busy) byId("import-file").click(); }); // 打开本地备份选择器。
byId("import-file").addEventListener("change", event => { const file = event.target.files?.[0]; event.target.value = ""; void importBackup(file); }); // 选中后读取并追加；取消也允许再次选择同一文件。
window.addEventListener("beforeunload", event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } }); // 关闭窗口前保护尚未保存的编辑。
try { notes = await loadNotes(); renderList(); } catch (error) { report(error?.message || "无法读取本机便签，请重试。", true); } // 数据不可用时不创建虚假的空目录。
