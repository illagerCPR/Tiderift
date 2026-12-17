// RemotePlayer.js -- 远端玩家实体：方块人模型 + 位置插值 + 昵称标签
// 阶段 3：昵称按玩家 id 着色；阶段 4：插值优化（关节模型 + 行走动画 + 头部俯仰 + 远距瞬移快照）
// 阶段 5：时间戳对齐插值——缓冲服务器带 ts 的状态样本，按"渲染时刻=本地时间+时钟偏移-延迟"线性插值，消除指数平滑的拖影
// 阶段 6：手持物品外观同步（右臂挂 sprite 渲染当前手持物）+ 插值延迟自适应（按缓冲头余量动态调延迟）
import * as THREE from 'three';
import { playerColorHue, playerColorCss } from '../net/playerColor.js';
import { targetInterpDelay } from '../net/netStats.js';
import { SVGTextures } from '../render/SVGTextures.js';
import { buildHeldItemTemplate, cloneForEntity, disposeForEntity } from '../render/HeldItemMesh.js';
import { RemoteHotbarSprite } from '../render/RemoteHotbarSprite.js';
import { applySkinToRig, loadImageFromURL, normalizeSkin } from './PlayerSkin.js';
import { applyEntityLight } from '../render/entityLight.js';
import { createEntityMaterial, setEntityFlash } from '../render/light/EntityMaterial.js';
import { HumanoidAnimator, applyHumanoidPose, applyBodyOffset } from './anim/HumanoidAnimator.js';

const HURT_FLASH_COLOR = new THREE.Color(0.8, 0.05, 0.05); // 远端玩家受击红光（B59 R2 闪光通道）

// 简化方块人部件（局部坐标原点在脚 y=0，单位：格；1px = 1/16 格）
// Build 21 M1：尺寸对齐原版（head 8³ / body 8×12×4 / arm 4×12×4 / leg 4×12×4 px），
// 关节 pivot 对齐原版（肩点/髋点比部件顶低 2px）；布局常量导出供 LocalPlayerModel 复用。
// slim（Alex 3px 臂）差异仅在双臂宽度，skin 应用时按 model 处理。
export function buildParts(model = 'classic') {
  const armW = model === 'slim' ? 3 / 16 : 4 / 16;
  const armIn = 0.25; // 臂内缘贴 body 侧（body 半宽 0.25），classic/slim 相同
  return [
    { box: [-0.25, 1.5, -0.25, 0.25, 2.0, 0.25], role: 'head', pivot: [0, 1.5, 0] },
    { box: [-0.25, 0.75, -0.125, 0.25, 1.5, 0.125], role: 'body' },
    { box: [armIn, 0.75, -0.125, armIn + armW, 1.5, 0.125], role: 'armR', pivot: [armIn + armW / 2, 1.375, 0] },
    { box: [-armIn - armW, 0.75, -0.125, -armIn, 1.5, 0.125], role: 'armL', pivot: [-armIn - armW / 2, 1.375, 0] },
    { box: [0, 0, -0.125, 0.25, 0.75, 0.125], role: 'legR', pivot: [0.125, 0.75, 0] },
    { box: [-0.25, 0, -0.125, 0, 0.75, 0.125], role: 'legL', pivot: [-0.125, 0.75, 0] },
  ];
}
export const PARTS = buildParts('classic');

// 远距瞬移阈值：插值目标距当前渲染位置超过该值视为传送，直接快照并丢弃旧样本
const SNAP_DIST = 4;

// 由玩家 id 派生稳定颜色（与聊天/昵称共用同一套色板，区分不同玩家）
function playerColor(id) {
  return new THREE.Color().setHSL(playerColorHue(id) / 360, 0.6, 0.45);
}

