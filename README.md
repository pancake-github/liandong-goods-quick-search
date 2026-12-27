# 链动小铺 商品快查工具

针对买家商品页面： [https://wzyp.cn/shop/qq987G](https://wzyp.cn/shop/qq987G)<br>
需要阅读商品详情，特殊情况支持远程！

**在链动小铺商家后台找货源、跨店比成本、定位原表，也能批量调整店铺商品。** 三款开源 Microsoft Edge 扩展可独立安装。只记得部分店名，或想知道哪些商家的商品还有库存，都可以从这里开始。

**[下载 00 新手整合包（含三款扩展和离线图解）](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/00-Liandong-All-in-One.zip)** · [分开下载](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest) · [安装方法](#安装) · [图文指南](https://pancake-github.github.io/liandong-goods-quick-search/)

解压后先打开 `00-安装图解.html`。三款可以单独使用，选哪款就加载哪个文件夹。

![链动小铺三款插件怎么选，01 商品快查比成本，02 货源商快查定位商家，03 货源广场找新货源。00 整合包按需安装](docs/images/00-choose-extension.png)

## 选择合适的工具

| 想做什么 | 单独下载与版本 | 在哪里打开 | 安装文件夹 |
| --- | --- | --- | --- |
| 跨店查商品、筛库存、按成本价排序 | [**01 商品快查 ↓**](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/01-Liandong-Product-Search.zip) [![商品快查当前版本](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fpancake-github%2Fliandong-goods-quick-search%2Fmain%2Fextension%2Fmanifest.json&query=%24.version&label=%E7%89%88%E6%9C%AC&color=5445c4)](extension/manifest.json) | 已关联货源商 → 商品快查 | [`extension/`](extension/) |
| 按昵称查找商家，定位到名单原行 | [**02 货源商快查 ↓**](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/02-Liandong-Supplier-Search.zip) [![货源商快查当前版本](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fpancake-github%2Fliandong-goods-quick-search%2Fmain%2Fsupplier-extension%2Fmanifest.json&query=%24.version&label=%E7%89%88%E6%9C%AC&color=5445c4)](supplier-extension/manifest.json) | 已关联货源商 → 货源商快查 | [`supplier-extension/`](supplier-extension/) |
| 找新货源、对接商品、批量改价和生成报表 | [**03 货源广场 ↓**](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/03-Liandong-Source-Square.zip) [![货源广场当前版本](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fpancake-github%2Fliandong-goods-quick-search%2Fmain%2Fsquare-extension%2Fmanifest.json&query=%24.version&label=%E7%89%88%E6%9C%AC&color=5445c4)](square-extension/manifest.json) | 我要对接货源 → 货源广场，或商品列表 → 商品批量工具 | [`square-extension/`](square-extension/) |

已安装两款快查的用户只需新增 `square-extension/`。点击版本徽章可查看对应的 `manifest.json`，徽章可能因缓存延迟更新。

<details>
<summary>点开展示三款插件的核心功能图</summary>

[![商品快查，一次搜索多家商品、筛库存、按成本价跨页排序，点商品名核对原表](docs/images/product-search.png)](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/01-Liandong-Product-Search.zip)

[下载 01 商品快查](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/01-Liandong-Product-Search.zip) · 货源 → 已关联货源商 → 商品快查

[![货源商快查，输入部分昵称找到已关联商家，区分重名并定位名单原行](docs/images/supplier-search.png)](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/02-Liandong-Supplier-Search.zip)

[下载 02 货源商快查](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/02-Liandong-Supplier-Search.zip) · 货源 → 已关联货源商 → 货源商快查

[![货源广场，浏览广场商家，搜索商品，预览后对接，批量调整售价、分类和上架状态](docs/images/source-square.png)](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/03-Liandong-Source-Square.zip)

[下载 03 货源广场](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/03-Liandong-Source-Square.zip) · 货源 → 我要对接货源 → 货源广场 ↗

</details>

> 本项目独立开发，与链动小铺没有官方从属关系。需要先登录自己的商家账号。**确认对接或提交批量修改会改变店铺数据**，请先核对商品、分类、价格和状态。

## 功能

### 货源广场

登录链动小铺商家后台，依次点「货源」→「我要对接货源」，在「已关联货源商」下方点 **货源广场 ↗**。扩展会在新标签页打开[链动小铺货源广场](https://wzyp.cn/merchant/my_parent/source_square)。侧栏收起时，也可以在「对接货源商」标题旁找到入口。

![链动小铺货源广场自动搜索，留空读取商家，输入关键词搜索商品](docs/images/04-square-search.png)

在 **货源增强搜索** 中选择「自动」。留空点击「读取商家」可浏览广场名片，输入关键词点击「搜索商品」默认查卡密。搜索文档模板这类资源时，可把搜索对象改为「资源」。还可选择「知识」「权益」，或在「商家」模式下按昵称筛选已读名片。

- **分段读取**　商品搜索每页最多 50 件，商家名片每页 20 家。指定起止页或每次读取 1 至 20 页，点「继续读取」追加下一批。例如搜索商品时读取第 2 页，对应第 51–100 件，末页以实际返回为准。
- **在已读结果中找**　按名称、价格、库存、上架和对接状态筛选商品。结果每页显示 20 条，排序、筛选和点「下一页」都在本地完成。点商家名进入该商家的商品表，点商品名可定位到对应行。
- **全屏看结果**　点「全屏」可隐藏 Edge 标签栏和地址栏。长列表滚到底时，面板自动放大并收起条件。回到顶部后向上滚三次，或点「返回筛选」恢复。按 `Esc` 可退出全屏。

<details>
<summary>读取进度、请求间隔与缺失名片</summary>

货源广场和商品批量工具会在每次调用链动接口前随机等待 1.2～2.2 秒。多个标签页依次执行，排队和网络响应时间另计。点击后按钮立即显示等待动效，多页读取时进度条按本批已读页数推进。使用「在已读结果中找」、排序和翻看已读页都即时响应。

商家名片缺昵称时会标为「官网未提供昵称」。昵称和标识都缺失时只跳过该名片，已读页段旁显示跳过数量。遇到限频或验证提示，请先停止读取，在官网确认状态。

</details>

#### 对接商品

- **单件对接**　点结果行的「对接」，在官网表单选择所属分类、设置加价并预览描述。取消「商品描述自动同步」后可编辑原文，最后由使用者点击官网的「确定」。若该商品的商家入口缺失，工具尝试在官网广场商品搜索表中核对同一商品。
- **返回后核对**　切回货源增强搜索时，工具读取一次原搜索页，按商品编号和商家核对刚才那一行。官网显示已对接时，该行会禁用「对接」。商品已移页或状态无法确认时会显示「待核实」，可在「对接状态」列点「再次核对」。
- **批量对接**　点击「仅选可对接」后可批量预览。批量入口按所选商品统一设置加价及同步选项，默认加价 10%。需要逐件选分类或改描述时，请使用行内「对接」。

#### 批量改价、调整分类和生成报表

在[商品列表](https://wzyp.cn/merchant/goods/list?is_proxy=1)打开 **商品批量工具**，按分类、库存或上架状态筛选，按售价排序并跨页勾选。选择「批量编辑」，可统一售价、加减固定金额、按比例调价，也能修改分类和上下架状态。

![商品批量工具预览两件商品各加价 1 元，核对新旧售价后再确认](docs/images/05-batch-preview.png)

图中两件商品的售价各增加 1 元，从 12 元、20 元调至 13 元、21 元。这里改的是对外售价，前面用于比价的「我的成本价」不随之改变。核对无误后再勾选确认并提交。扩展会检查原值、提交给链动小铺并回读结果。遇到「待核实」请先到原站检查，避免重复提交。停止只能取消尚未发出的操作。

勾选商品后也可以直接生成 **文字报表**，复制商品名称、库存、价格和站内链接。店铺商品的分类和链接可按需补齐。广场报表含个人成本价，分享前请检查内容。

### 商品快查

![链动小铺商品快查筛选有货、已上架的模板，按我的成本价从 8 元排到 24 元](docs/images/02-search-sort.png)

图中用模拟数据演示商品快查。搜「模板」，筛选「有货」「已上架」，点 **我的成本价**，就能把各家符合条件的商品放在一起比价。三款扩展的界面以实际版本为准。

从「货源」进入「已关联货源商」，在名单标题旁点击 **商品快查**。首次使用在新工作台选择「启用并绑定」→「全量更新」。读取时就能查已收录的商品，进度显示在目录顶部。中断后按提示检查登录状态，再点「继续读取」。

可按商品名、商家昵称或两者一起搜索。留空可浏览已收录商品。工作台显示成本价、库存、上架和对接状态，原表已有的加价和销售价也会一并显示。

点击表头 **我的成本价**，依次切换「从低到高」「从高到低」「默认顺序」。工作台先对符合筛选条件的全部商品排序，再分页显示。缺少明确价格的商品始终排在已标价商品之后。切换排序只用本地目录，无需重新读取。

![点击商家昵称定位已关联货源商，点击商品名称定位到该商家的商品表](docs/images/03-original-table.png)

例如，点「示例商家 A」可回到已关联货源商名单，点「文档模板基础版」可核对该商品所在的原表行。返回工作台后，搜索词和筛选条件仍然保留。

浏览较长的结果时，向下滚动外层页面到底，表头会移到网页顶部，结果区随之展开。列表回到顶部后，再分三次向上滚可恢复筛选区。也可点击「返回筛选」或按 `Esc` 直接返回。

商品目录顶部显示读取进度。读取未完成时，搜索范围仅覆盖已读记录。更新后的平台数据不会自动替换上次缓存，需手动更新。平台要求真人验证时，请在官方页面自行完成后再继续。

在工作台点击「备注便签」可打开独立窗口，添加标题和备注内容后点击「保存便签」。便签支持按标题或正文模糊搜索，以及导出和导入 JSON 备份。导入会追加记录，不覆盖现有便签。

### 货源商快查

在「已关联货源商」页面打开 **货源商快查**。首次使用会重载名单并逐页同步。同步完成后，输入昵称的一部分或多个关键词，就能看到商家和对应页码。

点击 **定位**，扩展会翻到对应页并标出该商家。遇到重名可看店铺路径。拖动浮动入口可以调整位置，扩展会在本机记住位置。

名单变化后点「更新列表」。同步会重载原名单页，已绑定该页的商品快查可能需要重新绑定。

## 安装

![在 Edge 打开扩展管理，启用开发人员模式，加载对应的扩展文件夹](docs/images/01-edge-install.png)

1. [下载 00 新手整合包](https://github.com/pancake-github/liandong-goods-quick-search/releases/latest/download/00-Liandong-All-in-One.zip) 或上表中的单款 ZIP，全部解压到固定位置，打开 `00-安装图解.html`。
2. 在 Microsoft Edge 打开 `edge://extensions/`，启用「开发人员模式」。
3. 点击「加载解压缩的扩展」，选中上表中**直接包含 `manifest.json` 的子文件夹**。请勿选择 ZIP、解压根目录或 `guide`。安装三款就分别加载三次。
4. 首次安装后刷新已打开的商家后台。以后更新源码时，在扩展管理页重新加载有改动的扩展，再刷新相应页面。

装好后请保留扩展文件夹。更新已有扩展时，先备份便签，保持原安装路径。GitHub 自动生成的 `Source code` 是项目源码，日常安装选 00 至 03 的 ZIP 即可。

三款扩展均使用 Manifest V3。其他 Chromium 浏览器可能兼容，但尚未作为正式兼容目标完成验证。

## 快速使用

- **找新货源**　[货源广场](#货源广场)可浏览广场商家，按商品类型检索，预览后对接。
- **查已关联商品**　[商品快查](#商品快查)支持跨页比价、原表定位和本地便签。
- **只找店名**　[货源商快查](#货源商快查)直接在名单页检索，无需建立商品目录。
- **调价或导出清单**　[商品批量工具](#批量改价调整分类和生成报表)支持跨页勾选，先预览再提交。

## 数据与缓存

- 三款扩展都使用浏览器里已登录的链动小铺页面。无需在扩展中填写密码，项目不提供云端同步服务。
- **货源广场**匹配 `https://wzyp.cn/merchant/*`，以识别商家后台的站内切换。打开面板不会查询商品。使用站内接口时，扩展读取链动小铺当前登录凭据，只向 `https://wzyp.cn` 的指定接口发送。扩展不另存令牌或商品列表，不加载第三方脚本。详见[站内请求与提交保护](docs/square-privacy.md)。
- **货源商快查**的名单索引保留在当前页面内存中，刷新页面或离开后需重新同步。浏览器会话存储用于协调刷新后的同步流程，扩展本地存储用于记住入口位置。
- **商品快查**的目录保存在浏览器本地 IndexedDB，并按绑定账号区分。筛选和页面位置保存在浏览器本地或会话存储中。两款快查不共用名单索引或商品目录。
- **备注便签**保存在独立的本地数据库，与商品目录及其缓存清理规则分开。全量更新商品目录不会删除备注。卸载扩展或清理扩展数据前，请先在便签窗口导出备份。
- 商品快查中，一个账号的目录自最后一次成功保存起超过 **7 天**后，会在下次读取或保存缓存时检查并清理。仅重新绑定不会重置计时。
- 商品快查所有账号的目录按序列化后的逻辑数据估算设置 **1 GiB** 上限。空间不足时优先清理较旧且未在读取的账号。无法安全腾出空间时停止写入并提示。浏览器数据库日志和延迟回收可能使实际磁盘占用不同于该估算值。
- 停用商品快查不会立即删除已保存的目录。请谨慎处理浏览器配置文件和其他可能包含本地缓存的备份。

商品快查不读取商品详情页来建立目录，也不提供购买或对接按钮。原站表格本身的操作仍由网站控制。

## 常见问题

**没看到货源广场入口？** 先确认已加载 `square-extension/`，刷新后台并打开「货源」下的「我要对接货源」。如果已经进入「已关联货源商」，这里显示的是两款快查的入口。

**搜索不到商品？** 先看商品快查顶部的读取进度和筛选条件。目录尚未读完时，尚未读取的商品不能搜索。如果平台数据有变化，使用「全量更新」。

**成本价或对接明细显示待补读？** 商品快查的旧缓存可能没有保存这些字段。点击「继续读取」补读。若官方表格本身没有显示，快查不会猜测数值。

**点击名称无法定位？** 商品或商家的页码、名称可能在读取后发生变化，或官方页面暂时不可用。请更新相应目录并检查登录状态后重试。

**切换账号后能直接使用之前的结果吗？** 货源商快查需要在当前名单页面重新同步。商品快查缓存按账号区分，切换账号后需重新绑定对应的已登录页面。

## 开发与验证

三个目录均可直接加载，无需构建。货源广场使用本地内容脚本和扩展后台在两个标签页间传递一次性定位任务。货源商快查声明 `activeTab`、`scripting` 和 `storage` 权限，并匹配已关联货源商页面。商品快查声明 `scripting`、`storage` 和 `https://wzyp.cn/*` 站点访问权限。

更新代码后可用 Node.js 对三个目录的 JavaScript 文件运行语法检查和离线测试。

```powershell
Get-ChildItem .\supplier-extension\*.js, .\extension\*.js, .\square-extension\*.js | ForEach-Object { node --check $_.FullName }
node --test (Get-ChildItem -LiteralPath .\tests -Filter '*.test.mjs' -File).FullName
```

成本价测试覆盖金额、同价、缺价和跨页排序。广场测试使用模拟菜单和虚构商品验证入口、同源请求、账号变化、跨页筛选、批量提交、部分成功、断网停止和报表。不需要真实账号，不会修改线上商品。平台接口或登录方式变化时可能需要调整适配层。

开发期间使用过隔离 Edge 和模拟页面检查商品快查的读取、定位和缓存清理流程。模拟测试不等同于所有账号、所有真实平台页面都已验收。真实使用效果仍取决于页面结构、网络和登录状态。

## 许可证

[MIT License](LICENSE)
