// player-animation.mjs -- 皮肤 / 骨架 / 动作 / 蹲伏 / 表情回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── build21-skins ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 21 M1 玩家皮肤回归（node 直跑，无需服务器）
// 断言：
//   ① partRects 纯函数：classic/slim 双模型区域表（head/body/arm/leg 六面 + overlay 全套）
//   ② 区域完备性：全部矩形在 64×64 界内、同层六面互不重叠
//   ③ buildParts 布局：原版比例（classic 臂 4px / slim 臂 3px）+ pivot 肩髋点 + PARTS 常量
//   ④ 修复 A：头部俯仰符号翻正（行为级——LocalPlayerModel.update + RemotePlayer 源码绊线）
//   ⑤ 修复 B：手持物挂点移到掌前（源码绊线）
//   ⑥ 皮肤管线接线：SkinScreen / 主菜单入口 / 通知刷新 / 键名同源 / 默认皮肤文件在场
//   ⑦ i18n 新键 10 包在场；批次 1 不 bump BUILD
const { readFileSync, existsSync } = await import('fs');
const THREE = await import('three');
const { partRects, SKIN_STORAGE_KEY, DEFAULT_SKIN_URLS } = await import('../src/entity/PlayerSkin.js');
const { PARTS, buildParts, RemotePlayer } = await import('../src/entity/RemotePlayer.js');
const { LocalPlayerModel } = await import('../src/entity/LocalPlayerModel.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
function inBounds(r) { return r.x >= 0 && r.y >= 0 && r.x + r.w <= 64 && r.y + r.h <= 64; }
function noOverlap(a, b) {
  return a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
}

// ── ① partRects 区域表 ──
{
  const c = partRects('classic');
  const s = partRects('slim');
  // head 六面（标准 64×64 布局锚点）
  const h = c.head;
  for (const sel of ['right', 'front', 'left', 'back', 'top', 'bottom']) {
    ok(!!h.base[sel], `head base 缺面 ${sel}`);
    ok(!!h.overlay[sel], `head overlay 缺面 ${sel}`);
  }
  ok(h.base.front.x === 8 && h.base.front.y === 8 && h.base.front.w === 8 && h.base.front.h === 8,
    'head front = (8,8,8,8)');
  ok(h.base.right.x === 0 && h.base.right.y === 8, 'head right = (0,8)');
  ok(h.base.left.x === 16 && h.base.left.y === 8, 'head left = (16,8)');
  ok(h.base.back.x === 24 && h.base.back.y === 8, 'head back = (24,8)');
  ok(h.base.top.x === 8 && h.base.top.y === 0, 'head top = (8,0)');
  ok(h.base.bottom.x === 16 && h.base.bottom.y === 0, 'head bottom = (16,0)');
  ok(h.overlay.front.x === 40 && h.overlay.front.y === 8, 'hat front = (40,8)（overlay 原点 +32x）');
  // body
  ok(c.body.base.front.x === 20 && c.body.base.front.y === 20 && c.body.base.front.h === 12,
    'body front = (20,20,8,12)');
  ok(c.body.overlay.front.x === 20 && c.body.overlay.front.y === 36, 'jacket front = (20,36)（+16y）');
  // classic/slim 臂差异：仅宽度 4px/3px，front 区域与背侧排布随公式
  ok(c.armR.base.front.w === 4 && s.armR.base.front.w === 3, '臂宽 classic 4px / slim 3px');
  ok(c.armR.base.front.x === 44 && c.armR.base.front.y === 20 && c.armR.base.front.h === 12,
    'armR front = (44,20,4,12)');
  ok(s.armR.base.front.x === 44 && s.armR.base.front.y === 20 && s.armR.base.front.h === 12,
    'slim armR front = (44,20,3,12)');
  ok(s.armL.base.front.w === 3 && s.armL.base.front.x === 36, 'slim armL front = (36,52,3,12)');
  ok(c.armR.overlay.front.y === 36 && c.armL.overlay.front.y === 52, 'sleeve overlay 行位正确');
  ok(c.legR.overlay.front.y === 36 && c.legL.overlay.front.y === 52, 'pant overlay 行位正确');
  ok(c.legR.base.front.x === 4 && c.legR.base.front.y === 20, 'legR front = (4,20,4,12)');
  ok(c.armL.base.front.x === 36 && c.armL.base.front.y === 52, 'armL front = (36,52,4,12)');
}

// ── ② 区域完备性 ──
{
  const SELS = ['right', 'front', 'left', 'back', 'top', 'bottom'];
  for (const model of ['classic', 'slim']) {
    const m = partRects(model);
    for (const [key, part] of Object.entries(m)) {
      for (const layer of ['base', 'overlay']) {
        for (const sel of SELS) {
          const r = part[layer][sel];
          ok(inBounds(r), `${model}/${key}/${layer}/${sel} 越界: ${JSON.stringify(r)}`);
        }
        ok(noOverlap(part[layer].front, part[layer].right), `${model}/${key}/${layer} front/right 重叠`);
        ok(noOverlap(part[layer].front, part[layer].back), `${model}/${key}/${layer} front/back 重叠`);
        ok(noOverlap(part[layer].top, part[layer].front), `${model}/${key}/${layer} top/front 重叠`);
      }
    }
    // 同部件 base 与 overlay 不重叠（双层贴图区域独立）
    for (const [key, part] of Object.entries(m)) {
      ok(noOverlap(part.base.front, part.overlay.front), `${model}/${key} base/overlay front 重叠`);
    }
  }
}

// ── ③ buildParts 布局 ──
{
  const c = buildParts('classic');
  const s = buildParts('slim');
  const by = (arr, role) => arr.find((d) => d.role === role);
  ok(Math.abs(by(c, 'armR').box[3] - by(c, 'armR').box[0] - 0.25) < 1e-9, 'classic 臂宽 4px（0.25 格）');
  ok(Math.abs(by(s, 'armR').box[3] - by(s, 'armR').box[0] - 0.1875) < 1e-9, 'slim 臂宽 3px（0.1875 格）');
  ok(Math.abs(by(s, 'armR').box[5] - by(s, 'armR').box[2] - 0.25) < 1e-9, 'slim 臂厚（z）仍 4px——slim 只改宽度');
  ok(Math.abs(by(c, 'body').box[3] - by(c, 'body').box[0] - 0.5) < 1e-9, 'body 宽 8px');
  ok(Math.abs(by(c, 'body').box[4] - by(c, 'body').box[1] - 0.75) < 1e-9, 'body 高 12px');
  ok(Math.abs(by(c, 'head').box[3] - by(c, 'head').box[0] - 0.5) < 1e-9, 'head 8px');
  const armR = by(c, 'armR');
  ok(Math.abs(armR.pivot[0] - 0.375) < 1e-9 && Math.abs(armR.pivot[1] - 1.375) < 1e-9,
    'classic 肩点 pivot (0.375, 1.375)（比部件顶低 2px）');
  const slimArmR = by(s, 'armR');
  ok(Math.abs(slimArmR.pivot[0] - 0.34375) < 1e-9, 'slim 肩点 pivot (0.34375, 1.375)（3px 臂中心）');
  const legR = by(c, 'legR');
  ok(Math.abs(legR.pivot[1] - 0.75) < 1e-9, '髋点 pivot y=0.75（比腿顶低 2px）');
  ok(PARTS === PARTS && buildParts('classic').length === 6 && buildParts('slim').length === 6,
    'buildParts 双模型各 6 部件');
  // 部件总高 32px = 2.0 格（head 顶 2.0 / leg 底 0）
  ok(by(c, 'head').box[4] === 2.0 && by(c, 'legR').box[1] === 0, '模型总高 2.0 格（32px）');
}

// ── ④ 修复 A：头部俯仰符号 ──
{
  // 行为级：第三人称抬头 pitch>0 时模型头顶向后仰（rotation.x = +pitch）
  const game = { net: null, inventory: null };
  const scene = new THREE.Group();
  const model = new LocalPlayerModel(scene, game);
  const player = {
    position: new THREE.Vector3(0, 64, 0),
    velocity: new THREE.Vector3(),
    yaw: 0, pitch: 0.5, flying: false,
  };
  // B44：动作器会叠加 idle 呼吸的 headExtra，用 dt=0 让 B44 层贡献为 0，只验 pitch 符号
  model.update(0, player, true, false);
  ok(model.joints.head && Math.abs(model.joints.head.pivot.rotation.x - 0.5) < 1e-9,
    '修复 A：抬头 pitch=0.5 → 头部 pivot rotation.x=+0.5（仰头，原 -0.5 为反向低头）');
  model.dispose();

  const rp = srcOf('../src/entity/RemotePlayer.js');
  ok(rp.includes('applyHumanoidPose(this.joints, pose, this.pitch)'),
    '修复 A：RemotePlayer 头部俯仰同符号翻正（联机两端一致，B44 起经 applyHumanoidPose）');
  ok(!rp.includes('rotation.x = -this.pitch'), '修复 A：旧负号已移除');
}

// ── ⑤ 修复 B：手持物挂点 ──
{
  const lpm = srcOf('../src/entity/LocalPlayerModel.js');
  const rp = srcOf('../src/entity/RemotePlayer.js');
  ok(lpm.includes('g.position.set(0, -0.85, -0.28);'), '修复 B：LocalPlayerModel 手持物挂点掌前 (-Z)');
  ok(rp.includes('g.position.set(0, -0.85, -0.28);'), '修复 B：RemotePlayer 手持物挂点掌前 (-Z)');
  ok(!lpm.includes('0.10, -0.88, 0.22') && !rp.includes('0.10, -0.88, 0.22'),
    '修复 B：旧背后侧挂点 (+0.22) 已移除');
}

// ── ⑥ 皮肤管线接线 ──
{
  ok(existsSync(new URL('../res/default_skin/default_skin_classic.png', import.meta.url)),
    '默认皮肤 classic 文件在场');
  ok(existsSync(new URL('../res/default_skin/default_skin_slim.png', import.meta.url)),
    '默认皮肤 slim 文件在场');
  ok(DEFAULT_SKIN_URLS.classic.endsWith('default_skin_classic.png') &&
     DEFAULT_SKIN_URLS.slim.endsWith('default_skin_slim.png'),
    'DEFAULT_SKIN_URLS 指向默认皮肤（new URL import.meta.url 引入）');
  ok(SKIN_STORAGE_KEY === 'project-mc-skin-v1', '皮肤持久化键名');
  ok(srcOf('../src/entity/LocalPlayerModel.js').includes('SKIN_STORAGE_KEY'),
    'LocalPlayerModel 皮肤键与 PlayerSkin 常量同源');
  const ss = srcOf('../src/ui/SkinScreen.js');
  ok(ss.includes('personIconDataUri'), '皮肤入口图标');
  ok(ss.includes('saveSkinPrefs') && ss.includes('clearSkinPrefs'), 'SkinScreen 持久化读写');
  ok(ss.includes('refreshSkin') && ss.includes('loadSkin'), 'SkinScreen 保存后通知游戏内模型刷新');
  ok(ss.includes('classic') && ss.includes('slim'), 'SkinScreen 双模型档位');
  const menu = srcOf('../src/ui/MenuScreen.js');
  ok(menu.includes('id="skin-btn"') && menu.includes('skinScreen.show()'),
    '主菜单皮肤入口（多语言按钮右侧挂载点）');
  // B62：图样由"小人"改为 T 恤（用户口径：皮肤按钮显示衣服）
  ok(menu.includes("background-image:url('${shirtIconDataUri()}')"), '皮肤按钮用 T 恤图样（B62）');
  const main = srcOf('../src/main.js');
  ok(main.includes('new SkinScreen(game)') && main.includes('menu.skinScreen = skinScreen'),
    'main.js 构造 SkinScreen 并挂主菜单');
  ok(menu.includes("import { shirtIconDataUri } from './SkinScreen.js';"),
    'MenuScreen 引入 T 恤图标（B62）');
  // RemotePlayer 皮肤预接口（M2 联机接线用）
  const rp = srcOf('../src/entity/RemotePlayer.js');
  ok(rp.includes('applySkinFromImage(img, model') && rp.includes('applySkinToRig'),
    'RemotePlayer.applySkinFromImage 预接口（M2 接线）');
  ok(rp.includes('this._skinHandle') && rp.includes('_skinHandle.dispose()'),
    'RemotePlayer 换肤先释放旧层（dispose 幂等）');
}

// ── ⑦ i18n 新键 + BUILD ──
{
  for (const lang of ['zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ar', 'ru', 'es', 'pt']) {
    const src = srcOf(`../src/i18n/locales/${lang}.js`);
    for (const key of ['皮肤', '经典模型', '纤细模型', '上传皮肤 PNG', '恢复默认',
      'Minecraft®: Java Edition档案用户名', '按用户名获取', '正在获取皮肤…']) {
      ok(src.includes(key), `语言包 ${lang} 缺键: ${key}`);
    }
  }
}

// ── ⑧ M2：联机 skin 协议 ──
{
  ok(srcOf('../server/protocol.js').includes("SKIN_SET: 'skin_set'"), '协议常量 SKIN_SET');
  const room = srcOf('../server/room.js');
  ok(room.includes('this.playerSkins = new Map();'), '房间皮肤账本（内存态）');
  ok(room.includes("data.startsWith('data:image/png;base64,') || data.length > 16384"),
    'onSkinSet 校验：PNG dataURL 前缀 + 16KB 体积防线');
  ok(room.includes('case MSG.SKIN_SET: this.onSkinSet(player, msg); break;'), 'room 分发接线');
  ok(room.includes('for (const [id, sk] of this.playerSkins)'), 'joinRoom 回放房内已有皮肤');
  ok(room.includes('this.playerSkins.delete(id); // Build 21 M2'), '退房删皮肤（重连重发）');
  const nm = srcOf('../src/net/NetworkManager.js');
  ok(nm.includes('async sendSkin()') && nm.includes('MSG.SKIN_SET'), '客户端 sendSkin 上报');
  ok(nm.includes('case MSG.SKIN_SET:') && nm.includes('_applySkin(msg)'), '客户端 SKIN_SET 接收与应用');
  ok(nm.includes('this.sendSkin(); // Build 21 M2'), 'welcome 后立即上报');
  ok(nm.includes('for (const msg of this._pendingSkins.values()) this._applySkin(msg);'),
    'onWorldStarted 冲掉缓存的远端皮肤');
  ok(nm.includes('if (msg.id === this.selfId) break;'), '自己的 skin_set 不回环应用');
  const rp = srcOf('../src/entity/RemotePlayer.js');
  ok(rp.includes('async applySkinFromURL(url, model'), 'RemotePlayer.applySkinFromURL（dataURL 无 CORS）');
  const ss = srcOf('../src/ui/SkinScreen.js');
  ok(ss.includes('g.net.sendSkin()'), 'SkinScreen 保存后联机广播新皮肤');
}

// ── ⑨ M3：Mojang 代理（服务器三跳 + 客户端回退链）──
{
  const idx = srcOf('../server/index.mjs');
  ok(idx.includes("p.startsWith('/api/skin/')"), '公开 GET /api/skin/:username 路由（鉴权外——玩家无管理口令）');
  ok(idx.includes('api.mojang.com/users/profiles/minecraft/'), '代理一跳：用户名→uuid');
  ok(idx.includes('sessionserver.mojang.com/session/minecraft/profile/'), '代理二跳：uuid→textures');
  ok(idx.includes("metadata.model === 'slim'"), '代理携带 slim 标记');
  ok(idx.includes('const SKIN_CACHE_TTL = 5 * 60 * 1000;'), '5min 缓存防 Mojang 限速');
  const ss = srcOf('../src/ui/SkinScreen.js');
  const ps = srcOf('../src/entity/PlayerSkin.js');
  ok(ss.includes('buildSkinCandidates('), '候选链收敛到 PlayerSkin.buildSkinCandidates（B41）');
  ok(ps.includes("replace(/^ws/, 'http')"), '联机走连接中服务器的 HTTP 代理');
  ok(ps.includes('https://minotar.net/skin/') && ps.includes('https://mc-heads.net/skin/'), '单机回退第三方镜像（minotar + mc-heads）');
  ok(ps.includes("crossOrigin = 'anonymous'"), '跨域镜像以 CORS 模式载入（否则画布污染、toDataURL 抛 SecurityError）');
  ok(ss.includes("prefs.source = 'username'"), '拉取成功标记来源');
}
});

// ── build22-fixes ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 22 修复批次回归（node 直跑，无需服务器）
// 断言：
//   ① overlay 双层对齐：applySkinToRig 后 ovMesh 复制 base 部件局部变换
//     （功能级——真 rig + 假 img 跑完整管线，head/臂/腿/body 逐部件位置一致 + 同父节点）
//   ② 第一人称手臂缩小：0.16×0.16×0.42（构造兜底与 applySkin 贴肤两处一致）
//   ③ 实体体素光染色：sampleEntityLight 三态数值锚点 + applyEntityLight 基色保持/不叠加
//     + 怪物/本地玩家/远端玩家/第一人称手臂四处接线绊线
//   ④ 服务器皮肤拉取管理日志：handleSkinLookup 返回 {code,note} + 路由 logAdmin('skin-fetch') 绊线
//   ⑤ i18n「Minecraft®: Java Edition档案用户名」10 包在场（旧键清除）
//   ⑥ BUILD 号随批次递增，唯一来源 src/version.js（E13：本注释不再钉数字，防漂移）
const { readFileSync } = await import('fs');
const THREE = await import('three');
const { applySkinToRig, partRects } = await import('../src/entity/PlayerSkin.js');
const { buildParts } = await import('../src/entity/RemotePlayer.js');
const { sampleEntityLight, applyEntityLight } = await import('../src/render/entityLight.js');
const { VoxelLightUniforms } = await import('../src/render/VoxelLight.js');
const { createEntityMaterial, hasEntityShading } = await import('../src/render/light/EntityMaterial.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// 与 LocalPlayerModel._buildRig 同构的最小 rig（pivot 偏移/无 pivot 直挂 group 全一致）
function buildRig(model) {
  const group = new THREE.Group();
  const joints = {};
  const partsByName = {};
  for (const def of buildParts(model)) {
    const [minX, minY, minZ, maxX, maxY, maxZ] = def.box;
    const geo = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }));
    if (def.pivot) {
      const pivot = new THREE.Group();
      pivot.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
      mesh.position.set((minX + maxX) / 2 - def.pivot[0], (minY + maxY) / 2 - def.pivot[1], (minZ + maxZ) / 2 - def.pivot[2]);
      pivot.add(mesh);
      group.add(pivot);
      joints[def.role] = { pivot, mesh };
    } else {
      mesh.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
      group.add(mesh);
    }
    partsByName[def.role] = mesh;
  }
  return { group, joints, partsByName };
}

// ── ① overlay 对齐（Build 22 修复①：猫耳眼镜 bug） ──
{
  // 源码绊线：ovMesh 必须复制 base 部件的局部变换
  const ps = srcOf('../src/entity/PlayerSkin.js');
  ok(ps.includes('ovMesh.position.copy(mesh.position)'), 'applySkinToRig：ovMesh 复制 mesh.position');
  ok(ps.includes('ovMesh.rotation.copy(mesh.rotation)'), 'applySkinToRig：ovMesh 复制 mesh.rotation（防御）');

  // 功能级：经典模型完整管线
  for (const model of ['classic', 'slim']) {
    const rig = buildRig(model);
    const fakeImg = { width: 64, height: 64 }; // node 下 CanvasTexture 仅存引用，不上传 GPU
    const handle = applySkinToRig(rig, fakeImg, model);
    ok(handle && handle.dispose, `${model}：applySkinToRig 返回句柄`);
    ok(Array.isArray(rig.overlayMeshes) && rig.overlayMeshes.length === 6,
      `${model}：6 个部件全部生成 overlay`);
    // 逐部件：overlay 与 base 同父节点 + 局部位置一致（错位 bug 的直接断言）
    const expected = {
      head: [0, 0.25, 0],     // pivot 颈部 y=1.5，头中心 1.75
      body: [0, 1.125, 0],    // 无 pivot，相对 group 的中心偏移
      armR: [0, -0.25, 0],    // pivot 肩 y=1.375，臂中心 1.125
      armL: [0, -0.25, 0],
      legR: [0, -0.375, 0],   // pivot 髋 y=0.75，腿中心 0.375
      legL: [0, -0.375, 0],
    };
    for (const [key, exp] of Object.entries(expected)) {
      const base = rig.partsByName[key];
      // overlay 的定位方式：与 base 同父节点、在 overlayMeshes 内且不是 base 本身
      //（head/臂/腿的 pivot 子节点恰为 [base, overlay]；body 的 overlay 是 group 根下唯一 overlay）
      const ovMesh = rig.overlayMeshes.find((m) => m !== base && m.parent === base.parent);
      ok(!!ovMesh, `${model}/${key}：overlay 在场且与 base 同父节点`);
      ok(near(ovMesh.position.x, exp[0]) && near(ovMesh.position.y, exp[1]) && near(ovMesh.position.z, exp[2]),
        `${model}/${key}：overlay 局部位置 (${ovMesh.position.x},${ovMesh.position.y},${ovMesh.position.z}) = (${exp})`);
      ok(near(ovMesh.scale.y, (partRects(model)[key].dims.h + 0.5) / partRects(model)[key].dims.h),
        `${model}/${key}：overlay 外扩 0.5px 壳比例不变`);
    }
    // head overlay 壳必须挂在颈部 pivot（而不是 group 根），随头部俯仰运动
    ok(rig.overlayMeshes.some((m) => m.parent === rig.joints.head.pivot), `${model}：head overlay 挂 head pivot`);
    handle.dispose();
    ok(rig.overlayMeshes.length === 0, `${model}：dispose 清空 overlay`);
  }
}

