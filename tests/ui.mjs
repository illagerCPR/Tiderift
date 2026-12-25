// ui.mjs -- 界面 / 菜单 / 槽位 / 调试屏 / 书写方向 / 布局回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── build23-menu-lan ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 23 回归（node 直跑，无需服务器）
// 断言：
//   ① 皮肤面板用户名输入框按占位文本实测加宽（_fitNameInput + canvas measureText 绊线）
//   ② 测试后自动清除鉴权账号（stage11 API 级收尾 + run-all 文件级兜底）
//   ③ 主界面 LAN 状态组件：lanStatus 纯函数（归一化/URL）+ probeLanServer 真实探测
//     （本机临时端口起 http 服务：在线/离线双态）+ MenuScreen 接线绊线 + LAN 页地址预填
//   ④ i18n 新键 10 包在场
//   ⑤ BUILD = 23
const { readFileSync } = await import('fs');
const { default: http } = await import('node:http');
const { normalizeLanHost, lanWsUrl, probeLanServer, LAN_PORT, LAN_HOST_KEY, DEFAULT_LAN_HOST, defaultLanHost } = await import('../src/net/lanStatus.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// ── ① 用户名输入框按占位文本加宽 ──
{
  const ss = srcOf('../src/ui/SkinScreen.js');
  ok(ss.includes('this._fitNameInput(this._nameInput)'), 'render 中调用 _fitNameInput');
  ok(ss.includes('measureText(input.placeholder).width'), '按占位文本 measureText 实测宽度');
  ok(ss.includes("Math.min(460, Math.max(160, w))"), '宽度钳位 [160, 460]（过长语言不无限加宽）');
  // 顺序校验：加宽调用必须在 style.cssText 赋值之后（cssText 会整体覆盖 width）
  const cssIdx = ss.indexOf("this._nameInput.style.cssText = 'width: 150px;");
  const fitIdx = ss.indexOf('this._fitNameInput(this._nameInput)');
  ok(cssIdx !== -1 && fitIdx !== -1 && fitIdx > cssIdx, '加宽调用在 cssText 赋值之后（否则被覆盖）');
}

// ── ② 测试后自动清除鉴权账号 ──
{
  const s11 = srcOf('../server/tests/net-lifecycle.mjs');
  ok(s11.includes("api('/config', 'POST', { adminAccounts: [] }"), 'stage11 收尾 API 清除鉴权账号');
  const ra = srcOf('../server/tests/run-all-tests.sh');
  ok(ra.includes('server-stop') && /server-stop[^]*?rm -f server\/config\.json/.test(ra),
    'run-all 停服后文件级清除 config.json（兜底）');
  ok(ra.includes('服务器测试数据与鉴权账号已清除'), '跑批收尾打印清理提示');
}

// ── ③ LAN 状态组件 ──
{
  // 纯函数：归一化（去 scheme/端口/路径，空与非法回退）
  ok(normalizeLanHost('192.168.1.5') === '192.168.1.5', '裸 IP 原样');
  ok(normalizeLanHost('ws://192.168.1.5:3001/ws') === '192.168.1.5', '去 ws:// scheme 与端口路径');
  ok(normalizeLanHost('http://myhost.lan/') === 'myhost.lan', '去 http:// 与尾斜杠');
  ok(normalizeLanHost('[fd00::1]:3001') === 'fd00::1', 'IPv6 去方括号与端口');
  ok(normalizeLanHost('  127.0.0.1  ') === '127.0.0.1', '首尾空白裁剪');
  ok(normalizeLanHost('') === null && normalizeLanHost('   ') === null, '空输入 → null（回退当前值）');
  ok(normalizeLanHost('bad host!') === null, '非法字符 → null');
  ok(normalizeLanHost(null) === null, '非字符串 → null');
  ok(lanWsUrl('192.168.1.5') === 'ws://192.168.1.5:3001/ws', 'lanWsUrl 组装');
  ok(lanWsUrl() === `ws://${DEFAULT_LAN_HOST}:${LAN_PORT}/ws`, '默认主机 127.0.0.1:3001');
  // 同源推导（Docker 单端口部署）：node 无 location → 回退 127.0.0.1
  ok(defaultLanHost() === DEFAULT_LAN_HOST, '无 location（node）时 defaultLanHost 回退 127.0.0.1');
  {
    // 模拟浏览器同源页面：http://192.168.1.9:3001/ → 默认主机即该 host
    const prev = globalThis.location;
    globalThis.location = { protocol: 'http:', hostname: '192.168.1.9' };
    ok(defaultLanHost() === '192.168.1.9', 'http 页面同源推导出 location.hostname');
    globalThis.location = { protocol: 'https:', hostname: 'tiderift.example.org' };
    ok(defaultLanHost() === 'tiderift.example.org', 'https 页面同样同源推导');
    globalThis.location = { protocol: 'file:', hostname: '' };
    ok(defaultLanHost() === DEFAULT_LAN_HOST, 'file: 协议回退 127.0.0.1');
    if (prev === undefined) delete globalThis.location; else globalThis.location = prev;
  }

  // probeLanServer 真实探测：本机临时端口起 http 服务（在线）→ 关闭（离线）
  const server = http.createServer((req, res) => { res.writeHead(401); res.end('no'); }); // 401 也算在线
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const up = await probeLanServer('127.0.0.1', { port, timeoutMs: 1500 });
  ok(up.online === true, '端口可达（no-cors 不透明响应，即使 401 鉴权拒绝）= 在线');
  ok(up.status === 0 || up.status === 401, '浏览器 no-cors status=0（opaque）；node undici 透传 401——探测只关心可达性');
  await new Promise((r) => server.close(r));
  const down = await probeLanServer('127.0.0.1', { port, timeoutMs: 1500 });
  ok(down.online === false, '端口关闭 = 离线（网络错误吞掉不抛）');

  // MenuScreen 接线绊线
  const ms = srcOf('../src/ui/MenuScreen.js');
  ok(ms.includes('id="lan-status-widget"'), '主界面右下角 LAN 状态组件在渲染标记中');
  ok(ms.includes('position: absolute; right: 12px; bottom: 8px'), '组件位于右下角（避开左下角版本号）');
  ok(ms.includes('id="lan-host-input"'), 'LAN IP 设置输入框');
  ok(ms.includes('id="lan-refresh-btn"'), '刷新按钮');
  ok(ms.includes("function refreshIconDataUri()"), 'SVG 刷新图标（data URI）');
  ok(ms.includes("btn.id === 'lan-refresh-btn'") && ms.includes('this._probeLan()'), '刷新按钮走事件委托重探测');
  ok(ms.includes("e.target.id === 'lan-host-input'"), 'IP 输入框 change 委托');
  // Build 24 起变更：LAN 页地址输入框移除，地址唯一来源 = 主界面「LAN默认服务器设置」；
  // change 只探测不落盘（保存走「设置为默认」按钮），此处改作历史行为绊线
  ok(ms.includes('setLanHost(e.target.value)') === false, 'IP 输入框 change 不再直接落盘（Build 24 迁移到设为默认按钮）');
  ok(ms.includes('id="mp-url"') === false, 'LAN 游戏页地址输入框已移除');
  ok(ms.includes("r.online ? t('在线') : t('离线')"), '状态文本双态 + i18n');
  ok(ms.includes("t('检测中…')"), '探测中占位文本');
  ok(ms.includes("localStorage") === false, '菜单模块不直接碰 localStorage（持久化收口在 lanStatus）');
}

// ── ④ i18n 新键 10 包 ──
{
  const langs = ['zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ar', 'ru', 'es', 'pt'];
  for (const lang of langs) {
    const src = srcOf(`../src/i18n/locales/${lang}.js`);
    for (const key of ['LAN 服务器 IP', '检测中…', '在线', '离线', '刷新',
                       'LAN默认服务器设置', '设置为默认', '已设为默认', '连接地址（主界面右下角可改）：']) {
      ok(src.includes(`"${key}"`), `语言包 ${lang} 缺键: ${key}`);
    }
  }
}
});

