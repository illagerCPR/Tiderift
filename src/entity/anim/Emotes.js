// Emotes.js -- 表情动作定义与姿态解算（B63）
// 纯数学模块：不 import three、不碰 DOM，node 可直接单测（tests/player-animation.mjs）。
//
// 设计要点（防回退）：
//   1) 表情是**叠加层**：HumanoidAnimator 先算出行走/游泳/飞行/蹲伏等基础姿态，
//      再按权重把表情姿态「接管」上去（mix），所以边走边挥手不会互相打架、也不会漏出手臂抖动。
//   2) 权重走 emoteWeight 的起手/收势包络（淡入淡出），**不要**直接把姿态硬切——那会在首尾帧跳一下。
//   3) 表情只写姿态通道（armL/armR/armSpreadL/armSpreadR/legL/legR/headExtra/bodyPitch/bodyRoll/bodyY），
//      不写世界位姿（position/yaw）——联机只广播 id，各端本地解算，零协议面开销。
//   4) 每个表情的 duration 必须 ≥ 起手+收势（0.24+0.32），否则权重永远到不了 1。
//
// 符号约定（与 HumanoidAnimator 完全一致，模型朝 -Z）：
//   armL/armR/legL/legR 是 rotation.x，正 = 向前摆；
//   armSpreadL/armSpreadR 是**单臂**外展增量（正 = 向外抬），会与基础 armSpread 相加；
//   headExtra 正 = 抬头；bodyPitch 正 = 前倾；bodyRoll 正 = 向右倾；bodyY 正 = 上抬。

// 淡入 / 淡出时长（秒）
export const EMOTE_FADE_IN = 0.24;
export const EMOTE_FADE_OUT = 0.32;

// 预置表情表：id 同时是联机消息里传输的载荷，**只能追加，不能改名**
//（改名等于让旧客户端认不出，宁可新增一个 id）
export const EMOTES = [
  { id: 'wave', label: '挥手', dur: 2.6 },
  { id: 'bow', label: '鞠躬', dur: 2.2 },
  { id: 'cheer', label: '欢呼', dur: 2.4 },
  { id: 'dance', label: '舞动', dur: 4.0 },
  { id: 'point', label: '指向', dur: 2.0 },
  { id: 'laugh', label: '大笑', dur: 2.8 },
];

export const EMOTE_IDS = EMOTES.map((e) => e.id);

const EMOTE_MAP = new Map(EMOTES.map((e) => [e.id, e]));

// 按 id 取定义（非法 id 返回 null——服务器与客户端都用它做白名单）
export function getEmote(id) {
  return EMOTE_MAP.get(String(id)) || null;
}

export function isEmoteId(id) {
  return EMOTE_MAP.has(String(id));
}

const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));

// 起手/收势包络：前 EMOTE_FADE_IN 秒淡入、最后 EMOTE_FADE_OUT 秒淡出
export function emoteWeight(t, dur) {
  const d = Number(dur) || 0;
  if (d <= 0) return 0;
  return Math.min(clamp01(t / EMOTE_FADE_IN), clamp01((d - t) / EMOTE_FADE_OUT));
}

// 空姿态（通道集合与 HumanoidAnimator.makePose 对齐；表情不写的通道保持 0）
export function makeEmotePose() {
  return {
    armL: 0, armR: 0, armSpread: 0, armSpreadL: 0, armSpreadR: 0,
    legL: 0, legR: 0,
    headExtra: 0, bodyPitch: 0, bodyRoll: 0, bodyY: 0,
  };
}

// 躯干前倾 θ 时，绕脚部旋转会让髋部下降 0.75*(1-cosθ)（髋高 0.75 格），
// 这里把同量补偿到 bodyY，避免鞠躬时脚陷进地面。
function hipDropCompensation(pitch) {
  return 0.75 * (1 - Math.cos(pitch));
}

// 单个表情在自身时间轴 t 上的绝对姿态（调用方按权重混合）
export function emotePose(id, t, dur) {
  const p = makeEmotePose();
  const time = Number(t) || 0;
  switch (id) {
    case 'wave': {
      // 右臂举到头侧、小幅前后摆；身体轻微向抬臂对侧倾
      const w = Math.sin(time * 9) * 0.22;
      p.armSpreadR = 2.35 + Math.abs(w) * 0.1;
      p.armR = -0.12 + w;
      p.armL = Math.sin(time * 1.4) * 0.03;
      p.headExtra = 0.05;
      p.bodyRoll = -0.04;
      break;
    }
    case 'bow': {
      // 俯身：躯干前倾 + 双腿反向抵消（保持腿直立）+ bodyY 补偿髋部下沉
      const k = Math.sin(Math.PI * clamp01(time / Math.max(0.001, dur)));
      const pitch = 0.85 * k;
      p.bodyPitch = pitch;
      p.legL = pitch;
      p.legR = pitch;
      p.bodyY = hipDropCompensation(pitch);
      p.armL = -0.18 * k;
      p.armR = -0.18 * k;
      p.headExtra = -0.22 * k;
      break;
    }
    case 'cheer': {
      // 双臂高举 + 小幅上蹿
      const b = Math.abs(Math.sin(time * 7));
      p.armSpreadL = 2.45;
      p.armSpreadR = 2.45;
      p.armL = 0.08 + b * 0.08;
      p.armR = 0.08 + b * 0.08;
      p.bodyY = b * 0.06;
      p.headExtra = 0.12;
      break;
    }
    case 'dance': {
      // 交替举手 + 左右摆胯 + 交替抬脚（有明显节拍感，能看出"在跳舞"而不是抖动）
      const beat = Math.sin(time * 6.5);
      p.armSpreadL = 1.75 + beat * 0.55;
      p.armSpreadR = 1.75 - beat * 0.55;
      p.armL = 0.15;
      p.armR = 0.15;
      p.bodyRoll = beat * 0.16;
      p.bodyY = Math.abs(Math.sin(time * 6.5)) * 0.045;
      p.legL = 0.16 + beat * 0.12;
      p.legR = -0.16 + beat * 0.12;
      p.headExtra = -beat * 0.05;
      break;
    }
    case 'point': {
      // 右臂前指（正 = 向前）+ 轻微前倾，收势前保持不动
      const k = Math.sin(Math.PI * clamp01(time / Math.max(0.001, dur)));
      p.armR = 1.5 * k;
      p.armSpreadR = 0.18 * k;
      p.bodyPitch = 0.05 * k;
      p.headExtra = 0.04 * k;
      break;
    }
    case 'laugh': {
      // 头后仰 + 上身抖动 + 双臂摊开
      const b = Math.sin(time * 11);
      p.headExtra = 0.28 + b * 0.05;
      p.bodyPitch = -0.12 + b * 0.03;
      p.bodyY = Math.abs(b) * 0.03;
      p.armSpreadL = 1.0;
      p.armSpreadR = 1.0;
      p.armL = 0.25 + b * 0.05;
      p.armR = 0.25 - b * 0.05;
      break;
    }
    default:
      break;
  }
  return p;
}
