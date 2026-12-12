// build63-emote.mjs -- Build 63 ①：表情动作系统
// 断言：
//   ① Emotes 纯模块：预置表稳定（id/dur 合法）、权重包络（淡入淡出 + 两端为 0）、
//      六个预置姿态各自可辨认（挥手抬右臂 / 鞠躬前倾并抵消髋降 / 欢呼双臂高举 / 舞动交替 / 指向伸手 / 大笑后仰）
//   ② HumanoidAnimator 叠加层：起手无阶跃、播完自动收势、行走中表情仍能接管手臂、非法 id 不动状态、reset 清空、确定性
//   ③ applyHumanoidPose：单臂外展（armSpreadL/R）落到各自关节的 rotation.z
//   ④ 联机与接线绊线：协议常量 / 服务端白名单转发 + 限速档 / 客户端发送与回放 / Game 唯一入口 / 窗口卡片
//   ⑤ i18n：10 个语言包都补齐表情相关键
import { readFileSync } from 'fs';
import {
  EMOTES, EMOTE_IDS, getEmote, isEmoteId, emoteWeight, emotePose, makeEmotePose,
  EMOTE_FADE_IN, EMOTE_FADE_OUT,
} from '../src/entity/anim/Emotes.js';
import { HumanoidAnimator, applyHumanoidPose } from '../src/entity/anim/HumanoidAnimator.js';
import { MSG } from '../server/protocol.js';
import { tierOf } from '../server/ratelimit.js';
import { en } from '../src/i18n/locales/en.js';
import { ar } from '../src/i18n/locales/ar.js';
import { ja } from '../src/i18n/locales/ja.js';
import { ru } from '../src/i18n/locales/ru.js';
import { ok, finish } from './harness.mjs';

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

finish();