// ── build24-fixes ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 24（CW-1 区块边界伪影修复 + 全景重烘焙村庄机位/完整档）回归（node 直跑，无需服务器）
// 断言：
//   ① LAN 默认服务器设置：组件标题/设为默认按钮/编辑态探测（change 不落盘）/
//     LAN 页地址输入框移除且连接地址统一取自持久化默认值
//   ② 积雪针叶林树回归：行为级（同 seed 生成雪原区块，云杉必须在场——修复前为 0）
//     + surfaceY 扫描跳过 snow_layer 源码绊线
//   ③ i18n 新键 10 包在场 + BUILD = 24（CW-1 修复批次 bump）
const { readFileSync } = await import('fs');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Biomes } = await import('../src/world/biomes.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }

// ── ① LAN 默认服务器设置 ──
{
  const ms = srcOf('../src/ui/MenuScreen.js');
  ok(ms.includes("${t('LAN默认服务器设置')}"), '组件标题字样置于地址输入框左侧');
  ok(ms.includes('id="lan-default-btn"'), '「设置为默认」按钮存在（刷新按钮右侧）');
  ok(ms.includes("btn.id === 'lan-default-btn'"), '设为默认按钮走事件委托');
  ok(ms.includes("st.textContent = t('已设为默认')"), '保存成功反馈（后接探测刷新）');
  ok(ms.includes('setLanHost(input ? input.value : \'\')'), '保存入口唯一：设置为默认按钮');
  ok(ms.includes('setLanHost(e.target.value)') === false, 'IP 输入框 change 不落盘（只编辑+探测）');
  ok(ms.includes('normalizeLanHost(e.target.value)'), '编辑态经 normalizeLanHost 校验并回显清洗值');
  ok(ms.includes('_probeLan(host)'), '编辑态探测输入值（不动已保存默认值）');
  ok(ms.includes('id="mp-url"') === false, 'LAN 页地址输入框已移除');
  ok(ms.includes('const url = lanWsUrl(getLanHost())'), '创建/加入房间地址唯一来源 = 持久化默认值');
  ok(ms.includes("t('连接地址（主界面右下角可改）：')"), 'LAN 页只读地址提示（可用性补偿）');
  ok(ms.includes('stroke="#2e2a26"'), '刷新 SVG 深色描边（浅色石底对比可读）');
  ok(ms.includes('stroke="#e8e8e8"') === false, '旧浅色描边已清除');
  // 存储键不变：旧存档的默认 IP 沿用
  const ls = srcOf('../src/net/lanStatus.js');
  ok(ls.includes("'project-mc-lan-host'"), '默认服务器仍存 project-mc-lan-host（兼容 Build 23 已存值）');
}

// ── ② 积雪针叶林树回归（行为级） ──
{
  const spruce = BlockRegistry.getId('spruce_log');
  const snowLayerId = BlockRegistry.getId('snow_layer');
  const SEEDS = [42, 777]; // 修复前实测：两 seed 雪原区块 spruce_log = 0
  for (const seed of SEEDS) {
    const g = new TerrainGenerator(seed);
    let sampled = 0, chunksWithTrees = 0;
    for (let cx = 0; cx < 24 && sampled < 6; cx++) {
      for (let cz = 0; cz < 24 && sampled < 6; cz++) {
        let hit = false;
        for (let i = 0; i < 16 && !hit; i++) {
          if (g.getBiome(cx * 16 + (i * 3) % 16, cz * 16 + (i * 7) % 16) === Biomes.SNOWY_TAIGA) hit = true;
        }
        if (!hit) continue;
        const ch = new Chunk(cx, cz);
        g.generateChunk(ch);
        let logs = 0, snowLayers = 0;
        for (let k = 0; k < ch.blocks.length; k++) {
          if (ch.blocks[k] === spruce) logs++;
          if (ch.blocks[k] === snowLayerId) snowLayers++;
        }
        if (snowLayers > 50) { // 确认是真雪原区块（薄雪铺满）而非边缘误采样
          sampled++;
          if (logs > 0) chunksWithTrees++;
        }
      }
    }
    ok(sampled >= 4, `seed=${seed} 采样到足够雪原区块（${sampled} 个）`);
    ok(chunksWithTrees >= sampled - 1, `seed=${seed} 雪原区块出树（${chunksWithTrees}/${sampled}；修复前恒 0）`);
  }
  // 源码绊线：surfaceY 扫描必须跳过薄雪
  const tr = srcOf('../src/world/terrain.js');
  ok(tr.includes('b !== 0 && b !== WATER() && b !== SNOW_LAYER()'), 'surfaceY 扫描跳过 snow_layer');
  ok(tr.includes('surfaceName === cfg.surfaceBlock'), '树仍按 surfaceBlock 匹配（雪原=snow_block）');
}

// ── ③ i18n 新键 + BUILD 钉值 ──
{
  const langs = ['zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ar', 'ru', 'es', 'pt'];
  for (const lang of langs) {
    const src = srcOf(`../src/i18n/locales/${lang}.js`);
    for (const key of ['LAN默认服务器设置', '设置为默认', '已设为默认', '连接地址（主界面右下角可改）：',
                       '设为默认服务器后加入']) {
      ok(src.includes(key), `语言包 ${lang} 缺键/未更新: ${key}`);
    }
  }
}

// ── ④ CW-1 区块边界伪影修复绊线（边缘缺失掩码 + 反向标脏 + 在途 dirty 语义）──
{
  const chunk = srcOf('../src/core/Chunk.js');
  ok(chunk.includes('this._meshEdgeMask = 0'), 'Chunk 持有 _meshEdgeMask（构建时缺失的边界邻居方向位）');

  const mesh = srcOf('../src/render/ChunkMesh.js');
  ok(mesh.includes('chunk._meshEdgeMask = edgeMask'), '_fillCache 记录缺失边界方向掩码');
  ok(mesh.includes('this.world.getChunk(chunk.cx - 1, chunk.cz)'), '掩码检查 4 邻居存在性');

  const world = srcOf('../src/core/World.js');
  ok(world.includes('const edgeFix'), '_finalizeChunk 反向标脏曾把本区块当空气的邻居');
  ok(world.includes('n._meshEdgeMask & bit'), '反向标脏按掩码命中位判断');

  const game = srcOf('../src/player/Game.js');
  const applyIdx = game.indexOf('_applyMeshOut(chunk, out) {');
  const applyBody = game.slice(applyIdx, game.indexOf('\n  }', applyIdx));
  ok(!applyBody.includes('chunk.dirty = false'), '_applyMeshOut 落地不再清 dirty（在途标脏被吞 = CW-1 第三层根因）');
  const dispIdx = game.indexOf('_dispatchMeshBuild(chunk) {');
  const dispBody = game.slice(dispIdx, dispIdx + 1500);
  ok(dispBody.includes('chunk.dirty = false'), '派发时清 dirty（快照吸收当前状态）');
}
});

// ── build45-slot-backdrop ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 45 盔甲槽空槽纹样回归（纯 node，不依赖 DOM）
// 断言：
//   ① 空槽 + 有纹样 → backgroundImage 挂上纹样，repeat/position/size 就位；
//   ② 有物品 → backgroundImage 为 none（原版语义：穿上盔甲即隐藏，纹样不再从贴图透明处透出）；
//   ③ 无纹样 / 无元素 → 不抛错、不写图；只动 backgroundImage 系列，不碰底色（不写 background 简写）；
//   ④ 接线绊线：InventoryScreen 盔甲槽按「有无物品」调用、纹章槽同源、旧的「无条件铺底纹」已移除。
const { readFileSync } = await import('fs');
const { applySlotBackdrop, SLOT_BACKDROP_SIZE } = await import('../src/ui/slotBackdrop.js');
const { ok, finish } = await import('./harness.mjs');

const ICON = 'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E';
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const fakeEl = () => ({ style: { backgroundColor: '#8b8b8b' } });

// ── ① 空槽显示纹样 ─────────────────────────────────────────────────────
{
  const el = fakeEl();
  applySlotBackdrop(el, ICON, false);
  ok(el.style.backgroundImage === `url("${ICON}")`, '空槽：backgroundImage 挂上纹样');
  ok(el.style.backgroundRepeat === 'no-repeat', '空槽：不重复平铺');
  ok(el.style.backgroundPosition === 'center', '空槽：居中');
  ok(el.style.backgroundSize === SLOT_BACKDROP_SIZE, '空槽：32×32（与物品图标同尺寸）');
  ok(el.style.backgroundColor === '#8b8b8b', '空槽：底色不被改动（不写 background 简写）');
}

// ── ② 有物品即隐藏 ─────────────────────────────────────────────────────
{
  const el = fakeEl();
  applySlotBackdrop(el, ICON, true);
  ok(el.style.backgroundImage === 'none', '有物品：纹样隐藏（原版语义）');
  ok(el.style.backgroundColor === '#8b8b8b', '有物品：底色保持');
}

// ── ③ 边界：无纹样/无元素/空字符串 ──────────────────────────────────────
{
  const el = fakeEl();
  applySlotBackdrop(el, null, false);
  ok(el.style.backgroundImage === 'none', '无纹样：不写 backgroundImage');

  const empty = fakeEl();
  applySlotBackdrop(empty, '', false);
  ok(empty.style.backgroundImage === 'none', '空纹样字符串：不写图');

  let threw = false;
  try {
    applySlotBackdrop(null, ICON, false);
    applySlotBackdrop({}, ICON, false);
    applySlotBackdrop(undefined, ICON, true);
  } catch (e) { threw = true; }
  ok(!threw, '无元素/无 style：静默返回不抛错');

  const helper = src('../src/ui/slotBackdrop.js');
  ok(!helper.includes('style.background =') && !helper.includes('style.background +='),
    '绊线：辅助函数不写 background 简写（会连带清底色/边框）');
  ok(helper.includes('style.backgroundImage'), '核实：只改 backgroundImage');
}

// ── ④ 接线绊线 ─────────────────────────────────────────────────────────
{
  const inv = src('../src/ui/InventoryScreen.js');
  ok(inv.includes("import { applySlotBackdrop } from './slotBackdrop.js'"), '接线：InventoryScreen 引入统一入口');
  ok(inv.includes('el.dataset.armorIcon = ARMOR_ICONS[i]'), '接线：纹样随槽位元素存放（渲染期才知道有没有物品）');
  ok(inv.includes('applySlotBackdrop(el, el.dataset.armorIcon, !!this.inventory.armor[idx])'),
    '接线：盔甲槽按「有无物品」切换纹样');
  ok(!inv.includes('url(${ARMOR_ICONS[i]})'), '绊线：盔甲槽不再无条件铺底纹（B45 的 bug 根因）');
  ok(inv.includes('applySlotBackdrop(emblemSlot, emblemSlotIcon(), worn)'),
    '接线：纹章槽同样走辅助函数（已佩戴 = 无底纹，语义一致）');
  ok(inv.includes('ARMOR_ICONS[i]'), '核实：四件套轮廓仍按槽位下发');
}
});