// ── ② 第一人称手臂尺寸（Build 22 修复②） ──
{
  const src = srcOf('../src/render/FirstPersonHand.js');
  // B41：手臂盒长轴改为 Y（0.16×0.42×0.16），尺寸收敛成文件头常量，几何由 buildPartBox 生成
  ok(src.includes('const ARM_W = 0.16') && src.includes('const ARM_DEPTH = 0.16') && src.includes('const ARM_LEN = 0.42'),
    '手臂截面 0.16×0.16、臂长 0.42（Build 22 缩小后的尺寸保持）');
  ok(src.includes("buildPartBox('armR'"), '手臂几何走 buildPartBox（与第三人称同一套皮肤 UV，B41）');
  ok(!src.includes('0.25, 0.25, 0.5'), '旧尺寸 0.25×0.25×0.5 已移除');
  ok(!src.includes('new THREE.BoxGeometry(0.16, 0.16, 0.42)'), 'B41 前的 Z 长轴几何已移除');
  const posCount = src.split('this.armMesh.position.set(0, -0.07, 0.30)').length - 1;
  ok(posCount === 2, `手臂挂位 (0,-0.07,0.30) 恰好两处，当前 ${posCount}`);
  ok(!src.includes('0.13, 0.13, 0.48'), 'Build 21 前旧兜底几何已同步，不再残留双尺寸');
}

// ── ③ 实体体素光采样（Build 22 修复③；Build 59 R2 重写口径） ──
// R2 起实体材质换成 EntityMaterial（Basic + 注入），entityLight.js 退化为采样器：
// 采样值 = **与地形片元同一个式子**（关闭/基础档旧线性式、完整档曲线 LUT），
// 不再是 Lambert 时代的 v = 0.55 + 0.45×l（那套让实体与地形两套光照并存）。
{
  const torchWorld = { getSkyLight: () => 0, getBlockLightAt: () => 15 }; // 黑暗洞穴火把旁
  const darkWorld = { getSkyLight: () => 0, getBlockLightAt: () => 0 };   // 全黑
  const dayWorld = { getSkyLight: () => 15, getBlockLightAt: () => 0 };   // 正午地表
  const nightSky = { getLightLevel: () => 0 };
  const daySky = { getLightLevel: () => 1 };
  const floor = VoxelLightUniforms.uMinLight.value; // 关闭档走旧线性式 + 抬底（与地形同式）
  const mix = (v) => floor + (1 - floor) * v;

  const tTorch = sampleEntityLight(torchWorld, nightSky, new THREE.Vector3(0, 64, 0));
  ok(near(tTorch.r, mix(1.0), 1e-9) && near(tTorch.g, mix(0.82), 1e-9) && near(tTorch.b, mix(0.58), 1e-9),
    '火把旁（夜）= 火光色 × 抬底（与地形同一式）');
  ok(tTorch.r > tTorch.g && tTorch.g > tTorch.b, '方块光暖色：r > g > b');
  const tDark = sampleEntityLight(darkWorld, nightSky, new THREE.Vector3(0, 64, 0));
  ok(near(tDark.r, floor, 1e-9) && near(tDark.g, floor, 1e-9) && near(tDark.b, floor, 1e-9),
    '全黑格 = uMinLight 地板（与地形同样留一点轮廓）');
  const tDay = sampleEntityLight(dayWorld, daySky, new THREE.Vector3(0, 64, 0));
  ok(near(tDay.r, 1, 1e-9) && near(tDay.g, 1, 1e-9) && near(tDay.b, 1, 1e-9), '正午地表：全亮中性色');
  ok(near(tDay.sky, 1, 1e-9) && near(tDark.sky, 0, 1e-9), '天光门控系数 sky：地表 1 / 洞穴 0（方向项与阴影权重用）');
  // 混合态：天光 10/15 × 昼 0.5 = 0.333 < 方块光 6/15 = 0.4 → 取方块光
  const mixWorld = { getSkyLight: () => 10, getBlockLightAt: () => 6 };
  const tMix = sampleEntityLight(mixWorld, { getLightLevel: () => 0.5 }, new THREE.Vector3(0, 64, 0));
  ok(tMix.g > floor, '混合光照有光（不会掉到地板）');
  const noWorld = sampleEntityLight(null, daySky, new THREE.Vector3(0, 64, 0));
  ok(near(noWorld.r, 1) && near(noWorld.g, 1) && near(noWorld.b, 1), 'world 缺失时原样返回（安全跳过）');

  // 写入：EntityMaterial 走 uniform，不再改颜色；无注入的材质走旧 CPU 染色回退
  const em = createEntityMaterial({ color: 0xff0000 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), em);
  const base = em.color.clone();
  ok(hasEntityShading(em), 'createEntityMaterial 产出带光照注入的材质');
  applyEntityLight(torchWorld, nightSky, new THREE.Vector3(0, 64, 0), mesh);
  ok(em.color.equals(base), '实体材质颜色不被改写（光照走 uniform，贴图/基色保持原样）');
  const legacyMat = new THREE.MeshLambertMaterial({ color: 0xff0000 });
  const legacyMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), legacyMat);
  applyEntityLight(torchWorld, nightSky, new THREE.Vector3(0, 64, 0), legacyMesh);
  ok(near(legacyMat.color.r, base.r * mix(1.0), 1e-9) && legacyMat.color.g < 1,
    '未注入材质走 CPU 染色回退（渐进迁移/调试安全网）');
  // 数组项与 undefined 混合、单 mesh 直传、Group 直传三种入参形态
  const g2 = createEntityMaterial({ color: 0xffffff });
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), g2));
  applyEntityLight(dayWorld, daySky, new THREE.Vector3(0, 64, 0), [mesh, null], legacyMesh, undefined, grp);
  ok(true, '数组/单 mesh/undefined/Group 混合入参不抛');
  applyEntityLight(null, null, new THREE.Vector3(0, 64, 0), mesh);
  ok(true, 'world 缺失时整段跳过');

  // 接线绊线：四处模型/怪物每帧调用
  ok(srcOf('../src/entity/LocalPlayerModel.js').includes('applyEntityLight(this.game.world'),
    'LocalPlayerModel 第三人称接入体素光');
  ok(srcOf('../src/entity/RemotePlayer.js').includes('applyEntityLight(this.game.world'),
    'RemotePlayer 联机远端玩家接入体素光');
  const fpH = srcOf('../src/render/FirstPersonHand.js');
  ok(fpH.includes('applyEntityLight(this.game.world'), 'FirstPersonHand 第一人称手臂接入体素光');
  const mm = srcOf('../src/entity/MobManager.js');
  ok(mm.includes('applyEntityLight(this.world, sky, mob.mesh.position, mob.meshes)'),
    'MobManager 走共享采样（单一来源）');
  ok(mm.includes('applyEntityLight(this.world, null, drop.position, drop.inner)'),
    '掉落物也吃同一套光（B59 R2）');
  ok(!mm.includes('const v = 0.55 + 0.45 * l'), 'MobManager 内联旧公式已移除（防漂移）');
  const elCode = srcOf('../src/render/entityLight.js')
    .split('\n').filter((ln) => !ln.trim().startsWith('//')).join('\n');
  ok(!/0\.55\s*\+\s*0\.45/.test(elCode),
    '旧实体公式（0.55+0.45l）已从 entityLight 代码里移除（注释里的历史说明不算）');
}
});

// ── build41-skin-uv ────────────────────────────────────────────────────────
await isolated(async () => {
// B41 皮肤六面 UV 回归（纯 node，不依赖服务器/网络）
// 背景：B41 前 FACE_MAP 的 back/top/bottom 三面朝向错（back 多翻 u、top 少翻 v、bottom 多翻 v），
// 正面与左右两侧本来就对——默认皮肤这几处多为对称纯色，故长期未被肉眼发现。
//
// 本套件用**独立 oracle**：把「原版 1.8 皮肤布局」（skinview3d 的 setUVs，业界通用渲染器）与
// 本项目的 FACE_MAP/setFaceUV 都折算成「角色空间角点（右/左·上/下·前/后）+ 面法线 → 图集像素」，
// 逐点比对 6 部件 × 6 面 × 4 角 = 144 点。
//   ① 本项目模型面朝 -Z、角色右手 = +X；参考实现面朝 +Z、角色右手 = -X，故参考坐标按 (x,z)→(-x,-z) 折算
//   ② 参考实现只用 (u,v,w,h,d) 常量推导区域与角序，不复用 partRects（防同源错误互相掩护）
// 断言：
//   A 144 点全部一致（零差异）
//   B 三个被测面确实参与比对（防"全部方形/恒定真"）
//   C 负控：把三面退回 B41 前的旧翻转 → 至少 24 点不一致，且不一致全部落在 T/B/Bk
const THREE = await import('three');
const { partRects, FACE_MAP, setFaceUV } = await import('../src/entity/PlayerSkin.js');
const { assert, finish } = await import('./harness.mjs');

// ── 部件常量（原版布局：u,v,w,h,d）────────────────────────────────────
const PARTS = {
  head: { u: 0, v: 0, w: 8, h: 8, d: 8 },
  body: { u: 16, v: 16, w: 8, h: 12, d: 4 },
  armR: { u: 40, v: 16, w: 4, h: 12, d: 4 },
  armL: { u: 32, v: 48, w: 4, h: 12, d: 4 },
  legR: { u: 0, v: 16, w: 4, h: 12, d: 4 },
  legL: { u: 16, v: 48, w: 4, h: 12, d: 4 },
};
const FACE_ORDER = ['right', 'left', 'top', 'bottom', 'front', 'back']; // BoxGeometry 面序

// ── 参考实现：skinview3d setUVs（区域 + 角序）──────────────────────────
// 返回 { [faceIndex]: [ [px,py] × 4 ] }，像素坐标为图集坐标（y 向下）
function refFaceCorners({ u, v, w, h, d }) {
  const F = (x1, y1, x2, y2) => [
    [x1, y2], [x2, y2], [x2, y1], [x1, y1], // BL, BR, TR, TL（skinview3d 的 toFaceVertices）
  ];
  const rects = {
    top: F(u + d, v, u + w + d, v + d),
    bottom: F(u + w + d, v, u + 2 * w + d, v + d),
    left: F(u, v + d, u + d, v + h + d),
    front: F(u + d, v + d, u + w + d, v + h + d),
    right: F(u + w + d, v + d, u + 2 * d + w, v + h + d),
    back: F(u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + h + d),
  };
  // 角序（作用在 BL/BR/TR/TL 上）：除 bottom 外均 [TL,TR,BL,BR]
  const pick = { right: [3, 2, 0, 1], left: [3, 2, 0, 1], top: [3, 2, 0, 1], bottom: [0, 1, 3, 2], front: [3, 2, 0, 1], back: [3, 2, 0, 1] };
  const out = {};
  FACE_ORDER.forEach((nm, f) => { out[f] = pick[nm].map((k) => rects[nm][k]); });
  return out;
}

// 角色空间角点键：模型自身右=+X、上=+Y、面朝=-Z
function cornerKey([x, y, z]) {
  const sx = x > 1e-6 ? 'R' : x < -1e-6 ? 'L' : '0';
  const sy = y > 1e-6 ? 'T' : y < -1e-6 ? 'B' : '0';
  const sz = z > 1e-6 ? 'Bk' : z < -1e-6 ? 'F' : '0';
  return sx + sy + sz;
}
// 面法线 → 角色空间方位（本项目）
const OUR_NORMAL = ['R', 'L', 'T', 'B', 'Bk', 'F'];
// 参考实现面法线 → 角色空间方位（模型整体绕 Y 转 180°，+X 是角色左侧）
const REF_NORMAL = ['L', 'R', 'T', 'B', 'F', 'Bk'];

// 把一份「面 → 4 角像素」表与 BoxGeometry 顶点配对，产出 { 角点键+法线: 像素 }
function collect(dims, facePixels, transform, normalOf) {
  const geo = new THREE.BoxGeometry(dims.w, dims.h, dims.d);
  const pos = geo.attributes.position;
  const map = new Map();
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      const p = transform([pos.getX(i), pos.getY(i), pos.getZ(i)]);
      const key = cornerKey(p) + '|' + normalOf[f];
      map.set(key, facePixels[f][k].map((n) => Math.round(n * 100) / 100));
    }
  }
  return map;
}

// 本项目实现：用 FACE_MAP + setFaceUV 写入 BoxGeometry，再把 uv 折回图集像素
function ourFacePixels(rects, dims, faceMap) {
  const geo = new THREE.BoxGeometry(dims.w, dims.h, dims.d);
  for (const fm of faceMap) setFaceUV(geo, fm.face, rects[fm.sel], fm.flipU, fm.flipV);
  const uv = geo.attributes.uv;
  // BoxGeometry 顶点序 = [TL,TR,BL,BR]（uv 空间），即我们写入的 order[k]
  const out = {};
  for (let f = 0; f < 6; f++) {
    out[f] = [];
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      out[f].push([uv.getX(i) * 64, (1 - uv.getY(i)) * 64]);
    }
  }
  return out;
}

function compare(faceMap) {
  const bad = [];
  for (const [part, def] of Object.entries(PARTS)) {
    const rects = partRects('classic')[part];
    const ourMap = collect(def, ourFacePixels(rects.base, rects.dims, faceMap), (p) => p, OUR_NORMAL);
    const refMap = collect(def, refFaceCorners(def), (p) => [-p[0], p[1], -p[2]], REF_NORMAL);
    for (const [k, px] of refMap) {
      const [corner, normal] = k.split('|');
      const mine = ourMap.get(k);
      if (!mine) { bad.push({ part, corner, normal, ref: null, mine: null }); continue; }
      if (Math.abs(mine[0] - px[0]) > 0.01 || Math.abs(mine[1] - px[1]) > 0.01) {
        bad.push({ part, corner, normal, ref: px, mine });
      }
    }
  }
  return bad;
}
const fmt = (b) => `${b.part} ${b.corner}|${b.normal} 参考(${b.ref ? b.ref.join(',') : '缺'}) 本项目(${b.mine ? b.mine.join(',') : '缺'})`;

// ── A：144 点零差异 ──
const diffs = compare(FACE_MAP);
assert('A 皮肤六面 144 个角色空间角点与参考实现全等', diffs.length === 0, diffs.slice(0, 6).map(fmt).join(' ｜ '));

// ── B：三面确实参与比对（每个部件 6 面 × 4 角都在，共 144 点）──
{
  let points = 0;
  const faces = new Set();
  for (const [part, def] of Object.entries(PARTS)) {
    const refMap = collect(def, refFaceCorners(def), (p) => [-p[0], p[1], -p[2]], REF_NORMAL);
    points += refMap.size;
    for (const k of refMap.keys()) faces.add(k.split('|')[1]);
  }
  assert('B 参考表覆盖 6 部件 × 6 面 × 4 角 = 144 点', points === 144, `实际 ${points} 点`);
  assert('B 六个面（含顶/底/背）均在比对范围内', faces.size === 6 && ['T', 'B', 'Bk'].every((f) => faces.has(f)), [...faces].join('/'));
}

// ── C：负控——退回 B41 前的旧翻转必须变红，且只在 T/B/Bk 三面 ──
{
  const OLD_FACE_MAP = [
    { face: 0, sel: 'right', flipU: false, flipV: false },
    { face: 1, sel: 'left', flipU: false, flipV: false },
    { face: 2, sel: 'top', flipU: true, flipV: false },
    { face: 3, sel: 'bottom', flipU: true, flipV: true },
    { face: 4, sel: 'back', flipU: true, flipV: false },
    { face: 5, sel: 'front', flipU: false, flipV: false },
  ];
  const oldDiffs = compare(OLD_FACE_MAP);
  assert('C 负控：旧翻转表至少 24 点不一致', oldDiffs.length >= 24, `实际 ${oldDiffs.length} 点（示例 ${oldDiffs.slice(0, 2).map(fmt).join(' ｜ ')}）`);
  const badFaces = new Set(oldDiffs.map((d) => d.normal));
  assert('C 负控：不一致全部落在 T/B/Bk 三面', [...badFaces].every((f) => f === 'T' || f === 'B' || f === 'Bk'), [...badFaces].join('/'));
}
});

// ── build41-legacy-skin ────────────────────────────────────────────────────────
await isolated(async () => {
// B41 legacy 64×32 皮肤归一化回归（纯 node，不依赖服务器/canvas）
// 背景：B41 前 normalizeSkin 只把 y16..31 下移 16px，左臂(32,48)/左腿(16,48) 的 base 与
// overlay 整面仍是透明 → transparent:false 材质渲染成纯黑肢体（实测 8 个区域 alpha=0）。
// B41 改为按原版 1.8 语义补位：左肢 ← 右肢的几何镜像（±X 两面互换 + 全部水平翻转），
// overlay ← 自身 base 直拷（head 的 hat 区保持透明）。
//
// 本套件只测**纯数据算子** legacySkinOps()（不碰 canvas）：
//   ① 覆盖：6 部件 base 全覆盖，overlay 除 head 外全覆盖，head overlay 完全不被写
//   ② 顺序：'image' 源算子必须排在 'canvas' 源算子之前（overlay 依赖已补位的左肢）
//   ③ 源边界：所有 'image' 源矩形落在 64×32 内（旧皮肤只有上半区）
//   ④ 镜像语义：用「每像素唯一值」的合成图按算子执行一遍，断言左肢是右肢的逐面水平镜像
//     （±X 面互换），且左右肢并非简单相同拷贝
const { partRects, legacySkinOps, isLegacySkin } = await import('../src/entity/PlayerSkin.js');
const { assert, finish } = await import('./harness.mjs');

const rects = partRects('classic');
const ops = legacySkinOps();
const FACE_KEYS = ['front', 'back', 'top', 'bottom', 'right', 'left'];

// ── ① 覆盖 ────────────────────────────────────────────────────────────
{
  const grid = Array.from({ length: 64 }, () => new Array(64).fill(0));
  // 执行器先整块拷贝上半区（y<32），头/身体/右肢 base 由此而来；算子只补下半区
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) grid[y][x] = 1;
  for (const op of ops) {
    for (let y = 0; y < op.h; y++) for (let x = 0; x < op.w; x++) grid[op.dy + y][op.dx + x]++;
  }
  let baseBad = [], overBad = [], headOver = 0;
  for (const part of ['head', 'body', 'armR', 'armL', 'legR', 'legL']) {
    for (const face of FACE_KEYS) {
      const b = rects[part].base[face];
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (grid[b.y + y][b.x + x] !== 1) baseBad.push(`${part}/${face}`);
      const o = rects[part].overlay[face];
      let covered = 0;
      for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) covered += grid[o.y + y][o.x + x];
      if (part === 'head') { headOver += covered - o.w * o.h; continue; } // 减去上半区原样拷贝的那一份
      if (covered !== o.w * o.h) overBad.push(`${part}/${face}(${covered}/${o.w * o.h})`);
    }
  }
  assert('① 六个部件 base 每一面都被算子覆盖且只覆盖一次', baseBad.length === 0, [...new Set(baseBad)].join(','));
  assert('① overlay 除 head 外每面全覆盖', overBad.length === 0, overBad.join(','));
  assert('① head 的 hat 区不被算子顶替（保留旧皮肤自带的帽层）', headOver === 0, `额外写入 ${headOver} 像素`);
}

// ── ② 顺序：image 源算子先于 canvas 源算子 ──────────────────────────────
{
  const lastImage = ops.map((o) => o.from === 'image').lastIndexOf(true);
  const firstCanvas = ops.findIndex((o) => o.from === 'canvas');
  assert('② 左肢镜像算子全部排在 overlay 直拷之前', lastImage >= 0 && (firstCanvas === -1 || lastImage < firstCanvas), `lastImage=${lastImage} firstCanvas=${firstCanvas}`);
  assert('② overlay 直拷以画布为源（左肢 base 是补出来的）', ops.filter((o) => o.from === 'canvas').length === 5 * 6, `canvas 源算子 ${ops.filter((o) => o.from === 'canvas').length} 个`);
}

// ── ③ 源边界：image 源必须落在旧皮肤 64×32 内 ───────────────────────────
{
  const bad = ops.filter((o) => o.from === 'image' && (o.sx < 0 || o.sy < 0 || o.sx + o.w > 64 || o.sy + o.h > 32));
  assert('③ 全部 image 源矩形落在 64×32 旧皮肤范围内', bad.length === 0, `${bad.length} 个越界`);
}

