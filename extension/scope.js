// 只索引官方商品表中可见的商品名称和状态字段，不读取商品详情。
(() => {
  const version = 3, revision = 8; // 结构兼容旧目录；修订号使缺少对接细节的旧记录进入补读。
  const omissionLabels = Object.freeze({
    missing_title: "无有效商品名称", account_credentials: "账号交付或登录凭据",
    verification_service: "接码、代验或预绑服务", unauthorized: "未授权软件或违规渠道",
    sensitive_text: "标题含敏感原文"
  }); // 保留历史原因代码，供旧缓存迁移时识别，新的目录不按商品内容过滤。
  const metadata = Object.freeze({ access: "metadata", reason: null }); // 每个商品只授予读取列表元数据的权限。
  const missing = Object.freeze({ access: false, reason: "missing_title" }); // 没有名称无法执行名称搜索和身份核验。
  function merchantDisplayName(raw) {
    if (typeof raw !== "string") return ""; // 官方联系单元格不含昵称时不补造名称。
    const label = raw.replace(/\s+/gu, " ").trim(); // 保留昵称内部单词之间的空格。
    const tail = /(?:对接[码馬马碼]|联系\s*TA|(?:联系|客服)?(?:微信(?:号)?|QQ(?:号|群)?|电话(?:号码)?|手机(?:号(?:码)?)?|(?:电子)?邮箱|Telegram|TG)(?:\s*[:：]|\s+(?=@?[\w.+-]{3,}))|https?:\/\/|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})/iu; // 联系方式不属于商家昵称。
    const start = label.search(tail); // 确认联系人信息的起始位置。
    const name = start < 0 ? label : label.slice(0, start).replace(/[\s（(【\[|｜·,，;；:：/\-—]+$/gu, "").trim(); // 截取昵称并去除尾部标点。
    if (!name || /^\+?[\d ()-]{7,}$/u.test(name)) return ""; // 纯电话号码不登记为昵称。
    return name; // 搜索时再进行大小写归一化。
  }
  const inspect = product => typeof product?.name === "string" && product.name.trim() ? metadata : missing; // 不按商品类型或标题内容排除官方行。
  const classify = product => inspect(product).access; // 保持缓存与页面适配器使用同一个判定。
  const allowed = product => Boolean(classify(product)); // 仅有效商品名称能参与搜索。
  const canOpenMetadataItem = () => false; // 列表检索不授予打开商品详情或交易入口的权限。
  globalThis.GoodsScope = Object.freeze({ inspect, classify, allowed, canOpenMetadataItem, omissionLabels, merchantDisplayName, version, revision }); // 保持原接口兼容。
})();