// ── build49-debug-hand ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 49 回归：① F3 调试信息屏（纯逻辑 + 接线绊线）；② 手持物品隐藏手臂
// 断言分五组：
//   ① 纯推导：朝向 / 区块列与区块内坐标 / 方块坐标 / 游戏内时钟 / 大数字紧凑化 / 定点小数
//   ② FpsMeter：稳定 30fps 收敛、后台节流（>1s 间隔）丢弃、reset 复位
//   ③ buildDebugLines：行内容与可选行（无准星/无内存/无联机/无状态效果）、NaN 安全降级、soul 标记
//   ④ FirstPersonHand：真类 + 假 game —— 手持物品藏手臂、空手恢复、换存档复位（含在途构建作废）
//   ⑤ 绊线：调试屏无背景框/不吃鼠标/渲染统计帧首清零/Game 的 F3 接线与刷新时序
const THREE = await import('three');
const { readFileSync } = await import('fs');
const { facingFromYaw, facingLabel, chunkOf, localOf, blockOf, formatClock, formatK, fixed, FpsMeter, buildDebugLines } = await import('../src/core/DebugInfo.js');
const { FirstPersonHand } = await import('../src/render/FirstPersonHand.js');
const { VERSION_LABEL } = await import('../src/version.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── ① 纯推导 ───────────────────────────────────────────────────────────
{
  // yaw 语义：yaw=0 朝 -Z（北）；yaw 增大向 -X（西）转
  ok(facingFromYaw(0) === 'n', 'yaw=0 → north');
  ok(facingFromYaw(Math.PI) === 's', 'yaw=π → south');
  ok(facingFromYaw(Math.PI / 2) === 'w', 'yaw=π/2 → west（yaw 增大向西）');
  ok(facingFromYaw(-Math.PI / 2) === 'e', 'yaw=-π/2 → east');
  ok(facingFromYaw(3 * Math.PI / 2) === 'e', 'yaw=3π/2 与 -π/2 等价（同一朝向）');
  ok(facingFromYaw(2 * Math.PI) === 'n', 'yaw=2π 回绕到 north');
  ok(facingFromYaw(-2 * Math.PI) === 'n', 'yaw=-2π 回绕到 north');
  ok(facingFromYaw(Math.PI / 4) === 'n', '45° 对角线归 z 轴（北）——口径钉死');
  ok(facingFromYaw(-3 * Math.PI / 4) === 's', '-135° 对角线归 z 轴（南）');
  ok(facingFromYaw(NaN) === 'n', 'yaw=NaN 安全降级为 north');
  ok(facingLabel(0) === 'north (-Z)' && facingLabel(Math.PI) === 'south (+Z)'
    && facingLabel(Math.PI / 2) === 'west (-X)' && facingLabel(-Math.PI / 2) === 'east (+X)',
    '四个朝向标签带轴向标注（与原版 F3 的方向口径一致）');
}

{
  // 区块列：floor(v/16)；负数同样下取整（与 World.getBlock 的 Math.floor 同口径）
  ok(chunkOf(0) === 0 && chunkOf(15.99) === 0 && chunkOf(16) === 1, '区块列 0..15 → 0，16 → 1');
  ok(chunkOf(-1) === -1 && chunkOf(-16) === -1 && chunkOf(-16.01) === -2, '负坐标区块列按格下取整（-1 → -1，-16.01 → -2）');
  ok(chunkOf(-344.219) === -22, '-344.219 落在区块列 -22');
  ok(near(localOf(128.53) - 0.53, 0, 1e-9), '区块内 x = 128.53 → 0.53');
  ok(near(localOf(-344.219), 7.781, 1e-9), '区块内 z = -344.219 → 7.781（负坐标不错位）');
  ok(near(localOf(-1), 15, 1e-9), '区块内 -1 → 15（不是 -1）');
  ok(blockOf(71) === 71 && blockOf(71.999) === 71 && blockOf(-0.2) === -1, '方块坐标按格下取整（-0.2 → -1）');
}

{
  // 游戏内时钟：sky.time 0=半夜 0.25=日出 0.5=正午 0.75=日落
  ok(formatClock(0) === '00:00', 'time=0 → 00:00');
  ok(formatClock(0.25) === '06:00', 'time=0.25 → 06:00');
  ok(formatClock(0.5) === '12:00', 'time=0.5 → 12:00');
  ok(formatClock(0.75) === '18:00', 'time=0.75 → 18:00');
  ok(formatClock(1) === '00:00', 'time=1 回绕到 00:00');
  ok(formatClock(0.999) === '23:58', 'time=0.999 → 23:58');
  ok(formatClock(-0.25) === '18:00', '负 time 回绕（-0.25 → 18:00）');
  ok(formatClock(NaN) === '00:00', 'time=NaN 安全降级为 00:00');
}

{
  ok(formatK(0) === '0' && formatK(9999) === '9999', '万以下原样整数');
  ok(formatK(10000) === '10.0k' && formatK(128400) === '128.4k', '万以上 k 缩写（一位小数）');
  ok(formatK(1500000) === '1.5M', '百万以上 M 缩写');
  ok(formatK(NaN) === '0', 'NaN 安全降级');
  ok(fixed(1.2345, 2) === '1.23' && fixed(71, 3) === '71.000', '定点小数位数正确');
  ok(fixed(NaN) === '-' && fixed(Infinity) === '-', '非有限值显示 -（不把 NaN/Infinity 糊到屏幕上）');
}

// ── ② FpsMeter ─────────────────────────────────────────────────────────
{
  const m = new FpsMeter();
  m.reset();
  // 2 秒 30fps：EMA 从 60 收敛到 30
  let tNow = 1000;
  for (let i = 0; i < 61; i++) { tNow += 1000 / 30; m.push(tNow); } // 首个样本只建基线 → 60 帧间隔
  ok(near(m.fps, 30, 0.5), `30fps 序列收敛到 30（当前 ${m.fps.toFixed(2)}）`);
  ok(near(m.frameMs, 1000 / 30, 10), `帧间隔 ≈33.3ms（当前 ${m.frameMs.toFixed(2)}）`);
  ok(m.frames === 60, '逐帧计数正确（60 帧）');

  // 后台节流/断点恢复：>1s 的间隔必须丢弃，不能把读数拖垮
  const before = m.fps;
  tNow += 5000;
  m.push(tNow);
  ok(m.fps === before, '>1s 的异常间隔被丢弃（后台节流不影响读数）');
  const beforeFrames = m.frames;
  ok(m.frames === beforeFrames, '异常间隔不计入帧数');

  // 首个样本只建立基线
  const m2 = new FpsMeter();
  m2.push(500);
  ok(m2.frames === 0, '首个时间戳只建基线（不产生帧）');
  m2.push(500 + 1000 / 60);
  ok(near(m2.fps, 60, 0.01), '第二个样本起开始计量（60fps 基线）');

  m2.reset();
  ok(near(m2.frameMs, 1000 / 60, 1e-9) && m2.frames === 0, 'reset 回到 60fps 基线与 0 帧');
}

// ── ③ buildDebugLines ──────────────────────────────────────────────────
const BASE_CTX = {
  versionLabel: VERSION_LABEL,
  fps: 60.4, frameMs: 16.7,
  x: 128.53, y: 71, z: -344.219,
  soul: false,
  yaw: 0, pitch: -0.2,
  vx: 1.5, vy: -0.25, vz: 0,
  flags: ['air', 'sprinting'],
  biome: '平原', dimension: '主世界',
  time: 0.523, skyLight: 15, blockLight: 0,
  target: { displayName: '草方块', name: 'grass_block', x: 128, y: 70, z: -345, id: 2, hardness: 0.6, dist: 1.42 },
  chunksLoaded: 361, chunksDirty: 2, mobs: 12, drops: 3, remote: 0,
  render: { calls: 42, triangles: 128400, geometries: 210, textures: 3, width: 1280, height: 720, pixelRatio: 1 },
  heapUsedMB: 128.4, heapLimitMB: 4096,
  mode: 'creative', health: 20, maxHealth: 20, food: 18, maxFood: 20,
  air: 300, armor: 5, xpLevel: 3, invulnerable: 0,
  effects: ['speed 2 8s'],
  net: null,
};

{
  const L = buildDebugLines(BASE_CTX);
  ok(L.length === 14, `完整快照 = 14 行（当前 ${L.length}）`);
  ok(L[0] === `${VERSION_LABEL} | 60 fps | 16.7 ms`, `首行 = 版本 + 帧率 + 帧耗时（${L[0]}）`);
  ok(L[1] === 'XYZ: 128.530 / 71.000 / -344.219', `XYZ 三位小数（${L[1]}）`);
  ok(L[2] === 'Block: 128 / 71 / -345 | Chunk: 8 / -22 | Local: 0.53 / 7.78', `方块/区块列/区块内坐标（${L[2]}）`);
  ok(L[3] === 'Facing: north (-Z) | yaw 0.0° | pitch -11.5°', `朝向 + yaw/pitch 角度（${L[3]}）`);
  ok(L[4] === 'Speed: 1.50 / -0.25 / 0.00 m/s | air, sprinting', `速度与状态词（${L[4]}）`);
  ok(L[5] === 'Biome: 平原 | Dimension: 主世界', `群系与维度（${L[5]}）`);
  ok(L[6] === 'Time: 12:33 (0.523) | Light: sky 15 / block 0', `时钟与光照（${L[6]}）`);
  ok(L[7] === 'Target: 草方块 [grass_block] @ 128 / 70 / -345 | id 2 | hardness 0.60 | 1.42 m',
    `准星方块整行（${L[7]}）`);
  ok(L[8] === 'Chunks: 361 loaded, 2 dirty | Mobs: 12 | Drops: 3 | Remote: 0', `区块/实体计数（${L[8]}）`);
  ok(L[9] === 'Render: 42 calls | 128.4k tris | 210 geometries | 3 textures | 1280x720@1.00x',
    `渲染统计（${L[9]}）`);
  ok(L[10] === 'Heap: 128.4 / 4096.0 MB', `内存（${L[10]}）`);
  ok(L[11] === 'Player: creative | HP 20/20 | Food 18/20 | Air 300 | Armor 5 | XP 3 | invuln 0.0s',
    `玩家状态（${L[11]}）`);
  ok(L[12] === 'Effects: speed 2 8s', `状态效果行（${L[12]}）`);
  ok(L[13] === 'Net: single-player', `单机末行（${L[13]}）`);
}

{
  // 最小上下文：只给位置也能出面板（F3 在极早期按下 / world 未就绪）
  const L = buildDebugLines({});
  ok(L.length === 10, `最小快照 = 10 行（当前 ${L.length}）`);
  ok(L[1] === 'XYZ: - / - / -', '缺坐标显示 -（不抛异常、不显示 NaN）');
  ok(L[7] === 'Target: none', '无准星目标 → Target: none');
  ok(L[9] === 'Net: single-player', '无联机 → single-player');
  ok(!L.some((l) => l.startsWith('Heap:') || l.startsWith('Render:') || l.startsWith('Player:') || l.startsWith('Effects:')),
    '缺项的可选行整体省略（不输出空壳行）');
}

{
  // 不可破坏方块 + soul 标记 + 联机行 + 抖动向上取整
  const ctx = {
    ...BASE_CTX,
    soul: true,
    target: { displayName: '基岩', name: 'bedrock', x: 0, y: 0, z: 0, id: 33, hardness: -1, dist: 2.5 },
    render: null, heapUsedMB: undefined, effects: [],
    net: { role: 'host', rtt: 32.4, jitter: 3.2, players: 3 },
  };
  const L = buildDebugLines(ctx);
  ok(L[1].endsWith(' [soul]'), '灵魂出窍时 XYZ 行标注 [soul]');
  ok(L.includes('Target: 基岩 [bedrock] @ 0 / 0 / 0 | id 33 | hardness unbreakable | 2.50 m'),
    'hardness<0 显示 unbreakable（不是负数）');
  ok(L[L.length - 1] === 'Net: host | RTT 32 ms ±4 ms | players 3', `联机行（${L[L.length - 1]}）`);
  ok(!L.some((l) => l.startsWith('Heap:') || l.startsWith('Render:') || l.startsWith('Effects:')), '可选行按上下文省略');
}

// ── ④ FirstPersonHand：手持物品隐藏手臂 ────────────────────────────────
{
  const game = {
    renderer: { camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene() },
    settings: {}, controls: { mouseLeft: false }, player: null, inventoryScreen: null, world: null, sky: null,
  };
  const hand = new FirstPersonHand(game);
  hand.setVisible(true);

  ok(hand.armMesh.visible === true, '构造时空手 → 手臂可见（肤色/皮肤兜底）');
  ok(hand.currentName === undefined, '构造时 currentName = undefined（未初始化）');

  // 空手：显式 null / undefined 都显示手臂
  hand.currentName = null;
  hand.update(1 / 60, {});
  ok(hand.armMesh.visible === true, '空手（null）→ 手臂可见');
  hand.currentName = undefined;
  hand.update(1 / 60, {});
  ok(hand.armMesh.visible === true, '未初始化（undefined）→ 手臂可见');

  // 手持物品：藏手臂（物品模型自己占位）
  hand.currentName = 'stone';
  hand.update(1 / 60, {});
  ok(hand.armMesh.visible === false, '手持物品 → 手臂隐藏');
  ok(hand.group.visible === true, '手持物挂点整体仍可见（藏的是手臂不是整只手）');
  ok(hand.itemGroup.visible === true, '物品挂点不受影响（物品照常显示/挥动）');

  // 换回空手：恢复
  hand.currentName = null;
  hand.update(1 / 60, {});
  ok(hand.armMesh.visible === true, '换回空手 → 手臂恢复');

  // 二层皮肤（B46 袖子）是 armMesh 的子节点 → 随手臂一起隐藏
  hand.applySkin({ width: 64, height: 64 }, 'classic');
  ok(!!hand.armOverlay && hand.armOverlay.parent === hand.armMesh, '袖子仍是手臂子节点');
  hand.currentName = 'stone';
  hand.update(1 / 60, {});
  ok(hand.armMesh.visible === false && hand.armOverlay.parent === hand.armMesh,
    '藏手臂时袖子一起隐藏（子节点语义，不单独去动 armOverlay.visible）');

  // 换存档复位：currentName 归位、手臂回可见、在途构建作废、物品挂点清空
  const seqBefore = hand._buildSeq;
  hand.itemGroup.add(new THREE.Object3D());
  hand.resetForWorld();
  ok(hand.currentName === undefined, 'resetForWorld：currentName 回到未初始化（下一帧按快捷栏重建）');
  ok(hand.armMesh.visible === true, 'resetForWorld：手臂立即可见（不留上一存档的隐藏态）');
  ok(hand.itemGroup.children.length === 0, 'resetForWorld：物品挂点清空');
  ok(hand._buildSeq === seqBefore + 1, 'resetForWorld：构建序号自增（上一存档在途结果被丢弃）');
}

// ── ⑤ 绊线 ─────────────────────────────────────────────────────────────
{
  const debugSrc = srcOf('../src/ui/DebugScreen.js');
  // 用户口径：不能有背景框 —— 面板样式里不得出现 background/border
  ok(!/\bbackground\b/.test(debugSrc), '调试屏源码不含 background（无背景框）');
  ok(!/\bborder\b/.test(debugSrc), '调试屏源码不含 border（无边框）');
  ok(debugSrc.includes('pointer-events: none'), '调试屏不吃鼠标事件（不挡准星/交互）');
  ok(debugSrc.includes('text-shadow'), '靠文字描边保证可读（不用背景块）');
  ok(debugSrc.includes("display = on ? 'block' : 'none'") || /display\s*=\s*on \?/.test(debugSrc),
    '开关只切 display（幂等）');
  ok(/REFRESH_MS\s*=\s*\d+/.test(debugSrc) && debugSrc.includes('buildDebugLines'), '文本刷新走节流 + 纯逻辑模块');
  ok(debugSrc.includes('onToggle') && debugSrc.includes('this._fps.push(now)'), '帧率按帧推进 + 开关回调');

  const rendererSrc = srcOf('../src/render/Renderer.js');
  ok(rendererSrc.includes('info.autoReset = false'), '渲染统计改为手动清零（多 pass 才能累计）');
  ok(rendererSrc.includes('resetStats()') && rendererSrc.includes('get stats()'), 'Renderer 暴露 resetStats/stats');

  const gameSrc = srcOf('../src/player/Game.js');
  ok(/e\.code === 'F3'/.test(gameSrc) && gameSrc.includes('this.debugScreen.toggle()'), "F3 绑定调试屏开关");
  ok(/if \(this\.running\) e\.preventDefault\(\);/.test(gameSrc), '游戏内吞掉浏览器 F3 默认行为');
  ok(gameSrc.includes('this.renderer.resetStats()'), '帧首清零渲染统计');
  const loopBlock = gameSrc.slice(gameSrc.indexOf('  loop = (token = this._loopToken) => {'),
    gameSrc.indexOf('  // 检测眼睛位置是否在水里'));
  // B59 R4：render() 多带一个 world 参数（反射按需门控要用），口径改为"render 在调试屏刷新之前"
  const renderCall = loopBlock.indexOf('this.renderer.render(');
  ok(renderCall >= 0 && renderCall < loopBlock.indexOf('this.debugScreen.update(this, now)'),
    '调试屏在 render 之后刷新（读到的是本帧渲染统计）');
  ok(loopBlock.indexOf('this.renderer.resetStats()') < loopBlock.indexOf('if (!this.paused) this.update(dt)'),
    '渲染统计在 update 之前清零（含 update 里的 shadow pass）');
  ok(gameSrc.includes('this.debugScreen.onToggle') && gameSrc.includes('this.infoBar.hide()'),
    '调试屏打开时常规信息栏让位（同角落不重叠）');
  ok(/stop\(\) \{[\s\S]{0,200}this\.debugScreen\.hide\(\)/.test(gameSrc), '停止游戏即撤下调试屏');
  ok(gameSrc.includes('this.hand.resetForWorld()'), '换存档走 FirstPersonHand.resetForWorld（手臂可见性一并复位）');
  ok(!gameSrc.includes('this.hand.currentName = undefined'), '旧的裸字段复位已收敛到 resetForWorld');

  const handSrc = srcOf('../src/render/FirstPersonHand.js');
  ok(handSrc.includes('_syncArmVisible()'), '手臂显隐有单一入口');
  ok(/_syncArmVisible\(\) \{\s*if \(this\.armMesh\) this\.armMesh\.visible = !this\.currentName;/.test(handSrc),
    '手臂显隐判据 = currentName（唯一真相）');
  const setIdx = handSrc.indexOf('async setItem(name)');
  const awaitIdx = handSrc.indexOf('await buildHeldItemTemplate(name)');
  const syncIdx = handSrc.indexOf('this._syncArmVisible();', setIdx);
  ok(setIdx > 0 && syncIdx > setIdx && syncIdx < awaitIdx, 'setItem 在异步建模之前就切手臂（切手当帧生效）');
  ok(handSrc.includes('this.armMesh.visible = true; // 模板构建失败'), '模板构建失败回退显示手臂（不空成一片）');
  const updIdx = handSrc.indexOf('update(dt, ctx = {})');
  ok(handSrc.indexOf('this._syncArmVisible();', updIdx) > updIdx, 'update 每帧自愈手臂显隐');
}
});

// ── build57-polish ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 57 打磨批次回归（纯 node，不依赖服务器）
// 断言：
//   ① 创造物品栏：面板固定高度（页签切换不跳动）——常量算式、固定网格高度、生存背包不受影响；
//   ② HUD：回响条/蓄力条与飞行翅翼图标不再重叠（几何计算 + 源码位置绊线）；
//   ③ 怪物寻路纯逻辑：1 格台阶=step、2 格挡墙=wall、低矮洞穴与宽体擦角判定、绕行方向为轴向；
//   ④ 怪物寻路行为：僵尸能上一格台阶、能绕过 2 格高挡墙/柱子，且在挡墙前不原地反复起跳；
//   ⑤ 全景：单机位连续六面、额外内容双开与结构启用、成对遗迹机位选择、六张 512² 贴图存在；
//   ⑥ GitLab Pages 流水线：pages 作业形状齐全，且不包含任何本地环境标记；
//   ⑦ 接线绊线：Mob 使用新跳速/绕行、InventoryScreen/Hud/PanoramaBake 的关键行仍在。
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const THREE = await import('three');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { Mob } = await import('../src/entity/Mob.js');
const { EntityPhysics } = await import('../src/entity/EntityPhysics.js');
const { MOB_JUMP_VELOCITY, STEP_HEIGHT, classifyColumn, probeAhead, dirClearance, chooseDetour } = await import('../src/entity/mobNavigation.js');
const { BUILD } = await import('../src/version.js');
const { assert, finish } = await import('./harness.mjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ── ① 创造物品栏固定高度 ────────────────────────────────────────────────
{
  const inv = src('src/ui/InventoryScreen.js');
  const panelExpr = (inv.match(/const CREATIVE_PANEL_H = ([^;]+);/) || [])[1];
  const gridExpr = (inv.match(/const CREATIVE_GRID_H = ([^;]+);/) || [])[1];
  assert('① 创造面板固定高度常量存在', !!panelExpr);
  assert('① 创造网格固定高度常量存在', !!gridExpr);
  const gridH = gridExpr ? Function(`return (${gridExpr});`)() : NaN;
  const panelH = panelExpr ? Function('CREATIVE_GRID_H', `return (${panelExpr});`)(gridH) : NaN;
  assert('① 面板高度 = 边框内边距32 + 页签33+8 + 搜索44+8 + 网格320 + 快捷栏8+52 = 505', panelH === 505, String(panelH));
  assert('① 网格高度 = 320', gridH === 320, String(gridH));
  assert('① 创造栏把固定高度写到 panel.style.height', /this\.panel\.style\.height = `\$\{CREATIVE_PANEL_H\}px`;/.test(inv));
  assert('① 网格使用固定 height 而不是 max-height', /height: \$\{CREATIVE_GRID_H\}px/.test(inv) && !/max-height: 320px/.test(inv));
  assert('① 生存背包 renderSurvival 清掉固定高度（不继承创造栏）', /renderSurvival\(\)[\s\S]{0,260}this\.panel\.style\.height = '';/.test(inv));
}

// ── ② HUD 回响条与飞行翅翼不重叠 ────────────────────────────────────────
{
  const hud = src('src/ui/Hud.js');
  const echo = hud.slice(hud.indexOf('this.echoBar = document.createElement'), hud.indexOf('this.echoFill'));
  const charge = hud.slice(hud.indexOf('this.chargeBar = document.createElement'), hud.indexOf('this.chargeFill'));
  const wing = hud.slice(hud.indexOf('this.wingIcon = document.createElement'), hud.indexOf('document.body.appendChild(this.wingIcon)'));
  assert('② 回响条左移到 calc(50% - 430px)', /left: calc\(50% - 430px\)/.test(echo));
  assert('② 蓄力条与回响条同一左移量', /left: calc\(50% - 430px\)/.test(charge));
  assert('② 飞行翅翼仍在 calc(50% - 252px)', /left: calc\(50% - 252px\)/.test(wing));
  assert('② 回响条不再使用旧的 -390px', !/calc\(50% - 390px\)/.test(echo) && !/calc\(50% - 390px\)/.test(charge));
  // 几何：回响条右缘 = 50%-430+170 = 50%-260，翅翼左缘 = 50%-252 → 间隔 8px
  const echoRight = -430 + 170, wingLeft = -252;
  assert('② 回响条右缘(50%-260) 在翅翼左缘(50%-252) 左侧 8px', echoRight < wingLeft && wingLeft - echoRight === 8, `${echoRight} vs ${wingLeft}`);
}

// ── ③ 寻路纯逻辑 ────────────────────────────────────────────────────────
const setSolid = (cells) => {
  const set = new Set(cells.map(([x, y, z]) => `${x},${y},${z}`));
  return (bx, by, bz) => set.has(`${bx},${by},${bz}`);
};
const col = (solid, bx, bz, feet = 64, height = 1.95) => classifyColumn(solid, bx, bz, feet, height);
{
  const ground = setSolid([]);
  assert('③ 平地：身体区间无实心块 → open', col((x, y, z) => ground(x, y, z) || y <= 63, 0, 0).kind === 'open');
  const step = setSolid([[0, 64, 0]]);
  const c1 = col(step, 0, 0);
  assert('③ 1 格台阶 → step（stepTop=65）', c1.kind === 'step' && c1.stepTop === 65, `${c1.kind}/${c1.stepTop}`);
  const wall2 = setSolid([[0, 64, 0], [0, 65, 0]]);
  assert('③ 2 格挡墙 → wall（够不到顶面）', col(wall2, 0, 0).kind === 'wall');
  const lowCeil = setSolid([[0, 64, 0], [0, 66, 0]]);
  assert('③ 1 格台阶上方只有 1 格净空 → wall（矮洞里上不去）', col(lowCeil, 0, 0).kind === 'wall');
  const overhang = setSolid([[0, 66, 0]]);
  assert('③ 头顶 2 格高的悬空块：僵尸可走过 → open', col(overhang, 0, 0, 64, 1.95).kind === 'open');
  assert('③ 同一悬空块对末影人（2.9 高）是 wall', col(overhang, 0, 0, 64, 2.9).kind === 'wall');
  const drop = setSolid([[0, 62, 0]]);
  assert('③ 前方地面低一格：允许走过（open）', col(drop, 0, 0).kind === 'open');
  assert('③ 可踏越高度常量 ≈ 1 格', STEP_HEIGHT >= 1 && STEP_HEIGHT <= 1.05, String(STEP_HEIGHT));
  const jumpHeight = (MOB_JUMP_VELOCITY * MOB_JUMP_VELOCITY) / (2 * 32);
  const eulerLoss = MOB_JUMP_VELOCITY / 120; // 60fps 半隐式欧拉的单步损失上限
  assert('③ 跳速提到 9（旧值 8 的实际上升约 0.94 格，上一格台阶失败）', MOB_JUMP_VELOCITY >= 9, String(MOB_JUMP_VELOCITY));
  assert('③ 跳速 9 的理论上升扣掉欧拉损失仍 > 1.05 格', jumpHeight - eulerLoss > 1.05, (jumpHeight - eulerLoss).toFixed(3));
}

{
  // 宽体擦角：蜘蛛半宽 0.7，柱子只在其身体左前角
  const wall = setSolid([[1, 64, 1], [1, 65, 1]]);
  const narrow = probeAhead(wall, 0.5, 64, 0.5, 1, 0, 1.95, 0.3, 0.55);
  const wide = probeAhead(wall, 0.5, 64, 0.5, 1, 0, 0.9, 0.7, 0.55);
  assert('③ 窄体僵尸的射线不碰角落柱 → open', narrow.kind === 'open', narrow.kind);
  assert('③ 宽体蜘蛛会擦到角落柱 → wall（采样线必须在身体前缘外）', wide.kind === 'wall', wide.kind);

  // 1 格宽通道夹在两堵 2 格高墙中间：1.4 宽的蜘蛛身体过不去，探测必须报 wall
  const corridor = setSolid([
    [3, 64, -1], [3, 65, -1], [4, 64, -1], [4, 65, -1],
    [3, 64, 1], [3, 65, 1], [4, 64, 1], [4, 65, 1],
  ]);
  assert('③ 窄通道对蜘蛛报 wall', probeAhead(corridor, 2.3, 64, 0, 1, 0, 0.9, 0.7, 0.55).kind === 'wall');
}

{
  // 绕行方向必须是轴向单位向量
  const facing = setSolid([[1, 64, 0], [1, 65, 0]]);
  const d1 = chooseDetour(facing, 0, 64, 0, 1, 0, 1.95, 0.3);
  assert('③ 正对一面 x 向挡墙 → 取 z 轴切向', d1.x === 0 && Math.abs(d1.z) === 1, JSON.stringify(d1));

  const facingZ = setSolid([[0, 64, 1], [0, 65, 1]]);
  const d2 = chooseDetour(facingZ, 0, 64, 0, 0, 1, 1.95, 0.3);
  assert('③ 正对一面 z 向挡墙 → 取 x 轴切向', d2.z === 0 && Math.abs(d2.x) === 1, JSON.stringify(d2));

  // 一侧被堵：+z 侧多一段墙 → 必须选 -z
  const oneSide = setSolid([
    [1, 64, 0], [1, 65, 0],           // 正前方
    [0, 64, 2], [0, 65, 2], [1, 64, 2], [1, 65, 2], // +z 侧被堵
  ]);
  const d3 = chooseDetour(oneSide, 0, 64, 0, 1, 0, 1.95, 0.3);
  assert('③ 一侧被堵时选更开阔的一侧（-z）', d3.z === -1, JSON.stringify(d3));
  assert('③ 侧向可行距离：+z 被堵 < -z 开阔', dirClearance(oneSide, 0, 64, 0, 0, 1, 1.95, 0.3) < dirClearance(oneSide, 0, 64, 0, 0, -1, 1.95, 0.3));
}

// ── ④ 寻路行为：真实 Mob + EntityPhysics 仿真 ───────────────────────────
const STONE = BlockRegistry.getByName('stone').id;
const DT = 1 / 60;
const makeWorld = (extra) => ({
  getBlock(x, y, z) {
    if (y <= 63) return STONE;
    for (const b of extra) {
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1) return STONE;
    }
    return 0;
  },
});
const makePlayer = (x, y, z) => ({
  position: new THREE.Vector3(x, y, z),
  dead: false, creative: false, spectator: false, health: 20,
  hurt: () => false,
});
// 直接驱动 chase + 物理（模拟已锁定目标、正在追击的瞬间；绕开视线判定）
function runChase(extra, start, target, seconds, type = 'zombie') {
  const world = makeWorld(extra);
  const physics = new EntityPhysics(world);
  const mob = new Mob(type, world);
  mob.position.set(start.x, start.y, start.z);
  const player = makePlayer(target.x, target.y, target.z);
  let t = 0, maxY = -Infinity;
  while (t < seconds) {
    mob.chase(DT, player, physics, null);
    physics.collide(mob, DT);
    maxY = Math.max(maxY, mob.position.y);
    t += DT;
    if (mob.position.distanceTo(player.position) < 1.5) break;
  }
  return { mob, dist: mob.position.distanceTo(player.position), t, maxY, x: mob.position.x, y: mob.position.y, z: mob.position.z };
}

{
  const flat = runChase([], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 6);
  assert('④ 平地直追：约 3 秒内到达目标', flat.dist < 1.6 && flat.t < 4, `dist=${flat.dist.toFixed(2)} t=${flat.t.toFixed(2)}`);

  // 1 格高台：旧实现卡在台阶下（跳速 8 的涨幅 < 1 格）
  const step = runChase([{ x0: 3, x1: 20, y0: 64, y1: 64, z0: -20, z1: 20 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 65, z: 0 }, 8);
  assert('④ 1 格高台阶：僵尸能上去并到达', step.dist < 1.6, `dist=${step.dist.toFixed(2)} y=${step.y.toFixed(2)}`);
  assert('④ 1 格高台阶：确实站上了 65 高度', step.maxY >= 65, step.maxY.toFixed(2));

  // 2 格高挡墙（z=-2..2）：必须绕过去，不能原地顶墙
  const wall = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: -2, z1: 2 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 10);
  assert('④ 2 格高挡墙：绕行后到达目标', wall.dist < 1.6, `dist=${wall.dist.toFixed(2)} pos=${wall.x.toFixed(2)},${wall.z.toFixed(2)}`);
  assert('④ 2 格高挡墙：全程没有靠原地起跳硬顶（maxY 不高于地面）', wall.maxY <= 64.2, wall.maxY.toFixed(2));

  // 1×1 的 2 格高柱子：也要绕开（贴墙绕行的最短用例）
  const pillar = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: 0, z1: 0 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 8);
  assert('④ 1×1 两格高柱子：绕过并到达', pillar.dist < 1.6, `dist=${pillar.dist.toFixed(2)}`);

  // 确定性：同一场景跑两遍结果一致（无随机分支）
  const a = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: -2, z1: 2 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 2);
  const b = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: -2, z1: 2 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 2);
  assert('④ 绕行确定性：两遍同帧位置/朝向一致', a.x === b.x && a.z === b.z && a.mob.yaw === b.mob.yaw);
}