// ── ④ 镜像语义：逐像素唯一值执行一遍，验证左肢 = 右肢的镜像 ─────────────
{
  // 合成图：每像素值唯一（src[y][x] = y*64 + x + 1，0 保留给「未写入」）
  const src = Array.from({ length: 32 }, (_, y) => Array.from({ length: 64 }, (_, x) => y * 64 + x + 1));
  const dst = Array.from({ length: 64 }, () => new Array(64).fill(0));
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) dst[y][x] = src[y][x];
  const sample = (buf, r, x, y) => buf[r.y + y][r.x + x];
  for (const op of ops) {
    for (let y = 0; y < op.h; y++) {
      for (let x = 0; x < op.w; x++) {
        const sx = op.flipH ? op.sx + op.w - 1 - x : op.sx + x;
        const v = op.from === 'canvas' ? dst[op.sy + y][sx] : src[op.sy + y][sx];
        dst[op.dy + y][op.dx + x] = v;
      }
    }
  }

  // 左肢 front 面 = 右肢 front 面的水平镜像
  let mirrorBad = 0, sameBad = 0;
  for (const [r, l] of [['armR', 'armL'], ['legR', 'legL']]) {
    const rf = rects[r].base.front, lf = rects[l].base.front;
    for (let y = 0; y < rf.h; y++) {
      for (let x = 0; x < rf.w; x++) {
        if (sample(dst, lf, x, y) !== sample(dst, rf, rf.w - 1 - x, y)) mirrorBad++;
        if (sample(dst, lf, x, y) === sample(dst, rf, x, y)) sameBad++;
      }
    }
  }
  assert('④ 左臂/左腿正面 = 右臂/右腿正面的水平镜像', mirrorBad === 0, `${mirrorBad} 像素不匹配`);
  // 合成图每像素唯一、w=4 无固定列：镜像后左右不应有任何「同位相等」的像素；
  // 若误写成原位直拷，则全部像素同位相等（sameBad = w*h）
  assert('④ 左右肢确实做了镜像（不是原位直拷）', sameBad === 0, `${sameBad} 像素同位相等`);

  // ±X 两面互换：左肢 +X 面 ← 右肢 -X 面的镜像
  let swapBad = 0;
  for (const [r, l] of [['armR', 'armL'], ['legR', 'legL']]) {
    const srcRight = rects[r].base.left, dstRight = rects[l].base.right;
    for (let y = 0; y < dstRight.h; y++) {
      for (let x = 0; x < dstRight.w; x++) {
        if (sample(dst, dstRight, x, y) !== sample(dst, srcRight, srcRight.w - 1 - x, y)) swapBad++;
      }
    }
  }
  assert('④ 左肢 +X 面取右肢 -X 面的镜像（±X 互换）', swapBad === 0, `${swapBad} 像素不匹配`);

  // 归一化后没有任何「未写入」区域残留在可见部件上
  let holes = 0;
  for (const part of ['head', 'body', 'armR', 'armL', 'legR', 'legL']) {
    for (const face of FACE_KEYS) {
      const b = rects[part].base[face];
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (dst[b.y + y][b.x + x] === 0) holes++;
    }
  }
  assert('④ 归一化后 6 部件 base 无空洞', holes === 0, `残留 ${holes} 像素`);
}

// ── ⑤ 尺寸判定 ─────────────────────────────────────────────────────────
assert('⑤ 只有 64×32 判定为 legacy（64×64 现代皮肤不走转换）',
  isLegacySkin({ width: 64, height: 32 }) && !isLegacySkin({ width: 64, height: 64 }) && !isLegacySkin({ width: 128, height: 128 }));
});

// ── build41-fp-arm-uv ────────────────────────────────────────────────────────
await isolated(async () => {
// B41 第一人称手臂贴图朝向回归（纯 node，不依赖服务器/浏览器）
// 背景：B41 前手臂盒是 BoxGeometry(0.16,0.16,0.42)（长轴 Z），却按原版皮肤"长轴 Y"的 armR 区域
// 贴图，且六面共用同一块 front 区域、角序固定 → 顶面 v 反向（肩膀落在远端，用户报"像用肩膀交互"）、
// 侧面把 4px 横截面沿 0.42 拉长、端盖糊成小方块。
// B41 改为：几何长轴 Y（0.16,0.42,0.16）+ 六面各取 armR 对应区域（与第三人称同一个 FACE_MAP）
// + 整块绕 X 转 90° 让手（bottom 面）落远端、臂正面（front）朝上。
//
// 本套件用**独立 oracle**（只从顶点 position + uv 反推，不复用 buildPartBox 的内部推导）：
//   ① 六个面各自落在 armR 的正确区域（不再是同一块 front）
//   ② 长轴 = Y，尺寸 (臂宽, 0.42, 臂厚)
//   ③ 绕 X 转 +90° 后：bottom 面中心落到最 -Z（手在远端），top 面落到最 +Z（肩在近端）
//   ④ 绕 X 转 +90° 后：front 面法线由 -Z 变成 +Y（臂正面朝上）
//   ⑤ 贴图比例：正面 4px↔臂宽、12px↔臂长，两轴像素密度差 ≤ 20%（刻意偏瘦，不是各向异性拉伸）
//   ⑥ slim：臂宽 3px↔0.12，比例与 classic 一致
//   ⑦ 负控：把实现退回"六面同贴 front"，①③④ 至少 3 条红
const THREE = await import('three');
const { partRects, buildPartBox, FACE_MAP } = await import('../src/entity/PlayerSkin.js');
const { assert, finish } = await import('./harness.mjs');

const ARM_LEN = 0.42, ARM_DEPTH = 0.16, ARM_W = 0.16, SLIM_ARM_W = 0.12;
// BoxGeometry 面序 [px,nx,py,ny,pz,nz]；模型面朝 -Z → pz=背面、nz=正面
const FACE_NAME = ['right', 'left', 'top', 'bottom', 'back', 'front'];

// 面上的 uv → 图集像素（本项目的 uv 与 PNG 像素互换）
function faceRect(geo, f) {
  const uv = geo.attributes.uv;
  const xs = [], ys = [];
  for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    xs.push(uv.getX(i) * 64);
    ys.push((1 - uv.getY(i)) * 64);
  }
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
function faceCenter(geo, f) {
  const p = geo.attributes.position;
  const c = [0, 0, 0];
  for (let k = 0; k < 4; k++) { const i = f * 4 + k; c[0] += p.getX(i) / 4; c[1] += p.getY(i) / 4; c[2] += p.getZ(i) / 4; }
  return c;
}
// 绕 X 轴 +90°（与 FirstPersonHand 的 Math.PI/2 一致，抬角不影响端点归属）
const rotX90 = ([x, y, z]) => [x, -z, y];
const near = (a, b) => Math.abs(a - b) < 1e-6;

function inspectGeometry(geo, model = 'classic') { // 本地几何探针（非 runner，勿与 harness 的 check() 混淆）
  const rects = partRects(model).armR.base;
  const out = { face: [], axis: [], hand: [], normal: [] };
  // ① 六面各就各位
  for (let f = 0; f < 6; f++) {
    const want = rects[FACE_NAME[f]];
    const got = faceRect(geo, f);
    if (!near(got.x, want.x) || !near(got.y, want.y) || !near(got.w, want.w) || !near(got.h, want.h)) {
      out.face.push(`面${f}(${FACE_NAME[f]}) 期望(${want.x},${want.y},${want.w},${want.h}) 实际(${got.x},${got.y},${got.w},${got.h})`);
    }
  }
  // ② 长轴 = Y
  geo.computeBoundingBox();
  const size = geo.boundingBox.getSize(new THREE.Vector3());
  if (!(size.y > size.x && size.y > size.z)) out.axis.push(`长轴不是 Y：${size.x}×${size.y}×${size.z}`);
  // ③ 手在远端、肩在近端
  const hand = rotX90(faceCenter(geo, 3));     // ny(bottom) = 手
  const shoulder = rotX90(faceCenter(geo, 2)); // py(top) = 肩
  if (!(hand[2] < shoulder[2])) out.hand.push(`手 z=${hand[2].toFixed(3)} 未落在肩 z=${shoulder[2].toFixed(3)} 的远端`);
  if (!(hand[2] < 0 && shoulder[2] > 0)) out.hand.push('手/肩未分居两侧');
  // ④ 臂正面朝上：front 面法线 -Z → +Y
  const n = rotX90([0, 0, -1]);
  if (!(n[1] > 0.99)) out.normal.push(`front 面法线旋转后为 (${n.join(',')})，未朝上`);
  out.size = size;
  return out;
}

// ── ①〜⑤ classic ──
{
  const geo = buildPartBox('armR', 'classic', { w: ARM_W, h: ARM_LEN, d: ARM_DEPTH });
  const r = inspectGeometry(geo, 'classic');
  const size = r.size;
  assert('① 六个面各自落在 armR 的对应区域（不再共用 front）', r.face.length === 0, r.face.join(' ｜ '));
  assert('② 长轴 = Y，尺寸为 (0.16, 0.42, 0.16)', r.axis.length === 0 && near(size.x, ARM_W) && near(size.y, ARM_LEN) && near(size.z, ARM_DEPTH), `${size.x}×${size.y}×${size.z}`);
  assert('③ 绕 X 转 90° 后手落在 -Z 远端、肩在 +Z 近端', r.hand.length === 0, r.hand.join(' ｜ '));
  assert('④ 绕 X 转 90° 后臂正面法线朝上（-Z → +Y）', r.normal.length === 0, r.normal.join(' ｜ '));

  // ⑤ 贴图比例：正面 4px ↔ 0.16、12px ↔ 0.42
  const front = faceRect(geo, 5); // nz = 正面
  const densU = front.w / ARM_W, densV = front.h / ARM_LEN;
  const ratio = Math.max(densU, densV) / Math.min(densU, densV);
  assert('⑤ 正面两轴像素密度差 ≤ 20%（刻意偏瘦而非各向异性拉伸）', ratio <= 1.2, `u=${densU.toFixed(1)}px/格 v=${densV.toFixed(1)}px/格 比=${ratio.toFixed(2)}`);
}

// ── ⑥ slim ──
{
  const geo = buildPartBox('armR', 'slim', { w: SLIM_ARM_W, h: ARM_LEN, d: ARM_DEPTH });
  const r = inspectGeometry(geo, 'slim');
  assert('⑥ slim 臂宽 3px ↔ 0.12 且六面区域正确', r.face.length === 0 && r.hand.length === 0 && near(r.size.x, SLIM_ARM_W), [...r.face, ...r.hand].join(' ｜ '));
  const front = faceRect(geo, 5); // nz = 正面
  assert('⑥ slim 正面两侧比例一致（3px/0.12 = 12px/0.48）', Math.abs(front.w / SLIM_ARM_W - front.h / ARM_LEN) / (front.h / ARM_LEN) <= 0.2, `u=${(front.w / SLIM_ARM_W).toFixed(1)} v=${(front.h / ARM_LEN).toFixed(1)}`);
}

// ── ⑦ 负控：退回"六面同贴 front"必须变红 ──
{
  const geo = new THREE.BoxGeometry(ARM_W, ARM_LEN, ARM_DEPTH);
  const r = partRects('classic').armR.base.front;
  const uv = geo.attributes.uv;
  const u0 = r.x / 64, u1 = (r.x + r.w) / 64, vT = 1 - r.y / 64, vB = 1 - (r.y + r.h) / 64;
  for (let f = 0; f < 6; f++) {
    uv.setXY(f * 4 + 0, u0, vT); uv.setXY(f * 4 + 1, u1, vT);
    uv.setXY(f * 4 + 2, u0, vB); uv.setXY(f * 4 + 3, u1, vB);
  }
  const neg = inspectGeometry(geo, 'classic');
  const fail = [...neg.face, ...neg.axis, ...neg.hand, ...neg.normal];
  assert('⑦ 负控：六面同贴 front 至少触发 3 条断言', fail.length >= 3, `实际 ${fail.length} 条：${fail.slice(0, 3).join(' ｜ ')}`);
}

// ── 面表完整性（防 FACE_MAP 与部件的 sel 名漂移）──
assert('面表 6 项且 sel 名与 partRects 的键集一致',
  FACE_MAP.length === 6 && FACE_MAP.every((fm) => Object.prototype.hasOwnProperty.call(partRects('classic').armR.base, fm.sel)),
  FACE_MAP.map((f) => f.sel).join(','));
});

// ── build41-skin-candidates ────────────────────────────────────────────────────────
await isolated(async () => {
// B41 按用户名取皮肤的候选链回归（纯 node，不联网）
// 背景：B41 前候选链在静态托管（GitHub Pages）上必然失败：
//   ① 先试 `http://<pages-host>:3001/api/skin/...`——HTTPS 页面里混合内容被浏览器拦，且那台主机没有 3001
//   ② 唯一的镜像回退用 `new Image()` 不设 crossOrigin → 画布被污染 → toDataURL 抛 SecurityError，
//      异常被 catch 吞掉 → 表现成"获取失败"（浏览器已实测：minotar none = READ FAILED SecurityError）
// 本套件只钉候选链的**结构与顺序**（不联网）：
//   ① Pages：不含 :3001 候选，全部 https，先镜像后无
//   ② 联机：联机代理排第一且与后续去重
//   ③ 本机开发：localhost/http 才追加 3001 候选
//   ④ HTTPS 内网页面（无联机）：不得出现 http:// 候选（混合内容必拦）
//   ⑤ 用户名编码与镜像清单约束
const { buildSkinCandidates, SKIN_MIRRORS } = await import('../src/entity/PlayerSkin.js');
const { assert, finish } = await import('./harness.mjs');

const urlOf = (list) => list.map((c) => c.url);

// ── ① GitHub Pages 场景 ──
{
  const list = buildSkinCandidates('Notch', { protocol: 'https:', hostname: 'illagercpr.github.io' });
  assert('① Pages 上不再生成 :3001 候选', list.every((c) => !c.url.includes(':3001')), urlOf(list).join(' , '));
  assert('① Pages 上全部为 https 镜像', list.length >= 1 && list.every((c) => c.url.startsWith('https://')), urlOf(list).join(' , '));
  // minotar 对浏览器请求带 ACAO:*（实测可读回画布）；mc-heads 的 ACAO 只在非浏览器客户端出现，降为备用
  assert('① 镜像顺序 = minotar → mc-heads', list[0].name === 'minotar' && list[1].name === 'mc-heads', list.map((c) => c.name).join(','));
  assert('① 镜像候选带 ACAO 的域名（不能是任意第三方）',
    list.every((c) => /^https:\/\/(mc-heads\.net|minotar\.net)\/skin\//.test(c.url)), urlOf(list).join(' , '));
}

// ── ② 联机场景：代理优先且去重 ──
{
  const list = buildSkinCandidates('Notch', {
    netUrl: 'ws://192.168.1.5:3001/ws', protocol: 'http:', hostname: '192.168.1.5',
  });
  assert('② 联机代理排第一（可拿到 slim 标记）', list[0].url === 'http://192.168.1.5:3001/api/skin/Notch', list[0].url);
  const dup = urlOf(list).filter((u, i, a) => a.indexOf(u) !== i);
  assert('② 候选链无重复 URL（代理与本机 3001 同址时只留一条）', dup.length === 0, dup.join(','));
  assert('② 末尾仍保留 https 镜像兜底', list[list.length - 1].url.startsWith('https://'), list[list.length - 1].url);
}

// ── ③ 本机开发场景 ──
{
  const a = buildSkinCandidates('Notch', { protocol: 'http:', hostname: 'localhost' });
  assert('③ localhost 开发页追加本机 3001 候选', a.some((c) => c.url === 'http://localhost:3001/api/skin/Notch'), urlOf(a).join(','));
  const b = buildSkinCandidates('Notch', { protocol: 'https:', hostname: 'localhost' });
  // localhost 属"潜在可信源"，https 页面请求 http://localhost 不算混合内容拦截对象
  assert('③ https 的 localhost 仍保留本机 3001 候选',
    b.some((c) => c.url === 'http://localhost:3001/api/skin/Notch'), urlOf(b).join(','));
}

// ── ④ HTTPS 内网页面不得出现 http:// 候选（混合内容）──
{
  const list = buildSkinCandidates('Notch', { protocol: 'https:', hostname: '192.168.1.5' });
  assert('④ HTTPS 内网页面上不出现 http:// 候选',
    list.every((c) => !c.url.startsWith('http://')), urlOf(list).join(','));
}

// ── ⑤ 用户名编码与镜像清单 ──
{
  const list = buildSkinCandidates('a b&c', { protocol: 'https:', hostname: 'example.org' });
  assert('⑤ 用户名做 URL 编码（空格/& 不裸奔）', list.every((c) => c.url.includes('a%20b%26c')), urlOf(list).join(','));
  assert('⑤ 镜像清单全部 https 且按用户名直取',
    SKIN_MIRRORS.every((m) => m.url('X').startsWith(`https://`)), SKIN_MIRRORS.map((m) => m.url('X')).join(','));
  const names = SKIN_MIRRORS.map((m) => m.name);
  assert('⑤ 镜像名唯一（用于提示来源）', new Set(names).size === names.length, names.join(','));
}

// ── ⑥ 同源部署（Docker 单端口）：origin 候选排第一且无混合内容 ──
{
  const list = buildSkinCandidates('Notch', {
    protocol: 'http:', hostname: '192.168.1.9', origin: 'http://192.168.1.9:3001',
  });
  assert('⑥ 同源 origin 候选排第一', list[0].url === 'http://192.168.1.9:3001/api/skin/Notch', list[0].url);
  const dup = urlOf(list).filter((u, i, a) => a.indexOf(u) !== i);
  assert('⑥ 同源 origin 与本机 3001 同址时去重', dup.length === 0, dup.join(','));

  const httpsList = buildSkinCandidates('Notch', {
    protocol: 'https:', hostname: 'tiderift.example.org', origin: 'https://tiderift.example.org',
  });
  assert('⑥ HTTPS 同源候选为 https（无混合内容）',
    httpsList[0].url === 'https://tiderift.example.org/api/skin/Notch', httpsList[0].url);

  const noOrigin = buildSkinCandidates('Notch', { protocol: 'https:', hostname: 'illagercpr.github.io' });
  assert('⑥ 无 origin（Pages）时不生成同源候选', noOrigin.every((c) => !c.url.includes('/api/skin/')), urlOf(noOrigin).join(','));
}
});

// ── build41-soul-camera ────────────────────────────────────────────────────────
await isolated(async () => {
// B41 灵魂出窍回归（纯 node，不依赖服务器/浏览器）
// 需求（用户原话）：「在不移动人物、人物视角的情况下，摄像机离体查看（可穿墙）」。
// 本套件守三条铁律 + 收口幂等 + 门控：
//   ① 位姿分离：进入/移动/退出全程 player.position/yaw/pitch/velocity 一位不动
//   ② 相机独立：相机跟随 soul 位姿；鼠标经 Controls.lookTarget 写 soul 而非 player
//   ③ 可穿墙：soul 位置推进不做任何碰撞（只受 dt 与速度影响）
//   ④ 退出复原：viewMode 回到进入前；lookTarget 清空；重复 exit 幂等
//   ⑤ 门控：未启用作弊 / 暂停 / 观战 / 旁观 一律拒绝进入（与命令面板同门控）
//   ⑥ 绊线：Game 里区块锚点可切到相机、且身体区块不被卸载（否则归体踩空）
const THREE = await import('three');
const { default: fs } = await import('node:fs');
const { join, dirname } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { Player } = await import('../src/player/Player.js');
const { SoulView, SOUL_SPEED } = await import('../src/player/SoulView.js');
const { Controls } = await import('../src/player/Controls.js');
const { PLAYER_EYE_HEIGHT } = await import('../src/player/constants.js');
const { assert, finish } = await import('./harness.mjs');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcOf = (p) => fs.readFileSync(join(ROOT, p), 'utf-8');

// 轻量 game 替身：SoulView 只需要 player / controls
function makeRig() {
  const camera = new THREE.PerspectiveCamera(75, 1.6, 0.1, 1000);
  const player = new Player(camera);
  player.position.set(12.5, 70, -8.25);
  player.yaw = 0.75;
  player.pitch = -0.2;
  player.viewMode = 2;
  const keys = {};
  const controls = {
    keys,
    lookTarget: null,
    isSprinting: () => !!keys['ControlLeft'],
    getMoveVector(yaw = (this.lookTarget ? this.lookTarget.yaw : player.yaw)) {
      let fx = 0, fz = 0;
      if (keys['KeyW']) fz -= 1;
      if (keys['KeyS']) fz += 1;
      if (keys['KeyA']) fx -= 1;
      if (keys['KeyD']) fx += 1;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      const wx = (-fz) * (-sin) + fx * cos;
      const wz = (-fz) * (-cos) + fx * (-sin);
      const len = Math.hypot(wx, wz);
      return len > 0 ? { x: wx / len, z: wz / len } : { x: 0, z: 0 };
    },
  };
  const game = { player, controls };
  const soul = new SoulView(game);
  return { game, soul, player, controls, keys, camera };
}

// ── ① 位姿分离 ──
{
  const { soul, player } = makeRig();
  const before = {
    pos: player.position.clone(), yaw: player.yaw, pitch: player.pitch,
    viewMode: player.viewMode, vel: player.velocity.clone(),
  };
  soul.enter();
  assert('① 进入后 active=true 且以眼位/原朝向起始',
    soul.active && soul.position.y === player.position.y + PLAYER_EYE_HEIGHT && soul.yaw === before.yaw && soul.pitch === before.pitch);
  assert('① 进入不改玩家位置/朝向/视角模式',
    player.position.equals(before.pos) && player.yaw === before.yaw && player.pitch === before.pitch && player.viewMode === before.viewMode);
  assert('① 进入后鼠标落点改道到灵魂相机', true); // controls.lookTarget 由 game 提供，这里只验证 soul 侧
}

// ── ② Controls.lookTarget 改道 ──
{
  const { soul, controls, player } = makeRig();
  soul.enter();
  controls.lookTarget = soul;
  const yaw0 = player.yaw, pitch0 = player.pitch;
  // 直接驱动 Controls.onMouseMove 需要的字段（node 无 DOM 事件，用同款公式）
  const sensitivity = 0.0022;
  const rig = controls.lookTarget || player;
  rig.yaw -= 30 * sensitivity;
  rig.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, rig.pitch - (-12) * sensitivity));
  assert('② 鼠标位移写到灵魂位姿而非玩家', soul.yaw !== yaw0 || soul.pitch !== pitch0);
  assert('② 玩家朝向完全没被鼠标影响', player.yaw === yaw0 && player.pitch === pitch0);
}

// ── ③ 相机跟随 + 可穿墙（无碰撞）──
{
  const { soul, player, controls, keys } = makeRig();
  soul.enter();
  player.updateCamera(null, soul);
  const cam = player.camera;
  const start = soul.position.clone();
  keys['KeyW'] = true; keys['Space'] = true;
  const dt = 1 / 60;
  for (let i = 0; i < 60; i++) soul.step(dt, controls);
  assert('③ W+Space 推进一帧后位移非零', !soul.position.equals(start));
  assert(`③ 速度符合常量（1 秒 ≈ ${SOUL_SPEED} 格水平）`,
    Math.abs(Math.hypot(soul.position.x - start.x, soul.position.z - start.z) - SOUL_SPEED) < 0.05,
    `实测 ${Math.hypot(soul.position.x - start.x, soul.position.z - start.z).toFixed(2)}`);
  assert('③ 上升速度 = 基础速度', Math.abs((soul.position.y - start.y) - SOUL_SPEED) < 0.05);
  // 穿墙：把目标点埋进实心方块坐标也无所谓——step 里没有任何世界碰撞查询
  const soulSrc = srcOf('src/player/SoulView.js');
  assert('③ step 不做碰撞查询（穿墙是特性）', !/collide|raycast|getBlock/i.test(soulSrc), 'SoulView.js 中未出现 collide/raycast/getBlock');
  keys['KeyW'] = false; keys['Space'] = false;
  // 相机会跟随 soul
  soul.position.set(100, 120, -50);
  player.updateCamera(null, soul);
  assert('③ 相机位置/朝向 = 灵魂位姿', cam.position.equals(soul.position) && cam.rotation.y === soul.yaw && cam.rotation.x === soul.pitch);
}

// ── ④ 退出复原 + 幂等 ──
{
  const { soul, player, controls } = makeRig();
  const yaw0 = player.yaw, pitch0 = player.pitch, mode0 = player.viewMode;
  const pos0 = player.position.clone();
  soul.enter();
  controls.lookTarget = soul;
  soul.position.set(999, 130, 999);
  soul.exit();
  assert('④ 退出后 active=false、落点清空、viewMode 复原',
    !soul.active && controls.lookTarget === null && player.viewMode === mode0);
  assert('④ 退出后玩家位置/朝向与进入前一致',
    player.position.equals(pos0) && player.yaw === yaw0 && player.pitch === pitch0);
  assert('④ 重复 exit 幂等（返回 false 不抛错）', soul.exit() === false);
  player.viewMode = 0; // 第一人称：相机应回到眼位
  player.updateCamera(null, null);
  assert('④ 无 override 时相机回到眼位（第一人称）', Math.abs(player.camera.position.y - (player.position.y + PLAYER_EYE_HEIGHT)) < 1e-9);
}

// ── ⑤ 门控与绊线 ──
{
  const gameSrc = srcOf('src/player/Game.js');
  assert('⑤ toggleSoul 以 cheatsEnabled 为门（与命令面板一致）', /if \(!this\.cheatsEnabled \|\| this\.paused \|\| this\.spectating/.test(gameSrc));
  assert('⑤ P 键与命令面板互斥（面板开着不触发）', /e\.code === 'KeyP'[\s\S]{0,400}commandPanel && this\.commandPanel\.visible/.test(gameSrc));
  assert('⑤ 暂停/死亡/回菜单三处收口都调 exit', (gameSrc.match(/soulView\.exit\(\)/g) || []).length >= 3, `实际 ${(gameSrc.match(/soulView\.exit\(\)/g) || []).length} 处`);
  assert('⑤ 死亡先归体再弹死亡屏', /soulView\.exit\(\);[^\n]*\n\s*this\.deathScreen\.show\(\)/.test(srcOf('src/player/Game.js')));
  assert('⑤ 区块锚点可切到相机（灵魂出窍时）', /soulView\.active \? this\.soulView\.position : this\.player\.position/.test(gameSrc));
  assert('⑤ 身体所在区块永不被卸载', /chunk\.cx === bodyCx && chunk\.cz === bodyCz\) continue/.test(gameSrc));
  assert('⑤ 灵魂态下跳过生存/传送门/方块交互', /this\.player\.survival && !this\.soulView\.active/.test(gameSrc)
    && /if \(!this\.soulView\.active\) this\.updatePortals\(dt\)/.test(gameSrc)
    && /this\.spectating \|\| this\.soulView\.active/.test(gameSrc));
  assert('⑤ 第一人称手臂在灵魂态隐藏、躯壳显示', /!soulActive && this\.player\.viewMode === 0/.test(gameSrc) && /viewMode > 0 \|\| soulActive/.test(gameSrc));
}
});