export class RemotePlayer {
  constructor(scene, id, name, pos, game = null) {
    this.id = id;
    this.name = name;
    this.game = game;         // 阶段6：用于取物品/方块 SVG 图渲染手持物
    this.dead = false;
    this.hitFlash = 0;
    const color = playerColor(id);

    this.group = new THREE.Group();
    // B44：躯干中间节点——bob（上下浮动）、前倾、侧倾作用在它上面，世界位姿仍由 group 管
    this.bodyRoot = new THREE.Group();
    this.group.add(this.bodyRoot);
    this.parts = [];     // 普通 mesh 列表（渲染 / 受击红光）
    this.joints = {};    // role -> { pivot: Group, mesh: Mesh }
    this.partsByName = {}; // Build 21：全部件索引（body 无 pivot 不入 joints，皮肤双层需要）
    for (const def of PARTS) {
      const [minX, minY, minZ, maxX, maxY, maxZ] = def.box;
      const geo = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ);
      let c;
      if (def.role === 'head') c = 0xe0b080;
      else if (def.role === 'body') c = color;
      else if (def.role === 'leg') c = color.clone().multiplyScalar(0.75);
      else c = color.clone();
      const mat = createEntityMaterial({ color: c }); // B59 R2：统一实体材质
      const mesh = new THREE.Mesh(geo, mat);

      if (def.pivot) {
        // 关节部件：mesh 相对 pivot 放置（原点在脚），旋转 pivot 实现肢体摆动
        const pivot = new THREE.Group();
        pivot.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
        mesh.position.set((minX + maxX) / 2 - def.pivot[0], (minY + maxY) / 2 - def.pivot[1], (minZ + maxZ) / 2 - def.pivot[2]);
        pivot.add(mesh);
        this.bodyRoot.add(pivot);
        this.joints[def.role] = { pivot, mesh };
      } else {
        mesh.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        this.bodyRoot.add(mesh);
      }
      this.partsByName[def.role] = mesh;
      this.parts.push(mesh);
    }

    this.nameSprite = this._makeNameSprite(name);
    scene.add(this.nameSprite);
    scene.add(this.group);
    // 阶段11：头顶快捷栏 sprite（昵称上方；hotbar 数据经 applyFull/setHotbar 驱动）
    this.hotbarSprite = new RemoteHotbarSprite();
    scene.add(this.hotbarSprite.sprite);

