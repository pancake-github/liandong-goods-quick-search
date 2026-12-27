// 仅放入扩展自己的 Shadow DOM，不改变站点表格、按钮或其他扩展样式。
function squareStyle() {
  return `
    :host { all:initial; display:inline-flex; align-items:center; flex:none; margin-inline:10px; color-scheme:light;
      --ink:#17372f; --muted:#596e66; --line:#dce5df; --green:#176548; --soft:#e7f5ed; --paper:#fff;
      font:14px/1.55 "Microsoft YaHei UI","PingFang SC",system-ui,sans-serif; color:var(--ink); }
    *, *::before, *::after { box-sizing:border-box; }
    [hidden] { display:none!important; }
    button, a, input, select, textarea { font:inherit; color:inherit; }
    input, select, textarea, button, a { border-radius:7px; }
    button, a { display:inline-flex; align-items:center; justify-content:center; gap:6px; cursor:pointer;
      padding:0 13px; min-height:35px; border:1px solid #cbdad1; background:var(--paper);
      font-weight:550; text-decoration:none; white-space:nowrap; transition:background-color .14s,border-color .14s; }
    button:hover:not(:disabled), a:hover { background:#eff6f2; border-color:#8ab5a2; }
    button:disabled, input:disabled, select:disabled { opacity:.52; cursor:default; }
    :focus-visible { outline:3px solid #8bcbae; outline-offset:2px; }
    button.primary { background:var(--green); color:#fff; border-color:var(--green); font-weight:650; }
    button.primary:hover:not(:disabled) { background:#124b37; border-color:#124b37; }
    button.soft, .launcher { background:var(--soft); color:#155c40; border-color:#badfcc; }
    button.soft:hover:not(:disabled), .launcher:hover:not(:disabled) { background:#d8efdf; }
    button.plain, a.plain { background:transparent; color:var(--green); border-color:transparent; padding-inline:7px; }
    button.stop { color:#9c371e; background:#fff4ee; border-color:#f3c8bb; }
    .launchers { display:inline-flex; gap:6px; align-items:center; }
    .launcher, .launchers a { min-height:32px; font-size:13px; padding:0 11px; }
    .field.page-field { flex:0 1 92px; min-width:76px; }
    button.row-jump, a.seller-link { display:inline; padding:0; min-height:0; background:transparent; border:0; border-radius:2px; text-align:left; white-space:normal; text-decoration:underline; text-underline-offset:3px; color:var(--green); }
    button.row-recheck { display:block; min-height:24px; margin-top:2px; padding:0 3px; border:0; background:transparent; color:var(--green); font-size:12px; text-decoration:underline; text-underline-offset:3px; }
    .icon { width:17px; height:17px; display:block; flex:none; }
    dialog { width:min(1280px, 96vw); max-width:none; height:min(880px, 93dvh); max-height:none; padding:0;
      border:1px solid #c9d9cf; border-radius:17px; background:var(--paper); color:var(--ink); margin:auto;
      box-shadow:0 28px 96px #08211938; overflow:hidden; font:inherit; text-align:left; }
    dialog[open] { display:flex; flex-direction:column; animation:enter .18s cubic-bezier(.18,.78,.3,1); }
    dialog::backdrop { background:#112d295f; }
    @keyframes enter { from { opacity:.4; transform:translateY(8px); } to { opacity:1; transform:translateY(0); } }
    header, footer, .bar, .pager, .check, .line, .note { display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
    header { flex:none; padding:17px 23px; gap:12px; border-bottom:1px solid var(--line); }
    .brand { display:grid; place-items:center; width:38px; height:38px; border-radius:11px; background:var(--green); color:white; }
    .brand .icon { width:22px; height:22px; }
    h2, h3, p { margin:0; }
    h2 { font-size:20px; line-height:1.4; font-weight:700; letter-spacing:.02em; }
    h3 { font-size:16px; }
    .muted, .hint, small { color:var(--muted); font-size:12px; font-weight:400; }
    .hint { margin-top:3px; }
    .spacer { flex:1 1 auto; }
    .close { width:32px; height:32px; min-height:0; padding:0; }
    .workspace { display:flex; flex-direction:column; min-height:0; flex:1; overflow:auto; overscroll-behavior:contain; }
    .query, .edit { padding:16px 23px; display:flex; gap:12px; align-items:flex-end; flex-wrap:wrap;
      background:#f5f9f6; border-bottom:1px solid var(--line); }
    .field { display:flex; flex-direction:column; gap:5px; flex:0 1 auto; min-width:0; font-size:12px; font-weight:600; color:#3e574e; }
    .field.grow { flex:1 1 180px; }
    .field.groups { flex:1 1 170px; max-width:300px; }
    .field.narrow { width:105px; }
    input:not([type=checkbox]), select, textarea { min-width:0; width:100%; padding:7px 10px; min-height:36px;
      font-size:14px; line-height:1.4; font-weight:400; color:#163c30; background:white; border:1px solid #ccd9d1; }
    select { padding-right:8px; }
    input::placeholder { color:#74857e; }
    input[type=checkbox] { width:16px; height:16px; accent-color:var(--green); margin:0; flex:none; cursor:pointer; }
    input[type=checkbox]:disabled { cursor:default; }
    .check { gap:7px; cursor:pointer; align-self:center; font-size:13px; }
    .filters { padding:12px 23px 8px; display:flex; align-items:flex-end; flex-wrap:wrap; gap:9px; }
    .filters .field.grow { flex-basis:196px; }
    .filters input, .filters select { font-size:13px; }
    .filters .narrow { width:96px; }
    .query>button, .edit>button { min-height:36px; }
    .bar { padding:7px 23px 11px; font-size:13px; gap:9px; }
    .bar strong { font-size:15px; }
    .bar .muted { overflow-wrap:anywhere; }
    .bar button, .pager button, td button, td a { min-height:29px; padding-inline:10px; font-size:13px; }
    .grid { flex:1 0 164px; min-height:164px; overflow:auto; overscroll-behavior:contain; border-block:1px solid var(--line); }
    table { width:100%; min-width:795px; border-collapse:separate; border-spacing:0; table-layout:fixed; font-size:13px; font-variant-numeric:tabular-nums; }
    th, td { text-align:left; padding:11px 12px; overflow-wrap:anywhere; vertical-align:middle; }
    th { position:sticky; top:0; z-index:1; color:#486156; background:#edf4ef; border-bottom:1px solid var(--line); font-weight:600; }
    td { border-bottom:1px solid #eaf0eb; }
    tbody tr:last-child td { border-bottom:0; }
    tbody tr:nth-child(even) { background:#fbfcfb; }
    tbody tr:hover { background:#f4f9f6; }
    tbody tr[data-selected] { background:#edf9f2; }
    .select { text-align:center; width:53px; }
    .select input { vertical-align:middle; }
    .title { font-size:14px; font-weight:600; color:#193f32; }
    a.title { display:inline; border:none; min-height:0; padding:0; white-space:normal; text-decoration:underline; text-decoration-color:#adc8b9; text-underline-offset:3px; }
    .number { text-align:right; font-weight:640; white-space:nowrap; }
    .price-head { padding:0; min-height:22px; background:transparent; border:none; color:var(--green); }
    .badge { display:inline-block; border-radius:5px; background:#edf1f0; padding:3px 7px; color:#52665f; font-size:12px; white-space:nowrap; }
    .good { background:#e2f3e9; color:#176548; }
    .warn { background:#fff0d9; color:#93520d; }
    .bad { background:#fff0eb; color:#a33722; }
    .empty { display:grid; align-content:center; justify-items:center; min-height:155px; height:100%; padding:20px; gap:7px; color:var(--muted); text-align:center; }
    .empty .icon { width:31px; height:31px; color:#688f7a; }
    .empty strong { color:var(--ink); font-size:16px; }
    .pager { padding:8px 23px; font-size:13px; justify-content:flex-end; color:var(--muted); }
    footer { flex:none; padding:12px 23px; background:#f7faf8; border-top:1px solid var(--line); }
    .note { flex:none; padding:9px 23px; min-height:36px; font-size:13px; background:#edf8f2; color:#205b43; gap:6px; }
    .note.error { background:#fff1e8; color:#933c17; }
    .note .stop { margin-left:auto; min-height:29px; }
    /* 按下时轻微收缩。等待文案覆盖原文字，按钮不改宽，邻近的输入框也不会移动。 */
    button[data-loading-label] { min-width:6.15em; transition:background-color .14s, scale .14s; }
    button[data-loading-label]:active:not(:disabled) { scale:.96; }
    button[aria-busy=true] { --loader-color:var(--green); cursor:progress; opacity:1; text-decoration:none; }
    button[aria-busy=true]:not(.row-jump) { position:relative; color:transparent; }
    button.primary[aria-busy=true] { --loader-color:white; background:#15593f; }
    button[data-loading-label][aria-busy=true] { --loader-left:calc(50% - 1.8em); }
    button[aria-busy=true]::before {
      content:""; width:1.1em; height:1.1em; color:var(--loader-color);
      border-radius:50%; border:2px solid currentColor; border-right-color:transparent; animation:square-spin .78s linear infinite;
    }
    button[aria-busy=true]:not(.row-jump)::before { position:absolute; top:50%; left:var(--loader-left,50%); translate:-50% -50%; }
    button.row-jump[aria-busy=true]::before { display:inline-block; margin-right:.35em; vertical-align:-.14em; }
    button[data-loading-label][aria-busy=true]::after {
      content:attr(data-loading-label); position:absolute; left:50%; translate:calc(-50% + .75em) 0;
      color:var(--loader-color); font-weight:600;
    }
    /* 三种图形在同一个小区域内绘制。关闭动态效果时仍能看见静态图形。 */
    button[aria-busy=true][data-motion=dots]::before {
      --dot:radial-gradient(circle closest-side,currentColor 85%,transparent 100%);
      border:0; border-radius:0; background-image:var(--dot),var(--dot),var(--dot); background-repeat:no-repeat;
      background-size:28% 28%; background-position:0 50%,50% 50%,100% 50%; animation:square-dots 1.1s ease-in-out infinite;
    }
    button[aria-busy=true][data-motion=bars]::before {
      --bar:linear-gradient(currentColor,currentColor);
      border:0; border-radius:0; background-image:var(--bar),var(--bar),var(--bar); background-repeat:no-repeat;
      background-size:20% 48%,20% 90%,20% 62%; background-position:5% 50%,50% 50%,95% 50%; animation:square-bars .92s ease-in-out infinite;
    }
    @keyframes square-spin { to { transform:rotate(1turn); } }
    @keyframes square-dots {
      0%,80%,100% { background-position:0 60%,50% 60%,100% 60%; }
      20% { background-position:0 15%,50% 60%,100% 60%; }
      40% { background-position:0 60%,50% 15%,100% 60%; }
      60% { background-position:0 60%,50% 60%,100% 15%; }
    }
    @keyframes square-bars {
      0%,100% { background-size:20% 48%,20% 90%,20% 62%; }
      33% { background-size:20% 64%,20% 38%,20% 94%; }
      66% { background-size:20% 94%,20% 58%,20% 32%; }
    }
    /* 实色进度按已确认页数推进。流光独立播放，排队、等待回包时不虚增已读页数。 */
    .note { position:relative; column-gap:14px; }
    .note [role=status] { flex:1 1 12em; overflow-wrap:anywhere; }
    .batch-meter { display:flex; align-items:center; gap:12px; font-size:12px; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .batch-track { width:clamp(90px,19vw,260px); height:6px; background:#cfe6d9; border-radius:8px; overflow:hidden; position:relative; }
    .batch-fill { height:100%; border-radius:inherit; background:linear-gradient(90deg,#176548,#30a674); transform-origin:left; transition:transform .32s cubic-bezier(.2,.75,.3,1); }
    .note[data-running] .batch-track::after, .note[data-running]:has(.batch-meter[hidden])::after {
      content:""; position:absolute; inset:0; pointer-events:none; background:linear-gradient(100deg,transparent 30%,#ffffffad 50%,transparent 70%);
      animation:square-sweep 1.45s ease-in-out infinite;
    }
    .note[data-running]:has(.batch-meter[hidden]) { overflow:hidden; }
    .note[data-running]:has(.batch-meter[hidden])::after { top:auto; height:2px; background:linear-gradient(90deg,transparent 25%,#34a678 50%,transparent 75%); }
    @keyframes square-sweep { from { transform:translateX(-85%); } to { transform:translateX(85%); } }
    .report { padding:18px 23px; flex:1; display:flex; flex-direction:column; gap:10px; }
    .report textarea { flex:1; min-height:160px; padding:16px; resize:none; line-height:1.75; overscroll-behavior:contain; }
    .review { padding:13px 23px; color:#75501a; background:#fff8e9; font-size:13px; }
    .review strong { color:#664016; }
    .changed { color:#116543; font-weight:650; }
    .receipt { padding:15px 23px; max-height:130px; overflow:auto; white-space:pre-line; color:var(--muted); font-size:13px; }
    @media(max-width:1000px) {
      header, footer, .query, .edit, .filters, .bar, .pager, .report, .review, .receipt, .note { padding-inline:15px; }
      header, .query, .edit { padding-block:11px; }
      .query, .filters, .edit, footer { gap:7px; }
      .query .field.grow, .filters .field.grow { flex-basis:160px; }
      .launchers a { display:none; }
    }
    @media(max-height:850px) {
      dialog { height:96dvh; }
      header { padding-block:9px; }
      .query, .edit { padding-block:9px; }
      .filters { padding-block:7px 5px; }
      .field { gap:3px; }
      .note { padding-block:5px; min-height:29px; }
      .bar, .pager { padding-block:5px; }
      th, td { padding-block:7px; }
      .hint { margin-top:1px; }
      footer { padding-block:8px; }
    }
    @media(max-width:900px) {
      .bar, .pager { gap:5px; }
      .bar button, .pager button, .query button { padding-inline:8px; }
      .field.groups { flex-basis:138px; }
      .filters .narrow { width:82px; }
      .query .narrow { width:83px; }
      .filters .field.grow { flex-basis:126px; }
      .pager .muted { display:none; }
    }
    @media(max-width:660px), (max-height:590px) {
      dialog { height:97dvh; width:98vw; border-radius:12px; }
      header { padding:9px 12px; }
      h2 { font-size:17px; }
      .brand, header .muted, header>a { display:none; }
      .query, .filters, .bar, .edit, footer { padding:9px 12px; }
      .field.narrow { width:94px; }
      .bar .spacer, footer .spacer { display:none; }
      .grid { flex-basis:235px; }
      footer { max-height:36dvh; overflow:auto; }
    }
    @media(min-width:720px) and (max-width:900px) {
      .query { gap:6px; }
      .query .field.narrow { width:78px; }
      .query .field.grow { flex-basis:122px; }
      .query .field.groups { flex-basis:116px; }
      .query button { font-size:13px; }
      table { min-width:740px; }
      th, td { padding-inline:7px; }
      .grid { flex-basis:155px; }
    }
    dialog.square-layout {
      overscroll-behavior:none; interpolate-size:allow-keywords;
      transition:width .22s cubic-bezier(.2,.72,.25,1),height .22s cubic-bezier(.2,.72,.25,1),border-radius .22s ease;
    }
    dialog.square-maximized { width:100%; height:100dvh; border-radius:0; border-color:transparent; }
    .square-layout .query, .square-layout .filters {
      flex:none; height:auto; overflow:clip;
      transition:height .2s ease,padding-block .2s ease,opacity .16s ease;
    }
    .square-results-only .query, .square-results-only .filters {
      height:0; padding-block:0; border-block:0; opacity:0; visibility:hidden; pointer-events:none;
    }
    .square-results-only .conditions-toggle { display:none; }
    .square-results-only .grid { flex:1 1 0; min-height:0; }
    .square-results-only header { padding-block:7px; }
    .square-results-only .bar, .square-results-only footer { padding-block:5px; }
    .square-layout footer, .square-layout .receipt { overscroll-behavior:contain; }
    @media(prefers-reduced-motion:reduce) {
      *, *::before, *::after { transition:none!important; animation:none!important; }
      button[data-loading-label]:active:not(:disabled) { scale:1; }
      .note[data-running] .batch-track::after, .note[data-running]:has(.batch-meter[hidden])::after { display:none; }
    }
  `; // 样式只引用系统字体和本地绘制的图标。
}