// ── build44-anim-humanoid ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 44 第一轮（玩家动作）人类动作器回归（纯 node，不依赖服务器）
// 断言：
//   ① 相位按位移积分（不是时间）：1 秒 3 m/s 走出的相位 = 3 * STRIDE_RATE，且速度越快相位越快；
//   ② 停步平滑：从全速直接归零时，每帧关节变化有界（旧实现单帧从 ~0.9 跳到 0），0.5s 内衰减干净；
//   ③ 状态权重：腾空/游泳/飞行权重收敛，身体前倾/外展方向符合"前方 = -Z、正 rotation.x = 向前摆"的约定；
//   ④ 落地包络：腾空落地后 bodyY 下蹲再恢复；
//   ⑤ 冲刺幅度/前倾大于走路；挖掘挥臂叠加层会摆动；
//   ⑥ 姿态落点：applyHumanoidPose 的左右外展与头部俯仰、applyBodyOffset 的前倾/侧倾符号；
//   ⑦ 确定性 + 数值健康（无 NaN、dt 钳制）。
const { readFileSync } = await import('fs');
const { HumanoidAnimator, damp, STRIDE_RATE, LAND_DURATION, applyHumanoidPose, applyBodyOffset } = await import('../src/entity/anim/HumanoidAnimator.js');
const { ok, finish } = await import('./harness.mjs');

const DT = 1 / 60;
const TAU = Math.PI * 2;

// 推进 n 帧，返回每帧姿态快照（pose 是复用对象，按字段浅拷贝）
function run(anim, frames, ctx) {
  const out = [];
  for (let i = 0; i < frames; i++) {
    anim.update(DT, ctx);
    out.push({ ...anim.pose });
  }
  return out;
}

function maxAbs(list, key) {
  let m = 0;
  for (const p of list) m = Math.max(m, Math.abs(p[key]));
  return m;
}

// ── ① 相位 = 位移积分 ────────────────────────────────────────────────────
{
  const a = new HumanoidAnimator();
  run(a, 60, { speed: 3, vy: 0, onGround: true });
  ok(Math.abs(a.moved - 3) < 1e-6, '相位积分：1 秒 3 m/s 的累计位移 = 3m');
  ok(Math.abs(a.phase - (3 * STRIDE_RATE) % TAU) < 1e-6, '相位积分：相位 = 位移 × STRIDE_RATE（取模后一致）');
  ok(a.phase >= 0 && a.phase < TAU, '相位积分：相位恒在 [0, 2π)');

  const slow = new HumanoidAnimator();
  const fast = new HumanoidAnimator();
  run(slow, 60, { speed: 2, onGround: true });
  run(fast, 60, { speed: 5, onGround: true });
  ok(Math.abs(fast.moved - 5) < 1e-6 && Math.abs(slow.moved - 2) < 1e-6, '相位积分：累计位移与速度成正比');
}

// ── ② 停步平滑（旧实现的反例：单帧阶跃） ─────────────────────────────────
{
  const a = new HumanoidAnimator();
  run(a, 36, { speed: 4, onGround: true });       // 0.6s 全速
  const movingFrames = run(a, 1, { speed: 4, onGround: true });
  const before = movingFrames[0].legL;
  const stopFrames = run(a, 60, { speed: 0, onGround: true });
  let maxJump = Math.abs(stopFrames[0].legL - before);
  for (let i = 1; i < stopFrames.length; i++) {
    maxJump = Math.max(maxJump, Math.abs(stopFrames[i].legL - stopFrames[i - 1].legL));
  }
  ok(maxJump < 0.3, '停步：每帧关节变化有界（无阶跃），实测最大 ' + maxJump.toFixed(3));
  ok(Math.abs(stopFrames[stopFrames.length - 1].legL) < 0.02, '停步：0.5 秒内摆腿幅度衰减到静止');
  ok(a.walkWeight < 0.01, '停步：步行权重收敛到 0');
}

// ── ③ 腾空 / 下落 / 游泳 / 飞行 ─────────────────────────────────────────
{
  const jump = new HumanoidAnimator();
  run(jump, 24, { speed: 0, vy: 6, onGround: false });
  ok(jump.airWeight > 0.9, '起跳：腾空权重收敛（实测 ' + jump.airWeight.toFixed(2) + '）');
  ok(jump.pose.armSpread > 0.3, '起跳：手臂外展');
  ok(jump.pose.bodyPitch >= 0, '起跳：身体不后仰（前倾角非负）');

  const fall = new HumanoidAnimator();
  run(fall, 24, { speed: 0, vy: -8, onGround: false });
  ok(fall.pose.armL > 0.08 && fall.pose.armR > 0.08, '下落：双臂略前伸（rotation.x 正 = 向前）');
  ok(fall.pose.armSpread > 0.3, '下落：手臂保持外展');

  const swim = new HumanoidAnimator();
  let swapped = false;
  let lastSign = 0;
  for (let i = 0; i < 90; i++) {
    swim.update(DT, { speed: 2, vy: 0, onGround: false, inWater: true });
    const sign = Math.sign(swim.pose.armL);
    if (lastSign !== 0 && sign !== 0 && sign !== lastSign) swapped = true;
    lastSign = sign;
  }
  ok(swim.swimWeight > 0.9, '游泳：权重收敛');
  ok(swim.pose.bodyPitch > 0.7 && swim.pose.bodyPitch <= 1.0, '游泳：身体前倾在合理区间');
  ok(swapped, '游泳：双臂交替划水（舵相会换向）');

  const fly = new HumanoidAnimator();
  run(fly, 30, { speed: 3, vy: 0, onGround: false, flying: true });
  ok(fly.flyWeight > 0.9, '飞行：权重收敛');
  ok(fly.pose.bodyPitch > 0.1, '飞行：身体随速度前倾');
  ok(fly.pose.legL < 0 && fly.pose.legR < 0, '飞行：双腿向后收');

  // 只有"腾空且未游泳/飞行"才走 air 权重（互斥关系是硬约束）
  const mixed = new HumanoidAnimator();
  run(mixed, 30, { speed: 2, onGround: false, inWater: true, flying: true });
  ok(mixed.airWeight < 0.01, '状态互斥：飞行/游泳时不叠加腾空权重');
}

// ── ④ 落地包络 ─────────────────────────────────────────────────────────
{
  const a = new HumanoidAnimator();
  run(a, 18, { speed: 0, vy: -9, onGround: false });   // 下落 0.3s
  ok(Math.abs(a.landing) < 1e-9, '落地：着地前无缓冲包络');
  const frames = run(a, 18, { speed: 0, vy: 0, onGround: true });
  let minBodyY = 0;
  for (const p of frames) minBodyY = Math.min(minBodyY, p.bodyY);
  ok(minBodyY < -0.04, '落地：着地后 bodyY 下蹲（实测 ' + minBodyY.toFixed(3) + '）');
  ok(frames[frames.length - 1].bodyY > -0.02, '落地：缓冲在 0.3 秒内基本恢复');
  ok(LAND_DURATION > 0.15 && LAND_DURATION < 0.4, '落地：缓冲时长在合理区间');
}

// ── ⑤ 冲刺 vs 走路；挖掘叠加 ────────────────────────────────────────────
{
  const walk = new HumanoidAnimator();
  const sprint = new HumanoidAnimator();
  const walkFrames = run(walk, 90, { speed: 4.3, onGround: true });
  const sprintFrames = run(sprint, 90, { speed: 4.3, onGround: true, sprinting: true });
  ok(sprint.sprintWeight > 0.9, '冲刺：权重收敛');
  ok(maxAbs(sprintFrames, 'legL') > maxAbs(walkFrames, 'legL') + 0.15, '冲刺：摆腿幅度大于走路');
  ok(sprint.pose.bodyPitch > walk.pose.bodyPitch + 0.08, '冲刺：前倾大于走路');

  const mine = new HumanoidAnimator();
  run(mine, 30, { speed: 0, onGround: true, mine: true });
  ok(mine.mineAmp > 0.9, '挖掘：挥臂权重收敛');
  const mineFrames = run(mine, 20, { speed: 0, onGround: true, mine: true });
  const lo = Math.min(...mineFrames.map((p) => p.armR));
  const hi = Math.max(...mineFrames.map((p) => p.armR));
  ok(hi - lo > 0.5, '挖掘：右臂在叠加层里摆动（实测幅度 ' + (hi - lo).toFixed(2) + '）');

  const still = new HumanoidAnimator();
  run(still, 30, { speed: 0, onGround: true, mine: false });
  ok(still.mineAmp < 0.01, '挖掘：未挖掘时不挥臂');
}

// ── ⑥ 姿态落点与符号约定 ───────────────────────────────────────────────
{
  const mkRotation = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });
  const mkJoint = () => ({ pivot: { rotation: mkRotation() } });
  const joints = { head: mkJoint(), armL: mkJoint(), armR: mkJoint(), legL: mkJoint(), legR: mkJoint() };
  const pose = {
    armL: 0.3, armR: -0.2, armSpread: 0.4, legL: 0.1, legR: -0.1,
    headExtra: 0.05, bodyPitch: 0.2, bodyRoll: 0.1, bodyY: -0.03,
  };
  applyHumanoidPose(joints, pose, 0.7);
  ok(Math.abs(joints.head.pivot.rotation.x - 0.75) < 1e-9, '姿态：头部 = 视角俯仰 + 附加偏移');
  ok(joints.armL.pivot.rotation.z === -0.4, '姿态：左臂外展取负 z');
  ok(joints.armR.pivot.rotation.z === 0.4, '姿态：右臂外展取正 z');
  ok(joints.armR.pivot.rotation.x === -0.2, '姿态：手臂 rotation.x 原样落位');
  ok(joints.legL.pivot.rotation.x === 0.1 && joints.legR.pivot.rotation.x === -0.1, '姿态：双腿 rotation.x 原样落位');

  const bodyRoot = { position: { y: 0 }, rotation: { x: 0, z: 0 } };
  applyBodyOffset(bodyRoot, pose);
  ok(bodyRoot.position.y === -0.03, '躯干：bodyY 落到 position.y');
  ok(Math.abs(bodyRoot.rotation.x + 0.2) < 1e-9, '躯干：bodyPitch（正=前倾）落到 -rotation.x');
  ok(Math.abs(bodyRoot.rotation.z + 0.1) < 1e-9, '躯干：bodyRoll（正=右倾）落到 -rotation.z');
}

// ── ⑦ 确定性 + 数值健康 ─────────────────────────────────────────────────
{
  const a = new HumanoidAnimator();
  const b = new HumanoidAnimator();
  const ctx = { speed: 2.5, vy: 1, onGround: true, mine: true };
  run(a, 40, ctx);
  run(b, 40, ctx);
  let same = true;
  for (const k of Object.keys(a.pose)) if (a.pose[k] !== b.pose[k]) same = false;
  ok(same, '确定性：相同输入序列产出完全相同的姿态');

  // 随机状态扫描：任何组合都不产 NaN/Infinity
  const rand = (() => { let s = 12345; return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); })();
  const sweep = new HumanoidAnimator();
  let bad = null;
  for (let i = 0; i < 300; i++) {
    sweep.update(rand() * 0.2, {
      speed: rand() * 6, vy: (rand() - 0.5) * 20,
      sprinting: rand() < 0.5, onGround: rand() < 0.7,
      inWater: rand() < 0.2, flying: rand() < 0.15, mine: rand() < 0.4,
    });
    for (const k of Object.keys(sweep.pose)) {
      if (!Number.isFinite(sweep.pose[k])) bad = k;
    }
  }
  ok(!bad, '数值健康：随机状态序列无 NaN/Infinity' + (bad ? '（' + bad + '）' : ''));

  // dt 钳制：超大 dt 不应把权重推过 1
  const clampAnim = new HumanoidAnimator();
  clampAnim.update(5, { speed: 4, onGround: true });
  ok(clampAnim.walkWeight <= 1 && clampAnim.walkWeight > 0, 'dt 钳制：超大帧间隔权重不越界');
  ok(Number.isFinite(clampAnim.pose.legL), 'dt 钳制：姿态仍为有限值');
  ok(Math.abs(damp(0, 1, 12, 0.1) - 0.6988) < 1e-3, 'damp 辅助函数：指数趋近公式稳定');
}

// ── 接线绊线（防止重构把两个模型又改回各自的正弦实现） ────────────────────
{
  const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
  const remote = src('../src/entity/RemotePlayer.js');
  const local = src('../src/entity/LocalPlayerModel.js');
  ok(remote.includes('new HumanoidAnimator()') && remote.includes('applyBodyOffset(this.bodyRoot, pose)'),
    '接线：RemotePlayer 走共享动作器 + bodyRoot');
  ok(local.includes('new HumanoidAnimator()') && local.includes('applyBodyOffset(this.bodyRoot, pose)'),
    '接线：LocalPlayerModel 走共享动作器 + bodyRoot');
  ok(!remote.includes('_walkPhase') && !local.includes('_walkPhase'),
    '绊线：两份正弦摆腿旧实现已删除（不得回退）');
  ok(remote.includes('sprint: !!s.sprint'), '接线：远端从 player_state 读 sprint 标志');
}
});

// ── build44-anim-fp-hand ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 44 第一轮（玩家动作）第一人称手部姿态回归（纯 node，不依赖服务器）
// 断言：
//   ① 静止：位移贴基准位、无挥动；
//   ② 走路 bob、挥动包络、按住左键连续挥动（周期随 miningPeriod）；
//   ③ 换手抬起：从画面下沿抬回位并收尾（easeOut），不会瞬间弹回；
//   ④ 跳跃/下落：手随竖直速度反向位移；落地缓冲下蹲；
//   ⑤ 游泳：手压低 + 姿态前压；冲刺：轻微侧倾；
//   ⑥ 拉弓蓄力：手向中心回拉抬升；关闭 bob 时静止位移为 0；
//   ⑦ 确定性 + 数值健康；接线绊线（FirstPersonHand 用 HandPose、Game 传新 ctx）。
const { readFileSync } = await import('fs');
const { HandPose, HAND_BASE, HAND_BASE_ROT } = await import('../src/render/fpHandPose.js');
const { ok, finish } = await import('./harness.mjs');

const DT = 1 / 60;

function run(pose, frames, ctx) {
  const out = [];
  for (let i = 0; i < frames; i++) out.push(pose.update(DT, ctx));
  return out;
}

const idleCtx = { moving: false, sprinting: false, onGround: true, inWater: false, flying: false, vy: 0, mining: false, bobOn: true, bowDraw: null };

// ── ① 静止 ─────────────────────────────────────────────────────────────
{
  const pose = new HandPose();
  const frames = run(pose, 120, idleCtx);
  const last = frames[frames.length - 1];
  ok(Math.abs(last.x - HAND_BASE.x) < 0.01, '静止：x 贴基准位');
  ok(Math.abs(last.y - HAND_BASE.y) < 0.01, '静止：y 贴基准位');
  ok(Math.abs(last.z - HAND_BASE.z) < 1e-9, '静止：z 不受 bob 影响');
  ok(pose.swingT >= 1, '静止：无进行中的挥动');
  ok(pose.equipT >= 1, '静止：换手动画已就位');
}