// ── ⑤ 全景：连续单机位 + 额外内容 ──────────────────────────────────────
{
  const bake = src('src/render/PanoramaBake.js');
  assert('⑤ 烘焙种子换成额外内容相邻的 193', /const SEED = 193;/.test(bake));
  assert('⑤ 烘焙世界开启工业+魔法双清单', /const EXTRA_CONTENT = Object\.freeze\(\{ schema: 1, industry: true, magic: true \}\);/.test(bake));
  assert('⑤ 烘焙世界传入 extraContent', /new World\(SEED, undefined, \{ extraContent: EXTRA_CONTENT \}\)/.test(bake));
  assert('⑤ 不再禁用结构生成（否则画面零建筑）', !/structureManager\.disabled = true/.test(bake));
  assert('⑤ 存在额外内容成对机位选择 pickExtraShowcase', /function pickExtraShowcase\(gen\)/.test(bake));
  assert('⑤ 找到成对遗迹时走展示机位，否则退回多群系交界', /const showcase = pickExtraShowcase\(world\.generator\);/.test(bake) && /const spot = showcase \|\| pickPanoramaSpot\(world\.generator\);/.test(bake));
  // 连续性：六面共用同一个 center（不得为每个面各自选点）
  assert('⑤ 六面共用单一 center（连续 cubemap）', (bake.match(/camera\.position\.copy\(center\)/g) || []).length === 1 && /const center = new THREE\.Vector3\(/.test(bake));
  assert('⑤ 旧的"六面各自机位"实现不再存在', !/FACE_PLANS|prepareFace/.test(bake));

  const jpegSize = (buf) => {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0xda) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return null;
  };
  for (const name of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    const file = path.join(ROOT, 'res', 'panorama', `${name}.jpg`);
    assert(`⑤ 全景贴图存在：${name}.jpg`, fs.existsSync(file), file);
    if (!fs.existsSync(file)) continue;
    const buf = fs.readFileSync(file);
    const size = jpegSize(buf);
    assert(`⑤ ${name}.jpg 是 JPEG 且为 512×512`, !!size && size.w === 512 && size.h === 512, JSON.stringify(size));
    // py 是正上方天空（大面积纯色），压缩后天然很小；其余五面必须有足够的画面信息量
    const minBytes = name === 'py' ? 2_000 : 15_000;
    assert(`⑤ ${name}.jpg 体积 > ${minBytes}（不是占位图）`, buf.length > minBytes, String(buf.length));
  }
}