    this.yaw = (pos && pos.yaw) || 0;
    this.pitch = (pos && pos.pitch) || 0;
    this._target = new THREE.Vector3(pos ? pos.x : 0, pos ? pos.y : 100, pos ? pos.z : 0);
    this._targetYaw = this.yaw;
    this._targetPitch = this.pitch;
    this.group.position.copy(this._target);
    this.nameSprite.position.set(this._target.x, this._target.y + 2.3, this._target.z);
    this.hotbarSprite.sprite.position.set(this._target.x, this._target.y + 2.62, this._target.z);
    this.flying = false;
    this.rttMs = null;        // B38 L1：该玩家自报的往返延迟（joinInfo 回放 / player_state.rtt）
    this.skinModel = 'classic'; // Build 21：几何默认按 classic 构建（skin 消息到达 slim 时重建双臂）
    this.inWater = false;
    this.onGround = false;
    // 阶段5 时间戳插值：状态样本缓冲 + 时钟偏移估计 + 插值延迟（阶段6 自适应）
    this._buffer = [];        // {ts, x,y,z,yaw,pitch,flying,inWater,onGround}，按 ts 升序
    this._clockOffset = 0;    // 服务器时钟 - 本地时钟（平滑估计，秒）
    this._interpDelay = 0.12; // 插值延迟（秒）：回放"延迟秒前"的状态，平滑网络抖动；阶段6 按缓冲头余量自适应
    // 阶段6/10 手持物品：右臂挂 3D 模型显示当前手持物 + 完整快捷栏快照
    this.heldItem = null;     // 当前手持物品名（null=空手）
    this.heldGroup = null;    // 手持物 3D 模型（挂在 armR pivot 下）
    this._heldSeq = 0;        // 异步重建手持模型的序号（防旧结果覆盖新）
    this._skinSeq = 0;        // 异步皮肤加载序号（防旧结果覆盖新/回填已销毁实例）
    this._disposed = false;   // 已销毁：异步回填必须丢弃（Build 65 R5）
    this.selectedSlot = 0;    // 阶段10：远端玩家当前选中的快捷栏槽位
    this.hotbar = null;       // 阶段10：远端玩家完整快捷栏快照（[{name,count}|null ×9] 或 null）
    // B44：程序化动作器（与本地第三人称模型共用；相位按位移积分，状态走权重过渡）
    this.animator = new HumanoidAnimator();
    this._speed = 0;      // 缓冲段估算的水平速度（驱动步态）
    this._vy = 0;         // 缓冲段估算的竖直速度（驱动起跳/下落姿态）
    this._sprint = false; // 远端自报冲刺状态（player_state.sprint，可选字段）
    // 阶段11→B44：挖掘挥臂（player_state 的 mine 标志驱动，由动作器叠加）
    this.mining = false;
  }

  _makeNameSprite(name) {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 24;
    const ctx = cv.getContext('2d');
    ctx.font = 'bold 14px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
    ctx.strokeText(name, 64, 12);
    ctx.fillStyle = playerColorCss(this.id);
    ctx.fillText(name, 64, 12);
    const tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.NearestFilter; tex.magFilter = THREE.NearestFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(1.6, 0.3, 1);
    sp.renderOrder = 999;
    return sp;
  }

  // B38 L1：远端玩家自报延迟（服务器只做钳制透传，不参与任何判定；null=尚未测得）
  setRtt(v) {
    if (typeof v === 'number' && v >= 0) this.rttMs = Math.min(9999, Math.round(v));
  }

  // 高频状态（位置/朝向/姿态）：压入带时间戳的样本缓冲（不直接驱动位置，由 update 插值回放）
  applyState(s) {
    const now = performance.now() / 1000;
    const hasTs = typeof s.ts === 'number' && s.ts > 0;
    const ts = hasTs ? s.ts / 1000 : now; // 服务器 ts 单位毫秒；无 ts（旧服务器）退化为本地到达时间
    if (hasTs) {
      // 平滑估计时钟偏移：offset = 服务器时钟 - 本地时钟
      const off = ts - now;
      if (this._clockOffset === 0) this._clockOffset = off;
      else this._clockOffset = this._clockOffset * 0.9 + off * 0.1;
    }
    this._buffer.push({
      ts,
      x: s.x, y: s.y, z: s.z,
      yaw: s.yaw || 0, pitch: s.pitch || 0,
      flying: !!s.flying, inWater: !!s.inWater, onGround: !!s.onGround,
      sprint: !!s.sprint, // B44：冲刺状态（旧服务器缺省 false，远端退化为普通步态）
      sneak: !!s.sneak,   // B62：蹲伏状态（旧服务器缺省 false）
    });
    if (this._buffer.length > 40) this._buffer.shift();
    // 阶段6/10：手持物品变化时更新右臂挂载的 3D 模型；selected 槽位随状态更新
    if (typeof s.selected === 'number') {
      this.selectedSlot = s.selected;
      this._refreshHotbarSprite(); // 滚轮切槽 20Hz 高频：sprite 内部签名比较挡掉无效重绘
    }
    if (typeof s.held === 'string' && s.held !== this.heldItem) this._setHeld(s.held);
    this.mining = !!s.mine; // 阶段11：远端挖掘标志
    if (typeof s.rtt === 'number') this.setRtt(s.rtt); // B38 L1
  }

  applyFull(s) {
    if (s.mode) this.setMode(s.mode);
    if (typeof s.rtt === 'number') this.setRtt(s.rtt); // B38 L1：进房回放带的延迟
    // 阶段10：完整快捷栏 + 选中槽位（joinRoom 回放 / player_full 广播）
    if (typeof s.selected === 'number') this.selectedSlot = s.selected;
    if (Array.isArray(s.hotbar)) this.hotbar = s.hotbar;
    if (typeof s.held === 'string') {
      if (s.held !== this.heldItem) this._setHeld(s.held);
    } else if (this.hotbar && this.hotbar[this.selectedSlot] && this.hotbar[this.selectedSlot].name) {
      // 消息未带 held 时用 快捷栏[选中槽位] 推导（joinRoom 回放兼容）
      const name = this.hotbar[this.selectedSlot].name;
      if (name !== this.heldItem) this._setHeld(name);
    }
    this._refreshHotbarSprite();
  }

  // 阶段11：头顶快捷栏重绘（内部签名比较，内容未变只做字符串比较零重绘）
  _refreshHotbarSprite() {
    if (this.hotbarSprite) this.hotbarSprite.setHotbar(this.hotbar, this.selectedSlot);
  }

  // 阶段6→10：更新手持物品并异步重建右臂挂载的 3D 模型（带序号防竞态）
  // 模型由 HeldItemMesh 共享缓存构建（方块=六面贴图立方体 / 物品=双面薄片），随摆臂关节运动
  async _setHeld(name) {
    this.heldItem = name || null;
    const seq = ++this._heldSeq;
    if (this.heldGroup) {
      if (this.heldGroup.parent) this.heldGroup.parent.remove(this.heldGroup);
      disposeForEntity(this.heldGroup); // B59 R2：克隆出来的材质是实例独享，随实例释放
      this.heldGroup = null;
    }
    if (!this.heldItem) return;
    const tpl = await buildHeldItemTemplate(this.heldItem);
    if (this._disposed || seq !== this._heldSeq) return; // 期间已换成别的物品/实例已销毁，丢弃旧结果
    if (!tpl) return;
    const g = cloneForEntity(tpl); // 独立材质：手持物按玩家所在格取光
    g.scale.set(0.26, 0.26, 0.26);
    // Build 21 修复 B：原 z=+0.22 挂在模型背后侧（面朝 -Z），移到掌前（-Z 方向）
    g.position.set(0, -0.85, -0.28);
    g.rotation.set(-0.5, 0.35, 0.15);  // 斜握姿态
    const arm = this.joints.armR;
    if (arm) { arm.pivot.add(g); this.heldGroup = g; }
  }

  setMode(mode) { this.flying = mode === 'spectator'; }

  // Build 21：应用皮肤（img 须为已归一化 64×64 HTMLImageElement；model: 'classic'|'slim'）。
  // 模型档位变化（classic↔slim）时先重建双臂几何（臂宽/pivot 不同），再贴双层纹理。
  applySkinFromImage(img, model = 'classic') {
    if (this._disposed) return;
    if (this.skinModel !== model) this.rebuildArmsForModel(model);
    if (this._skinHandle) { this._skinHandle.dispose(); this._skinHandle = null; }
    this._skinHandle = applySkinToRig(this, img, model);
    this.skinModel = model;
  }

  // Build 21 M2：按模型档位重建双臂（slim 臂宽 3px、肩点内移；仅 x 维度变化，y/z 不变）。
  // heldGroup 挂在 armR.pivot 下，pivot 平移会带着手持物一起动，无需重挂。
  rebuildArmsForModel(model) {
    const armW = model === 'slim' ? 3 / 16 : 4 / 16;
    const armIn = 0.25;
    for (const [role, sgn] of [['armR', 1], ['armL', -1]]) {
      const joint = this.joints[role];
      if (!joint) continue;
      const minX = sgn > 0 ? armIn : -armIn - armW;
      const maxX = sgn > 0 ? armIn + armW : -armIn;
      const pivotX = sgn * (armIn + armW / 2);
      joint.pivot.position.x = pivotX;
      const old = joint.mesh;
      old.geometry.dispose();
      old.geometry = new THREE.BoxGeometry(armW, 0.75, 0.25);
      old.position.set(0, -0.25, 0); // 臂中心在 pivot 正下 0.25（y 0.75..1.5，pivot y=1.375）
    }
  }

  // Build 21 M2：从 URL/dataURL 加载并应用皮肤（联机 skin_set 消息的 data 为 dataURL）
  async applySkinFromURL(url, model = 'classic') {
    const seq = ++this._skinSeq;
    try {
      const img = await loadImageFromURL(url);
      if (this._disposed || seq !== this._skinSeq) return;
      this.applySkinFromImage(normalizeSkin(img), model);
    } catch (e) { /* 皮肤加载失败保持纯色兜底 */ }
  }

  playHit() { this.hitFlash = 0.2; }

  // B63：播放远端玩家的表情动作（服务器只转发 id，姿态在本端由 HumanoidAnimator 解算）
  playEmote(id) {
    if (this.dead) return false;
    return this.animator.startEmote(id);
  }

  playDeath() {
    this.dead = true;
    this.group.visible = false;
    if (this.nameSprite) this.nameSprite.visible = false;
  }

  respawn(s) {
    this.dead = false;
    this.group.visible = true;
    if (this.nameSprite) this.nameSprite.visible = true;
    this._buffer.length = 0; // 重生=瞬移，丢弃旧样本避免轨迹回拉
    this.mining = false;
    this.animator.reset(); // B44：动作器复位（相位/权重/落地包络一并清空）
    this._target.set(s.x, s.y, s.z);
    this._targetYaw = s.yaw || this.yaw;
    this._targetPitch = s.pitch || this.pitch;
    this.group.position.copy(this._target);
    this.yaw = this._targetYaw;
    this.pitch = this._targetPitch;
  }

  update(dt) {
    // B59 R2：远端玩家本体（base+overlay+手持物）按所在格取光，写入统一材质 uniform。
    // 光照与受击红光是两个独立通道（uniform 里各占一份），不再需要"红光帧让位"的互斥
    if (this.game && this.game.world) {
      applyEntityLight(this.game.world, this.game.sky, this.group.position, this.parts, this.overlayMeshes, this.heldGroup);
    }

    // 受击红光（统一材质的闪光通道，替代 Lambert emissive）
    if (this.hitFlash > 0) {
      this.hitFlash -= dt;
      const amount = Math.max(0, this.hitFlash / 0.2) * 0.8;
      for (const m of this.parts) setEntityFlash(m.material, amount, HURT_FLASH_COLOR);
    } else if (this._flashWasOn) {
      for (const m of this.parts) setEntityFlash(m.material, 0);
    }
    this._flashWasOn = this.hitFlash > 0;

    // 阶段5 时间戳对齐插值：从缓冲找包围"渲染时刻"的两个样本，线性插值出目标位姿
    const buf = this._buffer;
    if (buf.length) {
      const now = performance.now() / 1000;
      const renderTime = now + this._clockOffset - this._interpDelay;
      // 裁剪过旧的样本（至少保留两个作边界），避免缓冲无限增长
      while (buf.length > 2 && buf[1].ts < renderTime - 0.5) buf.shift();
      let a = buf[0], b = buf[buf.length - 1];
      if (buf.length >= 2) {
        // 找 renderTime 落在 [a.ts, b.ts] 的那一对；i 最多到 len-2，保证 b 恒有定义
        // （renderTime 晚于最新样本时停在最后两样本，f 被钳到 1 = 停在最新位置）
        let i = 0;
        const maxI = buf.length - 2;
        while (i < maxI && buf[i + 1].ts < renderTime) i++;
        a = buf[i]; b = buf[i + 1];
      }
      const span = b.ts - a.ts;
      let f = span > 0 ? (renderTime - a.ts) / span : 0;
      f = Math.max(0, Math.min(1, f));
      this._target.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
      // yaw 最短角插值
      let dy = b.yaw - a.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      this._targetYaw = a.yaw + dy * f;
      this._targetPitch = a.pitch + (b.pitch - a.pitch) * f;
      // 移动速度（当前段位移/时间）驱动走路动画；竖直速度供动作器判断起跳/下落
      this._speed = span > 0.001 ? Math.hypot(b.x - a.x, b.z - a.z) / span : 0;
      this._vy = span > 0.001 ? (b.y - a.y) / span : 0;
      this.flying = b.flying; this.inWater = b.inWater; this.onGround = b.onGround;
      this._sprint = !!b.sprint;
      this._sneak = !!b.sneak;

      // 阶段6/10 自适应插值延迟：
      // ① RTT 直测可用（应用层 ping/pong 平滑值）→ 以 RTT 为主信号：目标延迟 ≈ 单向延迟(RTT/2) + 状态包缓冲
      // ② 阶段11：叠加抖动吸收项（jitter/4000，抖动大 → 延迟略增），经 netStats.targetInterpDelay 统一计算
      // ③ 头余量仅作欠载保护（渲染时刻逼近最新样本时加大延迟吸收抖动）
      const net = this.game && this.game.net ? this.game.net : null;
      const rttS = net && typeof net.rttMs === 'number' ? net.rttMs : null;
      if (rttS != null) {
        const jitterS = net && typeof net.rttJitterMs === 'number' ? net.rttJitterMs : 0;
        const target = targetInterpDelay(rttS, jitterS);
        this._interpDelay += (target - this._interpDelay) * Math.min(1, dt * 0.5); // 平滑靠拢，RTT 突变不猛拉
      }
      const headroom = buf[buf.length - 1].ts - renderTime;
      if (headroom < 0.03) this._interpDelay = Math.min(0.4, this._interpDelay + 0.004);
      else if (headroom > 0.22 && rttS == null) this._interpDelay = Math.max(0.05, this._interpDelay - 0.002);
    }

    // 落位：传送（respawn/远距移动）直接快照并丢弃旧样本，否则置于插值目标
    if (this.group.position.distanceTo(this._target) > SNAP_DIST) {
      this._buffer.length = 0;
    }
    this.group.position.copy(this._target);
    this.yaw = this._targetYaw;
    this.pitch = this._targetPitch;
    this.group.rotation.y = this.yaw;

    // B44：动作器接管头部俯仰/四肢摆动/躯干姿态（相位=位移积分，起停与落地走权重/包络过渡）
    const pose = this.animator.update(dt, {
      speed: this._speed,
      vy: this._vy,
      sprinting: this._sprint,
      onGround: this.onGround,
      inWater: this.inWater,
      flying: this.flying,
      mine: this.mining,
      sneaking: !!this._sneak,
    });
    applyHumanoidPose(this.joints, pose, this.pitch);
    applyBodyOffset(this.bodyRoot, pose);

    // 昵称标签跟随（阶段11：头顶快捷栏 sprite 一并跟随）
    if (this.nameSprite) {
      this.nameSprite.position.set(this.group.position.x, this.group.position.y + 2.3, this.group.position.z);
    }
    if (this.hotbarSprite) {
      this.hotbarSprite.sprite.position.set(this.group.position.x, this.group.position.y + 2.62, this.group.position.z);
      this.hotbarSprite.setVisible(!this.dead); // 死亡隐藏（内部再按"有物品"过滤）
    }
  }

  dispose() {
    this._disposed = true;
    this._heldSeq++;
    this._skinSeq++;
    if (this._skinHandle) { this._skinHandle.dispose(); this._skinHandle = null; }
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const m of this.parts) { m.geometry.dispose(); m.material.dispose(); }
    this.parts = [];
    this.joints = {};
    // 阶段10：释放手持物 3D 模型（几何/贴图来自共享缓存；材质自 R2 起是实例克隆，须 dispose）
    if (this.heldGroup) {
      if (this.heldGroup.parent) this.heldGroup.parent.remove(this.heldGroup);
      disposeForEntity(this.heldGroup);
      this.heldGroup = null;
    }
    if (this.nameSprite) {
      if (this.nameSprite.parent) this.nameSprite.parent.remove(this.nameSprite);
      if (this.nameSprite.material) {
        if (this.nameSprite.material.map) this.nameSprite.material.map.dispose();
        this.nameSprite.material.dispose();
      }
      this.nameSprite = null;
    }
    // 阶段11：释放头顶快捷栏 sprite（texture/material 每实例独享，必须 dispose）
    if (this.hotbarSprite) {
      this.hotbarSprite.dispose();
      this.hotbarSprite = null;
    }
  }
}