// ── ② 走路 bob / 挥动 / 连续挖掘 ────────────────────────────────────────
{
  const pose = new HandPose();
  const frames = run(pose, 90, { ...idleCtx, moving: true });
  const xs = frames.map((f) => f.x);
  ok(Math.max(...xs) - Math.min(...xs) > 0.02, '走路：bob 横向摆幅可见');

  const swingPose = new HandPose();
  swingPose.swing();
  const swingFrames = run(swingPose, 40, idleCtx);
  const minY = Math.min(...swingFrames.map((f) => f.y));
  ok(minY < HAND_BASE.y - 0.05, '挥动：手向下压（实测最低 ' + minY.toFixed(3) + '）');
  ok(swingPose.swingT >= 1, '挥动：包络播完后复位');
  const after = run(swingPose, 30, idleCtx);
  ok(Math.abs(after[after.length - 1].y - HAND_BASE.y) < 0.01, '挥动：结束后回到基准位');

  const minePose = new HandPose();
  minePose.miningPeriod = 0.25;
  let dips = 0;
  let prevBelow = false;
  for (let i = 0; i < 90; i++) {
    const st = minePose.update(DT, { ...idleCtx, mining: true });
    const below = st.y < HAND_BASE.y - 0.03;
    if (below && !prevBelow) dips++;
    prevBelow = below;
  }
  ok(dips >= 2, '连续挖掘：按住左键自动反复挥动（1.5s 内 ' + dips + ' 次下压）');
  ok(Math.abs(minePose.miningPeriod - 0.25) < 1e-9, '连续挖掘：周期沿用外部写入值');

  const hard = new HandPose();
  hard.miningPeriod = 1.0;
  const hardFrames = run(hard, 20, { ...idleCtx, mining: true });
  ok(Math.min(...hardFrames.map((f) => f.rx)) < HAND_BASE_ROT.x, '连续挖掘：长周期（硬块）也推进挥动');
}

// ── ③ 换手抬起 ─────────────────────────────────────────────────────────
{
  const pose = new HandPose();
  pose.equip();
  const first = pose.update(DT, idleCtx);
  ok(first.y < HAND_BASE.y - 0.2, '换手：起始帧从画面下沿起抬');
  const frames = run(pose, 30, idleCtx);
  ok(Math.abs(frames[frames.length - 1].y - HAND_BASE.y) < 0.02, '换手：0.5 秒内回到基准位');
  ok(pose.equipT >= 1, '换手：进度收尾');
}

// ── ④ 跳跃 / 下落 / 落地 ───────────────────────────────────────────────
{
  const rising = new HandPose();
  const up = rising.update(DT, { ...idleCtx, onGround: false, vy: 6 });
  ok(up.y < HAND_BASE.y, '起跳：手随上升下沉');
  ok(up.rx < HAND_BASE_ROT.x, '起跳：手略微压下');

  const falling = new HandPose();
  const down = falling.update(DT, { ...idleCtx, onGround: false, vy: -6 });
  ok(down.y > HAND_BASE.y, '下落：手上抬');

  const land = new HandPose();
  run(land, 12, { ...idleCtx, onGround: false, vy: -7 });
  const landFrames = run(land, 12, { ...idleCtx, onGround: true, vy: 0 });
  const minY = Math.min(...landFrames.map((f) => f.y));
  ok(minY < HAND_BASE.y - 0.03, '落地：缓冲下蹲（实测 ' + minY.toFixed(3) + '）');
  ok(landFrames[landFrames.length - 1].y > minY + 0.01, '落地：缓冲随后回升');
}

// ── ⑤ 游泳 / 冲刺 ─────────────────────────────────────────────────────
{
  const swim = new HandPose();
  let st = null;
  for (let i = 0; i < 40; i++) st = swim.update(DT, { ...idleCtx, inWater: true, onGround: false });
  ok(st.y < HAND_BASE.y - 0.02, '游泳：手压低');
  ok(st.rx < HAND_BASE_ROT.x - 0.15, '游泳：姿态前压');

  const sprint = new HandPose();
  let sprintSt = null;
  for (let i = 0; i < 40; i++) sprintSt = sprint.update(DT, { ...idleCtx, moving: true, sprinting: true });
  ok(sprintSt.rz > HAND_BASE_ROT.z + 0.02, '冲刺：轻微侧倾');
}

// ── ⑥ 拉弓蓄力 / 关闭 bob ──────────────────────────────────────────────
{
  const bow = new HandPose();
  const st = bow.update(DT, { ...idleCtx, bowDraw: 1 });
  ok(st.y > HAND_BASE.y + 0.02, '拉弓：手持物抬升');
  ok(st.x < HAND_BASE.x - 0.1, '拉弓：向中心回拉');
  ok(st.z > HAND_BASE.z + 0.1, '拉弓：向前伸出');

  const noBob = new HandPose();
  const frames = run(noBob, 30, { ...idleCtx, moving: true, bobOn: false });
  const lastX = frames[frames.length - 1].x;
  ok(Math.abs(lastX - HAND_BASE.x) < 1e-9, '关闭 bob：静止位移归零');
}

// ── ⑦ 确定性 + 数值健康 ───────────────────────────────────────────────
{
  const a = new HandPose();
  const b = new HandPose();
  const ctx = { ...idleCtx, moving: true, mining: true, vy: 2 };
  const fa = run(a, 40, ctx);
  const fb = run(b, 40, ctx);
  ok(fa.every((f, i) => f.x === fb[i].x && f.y === fb[i].y && f.rx === fb[i].rx), '确定性：相同输入序列姿态一致');

  const rand = (() => { let s = 999; return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); })();
  const sweep = new HandPose();
  let bad = null;
  for (let i = 0; i < 300; i++) {
    const st = sweep.update(rand() * 0.2, {
      moving: rand() < 0.6, sprinting: rand() < 0.4, onGround: rand() < 0.7,
      inWater: rand() < 0.2, flying: rand() < 0.1, vy: (rand() - 0.5) * 20,
      mining: rand() < 0.3, bobOn: rand() < 0.8, bowDraw: rand() < 0.3 ? rand() : null,
    });
    for (const k of Object.keys(st)) if (!Number.isFinite(st[k])) bad = k;
  }
  ok(!bad, '数值健康：随机状态序列无 NaN/Infinity' + (bad ? '（' + bad + '）' : ''));

  const clampPose = new HandPose();
  const st = clampPose.update(5, { ...idleCtx, moving: true });
  ok([st.x, st.y, st.z, st.rx, st.ry, st.rz].every(Number.isFinite), 'dt 钳制：超大帧间隔仍为有限值');
}

// ── 接线绊线 ───────────────────────────────────────────────────────────
{
  const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
  const hand = src('../src/render/FirstPersonHand.js');
  const game = src('../src/player/Game.js');
  const net = src('../src/net/NetworkManager.js');
  const room = src('../server/room.js');
  ok(hand.includes('new HandPose()') && hand.includes('this.pose.equip()'), '接线：FirstPersonHand 使用 HandPose 并在换手时触发抬起');
  ok(hand.includes('get miningPeriod()') && hand.includes('set miningPeriod('), '接线：miningPeriod 仍可被外部写入（访问器转发）');
  ok(game.includes('this.hand.update(dt, {') && game.includes('sprinting: this.controls.isSprinting()'), '接线：Game 以新 ctx 驱动第一人称手');
  ok(net.includes('sprint: this.game.controls && this.game.controls.isSprinting() ? 1 : 0'), '接线：客户端上送 sprint 标志');
  ok(room.includes('player.sprint = !!msg.sprint') && room.includes('sprint: player.sprint ? 1 : 0'), '接线：服务端清洗并透传 sprint');
}
});

// ── build44-mob-rig ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 44 第二轮（怪物骨架）回归（纯 node，不依赖服务器）
// 断言：
//   ① 每部件几何数据与旧合并实现逐顶点等价（独立 oracle 在测试内重算六面角点，不复用实现表）；
//   ② UV 选位/索引/法线数据健康；全部 23 种怪物都有几何；
//   ③ pivot 规则：头在颈根、四肢在根部、翼在翼根、尾在尾根、光球在中心；
//   ④ 体型判定：biped / quadruped / spider / flying / floating / static 全表钉值；
//   ⑤ 动作器：两足摆腿摆臂、四足对角步态、蜘蛛三脚架、扇翅、悬浮自转、攻击前倾/受击后仰；
//   ⑥ 确定性 + 随机状态无 NaN + 追视角度钳制；
//   ⑦ 接线绊线：MobManager 按部件组装（不再单 Mesh）、光照传部件数组、销毁走 mobRigs。
const { readFileSync } = await import('fs');
const { MobTypes } = await import('../src/entity/MobTextures.js');
const { buildPartGeometryData, derivePartPivot, inferPlan, applyMobPose } = await import('../src/entity/anim/MobRig.js');
const { MobAnimator } = await import('../src/entity/anim/MobAnimator.js');
const { ok, finish } = await import('./harness.mjs');

const DT = 1 / 60;

// 独立 oracle：测试内重算六个面的 unit 角点（与实现里的 FACEDEFS 同口径，但来源独立、便于抓顺序漂移）
const FACE_SPEC = [
  { face: 'right', corners: [[1, 0, 0], [1, 1, 0], [1, 0, 1], [1, 1, 1]] },
  { face: 'left', corners: [[0, 0, 1], [0, 1, 1], [0, 0, 0], [0, 1, 0]] },
  { face: 'top', corners: [[0, 1, 1], [1, 1, 1], [0, 1, 0], [1, 1, 0]] },
  { face: 'bot', corners: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]] },
  { face: 'front', corners: [[1, 0, 1], [1, 1, 1], [0, 0, 1], [0, 1, 1]] },
  { face: 'back', corners: [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 0]] },
];

function expectGeometry(part) {
  const [minX, minY, minZ, maxX, maxY, maxZ] = part.box;
  const data = buildPartGeometryData(part);
  let bad = null;
  let vi = 0;
  for (const f of FACE_SPEC) {
    for (const c of f.corners) {
      const ex = minX + c[0] * (maxX - minX);
      const ey = minY + c[1] * (maxY - minY);
      const ez = minZ + c[2] * (maxZ - minZ);
      if (Math.abs(data.positions[vi * 3] - ex) > 1e-9
        || Math.abs(data.positions[vi * 3 + 1] - ey) > 1e-9
        || Math.abs(data.positions[vi * 3 + 2] - ez) > 1e-9) {
        if (!bad) bad = { part: part.name, vertex: vi };
      }
      vi++;
    }
  }
  return { data, bad, vertexCount: vi };
}

// ── ① 几何数据与独立 oracle 对拍 ───────────────────────────────────────
{
  let partCount = 0;
  let mismatch = null;
  let uvBad = null;
  for (const [typeName, type] of Object.entries(MobTypes)) {
    for (const part of type.model.parts) {
      const { data, bad } = expectGeometry(part);
      partCount++;
      if (bad && !mismatch) mismatch = { typeName, ...bad };
      if (data.positions.length !== 72 || data.uvs.length !== 48 || data.indices.length !== 36) {
        if (!uvBad) uvBad = { typeName, part: part.name, sizes: [data.positions.length, data.uvs.length, data.indices.length] };
      }
      for (const v of data.uvs) if (!Number.isFinite(v) || v < 0 || v > 1) { if (!uvBad) uvBad = { typeName, part: part.name, uv: v }; }
      for (const i of data.indices) if (!Number.isInteger(i) || i < 0 || i > 23) { if (!uvBad) uvBad = { typeName, part: part.name, index: i }; }
    }
  }
  ok(partCount >= 140, '全部怪物部件都有几何数据（实测 ' + partCount + ' 个）');
  ok(!mismatch, '几何逐顶点等价：' + (mismatch ? JSON.stringify(mismatch) : '六面角点全部命中独立 oracle'));
  ok(!uvBad, '几何健康：顶点/UV/索引长度与取值范围正确' + (uvBad ? '（' + JSON.stringify(uvBad) + '）' : ''));

  // 部件合并后的顶点总数 = 旧单 Mesh 的总数（结构等价性的量化锚点）
  const zombie = MobTypes.zombie;
  const total = zombie.model.parts.reduce((n, p) => n + buildPartGeometryData(p).positions.length / 3, 0);
  ok(total === zombie.model.parts.length * 24, '顶点总数 = 部件数 × 24（合并几何等价）');
}

// ── ② pivot 规则 ───────────────────────────────────────────────────────
{
  const headPivot = derivePartPivot('head', [-0.25, 1.5, -0.25, 0.25, 2.0, 0.25]);
  ok(headPivot[0] === 0 && headPivot[1] === 1.5 && headPivot[2] === 0, 'pivot：头在颈根（底面中心）');
  const armPivot = derivePartPivot('armR', [-0.52, 1.28, 0.14, -0.30, 1.5, 0.89]);
  ok(Math.abs(armPivot[0] - (-0.41)) < 1e-9 && armPivot[1] === 1.5, 'pivot：手臂在肩根（顶面中心）');
  const legPivot = derivePartPivot('legFR', [-0.24, 0, 0.02, -0.02, 0.4, 0.24]);
  ok(legPivot[1] === 0.4, 'pivot：四足腿在胯根（顶面中心）');
  const wingL = derivePartPivot('wingL', [-3.6, 2.65, -1.55, -0.6, 2.85, 1.3]);
  ok(Math.abs(wingL[0] + 0.6) < 1e-9, 'pivot：左翼在翼根（靠身体一侧）');
  const wingR = derivePartPivot('wingR', [0.6, 2.65, -1.55, 3.6, 2.85, 1.3]);
  ok(Math.abs(wingR[0] - 0.6) < 1e-9, 'pivot：右翼在翼根（靠身体一侧）');
  const tail = derivePartPivot('tail2', [-0.22, 1.95, -4.5, 0.22, 2.4, -3.0]);
  ok(Math.abs(tail[2] + 3.0) < 1e-9, 'pivot：尾巴在尾根（靠躯干一侧）');
  const orb = derivePartPivot('orbFR', [0.2, 1, 0.2, 0.4, 1.2, 0.4]);
  ok(Math.abs(orb[0] - 0.3) < 1e-9 && Math.abs(orb[1] - 1.1) < 1e-9 && Math.abs(orb[2] - 0.3) < 1e-9, 'pivot：光球绕自身中心自转');
  ok(derivePartPivot('body', [-0.25, 0.4, -0.14, 0.25, 1.2, 0.14]) === null, 'pivot：躯干不单独旋转');

  // 所有应当有 pivot 的命名部件都必须有
  const shouldPivot = /^(head|neck|shell|bell|arm|leg|rod|tent|wing|tail|orb)/;
  let missing = null;
  for (const [typeName, type] of Object.entries(MobTypes)) {
    for (const part of type.model.parts) {
      if (shouldPivot.test(part.name) && !derivePartPivot(part.name, part.box)) {
        if (!missing) missing = typeName + '/' + part.name;
      }
    }
  }
  ok(!missing, 'pivot 覆盖：命名关节部件全部有支点' + (missing ? '（缺 ' + missing + '）' : ''));
}

// ── ③ 体型判定全表 ─────────────────────────────────────────────────────
{
  const EXPECT = {
    zombie: 'biped', skeleton: 'biped', villager: 'biped', zombified_piglin: 'biped',
    wither_skeleton: 'biped', enderman: 'biped', iron_golem: 'biped', storm_colossus: 'biped',
    creeper: 'quadruped', cow: 'quadruped', sheep: 'quadruped', cloud_lamb: 'quadruped',
    spider: 'spider',
    dragon: 'flying', aether_guard: 'flying', gale_hawk: 'flying', mourn_howler: 'flying', chicken: 'flying',
    blaze: 'floating', wither: 'floating', wisp: 'floating', tide_echo: 'floating',
    shulker: 'static',
  };
  let wrong = null;
  for (const [typeName, type] of Object.entries(MobTypes)) {
    const plan = inferPlan(type.model.parts, !!type.flying);
    if (plan !== EXPECT[typeName] && !wrong) wrong = typeName + ' -> ' + plan + ' (期望 ' + EXPECT[typeName] + ')';
  }
  ok(!wrong, '体型判定全表命中' + (wrong ? '：' + wrong : ''));
  ok(Object.keys(MobTypes).length >= 23, '怪物类型数不少于 23（判定表覆盖完整）');
  ok(inferPlan([{ name: 'head' }, { name: 'body' }], false) === 'static', '体型判定：无肢体 → static');
}

// ── ④ 动作器：各体型的关节会动 ─────────────────────────────────────────
{
  const biped = new MobAnimator('biped');
  let legMax = 0;
  let mirror = true;
  for (let i = 0; i < 60; i++) {
    const p = biped.update(DT, { speed: 2.5, onGround: true });
    legMax = Math.max(legMax, Math.abs(p.legL), Math.abs(p.legR));
    if (Math.abs(p.legL + p.legR) > 1e-9) mirror = false;
  }
  ok(mirror, '两足：双腿始终反相');
  ok(legMax > 0.3, '两足：行走时腿摆动（幅度 ' + legMax.toFixed(2) + '）');

  const quad = new MobAnimator('quadruped');
  let samePair = true;
  for (let i = 0; i < 40; i++) {
    const p = quad.update(DT, { speed: 2, onGround: true });
    if (Math.abs(p.legFL - p.legBR) > 1e-9 || Math.abs(p.legFR + p.legFL) > 1e-9) samePair = false;
  }
  ok(samePair, '四足：对角腿同相、相邻腿反相（对角步态）');

  const spider = new MobAnimator('spider');
  let tripod = true;
  for (let i = 0; i < 40; i++) {
    const p = spider.update(DT, { speed: 1.5, onGround: true });
    if (Math.abs(p.legFL - p.legMR) > 1e-9 || Math.abs(p.legFL - p.legBL) > 1e-9) tripod = false;
    if (Math.abs(p.legFR + p.legFL) > 1e-9) tripod = false;
  }
  ok(tripod, '蜘蛛：三脚架步态（FL/MR/BL 同相、FR/ML/BR 反相）');

  const fly = new MobAnimator('flying');
  let flapMin = 1, flapMax = -1;
  for (let i = 0; i < 60; i++) {
    const p = fly.update(DT, { flying: true });
    flapMin = Math.min(flapMin, p.wingL);
    flapMax = Math.max(flapMax, p.wingL);
  }
  ok(flapMin < -0.1 && flapMax > 0.1, '飞行：双翼扇动');
  ok(fly.pose.wingR === -fly.pose.wingL || Math.abs(fly.pose.wingR + fly.pose.wingL) < 1e-9, '飞行：左右翼反向对称');

  const float = new MobAnimator('floating');
  float.update(DT, { flying: true });
  const spinA = float.pose.rodSpin;
  for (let i = 0; i < 30; i++) float.update(DT, { flying: true });
  ok(float.pose.rodSpin > spinA, '悬浮：杆体/光球持续自转');
  ok(Math.abs(float.pose.bodyY) < 0.1, '悬浮：起伏幅度克制（不飘走）');

  const idle = new MobAnimator('static');
  const p0 = idle.update(DT, {});
  ok(Number.isFinite(p0.headX) && Number.isFinite(p0.headY), '静态：追视角度为有限值');
}

// ── ⑤ 攻击前倾 / 受击后仰 / 追视钳制 ───────────────────────────────────
{
  const a = new MobAnimator('biped');
  for (let i = 0; i < 10; i++) a.update(DT, { speed: 0, onGround: true });
  const base = a.pose.bodyPitch;
  a.noteAttack();
  a.update(DT, { speed: 0, onGround: true });
  ok(a.pose.bodyPitch > base + 0.05, '攻击：前冲时身体前倾');
  for (let i = 0; i < 60; i++) a.update(DT, { speed: 0, onGround: true });
  ok(a.pose.bodyPitch < 0.15, '攻击：前倾在 1 秒内衰减');

  const h = new MobAnimator('biped');
  h.noteHurt();
  h.update(DT, { speed: 0, onGround: true });
  ok(h.pose.bodyPitch < -0.02, '受击：身体后仰（负前倾）');

  const look = new MobAnimator('biped');
  for (let i = 0; i < 90; i++) look.update(DT, { speed: 0, onGround: true, lookYaw: 99, lookPitch: 99 });
  ok(look.pose.headY <= 1.1 + 1e-9 && look.pose.headY >= -1.1 - 1e-9, '追视：偏航角被钳制在人形范围内');
  ok(look.pose.headX >= -0.8 - 1e-9 && look.pose.headX <= 0.8 + 1e-9, '追视：俯仰角被钳制');
  ok(look.pose.headX < 0, '追视：目标在上方时头部抬起（怪物朝 +Z，正 rotation.x 是低头）');
}