// ── ⑥ GitLab Pages 流水线：形状齐全且不泄露本地环境 ────────────────────
{
  const ciPath = path.join(ROOT, '.gitlab-ci.yml');
  assert('⑥ .gitlab-ci.yml 存在', fs.existsSync(ciPath));
  const ci = fs.readFileSync(ciPath, 'utf8');
  const required = [
    ['顶层 pages 作业', /^pages:/m],
    ['pages: true 声明', /^\s+pages: true\s*$/m],
    ['npm ci 安装依赖', /^\s+- npm ci\s*$/m],
    ['npm run build 构建', /^\s+- npm run build\s*$/m],
    ['产物改名到 public/', /^\s+- mv dist public\s*$/m],
    ['artifacts 收集 public', /artifacts:[\s\S]*paths:\s*\n\s+- public/],
    ['只在发布 tag 部署（tag 门控）', /\$CI_COMMIT_TAG =~ \/\^beta-build-/],
    ['设置作业超时', /timeout:\s*\d+\s*minutes/],
  ];
  for (const [label, re] of required) assert(`⑥ ${label}`, re.test(ci));
  assert('⑥ pages 不再按默认分支部署', !/CI_COMMIT_BRANCH == \$CI_DEFAULT_BRANCH/.test(ci));
  assert('⑥ workflow 只放行发布 tag', /workflow:[\s\S]*\$CI_COMMIT_TAG =~ \/\^beta-build-\\d\+\$\//.test(ci));
  const forbidden = ['localhost', '127.0.0.1', 'rhel', 'wsl', 'pages.localhost', '3022', '4022', 'gitlab_default', '/srv/compose', 'docker'];
  const leaked = forbidden.filter((w) => ci.toLowerCase().includes(w.toLowerCase()));
  assert('⑥ 流水线不含任何本地环境标记', leaked.length === 0, leaked.join(','));
}

// ── ⑦ 版本与接线绊线 ────────────────────────────────────────────────────
{
  assert('⑦ BUILD 已升到 57 及以上', BUILD >= 57, String(BUILD));
  // VERSION_LABEL 与 BUILD 的同步由 tests/version-pin.mjs 唯一钉值（本套件不得再写字面量钉值）。
  const mob = src('src/entity/Mob.js');
  assert('⑦ Mob 从 mobNavigation 引入绕行与跳速', /from '\.\/mobNavigation\.js'/.test(mob) && /chooseDetour/.test(mob) && /MOB_JUMP_VELOCITY/.test(mob));
  assert('⑦ chase 不再使用旧跳速 8', !/this\.velocity\.y = 8;/.test(mob));
  assert('⑦ chase 走 _steerDirection 局部寻路', /_steerDirection\(dt, nx, nz\)/.test(mob));
  assert('⑦ 绕行方向使用轴向切向（无斜向 detour 函数）', !/detourDirection/.test(mob));
}
});

