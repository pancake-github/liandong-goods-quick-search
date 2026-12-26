// 仅比较工作台已经显示的“我的成本价”，不读取原站、缓存或其他价格列。
function amountOf(row) {
  if (row.access === "title") return null; // 仅显示标题的旧记录即使残留金额也视为缺价。
  const text = String(row.product.cost ?? "").normalize("NFKC").trim(); // 统一全角数字和货币符号，保留真实的零元。
  const match = /^(?:(?:¥|人民币|CNY|RMB)\s*)?([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*元?$/iu.exec(text); // 只接受单个金额，避免把区间或说明中的数字当作价格。
  if (!match) return null; // 空白、横线和无法确定的金额排在已标价商品之后。
  const amount = Number(match[1].replaceAll(",", "")); // 去除已核对的千位分隔符，保留小数精度。
  return Number.isFinite(amount) ? amount : null; // 超出数值范围时不参与比价。
}

export function orderByCost(rows, order) {
  if (order !== "ascending" && order !== "descending") return rows; // 默认沿用原来的搜索相关度和目录顺序。
  const direction = order === "ascending" ? 1 : -1; // 仅对可比较的价格切换方向。
  const priced = rows.map(row => ({ row, amount: amountOf(row) })); // 每条命中记录只解析一次，不改写商品或缓存。
  priced.sort((a, b) => {
    if (a.amount === b.amount) return 0; // 稳定排序让同价、同为缺价的结果都保留原相对顺序。
    if (a.amount === null) return 1; // 左侧未标价时放到末尾。
    if (b.amount === null) return -1; // 降序也不把未知金额当作高价。
    return direction * (a.amount - b.amount); // 按数值比较，例如 2 元在 10 元之前。
  });
  return priced.map(item => item.row); // 保留原始行对象及其定位标识，交给原有分页器。
}