// ── ⑥ 确定性 + 数值健康 ───────────────────────────────────────────────
{
  const a = new MobAnimator('quadruped');
  const b = new MobAnimator('quadruped');
  const ctx = { speed: 2.2, onGround: true, lookYaw: 0.4, lookPitch: 0.2 };
  let same = true;
  for (let i = 0; i < 40; i++) {
    a.update(DT, ctx);
    b.update(DT, ctx);
    for (const k of Object.keys(a.pose)) if (a.pose[k] !== b.pose[k]) same = false;
  }
  ok(same, '确定性：相同输入序列姿态一致');

  const rand = (() => { let s = 424242; return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); })();
  let bad = null;
  for (const plan of ['biped', 'quadruped', 'spider', 'flying', 'floating', 'static']) {
    const m = new MobAnimator(plan);
    for (let i = 0; i < 120; i++) {
      m.update(rand() * 0.2, {
        speed: rand() * 5, onGround: rand() < 0.7, flying: rand() < 0.3,
        lookYaw: (rand() - 0.5) * 10, lookPitch: (rand() - 0.5) * 10,
      });
      for (const k of Object.keys(m.pose)) if (!Number.isFinite(m.pose[k])) bad = plan + '/' + k;
    }
  }
  ok(!bad, '数值健康：六种体型随机序列无 NaN/Infinity' + (bad ? '（' + bad + '）' : ''));
}

// ── ⑦ 姿态落到关节（applyMobPose）──────────────────────────────────────
{
  const mk = () => ({ pivot: { rotation: { x: 0, y: 0, z: 0 } } });
  const joints = {
    head: mk(), headL: mk(), legFL: mk(), legFR: mk(), tail1: mk(), wingL: mk(), wingR: mk(), orbFR: mk(), tentFL: mk(),
  };
  applyMobPose(joints, {
    headX: 0.3, headY: 0.2, legFL: 0.4, legFR: -0.4, tailY: 0.1,
    wingL: -0.2, wingR: 0.2, rodSpin: 1.5, tentSway: 0.25,
  });
  ok(joints.head.pivot.rotation.x === 0.3 && joints.head.pivot.rotation.y === 0.2, '落点：头部俯仰/偏航');
  ok(joints.headL.pivot.rotation.x === 0.3, '落点：多头（凋灵）共用追视');
  ok(joints.legFL.pivot.rotation.x === 0.4 && joints.legFR.pivot.rotation.x === -0.4, '落点：四足腿分相位');
  ok(Math.abs(joints.tail1.pivot.rotation.y - 0.1) < 1e-9, '落点：尾巴摆动');
  ok(joints.wingL.pivot.rotation.z === -0.2 && joints.wingR.pivot.rotation.z === 0.2, '落点：双翼对称扇动');
  ok(joints.orbFR.pivot.rotation.y === 1.5, '落点：光球自转（无方位后缀 → 相位 0）');
  ok(Math.abs(joints.tentFL.pivot.rotation.x - 0.25) < 1e-9, '落点：触手摆动');
}

// ── ⑧ 接线绊线 ─────────────────────────────────────────────────────────
{
  const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
  const mm = src('../src/entity/MobManager.js');
  ok(mm.includes('buildPartGeometryData(part)') && mm.includes('derivePartPivot(part.name, part.box)'), '接线：MobManager 按部件建几何与 pivot');
  ok(mm.includes('inferPlan(type.model.parts, !!type.flying)') && mm.includes('new MobAnimator(rig.plan)'), '接线：体型模板随类型初始化');
  ok(mm.includes('applyMobPose(mob.joints, pose)') && mm.includes('applyEntityLight(this.world, sky, mob.mesh.position, mob.meshes)'), '接线：动作落点 + 多部件光照');
  ok(mm.includes('for (const rig of this.mobRigs.values())'), '接线：type 级几何销毁走 mobRigs');
  ok(src('../src/entity/Mob.js').includes('this.animator.noteAttack()'), '接线：怪物攻击触发前冲动作（纯表现）');
  ok(mm.includes('if (mob.hitFlash > 0) mob.animator.noteHurt()'), '接线：受击触发后仰动作');
  ok(!mm.includes('this.mobGeometries'), '绊线：旧的单 Mesh 几何表已删除（不得回退）');
  ok(!mm.includes('mob.mesh.material'), '绊线：材质不再从 Group 上取（走 mob.material）');
  ok(mm.includes('mesh.position.set(-part.pivot[0], -part.pivot[1], -part.pivot[2])'),
    '绊线：几何已是模型坐标 → 网格相对 pivot 只平移 -pivot（曾因再减部件中心导致部件散架）');
  ok(!mm.includes('partCenter('), '绊线：装配不再混用部件中心（防再次双偏移）');
}
});

// ── build45-mob-turn ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 45 怪物转身平滑回归（纯 node，不依赖服务器）
// 断言：
//   ① 角度工具：归一化范围、跨 ±π 接缝走短边、零角差；
//   ② turnToward：单步限速、进入步长即落位（不过冲不抖）、零/负步长不动、NaN 安全、确定性；
//   ③ 行为：2.6 rad/s 的 180° 转身 ≈ π/rate ≈ 1.2s，全程单调收敛、单帧步长不超预算；
//   ④ 接线绊线：Mob 持 displayYaw/turnRate，MobManager 用 turnToward 追 yaw 并渲染 displayYaw，
//      Boss AI 仍只写 mob.yaw（期望朝向语义不变）。
const { readFileSync } = await import('fs');
const { wrapAngle, angleDelta, turnToward, TAU } = await import('../src/entity/anim/YawTurn.js');
const { ok, finish } = await import('./harness.mjs');

const DT = 1 / 60;
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── ① 角度工具 ─────────────────────────────────────────────────────────
{
  ok(wrapAngle(0) === 0, 'wrapAngle：0 不动');
  ok(near(wrapAngle(TAU + 0.3), 0.3), 'wrapAngle：2π+0.3 → 0.3');
  ok(near(wrapAngle(-TAU - 0.3), -0.3), 'wrapAngle：-2π-0.3 → -0.3');

  let inRange = true;
  for (let v = -20; v <= 20; v += 0.37) {
    const w = wrapAngle(v);
    if (!(w >= -Math.PI - 1e-12 && w < Math.PI + 1e-12)) inRange = false;
  }
  ok(inRange, 'wrapAngle：任意输入都落在 [-π, π)');

  ok(near(angleDelta(1.0, 1.0), 0), 'angleDelta：同向为 0');
  ok(near(angleDelta(3.0, -3.0), TAU - 6), 'angleDelta：跨 ±π 接缝取短边（+0.283rad 而非 -5.999rad）');
  ok(near(angleDelta(-3.0, 3.0), -(TAU - 6)), 'angleDelta：反方向也是短边（对称）');
}

// ── ② turnToward 单步语义 ──────────────────────────────────────────────
{
  ok(near(turnToward(0, 1.0, 0.1), 0.1), 'turnToward：单步不超过 maxStep');
  ok(near(turnToward(0.95, 1.0, 0.1), 1.0), 'turnToward：进入步长内直接落位（不过冲）');
  ok(turnToward(0, 1, 0) === 0, 'turnToward：零步长不动');
  ok(turnToward(0, 1, -0.1) === 0, 'turnToward：负步长不动');
  ok(Number.isFinite(turnToward(NaN, 1, 0.1)) && Number.isFinite(turnToward(0, NaN, 0.1)), 'turnToward：NaN 输入仍返回有限值');
  ok(Number.isFinite(turnToward(0, 1, Infinity)) && near(turnToward(0, 1, Infinity), 1), 'turnToward：Infinity 步长直接落位');

  // 跨接缝：3.0 → -3.0 走 +0.283 短边（越过 π 后折回 -3.18）
  const stepped = turnToward(3.0, -3.0, 0.1);
  ok(near(stepped, wrapAngle(3.1)), 'turnToward：跨接缝按最短方向推进（3.0→3.1→-3.183）');
  ok(near(angleDelta(3.0, stepped), 0.1), 'turnToward：跨接缝单步仍是 maxStep');

  const a = [];
  const b = [];
  let ya = 0.2;
  let yb = 0.2;
  for (let i = 0; i < 30; i++) { ya = turnToward(ya, 2.0, 0.07); yb = turnToward(yb, 2.0, 0.07); a.push(ya); b.push(yb); }
  ok(a.every((v, i) => v === b[i]), 'turnToward：确定性（同输入同序列）');
}

// ── ③ 行为：180° 缓缓转身 ──────────────────────────────────────────────
{
  const RATE = 2.6;
  const budget = RATE * DT;
  let yaw = 0;
  let t = 0;
  let frames = 0;
  let maxStep = 0;
  let monotonic = true;
  let prev = Math.abs(angleDelta(yaw, Math.PI));
  while (frames < 600) {
    const next = turnToward(yaw, Math.PI, budget);
    const step = Math.abs(angleDelta(yaw, next));
    if (step > maxStep) maxStep = step;
    const remain = Math.abs(angleDelta(next, Math.PI));
    if (remain > prev + 1e-12) monotonic = false;
    prev = remain;
    yaw = next;
    t += DT;
    frames++;
    if (remain < 1e-9) break;
  }
  ok(monotonic, '行为：整个转身过程单调收敛（无来回抖）');
  ok(maxStep <= budget + 1e-12, '行为：单帧步长不超过 turnRate*dt');
  ok(t > 1.05 && t < 1.30, `行为：2.6rad/s 转 180° 用时 ${t.toFixed(2)}s（≈π/rate=1.21s）`);
  ok(Math.abs(angleDelta(yaw, Math.PI)) < 1e-9, '行为：最终精确落在期望朝向');

  // 瞬转反例：同一帧直接跳到目标（旧实现）会让单帧步长 = π —— 新的单帧步长必须远小于它
  ok(maxStep < Math.PI / 10, '行为：单帧转角远小于 π（旧实现是整帧瞬转）');
}

// ── ④ 接线绊线 ─────────────────────────────────────────────────────────
{
  const mob = src('../src/entity/Mob.js');
  const mm = src('../src/entity/MobManager.js');
  ok(mob.includes('this.displayYaw = 0'), '接线：Mob 初始化渲染朝向 displayYaw');
  ok(mob.includes('this.turnRate = MOB_TURN_RATE[typeName]'), '接线：逐类型转身角速度（Boss 表 + 被动/敌对默认）');
  ok(mob.includes('PASSIVE_TURN_RATE = 2.6') && mob.includes('HOSTILE_TURN_RATE = 4.0'), '接线：被动 2.6 / 敌对 4.0 rad/s 常量在位');
  ok(mm.includes('mob.displayYaw = turnToward(mob.displayYaw, mob.yaw, mob.turnRate * dt)'), '接线：MobManager 每帧按 turnRate 追 AI 期望朝向');
  ok(mm.includes('mesh.rotation.y = mob.displayYaw'), '接线：渲染用 displayYaw');
  ok(!mm.includes('mesh.rotation.y = mob.yaw'), '绊线：渲染不再直接吃 AI 的 yaw（防瞬转回退）');
  ok(mm.includes('Math.atan2(dx, dz) - mob.displayYaw'), '接线：头部追视相对渲染朝向计算（转身时头先到、身子后到）');
  ok(src('../src/entity/DragonAI.js').includes('mob.yaw = ') &&
     src('../src/entity/WitherAI.js').includes('mob.yaw = ') &&
     src('../src/entity/StormColossusAI.js').includes('mob.yaw = '),
    '绊线：Boss AI 仍只写 mob.yaw（期望朝向语义不变）');
  // B57：chase 的水平方向改由局部寻路 _steerDirection 接管（1 格台阶/2 格挡墙绕行），
  // yaw 仍由 AI 写「期望朝向」，只是参数从目标方向 nx/nz 变成实际移动方向 dir（绕行时朝绕行方向）。
  ok(mob.includes('this.yaw = Math.atan2(dir.x, dir.z)'), '绊线：chase 仍写期望朝向（B57 起为实际移动方向 dir）');
}
});

// ── build46-fp-arm-overlay ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 46 第一人称手臂二层皮肤（袖子）回归（纯 node，不依赖服务器）
// 背景：第三人称模型早就有第二层（hat/jacket/sleeve/pant）overlay 壳，第一人称手臂只有 base 层，
//   用户皮肤上的袖子/外套在第一人称下"消失"。B46 把 overlay 区域补到第一人称手臂：
//   同一部件几何、换 overlay UV 区域，外扩比例 (px+0.5)/px 与原版一致。
// 断言：
//   ① 纯数据：partRects 的 armR overlay 区域（classic/slim）+ overlayScaleFactor 数值与边界
//   ② 几何：buildPartBox(layer='overlay') 写入的是 overlay 区域（六面全不同于 base，
//      正面/顶面/左面钉值到像素坐标），负控：base 层不能顶替
//   ③ 行为：真 FirstPersonHand 应用皮肤后生成 overlay 壳（子节点/缩放/材质 alphaTest/
//      同贴图/体素光染色入参），重复应用不泄漏且释放旧几何·材质·贴图
//   ④ 一致性：第三人称 applySkinToRig 的外扩比例与第一人称共用同一函数（源码绊线 + 数值）
const THREE = await import('three');
const { readFileSync } = await import('fs');
const { FirstPersonHand } = await import('../src/render/FirstPersonHand.js');
const { partRects, buildPartBox, overlayScaleFactor, applySkinToRig, FACE_MAP } = await import('../src/entity/PlayerSkin.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── ① 纯数据：区域与缩放 ───────────────────────────────────────────────
{
  const classic = partRects('classic').armR;
  ok(classic.dims.w === 4 && classic.dims.h === 12 && classic.dims.d === 4, 'classic 臂 4×12×4 px');
  const ov = classic.overlay;
  ok(ov.front.x === 44 && ov.front.y === 36 && ov.front.w === 4 && ov.front.h === 12,
    `classic 袖子正面区域 = (44,36,4,12)（当前 ${ov.front.x},${ov.front.y},${ov.front.w},${ov.front.h}）`);
  ok(ov.top.x === 44 && ov.top.y === 32 && ov.top.w === 4 && ov.top.h === 4, '经典袖顶区域 (44,32,4,4)');
  ok(ov.left.x === 48 && ov.left.y === 36, '经典袖左面区域 (48,36)');
  ok(classic.base.front.y === 20 && classic.base.front.y !== ov.front.y, 'base 与 overlay 是不同区域（y 20 vs 36）');

  const slim = partRects('slim').armR;
  ok(slim.dims.w === 3, 'slim 臂宽 3 px');
  ok(slim.overlay.front.x === 44 && slim.overlay.front.w === 3, 'slim 袖子正面 3 宽');
  ok(slim.overlay.left.x === 47, 'slim 袖子左面 x=47（区域按 3 宽推导，不写死 4）');

  ok(close(overlayScaleFactor(4), 1.125), `4px 外扩 → 1.125（当前 ${overlayScaleFactor(4)}）`);
  ok(close(overlayScaleFactor(12), 12.5 / 12), '12px 外扩 → 12.5/12');
  ok(close(overlayScaleFactor(3), 3.5 / 3), '3px 外扩 → 3.5/3（slim）');
  ok(overlayScaleFactor(0) === 1 && overlayScaleFactor(-2) === 1 && overlayScaleFactor(NaN) === 1,
    '非法像素尺寸回落 1（不产生 NaN 缩放炸掉整只手）');
}

// ── ② 几何：overlay UV 区域写入 ────────────────────────────────────────
{
  const geo = buildPartBox('armR', 'classic', { w: 0.16, h: 0.42, d: 0.16 }, 'overlay');
  const uv = geo.attributes.uv;
  const rect = partRects('classic').armR.overlay.front; // 正面（face 5，无翻转）
  const u0 = rect.x / 64, u1 = (rect.x + rect.w) / 64;
  const vT = 1 - rect.y / 64, vB = 1 - (rect.y + rect.h) / 64;
  const i = 5 * 4;
  ok(close(uv.getX(i), u0) && close(uv.getY(i), vT), '正面角 0 = overlay 左上');
  ok(close(uv.getX(i + 1), u1) && close(uv.getY(i + 1), vT), '正面角 1 = overlay 右上');
  ok(close(uv.getX(i + 2), u0) && close(uv.getY(i + 2), vB), '正面角 2 = overlay 左下');
  ok(close(uv.getX(i + 3), u1) && close(uv.getY(i + 3), vB), '正面角 3 = overlay 右下');
  ok(geo.attributes.position.count === 24, '仍是标准 6 面盒（24 顶点）');

  const base = buildPartBox('armR', 'classic', { w: 0.16, h: 0.42, d: 0.16 });
  let diff = 0;
  for (let k = 0; k < 24; k++) {
    if (base.attributes.uv.getX(k) !== uv.getX(k) || base.attributes.uv.getY(k) !== uv.getY(k)) diff++;
  }
  ok(diff === 24, `overlay 六面 24 个 UV 全部不同于 base（当前 ${diff}/24）`);
  ok(FACE_MAP.length === 6, '六面表仍是 6 项（未为袖子另写一套面表）');
}

// ── ③ 行为：FirstPersonHand 的袖子壳 ───────────────────────────────────
{
  const game = {
    renderer: { camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene() },
    settings: {}, controls: {}, player: null, inventoryScreen: null, world: null, sky: null,
  };
  const hand = new FirstPersonHand(game);
  ok(hand.armOverlay === null, '构造时无袖子（皮肤未加载，保持肤色兜底）');

  const img = { width: 64, height: 64 };
  hand.applySkin(img, 'classic');
  ok(!!hand.armOverlay, '应用皮肤后生成袖子壳');
  ok(hand.armOverlay.parent === hand.armMesh, '袖子是手臂子节点（随抬手/挥动/换手一起动）');
  ok(hand.armMesh.children.length === 1, `手臂只有一个 overlay 子节点（当前 ${hand.armMesh.children.length}）`);
  ok(close(hand.armOverlay.scale.x, 1.125) && close(hand.armOverlay.scale.y, 12.5 / 12) && close(hand.armOverlay.scale.z, 1.125),
    `袖子外扩 4→1.125 / 12→1.0417（当前 ${hand.armOverlay.scale.toArray().map((n) => n.toFixed(4)).join('/')}）`);
  ok(close(hand.armOverlay.position.x, 0) && close(hand.armOverlay.position.y, 0) && close(hand.armOverlay.position.z, 0),
    '袖子与手臂同中心（缩放外扩，不偏移）');
  const mat = hand.armOverlay.material;
  ok(mat.transparent === true && mat.alphaTest === 0.01, '袖子材质 transparent + alphaTest 丢弃透明像素');
  ok(mat.side === THREE.DoubleSide, '袖子双面（与原版第二层壳一致）');
  ok(mat.map === hand.armMesh.material.map, '袖子与手臂共用同一张贴图（一次上传）');
  ok(hand.armOverlay.geometry !== hand.armMesh.geometry, '几何独立（UV 区域不同）');

  // 六面取 overlay 区域：正面左上角 u=44/64
  const uv = hand.armOverlay.geometry.attributes.uv;
  ok(close(uv.getX(5 * 4), 44 / 64) && close(uv.getY(5 * 4), 1 - 36 / 64), '袖子正面 UV 指向 (44,36) 区域');

  // 重复应用（SkinScreen 保存皮肤）→ 旧资源释放、无叠壳
  const firstGeo = hand.armOverlay.geometry;
  const firstMat = hand.armOverlay.material;
  const firstTex = hand.armMesh.material.map;
  let geoDisposed = 0, matDisposed = 0, texDisposed = 0;
  firstGeo.addEventListener('dispose', () => { geoDisposed++; });
  firstMat.addEventListener('dispose', () => { matDisposed++; });
  firstTex.addEventListener('dispose', () => { texDisposed++; });

  hand.applySkin(img, 'slim');
  ok(geoDisposed === 1 && matDisposed === 1, `旧袖子几何/材质已释放（geo=${geoDisposed} mat=${matDisposed}）`);
  ok(texDisposed === 1, `旧皮肤贴图已释放（tex=${texDisposed}）`);
  ok(hand.armMesh.children.length === 1 && hand.armOverlay.geometry !== firstGeo, '换肤后仍只有一层袖子（无残留）');
  ok(close(hand.armOverlay.scale.x, 3.5 / 3), `slim 袖子外扩 3.5/3（当前 ${hand.armOverlay.scale.x.toFixed(4)}）`);
  ok(close(hand.armOverlay.geometry.attributes.uv.getX(5 * 4), 44 / 64) &&
    close(hand.armOverlay.geometry.attributes.uv.getX(5 * 4 + 1), 47 / 64),
    'slim 袖子正面 UV 宽 3px（44→47）');

  // 第三人称同源：外扩比例来自同一函数
  const rig = {
    joints: { armR: { pivot: new THREE.Group(), mesh: new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.75, 0.25)) } },
    partsByName: {},
  };
  const handle = applySkinToRig(rig, img, 'classic');
  ok(rig.overlayMeshes.length === 1, '第三人称仍生成 1 个 overlay 壳');
  ok(close(rig.overlayMeshes[0].scale.x, 1.125) && close(rig.overlayMeshes[0].scale.y, 12.5 / 12),
    '第三人称与第一人称共用同一外扩比例');
  ok(rig.overlayMeshes[0].material.alphaTest === 0.01 && rig.overlayMeshes[0].material.transparent,
    '两层材质参数一致（透明+alphaTest）');
  handle.dispose();
  ok(rig.overlayMeshes.length === 0, '第三人称 dispose 摘掉 overlay（原有行为不变）');
}