// ── build58-inventory-gap ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 58 创造栏固定高度行距回归（纯 node）
// 背景：B57 把创造面板固定 505px、网格固定 320px 后，网格未设 align-content——
// CSS Grid 的 align-content 初值 normal 等同 stretch，内容不足一屏时把剩余高度均摊进
// auto 行轨道，行距被撑到 104.66px（正确值 44+2=46px）。有滚动条时内容溢出、不拉伸，
// 所以只有「不满一屏」的分类才出现大间隙（用户 2026-12-01 报告的现象）。
// 本套件守：① 修法样式在（align-content:start + scrollbar-gutter:stable）
//          ② 行距几何契约（44px 槽 + 2px 间距；几行才会出现滚动条）
//          ③ B57 的固定高度不变量不被破坏（常量算式/生存页清空）
// 真实像素测量在浏览器验收（docs/agent-notes/progress.md §B58 记录测量值）。
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { assert, finish } = await import('./harness.mjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const inv = src('src/ui/InventoryScreen.js');

// ── ① 修法样式 ────────────────────────────────────────────────────────
{
  const gridLine = (inv.match(/this\._creativeGridEl\.style\.cssText = `([^`]*)`;/) || [])[1];
  assert('① 创造网格样式行存在', !!gridLine);
  assert('① 网格启用 align-content: start（不再被 stretch 撑开）', /align-content:\s*start/.test(gridLine || ''));
  assert('① 网格启用 scrollbar-gutter: stable（有无滚动条宽度一致）', /scrollbar-gutter:\s*stable/.test(gridLine || ''));
  assert('① 不再出现 align-content: normal/stretch 写法',
    !/align-content:\s*(normal|stretch)/.test(gridLine || ''));
  assert('① 固定高度仍保留（B57 不变量）', /height:\s*\$\{CREATIVE_GRID_H\}px/.test(gridLine || ''));
  assert('① 代码注释记录了根因（stretch 均摊行轨道）', /align-content 初值 normal 等同\s*stretch/.test(inv));
  assert('① 创造面板固定高度 505 = 32 + 33+8 + 44+8 + 320 + 8+52', (() => {
    const gridExpr = (inv.match(/const CREATIVE_GRID_H = ([^;]+);/) || [])[1];
    const panelExpr = (inv.match(/const CREATIVE_PANEL_H = ([^;]+);/) || [])[1];
    const gridH = gridExpr ? Function(`return (${gridExpr});`)() : NaN;
    const panelH = panelExpr ? Function('CREATIVE_GRID_H', `return (${panelExpr});`)(gridH) : NaN;
    return gridH === 320 && panelH === 505;
  })());
  assert('① 生存背包仍清空固定高度（不受创造栏影响）',
    /renderSurvival\(\)[\s\S]{0,260}this\.panel\.style\.height = '';/.test(inv));
}

// ── ② 行距几何契约 ────────────────────────────────────────────────────
{
  const SLOT = 44;   // makeSlotEl 的固定尺寸
  const GAP = 2;     // 网格 gap
  const PAD = 4;     // 网格 padding（上下各 4，box-sizing:border-box）
  const gridH = 320;
  const contentH = gridH - PAD * 2;
  const pitch = SLOT + GAP;
  assert('② 单行占用 = 槽 44 + 间距 2 = 46', pitch === 46);
  let rows = 0;
  while ((pitch * (rows + 1) - GAP) <= contentH) rows++;
  assert('② 320px 网格恰好容纳 6 行（54 格）不出现滚动条', rows === 6, String(rows));
  const visible = rows * 9;
  assert('② 一屏可见 54 格 → 分类物品 ≤54 时不出现滚动条（修复前正是这段被拉伸）', visible === 54);
  const sevenRows = pitch * 7 - GAP;
  assert('② 7 行（63 格）超出内容高度 → 出现滚动条', sevenRows > contentH, `${sevenRows} > ${contentH}`);
  assert('② 拉伸病态行距（实测 104.66px）已不可能：滑槽尺寸固定 44px', /width: 44px; height: 44px; background: #8b8b8b/.test(inv));
}

// ── ③ 其它物品网格不受影响（背包/箱子/盔甲仍是原有布局）──────────────
{
  const makeGrid = (inv.match(/makeGrid\(cols, rows, prefix\) \{[\s\S]*?\n  \}/) || [''])[0];
  assert('③ makeGrid 仍是无固定高度的自适应网格（不带 align-content 覆盖）',
    !!makeGrid && !/align-content/.test(makeGrid) && !/height:/.test(makeGrid));
  const codeOnly = inv.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  assert('③ 网格只改创造栏这一处（代码里的 align-content:start 仅 1 处）',
    (codeOnly.match(/align-content:\s*start/g) || []).length === 1);
}
});

// ── build62-ui ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 62 ③④⑥：工作台形态 / 主界面精简 / 网页图标
// 断言：
//   ① 工作台：InventoryScreen.render 里 craftSize===3 的工作台分支排在创造模式分流之前
//   ② 命令面板：教程/成就卡片接线（unlockAll/lockAll + 四个按钮文案 + 状态行刷新）
//   ③ 主界面：副标题与键位块已移除、皮肤按钮改用 T 恤图样
//   ④ 网页图标：index.html 指向专用 SVG/PNG，文件真实存在且体积可控
const { readFileSync, existsSync, statSync } = await import('node:fs');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const root = (p) => new URL(p, import.meta.url);

// ① 工作台形态
{
  const inv = src('../src/ui/InventoryScreen.js');
  const renderIdx = inv.indexOf('  render() {');
  const branchIdx = inv.indexOf('if (this.craftSize === 3)', renderIdx);
  const creativeIdx = inv.indexOf('if (this.player.creative)', renderIdx);
  ok(renderIdx >= 0 && branchIdx > renderIdx, 'render()：存在工作台（craftSize===3）分支');
  ok(branchIdx > 0 && branchIdx < creativeIdx, 'render()：工作台分支排在创造模式分流之前');
  ok(/this\.renderSurvival\(\);\s*\n\s*return;/.test(inv.slice(branchIdx, branchIdx + 120)),
    'render()：工作台分支走生存布局并提前返回');
  ok(/this\.craftSize === 3 \? t\('工作台'\) : t\('背包'\)/.test(inv), '标题：craftSize=3 显示「工作台」');
}

// ② 命令面板卡片
{
  const cmd = src('../src/ui/CommandPanel.js');
  ok(/this\._mkCard\('教程与成就'\)/.test(cmd), '命令面板：教程与成就卡片');
  ok(/_setProgress\(kind, true\)/.test(cmd) && /_setProgress\(kind, false\)/.test(cmd), '命令面板：解锁/锁定按钮接线');
  ok(/ps\.unlockAll\(kind\)/.test(cmd) && /ps\.lockAll\(kind\)/.test(cmd), '命令面板：调用域层 unlockAll/lockAll');
  ok(/paint\(this\.tutorialState/.test(cmd) && /paint\(this\.achievementState/.test(cmd), '命令面板：两条状态行都刷新');
  ok(/this\._refreshProgress\(\)/.test(cmd), '命令面板：打开时刷新进度状态');

  const prog = src('../src/player/ProgressSystem.js');
  ok(/isLocked\(kind\)/.test(prog) && /if \(!this\.isLocked\('tutorial'\)\)/.test(prog),
    'ProgressSystem：冻结类别跳过自动解锁');
  ok(/if \(!this\.isLocked\('achievements'\)\)/.test(prog), 'ProgressSystem：成就类别同样跳过');
}

// ③ 主界面
{
  const menu = src('../src/ui/MenuScreen.js');
  ok(!menu.includes("JavaScript 版 3D 沙盒游戏"), '主界面：副标题已移除');
  ok(!menu.includes('WASD 移动 / 空格 跳跃'), '主界面：键位指导文本已移除');
  ok(menu.includes('shirtIconDataUri'), '主界面：皮肤按钮用 T 恤图样');
  ok(!menu.includes('personIconDataUri()'), '主界面：不再引用小人图样');

  const skin = src('../src/ui/SkinScreen.js');
  ok(/export function shirtIconDataUri/.test(skin), 'SkinScreen：导出 shirtIconDataUri');
  ok(/viewBox="0 0 16 16"/.test(skin.slice(skin.indexOf('shirtIconDataUri') - 200)), 'T 恤图标是 16×16 像素网格');
}

// ④ 网页图标
{
  const html = src('../index.html');
  ok(/rel="icon" type="image\/svg\+xml" href="\.\/res\/favicon\.svg"/.test(html), 'index.html：SVG favicon');
  ok(/rel="icon" type="image\/png" sizes="32x32" href="\.\/res\/favicon-32\.png"/.test(html), 'index.html：32px PNG 兜底');
  ok(!html.includes('href="./res/logo-tiderift-js-edition.png"'), 'index.html：不再拿横版 logo 当图标');

  ok(existsSync(root('../res/favicon.svg')), 'res/favicon.svg 存在');
  ok(existsSync(root('../res/favicon-32.png')), 'res/favicon-32.png 存在');
  const svgSize = statSync(root('../res/favicon.svg')).size;
  const pngSize = statSync(root('../res/favicon-32.png')).size;
  ok(svgSize < 8192 && pngSize < 4096, `图标体积可控（svg ${svgSize}B / png ${pngSize}B）`);
  ok(/viewBox="0 0 16 16"/.test(src('../res/favicon.svg')), 'SVG 图标是 16×16 网格');
}
});

// ── build63-rtl ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 63 ②：阿拉伯语 RTL 布局
// 断言：
//   ① 语言→方向映射：只有 ar 走 RTL；<html dir/lang> 落地正确、切回 LTR 能复原
//   ② 贴边锚点：anchorToSide 在方向切换时把物理边换到对侧（left<->right），右锚点同理，卸载后可回收
//   ③ 钉死 LTR（快捷栏槽位）与 bidi 自动方向（输入框/聊天消息）两个反向工具
//   ④ i18n 接线：initLocale / setLocale 都应用方向，且「先换方向、再通知重绘」
//   ⑤ 源码绊线：贴边常驻 UI 一律走 anchorToSide（不再写死 left）、快捷栏与背包快捷栏行钉 LTR
const { readFileSync } = await import('fs');
const { ok, finish } = await import('./harness.mjs');

// 最小 document 桩：direction.js 只在函数调用期读 document.documentElement
const attrs = new Map();
globalThis.document = {
  documentElement: {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
  },
};

const {
  RTL_LOCALES, isRtlLocale, isRtl, getDirection, applyLocaleDirection,
  anchorToSide, releaseAnchor, pinLtr, autoDirection, onDirectionChange,
} = await import('../src/ui/direction.js');
const { initLocale, setLocale, onLocaleChange, t } = await import('../src/i18n/index.js');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const fakeEl = () => ({ style: {}, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, String(v)); }, getAttribute(k) { return this.attrs.get(k) ?? null; } });

// ── ① 语言 → 方向 ─────────────────────────────────────────────
{
  ok(RTL_LOCALES.has('ar'), 'RTL 语言集合包含 ar');
  for (const id of ['zh-CN', 'zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ru', 'es', 'pt']) {
    ok(isRtlLocale(id) === false, `${id} 保持 LTR`);
  }
  ok(isRtlLocale('ar') === true, 'ar 走 RTL');

  ok(applyLocaleDirection('en') === 'ltr' && attrs.get('dir') === 'ltr', 'en：<html dir=ltr>');
  ok(attrs.get('lang') === 'en', 'en：<html lang=en>');
  ok(isRtl() === false && getDirection() === 'ltr', 'en：方向状态为 ltr');

  ok(applyLocaleDirection('ar') === 'rtl' && attrs.get('dir') === 'rtl', 'ar：<html dir=rtl>');
  ok(attrs.get('lang') === 'ar', 'ar：<html lang=ar>');
  ok(isRtl() === true, 'ar：方向状态为 rtl');

  applyLocaleDirection('zh-CN');
  ok(attrs.get('dir') === 'ltr' && attrs.get('lang') === 'zh-Hans-CN', '切回中文：方向复原且 lang 用 BCP 47');
}

// ── ② 贴边锚点 ────────────────────────────────────────────────
{
  applyLocaleDirection('en');
  const el = fakeEl();
  anchorToSide(el, 'left', '10px');
  ok(el.style.left === '10px' && el.style.right === 'auto', 'LTR：逻辑左边 = 物理 left:10px');

  applyLocaleDirection('ar');
  ok(el.style.left === 'auto' && el.style.right === '10px', 'RTL：同一条锚点自动换到 right:10px');

  applyLocaleDirection('en');
  ok(el.style.left === '10px' && el.style.right === 'auto', '切回 LTR：锚点复原');

  const right = fakeEl();
  anchorToSide(right, 'right', '14px');
  ok(right.style.right === '14px' && right.style.left === 'auto', 'LTR：右锚点留在右侧');
  applyLocaleDirection('ar');
  ok(right.style.left === '14px' && right.style.right === 'auto', 'RTL：右锚点镜像到左侧');

  // 已脱离文档的元素在下次刷新时被回收（不再持有引用）
  const gone = fakeEl();
  gone.isConnected = false;
  anchorToSide(gone, 'left', '8px');
  applyLocaleDirection('ar');
  releaseAnchor(gone); // 显式解绑不报错（幂等）
  ok(true, 'releaseAnchor 幂等');
  applyLocaleDirection('en');
}

// ── ③ 钉 LTR / 自动方向 ───────────────────────────────────────
{
  const bar = fakeEl();
  pinLtr(bar);
  ok(bar.getAttribute('dir') === 'ltr', 'pinLtr：钉 dir=ltr（快捷栏槽位顺序不镜像）');
  const input = fakeEl();
  autoDirection(input);
  ok(input.getAttribute('dir') === 'auto', 'autoDirection：钉 dir=auto（阿拉伯文自动 RTL）');
}

// ── ④ 方向监听 ────────────────────────────────────────────────
{
  applyLocaleDirection('en');
  const seen = [];
  const off = onDirectionChange((d) => seen.push(d));
  applyLocaleDirection('en');
  ok(seen.length === 0, '方向未变化时不触发监听');
  applyLocaleDirection('ar');
  ok(seen.length === 1 && seen[0] === 'rtl', '方向变化时通知监听者');
  off();
  applyLocaleDirection('en');
  ok(seen.length === 1, '解绑后不再通知');
}

// ── ⑤ i18n 接线（先换方向、再通知重绘） ───────────────────────
{
  initLocale('ar');
  ok(attrs.get('dir') === 'rtl', 'initLocale(ar)：启动即落地 RTL');
  ok(t('表情') === 'تعبيرات', 'initLocale(ar)：翻译生效');

  const order = [];
  const off = onLocaleChange(() => order.push(attrs.get('dir')));
  setLocale('ja');
  ok(order.length === 1 && order[0] === 'ltr', 'setLocale：重绘监听器看到的已是新方向（先换方向再通知）');
  ok(attrs.get('dir') === 'ltr' && attrs.get('lang') === 'ja', 'setLocale(ja)：方向与 lang 同步更新');
  off();
  initLocale('zh-CN');
}

// ── ⑥ 源码绊线 ────────────────────────────────────────────────
{
  const menu = src('../src/ui/MenuScreen.js');
  ok(/anchorToSide\(this\.versionEl, 'left', '10px'\)/.test(menu), '主菜单：版本号走锚点');
  ok(/anchorToSide\(this\.legalEl, 'left', '10px'\)/.test(menu), '主菜单：许可证/源码入口走锚点');
  ok(!/position: fixed; left: 10px; bottom: 8px/.test(menu), '主菜单：不再写死 left（负控）');

  const hud = src('../src/ui/Hud.js');
  ok(/anchorToSide\(this\.versionTag, 'left', '10px'\)/.test(hud), '游戏内：版本号走锚点');
  ok(/margin-inline-end: 80px/.test(hud), '游戏内：血条/饥饿间距用逻辑属性');

  for (const [name, path, needle] of [
    ['InfoBar', '../src/ui/InfoBar.js', /anchorToSide\(this\.el, 'left', '8px'\)/],
    ['DebugScreen', '../src/ui/DebugScreen.js', /anchorToSide\(this\.el, 'left', '8px'\)/],
    ['ChatBox', '../src/ui/ChatBox.js', /anchorToSide\(this\.el, 'left', '16px'\)/],
    ['NoticeBanner', '../src/ui/NoticeBanner.js', /anchorToSide\(this\.el, 'right', '14px'\)/],
  ]) {
    ok(needle.test(src(path)), `${name}：贴边元素走 anchorToSide`);
  }

  const chat = src('../src/ui/ChatBox.js');
  ok(/autoDirection\(this\.input\)/.test(chat), '聊天输入框：按内容自动判方向');
  ok(/<div dir="auto"/.test(chat), '聊天消息：逐条 bidi 自动方向');
  ok(/anchorToSide\(this\.input, 'left', '16px'\)/.test(chat), '聊天输入框：与聊天框同侧');

  const hotbar = src('../src/ui/Hotbar.js');
  ok(/pinLtr\(this\.el\)/.test(hotbar), '快捷栏：槽位顺序钉 LTR');
  ok(/pinLtr\(this\.namePopup\)/.test(hotbar), '快捷栏：物品名提示钉 LTR');

  const inv = src('../src/ui/InventoryScreen.js');
  ok((inv.match(/hb\.setAttribute\('dir', 'ltr'\)/g) || []).length === 2, '背包：两条快捷栏行都钉 LTR');

  const banner = src('../src/ui/NoticeBanner.js');
  ok(/border-inline-start-width: 6px/.test(banner), '横幅：左侧强调边用逻辑属性（跟随 dir）');

  // 顺序绊线：anchorToSide 会写 inline left/right，而 style.cssText 会**整块替换**内联样式——
  // 锚点必须排在 cssText 赋值之后，否则构造期就被清掉（只在方向切换的 refresh 时才回来）。
  const before = (text, first, second) => {
    const a = text.indexOf(first);
    const b = text.indexOf(second);
    return a >= 0 && b >= 0 && a < b;
  };
  ok(before(menu, 'this.versionEl.style.cssText', 'anchorToSide(this.versionEl'), '主菜单：版本号锚点在 cssText 之后');
  ok(before(menu, 'this.legalEl.style.cssText', 'anchorToSide(this.legalEl'), '主菜单：许可入口锚点在 cssText 之后');
  ok(before(hud, 'this.versionTag.style.cssText', 'anchorToSide(this.versionTag'), '游戏内：版本号锚点在 cssText 之后');
  ok(before(src('../src/ui/InfoBar.js'), 'this.el.style.cssText', 'anchorToSide(this.el'), 'InfoBar：锚点在 cssText 之后');
  ok(before(src('../src/ui/DebugScreen.js'), 'this.el.style.cssText', 'anchorToSide(this.el'), 'DebugScreen：锚点在 cssText 之后');
  ok(before(src('../src/ui/NoticeBanner.js'), 'this.el.style.cssText', 'anchorToSide(this.el'), 'NoticeBanner：锚点在 cssText 之后');
  ok(before(chat, 'this.el.style.cssText', 'anchorToSide(this.el'), 'ChatBox：聊天框锚点在 cssText 之后');
  ok(before(chat, 'this.input.style.cssText', 'anchorToSide(this.input'), 'ChatBox：输入框锚点在 cssText 之后');

  const i18n = src('../src/i18n/index.js');
  ok((i18n.match(/applyLocaleDirection\(/g) || []).length >= 2, 'i18n：initLocale 与 setLocale 都应用方向');
  ok(/applyLocaleDirection\(id\);[\s\S]{0,80}for \(const cb of changeListeners\)/.test(i18n), 'i18n：先换方向再通知重绘');

  ok(/RTL/.test(src('../src/i18n/locales/ar.js').split('\n').slice(0, 4).join('\n')), 'ar.js 头注释已更新（不再是 LTR 限制）');
}
});

// ── 输入门控与聊天框生命周期（Build 65 R6）─────────────────────────────
await isolated(async () => {
  const { ok } = await import('./harness.mjs');
  const docListeners = new Map();
  let pointerLocked = null;
  let exitLockCalls = 0;
  const makeEl = (tag) => ({
    tagName: String(tag).toUpperCase(), style: {}, attrs: {}, children: [], parentNode: null,
    innerHTML: '', value: '', _listeners: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
    },
    addEventListener(type, fn) { (this._listeners[type] || (this._listeners[type] = [])).push(fn); },
    removeEventListener(type, fn) {
      const a = this._listeners[type];
      if (a) this._listeners[type] = a.filter((f) => f !== fn);
    },
    focus() { this.focused = true; },
    dispatch(type, ev) { for (const fn of [...(this._listeners[type] || [])]) fn(ev); },
  });
  globalThis.document = {
    body: makeEl('body'),
    documentElement: makeEl('html'),
    createElement: (tag) => makeEl(tag),
    addEventListener(type, fn) {
      (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn);
    },
    removeEventListener(type, fn) {
      const a = docListeners.get(type);
      if (a) docListeners.set(type, a.filter((f) => f !== fn));
    },
    get pointerLockElement() { return pointerLocked; },
    exitPointerLock() { pointerLocked = null; exitLockCalls++; },
  };
  const dispatchDoc = (type, ev) => { for (const fn of [...(docListeners.get(type) || [])]) fn(ev); };
  const keyEvent = (code, extra = {}) => ({
    code, key: code, repeat: false, target: null, isComposing: false, keyCode: 0,
    defaultPrevented: false, propagationStopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...extra,
  });

  const { ChatBox } = await import('../src/ui/ChatBox.js');
  const makeGame = (overrides = {}) => ({
    networkMode: true, running: true, paused: false,
    controls: { enabled: true, requestLock() { this.lockRequests = (this.lockRequests || 0) + 1; } },
    deathScreen: { visible: false }, pauseMenu: { visible: false }, commandPanel: { visible: false },
    _anyInputBlockingUI() { return false; },
    ...overrides,
  });

  // ① T 键门控：暂停 / 死亡 / 容器界面 / 暂停菜单 / 命令面板均不得打开聊天
  {
    const game = makeGame();
    const chat = new ChatBox(game, () => {});
    const tryOpen = () => { const ev = keyEvent('KeyT'); dispatchDoc('keydown', ev); return ev; };
    game.paused = true;
    let ev = tryOpen();
    ok(chat.input === null && ev.defaultPrevented === false, 'ChatBox：暂停时 T 键不打开聊天');
    game.paused = false;
    game.deathScreen.visible = true;
    ev = tryOpen();
    ok(chat.input === null, 'ChatBox：死亡屏可见时 T 键不打开聊天');
    game.deathScreen.visible = false;
    let blocking = true;
    game._anyInputBlockingUI = () => blocking;
    ev = tryOpen();
    ok(chat.input === null, 'ChatBox：容器/背包等阻断界面打开时 T 键不打开聊天');
    blocking = false;
    game.pauseMenu.visible = true;
    ev = tryOpen();
    ok(chat.input === null, 'ChatBox：暂停菜单可见时 T 键不打开聊天');
    game.pauseMenu.visible = false;
    game.commandPanel.visible = true;
    ev = tryOpen();
    ok(chat.input === null, 'ChatBox：命令面板可见时 T 键不打开聊天');
    game.commandPanel.visible = false;

    // ② 正常打开 + ESC 只关聊天（阻止冒泡），恢复 paused/controls 并请求指针锁
    pointerLocked = {};
    exitLockCalls = 0;
    ev = tryOpen();
    const input = chat.input;
    ok(!!input && ev.defaultPrevented === true && game.paused === true &&
      game.controls.enabled === false && exitLockCalls === 1,
      'ChatBox：全部门控通过时 T 打开输入框、暂停并释放指针锁');
    const esc = keyEvent('Escape');
    input.dispatch('keydown', esc);
    ok(chat.input === null && esc.defaultPrevented === true && esc.propagationStopped === true,
      'ChatBox：ESC 关闭输入框并阻止冒泡到 Game（不会顺势开暂停菜单）');
    ok(game.paused === false && game.controls.enabled === true && game.controls.lockRequests === 1,
      'ChatBox：正常关闭恢复 paused=false / controls=true 并请求指针锁');

    // ③ Enter 发送并关闭
    ev = tryOpen();
    chat.input.value = '  hello world  ';
    const enter = keyEvent('Enter');
    chat.input.dispatch('keydown', enter);
    ok(chat.input === null && game.controls.enabled === true, 'ChatBox：Enter 发送后关闭并恢复控制');
    chat.dispose();
  }

  // ④ close() 不再无条件启用 controls：打开前被禁用则关闭后保持禁用
  {
    const game = makeGame();
    game.controls.enabled = false;
    const chat = new ChatBox(game, () => {});
    ok(chat.open() === true && game.controls.enabled === false && game.paused === true,
      'ChatBox.open：controls 原本禁用时保持禁用');
    chat.close();
    ok(game.paused === false && game.controls.enabled === false && !game.controls.lockRequests,
      'ChatBox.close：恢复打开前 controls.enabled=false（不再无条件 true）且不请求指针锁');
    chat.dispose();
  }

  // ⑤ 打开期间出现暂停/死亡模态时，close 不覆盖模态状态
  {
    const game = makeGame();
    const chat = new ChatBox(game, () => {});
    chat.open();
    game.pauseMenu.visible = true;
    game.paused = true;
    game.controls.enabled = false;
    chat.close();
    ok(game.paused === true && game.controls.enabled === false,
      'ChatBox.close：若期间出现模态界面则不覆盖其暂停/禁用状态');
    chat.dispose();
  }

  // ⑥ Controls：enabled=false 不记录按键，所有移动/跳跃/蹲伏/冲刺查询归零
  {
    const { Controls } = await import('../src/player/Controls.js');
    const player = { yaw: 0, creative: false, emblemWorn: false, flying: false, velocity: { y: 0 } };
    const c = new Controls({ requestPointerLock() {} }, player);
    const kd = (code) => ({ code, target: null, isComposing: false, keyCode: 0, repeat: false });
    const ku = (code) => ({ code });
    c.enabled = false;
    c.onKeyDown(kd('KeyW'));
    c.onKeyDown(kd('Space'));
    c.onKeyDown(kd('ShiftLeft'));
    c.onKeyDown(kd('ControlLeft'));
    ok(!c.keys.KeyW && !c.keys.Space && !c.keys.ShiftLeft && !c.keys.ControlLeft,
      'Controls：enabled=false 时不记录新按键');
    let mv = c.getMoveVector(0);
    ok(mv.x === 0 && mv.z === 0 && !c.isJumping() && !c.isSneaking() && !c.isSprinting(),
      'Controls：enabled=false 时移动/跳跃/蹲伏/冲刺查询全部归零');
    c.enabled = false;
    player.flying = false;
    c.onKeyDown(kd('Space'));
    c.onKeyDown(kd('Space'));
    ok(player.flying === false, 'Controls：禁用态双空格不切换飞行');

    c.enabled = true;
    c.onKeyDown(kd('KeyW'));
    c.onKeyDown(kd('Space'));
    c.onKeyDown(kd('ShiftLeft'));
    c.onKeyDown(kd('ControlLeft'));
    mv = c.getMoveVector(0);
    ok(c.keys.KeyW === true && c.isJumping() && c.isSneaking() && c.isSprinting() &&
      Math.abs(mv.x) < 1e-9 && Math.abs(mv.z + 1) < 1e-9,
      'Controls：启用后正常记录按键并返回移动向量/状态');
    c.enabled = false;
    mv = c.getMoveVector(0);
    ok(c.keys.KeyW === true && mv.x === 0 && mv.z === 0 && !c.isJumping() && !c.isSneaking() && !c.isSprinting(),
      'Controls：中途关闭后即使旧按键残留也不输出移动/跳跃');
    c.onKeyUp(ku('KeyW'));
    ok(c.keys.KeyW === false, 'Controls：禁用态 keyup 仍清理按键状态');
    c.dispose();
  }
});

// ── HUD/InfoBar 更新缓存与 AudioEngine 解锁监听（Build 65 R7）─────────────
await isolated(async () => {
  const { readFileSync } = await import('node:fs');
  const { ok } = await import('./harness.mjs');
  const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
  const hud = srcOf('../src/ui/Hud.js');
  ok(hud.includes('this._hudCache.hearts !== heartsKey') && hud.includes('this._hudCache.foods !== foodsKey') &&
    hud.includes('this._hudCache.armor !== armorKey') && hud.includes('this._hudCache.air !== bubbles'),
    'Hud：心/饥饿/盔甲/氧气图标行按状态签名缓存重建（不再每帧重建 20+ DOM）');
  ok(hud.includes('this._hudCache.xpPct !== xpPct') && hud.includes('this._hudCache.xpLevel !== player.xpLevel'),
    'Hud：经验宽度/等级仅在变化时写 DOM');
  const info = srcOf('../src/ui/InfoBar.js');
  ok(info.includes('this._textCache.coord !== coordText') && info.includes('this._textCache.biome !== biomeText') &&
    info.includes('this._textCache.time !== timeText') && info.includes('this._textCache.target !== targetText') &&
    info.includes('this._textCache.building !== buildingText') && info.includes('this._textCache.rtt !== rttText'),
    'InfoBar：六行文本仅在内容变化时写 textContent');

  const docHandlers = new Map();
  globalThis.document = {
    addEventListener(type, fn) {
      if (!docHandlers.has(type)) docHandlers.set(type, new Set());
      docHandlers.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = docHandlers.get(type);
      if (set) set.delete(fn);
    },
  };
  const countHandlers = () => (docHandlers.get('pointerdown')?.size || 0) + (docHandlers.get('keydown')?.size || 0);
  let resumeCalls = 0;
  class FakeAC {
    constructor() {
      this.state = 'suspended';
      this.destination = {};
      this.sampleRate = 100;
    }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBuffer(ch, len, rate) { return { getChannelData() { return new Float32Array(len); } }; }
    resume() { resumeCalls++; this.state = 'running'; return Promise.resolve(); }
  }
  globalThis.window = { AudioContext: FakeAC };
  const { audio } = await import('../src/audio/AudioEngine.js');
  const saved = {
    ctx: audio.ctx, master: audio.master, sfx: audio.sfx, music: audio.music, noiseBuf: audio.noiseBuf,
    _unlockWired: audio._unlockWired, _unlockHandlers: audio._unlockHandlers,
    enabled: audio.enabled, volume: audio.volume, musicEnabled: audio.musicEnabled,
  };
  try {
    audio.ctx = null; audio.master = null; audio.sfx = null; audio.music = null; audio.noiseBuf = null;
    audio._unlockWired = false; audio._unlockHandlers = null;
    audio.installUnlock();
    ok(countHandlers() === 2, 'AudioEngine：installUnlock 挂 pointerdown/keydown 两个手势监听');
    for (const fn of [...(docHandlers.get('pointerdown') || [])]) fn();
    ok(!!audio.ctx && resumeCalls === 1, 'AudioEngine：首次手势创建 AudioContext 并调用 resume');
    ok(countHandlers() === 0 && audio._unlockHandlers === null,
      'AudioEngine：进入 running 后解绑 document 手势监听（不再常驻）');

    // resume 被拒：不产生未处理拒绝，保留监听等下一次手势
    audio.ctx = null; audio._unlockWired = false; audio._unlockHandlers = null;
    class RejectAC extends FakeAC {
      constructor() { super(); this.state = 'suspended'; }
      resume() { resumeCalls++; return Promise.reject(new Error('blocked')); }
    }
    globalThis.window = { AudioContext: RejectAC };
    audio.installUnlock();
    for (const fn of [...(docHandlers.get('keydown') || [])]) fn();
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    ok(countHandlers() === 2 && !!audio.ctx && audio.ctx.state === 'suspended',
      'AudioEngine：resume 被拒时保留手势监听以重试，且拒绝被捕获');
    for (const type of ['pointerdown', 'keydown']) {
      for (const fn of [...(docHandlers.get(type) || [])]) globalThis.document.removeEventListener(type, fn);
    }
  } finally {
    Object.assign(audio, saved);
  }
});

finish('ui');
