import test from "node:test"; // 使用 Node 自带的离线测试工具。
import assert from "node:assert/strict"; // 将实际顺序与预期逐条比较。
import { orderByCost } from "../extension/cost-sort.js"; // 使用工作台实际加载的排序函数。

const rowsFor = prices => prices.map((cost, id) => ({ access: "metadata", product: { id, cost } })); // 生成不含商家或账号信息的模拟行。
const ids = (rows, order) => orderByCost(rows, order).map(row => row.product.id); // 通过原始标识检查是否错位或丢行。

test("数字、全角金额、千位分隔符和小数均按金额排序", () => {
  const rows = rowsFor(["35元", "0.03元", "￥１，２００.５０ 元", "¥ 9.9", 0, "10元", "人民币 2 元"]); // 混合数字和带货币单位的原表写法。
  assert.deepEqual(ids(rows, "ascending"), [4, 1, 6, 3, 5, 0, 2]); // 低价在前，零值也有效。
  assert.deepEqual(ids(rows, "descending"), [2, 0, 5, 3, 6, 1, 4]); // 高价在前，金额以数值为准。
});

test("缺价和仅标题行始终在末尾，不能借用其他价格", () => {
  const rows = rowsFor(["—", null, "待补读", "8元", "", "5-20元", "1,2元", "0.01元", "7元", undefined]); // 不明确的值不能按零处理。
  rows[7].access = "title"; // 标题行即使残留旧字段也无权按价格排列。
  rows[1].product.baseCost = "10元"; // 其他价格列不能补充缺失的我的成本价。
  rows[1].product.linkedDetail = "销售价 0.5 元"; // 对接说明中的数字也不参与排序。
  const tail = [0, 1, 2, 4, 5, 6, 7, 9]; // 所有未知项保留进入排序前的顺序。
  assert.deepEqual(ids(rows, "ascending"), [8, 3, ...tail]); // 升序检查。
  assert.deepEqual(ids(rows, "descending"), [3, 8, ...tail]); // 降序也不反转未知项。
});

test("同价稳定，恢复默认顺序不更改目录或商品定位对象", () => {
  const rows = rowsFor(["2元", "10元", "2.00元", 2]); // 当前相对顺序代表原有匹配相关度。
  const copy = structuredClone(rows); // 对照排序前的数据。
  assert.deepEqual(ids(rows, "descending"), [1, 0, 2, 3]); // 相同金额不倒序。
  assert.equal(orderByCost(rows, "ascending")[1], rows[2]); // 保留原行引用。
  assert.deepEqual(ids(rows, "none"), [0, 1, 2, 3]); // 关闭排序。
  assert.deepEqual(ids(rows, undefined), [0, 1, 2, 3]); // 旧版没有保存过排序方向。
  assert.deepEqual(rows, copy); // 不改动输入对象或数组。
});

test("先排全部命中商品，再按每页 35 条展示", () => {
  const rows = rowsFor(Array.from({ length: 977 }, (_, i) => (977 - i) + "元")); // 构造 28 页逆序数据。
  const ordered = orderByCost(rows, "ascending"); // 跨页比较应覆盖最后一页最便宜的商品。
  assert.equal(ordered[0].product.cost, "1元"); // 末行可以排到首页首位。
  assert.equal(ordered[34].product.cost, "35元"); // 第一页最后一行。
  assert.equal(ordered[35].product.cost, "36元"); // 第二页第一行。
  assert.equal(ordered.at(-1).product.cost, "977元"); // 原首页首行可以排到最后。
  assert.deepEqual(orderByCost([], "descending"), []); // 空查询结果也可切换方向。
});