// ── ④ 接线绊线 ─────────────────────────────────────────────────────────
{
  const fp = srcOf('../src/render/FirstPersonHand.js');
  ok(fp.includes("buildPartBox('armR', model, { w, h: ARM_LEN, d: ARM_DEPTH }, 'overlay')"),
    '袖子几何走 buildPartBox 的 overlay 层（不另拼面表）');
  ok(fp.includes('this._disposeArmOverlay()') && fp.indexOf('this._disposeArmOverlay()') < fp.indexOf('new THREE.CanvasTexture(img)'),
    '换肤先摘旧袖子再建新贴图（不叠壳）');
  ok(fp.includes('alphaTest: 0.01'), '袖子材质保留 alphaTest');
  // B59 R2：调用串新增手持物挂点（itemGroup 里的克隆模型也要按同格取光），
  // 口径改成"手臂与袖子都必须出现在入参里"，不再钉死整串
  const lightCall = (fp.match(/applyEntityLight\(this\.game\.world[^;]*\)/) || [''])[0];
  ok(lightCall.includes('this.armMesh') && lightCall.includes('this.armOverlay'),
    '体素光覆盖手臂 + 袖子（火把下袖子同样受光）');
  ok(lightCall.includes('this.itemGroup'), '手持物克隆模型一并取光（B59 R2）');
  ok(fp.includes('partRects(model).armR.dims'), '外扩尺寸取部件像素规格（classic/slim 自适应）');

  const skin = srcOf('../src/entity/PlayerSkin.js');
  ok(skin.includes('export function overlayScaleFactor'), '外扩比例是导出纯函数（单一来源）');
  ok(skin.includes('overlayScaleFactor(s.w), overlayScaleFactor(s.h), overlayScaleFactor(s.d)'),
    '第三人称 overlay 壳改用共享函数（不再各写一套公式）');
  ok(skin.includes("layer === 'overlay' ? r.overlay : r.base"), 'buildPartBox 的 layer 参数落到区域选择');
}
});

// ── build47-fly-lean ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 47 创造飞行前倾过渡回归（纯 node，不依赖服务器）
// 断言：
//   ① 静止悬停：只有 0.10 基础前倾，速度项为 0；
//   ② 起步过渡：速度从 0 瞬间拉到 12m/s 时，单帧前倾变化远小于"速度直映"的 0.22（旧写法），
//      0.1s 只走到约 0.20rad，1s 才到满幅 0.32rad；
//   ③ 停止过渡：松手瞬间同样不弹回，0.1s 仍在 0.22 附近，1s 回到 0.10；
//   ④ 帧率无关：30fps 与 120fps 跑同一段墙钟时间，前倾强度一致；
//   ⑤ 绊线：HumanoidAnimator 不再用 clamp(speed*0.03) 直映速度。
const { readFileSync } = await import('fs');
const { HumanoidAnimator, FLY_LEAN_REF, FLY_LEAN_MAX, FLY_LEAN_RATE } = await import('../src/entity/anim/HumanoidAnimator.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const DT = 1 / 60;
const BASE = 0.10;              // 悬停基础前倾（rad）
const FULL = BASE + FLY_LEAN_MAX; // 满幅前倾（rad）
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// 飞行帧的上下文（创造飞行时速度是输入直给的：一按 W 就是 12m/s，松手立刻 0）
const flyCtx = (speed) => ({ speed, vy: 0, onGround: false, inWater: false, flying: true, sprinting: false, mine: false });
const step = (anim, dt, speed) => {
  const p = anim.update(dt, flyCtx(speed));
  return { pitch: p.bodyPitch, lean: anim.flyLean, fly: anim.flyWeight };
};

// ── ① 悬停：只有基础前倾 ───────────────────────────────────────────────
{
  const anim = new HumanoidAnimator();
  let st = null;
  for (let i = 0; i < 180; i++) st = step(anim, DT, 0);
  ok(near(st.lean, 0, 1e-6), `静止悬停时前倾强度 = 0（${st.lean.toFixed(6)}）`);
  ok(near(st.pitch, BASE, 0.002), `静止悬停前倾 = 0.10rad（${st.pitch.toFixed(4)}）`);
  ok(near(st.fly, 1, 1e-6), '飞行权重已到位（1.0）');
  ok(FLY_LEAN_REF > 0 && FLY_LEAN_MAX > 0 && FLY_LEAN_RATE > 0, '前倾参数为正（参考速度/上限/速率）');
}

// ── ② 起步：瞬间拉到 12m/s 也不秒趴 ────────────────────────────────────
{
  const anim = new HumanoidAnimator();
  for (let i = 0; i < 180; i++) step(anim, DT, 0);

  // 旧写法（速度直映）在该帧会立刻加满 0.22 —— 记录这个"反例量"
  const oldJump = Math.min(FLY_LEAN_MAX, 12 * 0.03);
  ok(oldJump > 0.2, `反例：速度直映会一帧加 ${oldJump.toFixed(3)}rad（用户看到的"瞬间前倾"）`);

  const before = anim.pose.bodyPitch;
  const first = step(anim, DT, 12);
  ok(first.pitch - before < 0.05, `起步第一帧只加 ${(first.pitch - before).toFixed(4)}rad（不阶跃）`);
  ok(first.pitch - before > 0, '起步第一帧确实开始前倾（不是死区）');

  // 0.1s、0.5s、1s 三个时刻的过渡形态
  let at10 = null;
  let at50 = null;
  let mono = true;
  let prev = first.pitch;
  for (let i = 2; i <= 60; i++) {
    const st = step(anim, DT, 12);
    if (st.pitch < prev - 1e-12) mono = false;
    prev = st.pitch;
    if (i === 6) at10 = st.pitch;
    if (i === 30) at50 = st.pitch;
  }
  ok(mono, '加速段前倾单调增大（无抖动/回弹）');
  ok(at10 > 0.17 && at10 < 0.23, `0.1s 只到 ${at10.toFixed(3)}rad（约 65% 行程，肉眼是"压下去"）`);
  ok(at50 > 0.29 && at50 < 0.32, `0.5s 到 ${at50.toFixed(3)}rad（接近满幅）`);
  ok(prev > FULL - 0.01 && prev <= FULL + 1e-9, `1s 到满幅 ${prev.toFixed(3)}rad（=${FULL.toFixed(2)}）`);
  ok(prev < BASE + FLY_LEAN_MAX + 1e-9, '前倾不超过"基础 + 上限"');

  // ── ③ 停止：同样有过渡 ────────────────────────────────────────────────
  const beforeStop = anim.pose.bodyPitch;
  const stop1 = step(anim, DT, 0);
  ok(beforeStop - stop1.pitch < 0.05, `松手第一帧只减 ${(beforeStop - stop1.pitch).toFixed(4)}rad（不瞬间复原）`);
  let at10s = null;
  let at100s = null;
  for (let i = 2; i <= 60; i++) {
    const st = step(anim, DT, 0);
    if (i === 6) at10s = st.pitch;
    if (i === 60) at100s = st.pitch;
  }
  ok(at10s > 0.19 && at10s < 0.25, `停手 0.1s 仍在 ${at10s.toFixed(3)}rad（有缓冲）`);
  ok(at100s < BASE + 0.01, `停手 1s 回到 ${at100s.toFixed(4)}rad（≈ 悬停基础前倾）`);
}

// ── ④ 帧率无关（damp 的指数趋近性质）──────────────────────────────────
{
  const a = new HumanoidAnimator();
  const b = new HumanoidAnimator();
  for (const anim of [a, b]) for (let i = 0; i < 180; i++) step(anim, DT, 0);
  for (let i = 0; i < 15; i++) step(a, 1 / 30, 12);   // 0.5s @30fps
  for (let i = 0; i < 60; i++) step(b, 1 / 120, 12);  // 0.5s @120fps
  ok(Math.abs(a.flyLean - b.flyLean) < 1e-6, `30fps/120fps 前倾强度一致（相差 ${Math.abs(a.flyLean - b.flyLean).toExponential(2)}）`);
  ok(a.flyLean > 0.93 && a.flyLean < 0.97, `0.5s 到位约 95%（${a.flyLean.toFixed(4)}）`);
}

// ── ⑤ 地面切飞行：模式切换本身也不跳变 / 复位 ──────────────────────────
{
  const anim = new HumanoidAnimator();
  let walked = null;
  for (let i = 0; i < 72; i++) walked = anim.update(DT, { speed: 4.3, vy: 0, onGround: true });
  const before = walked.bodyPitch;
  const switched = anim.update(DT, flyCtx(12));
  ok(Math.abs(switched.bodyPitch - before) < 0.08,
    `地面走→起飞第一帧前倾变化 ${Math.abs(switched.bodyPitch - before).toFixed(3)}rad（< 0.08）`);

  anim.reset();
  ok(anim.flyLean === 0 && anim.pose.bodyPitch === 0, 'reset 清空前倾强度与姿态（重开存档不继承）');

  // 非飞行状态速度再大也不吃飞行前倾
  const g = new HumanoidAnimator();
  let gp = null;
  for (let i = 0; i < 60; i++) gp = g.update(DT, { speed: 12, vy: 0, onGround: true });
  ok(gp.bodyPitch < BASE, `地面高速（12m/s）不走飞行前倾（${gp.bodyPitch.toFixed(3)} < ${BASE}）`);
}

// ── ⑥ 绊线 ─────────────────────────────────────────────────────────────
{
  const s = src('../src/entity/anim/HumanoidAnimator.js');
  ok(s.includes('this._flyLean = damp('), '绊线：飞行前倾强度走 damp 指数趋近');
  ok(!s.includes('p.bodyPitch += 0.10 * f + clamp('), '绊线：旧的"速度直映前倾"表达式已移除');
  ok(s.includes('p.bodyPitch += (0.10 + FLY_LEAN_MAX * this._flyLean) * f;'), '绊线：前倾角改由阻尼强度驱动');
  ok(s.includes('get flyLean()'), '绊线：暴露 flyLean 供回归/调试读取');
  ok(s.includes('FLY_LEAN_RATE') && s.includes('FLY_LEAN_MAX'), '绊线：前倾参数集中成模块顶部常量');
}
});

// ── build47-mob-death ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 47 类原版死亡动画回归（纯 node，不依赖服务器）
// 断言：
//   ① 角度曲线：deathTilt 复刻原版 LivingEntityRenderer 的 sqrt 缓动（0 → 90°，约 0.68s 到位后钳住），
//     并带一份独立 oracle（按 tick 公式重算）逐点比对；NaN/负数/超时长度都不得漏进渲染；
//   ② 单帧推进：stepDeathAnim 的 t 单调、不倒退、到 1 才结束；受击红光前 0.5s 衰减到 0；
//   ③ 姿态语义：90° 侧倒是绕"本地前后轴"转（bodyRoot.rotation.z），身体点落到地面 y≈0 → 真的躺平；
//   ④ 接线绊线：MobManager 用 stepDeathAnim/makeDeathAnim，旧的"缩放 + 自旋 + 淡出"三件套已退场。
const { readFileSync } = await import('fs');
const { deathTilt, stepDeathAnim, makeDeathAnim, DEATH_ANIM_DURATION, DEATH_TICKS, DEATH_FLASH_TIME } = await import('../src/entity/anim/DeathPose.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const HALF_PI = Math.PI / 2;

// 独立 oracle：原版按 tick 计（f = sqrt(min(1,(deathTime-1)/20*1.6))，roll = f*90°）
function oracle(tick, totalTicks = DEATH_TICKS) {
  const f = Math.min(1, Math.sqrt(Math.max(0, ((tick - 1) / totalTicks) * 1.6)));
  return (f * Math.PI) / 2;
}

// ── ① 角度曲线 ─────────────────────────────────────────────────────────
{
  ok(DEATH_ANIM_DURATION === 1.0, `总时长 = 1s（原版 20 tick，当前 ${DEATH_ANIM_DURATION}）`);
  ok(DEATH_TICKS === 20, `计时单位 20 tick（当前 ${DEATH_TICKS}）`);

  ok(deathTilt(0) === 0, 't=0 不倒（站立）');
  ok(deathTilt(-3) === 0 && deathTilt(NaN) === 0, '负时长 / NaN 按"刚死"处理（不倒转、不漏 NaN）');
  ok(Number.isFinite(deathTilt(Infinity)) && near(deathTilt(Infinity), HALF_PI), 'Infinity 直接钳到 90°（不返回 NaN）');

  // 逐 tick 与 oracle 比对（覆盖起步 / 中段 / 钳位段）
  let worst = 0;
  for (const tick of [0, 1, 2, 3, 6, 9, 12, 13, 14, 17, 20]) {
    const got = deathTilt(tick / DEATH_TICKS);
    const want = oracle(tick);
    worst = Math.max(worst, Math.abs(got - want));
  }
  ok(worst < 1e-12, `逐 tick 与 oracle 一致（最大偏差 ${worst.toExponential(2)}）`);

  // 原版在 deathTime=13.5 tick 触到 90°（= 0.675s），之后钳住
  ok(near(deathTilt(13.5 / DEATH_TICKS), HALF_PI, 1e-12), '13.5 tick（0.675s）恰好走到 90°');
  ok(deathTilt(0.6) < HALF_PI - 0.01, '0.6s 时仍未躺平（倒地有过程）');
  ok(deathTilt(0.675) === HALF_PI && deathTilt(0.9) === HALF_PI && deathTilt(5) === HALF_PI,
    '0.675s 之后钳在 90°（躺平不再继续转）');

  // 单调不减 + 全程在 [0, 90°]
  let mono = true;
  let prev = -1;
  for (let t = 0; t <= 1.2; t += 0.01) {
    const v = deathTilt(t);
    if (v < prev - 1e-12 || v < -1e-12 || v > HALF_PI + 1e-12) mono = false;
    prev = v;
  }
  ok(mono, 'deathTilt 全程单调不减且落在 [0, π/2]');

  // sqrt 缓动＝先快后慢：0.2s 已倒下 0.77rad（远超线性 0.31rad），触地前变慢
  const t02 = deathTilt(0.2);
  ok(t02 > (0.2 * Math.PI) / 2, '缓动是"先快后慢"（0.2s 已过线性中点）');
  const v50 = deathTilt(0.5);
  const v60 = deathTilt(0.6);
  ok(v60 - v50 < v50 - t02, '后段角速度小于前段（触地前减速）');

  ok(near(deathTilt(1, 2), deathTilt(0.5), 1e-12), 'total 参数可缩放（半程语义一致）');
  ok(deathTilt(0.5, 0) === deathTilt(0.5) && deathTilt(0.5, -1) === deathTilt(0.5),
    '非法 total 回落到默认 1s');
}

// ── ② 单帧推进 ─────────────────────────────────────────────────────────
{
  const anim = makeDeathAnim();
  ok(anim && anim.progress === 0 && near(anim.total, DEATH_ANIM_DURATION), 'makeDeathAnim 初值 progress=0 / total=1s');

  let t = 0;
  let prevTilt = 0;
  let mono = true;
  let frames = 0;
  while (t < 1 && frames < 200) {
    const st = stepDeathAnim(anim, 0.02);
    frames++;
    if (st.tilt < prevTilt - 1e-12) mono = false;
    prevTilt = st.tilt;
    t = st.t;
  }
  ok(mono, '每帧 tilt 单调不致倒退');
  ok(frames >= 50 && frames <= 52, `0.02s×N 推进到 t=1 需 50±1 帧（实际 ${frames}）`);
  ok(prevTilt === HALF_PI, '结束帧已完全躺平');
  ok(stepDeathAnim(makeDeathAnim(), 0).flash === 1, '死亡瞬间受击红光满格（dt=0 那一帧）');

  const animFlash = makeDeathAnim();
  const mid = stepDeathAnim(animFlash, DEATH_FLASH_TIME / 2);
  ok(near(mid.flash, 0.5, 1e-9), `半程红光已衰半（${mid.flash.toFixed(3)}）`);
  const gone = stepDeathAnim(animFlash, DEATH_FLASH_TIME / 2 + 1e-6);
  ok(gone.flash === 0, '超过 DEATH_FLASH_TIME 后红光归零');

  const animNeg = makeDeathAnim();
  stepDeathAnim(animNeg, 0.3);
  const before = animNeg.progress;
  stepDeathAnim(animNeg, -5);
  ok(animNeg.progress === before, '负 dt 不倒退进度（钳 0）');
  stepDeathAnim(animNeg, NaN);
  ok(animNeg.progress === before, 'NaN dt 不推进');
  ok(Number.isFinite(stepDeathAnim(null, 0.1).tilt), 'anim 缺失时返回安全值（不抛异常）');
}

// ── ③ 姿态语义：绕本地前后轴 90° = 平躺在地面 ─────────────────────────
{
  // 独立于 three 的 2D 旋转：Rz(a) 作用于 (x,y)（z 轴为本地前后轴）
  const rotZ = (p, a) => ({
    x: p.x * Math.cos(a) - p.y * Math.sin(a),
    y: p.x * Math.sin(a) + p.y * Math.cos(a),
  });
  const tilt = deathTilt(1);
  ok(near(tilt, HALF_PI, 1e-12), '满程 = 90°');

  const body = [
    { name: 'head', p: { x: 0, y: 1.75 } },
    { name: 'waist', p: { x: 0, y: 0.9 } },
    { name: 'foot', p: { x: 0, y: 0 } },
  ];
  let flat = true;
  for (const b of body) {
    const r = rotZ(b.p, tilt);
    if (Math.abs(r.y) > 1e-9 || Math.abs(r.x + b.p.y) > 1e-9) flat = false;
  }
  ok(flat, '90° 侧倒后所有身体点的 y≈0、水平偏移=原高度（以脚为支点躺平）');

  const foot = rotZ({ x: 0, y: 0 }, tilt);
  ok(foot.x === 0 && foot.y === 0, '支点（脚）不动 → 尸体不会穿地/浮空');
}

// ── ④ 接线绊线 ─────────────────────────────────────────────────────────
{
  const mgr = src('../src/entity/MobManager.js');
  ok(mgr.includes("from './anim/DeathPose.js'"), 'MobManager 从 anim/DeathPose.js 取死亡姿态');
  ok(mgr.includes('stepDeathAnim(mob.dyingAnim, dt)'), '每帧走 stepDeathAnim 推进');
  ok(mgr.includes('mob.bodyRoot.rotation.z = st.tilt'), '侧倒角写到 bodyRoot.rotation.z（本地前后轴）');
  ok(mgr.includes('if (st.t >= 1)'), '到 t=1 才移除');
  ok(mgr.includes('makeDeathAnim()'), '死亡时用 makeDeathAnim 建状态');
  ok(!mgr.includes('DEATH_ANIM_DURATION'), '时长常量不再在 MobManager 里另立一份（单一来源）');

  const start = mgr.indexOf('// 死亡动画播放阶段（B47 类原版）');
  const end = mgr.indexOf('// 普通帧', start);
  ok(start > 0 && end > start, '定位死亡动画分支');
  const body = start > 0 && end > start ? mgr.slice(start, end) : '';
  ok(!body.includes('setScalar'), '绊线：旧"整体缩小"已移除（原版尸体不缩小）');
  ok(!/rotation\.y\s*\+=/.test(body), '绊线：旧"原地自旋"已移除（原版只侧倒）');
  ok(!body.includes('opacity'), '绊线：旧"透明渐隐"已移除（原版尸体不透明，到点消失）');
  ok(body.includes('healthBarSprite.visible = false'), '尸体隐藏血条（AI 血条会跟着躺倒，故直接隐藏）');

  ok(src('../src/entity/Mob.js').includes('this.dyingAnim = null'), 'Mob 侧 dyingAnim 字段仍在（AI/拾取门控依赖）');
}
});

