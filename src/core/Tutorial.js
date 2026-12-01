// Tutorial.js -- 教程章节表与解锁判定（纯模块：无 DOM、无游戏引用，node 可测）
//
// 口径（Build 58 用户要求）：教程只讲「怎么做」——操作、配方、门槛、注意点；
// 不解读世界观（世界由来、纪年、势力、碑文内容一律不写）。回归套件对文本做禁用词绊线。
//
// 渐进式解锁：章节在满足条件的那一刻解锁，单向一次性；未解锁条目在手册里按
// 「??? + 解锁提示」显示（用户 2026-12-01 拍板），解锁提示即该章 hint。
// 归属：requiresExtras 走 ExtraContent 的统一口径（关闭的模块既不显示也不判定）。
import { isContentEnabled } from '../content/ExtraContent.js';
import { conditionMet } from './ProgressState.js';

// 章节顺序即手册里的显示顺序（基础 9 章 → 额外内容 2 章）
export const TUTORIAL_CHAPTERS = Object.freeze([
  {
    id: 'basics',
    title: '基础操作',
    hint: '进入世界时自动解锁',
    cond: { always: true },
    lines: [
      'WASD 移动，空格跳跃，Shift 下蹲；创造模式双击空格可切换飞行。',
      '按住左键破坏方块，右键放置方块；滚轮或数字键 1-9 切换快捷栏。',
      'E 打开背包，ESC 暂停，F6 手动保存；打开界面时指针会先解锁。',
    ],
  },
  {
    id: 'wood',
    title: '木材与工作台',
    hint: '砍下第一根原木',
    cond: { stat: 'logsBroken', min: 1 },
    lines: [
      '找一棵树，按住左键把原木挖下来。',
      '按 E 打开背包，把原木放进 2×2 合成格，得到木板。',
      '四块木板摆满 2×2 合成格得到工作台；放下后右键打开 3×3 合成。',
    ],
  },
  {
    id: 'tools',
    title: '木棍与木镐',
    hint: '合成一把木镐',
    cond: { crafted: 'wood_pickaxe', min: 1 },
    lines: [
      '两块木板竖着放，得到木棍。',
      '三块木板横排、下面两根木棍竖着放，合成木镐。',
      '镐是挖石头的工具；同样一格石头，木镐比空手快得多。',
    ],
  },
  {
    id: 'stone',
    title: '石头、煤炭与火把',
    hint: '合成一把石镐',
    cond: { crafted: 'stone_pickaxe', min: 1 },
    lines: [
      '用木镐挖圆石，圆石可以换成石镐、石剑和石斧。',
      '挖到煤炭后，用一块煤炭加一根木棍合成火把。',
      '洞穴深处很暗，怪物会在暗处生成；一路插火把再往下走。',
    ],
  },
  {
    id: 'furnace',
    title: '熔炉与铁',
    hint: '合成一个熔炉',
    cond: { crafted: 'furnace', min: 1 },
    lines: [
      '八块圆石围成一圈，合成熔炉并放下。',
      '右键熔炉：上方放矿石，下方放燃料（煤炭或木板），等待烧炼完成。',
      '铁锭可以做铁镐、铁剑和铁甲；烧一组矿之前记得备足燃料。',
    ],
  },
  {
    id: 'night',
    title: '夜晚、饥饿与氧气',
    hint: '合成一张床',
    cond: { crafted: 'white_bed', min: 1 },
    lines: [
      '三块羊毛加三块木板合成一张床；夜晚右键床可以睡到天亮，并记录重生点。',
      '饥饿值耗尽会持续掉血，吃东西恢复；跑动和跳跃消耗更快。',
      '潜入水下时头顶会出现气泡条，气泡耗尽会持续掉血，记得及时浮上来。',
    ],
  },
  {
    id: 'village',
    title: '村庄与交易',
    hint: '完成一次村民交易',
    cond: { stat: 'trades', min: 1 },
    lines: [
      '村庄里有村民和床，夜里可以借住。',
      '右键村民打开交易：手持绿宝石即可换取货物。',
      '村庄的铁傀儡会保护村民，不要主动攻击它们。',
    ],
  },
  {
    id: 'nether',
    title: '下界',
    hint: '进入下界',
    cond: { dim: 'nether' },
    lines: [
      '用黑曜石搭一扇门框（至少 4×5，中间留空），再用打火石右键点亮。',
      '穿过传送门的紫光进入下界；下界岩与岩浆遍布，小心坠落与火焰。',
      '沿着同一扇门可以返回主世界，两个维度的坐标按 1:8 换算。',
    ],
  },
  {
    id: 'end',
    title: '末地',
    hint: '进入末地',
    cond: { dim: 'end' },
    lines: [
      '用末影之眼寻找要塞，把 12 只眼睛嵌入末地传送门框。',
      '跳进传送门抵达末地；先破坏柱顶的末影水晶，否则它会回血。',
      '末影龙俯冲时侧身躲开，用弓或剑消耗它的血量。',
    ],
  },
  {
    id: 'aether',
    title: '天域',
    hint: '进入天域',
    cond: { dim: 'aether' },
    lines: [
      '用荧石搭一扇门框，再用打火石点亮，就能前往天域。',
      '天域是浮空岛群，掉出岛外会坠入虚空，跳跃前先看清落点。',
      '岛上的上升气流可以把人托高，落下来时注意别摔伤。',
    ],
  },
  {
    id: 'industry',
    title: '潮工入门',
    hint: '本世界已启用工业',
    requiresExtras: ['industry'],
    cond: { always: true },
    lines: [
      '潮工靠潮压运转：把潮压锅炉、传动轴、碎石机按顺序贴在一起，六个方向相邻即可连成网络。',
      '右键锅炉投入煤炭与水桶点火；再右键碎石机投入圆石，几秒后空手右键取出砾石。',
      '网络太长会整网停摆，机器被拆掉时里面的东西会散落一地。',
    ],
  },
  {
    id: 'magic',
    title: '回响入门',
    hint: '本世界已启用魔法',
    requiresExtras: ['magic'],
    cond: { always: true },
    lines: [
      '先用星髓合成回响尘，再用回响尘和石英造一座回响仪台。',
      '右键仪台消耗 1 级经验换取回响；手持风潮或坠潮焦点，右键即可施法。',
      '回响不足、冷却未好或焦点不对时会有提示；离战片刻回响会自己回复。',
    ],
  },
]);

// 所有需要在 10 语言包里出现的文本键（i18n-parity 动态键表登记用）
export const TUTORIAL_TEXT_KEYS = Object.freeze(
  TUTORIAL_CHAPTERS.reduce((acc, ch) => {
    acc.push(ch.title);
    for (const line of ch.lines) acc.push(line);
    acc.push(ch.hint);
    return acc;
  }, []),
);

// 章节是否对当前世界可显示/可判定（额外内容闸口；未知内容 ID 永不满足）
export function chapterEnabled(chapter, extras) {
  return !!chapter && isContentEnabled(chapter, extras);
}

// 按当前快照求值：返回本次新解锁的章节（顺序 = 表内顺序），不就地改动形参集合
export function evaluateChapters(chapters, snapshot, unlocked, extras) {
  const got = new Set(Array.isArray(unlocked) ? unlocked : []);
  const out = [];
  for (const ch of chapters || []) {
    if (!ch || got.has(ch.id)) continue;
    if (!chapterEnabled(ch, extras)) continue;
    if (!conditionMet(ch.cond, snapshot)) continue;
    got.add(ch.id);
    out.push(ch);
  }
  return out;
}