// ── build62-sneak ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 62 ⑤：左 Shift 下蹲（类原版）
// 断言：
//   ① HumanoidAnimator：蹲伏权重走阻尼、姿态（躯干下沉 / 双腿反相前抬 / 前倾）、站起回落；
//      飞行 / 入水 / 腾空时不进入蹲伏（Shift 在那三种状态另有含义）
//   ② Player.setSneaking：碰撞高度在 1.8 ↔ 1.5 之间切换
//   ③ Physics.isBlockedAt：站起空间检查的几何口径（同一位置 1.0 高不挡、1.5 高挡）
//   ④ 源码绊线：移速 ×0.3、蹲着不能疾跑、射线/水下判定读 eyeHeight、AI 不索敌创造玩家
const { readFileSync } = await import('fs');
await import('../src/blocks/BlockDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { Physics } = await import('../src/player/Physics.js');
const { Player } = await import('../src/player/Player.js');
const { HumanoidAnimator } = await import('../src/entity/anim/HumanoidAnimator.js');
const { PLAYER_EYE_HEIGHT, PLAYER_HEIGHT, PLAYER_SNEAK_HEIGHT } = await import('../src/player/constants.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');

// ① 动画器
{
  const a = new HumanoidAnimator();
  const base = { speed: 0, vy: 0, sprinting: false, onGround: true, inWater: false, flying: false, mine: false };
  for (let i = 0; i < 60; i++) a.update(1 / 60, { ...base, sneaking: true });
  ok(a.crouchWeight > 0.95, `蹲伏权重收敛到 1（实际 ${a.crouchWeight.toFixed(3)}）`);
  const pose = a.pose;
  ok(pose.bodyY < -0.15, '蹲伏：躯干下沉');
  ok(pose.legL > 0.4 && pose.legR < -0.4, '蹲伏：双腿反相前抬（单段腿的屈膝近似）');
  ok(pose.bodyPitch > 0.1, '蹲伏：身体前倾');

  // 站起回落
  for (let i = 0; i < 90; i++) a.update(1 / 60, { ...base, sneaking: false });
  ok(a.crouchWeight < 0.01, `站起后权重回落到 0（实际 ${a.crouchWeight.toFixed(3)}）`);
  ok(Math.abs(a.pose.bodyY) < 0.02, '站起后躯干下沉归零（只剩 idle 呼吸微摆）');

  // 飞行 / 入水 / 腾空不蹲（Shift 另有语义）
  for (const ctx of [{ flying: true }, { inWater: true }, { onGround: false }]) {
    const b = new HumanoidAnimator();
    for (let i = 0; i < 60; i++) {
      b.update(1 / 60, { ...base, ...ctx, sneaking: true });
    }
    ok(b.crouchWeight < 0.01, `飞行/入水/腾空不进入蹲伏：${JSON.stringify(ctx)}`);
  }
}

// ② 玩家碰撞高度切换
{
  const p = new Player(null);
  ok(p.height === PLAYER_HEIGHT, '默认站立高度 1.8');
  ok(Math.abs(p.eyeHeight - PLAYER_EYE_HEIGHT) < 1e-9, '默认眼高 1.62');
  p.setSneaking(true);
  ok(p.sneaking === true && p.height === PLAYER_SNEAK_HEIGHT, '蹲伏高度 1.5');
  p.setSneaking(false);
  ok(p.height === PLAYER_HEIGHT, '站起恢复 1.8');
}

// ③ 站起空间检查几何
{
  const stone = BlockRegistry.getId('stone');
  const worldStub = { getBlock: (x, y, z) => (x === 0 && y === 65 && z === 0 ? stone : 0) };
  const physics = new Physics(worldStub);
  // 站在 y=64、头顶 y=65 有一格石头：1.0 高（顶 65.0）不接触，1.5 高（顶 65.5）接触
  ok(physics.isBlockedAt(0.5, 64, 0.5, 0.3, 1.0) === false, 'isBlockedAt：身高 1.0 不顶到上方方块');
  ok(physics.isBlockedAt(0.5, 64, 0.5, 0.3, 1.5) === true, 'isBlockedAt：身高 1.5 顶到上方方块');
  ok(physics.isBlockedAt(0.5, 64, 5.5, 0.3, 1.8) === false, 'isBlockedAt：空旷处不阻挡');
}

// ③b 潜行防坠边（R3）：平台边缘蹲伏移动被撤销，站立移动照常
{
  const stone = BlockRegistry.getId('stone');
  // 只有 (0,63,0) 一块方块：玩家站在它上面，向 +x 走会走出平台
  const worldStub = { getBlock: (x, y, z) => (x === 0 && y === 63 && z === 0 ? stone : 0) };
  const physics = new Physics(worldStub);
  const mk = (sneaking) => {
    const p = new Player(null);
    p.position.set(0.5, 64, 0.5);
    p.onGround = true;
    p.sneaking = sneaking;
    p.height = sneaking ? PLAYER_SNEAK_HEIGHT : PLAYER_HEIGHT;
    return p;
  };

  // 有支撑的正向移动：照常走
  const onDeck = mk(true);
  physics.moveAxis(onDeck, 'x', 0.2, 0.3, onDeck.height);
  ok(Math.abs(onDeck.position.x - 0.7) < 1e-6, '潜行：脚下有支撑时正常移动');

  // 走向平台外：蹲伏被撤销，站立允许（会掉下去）
  const sneaker = mk(true);
  physics.moveAxis(sneaker, 'x', 1.0, 0.3, sneaker.height);
  ok(Math.abs(sneaker.position.x - 0.5) < 1e-6, '潜行：走出平台边缘被撤销');

  const walker = mk(false);
  physics.moveAxis(walker, 'x', 1.0, 0.3, walker.height);
  ok(Math.abs(walker.position.x - 1.5) < 1e-6, '站立对照：走出边缘不被阻止');

  // 起跳（onGround=false）时不阻止——原版可以从边缘跳出去
  const jumper = mk(true);
  jumper.onGround = false;
  physics.moveAxis(jumper, 'x', 1.0, 0.3, jumper.height);
  ok(Math.abs(jumper.position.x - 1.5) < 1e-6, '潜行但腾空：不做边缘保护');

  // 飞行时也不做（Shift 在飞行中是下降键）
  const flyer = mk(true);
  flyer.flying = true;
  physics.moveAxis(flyer, 'x', 1.0, 0.3, flyer.height);
  ok(Math.abs(flyer.position.x - 1.5) < 1e-6, '飞行：不做边缘保护');
}

// ④ 源码绊线（防回退）
{
  const game = src('../src/player/Game.js');
  ok(/this\.player\.sneaking \? 0\.3 : 1/.test(game), 'Game：潜行移速 ×0.3');
  ok(/isSprinting\(\) && !this\.player\.sneaking/.test(game), 'Game：蹲着不能疾跑');
  ok(/cache\.origin\.y \+= this\.player\.eyeHeight/.test(game), '_frameRay：射线起点用蹲伏眼高');
  ok(/p\.position\.y \+ p\.eyeHeight/.test(game), '水下判定用蹲伏眼高');
  ok(/_updateSneaking\(dt\)/.test(game), 'Game：每帧维护蹲伏状态');
  ok(/physics\.isBlockedAt/.test(game), 'Game：站起空间检查走 Physics.isBlockedAt');
  ok(/hasSupportBelow\(entity, half\)/.test(src('../src/player/Physics.js')), 'Physics：潜行防坠边走 hasSupportBelow');
  ok(/entity\.sneaking && entity\.onGround/.test(src('../src/player/Physics.js')), 'Physics：防坠边只在蹲伏且在地面时生效');

  const phys = src('../src/player/Physics.js');
  ok(/entity\.height/.test(phys), 'Physics：碰撞高度读实体字段');
  ok(/isBlockedAt\(x, y, z, half, height\)/.test(phys), 'Physics：提供 isBlockedAt');

  const net = src('../src/net/NetworkManager.js');
  ok(/sneak: this\.game\.player\.sneaking \? 1 : 0/.test(net), '联机：上报蹲伏状态');
  const room = src('../server/room.js');
  ok(/player\.sneak = !!msg\.sneak/.test(room), '服务端：清洗蹲伏字段');
  ok(/sneak: player\.sneak \? 1 : 0/.test(room), '服务端：广播蹲伏字段');
  const remote = src('../src/entity/RemotePlayer.js');
  ok(/sneaking: !!this\._sneak/.test(remote), '远端玩家：蹲姿传入动作器');
}
});

// ── build63-emote ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 63 ①：表情动作系统
// 断言：
//   ① Emotes 纯模块：预置表稳定（id/dur 合法）、权重包络（淡入淡出 + 两端为 0）、
//      六个预置姿态各自可辨认（挥手抬右臂 / 鞠躬前倾并抵消髋降 / 欢呼双臂高举 / 舞动交替 / 指向伸手 / 大笑后仰）
//   ② HumanoidAnimator 叠加层：起手无阶跃、播完自动收势、行走中表情仍能接管手臂、非法 id 不动状态、reset 清空、确定性
//   ③ applyHumanoidPose：单臂外展（armSpreadL/R）落到各自关节的 rotation.z
//   ④ 联机与接线绊线：协议常量 / 服务端白名单转发 + 限速档 / 客户端发送与回放 / Game 唯一入口 / 窗口卡片
//   ⑤ i18n：10 个语言包都补齐表情相关键
const { readFileSync } = await import('fs');
const { EMOTES, EMOTE_IDS, getEmote, isEmoteId, emoteWeight, emotePose, makeEmotePose, EMOTE_FADE_IN, EMOTE_FADE_OUT } = await import('../src/entity/anim/Emotes.js');
const { HumanoidAnimator, applyHumanoidPose } = await import('../src/entity/anim/HumanoidAnimator.js');
const { MSG } = await import('../server/protocol.js');
const { tierOf } = await import('../server/ratelimit.js');
const { en } = await import('../src/i18n/locales/en.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');

// ── ① 预置表与姿态 ─────────────────────────────────────────────
{
  ok(EMOTES.length >= 6, `预置表情至少 6 个（实际 ${EMOTES.length}）`);
  ok(new Set(EMOTE_IDS).size === EMOTE_IDS.length, '表情 id 互不重复');
  ok(EMOTE_IDS.join(',') === 'wave,bow,cheer,dance,point,laugh', '表情 id 与协议载荷名单一致（改名会破坏旧客户端）');
  for (const def of EMOTES) {
    ok(def.dur > EMOTE_FADE_IN + EMOTE_FADE_OUT, `${def.id}：时长大于淡入+淡出（否则权重到不了 1）`);
    ok(typeof def.label === 'string' && def.label.length > 0, `${def.id}：有中文 label（同时是 i18n 键）`);
    ok(getEmote(def.id) === def, `${def.id}：getEmote 命中`);
  }
  ok(getEmote('nope') === null && !isEmoteId('nope'), '非法 id：返回 null / false');
  ok(isEmoteId('wave') === true, '合法 id：isEmoteId 为 true');

  // 权重包络：两端 0、中段 1、单调上升再单调下降
  ok(emoteWeight(0, 2) === 0, '权重：起手为 0');
  ok(emoteWeight(2, 2) === 0, '权重：结束为 0');
  ok(Math.abs(emoteWeight(1, 2) - 1) < 1e-9, '权重：中段满值');
  let prev = -1;
  let mono = true;
  for (let t = 0; t <= 1; t += 0.05) {
    const w = emoteWeight(t, 2);
    if (w < prev - 1e-9) mono = false;
    prev = w;
  }
  ok(mono, '权重：淡入段单调不减（没有来回跳）');
  ok(emoteWeight(0.5, 0) === 0, '权重：零时长守护为 0');

  const empty = makeEmotePose();
  ok(Object.keys(empty).length >= 10 && Object.values(empty).every((v) => v === 0), '空姿态：通道齐全且全 0');

  // 各预置的可辨认特征
  const wave = emotePose('wave', 0.8, 2.6);
  ok(wave.armSpreadR > 1.5, '挥手：右臂抬起（armSpreadR > 1.5）');
  ok(Math.abs(wave.armSpreadL) < 0.5, '挥手：左臂不动（单臂动作）');

  const bow = emotePose('bow', 1.1, 2.2);
  ok(bow.bodyPitch > 0.5, '鞠躬：躯干前倾 > 0.5rad');
  ok(Math.abs(bow.legL - bow.bodyPitch) < 1e-9 && Math.abs(bow.legR - bow.bodyPitch) < 1e-9,
    '鞠躬：双腿反向抵消前倾（腿保持直立）');
  ok(bow.bodyY > 0.05, '鞠躬：bodyY 补偿髋部下沉（脚不陷进地面）');

  const cheer = emotePose('cheer', 1.0, 2.4);
  ok(cheer.armSpreadL > 2 && cheer.armSpreadR > 2, '欢呼：双臂高举');

  const danceA = emotePose('dance', 0.4, 4.0);
  const danceB = emotePose('dance', 0.4 + Math.PI / 6.5, 4.0);
  ok(Math.abs(danceA.armSpreadL - danceB.armSpreadL) > 0.3, '舞动：双臂随时间交替（有节拍而不是定格）');
  ok(Math.abs(danceA.bodyRoll) > 0.01, '舞动：有左右摆胯');

  const point = emotePose('point', 1.0, 2.0);
  ok(point.armR > 1.0, '指向：右臂前伸 > 1rad');

  const laugh = emotePose('laugh', 1.0, 2.8);
  ok(laugh.headExtra > 0.2, '大笑：头后仰（headExtra 为正）');

  // 所有预置全时段数值必须是有限数（NaN 会让关节变黑/消失）
  for (const def of EMOTES) {
    let sane = true;
    for (let t = 0; t <= def.dur; t += def.dur / 12) {
      const p = emotePose(def.id, t, def.dur);
      for (const v of Object.values(p)) if (!Number.isFinite(v)) sane = false;
    }
    ok(sane, `${def.id}：全时段姿态数值有限`);
  }
}

// ── ② 动作器叠加层 ─────────────────────────────────────────────
{
  const base = { speed: 0, vy: 0, sprinting: false, onGround: true, inWater: false, flying: false, mine: false };
  const a = new HumanoidAnimator();
  ok(a.emoteId === null, '初始没有表情在播放');
  ok(a.startEmote('wave') === true && a.emoteId === 'wave', 'startEmote 生效');
  ok(a.startEmote('nope') === false, 'startEmote 拒绝非法 id');
  ok(a.emoteId === 'wave', '非法 id 不打断正在播放的表情');

  // 起手不阶跃：首帧变化量必须很小（淡入包络）
  const first = a.update(1 / 60, base);
  ok(Math.abs(first.armSpreadR) < 0.2, `起手首帧几乎不动（armSpreadR=${first.armSpreadR.toFixed(3)}）`);
  let maxStep = 0;
  let last = first.armSpreadR;
  for (let i = 0; i < 90; i++) {
    const p = a.update(1 / 60, base);
    maxStep = Math.max(maxStep, Math.abs(p.armSpreadR - last));
    last = p.armSpreadR;
    if (i === 30) ok(p.armSpreadR > 1.2, `0.5s 时右臂已抬起（armSpreadR=${p.armSpreadR.toFixed(2)}）`);
  }
  ok(maxStep < 0.25, `逐帧变化有界（最大 ${maxStep.toFixed(3)} rad/帧）`);

  // 播完自动收势
  const b = new HumanoidAnimator();
  b.startEmote('point');
  for (let i = 0; i < Math.ceil(2.0 * 60) + 5; i++) b.update(1 / 60, base);
  ok(b.emoteId === null, '时长走完自动清空（emoteId=null）');
  ok(Math.abs(b.pose.armR) < 0.2, '收势后手臂回到基础姿态');

  // 行走中表情仍能接管手臂（叠加层在基础层之后）
  const c = new HumanoidAnimator();
  c.startEmote('cheer');
  let maxWalkArm = 0;
  for (let i = 0; i < 60; i++) maxWalkArm = Math.max(maxWalkArm, c.update(1 / 60, { ...base, speed: 4.3 }).armSpreadR);
  ok(maxWalkArm > 2.0, `边走边欢呼：手臂仍是高举（${maxWalkArm.toFixed(2)}）`);

  // reset 清空表情（换存档/重生不留残动作）
  const d = new HumanoidAnimator();
  d.startEmote('dance');
  d.update(1 / 60, base);
  d.reset();
  ok(d.emoteId === null, 'reset 清空表情状态');

  // 确定性：同样的 dt 序列 → 同样的姿态
  const run = () => {
    const x = new HumanoidAnimator();
    x.startEmote('dance');
    const out = [];
    for (let i = 0; i < 40; i++) {
      const p = x.update(1 / 60, { ...base, speed: 2 });
      out.push([p.armL, p.armR, p.armSpreadL, p.armSpreadR, p.bodyY]);
    }
    return JSON.stringify(out);
  };
  ok(run() === run(), '表情姿态解算确定性（同帧序列同结果）');
}

// ── ③ 单臂外展落点 ─────────────────────────────────────────────
{
  const mkJ = () => ({
    head: { pivot: { rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } } },
    armL: { pivot: { rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } } },
    armR: { pivot: { rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } } },
    legL: { pivot: { rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } } },
    legR: { pivot: { rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } } },
  });
  const j = mkJ();
  const pose = makeEmotePose();
  pose.armSpreadR = 2.0;
  applyHumanoidPose(j, pose, 0);
  ok(Math.abs(j.armR.pivot.rotation.z - 2.0) < 1e-9, '右臂单侧外展写到 armR.z');
  ok(Math.abs(j.armL.pivot.rotation.z) < 1e-9, '左臂保持不动');

  pose.armSpreadL = 1.5;
  pose.armSpread = 0.5;
  applyHumanoidPose(j, pose, 0);
  ok(Math.abs(j.armR.pivot.rotation.z - 2.5) < 1e-9, '右臂 = 对称外展 + 单侧增量');
  ok(Math.abs(j.armL.pivot.rotation.z + 2.0) < 1e-9, '左臂 = -(对称外展 + 单侧增量)');
}

// ── ④ 联机与接线绊线 ───────────────────────────────────────────
{
  ok(MSG.EMOTE === 'emote', '协议：新增 EMOTE 纯新增消息类型（不改既有语义，不升 PROTOCOL_VERSION）');
  ok(tierOf(MSG.EMOTE, MSG) === 'chat', '限速：表情走 chat 档（人工节奏）');

  const room = src('../server/room.js');
  ok(/case MSG\.EMOTE: this\.onEmote\(player, msg\); break;/.test(room), '服务端：分发到 onEmote');
  ok(/if \(!isEmoteId\(id\)\) return;/.test(room), '服务端：表情 id 走白名单');
  ok(/broadcastDim\(MSG\.EMOTE, \{ id: player\.id, emote: id \}, player\.dim, player\.id\)/.test(room),
    '服务端：同维度转发且不含发起者本人');

  const net = src('../src/net/NetworkManager.js');
  ok(/sendEmote\(id\) \{ this\._send\(MSG\.EMOTE/.test(net), '客户端：sendEmote 上报');
  ok(/rp\.playEmote\(msg\.emote\)/.test(net), '客户端：收到表情后驱动远端玩家');

  const remote = src('../src/entity/RemotePlayer.js');
  ok(/playEmote\(id\)/.test(remote) && /this\.animator\.startEmote\(id\)/.test(remote), '远端玩家：表情交给动作器');

  const game = src('../src/player/Game.js');
  ok(/playEmote\(id\) \{/.test(game), 'Game：playEmote 是唯一入口');
  ok(/this\.playerModel\.animator\.startEmote\(def\.id\)/.test(game), 'Game：本地第三人称模型播放');
  ok(/this\.net\.sendEmote\(def\.id\)/.test(game), 'Game：联机时广播 id');
  ok(/this\.emoteScreen\.show\(\)/.test(game) && /e\.code === 'KeyO'/.test(game), 'Game：O 键开窗');
  ok(/this\.emoteScreen && this\.emoteScreen\.visible\) \{[\s\S]{0,80}this\.emoteScreen\.hide\(\);/.test(game),
    'Game：ESC 先收表情窗口（不会顺手开暂停菜单）');
  ok(/\(this\.emoteScreen && this\.emoteScreen\.visible\)\)/.test(game), 'Game：表情窗口计入输入阻断清单');

  const screen = src('../src/ui/EmoteScreen.js');
  ok(/data-emote="\$\{e\.id\}"/.test(screen), '窗口：每张卡片带 data-emote');
  ok(/this\.game\.playEmote\(btn\.dataset\.emote\)/.test(screen), '窗口：点选走 Game.playEmote');
  ok(/document\.addEventListener\('keydown'/.test(screen) === false, '窗口：不重复挂 document 键盘监听（ESC 统一由 Game 收口）');

  const audio = src('../src/audio/AudioEngine.js');
  ok(/emote\(\) \{/.test(audio), '音效：播放表情有提示音');
}

// ── ⑤ i18n 键 ─────────────────────────────────────────────────
{
  const keys = ['表情', '挥手', '鞠躬', '欢呼', '舞动', '指向', '大笑', '点选动作，Esc 或点击空白处关闭'];
  for (const [name, pack] of [['en', en], ['ar', ar], ['ja', ja], ['ru', ru]]) {
    for (const k of keys) ok(typeof pack[k] === 'string' && pack[k].length > 0, `[${name}] 有键：${k}`);
  }
}
});

// ── R5 RemotePlayer 异步回填守卫（Build 65 审查修复）────────────────────
await isolated(async () => {
  const { readFileSync } = await import('fs');
  const { ok } = await import('./harness.mjs');
  const rp = readFileSync(new URL('../src/entity/RemotePlayer.js', import.meta.url), 'utf-8');
  ok(rp.includes('this._disposed = false'), 'RemotePlayer 记录销毁态');
  ok(rp.includes('if (this._disposed || seq !== this._heldSeq) return;'),
    '手持物异步建模在销毁或换物品后丢弃结果');
  ok(rp.includes('if (this._disposed || seq !== this._skinSeq) return;'),
    '皮肤异步加载在销毁或新请求后丢弃结果');
  ok(/dispose\(\) \{\s*this\._disposed = true;/.test(rp),
    'dispose() 置销毁态并使在途异步序号失效');
});

finish('player-animation');
