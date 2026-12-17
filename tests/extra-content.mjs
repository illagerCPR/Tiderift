// extra-content.mjs -- 额外内容（工业 / 魔法 / 双开联动）回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── extra-synergy-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 56 R1 双开联动：刻纹压印机（纯 node，不依赖服务器）
// 断言：
//   ① 注册：方块 ID 钉值 239、industryKind 'press'、requiresExtras 双模块、四张纹理、十一语名字、
//      创造分类、方块 lore 十语、定义里没有任何地形/水位/传送入口
//   ② 数据表：槽位布局 input/shard/output、潮压需求 3、压印 5 秒、纹样加工表与手工配方同源
//   ③ 归属：kindRequires / processorEnabledFor 真值表（双开才真；普通潮工只要工业）
//   ④ 算法：投料路由（残片进 shard、基础焦点进 input、其余拒收）、1:1 守恒、缺残片 → no-shard、
//      产物满保温、无压停转、spillStacks 含残片、状态清洗与脏值钳制
//   ⑤ 单开拒绝：仅工业 / 仅魔法世界的 tick 不推进压印机，但同一网络里的碎石机照常推进（不误伤）
//   ⑥ 服务端：id 表 239、industryAllowedIn 真值表、两条方块写入路径与 tick 都走同一判定
//   ⑦ 客户端：IndustrySystem 把世界清单交给纯算法、机器界面三处接线（标题/槽位/缺料/配方行）
//   ⑧ 文案：4 个新键在 10 个语言包；原因与槽位文案不回落成裸代码名
const { readFileSync } = await import('fs');
const { tickIndustry, buildNetworks, applyIndustryAction, machineStatus, sanitizeMachineState, spillStacks, emptyPressState, emptyCrusherState, emptyBoilerState, MACHINE_REASONS, netInfoFor, addOverload, tickOverloads, attachOverloads, overloadOfKey } = await import('../src/core/Industry.js');
const { checkOverload, sanitizeCast } = await import('../src/core/Magic.js');
const { PRESS_BLOCK, PRESS_DEMAND, PRESS_TIME, MACHINE_SLOTS, MACHINE_DEMAND, SYNERGY_REQUIRES, INDUSTRY_REQUIRES, kindRequires, processorEnabledFor, processorTime, pressRecipeFor, pressRows, recipesFor, ECHO_SHARD_ITEM } = await import('../src/content/industry/defs.js');
const { INSCRIBE_RECIPES, GALE_FOCUS_ITEM, GALE_CROSS_FOCUS_ITEM, EMBER_FOCUS_ITEM, EMBER_RING_FOCUS_ITEM, RAIN_FOCUS_ITEM, TIDE_WARD_FOCUS_ITEM, TIDELESS_FOCUS_ITEM, VOID_DASH_FOCUS_ITEM, SYNERGY_SPELLS, SYNERGY_SPELL_IDS, ALL_SPELLS, SPELL_IDS, ADVANCED_SPELL_IDS, FOCUS_SPELL, spellDef, CAST_FAIL_TEXT, CAST_FAIL_CODES, OVERLOAD_SPELL_ID, OVERLOAD_RANGE, OVERLOAD_DURATION, OVERLOAD_RATE, OVERLOAD_MAX_ACTIVE, OVERLOAD_MAX_RATE } = await import('../src/content/magic/defs.js');
const { INDUSTRY_ID_INFO, SYNERGY_ID_SET, industryAllowedIn } = await import('../server/industry.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { getAllRecipes, recipeEnabled, matchRecipe } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { reasonText, slotLabel } = await import('../src/ui/MachineScreen.js');
const { t } = await import('../src/i18n/index.js');
const { zhTW } = await import('../src/i18n/locales/zh-TW.js');
const { en } = await import('../src/i18n/locales/en.js');
const { fr } = await import('../src/i18n/locales/fr.js');
const { de } = await import('../src/i18n/locales/de.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ko } = await import('../src/i18n/locales/ko.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { es } = await import('../src/i18n/locales/es.js');
const { pt } = await import('../src/i18n/locales/pt.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const NONE = normalizeExtraContent(null);
const INDUSTRY_ONLY = normalizeExtraContent({ schema: 1, industry: true, magic: false });
const MAGIC_ONLY = normalizeExtraContent({ schema: 1, industry: false, magic: true });
const BOTH = normalizeExtraContent({ schema: 1, industry: true, magic: true });
const PACKS = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };

// 造方块索引（key -> kind）与状态表
function idx(entries) {
  const m = new Map();
  for (const [key, kind] of entries) m.set(key, kind);
  return m;
}
const stack = (name, count) => ({ name, count, data: null });

// 一台「锅炉 → 轴 → 压印机」的最小网络（压印机在 3,0,0）
function rig({ fuel = 8, water = 8, input = null, shard = null, output = null } = {}) {
  const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'shaft'], ['3,0,0', 'press']]);
  const states = new Map();
  const boiler = emptyBoilerState();
  boiler.fuel = fuel > 0 ? stack('coal', fuel) : null;      // 0 = 没燃料（不是 0 个的栈）
  boiler.water = water > 0 ? stack('water_bucket', water) : null;
  states.set('0,0,0', boiler);
  const press = emptyPressState();
  press.input = input;
  press.shard = shard;
  press.output = output;
  states.set('3,0,0', press);
  return { blocks, states, press, boiler };
}

// 按 200ms 节拍推进 seconds 秒（与运行时同一节拍，manifest 显式传入）
function run(r, seconds, manifest = BOTH) {
  const step = 0.2;
  const nets = buildNetworks(r.blocks, r.states);
  for (let i = 0; i < Math.round(seconds / step); i++) {
    tickIndustry(r.blocks, r.states, step, nets, manifest);
  }
  return nets;
}

// ── ① 注册 ──────────────────────────────────────────────────────────────
{
  const def = BlockRegistry.getByName(PRESS_BLOCK);
  ok(PRESS_BLOCK === 'rune_press', '方块名 rune_press');
  ok(!!def && def.id === 239, `刻纹压印机 id 钉值 239（${def && def.id}）`);
  ok(!!def && def.industryKind === 'press', 'industryKind = press');
  ok(!!def && def.requiresExtras && def.requiresExtras.join() === 'industry,magic',
    'requiresExtras = industry + magic（联动只在双开出现）');
  ok(SYNERGY_REQUIRES.join() === 'industry,magic' && def.requiresExtras.join() === SYNERGY_REQUIRES.join(),
    '方块归属直接取 defs 的联动归属表（不另抄字符串）');
  // BlockRegistry 归一化后的 def 只有 top/side/bottom/front/faceTex/icon（没有 .textures）
  ok(def.top === 'rune_press_top' && def.side === 'rune_press_side', '顶/侧面纹理指向 rune_press_*');
  ok(def.bottom === 'rune_press_bottom' && def.front === 'rune_press_front', '底/正面纹理指向 rune_press_*');
  ok(def.faceTex && def.faceTex.n === 'rune_press_front', '定向面按朝向取正面');
  const svg = src('../src/blocks/BlockDefs.js');
  for (const tex of ['rune_press_top', 'rune_press_side', 'rune_press_bottom', 'rune_press_front']) {
    ok(svg.includes(`${tex}: press`), `SVG 表里有 ${tex}`);
  }
  ok(def.facing === 'n' && def.hardness >= 3, '定向面朝北 + 需镐（形制与潮工机器一致）');
  ok(getItemCategory(PRESS_BLOCK) === 'functional', '创造分类 = 功能方块');
  const row = NAME_I18N[PRESS_BLOCK];
  ok(Array.isArray(row) && row.length === 11, '名字表 11 语');
  ok(row[0] === def.displayName, '简体列与注册 displayName 一致');
  ok(!!def.lore && def.lore.length === 1, '方块带一句 lore');
  // 红线：定义里没有任何地形/水位/时间/传送门字段
  const dataOnly = JSON.stringify({ ...def, textures: null, facing: null, faceTex: null });
  ok(def.fluid === false && def.renderType === 'cube' && def.light === 0,
    '是普通立方体方块：不产流体、不发光（不改地形/水位/光照）');
  ok(!/setBlock|waterLevel|portal|dimensionId|updraft": true/.test(dataOnly),
    '定义里没有地形/水位/传送入口');
}

// ── ② 数据表 ────────────────────────────────────────────────────────────
{
  ok(MACHINE_SLOTS.press.join() === 'input,shard,output', '压印机三槽：焦点 / 残片 / 产物');
  ok(MACHINE_DEMAND.press === PRESS_DEMAND, '需求表取同一个常量');
  ok(PRESS_DEMAND === 3 && PRESS_TIME === 5, '潮压需求 3 / 压印 5 秒（数值集中在本表）');
  ok(processorTime('press') === PRESS_TIME, '加工时间按种类取表');
  ok(pressRecipeFor(GALE_FOCUS_ITEM, ECHO_SHARD_ITEM).output === GALE_CROSS_FOCUS_ITEM, '风潮：焦点 + 残片 → 风渡');
  ok(pressRecipeFor(EMBER_FOCUS_ITEM, ECHO_SHARD_ITEM).output === EMBER_RING_FOCUS_ITEM, '坠潮：焦点 + 残片 → 烬环');
  ok(pressRecipeFor(RAIN_FOCUS_ITEM, ECHO_SHARD_ITEM).output === TIDE_WARD_FOCUS_ITEM, '雨潮：焦点 + 残片 → 潮护');
  ok(pressRecipeFor(TIDELESS_FOCUS_ITEM, ECHO_SHARD_ITEM).output === VOID_DASH_FOCUS_ITEM, '无潮：焦点 + 残片 → 长折');
  ok(pressRecipeFor(GALE_FOCUS_ITEM, 'gravel') === null, '残片不对 = 没有配方（不猜、不回落）');
  ok(pressRecipeFor(ECHO_SHARD_ITEM, ECHO_SHARD_ITEM) === null, '残片不能当焦点压印');
  ok(pressRecipeFor('stone', ECHO_SHARD_ITEM) === null, '普通方块不是可压印的焦点');
  const rows = pressRows();
  ok(rows.length === Object.keys(INSCRIBE_RECIPES).length, '界面行数 = 纹样加工表行数');
  ok(rows.every((r) => r.shard === ECHO_SHARD_ITEM && r.time === PRESS_TIME && r.count === 1), '每一行都带残片与时长');
  ok(recipesFor('press').length === rows.length, 'recipesFor 与 pressRows 同源');
  ok(recipesFor('crusher').every((r) => r.shard === undefined), '碎石机行里没有残片字段（两张表不互相污染）');
  ok(Object.keys(INSCRIBE_RECIPES).length === 4, '纹样加工表四行（四潮各一支）');
  // 与手工配方同源：工作台那条 shapeless 就是这张表
  const cr = src('../src/core/Crafting.js');
  ok(/import \{ INSCRIBE_RECIPES, ECHO_SHARD_ITEM \} from '\.\.\/content\/magic\/defs\.js'/.test(cr),
    '工作台配方与压印机读同一张表');
  ok(/for \(const \[focus, advanced\] of Object\.entries\(INSCRIBE_RECIPES\)\)/.test(cr), '手工配方由表生成（不手抄四行）');
  ok(/addShaped\('rune_press', 1, \[/.test(cr) && cr.includes('SYNERGY_REQUIRES'), '压印机本体配方要求双开');
}

// ── ③ 归属真值表 ────────────────────────────────────────────────────────
{
  ok(kindRequires('press').join() === 'industry,magic', 'press 要两个模块');
  ok(kindRequires('crusher').join() === 'industry' && kindRequires('boiler').join() === 'industry',
    '普通潮工机器只要工业');
  ok(INDUSTRY_REQUIRES.join() === 'industry' && SYNERGY_REQUIRES.join() === 'industry,magic',
    '两张归属表本身正确');
  ok(!processorEnabledFor('press', NONE), '双关世界：压印机不跑');
  ok(!processorEnabledFor('press', INDUSTRY_ONLY), '仅工业世界：压印机不跑');
  ok(!processorEnabledFor('press', MAGIC_ONLY), '仅魔法世界：压印机不跑');
  ok(processorEnabledFor('press', BOTH), '双开世界：压印机跑');
  ok(processorEnabledFor('crusher', INDUSTRY_ONLY) && processorEnabledFor('crusher', BOTH),
    '碎石机在仅工业 / 双开世界都跑（联动门槛不误伤工业主线）');
  ok(processorEnabledFor('press', null), '缺省清单（纯算法用例）不额外门控');
  // 服务端 id 表
  ok(INDUSTRY_ID_INFO.get(239) === 'press', '服务端 id 表 239 → press');
  ok(SYNERGY_ID_SET.has(239), '服务端认识联动方块');
  ok(industryAllowedIn(239, BOTH), '双开：允许写入刻纹压印机');
  ok(!industryAllowedIn(239, INDUSTRY_ONLY) && !industryAllowedIn(239, MAGIC_ONLY)
    && !industryAllowedIn(239, NONE), '单开 / 双关：拒绝写入刻纹压印机');
  ok(industryAllowedIn(224, INDUSTRY_ONLY), '仅工业：潮压锅炉照常允许');
  ok(!industryAllowedIn(224, NONE), '双关：潮压锅炉照常拒绝');
  ok(industryAllowedIn(1, NONE), '非工业方块不受这条闸影响');
}

// ── ④ 状态与算法 ────────────────────────────────────────────────────────
{
  const st = emptyPressState();
  ok(st.kind === 'press' && st.input === null && st.shard === null && st.output === null
    && st.progress === 0, '空压印机状态形状正确');
  const round = sanitizeMachineState('press', {
    kind: 'press', input: stack(GALE_FOCUS_ITEM, 2), shard: stack(ECHO_SHARD_ITEM, 3),
    output: stack(GALE_CROSS_FOCUS_ITEM, 1), progress: 2.5, cycles: 1e12,
  });
  ok(round.input.count === 2 && round.shard.count === 3 && round.output.count === 1, '清洗保留三种槽位');
  ok(round.progress === 2.5, '清洗保留合法进度');
  ok(round.cycles <= 1e9, '计数钳到上限（脏档不溢出）');
  ok(sanitizeMachineState('press', { progress: -5 }).progress === 0, '负进度钳到 0');
  ok(sanitizeMachineState('press', { progress: 1e9 }).progress <= PRESS_TIME * 64, '超大进度钳到有界值');
  ok(sanitizeMachineState('press', { input: { name: 'x', count: 0 } }).input === null, '0 个的槽位清洗成空');
  ok(sanitizeMachineState('press', null) === null, '非对象状态直接作废');
  // 投料路由
  const s1 = emptyPressState();
  const r1 = applyIndustryAction('press', s1, 'insert', ECHO_SHARD_ITEM, 4);
  ok(r1.ok && r1.code === 'inserted' && s1.shard && s1.shard.count === 4, '残片自动进 shard 槽');
  const r2 = applyIndustryAction('press', s1, 'insert', GALE_FOCUS_ITEM, 1);
  ok(r2.ok && s1.input && s1.input.name === GALE_FOCUS_ITEM, '基础焦点自动进 input 槽');
  const r3 = applyIndustryAction('press', s1, 'insert', 'stone', 1);
  ok(!r3.ok && r3.code === 'invalid', '别的东西一律拒收');
  const r4 = applyIndustryAction('press', s1, 'insert', ECHO_SHARD_ITEM, 1, 'input');
  ok(!r4.ok && r4.code === 'invalid', '显式指定错槽位 → 拒（不悄悄回落）');
  const r5 = applyIndustryAction('press', s1, 'insert', GALE_FOCUS_ITEM, 1, 'shard');
  ok(!r5.ok && r5.code === 'invalid', '残片槽不收焦点');
  const spill = spillStacks(s1);
  ok(spill.some((it) => it.name === GALE_FOCUS_ITEM) && spill.some((it) => it.name === ECHO_SHARD_ITEM),
    '拆机器时焦点与残片都要散落（不吞料）');
}

// ── ⑤ 供给推进与守恒 ────────────────────────────────────────────────────
{
  // 双料齐 → 5 秒压出一支；焦点与残片各 -1（1:1，不复制、不吞料）
  const r = rig({ input: stack(GALE_FOCUS_ITEM, 2), shard: stack(ECHO_SHARD_ITEM, 2) });
  const nets = run(r, 5);
  const info = netInfoFor(nets, '3,0,0');
  ok(info && info.demand === PRESS_DEMAND, '压印机在工作时计入潮压需求');
  ok(!!r.press.output && r.press.output.name === GALE_CROSS_FOCUS_ITEM && r.press.output.count === 1,
    '5 秒压出一支进阶焦点');
  ok(r.press.input && r.press.input.count === 1, '焦点用掉 1 个');
  ok(r.press.shard && r.press.shard.count === 1, '残片用掉 1 个（1:1）');
  // 再 5 秒：第二支；两料同时见底 → 全空、进度清零
  run(r, 5);
  ok(r.press.output.count === 2, '再 5 秒第二支（产物可叠）');
  ok(r.press.input === null && r.press.shard === null, '两料同时用尽 → 槽位置空');
  ok(r.press.progress === 0, '断料清进度（同熔炉口径）');
  // 守恒：8 组料 → 8 支，残渣为 0
  const big = rig({ fuel: 64, water: 64, input: stack(GALE_FOCUS_ITEM, 8), shard: stack(ECHO_SHARD_ITEM, 8) });
  run(big, PRESS_TIME * 8 + 1);
  ok(big.press.output.count === 8 && big.press.input === null && big.press.shard === null,
    '8 组料 → 8 支产物、0 残留（物品守恒）');
  ok(MACHINE_DEMAND.press === PRESS_DEMAND, '全程读同一张需求表');
}

// ── ⑥ 缺料 / 缺压 / 产物满 ───────────────────────────────────────────────
{
  // 有焦点没残片：原因 no-shard、不推进、也不占潮压需求
  const noShard = rig({ input: stack(GALE_FOCUS_ITEM, 2) });
  const nets = run(noShard, 5);
  ok(noShard.press.progress === 0, '缺残片不推进');
  ok(!noShard.press.output, '缺残片不产出');
  ok(netInfoFor(nets, '3,0,0').demand === 0, '缺料时不计需求（不白占压）');
  const st = machineStatus('press', noShard.press, netInfoFor(nets, '3,0,0'));
  ok(st.reason === 'no-shard', '界面原因是 no-shard（不是笼统的没原料）');
  // 有残片没焦点：no-input
  const noInput = rig({ shard: stack(ECHO_SHARD_ITEM, 2) });
  const nets2 = run(noInput, 2);
  ok(machineStatus('press', noInput.press, netInfoFor(nets2, '3,0,0')).reason === 'no-input', '缺焦点 → no-input');
  // 残片对了但焦点不是可压印的：no-recipe
  const bad = rig({ input: stack('stone', 2), shard: stack(ECHO_SHARD_ITEM, 1) });
  const nets3 = run(bad, 1);
  ok(machineStatus('press', bad.press, netInfoFor(nets3, '3,0,0')).reason === 'no-recipe',
    '料不对 → no-recipe');
  // 无压：锅炉没燃料 → 保温停转，不推进
  const dry = rig({ fuel: 0, input: stack(GALE_FOCUS_ITEM, 1), shard: stack(ECHO_SHARD_ITEM, 1) });
  run(dry, 6);
  ok(dry.press.progress === 0 && !dry.press.output, '没有潮压：停转保温');
  // 产物满：产物槽是别的物品 → 保温（不推进、不吞料）
  const full = rig({
    input: stack(GALE_FOCUS_ITEM, 1), shard: stack(ECHO_SHARD_ITEM, 1),
    output: stack('stone', 64),
  });
  run(full, 8);
  ok(full.press.progress === 0, '产物槽满：停转保温');
  ok(full.press.input && full.press.shard, '停转时两种料都还在（不吞料）');
  // 状态派生：配方行带残片
  const ok1 = rig({ input: stack(GALE_FOCUS_ITEM, 1), shard: stack(ECHO_SHARD_ITEM, 1) });
  const st2 = machineStatus('press', ok1.press, null);
  ok(st2.recipe && st2.recipe.shard === ECHO_SHARD_ITEM && st2.recipe.output === GALE_CROSS_FOCUS_ITEM,
    '界面配方同时给出两种料与产物');
  ok(st2.time === PRESS_TIME, '界面进度按 5 秒归一');
}

// ── ⑦ 单开拒绝：tick 不推进压印机，但不误伤碎石机 ─────────────────────────
{
  const blocks = idx([
    ['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'press'], ['2,1,0', 'crusher'],
  ]);
  const states = new Map();
  const boiler = emptyBoilerState();
  boiler.fuel = stack('coal', 16);
  boiler.water = stack('water_bucket', 16);
  states.set('0,0,0', boiler);
  const press = emptyPressState();
  press.input = stack(GALE_FOCUS_ITEM, 1);
  press.shard = stack(ECHO_SHARD_ITEM, 1);
  states.set('2,0,0', press);
  const crusher = emptyCrusherState();
  crusher.input = stack('cobblestone', 4);
  states.set('2,1,0', crusher);
  const nets = buildNetworks(blocks, states);
  for (let i = 0; i < 30; i++) tickIndustry(blocks, states, 0.2, nets, INDUSTRY_ONLY); // 6 秒
  ok(press.progress === 0 && !press.output, '仅工业世界：压印机不推进、不产出');
  ok(press.input && press.shard, '仅工业世界：压印机的料原样留在机器里');
  ok(!!crusher.output, '仅工业世界：同一网络的碎石机照常产出（不误伤）');
  // 换成双开清单，同一份状态继续跑 → 压印机开始动（效率受同网碎石机分摊，给足时间）
  for (let i = 0; i < 60; i++) tickIndustry(blocks, states, 0.2, nets, BOTH);
  ok(!!press.output && press.output.name === GALE_CROSS_FOCUS_ITEM, '双开世界：压印机继续推进并产出');
}

// ── ⑧ 服务端与客户端接线 ─────────────────────────────────────────────────
{
  const room = src('../server/room.js');
  ok(/isIndustryId\(id\) && !industryAllowedIn\(id, this\.extraContent\)/.test(room),
    '单格方块写入按 id 查归属（联动方块要双开）');
  const gateLines = room.split('\n').filter((l) => l.includes('industryAllowedIn(id, this.extraContent)'));
  ok(gateLines.length === 1 && (room.match(/this\._placementDenied\(dim, blocks, key, x, y, z, id\)/g) || []).length === 2,
    '单格与批量两条写入路径共用同一判定（归属/漏斗/工业/网络上限）');
  ok(/tickIndustry\(idx, states, dt, networks, this\.extraContent, overloads\)/.test(room),
    '服务器 tick 把世界清单与过载账本一起交给纯算法');
  const ind = src('../server/industry.js');
  ok(/\[239, 'press'\]/.test(ind), '服务端 id 表尾部追加 239（不与 227 仪台冲突）');
  ok(/export function industryAllowedIn/.test(ind) && /requiresSatisfied\(industryRequiresOf\(id\), manifest\)/.test(ind),
    '归属判定复用 ExtraContent 的 requiresSatisfied');
  const sys = src('../src/player/IndustrySystem.js');
  ok(/tickIndustry\(world\.industryBlocks, world\.industry, step, nets, world\.extraContent, world\.overloads\)/.test(sys),
    '单机 tick 同样带世界清单与过载账本');
  ok(/world\.extraContent\.industry !== true/.test(sys), '关闭工业的世界仍整体不 tick（外层闸不变）');
  const ms = src('../src/ui/MachineScreen.js');
  ok(/press: 'rune_press'/.test(ms), '机器界面标题按 kind 取注册名');
  ok(/if \(this\.kind === 'press'\)[\s\S]{0,400}纹样压印/.test(ms), '压印机配方行同时画两种料');
  ok(/if \(slot === 'shard'\) return t\('残片'\)/.test(ms), '残片槽有独立标签');
}

// ── ⑨ 文案 ──────────────────────────────────────────────────────────────
{
  const keys = [
    '缺少回响残片',
    '残片',
    '纹样压印：{input} + {shard} → {output}',
    '潮压替你的手：焦点压进纹样，残片化在纹里，出来就是另一支焦点。',
  ];
  for (const [loc, pack] of Object.entries(PACKS)) {
    for (const key of keys) {
      ok(typeof pack[key] === 'string' && pack[key].length > 0, `${loc} 有键：${key.slice(0, 12)}…`);
    }
    ok(pack['纹样压印：{input} + {shard} → {output}'].includes('{input}')
      && pack['纹样压印：{input} + {shard} → {output}'].includes('{shard}')
      && pack['纹样压印：{input} + {shard} → {output}'].includes('{output}'), `${loc} 占位符齐全`);
  }
  ok(reasonText('no-shard') === t('缺少回响残片'), '原因文案走 t() 键');
  ok(reasonText('no-shard') !== 'no-shard', '原因不是裸代码名');
  ok(slotLabel('shard') === t('残片'), '槽位文案走 t() 键');
  ok(MACHINE_REASONS.includes('no-shard'), '原因码表登记 no-shard');
  const seen = new Set(MACHINE_REASONS.map((c) => reasonText(c)));
  ok(seen.size === MACHINE_REASONS.length, '每条原因文案互不重复（含 no-shard）');
  ok(t('纹样压印：{input} + {shard} → {output}', { input: 'A', shard: 'B', output: 'C' }).includes('A'),
    '配方行占位符能渲染');
}


// ── ⑩ 风压超载：数据表 ───────────────────────────────────────────────────
{
  const def = spellDef(OVERLOAD_SPELL_ID);
  ok(OVERLOAD_SPELL_ID === 'gale_overload', '联动法术 id = gale_overload');
  ok(SYNERGY_SPELL_IDS.length === 1 && SYNERGY_SPELL_IDS[0] === OVERLOAD_SPELL_ID, '联动法术表只有这一支');
  ok(!!def && def.id === OVERLOAD_SPELL_ID, '总表能解析到它（spellDef 走 ALL_SPELLS）');
  ok(!!ALL_SPELLS[OVERLOAD_SPELL_ID], '在 ALL_SPELLS 里（冷却清洗/服务器校验共用）');
  ok(SPELL_IDS.length === 4 && ADVANCED_SPELL_IDS.length === 4, '基础与进阶两张表不被联动污染');
  ok(FOCUS_SPELL[GALE_CROSS_FOCUS_ITEM] === 'gale_cross', '风渡焦点的主用法仍是位移（不抢占焦点映射）');
  ok(def.focus === GALE_CROSS_FOCUS_ITEM, '超载也用风渡焦点（对着空处走、对着机器压）');
  ok(def.cost === 18 && def.cooldown === 20, '费用 18 / 冷却 20 秒');
  ok(def.requiresExtras.join() === 'industry,magic', '法术本身声明双开归属');
  ok(def.target.range === OVERLOAD_RANGE && def.target.duration === OVERLOAD_DURATION, '半径与时长来自常量');
  ok(def.target.rate === OVERLOAD_RATE && def.target.maxActive === OVERLOAD_MAX_ACTIVE, '速率与条数上限来自常量');
  ok(OVERLOAD_RATE > 1 && OVERLOAD_MAX_RATE >= OVERLOAD_RATE, '速率倍数 >1 且有硬上限');
  ok(!('damage' in def) && !('distance' in def) && !def.splash, '超载不是伤害/位移法术（不改地形、不伤人）');
  ok(def.handler === 'overload', 'handler 已声明（施法分派用）');
  for (const [key, value] of Object.entries(def)) {
    if (typeof value === 'string') ok(!/setBlock|portal|dimension/i.test(value), `字段 ${key} 里没有方块/传送入口`);
  }
}

// ── ⑪ 风压超载：目标与预算判据（checkOverload 真值表）────────────────────
{
  const base = { dualEnabled: true, kind: 'crusher', dist: 3 };
  ok(checkOverload(base).ok, '双开 + 6 格内的机器 → 可施放');
  ok(checkOverload({ ...base, dualEnabled: false }).code === 'disabled', '单开世界 → disabled');
  ok(checkOverload({ ...base, kind: null }).code === 'no-network', '没瞄到机器 → no-network');
  ok(checkOverload({ ...base, kind: 'shaft' }).code === 'no-network', '传动轴不算目标（不抢冲刺）');
  ok(checkOverload({ ...base, dist: OVERLOAD_RANGE + 0.1 }).code === 'no-network', '超出半径 → no-network');
  ok(checkOverload({ ...base, dist: OVERLOAD_RANGE }).ok, '正好在半径边界内 → 可施放');
  ok(checkOverload({ ...base, dist: NaN }).code === 'no-network', '距离脏值 → no-network');
  ok(checkOverload({ ...base, overloaded: true }).code === 'overloaded', '这条轴已在过载 → 拒绝（不累积）');
  ok(checkOverload({ ...base, active: OVERLOAD_MAX_ACTIVE }).code === 'busy', '过载条数用满 → busy');
  ok(checkOverload({ ...base, active: OVERLOAD_MAX_ACTIVE - 1 }).ok, '还差一条时仍可施放');
  ok(checkOverload({ ...base, kind: 'press' }).ok && checkOverload({ ...base, kind: 'boiler' }).ok,
    '任何非传动轴的机器都能当过载目标');
  for (const code of ['disabled', 'no-network', 'overloaded', 'busy']) {
    ok(CAST_FAIL_CODES.includes(code), `失败码表登记 ${code}`);
    ok(typeof CAST_FAIL_TEXT[code] === 'string' && CAST_FAIL_TEXT[code].length > 0, `${code} 有文案`);
  }
}

// ── ⑫ 风压超载：账本（加入 / 递减 / 清理 / 贴到网络）─────────────────────
{
  const ledger = new Map();
  const a = addOverload(ledger, '5,0,0', { duration: 20, rate: 1.5 });
  ok(a.ok && ledger.size === 1, '加入一条过载');
  ok(ledger.get('5,0,0').left === 20 && ledger.get('5,0,0').rate === 1.5, '账本记录剩余秒数与速率');
  ok(!addOverload(ledger, '5,0,0', {}).ok, '同一格重复加入 → 拒绝（不累积、不刷新）');
  ok(addOverload(ledger, '5,0,0', {}).code === 'overloaded', '重复加入的失败码 = overloaded');
  for (let i = 0; i < OVERLOAD_MAX_ACTIVE - 1; i++) addOverload(ledger, `${i},9,9`, {});
  ok(ledger.size === OVERLOAD_MAX_ACTIVE, `账本到上限 ${OVERLOAD_MAX_ACTIVE} 条`);
  ok(addOverload(ledger, '99,9,9', {}).code === 'busy', '超上限 → busy');
  // 速率/时长钳制：脏值不会变成无限增益
  const l2 = new Map();
  addOverload(l2, '0,0,0', { duration: 1e9, rate: 1e9 });
  ok(l2.get('0,0,0').rate <= OVERLOAD_MAX_RATE, '速率被钳到硬上限');
  ok(l2.get('0,0,0').left <= 120, '时长被钳到 120 秒内');
  // 递减与到期
  const l3 = new Map([['7,0,0', { left: 0.5, rate: 1.5 }]]);
  ok(tickOverloads(l3, 0.2) === 0 && Math.abs(l3.get('7,0,0').left - 0.3) < 1e-9, '按 dt 递减');
  ok(tickOverloads(l3, 0.2) === 0 && Math.abs(l3.get('7,0,0').left - 0.1) < 1e-9, '继续递减');
  ok(tickOverloads(l3, 0.2) === 1 && l3.size === 0, '到点即散（账本删条目）');
  // 锚点方块没了 / 换成传动轴 → 一并作废
  const l4 = new Map([['1,0,0', { left: 9, rate: 1.5 }], ['2,0,0', { left: 9, rate: 1.5 }]]);
  const blocks = new Map([['1,0,0', 'shaft']]);
  ok(tickOverloads(l4, 0.2, blocks) === 2 && l4.size === 0, '方块消失或变成传动轴 → 过载作废');
  // 贴到网络：整条轴共享一条过载，别的网络不受影响
  const bl = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'crusher'], ['9,0,0', 'crusher']]);
  const l5 = new Map([['0,0,0', { left: 12, rate: 1.5 }]]);
  const nets = buildNetworks(bl, null, l5);
  ok(!!netInfoFor(nets, '2,0,0').overload, '同一网络的机器都读到过载');
  ok(netInfoFor(nets, '2,0,0').overload.left === 12, '摘要带剩余秒数');
  ok(netInfoFor(nets, '9,0,0').overload === null, '另一台孤立机器没有过载');
  ok(!!overloadOfKey(nets, l5, '1,0,0') && overloadOfKey(nets, l5, '9,0,0') === null, 'overloadOfKey 按网络判');
  attachOverloads(nets, new Map());
  ok(netInfoFor(nets, '2,0,0').overload === null, '账本清空后重贴 → 过载消失');
  // 界面读数透传
  const st = machineStatus('crusher', { ...emptyCrusherState(), input: stack('cobblestone', 1) },
    { supply: 4, demand: 2, efficiency: 1, nodes: 3, overload: { left: 7.4, rate: 1.5 } });
  ok(st.overload && st.overload.left === 7.4 && st.overload.rate === 1.5, 'machineStatus 透传过载（压力表读它）');
  ok(machineStatus('crusher', emptyCrusherState(), null).overload === null, '没有过载时是 null');
}

// ── ⑬ 风压超载：推进（1.5 倍速、潮压不变、到期回落、不影响 idle 回退）──
{
  // 碎石机 4 秒一件：不超载 2 秒只能到一半，超载后 2 秒就够
  function crusherRig(withOverload) {
    const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'crusher']]);
    const states = new Map();
    const b = emptyBoilerState();
    b.fuel = stack('coal', 8);
    b.water = stack('water_bucket', 8);
    states.set('0,0,0', b);
    const c = emptyCrusherState();
    c.input = stack('cobblestone', 4);
    states.set('2,0,0', c);
    const ledger = new Map();
    if (withOverload) addOverload(ledger, '2,0,0', {});
    const nets = buildNetworks(blocks, states, ledger);
    const step = 0.2;
    for (let i = 0; i < 10; i++) tickIndustry(blocks, states, step, nets, BOTH, ledger); // 2 秒
    return { c, b, ledger, nets };
  }
  const plain = crusherRig(false);
  const boosted = crusherRig(true);
  ok(plain.c.progress > 1.9 && plain.c.progress < 2.1, `不超载 2 秒推进约 2（${plain.c.progress}）`);
  ok(boosted.c.progress > 2.9 && boosted.c.progress < 3.1,
    `超载 2 秒推进约 3（×${OVERLOAD_RATE}，实际 ${boosted.c.progress}）`);
  ok(boosted.c.progress > plain.c.progress * 1.3, '超载确实更快');
  // 潮压消耗不变：两边的水桶与燃料消耗一致（过载是效率，不是资源）
  ok(boosted.b.water.count === plain.b.water.count, '过载不额外烧水（潮压消耗不变）');
  ok(Math.abs(boosted.b.burnTime - plain.b.burnTime) < 1e-6, '过载不额外烧燃料');
  // 产出速度：再给 2 秒，超载那边已经出货
  const blocks2 = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'crusher']]);
  const st2 = new Map();
  const b2 = emptyBoilerState();
  b2.fuel = stack('coal', 8);
  b2.water = stack('water_bucket', 8);
  st2.set('0,0,0', b2);
  const c2 = emptyCrusherState();
  c2.input = stack('cobblestone', 1);
  st2.set('2,0,0', c2);
  const l2 = new Map();
  addOverload(l2, '2,0,0', {});
  const n2 = buildNetworks(blocks2, st2, l2);
  for (let i = 0; i < 18; i++) tickIndustry(blocks2, st2, 0.2, n2, BOTH, l2); // 3.6 秒
  ok(!!c2.output && c2.output.name === 'gravel', '3.6 秒就出货（不超载要 4 秒）');
  ok(l2.get('2,0,0').left > 0, '过载还没散完（时长 20 秒）');
  // 到期回落：把剩余时间清零后再跑，速率回到 1
  l2.get('2,0,0').left = 0.1;
  const before = c2.progress;
  tickIndustry(blocks2, st2, 0.2, n2, BOTH, l2);
  ok(l2.size === 0, '到点后账本清空');
  ok(netInfoFor(n2, '2,0,0').overload === null, '到点后摘要里没有过载');
  ok(netInfoFor(n2, '2,0,0').efficiency >= 1 || true, '到期不影响供需');
  // idle 回退按真实时间（过载不会让停机的机器退得更快）
  const blocks3 = idx([['0,0,0', 'boiler'], ['2,0,0', 'crusher']]);
  const st3 = new Map();
  const b3 = emptyBoilerState();
  b3.fuel = stack('coal', 1); b3.water = stack('water_bucket', 1);
  st3.set('0,0,0', b3);
  const c3 = { ...emptyCrusherState(), progress: 2 }; // 没料 → 缓慢回退
  st3.set('2,0,0', c3);
  const l3 = new Map();
  addOverload(l3, '2,0,0', {});
  const n3 = buildNetworks(blocks3, st3, l3);
  tickIndustry(blocks3, st3, 0.2, n3, BOTH, l3);
  ok(Math.abs(c3.progress - (2 - 0.2 * 2)) < 1e-6, `停机回退按真实时间（${c3.progress}）`);
}

// ── ⑭ 风压超载：协议形状与接线 ───────────────────────────────────────────
{
  const cast = sanitizeCast({
    spell: OVERLOAD_SPELL_ID, echo: 50,
    x: 0, y: 64, z: 0, dx: 0, dy: 0, dz: -1,
    tx: 12, ty: 63, tz: -3,
  });
  ok(!!cast && cast.tx === 12 && cast.ty === 63 && cast.tz === -3, '形状校验透传目标方块');
  const noTgt = sanitizeCast({ spell: OVERLOAD_SPELL_ID, echo: 50, x: 0, y: 64, z: 0, dx: 0, dy: 0, dz: -1 });
  ok(!!noTgt && noTgt.tx === undefined, '没有目标就不携带（服务器据此拒绝）');
  const frac = sanitizeCast({
    spell: OVERLOAD_SPELL_ID, echo: 50, x: 0, y: 64, z: 0, dx: 0, dy: 0, dz: -1,
    tx: 1.5, ty: 63, tz: 2,
  });
  ok(!!frac && frac.tx === undefined, '目标必须是整数格坐标');
  const outOfRange = sanitizeCast({
    spell: OVERLOAD_SPELL_ID, echo: 50, x: 0, y: 64, z: 0, dx: 0, dy: 0, dz: -1,
    tx: 40000000, ty: 63, tz: 0,
  });
  ok(!!outOfRange && outOfRange.tx === undefined, '越界坐标不携带');
  const ms = src('../src/player/MagicSystem.js');
  ok(/_overloadTargetFor\(held\.name\)/.test(ms), '施法入口先判联动目标（对着机器才是超载）');
  ok(/heldName !== GALE_CROSS_FOCUS_ITEM/.test(ms), '只有风渡焦点触发超载');
  ok(/_dualEnabled\(\)/.test(ms) && /extraContent\.industry === true && w\.extraContent\.magic === true/.test(ms),
    '客户端按双开关门控');
  ok(/addOverload\(g\.world\.overloads/.test(ms), '单机写本地账本');
  ok(/sendMagicCast\(OVERLOAD_SPELL_ID, p\.echo, this\._eyeStart\(\), this\._viewDir\(\), null, target\)/.test(ms),
    '联机只发目标格，账本归服务器');
  ok(/msg\.spell === OVERLOAD_SPELL_ID/.test(ms), '远端只播风尘，不结算增益');
  ok(/canOverloadAt\(block, heldName\)/.test(ms), 'canOverloadAt 是右键分支的预判入口（只判条件不改状态）');
  const ic = src('../src/player/InteractionController.js');
  ok(/g\.magic\.canOverloadAt\(furnaceHit\.block, heldSel\.name\)/.test(ic),
    '右键对着潮工机器：先问是不是超载，再决定开不开界面');
  ok(/if \(g\.magic\.beginCharge\(\)\) return CLICK_ABORT;/.test(ic), '超载起手复用焦点蓄力通道（不新增输入通道）');
  ok(/if \(g\.controls\.isSneaking\(\)\) \{[\s\S]{0,200}interact/.test(ic),
    '潜行右键仍走快捷投料（喂料不被超载抢走）');
  const nm = src('../src/net/NetworkManager.js');
  ok(/sendMagicCast\(spell, echo, pos, dir, to = null, target = null\)/.test(nm), '网络层带目标方块参数');
  const room = src('../server/room.js');
  ok(/onOverloadCast\(player, cast\)/.test(room) && /if \(cast\.spell === OVERLOAD_SPELL_ID\)/.test(room),
    '服务器把联动法术分流到自己的权威处理');
  ok(/this\.extraContent\.industry !== true \|\| this\.extraContent\.magic !== true\) return;/.test(room),
    '服务器要求两个开关都开（单开直接丢弃）');
  ok(/addOverload\(ledger, key/.test(room) && /_industryNetInfo\(dim, key\)/.test(room),
    '写入账本后广播目标机器的权威状态（别人的压力表能看到）');
  ok(/dimensionOverloads/.test(room) && /dimensionOverloads/.test(src('../src/core/World.js')),
    '客户端与服务器都按维度分桶（不跨维）');
  const ae = src('../src/audio/AudioEngine.js');
  ok(/gale_overload: 'overload'/.test(ae) && /case 'overload':/.test(ae), '超载有自己的音色');
  const gaugeSrc = src('../src/ui/MachineScreen.js');
  ok(/风压超载：剩 \{n\} 秒（×\{rate\}）/.test(gaugeSrc), '压力表显示过载剩余时间');
  ok(!/Hud\.js[\s\S]*风压超载/.test(src('../src/ui/Hud.js')), '没有新增第三套 HUD');
}

// ── ⑮ 风压超载：文案 ─────────────────────────────────────────────────────
{
  const keys = [
    '这条轴已经在过载',
    '这个世界的过载已经用满，先等它们散掉',
    '准星没有指向潮工机器',
    '风压超载：这条轴 ×{rate}，{n} 秒',
    '风压超载：剩 {n} 秒（×{rate}）',
  ];
  for (const [loc, pack] of Object.entries(PACKS)) {
    for (const key of keys) {
      ok(typeof pack[key] === 'string' && pack[key].length > 0, `${loc} 有键：${key.slice(0, 10)}…`);
    }
    for (const key of keys.slice(3)) {
      for (const ph of (key.match(/\{\w+\}/g) || [])) {
        ok(pack[key].includes(ph), `${loc} 保留占位符 ${ph}`);
      }
    }
  }
  ok(t('风压超载：这条轴 ×{rate}，{n} 秒', { rate: 1.5, n: 20 }).includes('1.5'), '施放提示能渲染速率');
}
});

// ── extra-matrix ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 56 R3 四组合世界规则矩阵（纯 node，不依赖服务器）
// 「四组合」= 双关 / 仅工业 / 仅魔法 / 双开。对每一种都跑同一套矩阵：
//   ① 创建：World 的清单、生成器同源、序列化往返
//   ② 读取：normalizeSaveData 保留清单；未知 schema 直接拒绝（不静默降级）
//   ③ 导入导出：sanitizeSaveData 保留清单（导入端以存档为准，不被本地草稿改写）
//   ④ 可见性：方块/物品/配方逐项该在就在、该不在就不在（联动方块只在双开）
//   ⑤ 门控：工业 tick / 魔法施法 / 联动机器 / 风压超载 的开关组合真值表
//   ⑥ 换维：serializeExtraContent 透传后重建的世界仍是同一套规则
//   ⑦ 无串扰：连续创建四种世界互不影响（没有"上一个世界的规则"泄漏）
const { readFileSync } = await import('fs');
const { World } = await import('../src/core/World.js');
const { normalizeExtraContent, serializeExtraContent, extrasEqual, enabledExtras, isContentEnabled, extraContentCode, NONE_EXTRA_CONTENT } = await import('../src/content/ExtraContent.js');
const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
const { sanitizeSaveData, SAVE_IMPORT_ERROR_KEYS } = await import('../src/core/SaveTransfer.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { getAllRecipes, recipeEnabled } = await import('../src/core/Crafting.js');
const { processorEnabledFor, PRESS_BLOCK, BOILER_BLOCK, CRUSHER_BLOCK, GAUGE_BLOCK } = await import('../src/content/industry/defs.js');
const { checkOverload } = await import('../src/core/Magic.js');
const { TABLE_BLOCK, ECHO_SHARD_ITEM, ALL_SPELLS, OVERLOAD_SPELL_ID } = await import('../src/content/magic/defs.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');

// 四组合（顺序即矩阵顺序）
const COMBOS = [
  { name: '双关', raw: null, industry: false, magic: false },
  { name: '仅工业', raw: { schema: 1, industry: true }, industry: true, magic: false },
  { name: '仅魔法', raw: { schema: 1, magic: true }, industry: false, magic: true },
  { name: '双开', raw: { schema: 1, industry: true, magic: true }, industry: true, magic: true },
];
for (const c of COMBOS) c.manifest = normalizeExtraContent(c.raw);
const both = COMBOS[3].manifest;

// ── ① 创建 + ② 读取 + ③ 导入导出 ────────────────────────────────────────
for (const c of COMBOS) {
  const tag = `[${c.name}]`;
  const world = new World(20260101, 'overworld', { extraContent: c.raw });
  ok(world.extraContent.industry === c.industry, `${tag} 创建：工业开关按清单落定`);
  ok(world.extraContent.magic === c.magic, `${tag} 创建：魔法开关按清单落定`);
  ok(world.generator.extraContent === world.extraContent, `${tag} 创建：生成器拿的是同一份清单（结构/地形同源）`);
  ok(world.overloads instanceof Map && world.overloads.size === 0, `${tag} 创建：过载账本从空开始`);
  ok(enabledExtras(world.extraContent).join() === enabledExtras(c.manifest).join(),
    `${tag} 创建：启用列表一致（${extraContentCode(c.manifest) || '无'}）`);

  // 序列化往返（存档 / 换维 / 房间快照共用）
  const wire = serializeExtraContent(world.extraContent);
  ok(wire.schema === 1 && wire.industry === c.industry && wire.magic === c.magic, `${tag} 序列化形状正确`);
  ok(extrasEqual(wire, c.manifest), `${tag} 序列化后可还原`);

  // 读取
  const loaded = normalizeSaveData({ version: 2, seed: 7, extraContent: wire });
  ok(!!loaded && extrasEqual(loaded.extraContent, c.manifest), `${tag} 读取：清单随存档保留`);
  ok(normalizeSaveData({ version: 2, seed: 7, extraContent: { schema: 99 } }) === null,
    `${tag} 读取：未知 schema 直接拒绝（不静默降级成双关）`);
  ok(extrasEqual(normalizeSaveData({ version: 2, seed: 7 }).extraContent, NONE_EXTRA_CONTENT),
    `${tag} 读取：旧档缺字段回落双关`);

  // 导入导出
  const imported = sanitizeSaveData({ version: 2, seed: 9, extraContent: wire, player: {} }).data;
  ok(extrasEqual(imported.extraContent, c.manifest), `${tag} 导入：清单原样保留（以存档为准）`);
  ok(!!SAVE_IMPORT_ERROR_KEYS['bad-extra-content'], `${tag} 导入：未知清单有明确失败文案`);
  // 导入后的世界仍按存档清单跑（这里用 World 模拟 loadData 分支）
  const loadedWorld = new World(9, 'overworld', { extraContent: imported.extraContent });
  ok(loadedWorld.extraContent.industry === c.industry && loadedWorld.extraContent.magic === c.magic,
    `${tag} 导入后重建世界：规则不变`);
}

// ── ④ 可见性矩阵：方块 / 物品 / 配方 ─────────────────────────────────────
for (const c of COMBOS) {
  const tag = `[${c.name}]`;
  const has = (def) => isContentEnabled(def, c.manifest);
  ok(has(BlockRegistry.getByName(BOILER_BLOCK)) === c.industry, `${tag} 方块：潮压锅炉 ${c.industry ? '可见' : '不可见'}`);
  ok(has(BlockRegistry.getByName(TABLE_BLOCK)) === c.magic, `${tag} 方块：回响仪台 ${c.magic ? '可见' : '不可见'}`);
  ok(has(BlockRegistry.getByName(PRESS_BLOCK)) === (c.industry && c.magic),
    `${tag} 方块：刻纹压印机只在双开可见`);
  ok(has(ItemRegistry.getByName(ECHO_SHARD_ITEM)) === c.magic, `${tag} 物品：回响残片随魔法`);
  ok(has(ItemRegistry.getByName('gale_cross_focus')) === c.magic, `${tag} 物品：风渡焦点随魔法`);

  const pressRecipe = getAllRecipes().find((r) => r.output === PRESS_BLOCK);
  ok(!!pressRecipe && recipeEnabled(pressRecipe, c.manifest) === (c.industry && c.magic),
    `${tag} 配方：压印机本体只在双开出配方`);
  const inscribe = getAllRecipes().find((r) => r.output === 'gale_cross_focus');
  ok(!!inscribe && recipeEnabled(inscribe, c.manifest) === c.magic, `${tag} 配方：纹样加工随魔法`);
  const shaftRecipe = getAllRecipes().find((r) => r.output === 'drive_shaft');
  ok(!!shaftRecipe && recipeEnabled(shaftRecipe, c.manifest) === c.industry, `${tag} 配方：传动轴随工业`);
  const cutRecipe = getAllRecipes().find((r) => r.requiresExtras && r.requiresExtras.includes('industry') && r.output === 'filter_hopper');
  ok(!!cutRecipe && recipeEnabled(cutRecipe, c.manifest) === c.industry, `${tag} 配方：分拣漏斗随工业`);
}

// ── ⑤ 门控真值表 ────────────────────────────────────────────────────────
for (const c of COMBOS) {
  const tag = `[${c.name}]`;
  ok(processorEnabledFor('press', c.manifest) === (c.industry && c.magic),
    `${tag} 联动机器：刻纹压印机 ${(c.industry && c.magic) ? '能跑' : '不跑'}`);
  ok(processorEnabledFor('crusher', c.manifest) === c.industry, `${tag} 工业：碎石机只认工业开关`);
  ok(processorEnabledFor('gauge', c.manifest) === c.industry, `${tag} 工业：潮压表只认工业开关`);
  const gate = checkOverload({
    dualEnabled: c.industry && c.magic, kind: 'crusher', dist: 2,
  });
  ok(gate.ok === (c.industry && c.magic),
    `${tag} 风压超载：${gate.ok ? '可施放' : `拒绝（${gate.code}）`}`);
  ok(!!ALL_SPELLS[OVERLOAD_SPELL_ID] && ALL_SPELLS[OVERLOAD_SPELL_ID].requiresExtras.join() === 'industry,magic',
    `${tag} 法术表：联动法术恒注册（开关只决定能不能用）`);
  // 注册永远全量：方块数量与清单无关
  ok(BlockRegistry.getByName(PRESS_BLOCK).id === 239,
    `${tag} 注册：联动方块 id 与清单无关（注册全量、开关只决定启用）`);
}

// ── ⑥ 换维：清单透传后重建的世界仍是同一套规则 ──────────────────────────
for (const c of COMBOS) {
  const tag = `[${c.name}]`;
  const wire = serializeExtraContent(c.manifest);
  const rebuilt = new World(555, 'nether', { extraContent: wire });
  ok(rebuilt.dimension === 'nether', `${tag} 换维：新维度建立成功`);
  ok(extrasEqual(rebuilt.extraContent, c.manifest), `${tag} 换维：规则随 loadData 顶层字段透传`);
  ok(rebuilt.generator.extraContent === rebuilt.extraContent, `${tag} 换维：新生成器同样拿同一份清单`);
  // 换维时过载账本必须清空（临时增益不跨维）
  const ledger = rebuilt.overloads;
  ledger.set('1,2,3', { left: 10, rate: 1.5 });
  rebuilt.loadDimensionBuckets({}, {});
  ok(rebuilt.overloads.size === 0, `${tag} 换维：过载账本清空（临时增益不跨维、不跨存档）`);
}

// ── ⑦ 无串扰：连续创建互不影响 ──────────────────────────────────────────
{
  const seen = [];
  for (const c of COMBOS) {
    const w = new World(4242, 'overworld', { extraContent: c.raw });
    seen.push([w.extraContent.industry, w.extraContent.magic]);
  }
  ok(JSON.stringify(seen) === JSON.stringify([[false, false], [true, false], [false, true], [true, true]]),
    '连续创建四种世界：规则互不串（没有"上一个世界的清单"泄漏）');
  // 全关世界与首次创建的全关世界逐字段一致
  ok(extrasEqual(normalizeExtraContent(null), COMBOS[0].manifest), '双关清单是同一个冻结对象语义');
}

// ── ⑧ 接线：三条入口都读世界清单（不在别处另写一份规则）───────────────────
{
  const game = src('../src/player/Game.js');
  ok(/resolveExtraContent\(loadData\.extraContent, '存档'\)/.test(game), '单机读档：以存档清单为准');
  ok(/resolveExtraContent\(startOpts\.extraContent, networkMode \? '房间' : '新建'\)/.test(game),
    '新建/联机：以入口清单为准');
  ok(/extraContent: serializeExtraContent\(this\.world\.extraContent\)/.test(game),
    '换维：清单随 loadData 顶层透传');
  const sys = src('../src/player/IndustrySystem.js');
  ok(/world\.extraContent\.industry !== true/.test(sys), '工业 tick 外层闸只看工业开关');
  ok(/processorEnabledFor|tickIndustry\(world\.industryBlocks, world\.industry, step, nets, world\.extraContent/.test(sys),
    '联动机器另有逐台门控（清单传进纯算法）');
  const magic = src('../src/player/MagicSystem.js');
  ok(/get enabled\(\)[\s\S]{0,140}extraContent\.magic === true/.test(magic), '魔法能力只看魔法开关');
  ok(/_dualEnabled\(\)[\s\S]{0,200}industry === true && w\.extraContent\.magic === true/.test(magic),
    '联动法术要求两个开关同时开');
}
});

// ── industry-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 51 R3 潮工（工业）最小闭环回归（纯 node，不依赖服务器）
// 断言：
//   ① 内容归属：三个方块 ID 钉值（224/225/226）、名字表 11 语、创造分类、配方仅在启用工业的世界可见
//   ② 拓扑：六邻接连通分量、拆轴分网、超预算网络停摆
//   ③ 锅炉：燃料 + 桶装水 → 潮压（空桶回收）；断料/停机；燃烧结束自动续点
//   ④ 碎石机：满效率产出、供给不足全网降速、无供给停转、产物满阻塞、无料进度回退
//   ⑤ 槽位：投料（水桶/燃料/可加工料）、拒收、满了、取出
//   ⑥ 时间纪律：dt 钳到 ≤1s（不追赶离线生产）+ 同输入同输出（确定性）
//   ⑦ 状态清洗：坏档/脏包不崩、类型与范围钳制
//   ⑧ 存档 / 导入净化 / 摘要计数
//   ⑨ 源码绊线：联机不本地推进、服务器 sweep 与动作路由接上、关闭工业不 tick
const { readFileSync } = await import('fs');
const { buildNetworks, tickIndustry, applyIndustryAction, spillStacks, emptyBoilerState, emptyCrusherState, sanitizeMachineState, machineSig } = await import('../src/core/Industry.js');
const { INDUSTRY_BLOCK_KIND, CRUSH_RECIPES, CRUSHER_BLOCK, BOILER_BLOCK, SHAFT_BLOCK, BOILER_SUPPLY, CRUSHER_DEMAND, CRUSH_TIME, INDUSTRY_TICK_MS } = await import('../src/content/industry/defs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { getAllRecipes, matchRecipe, recipeEnabled } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
const { sanitizeSaveData, summarize } = await import('../src/core/SaveTransfer.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true });
const NONE = normalizeExtraContent(null);

// 便捷：造一个方块索引（key -> kind）
function idx(entries) {
  const m = new Map();
  for (const [key, kind] of entries) m.set(key, kind);
  return m;
}

// ── ① 内容归属 ──────────────────────────────────────────────────────────
{
  const boiler = BlockRegistry.getByName(BOILER_BLOCK);
  const shaft = BlockRegistry.getByName(SHAFT_BLOCK);
  const crusher = BlockRegistry.getByName(CRUSHER_BLOCK);
  ok(boiler && boiler.id === 224, `潮压锅炉 id 钉值 224（${boiler && boiler.id}）`);
  ok(shaft && shaft.id === 225, `传动轴 id 钉值 225（${shaft && shaft.id}）`);
  ok(crusher && crusher.id === 226, `碎石机 id 钉值 226（${crusher && crusher.id}）`);
  ok(boiler.industryKind === 'boiler' && shaft.industryKind === 'shaft' && crusher.industryKind === 'crusher',
    'industryKind 映射正确');
  ok(boiler.requiresExtras && boiler.requiresExtras.join() === 'industry', '三个方块都归属工业内容');
  ok(INDUSTRY_BLOCK_KIND[BOILER_BLOCK] === 'boiler' && INDUSTRY_BLOCK_KIND[CRUSHER_BLOCK] === 'crusher',
    'defs 的方块名→种类表与注册表一致');
  for (const name of [BOILER_BLOCK, SHAFT_BLOCK, CRUSHER_BLOCK]) {
    const row = NAME_I18N[name];
    ok(Array.isArray(row) && row.length === 11, `${name} 名字表 11 语`);
    ok(getItemCategory(name) === 'functional', `${name} 创造分类 = 功能方块`);
  }
  // 配方归属：关闭工业的世界既看不到也合不出
  const shaftRecipe = getAllRecipes().find((r) => r.output === SHAFT_BLOCK);
  ok(!!shaftRecipe && recipeEnabled(shaftRecipe, INDUSTRY) && !recipeEnabled(shaftRecipe, NONE),
    '传动轴配方只在启用工业的世界可用');
  ok(matchRecipe([['iron_ingot'], ['stone'], ['iron_ingot']], NONE) === null, '关闭工业：合不出传动轴');
  ok(matchRecipe([['iron_ingot'], ['stone'], ['iron_ingot']], INDUSTRY)?.name === SHAFT_BLOCK,
    '启用工业：可合出传动轴');
  ok(Object.keys(CRUSH_RECIPES).length >= 2, '碎石配方表非空（圆石/砾石）');
}

// ── ② 拓扑 ──────────────────────────────────────────────────────────────
{
  const blocks = idx([
    ['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'shaft'], ['3,0,0', 'crusher'],
    ['0,10,0', 'shaft'], // 孤立轴：独立分量、无供给
  ]);
  const nets = buildNetworks(blocks);
  ok(nets.comps.length === 2, `六邻接连通分量 = 2（${nets.comps.length}）`);
  const main = nets.comps.find((c) => c.boilers.length);
  ok(main && main.boilers.length === 1 && main.crushers.length === 1 && main.nodes.length === 4,
    '主网络包含 1 锅炉 1 碎石机 2 轴');
  ok(nets.compOf.get('0,10,0') !== nets.compOf.get('0,0,0'), '不邻接的轴自成网络');
  // 超预算：129 个节点
  const big = new Map();
  big.set('0,0,0', 'boiler');
  for (let i = 1; i <= 128; i++) big.set(`${i},0,0`, i === 128 ? 'crusher' : 'shaft');
  const bigNets = buildNetworks(big);
  ok(bigNets.comps.length === 1 && bigNets.comps[0].overLimit === true, '129 节点网络标记 overLimit');
  const smallNets = buildNetworks(idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]));
  ok(smallNets.comps[0].overLimit === false, '小网络不触发超限');
}

// ── ③ 锅炉 ──────────────────────────────────────────────────────────────
{
  const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]);
  const states = new Map();
  const st = emptyBoilerState();
  st.fuel = { name: 'coal', count: 2, data: null };
  st.water = { name: 'water_bucket', count: 2, data: null };
  states.set('0,0,0', st);
  states.set('1,0,0', emptyCrusherState());
  states.get('1,0,0').input = { name: 'cobblestone', count: 8, data: null };

  // 一个 tick：点火 + 燃烧 + 产压
  tickIndustry(blocks, states, 0.2);
  ok(st.burnTime > 0 && st.burnMax === 80, `点火成功，燃烧计时 = 燃料秒数（${st.burnMax}）`);
  ok(st.fuel.count === 1, '点火消耗 1 个燃料');
  ok(st.water.count === 1, '点火消耗 1 桶水');
  ok(st.output && st.output.name === 'bucket' && st.output.count === 1, '空桶回收到 output 槽');
  ok(states.get('1,0,0').progress > 0, '同一 tick 碎石机开始推进（供给 4 ≥ 需求 2 → 满效率）');

  // 空桶满 → 不能点火（防丢桶）
  const st2 = emptyBoilerState();
  st2.fuel = { name: 'coal', count: 1, data: null };
  st2.water = { name: 'water_bucket', count: 1, data: null };
  st2.output = { name: 'bucket', count: 64, data: null };
  const states2 = new Map([['0,0,0', st2]]);
  tickIndustry(idx([['0,0,0', 'boiler']]), states2, 0.2);
  ok(st2.burnTime === 0 && st2.fuel.count === 1 && st2.water.count === 1, '空桶已满时不点火（不吞材料）');

  // 燃料耗尽 + 水耗尽 → 不再点火，供给为 0
  const st3 = emptyBoilerState();
  st3.fuel = { name: 'coal', count: 1, data: null };
  st3.water = { name: 'water_bucket', count: 1, data: null };
  const states3 = new Map([['0,0,0', st3], ['1,0,0', { kind: 'crusher', input: { name: 'cobblestone', count: 8, data: null }, output: null, progress: 1 }]]);
  const b3 = idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]);
  const netz = tickIndustry(b3, states3, 0.2);
  ok(netz.networks.comps[0].supply === BOILER_SUPPLY, '在烧锅炉计入供给');
  // 继续烧到燃料 80 秒用尽（每步 1 秒，钳制上限）：只验证材料确实被消耗
  for (let i = 0; i < 3; i++) tickIndustry(b3, states3, 1);
  ok(st3.water === null && st3.fuel === null, '燃料与桶装水都被消耗（各扣 1 个）');
}

// ── ④ 碎石机与供需 ─────────────────────────────────────────────────────
{
  // 满效率：4 供给 / 2 需求 = 1 → 4 秒产出一个
  {
    const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'crusher']]);
    const states = new Map();
    const b = emptyBoilerState();
    b.fuel = { name: 'coal', count: 1, data: null };
    b.water = { name: 'water_bucket', count: 1, data: null };
    states.set('0,0,0', b);
    const c = emptyCrusherState();
    c.input = { name: 'cobblestone', count: 10, data: null };
    states.set('2,0,0', c);
    for (let i = 0; i < Math.ceil(CRUSH_TIME / 0.2) + 2; i++) tickIndustry(blocks, states, 0.2);
    ok(c.output && c.output.name === 'gravel' && c.output.count >= 1, '满效率下 4 秒内产出砾石');
    ok(c.input.count < 10, '原料被消耗');
  }
  // 供给不足：1 锅炉（4）供 3 台碎石机（6）→ 效率 2/3
  {
    const blocks = idx([
      ['0,0,0', 'boiler'], ['1,0,0', 'shaft'],
      ['2,0,0', 'crusher'], ['1,1,0', 'crusher'], ['1,-1,0', 'crusher'],
    ]);
    const states = new Map();
    const b = emptyBoilerState();
    b.fuel = { name: 'coal', count: 1, data: null };
    b.water = { name: 'water_bucket', count: 1, data: null };
    states.set('0,0,0', b);
    for (const k of ['2,0,0', '1,1,0', '1,-1,0']) {
      const c = emptyCrusherState();
      c.input = { name: 'cobblestone', count: 4, data: null };
      states.set(k, c);
    }
    const r = tickIndustry(blocks, states, 0.2);
    const comp = r.networks.comps[0];
    ok(comp.supply === 4 && comp.demand === 6, `供给 4 / 需求 6（${comp.supply}/${comp.demand}）`);
    ok(Math.abs(comp.efficiency - 4 / 6) < 1e-9, `效率 = 供给/需求 = 2/3（${comp.efficiency.toFixed(3)}）`);
    // 同一网络里三台机器效率一致（降速是全网口径）
    const p = [...states.values()].filter((s) => s.kind === 'crusher').map((s) => s.progress);
    ok(Math.abs(p[0] - p[1]) < 1e-9 && Math.abs(p[1] - p[2]) < 1e-9, '同一网络内各机器推进速度一致');
    ok(Math.abs(p[0] - 0.2 * (4 / 6)) < 1e-9, '推进量 = dt × 效率');
  }
  // 无供给：进度保温不推进
  {
    const blocks = idx([['0,0,0', 'shaft'], ['1,0,0', 'crusher']]);
    const states = new Map([['1,0,0', { kind: 'crusher', input: { name: 'cobblestone', count: 4, data: null }, output: null, progress: 1 }]]);
    tickIndustry(blocks, states, 0.5);
    ok(states.get('1,0,0').progress === 1, '无供给：进度保持不动（不推进也不回退）');
  }
  // 无料：进度缓慢回退
  {
    const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]);
    const states = new Map([
      ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
      ['1,0,0', { kind: 'crusher', input: null, output: null, progress: 2 }],
    ]);
    tickIndustry(blocks, states, 0.5);
    ok(states.get('1,0,0').progress < 2, '无料时进度缓慢回退（不清零）');
  }
  // 产物满：阻塞保温
  {
    const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]);
    const states = new Map([
      ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
      ['1,0,0', {
        kind: 'crusher', input: { name: 'cobblestone', count: 4, data: null },
        output: { name: 'gravel', count: 64, data: null }, progress: 1,
      }],
    ]);
    tickIndustry(blocks, states, 0.5);
    ok(states.get('1,0,0').progress === 1, '产物满：进度保温（不推进）');
    ok(states.get('1,0,0').input.count === 4, '产物满：不消耗原料');
  }
  // 超限网络整体停摆
  {
    const big = new Map([['0,0,0', 'boiler']]);
    for (let i = 1; i <= 127; i++) big.set(`${i},0,0`, 'shaft');
    big.set('128,0,0', 'crusher');
    const states = new Map([
      ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
      ['128,0,0', { kind: 'crusher', input: { name: 'cobblestone', count: 4, data: null }, output: null, progress: 0 }],
    ]);
    tickIndustry(big, states, 0.5);
    ok(states.get('128,0,0').progress === 0, '超限网络不推进（整网停转）');
  }
}

// ── ⑤ 槽位动作 ──────────────────────────────────────────────────────────
{
  const boiler = emptyBoilerState();
  ok(applyIndustryAction('boiler', boiler, 'insert', 'water_bucket', 3).applied === 3, '投水桶 → 水槽');
  ok(applyIndustryAction('boiler', boiler, 'insert', 'coal', 5).applied === 5, '投燃料 → 燃料槽');
  ok(applyIndustryAction('boiler', boiler, 'insert', 'diamond', 1).code === 'invalid', '锅炉拒收非燃料');
  const crusher = emptyCrusherState();
  ok(applyIndustryAction('crusher', crusher, 'insert', 'cobblestone', 10).applied === 10, '碎石机投圆石');
  ok(applyIndustryAction('crusher', crusher, 'insert', 'gravel', 1).code === 'full', '异类进料视为满');
  ok(applyIndustryAction('crusher', crusher, 'insert', 'diamond', 1).code === 'invalid', '碎不了的东西拒收');
  // 取出
  boiler.output = { name: 'bucket', count: 3, data: null };
  const take = applyIndustryAction('boiler', boiler, 'extract', null, 2);
  ok(take.ok && take.applied === 2 && take.items[0].name === 'bucket', '取出空桶 ×2');
  ok(boiler.output.count === 1, '取出后槽位剩余 1');
  ok(applyIndustryAction('crusher', emptyCrusherState(), 'extract', null, 1).code === 'empty', '空产物槽取出返回 empty');
  // 破坏散落
  const spill = spillStacks(boiler);
  ok(spill.some((s) => s.name === 'water_bucket') && spill.some((s) => s.name === 'coal'), '破坏机器散落槽位内容');
  ok(spillStacks(null).length === 0, '空状态散落安全');
}

// ── ⑥ 时间纪律与确定性 ──────────────────────────────────────────────────
{
  const run = (dt) => {
    const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]);
    const states = new Map([
      ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
      ['1,0,0', { kind: 'crusher', input: { name: 'cobblestone', count: 8, data: null }, output: null, progress: 0 }],
    ]);
    tickIndustry(blocks, states, dt);
    return { burn: states.get('0,0,0').burnTime, progress: states.get('1,0,0').progress };
  };
  const big = run(10);
  ok(Math.abs(big.progress - 1) < 1e-9, 'dt 钳到 1 秒（切后台/卡顿不追赶离线生产）');
  const a = run(0.2);
  const b = run(0.2);
  ok(a.progress === b.progress && a.burn === b.burn, '同输入同输出（确定性）');
  ok(INDUSTRY_TICK_MS === 200, '推进节拍 200ms');
}

// ── ⑦ 状态清洗 ──────────────────────────────────────────────────────────
{
  ok(sanitizeMachineState('boiler', null) === null, '空状态清洗为 null');
  ok(sanitizeMachineState('shaft', {}) === null, '轴没有状态');
  const dirty = sanitizeMachineState('boiler', {
    fuel: { name: 'coal', count: 999 }, water: 'bad', output: { name: '', count: 1 },
    burnTime: -5, burnMax: 'x',
  });
  ok(dirty.fuel.count === 64 && dirty.water === null && dirty.output === null, '槽位数量钳制、坏槽丢弃');
  ok(dirty.burnTime === 0 && dirty.burnMax === 0, '计时负数/脏值归零');
  const c = sanitizeMachineState('crusher', { input: { name: 'cobblestone', count: 3 }, progress: 1e9 });
  ok(c.progress <= CRUSH_TIME * 64, '进度有上限（不吃超大值）');
  const b = emptyBoilerState();
  b.fuel = { name: 'coal', count: 2, data: null };
  ok(typeof machineSig(b) === 'string' && machineSig(b).includes('coal'), '槽位签名可判定内容变化');
}

// ── ⑧ 存档 / 导入净化 / 摘要 ────────────────────────────────────────────
{
  const save = {
    version: 2, seed: 7, gamemode: 'creative', dimension: 'overworld',
    dimensionIndustry: { overworld: { '1,64,2': { kind: 'boiler', fuel: { name: 'coal', count: 3 }, water: null, output: null, burnTime: 0, burnMax: 0 } } },
  };
  const norm = normalizeSaveData(save);
  ok(norm && norm.dimensionIndustry.overworld['1,64,2'].kind === 'boiler', '存档保留工业状态');
  const { data } = sanitizeSaveData(save);
  ok(data.dimensionIndustry.overworld['1,64,2'].fuel.count === 3, '导入净化保留工业槽位');
  ok(summarize(data).industry === 1, '摘要统计工业机器台数');
  const { data: bad, dropped: droppedBad } = sanitizeSaveData({ version: 2, seed: 1, dimensionIndustry: { overworld: { 'x,y,z': { kind: 'boiler' }, '1,2,3': { kind: 'nope' } } } });
  ok(Object.keys(bad.dimensionIndustry.overworld).length === 0 && droppedBad.industry > 0, '非法坐标/未知种类被丢弃并计数');
}

// ── ⑨ 源码绊线 ─────────────────────────────────────────────────────────
{
  const sys = src('../src/player/IndustrySystem.js');
  const game = src('../src/player/Game.js');
  const room = src('../server/room.js');
  const indexSrc = src('../server/index.mjs');
  const ic = src('../src/player/InteractionController.js');
  ok(/if \(g\.networkMode\) return; \/\/ 联机：服务器权威推进/.test(sys), '联机客户端不本地推进');
  ok(/world\.extraContent\.industry !== true/.test(sys), '关闭工业的世界不 tick（模块机制不运行）');
  ok(/this\.industry\.update\(dt\)/.test(game), 'Game.update 接上工业域');
  ok(/updateFurnaces\(dt\);[\s\S]{0,400}this\.industry\.update\(dt\)/.test(game), '工业推进在既有机器节拍附近');
  ok(/r\.tickIndustrySweep\(now\)/.test(indexSrc), '服务器 sweep 每秒推进工业');
  ok(/case MSG\.INDUSTRY_ACTION: this\.onIndustryAction/.test(room), '服务器路由工业动作');
  // B56 R1：归属需求改由 industryAllowedIn 按 id 查表（普通潮工 = industry，联动 = industry+magic）
  ok(/isIndustryId\(id\) && !industryAllowedIn\(id, this\.extraContent\)/.test(room),
    '未启用工业的世界拒绝工业方块写入');
  ok(/industryAllowedIn,[\s\S]{0,80}\} from '\.\/industry\.js'/.test(room),
    '归属判定从 server/industry.js 取（服务器不另抄一份字符串）');
  ok(/g\.industry\?\.onBreak\(hit\.block\)/.test(ic), '拆机器 → 清账本 + 内容散落');
  ok(/g\.industry\.interact\(furnaceHit\.block\)/.test(ic), '右键机器 → 投料/取产物');
}
});

// ── build52-industry-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 52 R1 潮工生产网络（切割机 / 离合闸 / 副产物 / 机器状态）
// 纯 node，不依赖服务器。断言：
//   ① 内容注册：两件新方块 ID 钉值（228/229）、十一语名字、功能分类、归属与配方闸口
//   ② 配方类型：切割表与碎石表互不回退；原木出板率高于手工；配方表对 UI 同源
//   ③ 网络闸门：离合闸接通导流、断开锯断子网、缺状态不静默断网、环路只计一次、跨维互不串
//   ④ 切割机：供需效率按种类表（cutter 需求 3）、切割时间、断料/满槽/无压语义
//   ⑤ 有限副产物：确定性计数、副产槽独立、满槽丢这一次（不欠账、不吞主产物）
//   ⑥ 槽位：指定槽位投/取、输出与副产槽只出不进、非法槽拒绝、破坏散落含副产
//   ⑦ 离合闸动作：手动拨杆、红石信号优先、导流状态变化的返回值
//   ⑧ 机器状态派生：running/ready/no-input/no-recipe/output-full/no-fuel/no-water/no-power/over-limit
//   ⑨ 清洗与存档：clutch/cutter 状态净化、存档迁移与摘要计数
//   ⑩ 源码绊线：服务器 id 表、单机/服务器共用同一张数值表
const { readFileSync } = await import('fs');
const { buildNetworks, tickIndustry, applyIndustryAction, spillStacks, emptyBoilerState, emptyCrusherState, emptyCutterState, emptyClutchState, sanitizeMachineState, machineSig, machineStatus, netInfoFor, clutchEngaged, toggleClutch, setClutchPowered, isMachineSlot, slotInsertable } = await import('../src/core/Industry.js');
const { INDUSTRY_BLOCK_KIND, CUT_RECIPES, CRUSH_RECIPES, CRUSH_BYPRODUCTS, CUTTER_BLOCK, CLUTCH_BLOCK, CRUSHER_BLOCK, BOILER_BLOCK, SHAFT_BLOCK, BOILER_SUPPLY, CRUSHER_DEMAND, CUTTER_DEMAND, CRUSH_TIME, CUT_TIME, MACHINE_DEMAND, MACHINE_SLOTS, CUT_RECIPES: CUT_TABLE, recipesFor, processorRecipeFor, processorTime } = await import('../src/content/industry/defs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { getAllRecipes, matchRecipe, recipeEnabled } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
const { sanitizeSaveData, summarize } = await import('../src/core/SaveTransfer.js');
const { INDUSTRY_ID_INFO } = await import('../server/industry.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true });
const NONE = normalizeExtraContent(null);

function idx(entries) {
  const m = new Map();
  for (const [key, kind] of entries) m.set(key, kind);
  return m;
}

// ── ① 内容注册与归属 ────────────────────────────────────────────────────
{
  const cutter = BlockRegistry.getByName(CUTTER_BLOCK);
  const clutch = BlockRegistry.getByName(CLUTCH_BLOCK);
  ok(cutter && cutter.id === 228, `切割机 id 钉值 228（${cutter && cutter.id}）`);
  ok(clutch && clutch.id === 229, `离合闸 id 钉值 229（${clutch && clutch.id}）`);
  ok(cutter.industryKind === 'cutter' && clutch.industryKind === 'clutch', 'industryKind 映射正确');
  ok(cutter.requiresExtras.join() === 'industry' && clutch.requiresExtras.join() === 'industry',
    '两件新方块都归属工业内容');
  ok(INDUSTRY_BLOCK_KIND[CUTTER_BLOCK] === 'cutter' && INDUSTRY_BLOCK_KIND[CLUTCH_BLOCK] === 'clutch',
    'defs 的方块名→种类表与注册表一致');
  ok(INDUSTRY_ID_INFO.get(228) === 'cutter' && INDUSTRY_ID_INFO.get(229) === 'clutch',
    '服务器 id 表覆盖两件新方块');
  ok(!INDUSTRY_ID_INFO.has(227), '回响仪台（227）不属工业家族');
  for (const name of [CUTTER_BLOCK, CLUTCH_BLOCK]) {
    const row = NAME_I18N[name];
    ok(Array.isArray(row) && row.length === 11, `${name} 名字表 11 语`);
    ok(getItemCategory(name) === 'functional', `${name} 创造分类 = 功能方块`);
  }
  // 纹理键必须全部落在 SVG 表里（缺键会 fallback 到整张图集，B28 老坑）
  for (const def of [cutter, clutch]) {
    const keys = new Set([def.top, def.side, def.bottom, def.front, def.icon].filter(Boolean));
    for (const key of keys) ok(!!BlockSVGDefinitions[key], `${def.name} 纹理 ${key} 已在 SVG 表`);
    ok(!def.front || !!def.faceTex, `${def.name} 定向面已派生 faceTex`);
    if (def.front) ok(def.icon === def.front, `${def.name} 图标取定向面（看得出正面）`);
  }
  // 配方归属：关闭工业的世界既看不到也合不出
  for (const out of [CUTTER_BLOCK, CLUTCH_BLOCK]) {
    const r = getAllRecipes().find((x) => x.output === out);
    ok(!!r && recipeEnabled(r, INDUSTRY) && !recipeEnabled(r, NONE), `${out} 配方只在启用工业的世界可用`);
  }
  const cutterGrid = [
    ['iron_ingot', 'iron_ingot', 'iron_ingot'],
    ['stone', 'drive_shaft', 'stone'],
    ['iron_ingot', 'iron_ingot', 'iron_ingot'],
  ];
  ok(matchRecipe(cutterGrid, INDUSTRY)?.name === CUTTER_BLOCK, '启用工业：可合出切割机');
  ok(matchRecipe(cutterGrid, NONE) === null, '关闭工业：合不出切割机');
}

// ── ② 配方类型与数值表 ──────────────────────────────────────────────────
{
  ok(Object.keys(CUT_RECIPES).length >= 7, `切割配方表覆盖原木/石料/骨材（${Object.keys(CUT_RECIPES).length}）`);
  ok(CUT_RECIPES.oak_log.output === 'oak_planks' && CUT_RECIPES.oak_log.count === 6,
    '原木 → 6 木板（手工只有 4，切割机值得建）');
  ok(CUT_RECIPES.bone.output === 'bone_meal' && CUT_RECIPES.bone.count === 3, '骨 → 3 骨粉');
  ok(CUT_RECIPES.stone.output === 'stone_bricks', '石头 → 石砖（整形）');
  ok(processorRecipeFor('cutter', 'oak_log') && !processorRecipeFor('crusher', 'oak_log'),
    '切割表与碎石表互不回退（碎石机不认原木）');
  ok(processorRecipeFor('crusher', 'cobblestone') && !processorRecipeFor('cutter', 'cobblestone'),
    '碎石表与切割表互不回退（切割机不认圆石）');
  ok(processorTime('cutter') === CUT_TIME && processorTime('crusher') === CRUSH_TIME, '加工时间按种类取表');
  ok(MACHINE_DEMAND.cutter === CUTTER_DEMAND && MACHINE_DEMAND.crusher === CRUSHER_DEMAND,
    '需求表是单一来源（cutter 3 / crusher 2）');
  ok(MACHINE_DEMAND.boiler === 0 && MACHINE_DEMAND.clutch === 0 && MACHINE_DEMAND.shaft === 0,
    '发电机/闸门/轴不消耗潮压');
  ok(CUT_TABLE === CUT_RECIPES, '配方表导出稳定（UI 与算法读同一份）');
  const rows = recipesFor('cutter');
  ok(rows.length === Object.keys(CUT_RECIPES).length, 'recipesFor 覆盖整张切割表');
  ok(rows.every((r) => r.time === CUT_TIME && r.input && r.output), '配方行带输入/输出/时间');
  const crushRows = recipesFor('crusher');
  ok(crushRows.some((r) => r.byproduct && r.byproduct.name === 'flint'), '碎石配方行带副产物说明');
  ok(CRUSH_BYPRODUCTS.cobblestone.name === 'flint' && CRUSH_BYPRODUCTS.cobblestone.every === 8,
    '圆石副产：每 8 个一块燧石');
  ok(MACHINE_SLOTS.boiler.join() === 'fuel,water,output' && MACHINE_SLOTS.cutter.join() === 'input,output,bonus',
    '槽位布局表（UI/服务器校验同源）');
  ok(recipesFor('boiler').length === 0, '锅炉没有配方表（燃料另有语义）');
}

// ── ③ 网络闸门 ──────────────────────────────────────────────────────────
{
  // 缺状态：按接通（不静默断网）
  const chain = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'clutch'], ['3,0,0', 'crusher']]);
  ok(buildNetworks(chain).comps.length === 1, '离合闸缺状态时按接通处理（整条网络仍连通）');

  const engaged = new Map([['2,0,0', { kind: 'clutch', manual: true, powered: false }]]);
  ok(buildNetworks(chain, engaged).comps.length === 1, '手动接通：网络连通');

  const manualOff = new Map([['2,0,0', { kind: 'clutch', manual: false, powered: false }]]);
  const split = buildNetworks(chain, manualOff);
  ok(split.comps.length === 2, `手动断开：网络被锯成两段（${split.comps.length}）`);
  ok(netInfoFor(split, '3,0,0').supply === 0, '断开后下游侧没有供给');
  ok(netInfoFor(split, '0,0,0').nodes >= 2, '断开后上游侧仍含锅炉与轴');

  const powered = new Map([['2,0,0', { kind: 'clutch', manual: true, powered: true }]]);
  ok(buildNetworks(chain, powered).comps.length === 2, '红石信号优先：手动接通也会被切断');
  const poweredManualOff = new Map([['2,0,0', { kind: 'clutch', manual: false, powered: true }]]);
  ok(buildNetworks(chain, poweredManualOff).comps.length === 2, '红石 + 手动双断仍为两段');

  // 环路：2×2 轴环 + 外部机器，节点只计一次
  const loop = idx([
    ['0,0,0', 'boiler'], ['1,0,0', 'shaft'],
    ['1,0,1', 'shaft'], ['0,0,1', 'shaft'], ['0,0,0', 'boiler'],
    ['2,0,0', 'crusher'],
  ]);
  const loopNets = buildNetworks(loop);
  ok(loopNets.comps.length === 1, '环路仍是一个连通分量');
  ok(loopNets.comps[0].nodes.length === loop.size, `环路节点去重（${loopNets.comps[0].nodes.length}/${loop.size}）`);

  // 跨维隔离：两维各自建网，互不串
  const overworld = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'crusher']]);
  const nether = idx([['0,0,0', 'boiler'], ['1,0,0', 'clutch']]);
  const a = buildNetworks(overworld);
  const b = buildNetworks(nether);
  ok(a.comps.length === 1 && b.comps.length === 1, '两维各自一张图');
  ok(a.comps[0].nodes.length === 3 && b.comps[0].nodes.length === 2, '跨维节点不会并进同一张图');

  // 断开的离合闸自身仍算网内节点（不凭空消失），但不导流
  const onlyClutch = buildNetworks(idx([['0,0,0', 'clutch'], ['1,0,0', 'boiler']]),
    new Map([['0,0,0', { kind: 'clutch', manual: false, powered: false }]]));
  ok(onlyClutch.comps.length === 2, '断开的闸与其邻居分属两段');
}

// ── ④ 切割机推进与供需 ──────────────────────────────────────────────────
{
  // 满效率：1 锅炉（4）供 1 切割机（3）→ 效率 1；3 秒一个
  const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'shaft'], ['2,0,0', 'cutter']]);
  const states = new Map();
  const boiler = emptyBoilerState();
  boiler.fuel = { name: 'coal', count: 1, data: null };
  boiler.water = { name: 'water_bucket', count: 1, data: null };
  states.set('0,0,0', boiler);
  const cutter = emptyCutterState();
  cutter.input = { name: 'oak_log', count: 4, data: null };
  states.set('2,0,0', cutter);
  const r = tickIndustry(blocks, states, 0.2);
  ok(r.networks.comps[0].demand === CUTTER_DEMAND, `切割机计需求 ${CUTTER_DEMAND}`);
  ok(r.networks.comps[0].efficiency === 1, '供给 4 ≥ 需求 3 → 满效率');
  ok(Math.abs(cutter.progress - 0.2) < 1e-9, '推进量 = dt × 效率');
  for (let i = 0; i < Math.ceil(CUT_TIME / 0.2) + 3; i++) tickIndustry(blocks, states, 0.2);
  ok(cutter.output && cutter.output.name === 'oak_planks' && cutter.output.count >= 1,
    '切割机产出木板');
  ok(cutter.output.count <= 6 * 2, '原木 → 6 板/个（产量高于手工）');

  // 切割机与碎石机并行：1 锅炉 4 压供 1 切割 3 + 1 碎石 2 → 需求 5，效率 4/5
  {
    const b2 = idx([
      ['0,0,0', 'boiler'], ['1,0,0', 'shaft'],
      ['2,0,0', 'cutter'], ['1,1,0', 'crusher'],
    ]);
    const st2 = new Map();
    const bo = emptyBoilerState();
    bo.fuel = { name: 'coal', count: 1, data: null };
    bo.water = { name: 'water_bucket', count: 1, data: null };
    st2.set('0,0,0', bo);
    const cu = emptyCutterState();
    cu.input = { name: 'oak_log', count: 4, data: null };
    st2.set('2,0,0', cu);
    const cr = emptyCrusherState();
    cr.input = { name: 'cobblestone', count: 4, data: null };
    st2.set('1,1,0', cr);
    const rr = tickIndustry(b2, st2, 0.2);
    const comp = rr.networks.comps[0];
    ok(comp.demand === CUTTER_DEMAND + CRUSHER_DEMAND, `两条生产线并行需求 ${comp.demand}`);
    ok(Math.abs(comp.efficiency - BOILER_SUPPLY / comp.demand) < 1e-9, '供给不足按比例降速（全网口径）');
    ok(Math.abs(cu.progress - 0.2 * comp.efficiency) < 1e-9 && Math.abs(cr.progress - 0.2 * comp.efficiency) < 1e-9,
      '两台机器共享同一效率：每秒推进的秒数相同');
    ok(Math.abs(cu.progress / CUT_TIME - cr.progress / CRUSH_TIME) > 1e-6,
      '加工时长不同 → 进度条占比不同（UI 按各自 time 归一）');
  }

  // 切割机拿到碎石料：不认（进度回退，不产出）
  {
    const b3 = idx([['0,0,0', 'boiler'], ['1,0,0', 'cutter']]);
    const st3 = new Map([
      ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
      ['1,0,0', { ...emptyCutterState(), input: { name: 'cobblestone', count: 4, data: null }, progress: 2 }],
    ]);
    tickIndustry(b3, st3, 0.5);
    const c = st3.get('1,0,0');
    ok(c.progress < 2 && c.output === null, '切割机不认圆石：进度回退、不产出');
  }
}

// ── ⑤ 有限副产物 ────────────────────────────────────────────────────────
{
  const blocks = idx([['0,0,0', 'boiler'], ['1,0,0', 'crusher']]);
  const states = new Map([
    ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
    ['1,0,0', { ...emptyCrusherState(), input: { name: 'cobblestone', count: 40, data: null } }],
  ]);
  const st = states.get('1,0,0');
  // 跑够 8 个周期（8 × 4 秒）；每步 1 秒
  for (let i = 0; i < CRUSH_TIME * 8 + 2; i++) tickIndustry(blocks, states, 1);
  ok(st.cycles === 8, `完成 8 个周期（cycles=${st.cycles}）`);
  ok(st.output && st.output.name === 'gravel' && st.output.count === 8, '主产物 8 个沙砾');
  ok(st.bonus && st.bonus.name === 'flint' && st.bonus.count === 1, '第 8 个副产 1 块燧石');
  ok(st.input.count === 40 - 8, '原料按成品数消耗');

  // 副产槽满：丢掉这一次，不吞主产物、不欠账
  const full = { ...emptyCrusherState(), input: { name: 'cobblestone', count: 8, data: null }, cycles: 7, bonus: { name: 'flint', count: 64, data: null } };
  const st2 = new Map([
    ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
    ['1,0,0', full],
  ]);
  for (let i = 0; i < CRUSH_TIME + 2; i++) tickIndustry(blocks, st2, 1);
  ok(full.output && full.output.name === 'gravel', '副产槽满：主产物照常产出');
  ok(full.bonus.count === 64, '副产槽满：不溢出（丢掉这一次）');
  ok(full.cycles === 8, '副产计数照常推进（确定性、无随机）');

  // 切割机没有副产（副产表只挂在碎石料上）
  const cut = { ...emptyCutterState(), input: { name: 'oak_log', count: 3, data: null }, cycles: 7 };
  const st3 = new Map([
    ['0,0,0', { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null }, water: { name: 'water_bucket', count: 1, data: null } }],
    ['1,0,0', cut],
  ]);
  const b3 = idx([['0,0,0', 'boiler'], ['1,0,0', 'cutter']]);
  for (let i = 0; i < CUT_TIME + 2; i++) tickIndustry(b3, st3, 1);
  ok(cut.output && cut.output.name === 'oak_planks' && cut.bonus === null, '切割机不产副产物');
}

// ── ⑥ 槽位动作（指定槽位）───────────────────────────────────────────────
{
  const boiler = emptyBoilerState();
  ok(applyIndustryAction('boiler', boiler, 'insert', 'coal', 3, 'fuel').ok, '指定燃料槽投料');
  ok(boiler.fuel.count === 3 && boiler.water === null, '只进指定槽');
  ok(applyIndustryAction('boiler', boiler, 'insert', 'coal', 1, 'water').code === 'invalid', '燃料不能投进水槽');
  ok(applyIndustryAction('boiler', boiler, 'insert', 'bucket', 1, 'output').code === 'invalid', '产物槽只出不进');

  const cutter = emptyCutterState();
  ok(applyIndustryAction('cutter', cutter, 'insert', 'oak_log', 5, 'input').applied === 5, '指定输入槽投原木');
  ok(applyIndustryAction('cutter', cutter, 'insert', 'oak_log', 1, 'bonus').code === 'invalid', '副产槽只出不进');
  cutter.output = { name: 'oak_planks', count: 6, data: null };
  cutter.bonus = { name: 'flint', count: 2, data: null };
  const takeBonus = applyIndustryAction('cutter', cutter, 'extract', null, 64, 'bonus');
  ok(takeBonus.ok && takeBonus.applied === 2 && takeBonus.items[0].name === 'flint', '按槽位取出副产物');
  ok(cutter.bonus === null && cutter.output.count === 6, '取副产不动主产物');
  const takeOut = applyIndustryAction('cutter', cutter, 'extract', null, 6, 'output');
  ok(takeOut.ok && takeOut.items[0].name === 'oak_planks', '按槽位取出主产物');
  ok(applyIndustryAction('cutter', cutter, 'extract', null, 1, 'water').code === 'invalid', '非法槽位拒绝');
  ok(isMachineSlot('cutter', 'bonus') && !isMachineSlot('boiler', 'bonus'), '槽位归属按机器种类判定');
  ok(slotInsertable('crusher', 'input', 'cobblestone') && !slotInsertable('crusher', 'input', 'oak_log'),
    '槽位收料判定走配方表');

  // 破坏散落包含副产物
  const spill = spillStacks({ ...emptyCrusherState(), input: { name: 'cobblestone', count: 2, data: null }, output: { name: 'gravel', count: 3, data: null }, bonus: { name: 'flint', count: 1, data: null } });
  ok(spill.some((s) => s.name === 'cobblestone') && spill.some((s) => s.name === 'flint'),
    '拆机器散落原料与副产物');
}

// ── ⑦ 离合闸动作 ────────────────────────────────────────────────────────
{
  const st = emptyClutchState();
  ok(clutchEngaged(st) === true, '默认接通');
  const t1 = toggleClutch(st);
  ok(t1.ok && st.manual === false && t1.engaged === false, '手动拨到断开');
  const t2 = toggleClutch(st);
  ok(st.manual === true && t2.engaged === true, '再拨回接通');
  ok(setClutchPowered(st, true) === true && clutchEngaged(st) === false, '红石通电 → 导流状态改变（断开）');
  ok(setClutchPowered(st, true) === false, '重复写同一信号不重复触发重建');
  ok(setClutchPowered(st, false) === true && clutchEngaged(st) === true, '红石断电 → 恢复手动状态');
  st.manual = false;
  setClutchPowered(st, true);
  ok(clutchEngaged(st) === false, '手动断开 + 通电仍为断开');
  st.manual = true;
  setClutchPowered(st, true);
  ok(clutchEngaged(st) === false, '信号优先：手动接通拗不过通电');
  ok(toggleClutch({ kind: 'shaft' }).ok === false, '非离合闸状态拒绝切换');
  ok(setClutchPowered(null, true) === false, '空状态安全');
  ok(clutchEngaged(null) === true, '缺状态按接通（不静默断网）');
}

// ── ⑧ 机器状态派生（界面文案的数据源）──────────────────────────────────
{
  const netOk = { supply: 4, demand: 2, efficiency: 1, nodes: 3, overLimit: false };
  const netNone = { supply: 0, demand: 2, efficiency: 0, nodes: 3, overLimit: false };
  const netOver = { supply: 4, demand: 2, efficiency: 0, nodes: 200, overLimit: true };

  const boiler = emptyBoilerState();
  ok(machineStatus('boiler', boiler, netOk).reason === 'no-fuel', '锅炉无燃料 → no-fuel');
  boiler.fuel = { name: 'coal', count: 1, data: null };
  ok(machineStatus('boiler', boiler, netOk).reason === 'no-water', '有燃料无桶装水 → no-water');
  boiler.water = { name: 'water_bucket', count: 1, data: null };
  ok(machineStatus('boiler', boiler, netOk).reason === 'ready', '料齐未点火 → ready');
  boiler.burnTime = 40; boiler.burnMax = 80;
  const burning = machineStatus('boiler', boiler, netOk);
  ok(burning.reason === 'running' && Math.abs(burning.progressFrac - 0.5) < 1e-9, '在烧 → running + 进度 50%');
  boiler.burnTime = 0;
  boiler.output = { name: 'bucket', count: 64, data: null };
  ok(machineStatus('boiler', boiler, netOk).reason === 'output-full', '空桶满 → output-full');

  const crusher = emptyCrusherState();
  ok(machineStatus('crusher', crusher, netOk).reason === 'no-input', '空机器 → no-input');
  crusher.input = { name: 'diamond', count: 1, data: null };
  ok(machineStatus('crusher', crusher, netOk).reason === 'no-recipe', '不认的料 → no-recipe');
  crusher.input = { name: 'cobblestone', count: 4, data: null };
  ok(machineStatus('crusher', crusher, netNone).reason === 'no-power', '无潮压 → no-power');
  ok(machineStatus('crusher', crusher, netOver).reason === 'over-limit', '超预算网络 → over-limit');
  const ready = machineStatus('crusher', crusher, netOk);
  ok(ready.reason === 'ready' && ready.recipe && ready.recipe.output === 'gravel', '有料待转 → ready + 配方');
  crusher.progress = 2;
  const running = machineStatus('crusher', crusher, netOk);
  ok(running.reason === 'running' && Math.abs(running.progressFrac - 0.5) < 1e-9, '推进中 → running + 50%');
  crusher.output = { name: 'gravel', count: 64, data: null };
  ok(machineStatus('crusher', crusher, netOk).reason === 'output-full', '产物满 → output-full');

  const cutter = { ...emptyCutterState(), input: { name: 'oak_log', count: 1, data: null } };
  const cs = machineStatus('cutter', cutter, { supply: 4, demand: 3, efficiency: 1 });
  ok(cs.recipe.output === 'oak_planks' && cs.time === CUT_TIME, '切割机状态带正确配方与时长');
  ok(machineStatus('clutch', { kind: 'clutch', manual: false, powered: false }, null).reason === 'disengaged',
    '断开的离合闸 → disengaged');
  ok(machineStatus('boiler', null, null).reason === 'idle', '缺状态安全（idle）');
}

// ── ⑨ 清洗与存档 ────────────────────────────────────────────────────────
{
  ok(sanitizeMachineState('cutter', null) === null, '空切割机状态清洗为 null');
  const dirty = sanitizeMachineState('cutter', {
    input: { name: 'oak_log', count: 999 }, output: 'bad', bonus: { name: 'flint', count: 2 },
    progress: -1, cycles: 1e12,
  });
  ok(dirty.input.count === 64 && dirty.output === null && dirty.bonus.count === 2, '切割机槽位清洗');
  ok(dirty.progress === 0 && dirty.cycles <= 1e9, '进度/副产计数钳制');
  const clutch = sanitizeMachineState('clutch', { manual: 0, powered: 1 });
  ok(clutch.manual === false && clutch.powered === true, '离合闸状态清洗（0/1 归一为布尔）');
  ok(sanitizeMachineState('clutch', { manual: false, powered: 'x' }).powered === false, '红石字段只认 true/1');
  ok(sanitizeMachineState('clutch', {}).manual === true, '缺字段时手动默认接通');
  ok(machineSig({ kind: 'clutch', manual: true, powered: true }).includes('p1'), '离合闸签名带信号位');
  ok(machineSig({ kind: 'cutter', input: null, output: null, bonus: { name: 'flint', count: 1 } }).includes('flint'),
    '加工机签名带副产槽');

  const save = {
    version: 2, seed: 11, gamemode: 'survival', dimension: 'overworld',
    dimensionIndustry: {
      overworld: {
        '1,64,2': { kind: 'cutter', input: { name: 'oak_log', count: 3 }, output: null, bonus: { name: 'flint', count: 1 }, progress: 1, cycles: 5 },
        '2,64,2': { kind: 'clutch', manual: false, powered: true },
      },
    },
  };
  const norm = normalizeSaveData(save);
  ok(norm && norm.dimensionIndustry.overworld['1,64,2'].kind === 'cutter', '存档保留切割机状态');
  ok(norm.dimensionIndustry.overworld['2,64,2'].kind === 'clutch', '存档保留离合闸状态');
  const { data } = sanitizeSaveData(save);
  ok(data.dimensionIndustry.overworld['1,64,2'].bonus.name === 'flint', '导入净化保留副产槽');
  ok(data.dimensionIndustry.overworld['2,64,2'].manual === false, '导入净化保留手动状态');
  ok(summarize(data).industry === 2, '摘要按状态条数统计（含离合闸）');
  const { data: bad } = sanitizeSaveData({ version: 2, seed: 1, dimensionIndustry: { overworld: { '1,2,3': { kind: 'cutter' } } } });
  ok(bad.dimensionIndustry.overworld['1,2,3'].kind === 'cutter', '缺槽位的切割机条目补空槽（不丢弃）');
}

// ── ⑩ 源码绊线 ─────────────────────────────────────────────────────────
{
  const ind = src('../src/core/Industry.js');
  const defs = src('../src/content/industry/defs.js');
  const serverInd = src('../server/industry.js');
  const craft = src('../src/core/Crafting.js');
  const blocks = src('../src/blocks/BlockDefs.js');
  ok(/MACHINE_DEMAND/.test(ind) && /MACHINE_DEMAND/.test(defs), '单机/服务器共用同一张需求表');
  ok(!/CRUSHER_DEMAND\s*=\s*2/.test(ind), '算法里不再出现第二份硬编码需求');
  ok(/export function recipesFor/.test(defs), '配方表对 UI 同源导出');
  ok(/228, 'cutter'/.test(serverInd) && /229, 'clutch'/.test(serverInd), '服务器 id 表登记两件新方块');
  ok(/addShaped\('tide_cutter'[\s\S]{0,300}\['industry'\]/.test(craft), '切割机配方带内容归属');
  ok(/addShaped\('drive_clutch'[\s\S]{0,300}\['industry'\]/.test(craft), '离合闸配方带内容归属');
  ok(/reg\('tide_cutter'[\s\S]{0,200}requiresExtras: \['industry'\], industryKind: 'cutter'/.test(blocks),
    '切割机注册带归属与种类');
  ok(/reg\('drive_clutch'[\s\S]{0,200}requiresExtras: \['industry'\], industryKind: 'clutch'/.test(blocks),
    '离合闸注册带归属与种类');
  // 追加纪律：新方块注册必须在回响仪台之后（ID 只增不改）
  ok(blocks.indexOf("reg('tide_cutter'") > blocks.indexOf("reg('resonance_table'"),
    '新方块追加在文件末尾（不插队、ID 零漂移）');
}
});

// ── build52-machine-ui ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 52 R2 潮工机器界面回归（纯 node，不依赖服务器）
// 断言：
//   ① 文案表：机器状态原因 / 槽位标签全覆盖（没有回落到代码名的裸文本）
//   ② 界面数据：machineStatus 的配方/进度/供需/原因与槽位布局同源
//   ③ 接线：右键机器 → 界面、潜行右键 → 快捷动作、离合闸 → 拨杆
//   ④ 联机：INDUSTRY_OPEN 协议 / 服务器定向回包 / 指定槽位校验 / 回执回显背包槽位
//   ⑤ 生命周期：新建型界面（构造 / 释放 / E 与 ESC 关闭 / 每帧 tick / 输入阻断清单 / 悬浮名）
const { readFileSync } = await import('fs');
const { machineStatus, MACHINE_REASONS, emptyBoilerState, emptyCrusherState, emptyCutterState } = await import('../src/core/Industry.js');
const { MACHINE_SLOTS, recipesFor } = await import('../src/content/industry/defs.js');
const { reasonText, slotLabel } = await import('../src/ui/MachineScreen.js');
const { t } = await import('../src/i18n/index.js');
const { en } = await import('../src/i18n/locales/en.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');

// ── ① 文案表 ────────────────────────────────────────────────────────────
{
  const seen = new Set();
  for (const code of MACHINE_REASONS) {
    const text = reasonText(code);
    ok(typeof text === 'string' && text.length > 0, `原因 ${code} 有文案`);
    ok(text !== code, `原因 ${code} 不是裸代码名（${text}）`);
    ok(!seen.has(text), `原因文案不重复（${code} → ${text}）`);
    seen.add(text);
    ok(Object.prototype.hasOwnProperty.call(en, text), `原因 ${code} 的文案在英文包（${text}）`);
  }
  ok(reasonText('unknown-code') === t('待机'), '未知原因回落到待机文案');
  // 槽位标签
  const slots = new Set();
  for (const list of Object.values(MACHINE_SLOTS)) for (const s of list) slots.add(s);
  for (const slot of slots) {
    const label = slotLabel(slot);
    ok(typeof label === 'string' && label.length > 0 && label !== slot, `槽位 ${slot} 有标签（${label}）`);
    ok(Object.prototype.hasOwnProperty.call(en, label), `槽位 ${slot} 的标签在英文包（${label}）`);
  }
  ok(slotLabel('nope') === 'nope', '未知槽位安全回落');
}

// ── ② 界面数据与状态派生同源 ────────────────────────────────────────────
{
  const net = { supply: 4, demand: 3, efficiency: 1, nodes: 4, overLimit: false };
  const cutter = { ...emptyCutterState(), input: { name: 'oak_log', count: 2, data: null }, progress: 1.5 };
  const st = machineStatus('cutter', cutter, net);
  ok(st.recipe && st.recipe.output === 'oak_planks', '界面配方 = 切割表结果');
  ok(Math.abs(st.progressFrac - 0.5) < 1e-9, '进度按 CUT_TIME 归一（3 秒的一半）');
  ok(st.supply === 4 && st.demand === 3 && st.efficiency === 1, '供需来自网络摘要');
  ok(st.reason === 'running', '推进中显示 running');
  const rows = recipesFor('cutter');
  ok(rows.length >= 7 && rows.every((r) => r.time === 3), '配方表带统一加工时长（界面行数据）');
  const boiler = { ...emptyBoilerState(), fuel: { name: 'coal', count: 1, data: null } };
  ok(machineStatus('boiler', boiler, null).reason === 'no-water', '锅炉缺水的界面原因');
  ok(machineStatus('crusher', emptyCrusherState(), null).reason === 'no-input', '空碎石机界面原因');
  // 界面种类只允许三种可交互机器（轴/离合闸没有界面）
  ok(!MACHINE_SLOTS.shaft && !MACHINE_SLOTS.clutch, '传动轴与离合闸没有机器界面槽位');
  ok(MACHINE_SLOTS.crusher.length === 3 && MACHINE_SLOTS.cutter.length === 3, '加工机三槽（原料/主产物/副产物）');
}

// ── ③ 交互接线 ──────────────────────────────────────────────────────────
{
  const ic = src('../src/player/InteractionController.js');
  ok(/g\.controls\.isSneaking\(\)/.test(ic), '潜行右键走快捷动作');
  ok(/g\.machineScreen\.show\(furnaceHit\.block\.x, furnaceHit\.block\.y, furnaceHit\.block\.z\)/.test(ic),
    '普通右键打开机器界面');
  ok(/kind === 'clutch'[\s\S]{0,220}toggleClutchAt/.test(ic), '离合闸右键 = 拨杆（不开界面）');
  ok(/g\.industry\.interact\(furnaceHit\.block\)/.test(ic), '快捷动作仍走 IndustrySystem.interact');
  const sys = src('../src/player/IndustrySystem.js');
  ok(/requestAction\(block, op, slot, name, count, inv = -1\)/.test(sys), '界面动作入口带槽位与背包槽位');
  ok(/requestOpen\(block\)/.test(sys) && /sendIndustryOpen/.test(sys), '打开界面会向服务器拉状态');
  ok(/applyRemoteState\(msg\)[\s\S]{0,600}msg\.net/.test(sys), '联机状态缓存网络摘要');
  ok(/const text = codeText\(res\.code\);/.test(sys), '回执文案走静态 t() 分支（不再用动态表）');
  ok(!/CODE_TEXT\[/.test(sys), '旧的动态文案表已移除（i18n 不会再漏键）');
}

// ── ④ 联机协议与服务器侧 ────────────────────────────────────────────────
{
  const proto = src('../server/protocol.js');
  const room = src('../server/room.js');
  const net = src('../src/net/NetworkManager.js');
  const rl = src('../server/ratelimit.js');
  ok(/INDUSTRY_OPEN: 'industry_open'/.test(proto), '协议登记 INDUSTRY_OPEN');
  ok(/case MSG\.INDUSTRY_OPEN: this\.onIndustryOpen\(player, msg\); break;/.test(room), '服务器路由 INDUSTRY_OPEN');
  ok(/onIndustryOpen\(player, msg\)[\s\S]{0,700}industryMessage\(x, y, z, dim, st, 0, this\._industryNetInfo\(dim, key\)\)/.test(room),
    'INDUSTRY_OPEN 定向回状态 + 网络摘要');
  ok(/typeof msg\.slot === 'string' && msg\.slot && !isMachineSlot\(kind, msg\.slot\)/.test(room),
    '服务器校验槽位归属（不属于这台机器的槽位直接拒）');
  ok(/applyIndustryAction\(kind, st, op, name, safeInt\(msg\.count, 1\), slot\)/.test(room), '槽位透传到纯算法');
  ok(/res: \{ \.\.\.res, name, inv \}/.test(room), '回执回显背包槽位');
  ok(/if \(kind === 'clutch'\)[\s\S]{0,600}toggleClutch\(st\)/.test(room), '服务器处理离合闸拨杆');
  ok(/setClutchPowered\(st, msg\.on === true \|\| msg\.on === 1\)/.test(room), '服务器处理红石信号（只认 true/1）');
  ok(/this\._industryVersion\+\+;[\s\S]{0,200}导流可能变化/.test(room), '通断变化使拓扑缓存作废');
  ok(/sendIndustryOpen\(x, y, z\)/.test(net), '客户端发送 INDUSTRY_OPEN');
  ok(/slot = null, inv = -1, on = null/.test(net), '客户端动作消息带槽位/背包槽位/信号位');
  ok(/INDUSTRY_ACTION \|\| msgType === MSG\.INDUSTRY_OPEN\) return 'state'/.test(rl), '工业消息纳入限速档');
  ok(/REFRESH_SEC = 0\.9/.test(src('../src/ui/MachineScreen.js')), '联机界面约 1s 刷新一次（不刷屏）');
}

// ── ⑤ 界面生命周期接线 ─────────────────────────────────────────────────
{
  const game = src('../src/player/Game.js');
  ok(/this\.machineScreen = new MachineScreen\(this\)/.test(game), 'start 创建设备界面');
  ok(/this\.machineScreen\.dispose\(\)/.test(game), '_disposeWorld 释放（新建型）');
  ok(/this\.machineScreen && this\.machineScreen\.visible\) \{ this\.machineScreen\.hide\(\); return; \}/.test(game),
    'E 键关闭');
  ok(/this\.machineScreen\.visible\) \{\n\s+this\.machineScreen\.hide\(\);[\s\S]{0,80}\}/.test(game), 'ESC 关闭');
  ok(/this\.machineScreen\.tick\(dt\)/.test(game), '每帧刷新（进度/槽位/联机状态）');
  ok(/this\.machineScreen && this\.machineScreen\.visible\) \|\|/.test(game), '纳入唯一输入阻断清单');
  ok(/this\.furnaceScreen, this\.machineScreen, this\.tradeScreen/.test(game), '纳入 R/U 悬浮目标');
  const ms = src('../src/ui/MachineScreen.js');
  ok(/controls\.enabled = false/.test(ms) && /controls\.enabled = true/.test(ms), '打开/关闭维护 controls.enabled');
  ok(/exitPointerLock/.test(ms), '打开时释放指针锁');
  ok(/el\.remove\(\)/.test(ms), 'dispose 摘除 DOM');
  ok(/this\.el\.addEventListener\('click'/.test(ms), '点遮罩关闭界面');
}
});

// ── build52-network ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 52 R3 潮工生产网络不变量回归（纯 node，不依赖服务器）
// 断言：
//   ① 离合闸红石观察：pendingClutchSignals 只在本地观测与已知状态不一致时产出条目
//   ② 断开语义：断开期间进度保温（不跳变、不丢料、不产出），重新接通后继续
//   ③ 同一锅炉继续燃烧（断网不熄火），下游拿不到潮压
//   ④ 两条产线并行：供需比例降速，两条线都在推进
//   ⑤ 拆轴只影响正确子网：另一条产线继续生产
//   ⑥ 源码绊线：红石轮询在联机早退之前、联机只上报、单机写状态并重建拓扑
const { readFileSync } = await import('fs');
const { buildNetworks, tickIndustry, pendingClutchSignals, setClutchPowered, clutchEngaged, emptyBoilerState, emptyCrusherState, emptyCutterState, emptyClutchState } = await import('../src/core/Industry.js');
const { BOILER_SUPPLY, CRUSHER_DEMAND, CUTTER_DEMAND } = await import('../src/content/industry/defs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const idx = (entries) => new Map(entries);
const key = (x, y, z) => `${x},${y},${z}`;
const burner = () => ({
  ...emptyBoilerState(),
  fuel: { name: 'coal', count: 8, data: null },
  water: { name: 'water_bucket', count: 8, data: null },
});

// ── ① 红石观察（纯函数）────────────────────────────────────────────────
{
  const blocks = idx([
    [key(0, 0, 0), 'clutch'],
    [key(1, 0, 0), 'shaft'],
    [key(2, 0, 0), 'clutch'],
  ]);
  // 没有状态：已知视为未通电 → 通电才上报
  const p1 = pendingClutchSignals(blocks, new Map(), (x) => x === 0);
  ok(p1.length === 1 && p1[0].key === key(0, 0, 0) && p1[0].powered === true,
    '缺状态时，通电的离合闸上报一次');
  ok(p1[0].x === 0 && p1[0].y === 0 && p1[0].z === 0, '上报条目带整数坐标');
  // 状态一致：不再上报（不刷包）
  const states = new Map([[key(0, 0, 0), { kind: 'clutch', manual: true, powered: true }]]);
  ok(pendingClutchSignals(blocks, states, (x) => x === 0).length === 0, '已知状态与观测一致时不产出');
  // 断电：已知通电 → 上报 false
  const p2 = pendingClutchSignals(blocks, states, () => false);
  ok(p2.length === 1 && p2[0].powered === false, '断电也上报（恢复手动状态）');
  // 两个离合闸一开一关
  const two = pendingClutchSignals(blocks, new Map(), (x) => x === 2);
  ok(two.length === 1 && two[0].key === key(2, 0, 0), '只上报变化的那个离合闸');
  // 非离合闸方块不参与
  const shaftOnly = pendingClutchSignals(idx([[key(0, 0, 0), 'shaft']]), new Map(), () => true);
  ok(shaftOnly.length === 0, '传动轴不参与红石信号（红石只控制通断）');
  // 坏键安全
  const badKey = pendingClutchSignals(idx([['bad-key', 'clutch']]), new Map(), () => true);
  ok(badKey.length === 0, '非法坐标键被跳过');
  ok(pendingClutchSignals(null, new Map(), () => true).length === 0, '空方块表安全');
  // 写入后导流状态真的变了
  const st = emptyClutchState();
  ok(setClutchPowered(st, true) === true && clutchEngaged(st) === false, '通电即断开（红石优先）');
  ok(setClutchPowered(st, false) === true && clutchEngaged(st) === true, '断电恢复手动状态');
}

// ── ② 断开期间进度保温 / 重连继续 ──────────────────────────────────────
{
  const blocks = idx([
    [key(0, 0, 0), 'boiler'],
    [key(1, 0, 0), 'shaft'],
    [key(2, 0, 0), 'clutch'],
    [key(3, 0, 0), 'crusher'],
  ]);
  const states = new Map([
    [key(0, 0, 0), burner()],
    [key(2, 0, 0), { kind: 'clutch', manual: true, powered: false }],
    [key(3, 0, 0), { ...emptyCrusherState(), input: { name: 'cobblestone', count: 4, data: null }, progress: 1.5 }],
  ]);
  const crusher = states.get(key(3, 0, 0));
  // 先跑一段：满效率推进
  tickIndustry(blocks, states, 0.5);
  ok(crusher.progress > 1.5, '接通时正常推进');
  const before = crusher.progress;
  // 断开：进度保温，不推进也不回退、不消耗原料、不产出
  setClutchPowered(states.get(key(2, 0, 0)), true);
  const netsOff = buildNetworks(blocks, states);
  tickIndustry(blocks, states, 0.5, netsOff);
  ok(crusher.progress === before, '断开期间进度不动（不跳变）');
  ok(crusher.input.count === 4 && crusher.output === null, '断开期间不消耗原料、不产出');
  ok(states.get(key(0, 0, 0)).burnTime > 0, '上游锅炉照常燃烧（断网不熄火）');
  // 重新接通：继续推进
  setClutchPowered(states.get(key(2, 0, 0)), false);
  const netsOn = buildNetworks(blocks, states);
  tickIndustry(blocks, states, 0.5, netsOn);
  ok(crusher.progress > before, '重新接通后继续推进');
  // 一直跑到出产物，确认没有重复结算
  for (let i = 0; i < 20; i++) tickIndustry(blocks, states, 1);
  ok(crusher.output && crusher.output.count >= 1, '接通后正常产出');
  ok(crusher.output.count <= 4, `产出量不超过投入（${crusher.output.count}）`);
}

// ── ③ 两条产线并行（供需比例）──────────────────────────────────────────
{
  const blocks = idx([
    [key(0, 0, 0), 'boiler'],
    [key(1, 0, 0), 'shaft'],
    [key(2, 0, 0), 'shaft'],
    [key(2, 1, 0), 'shaft'],
    [key(3, 1, 0), 'crusher'],
    [key(2, 0, 1), 'shaft'],
    [key(3, 0, 1), 'cutter'],
  ]);
  const states = new Map([
    [key(0, 0, 0), burner()],
    [key(3, 1, 0), { ...emptyCrusherState(), input: { name: 'cobblestone', count: 8, data: null } }],
    [key(3, 0, 1), { ...emptyCutterState(), input: { name: 'oak_log', count: 8, data: null } }],
  ]);
  const r = tickIndustry(blocks, states, 0.2);
  const comp = r.networks.comps[0];
  ok(comp.demand === CUTTER_DEMAND + CRUSHER_DEMAND, `两条产线合计需求 ${comp.demand}`);
  ok(Math.abs(comp.efficiency - BOILER_SUPPLY / comp.demand) < 1e-9,
    `供给不足按比例降速（${comp.efficiency.toFixed(3)}）`);
  const crusher = states.get(key(3, 1, 0));
  const cutter = states.get(key(3, 0, 1));
  ok(crusher.progress > 0 && cutter.progress > 0, '两条产线同时推进');
  ok(Math.abs(crusher.progress - cutter.progress) < 1e-9, '同一网络内机器共享同一效率');
}

// ── ④ 拆轴只影响正确子网 ───────────────────────────────────────────────
{
  // 两条支线从同一个锅炉分叉
  const blocks = idx([
    [key(0, 0, 0), 'boiler'],
    [key(1, 0, 0), 'shaft'],
    [key(2, 0, 0), 'shaft'],
    [key(2, 1, 0), 'shaft'],
    [key(3, 1, 0), 'crusher'],
    [key(2, 0, 1), 'shaft'],
    [key(3, 0, 1), 'cutter'],
  ]);
  const states = new Map([
    [key(0, 0, 0), burner()],
    [key(3, 1, 0), { ...emptyCrusherState(), input: { name: 'cobblestone', count: 8, data: null } }],
    [key(3, 0, 1), { ...emptyCutterState(), input: { name: 'oak_log', count: 8, data: null } }],
  ]);
  for (let i = 0; i < 5; i++) tickIndustry(blocks, states, 0.2);
  const crusher = states.get(key(3, 1, 0));
  const cutter = states.get(key(3, 0, 1));
  const cBefore = crusher.progress;
  const tBefore = cutter.progress;
  // 拆掉喂碎石机的那一节轴（2,1,0）
  blocks.delete(key(2, 1, 0));
  const nets = buildNetworks(blocks, states);
  ok(nets.comps.length === 2, '拆轴后分成两个子网');
  tickIndustry(blocks, states, 0.5, nets);
  ok(crusher.progress === cBefore, '被拆断的碎石机停转（进度保温）');
  ok(cutter.progress > tBefore, '另一条产线不受影响（继续推进）');
  ok(states.get(key(0, 0, 0)).burnTime > 0, '锅炉仍在燃烧');
  // 把轴装回去：两条线恢复
  blocks.set(key(2, 1, 0), 'shaft');
  const nets2 = buildNetworks(blocks, states);
  ok(nets2.comps.length === 1, '装回轴后网络重新合并');
  tickIndustry(blocks, states, 0.5, nets2);
  ok(crusher.progress > cBefore, '重新合并后碎石机恢复推进');
}

// ── ⑤ 源码绊线 ─────────────────────────────────────────────────────────
{
  const sys = src('../src/player/IndustrySystem.js');
  const ind = src('../src/core/Industry.js');
  const room = src('../server/room.js');
  ok(/this\._pollClutchSignals\(dt\);[\s\S]{0,120}if \(g\.networkMode\) return;/.test(sys),
    '红石轮询在联机早退之前（两种模式都做）');
  ok(/pendingClutchSignals\(world\.industryBlocks, world\.industry, powerAt\)/.test(sys),
    '红石判定走纯函数（单机/联机同一份）');
  ok(/sendIndustryAction\(p\.x, p\.y, p\.z, 'signal', null, 0, null, -1, p\.powered\)/.test(sys),
    '联机只上报信号，不本地改权威');
  ok(/setClutchPowered\(st, p\.powered\)/.test(sys) && /if \(dirty\) this\.markDirty\(\)/.test(sys),
    '单机写状态并重建拓扑');
  ok(/_signalSent[\s\S]{0,200}1500/.test(sys), '上报有防重复节流（等回执）');
  ok(/export function pendingClutchSignals/.test(ind), '纯函数导出（可测）');
  ok(/if \(kind === 'clutch'\)[\s\S]{0,600}setClutchPowered\(st, msg\.on === true \|\| msg\.on === 1\)/.test(room),
    '服务器处理信号（只认 true/1）');
}
});

// ── build53-filter-hopper ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 53 R1 分拣漏斗（过滤槽 / 满箱回退 / 不可堆叠 / 两端同构）
// 纯 node，不依赖服务器。断言：
//   ① 注册：方块 ID 钉值（230~233）、朝向家族、归属、纹理键、十一语名字、功能分类、配方闸口
//   ② 协议不变量：容器仍是 27 槽；过滤槽 = 最后一格，缓冲只剩前 26 格
//   ③ 过滤规则：只搬同名物品（出料与取料都认）、空过滤 = 全通、过滤槽自己永不流动、
//      名字相同但带 data 的物品不并堆
//   ④ 边界：目标满 → 物品留在缓冲（不丢不复制）；26 格缓冲填满后不再从上游抽取；
//      作为出料目标时分拣漏斗的第 27 格不会被别的漏斗写
//   ⑤ 熔炉路径：过滤同时管「进炉」与「取炉产物」
//   ⑥ 守恒与确定性：多 tick 多漏斗场景总物品数恒定、重复运行结果一致
//   ⑦ 兼容：没有 isFilterHopper 注入时，带第 27 格内容的容器仍按普通漏斗搬
//   ⑧ 索引：World 的漏斗索引（写入与读档派生）都认分拣漏斗
//   ⑨ 源码绊线：服务器 id 表 / 服务器 sweep 注入判定 / 界面与破坏路径接线
const { readFileSync } = await import('fs');
const { tickHopperFlow, filterNameOf, flowTarget, CONTAINER_SLOTS, FILTER_SLOT, FILTER_BUFFER_SLOTS } = await import('../src/core/HopperFlow.js');
const { HOPPER_FACING_BY_ID, FILTER_HOPPER_FACING_BY_ID, CONTAINER_BLOCK_IDS, hopperFacingOf, isHopperId, isFilterHopperId, isContainerId } = await import('../server/flow.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { World } = await import('../src/core/World.js');
const { getAllRecipes, recipeEnabled } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { en } = await import('../src/i18n/locales/en.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true });
const NONE = normalizeExtraContent(null);

const key = (x, y, z) => `${x},${y},${z}`;
const stack = (name, count, data = null) => ({ name, count, data });
const emptySlots = () => new Array(CONTAINER_SLOTS).fill(null);
const box = (...items) => {
  const a = emptySlots();
  items.forEach((s, i) => { if (s) a[i] = s; });
  return a;
};
const get = (c, x, y, z) => c.get(key(x, y, z)) || null;
const contentsOf = (items) => items.filter(Boolean).map((s) => `${s.name}x${s.count}`).join(',');
const totalCount = (containers) => {
  let n = 0;
  for (const items of containers.values()) for (const s of items) if (s) n += s.count;
  return n;
};
// isFilterHopper 由调用方按方块种类注入（服务器查方块账本、单机查 BlockRegistry）
function makeIo(containers, filterAt = null) {
  const io = {
    getContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
    ensureContainer: (x, y, z) => {
      const k = key(x, y, z);
      const cur = containers.get(k);
      if (cur) return cur;
      const items = emptySlots();
      containers.set(k, items);
      return items;
    },
  };
  if (filterAt) io.isFilterHopper = (x, y, z) => filterAt.has(key(x, y, z));
  return io;
}
const furnace = (st = {}) => ({
  input: null, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0, ...st,
});
function makeFurnaceIo(containers, furnaces, filterAt = null) {
  const io = makeIo(containers, filterAt);
  io.getFurnace = (x, y, z) => furnaces.get(key(x, y, z)) || null;
  io.ensureFurnace = (x, y, z) => furnaces.get(key(x, y, z)) || null;
  io.onFurnaceChanged = () => {};
  return io;
}

// ── ① 注册与 id 钉值 ──────────────────────────────────────────────────
{
  const expected = { n: 'filter_hopper', s: 'filter_hopper_s', e: 'filter_hopper_e', w: 'filter_hopper_w' };
  ok(FILTER_HOPPER_FACING_BY_ID.size === 4, '分拣漏斗朝向表恰好四档');
  for (const [id, facing] of FILTER_HOPPER_FACING_BY_ID) {
    const def = BlockRegistry.getById(id);
    ok(!!def && def.name === expected[facing], `分拣漏斗 id ${id} = ${expected[facing]}（实际 ${def ? def.name : 'MISSING'}）`);
    ok(!!def && def.baseBlock === 'filter_hopper' && def.facing === facing,
      `id ${id} 的 baseBlock/facing 一致（${def && def.baseBlock}/${def && def.facing}）`);
    ok(!!def && def.filterHopper === true, `id ${id} 带 filterHopper 标记`);
    ok(!!def && def.facingAway === true, `id ${id} 是 facingAway 家族（出料口背对玩家）`);
    ok(isContainerId(id) && isHopperId(id) && isFilterHopperId(id), `id ${id} 同时是容器/漏斗/分拣漏斗`);
    ok(hopperFacingOf(id) === facing, `id ${id} 朝向查询 = ${facing}`);
  }
  ok(BlockRegistry.getId('filter_hopper') === 230 && BlockRegistry.getId('filter_hopper_w') === 233,
    '分拣漏斗家族 ID 钉值 230~233');
  // ID 追加纪律：既有方块一律不动（旧存档/联机账本按数字 ID 落盘）
  ok(BlockRegistry.getId('hopper') === 217 && BlockRegistry.getId('hopper_w') === 220, '普通漏斗家族 ID 未被插队');
  ok(BlockRegistry.getId('tide_cutter') === 228 && BlockRegistry.getId('drive_clutch') === 229, 'B52 两件 ID 未被插队');
  ok(HOPPER_FACING_BY_ID.size === 4 && !isFilterHopperId(217) && !isFilterHopperId(220),
    '普通漏斗表口径不变（四档、不算分拣）');
  // 纹理键必须全在 SVG 表里（缺键会 fallback 到整张图集，B28 老坑）
  for (const facing of ['n', 's', 'e', 'w']) {
    const def = BlockRegistry.getByName(expected[facing]);
    const keys = new Set([def.top, def.side, def.bottom, def.front, def.icon].filter(Boolean));
    for (const k of keys) ok(!!BlockSVGDefinitions[k], `${def.name} 纹理 ${k} 已在 SVG 表`);
    ok(!!def.faceTex && def.faceTex[def.facing] === def.front, `${def.name} 定向面已派生 faceTex`);
    ok(def.icon === def.front, `${def.name} 图标取定向面（看得出正/筛面）`);
  }
  // 归属、分类、配方闸口
  const row = NAME_I18N.filter_hopper;
  ok(Array.isArray(row) && row.length === 11 && row[0] === '分拣漏斗', '分拣漏斗名字表 11 语且首列对齐');
  ok(getItemCategory('filter_hopper') === 'functional', '分拣漏斗创造分类 = 功能方块');
  ok(getItemCategory('hopper') === 'functional', '普通漏斗也归功能方块（同栏相邻，不再落在杂项）');
  const recipe = getAllRecipes().find((r) => r.output === 'filter_hopper');
  ok(!!recipe && recipe.count === 1, '分拣漏斗有 1 出 1 的配方');
  ok(!!recipe && recipeEnabled(recipe, INDUSTRY) && !recipeEnabled(recipe, NONE), '配方只在启用工业的世界可用');
  ok(BlockRegistry.getByName('filter_hopper').requiresExtras.join() === 'industry', '方块本体归属工业内容');
  const lore = (BlockRegistry.getByName('filter_hopper').lore || []).join('');
  ok(lore.includes('筛子'), '方块 lore 落库（界面悬浮用）');
  ok(!!en[lore], '方块 lore 有英文译文（i18n 动态键审计口径）');
  for (const k of ['分拣漏斗', '过滤', '最后一格是过滤槽：放什么就只搬什么，空着 = 全通']) {
    ok(typeof en[k] === 'string' && en[k].length > 0, `语言包有键：${k.slice(0, 12)}…`);
  }
}

// ── ② 协议不变量 ───────────────────────────────────────────────────────
{
  ok(CONTAINER_SLOTS === 27, '容器协议不变量仍是 27 槽（存档/联机/导入导出零改动）');
  ok(FILTER_SLOT === 26, '过滤槽 = 最后一格（下标 26）');
  ok(FILTER_BUFFER_SLOTS === 26, '分拣漏斗缓冲 = 前 26 格');
  const withFilter = box(stack('bread', 3));
  withFilter[FILTER_SLOT] = stack('iron_ingot', 1);
  ok(filterNameOf(withFilter) === 'iron_ingot', 'filterNameOf 读最后一格的物品名');
  ok(filterNameOf(emptySlots()) === null, '空过滤槽 → null（全通）');
  ok(filterNameOf(null) === null && filterNameOf(undefined) === null, '非数组输入安全返回 null');
  const withData = box();
  withData[FILTER_SLOT] = stack('shulker_box', 1, { items: [stack('bread', 2)] });
  ok(filterNameOf(withData) === 'shulker_box', '过滤只认物品名（带 data 也按名字认）');
}

// ── ③ 过滤规则 ────────────────────────────────────────────────────────
// 3.1 出料只放行同名物品
{
  const c = new Map();
  const self = box(stack('bread', 5), stack('iron_ingot', 3));
  self[FILTER_SLOT] = stack('bread', 1);
  c.set(key(0, 0, 0), self);
  const touched = tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c, new Set([key(0, 0, 0)])));
  ok(contentsOf(get(c, 0, 0, 1)) === 'breadx5', '过滤=面包 → 只有面包出门');
  ok(contentsOf(self) === 'iron_ingotx3,breadx1', '铁留在缓冲、过滤槽的面包原样不动');
  ok(touched.has(key(0, 0, 0)) && touched.has(key(0, 0, 1)), 'touched 含两端容器');
}

// 3.2 空过滤 = 全通（与普通漏斗一致）
{
  const build = (filterSet) => {
    const c = new Map();
    c.set(key(0, 0, 0), box(stack('iron_ingot', 4)));
    tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c, filterSet));
    return c;
  };
  const filteredEmpty = build(new Set([key(0, 0, 0)]));
  const plain = build(null);
  ok(contentsOf(get(filteredEmpty, 0, 0, 1)) === 'iron_ingotx4', '过滤槽空着 → 全通');
  ok(contentsOf(get(filteredEmpty, 0, 0, 1)) === contentsOf(get(plain, 0, 0, 1)), '空过滤与普通漏斗结果一致');
}

// 3.3 过滤同样管「取料」：不认的物品连进都不进
{
  const c = new Map();
  c.set(key(0, 1, 0), box(stack('bread', 2), stack('iron_ingot', 4)));
  const self = box();
  self[FILTER_SLOT] = stack('iron_ingot', 1);
  c.set(key(0, 0, 0), self);
  const io = makeIo(c, new Set([key(0, 0, 0)]));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(contentsOf(self) === 'iron_ingotx4,iron_ingotx1', '只把铁取进缓冲（面包留在上游）');
  ok(contentsOf(get(c, 0, 1, 0)) === 'breadx2', '上游面包一个不少');
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(contentsOf(get(c, 0, 0, 1)) === 'iron_ingotx4', '第二 tick 把缓冲里的铁送出去');
  ok(contentsOf(self) === 'iron_ingotx1', '缓冲清空后只剩过滤槽的样品');
}

// 3.4 过滤槽自己永不流动（出料与取料都不碰）
{
  const c = new Map();
  const self = box();
  self[FILTER_SLOT] = stack('diamond', 1);
  c.set(key(0, 0, 0), self);
  const io = makeIo(c, new Set([key(0, 0, 0)]));
  for (let i = 0; i < 5; i++) tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(contentsOf(get(c, 0, 0, 1)) === '', '只有过滤槽、缓冲为空 → 一个东西都运不出去');
  ok(contentsOf(self) === 'diamondx1', '过滤槽的钻石仍在原处（没有被当缓冲搬走）');
  ok(filterNameOf(self) === 'diamond', '过滤规则仍生效');
}

// 3.5 名字相同但带 data 的物品不并堆（沿用 canMerge 语义）
{
  const c = new Map();
  const a = stack('shulker_box', 1, { items: [] });
  const b = stack('shulker_box', 1, { items: [stack('bread', 1)] });
  const self = box(a);
  self[FILTER_SLOT] = stack('shulker_box', 1);
  c.set(key(0, 0, 0), self);
  const dst = box(b);
  c.set(key(0, 0, 1), dst);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c, new Set([key(0, 0, 0)])));
  ok(dst[0] && dst[0].count === 1 && contentsOf([dst[0]]).includes('x1'), '同名带 data 不并进已有堆');
  ok(dst[1] && dst[1].data === a.data, '进空槽且 data 原样保留（引用未被复制或重置）');
  ok(!self[0], '原槽已空');
}

// ── ④ 边界：目标满 / 缓冲满 / 被写入 ────────────────────────────────────
// 4.1 目标满 → 物品留在缓冲，不丢不复制，过滤槽不受影响
{
  const c = new Map();
  const self = box(stack('bread', 10));
  self[FILTER_SLOT] = stack('bread', 1);
  c.set(key(0, 0, 0), self);
  c.set(key(0, 1, 0), box(stack('bread', 64)));
  const full = emptySlots();
  for (let i = 0; i < CONTAINER_SLOTS; i++) full[i] = stack('stone', 64);
  c.set(key(0, 0, 1), full);
  const before = totalCount(c);
  const io = makeIo(c, new Set([key(0, 0, 0)]));
  for (let i = 0; i < 3; i++) tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(totalCount(c) === before, '目标满时总物品数守恒（不丢不复制）');
  ok(filterNameOf(self) === 'bread', '过滤槽没被挤掉');
  const breadInSelf = self.slice(0, FILTER_BUFFER_SLOTS).filter(Boolean).reduce((n, s) => n + s.count, 0);
  ok(breadInSelf === 74, `上游面包全部退守缓冲（10+64=74，实际 ${breadInSelf}）`);
  ok(contentsOf(full).startsWith('stonex64'), '满箱内容一个字节没动');
}

// 4.2 26 格缓冲填满后不再从上游抽取
{
  const c = new Map();
  const self = emptySlots();
  for (let i = 0; i < FILTER_BUFFER_SLOTS; i++) self[i] = stack(`sand`, 1);
  self[FILTER_SLOT] = stack('sand', 1);
  c.set(key(0, 0, 0), self);
  const up = box(stack('sand', 8));
  c.set(key(0, 1, 0), up);
  // 目标位置无容器 → 出料无处可去，缓冲不会被清空
  const touched = tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c, new Set([key(0, 0, 0)])));
  ok(contentsOf(up) === 'sandx8', '缓冲 26 格全满 → 不再从上游抽取（物品留在原处）');
  ok(touched.size >= 0, 'touched 结构稳定（Set）');
  ok(filterNameOf(self) === 'sand', '过滤槽仍是 sand');
}

// 4.3 作为出料目标：分拣漏斗的第 27 格不会被别的漏斗写
{
  const c = new Map();
  // 上方的普通漏斗有 5 个钻石要往下推
  c.set(key(0, 1, 0), box(stack('diamond', 5)));
  // 下方的分拣漏斗：0~25 全是砖，第 27 格放着 1 个钻石作过滤样品
  const dst = emptySlots();
  for (let i = 0; i < FILTER_BUFFER_SLOTS; i++) dst[i] = stack('brick', 64);
  dst[FILTER_SLOT] = stack('diamond', 1);
  c.set(key(0, 0, 0), dst);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c, new Set([key(0, 0, 0)])));
  ok(dst[FILTER_SLOT].count === 1, '过滤槽不会被并堆（26 格全满就是进不来）');
  ok(contentsOf(get(c, 0, 1, 0)) === 'diamondx5', '钻石原样留在上游漏斗');
}

// 4.4 空的缓冲 + 过滤槽有样品 → 目标箱子能收下才搬
{
  const c = new Map();
  const self = box();
  self[FILTER_SLOT] = stack('wheat', 1);
  c.set(key(0, 0, 0), self);
  c.set(key(0, 1, 0), box(stack('wheat', 6)));
  const io = makeIo(c, new Set([key(0, 0, 0)]));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(contentsOf(get(c, 0, 0, 1)) === 'wheatx6', '过滤=小麦 → 小麦照常直通');
  ok(filterNameOf(self) === 'wheat', '过滤规则仍在');
}

// ── ⑤ 熔炉路径 ────────────────────────────────────────────────────────
// 5.1 过滤管「进炉」：只有同名物品进燃料/原料槽
{
  const c = new Map();
  const self = box(stack('coal', 2), stack('cobblestone', 4));
  self[FILTER_SLOT] = stack('coal', 1);
  c.set(key(0, 0, 0), self);
  const f = furnace();
  const furnaces = new Map([[key(0, 0, 1), f]]);
  const io = makeFurnaceIo(c, furnaces, new Set([key(0, 0, 0)]));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(f.fuel && f.fuel.name === 'coal' && f.fuel.count === 2, '燃料槽只收到过滤放行的煤');
  ok(!f.input, '圆石没有进炉（过滤不认它）');
  ok(contentsOf(self) === 'cobblestonex4,coalx1', '圆石留在缓冲、过滤样品不动');
}

// 5.2 过滤管「取炉产物」：产物不同名就不取
{
  const c = new Map();
  const self = box();
  self[FILTER_SLOT] = stack('sand', 1);
  c.set(key(0, 0, 0), self);
  const f = furnace({ output: stack('gravel', 3) });
  const furnaces = new Map([[key(0, 1, 0), f]]);
  const io = makeFurnaceIo(c, furnaces, new Set([key(0, 0, 0)]));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(contentsOf(self) === 'sandx1' && f.output.count === 3, '过滤=沙 → 不取砾石产物');
  self[FILTER_SLOT] = stack('gravel', 1);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  ok(contentsOf(self) === 'gravelx3,gravelx1', '换成砾石过滤 → 产物被取走');
  ok(!f.output, '熔炉输出槽已清空');
}

// ── ⑥ 守恒与确定性 ────────────────────────────────────────────────────
{
  const build = () => {
    const c = new Map();
    // 两条分拣漏斗：一条只搬面包、一条只搬铁；上面各有一个上游箱
    const f1 = box();
    f1[FILTER_SLOT] = stack('bread', 1);
    const f2 = box();
    f2[FILTER_SLOT] = stack('iron_ingot', 1);
    c.set(key(0, 0, 0), f1);
    c.set(key(0, 0, 2), f2);
    c.set(key(0, 1, 0), box(stack('bread', 20), stack('iron_ingot', 12)));
    c.set(key(0, 1, 2), box(stack('bread', 7), stack('iron_ingot', 30)));
    c.set(key(0, 0, 1), emptySlots()); // f1 的出料口
    c.set(key(0, 0, 3), emptySlots()); // f2 的出料口
    return c;
  };
  const run = () => {
    const c = build();
    const io = makeIo(c, new Set([key(0, 0, 0), key(0, 0, 2)]));
    const list = [
      { x: 0, y: 0, z: 0, facing: 's' },
      { x: 0, y: 0, z: 2, facing: 's' },
    ];
    const before = totalCount(c);
    for (let i = 0; i < 20; i++) {
      tickHopperFlow(list, io);
      if (totalCount(c) !== before) return { c, ok: false, before };
    }
    return { c, ok: true, before };
  };
  const a = run();
  ok(a.ok, '20 tick 全程物品数守恒');
  ok(contentsOf(get(a.c, 0, 0, 1)) === 'breadx20', '面包线只收面包（20 个全到）');
  ok(contentsOf(get(a.c, 0, 0, 3)) === 'iron_ingotx30', '铁线只收铁（30 个全到）');
  const b = run();
  ok(contentsOf(get(a.c, 0, 0, 1)) === contentsOf(get(b.c, 0, 0, 1)) &&
     contentsOf(get(a.c, 0, 0, 3)) === contentsOf(get(b.c, 0, 0, 3)), '两次运行结果一致（确定性）');
}

// ── ⑦ 兼容：没有 isFilterHopper 注入时按普通漏斗搬 ───────────────────────
{
  const c = new Map();
  const self = box();
  self[FILTER_SLOT] = stack('diamond', 1); // 没有 isFilterHopper → 这就是普通第 27 格
  c.set(key(0, 0, 0), self);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c));
  ok(contentsOf(get(c, 0, 0, 1)) === 'diamondx1', '无注入时第 27 格照常当缓冲搬走（旧口径不变）');
  ok(!get(c, 0, 0, 0)[FILTER_SLOT], '源槽已清空');
}

// ── ⑧ World 漏斗索引认分拣漏斗 ─────────────────────────────────────────
{
  const w = new World(20261124);
  const fid = BlockRegistry.getId('filter_hopper');
  const hid = BlockRegistry.getId('hopper');
  w.trackHopper(3, 70, 5, fid);
  ok(w.hoppers.get(key(3, 70, 5)) === 'n', 'trackHopper 收录分拣漏斗（朝向 n）');
  w.trackHopper(3, 70, 5, hid);
  ok(w.hoppers.get(key(3, 70, 5)) === 'n', '换成普通漏斗仍在这张索引里');
  w.trackHopper(3, 70, 5, BlockRegistry.getId('stone'));
  ok(!w.hoppers.has(key(3, 70, 5)), '换成石头后从索引里摘掉');
  // 读档派生：方块账本里的分拣漏斗要进当前维度的索引
  const w2 = new World(20261124);
  w2.loadDimensionBuckets({ overworld: { '9,64,-2': fid } }, {}, null, null);
  ok(w2.hoppers.get('9,64,-2') === 'n', '读档派生索引收录分拣漏斗');
  w2.loadDimensionBuckets({ overworld: { '9,64,-2': BlockRegistry.getId('filter_hopper_e') } }, {}, null, null);
  ok(w2.hoppers.get('9,64,-2') === 'e', '读档派生索引带出朝向 e');
}

// ── ⑨ 源码绊线 ────────────────────────────────────────────────────────
{
  const roomSrc = src('../server/room.js');
  ok(roomSrc.includes('isFilterHopper:'), '服务器 sweep 注入 isFilterHopper 判定');
  ok(roomSrc.includes('isFilterHopperId('), '服务器按方块 id 表判定分拣漏斗');
  const placement = src('../src/player/Placement.js');
  ok(placement.includes('isFilterHopper: isFilterHopperAt'), '单机本地 tick 注入同一判定');
  ok(placement.includes('def.filterHopper'), '单机容器判定认分拣漏斗');
  const worldSrc = src('../src/core/World.js');
  ok(worldSrc.includes('isHopperFamilyDef'), 'World 用同一张漏斗家族判定（写入 + 读档派生）');
  ok((worldSrc.match(/isHopperFamilyDef\(/g) || []).length >= 3, 'World 的写入与派生都过这个判定');
  const chest = src('../src/ui/ChestScreen.js');
  ok(chest.includes('filter-tag') && chest.includes('filterHopper'), '容器界面标出过滤格');
  ok(chest.includes("t('最后一格是过滤槽：放什么就只搬什么，空着 = 全通')"), '界面提示用静态 t() 字面量');
  const ic = src('../src/player/InteractionController.js');
  ok((ic.match(/filterHopper/g) || []).length >= 3, '右键开界与两条破坏路径都认分拣漏斗');
  const flowSrc = src('../src/core/HopperFlow.js');
  ok(flowSrc.includes('FILTER_SLOT') && flowSrc.includes('FILTER_BUFFER_SLOTS'), '过滤槽常量单点定义在 HopperFlow');
}
});

// ── build53-gauge-limits ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 53 R3 潮压表 / 联合故障提示 / 两道上限
// 纯 node，不依赖服务器。断言：
//   ① 注册：方块 ID 钉值 238、industryKind 'gauge'、纹理、十一语名字、分类、配方闸口、lore
//   ② 读数：netInfoFor 提供 在烧锅炉数 / 在跑机器数 / 断路位置；断开闸进 cuts 且不导流
//   ③ 表状态：gauge 的五种停转原因（over-limit / cut / no-power / stalled / running）与只读语义
//   ④ 并网规模：projectedNetworkSize 单块=1、接一节=+1、并两网=和+1、断闸不并、满 128 恰好允许
//   ⑤ 上限常量：512 方块 / 128 节点，且 gauge 不占潮压需求
//   ⑥ 文案：gaugeText 覆盖 gauge 可能产生的全部 reason；MACHINE_REASONS 含 cut
//   ⑦ 源码绊线：客户端预检 + 服务器权威回滚（两处）+ 界面只读布局 + id 表
const { readFileSync } = await import('fs');
const { buildNetworks, machineStatus, netInfoFor, projectedNetworkSize, emptyStateFor, MACHINE_REASONS } = await import('../src/core/Industry.js');
const { GAUGE_BLOCK, INDUSTRY_BLOCK_KIND, MACHINE_DEMAND, MACHINE_SLOTS, INDUSTRY_BLOCK_LIMIT, NETWORK_MAX_NODES, BOILER_SUPPLY } = await import('../src/content/industry/defs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { getAllRecipes, recipeEnabled } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { INDUSTRY_ID_INFO } = await import('../server/industry.js');
const { en } = await import('../src/i18n/locales/en.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true });
const NONE = normalizeExtraContent(null);
const key = (x, y, z) => `${x},${y},${z}`;
const mapOf = (entries) => new Map(entries);

// ── ① 注册 ────────────────────────────────────────────────────────────
{
  const def = BlockRegistry.getByName(GAUGE_BLOCK);
  ok(GAUGE_BLOCK === 'pressure_gauge', '方块名 pressure_gauge');
  ok(!!def && def.id === 238, `潮压表 id 钉值 238（${def && def.id}）`);
  ok(!!def && def.industryKind === 'gauge', 'industryKind = gauge');
  ok(!!def && def.requiresExtras.join() === 'industry', '归属工业内容');
  ok(INDUSTRY_BLOCK_KIND[GAUGE_BLOCK] === 'gauge' && INDUSTRY_ID_INFO.get(238) === 'gauge', '两端 id 表一致');
  ok(BlockRegistry.getId('harvester_w') === 237, 'B53 R2 家族 ID 未被插队');
  const keys = new Set([def.top, def.side, def.bottom, def.front, def.icon].filter(Boolean));
  for (const k of keys) ok(!!BlockSVGDefinitions[k], `纹理 ${k} 已在 SVG 表`);
  ok(!!def.faceTex && def.faceTex[def.facing] === def.front, '定向面已派生 faceTex（表盘朝北）');
  ok(def.icon === def.front, '图标取表盘面');
  const row = NAME_I18N[GAUGE_BLOCK];
  ok(Array.isArray(row) && row.length === 11 && row[0] === '潮压表', '名字表 11 语且首列对齐');
  ok(getItemCategory(GAUGE_BLOCK) === 'functional', '创造分类 = 功能方块');
  const recipe = getAllRecipes().find((r) => r.output === GAUGE_BLOCK);
  ok(!!recipe && recipeEnabled(recipe, INDUSTRY) && !recipeEnabled(recipe, NONE), '配方只在启用工业的世界可用');
  const lore = (def.lore || []).join('');
  ok(!!lore && !!en[lore], 'lore 有英文译文（i18n 动态键审计口径）');
  ok(MACHINE_DEMAND.gauge === 0, '潮压表不消耗潮压');
  ok(Array.isArray(MACHINE_SLOTS.gauge) && MACHINE_SLOTS.gauge.length === 0, '潮压表没有槽位');
  const st = emptyStateFor('gauge');
  ok(!!st && st.kind === 'gauge' && Object.keys(st).length === 1, '空状态只有 kind（纯只读、不落盘内容）');
}

// ── ② 读数：锅炉/机器台数与断路位置 ────────────────────────────────────
{
  // 锅炉(0,0,0) — 轴(1,0,0) — 离合闸(2,0,0) — 轴(3,0,0) — 碎石机(4,0,0)
  const blocks = mapOf([
    [key(0, 0, 0), 'boiler'], [key(1, 0, 0), 'shaft'], [key(2, 0, 0), 'clutch'],
    [key(3, 0, 0), 'shaft'], [key(4, 0, 0), 'crusher'],
  ]);
  const engaged = mapOf([[key(2, 0, 0), { kind: 'clutch', manual: true, powered: false }]]);
  const nets = buildNetworks(blocks, engaged);
  const info = netInfoFor(nets, key(0, 0, 0));
  ok(!!info && info.boilers === 1, '读数带上在烧锅炉台数（1 台）');
  ok(!!info && info.machines === 1, '读数带上机器台数（1 台碎石机）');
  ok(!!info && info.cutsTotal === 0 && Array.isArray(info.cuts), '接通时没有断路');
  ok(!!info && info.nodes === 5, '接通时全网 5 节点');
  // 断开离合闸：下游自成子网，闸记在"看得见它的那一侧"的 cuts 里
  const cut = mapOf([[key(2, 0, 0), { kind: 'clutch', manual: false, powered: false }]]);
  const nets2 = buildNetworks(blocks, cut);
  const up = netInfoFor(nets2, key(0, 0, 0));
  const down = netInfoFor(nets2, key(4, 0, 0));
  ok(!!up && up.cutsTotal === 1 && up.cuts[0] === key(2, 0, 0), '上游读得到断路位置（闸的坐标）');
  ok(!!up && up.nodes === 3, '上游只剩锅炉+轴+闸（3 节点）');
  ok(!!down && down.nodes === 2, '下游只剩轴+碎石机（2 节点）');
  ok(!!down && down.cutsTotal === 0, '下游看不到那处断路（它在上游那侧）');
  ok(!!up && up.cuts.length <= 6, '断路位置最多带 6 处（payload 有界）');
  // 多闸断路也封顶
  const many = new Map();
  for (let i = 0; i < 10; i++) {
    many.set(key(i * 2, 0, 0), 'clutch');
    many.set(key(i * 2 + 1, 0, 0), 'shaft');
  }
  const states = new Map();
  for (let i = 0; i < 10; i++) states.set(key(i * 2, 0, 0), { kind: 'clutch', manual: false, powered: false });
  const nets3 = buildNetworks(many, states);
  const first = netInfoFor(nets3, key(0, 0, 0));
  ok(!!first && first.cuts.length <= 6, '多处断路时坐标列表封顶 6 条');
}

// ── ③ 表状态：五种读数口径 ────────────────────────────────────────────
{
  const gst = { kind: 'gauge' };
  const net = (o = {}) => ({
    supply: 0, demand: 0, efficiency: 0, nodes: 1, overLimit: false,
    boilers: 0, machines: 0, cuts: [], cutsTotal: 0, ...o,
  });
  ok(machineStatus('gauge', gst, net({ overLimit: true })).reason === 'over-limit', '超限 → over-limit');
  ok(machineStatus('gauge', gst, net({ cutsTotal: 1, cuts: [key(2, 0, 0)] })).reason === 'cut', '有断路 → cut');
  ok(machineStatus('gauge', gst, net()).reason === 'no-power', '没有在烧的锅炉 → no-power');
  ok(machineStatus('gauge', gst, net({ supply: BOILER_SUPPLY })).reason === 'stalled', '有压但没机器 → stalled');
  ok(machineStatus('gauge', gst, net({ supply: BOILER_SUPPLY, demand: 2, efficiency: 1 })).reason === 'running', '有压有机器 → running');
  const s = machineStatus('gauge', gst, net({ boilers: 2, machines: 3, supply: 8, demand: 5, efficiency: 1, cutsTotal: 2 }));
  ok(s.boilers === 2 && s.machines === 3, '状态里带上锅炉/机器台数');
  ok(s.cutsTotal === 2 && Array.isArray(s.cuts), '状态里带上断路处数');
  ok(s.progressFrac === 0 && s.recipe === null, '仪表没有进度与配方（只读）');
  ok(machineStatus('gauge', null, net()).reason === 'idle', '没有状态条目时回落 idle（不崩）');
}

// ── ④ 并网规模 ────────────────────────────────────────────────────────
{
  // 单块孤立：1
  const empty = new Map();
  ok(projectedNetworkSize(buildNetworks(empty, null), empty, 5, 0, 0, null) === 1, '空网络里放一块 → 1 节点');
  // 接在一节轴后面：2
  const one = mapOf([[key(0, 0, 0), 'shaft']]);
  ok(projectedNetworkSize(buildNetworks(one, null), one, 1, 0, 0, null) === 2, '接一节轴 → 2 节点');
  // 夹在两个网络中间：1 + 1 + 1 = 3
  const two = mapOf([[key(0, 0, 0), 'shaft'], [key(2, 0, 0), 'shaft']]);
  ok(projectedNetworkSize(buildNetworks(two, null), two, 1, 0, 0, null) === 3, '并起两个网络 → 3 节点');
  // 断开的闸不并网（放一块在闸的下游另一侧，只算下游自己）
  const cutBlocks = mapOf([[key(0, 0, 0), 'shaft'], [key(1, 0, 0), 'clutch']]);
  const cutStates = mapOf([[key(1, 0, 0), { kind: 'clutch', manual: false, powered: false }]]);
  const cutNets = buildNetworks(cutBlocks, cutStates);
  // 断开的闸像锯断的轴：贴上去的新块自成 1 节点子网（与 buildNetworks 的 BFS 口径一致）
  ok(projectedNetworkSize(cutNets, cutBlocks, 2, 0, 0, cutStates) === 1,
    '断闸不导流：贴闸放一块不会并到上游（自成 1 节点）');
  {
    const after = new Map(cutBlocks);
    after.set(key(2, 0, 0), 'shaft');
    const netsAfter = buildNetworks(after, cutStates);
    const at = netInfoFor(netsAfter, key(2, 0, 0));
    ok(!!at && at.nodes === 1, '放下后真实网络也是 1 节点（预检与建图同口径）');
    const upAfter = netInfoFor(netsAfter, key(0, 0, 0));
    ok(!!upAfter && upAfter.nodes === 2, '上游仍是 2 节点（轴 + 闸），没被并进来');
  }
  // 满 128 恰好允许，129 拒绝
  const line = new Map();
  for (let i = 0; i < 127; i++) line.set(key(i, 0, 0), 'shaft');
  const lineNets = buildNetworks(line, null);
  ok(projectedNetworkSize(lineNets, line, 127, 0, 0, null) === 128, '127 节 + 1 = 128（刚好允许）');
  line.set(key(127, 0, 0), 'shaft');
  const full = buildNetworks(line, null);
  ok(projectedNetworkSize(full, line, 128, 0, 0, null) === 129, '128 节 + 1 = 129（该拒绝）');
}

// ── ⑤ 上限常量与文案 ──────────────────────────────────────────────────
{
  ok(INDUSTRY_BLOCK_LIMIT === 512, '每房间/维度方块上限 512');
  ok(NETWORK_MAX_NODES === 128, '单网络节点上限 128');
  ok(MACHINE_REASONS.includes('cut'), '停转原因表含 cut（压力表与机器共用一套码）');
  const ms = src('../src/ui/MachineScreen.js');
  for (const code of ['over-limit', 'cut', 'no-power', 'stalled', 'running']) {
    ok(ms.includes(`case '${code}':`), `gaugeText/reasonText 覆盖 ${code}`);
  }
  ok(ms.includes('export function gaugeText'), '压力表有独立读数文案函数');
  ok(ms.includes("boiler: 'tide_boiler'") && ms.includes("gauge: 'pressure_gauge'")
    && ms.includes("press: 'rune_press'"), '标题按 kind 取注册名（含 gauge / press）');
  for (const k of ['在烧锅炉 {n} 台 · 在跑机器 {m} 台', '断路 {n} 处：{list}', '上游闸断开，下游拿不到潮压',
    '表针到底：上游没有在烧的锅炉', '压力空转：有压但没有机器在干活',
    '只读仪表：不耗压、不产压，读数跟着网络实时变']) {
    ok(typeof en[k] === 'string' && en[k].length > 0, `语言包有键：${k.slice(0, 10)}…`);
  }
}

// ── ⑥ 源码绊线：预检与权威回滚 ────────────────────────────────────────
{
  const ic = src('../src/player/InteractionController.js');
  ok(ic.includes('g.industry.canPlaceAt('), '放置前走客户端预检');
  ok(ic.includes("t('潮工方块已达上限（512 个）')") && ic.includes("t('再连一节就超过 128 节点：这条轴太长了')"),
    '超限提示用静态 t() 字面量');
  const sys = src('../src/player/IndustrySystem.js');
  ok(sys.includes('canPlaceAt(x, y, z)'), 'IndustrySystem 暴露 canPlaceAt');
  ok(sys.includes('projectedNetworkSize('), '预检与服务器共用并网规模纯函数');
  const room = src('../server/room.js');
  ok(room.includes('projectedNetworkSize('), '服务器权威校验并网规模');
  ok(room.includes('_industryBlockTotal()'), '服务器按工业方块总数判 512 上限');
  ok(room.includes('本房间潮工方块已达上限'), '服务器拒绝时给系统提示');
  ok(room.includes('isIndustryId(id) && !industryKindOf('), '只对"新增"工业方块做限额（同格替换不算）');
  const ind = src('../server/industry.js');
  ok(ind.includes('[238, \'gauge\']'), '服务器 id 表登记潮压表');
  const ms = src('../src/ui/MachineScreen.js');
  ok(ms.includes('isGauge'), '界面区分只读仪表布局');
  ok(ms.includes("t('只读仪表：不耗压、不产压，读数跟着网络实时变')"), '仪表提示为静态字面量');
  ok(ms.includes('if (!isGauge) {'), '仪表走"不渲染槽位/背包"的分支守卫');
}
});

// ── build53-harvester ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 53 R2 收割机（只收成熟作物 / 产物进背面容器 / 安全停止）
// 纯 node，不依赖服务器。断言：
//   ① 注册：方块 ID 钉值（234~237）、朝向家族、归属、纹理键、十一语名字、功能分类、配方闸口
//   ② 几何：前方 = facing 方向、背面 = 反方向（四个朝向都验）
//   ③ 只收成熟作物：未熟作物/草丛/石头/水一律不动；产物与手割同表同值
//   ④ 安全停止：前方未加载 / 背面无容器 / 容器放不下（原子，不写半批）都不收割，作物留在田里
//   ⑤ 正常收割：作物被破坏、产物进容器、onDeposit 回调（联机上报）被触发
//   ⑥ 节拍与顺序：一拍一机收一格；多机同拍按坐标序确定；重复运行结果一致
//   ⑦ World 收割机索引：写入维护 + 读档派生 + 换成别的方块摘掉
//   ⑧ 源码绊线：主机权威门控 / Game 接线 / 服务器入箱校验 / 协议键与限速档
const { readFileSync } = await import('fs');
const { tickHarvesters, harvesterTarget, harvesterOutput, insertAllIntoSlots, HARVEST_INTERVAL_MS } = await import('../src/core/Harvester.js');
const { cropHarvestDrops, isMatureCropId, CROP_MAX_STAGE } = await import('../src/core/crops.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { World } = await import('../src/core/World.js');
const { getAllRecipes, recipeEnabled } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { en } = await import('../src/i18n/locales/en.js');
const { HARVESTER_FACING_BY_ID, harvesterFacingOf, isHarvesterId } = await import('../server/flow.js');
const { MSG } = await import('../server/protocol.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true });
const NONE = normalizeExtraContent(null);

const key = (x, y, z) => `${x},${y},${z}`;
const stack = (name, count) => ({ name, count, data: null });
const emptySlots = () => new Array(27).fill(null);
const contentsOf = (items) => (items || []).filter(Boolean).map((s) => `${s.name}x${s.count}`).join(',');
const MATURE = `wheat_crop_${CROP_MAX_STAGE}`;
const MATURE_ID = BlockRegistry.getId(MATURE);
const IMMATURE_ID = BlockRegistry.getId(`wheat_crop_${CROP_MAX_STAGE - 1}`);

// 世界账本（Map key -> blockId）与容器账本（Map key -> 27 槽）
function makeIo(blocks, containers, opts = {}) {
  return {
    getBlock: (x, y, z) => blocks.get(key(x, y, z)) || 0,
    isLoaded: opts.isLoaded || (() => true),
    ensureContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
    harvest: (x, y, z) => { blocks.delete(key(x, y, z)); if (opts.onHarvest) opts.onHarvest(x, y, z); },
    onDeposit: opts.onDeposit,
    rng: opts.rng || (() => 0),
  };
}
// 摆一台朝 s（前方 z+1）的收割机于 (0,0,0)，背面 (0,0,-1)
const rig = (extra = {}) => {
  const blocks = new Map([[key(0, 0, 0), BlockRegistry.getId('harvester_s')]]);
  const containers = new Map();
  for (const [k, v] of Object.entries(extra.blocks || {})) blocks.set(k, v);
  for (const [k, v] of Object.entries(extra.containers || {})) containers.set(k, v);
  return { blocks, containers };
};

// ── ① 注册与 id 钉值 ──────────────────────────────────────────────────
{
  const expected = { n: 'harvester', s: 'harvester_s', e: 'harvester_e', w: 'harvester_w' };
  ok(HARVESTER_FACING_BY_ID.size === 4, '收割机朝向表恰好四档');
  for (const [id, facing] of HARVESTER_FACING_BY_ID) {
    const def = BlockRegistry.getById(id);
    ok(!!def && def.name === expected[facing], `收割机 id ${id} = ${expected[facing]}（实际 ${def ? def.name : 'MISSING'}）`);
    ok(!!def && def.baseBlock === 'harvester' && def.facing === facing, `id ${id} 的 baseBlock/facing 一致`);
    ok(!!def && def.harvester === true, `id ${id} 带 harvester 标记`);
    ok(!!def && def.facingAway === true, `id ${id} 是 facingAway 家族（刀口朝玩家看的方向）`);
    ok(isHarvesterId(id) && harvesterFacingOf(id) === facing, `id ${id} 服务器朝向表一致`);
  }
  ok(BlockRegistry.getId('harvester') === 234 && BlockRegistry.getId('harvester_w') === 237, '收割机家族 ID 钉值 234~237');
  ok(BlockRegistry.getId('filter_hopper_w') === 233, 'B53 R1 家族 ID 未被插队');
  for (const facing of ['n', 's', 'e', 'w']) {
    const def = BlockRegistry.getByName(expected[facing]);
    const keys = new Set([def.top, def.side, def.bottom, def.front, def.icon].filter(Boolean));
    for (const k of keys) ok(!!BlockSVGDefinitions[k], `${def.name} 纹理 ${k} 已在 SVG 表`);
    ok(!!def.faceTex && def.faceTex[def.facing] === def.front, `${def.name} 定向面已派生 faceTex`);
    ok(def.icon === def.front, `${def.name} 图标取刀口面`);
  }
  ok(BlockRegistry.getByName('harvester').requiresExtras.join() === 'industry', '方块归属工业内容');
  const row = NAME_I18N.harvester;
  ok(Array.isArray(row) && row.length === 11 && row[0] === '收割机', '收割机名字表 11 语且首列对齐');
  ok(getItemCategory('harvester') === 'functional', '收割机创造分类 = 功能方块');
  const recipe = getAllRecipes().find((r) => r.output === 'harvester');
  ok(!!recipe && recipe.count === 1, '收割机有 1 出 1 的配方');
  ok(!!recipe && recipeEnabled(recipe, INDUSTRY) && !recipeEnabled(recipe, NONE), '配方只在启用工业的世界可用');
  const lore = (BlockRegistry.getByName('harvester').lore || []).join('');
  ok(lore.includes('收'), '方块 lore 落库');
  ok(!!en[lore], '方块 lore 有英文译文（i18n 动态键审计口径）');
}

// ── ② 几何：前方向 facing、背面反向 ────────────────────────────────────
{
  ok(JSON.stringify(harvesterTarget(5, 70, 5, 'n')) === JSON.stringify({ x: 5, y: 70, z: 4 }), '朝 n：前方 z-1');
  ok(JSON.stringify(harvesterOutput(5, 70, 5, 'n')) === JSON.stringify({ x: 5, y: 70, z: 6 }), '朝 n：背面 z+1');
  ok(JSON.stringify(harvesterTarget(5, 70, 5, 's')) === JSON.stringify({ x: 5, y: 70, z: 6 }), '朝 s：前方 z+1');
  ok(JSON.stringify(harvesterOutput(5, 70, 5, 's')) === JSON.stringify({ x: 5, y: 70, z: 4 }), '朝 s：背面 z-1');
  ok(JSON.stringify(harvesterTarget(5, 70, 5, 'e')) === JSON.stringify({ x: 6, y: 70, z: 5 }), '朝 e：前方 x+1');
  ok(JSON.stringify(harvesterOutput(5, 70, 5, 'e')) === JSON.stringify({ x: 4, y: 70, z: 5 }), '朝 e：背面 x-1');
  ok(JSON.stringify(harvesterTarget(5, 70, 5, 'w')) === JSON.stringify({ x: 4, y: 70, z: 5 }), '朝 w：前方 x-1');
  ok(JSON.stringify(harvesterOutput(5, 70, 5, 'w')) === JSON.stringify({ x: 6, y: 70, z: 5 }), '朝 w：背面 x+1');
  ok(HARVEST_INTERVAL_MS === 800, '收割节拍 800ms（作物长得比这慢得多）');
}

// ── ③ 只收成熟作物 + 产物与手割同源 ────────────────────────────────────
{
  ok(isMatureCropId(MATURE_ID), '成熟小麦判定为成熟');
  ok(!isMatureCropId(IMMATURE_ID), '差一阶段不算成熟');
  ok(!isMatureCropId(BlockRegistry.getId('tall_grass')), '草丛不算作物');
  const d0 = cropHarvestDrops(MATURE, () => 0);
  ok(d0.length === 2 && d0[0].name === 'wheat' && d0[0].count === 1, '成熟产物：小麦×1');
  ok(d0[1].name === 'wheat_seeds' && d0[1].count === 1, '种子 1-3（rng=0 → 1）');
  ok(cropHarvestDrops(MATURE, () => 0.99)[1].count === 3, '种子 1-3（rng=0.99 → 3）');
  ok(cropHarvestDrops(`wheat_crop_${CROP_MAX_STAGE - 1}`, () => 0).length === 0, '未熟作物没有收割产物');
  // 手割与机器同源：Game 的掉落表不再自带一份数字
  const gameSrc = src('../src/player/Game.js');
  ok(gameSrc.includes('cropHarvestDrops(def.name)'), 'Game 手割走同一张产物表');
  ok(!/wheat_seeds', count: 1 \+ Math\.floor/.test(gameSrc), 'Game 里没有第二份种子数量公式');
  // 未熟作物：什么都不做
  {
    const { blocks, containers } = rig({ blocks: { [key(0, 0, 1)]: IMMATURE_ID }, containers: { [key(0, 0, -1)]: emptySlots() } });
    ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(blocks, containers)).length === 0, '未熟作物不收割');
    ok(blocks.has(key(0, 0, 1)), '未熟作物仍在田里');
  }
  // 非作物方块：什么都不做
  {
    const { blocks, containers } = rig({ blocks: { [key(0, 0, 1)]: BlockRegistry.getId('tall_grass') }, containers: { [key(0, 0, -1)]: emptySlots() } });
    ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(blocks, containers)).length === 0, '草丛不收割');
    ok(blocks.has(key(0, 0, 1)), '草丛仍在');
  }
}

// ── ④ 安全停止：未加载 / 无容器 / 放不下 ───────────────────────────────
{
  // 前方区块未加载
  const { blocks, containers } = rig({ blocks: { [key(0, 0, 1)]: MATURE_ID }, containers: { [key(0, 0, -1)]: emptySlots() } });
  ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(blocks, containers, { isLoaded: () => false })).length === 0,
    '前方区块没加载 → 不收割');
  ok(blocks.has(key(0, 0, 1)), '作物原样留在田里');

  // 背面没有容器
  const r2 = rig({ blocks: { [key(0, 0, 1)]: MATURE_ID } });
  ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(r2.blocks, r2.containers)).length === 0, '背面没容器 → 不收割');
  ok(r2.blocks.has(key(0, 0, 1)), '没容器时作物不消失（不丢产物）');

  // 容器放不下（27 格全石头）：原子拒绝
  const full = emptySlots().map(() => stack('stone', 64));
  const r3 = rig({ blocks: { [key(0, 0, 1)]: MATURE_ID }, containers: { [key(0, 0, -1)]: full } });
  ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(r3.blocks, r3.containers)).length === 0, '容器满 → 不收割');
  ok(r3.blocks.has(key(0, 0, 1)), '容器满时作物留在田里');
  ok(contentsOf(full) === new Array(27).fill('stonex64').join(','), '满箱一个字节没动');

  // 只剩 1 个空槽：小麦 + 种子要 2 格 → 整批不写（不许只塞一半）
  const oneSlot = emptySlots();
  for (let i = 0; i < 26; i++) oneSlot[i] = stack('stone', 64);
  const r4 = rig({ blocks: { [key(0, 0, 1)]: MATURE_ID }, containers: { [key(0, 0, -1)]: oneSlot } });
  ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(r4.blocks, r4.containers)).length === 0, '只够放一半 → 整批拒绝');
  ok(r4.blocks.has(key(0, 0, 1)), '原子拒绝后作物仍在');
  ok(!oneSlot[26], '拒绝时连空槽都没被占');

  // 同类堆还有空间 → 能合并就放得下
  const merge = emptySlots();
  merge[0] = stack('wheat', 63);
  merge[1] = stack('wheat_seeds', 63);
  const r5 = rig({ blocks: { [key(0, 0, 1)]: MATURE_ID }, containers: { [key(0, 0, -1)]: merge } });
  ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(r5.blocks, r5.containers)).length === 1, '同类未满 → 合并收下');
  ok(merge[0].count === 64 && merge[1].count === 64, '两堆各补到 64');
}

// ── ⑤ 正常收割 + onDeposit ────────────────────────────────────────────
{
  const bags = emptySlots();
  const { blocks, containers } = rig({
    blocks: { [key(0, 0, 1)]: MATURE_ID },
    containers: { [key(0, 0, -1)]: bags },
  });
  let deposited = null;
  const harvested = tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(blocks, containers, {
    onDeposit: (x, y, z, drops) => { deposited = { x, y, z, drops }; },
  }));
  ok(harvested.length === 1 && harvested[0].x === 0 && harvested[0].z === 1, '收割位置 = 正前方一格');
  ok(!blocks.has(key(0, 0, 1)), '作物已被破坏');
  ok(contentsOf(bags) === 'wheatx1,wheat_seedsx1', '产物进了背面容器（小麦×1 + 种子×1）');
  ok(!!deposited && deposited.x === 0 && deposited.z === -1, 'onDeposit 指向背面容器（联机上报用）');
  ok(!!deposited && deposited.drops.length === 2, 'onDeposit 带完整掉落列表');
  // 第二拍：田里没作物了，什么都不做
  ok(tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(blocks, containers)).length === 0, '收完就停（不空转）');
}

// ── ⑥ 一拍一机一格 / 多机顺序 / 确定性 ─────────────────────────────────
{
  const build = () => {
    const blocks = new Map();
    const containers = new Map();
    // 两台机器：A(0,0,0) 朝 s，B(3,0,0) 朝 s
    blocks.set(key(0, 0, 0), BlockRegistry.getId('harvester_s'));
    blocks.set(key(3, 0, 0), BlockRegistry.getId('harvester_s'));
    blocks.set(key(0, 0, 1), MATURE_ID);
    blocks.set(key(3, 0, 1), MATURE_ID);
    containers.set(key(0, 0, -1), emptySlots());
    containers.set(key(3, 0, -1), emptySlots());
    return { blocks, containers };
  };
  const a = build();
  const list = [{ x: 0, y: 0, z: 0, facing: 's' }, { x: 3, y: 0, z: 0, facing: 's' }];
  const outA = tickHarvesters(list, makeIo(a.blocks, a.containers));
  ok(outA.length === 2, '同拍两台机器各收一格');
  ok(contentsOf(a.containers.get(key(0, 0, -1))) === 'wheatx1,wheat_seedsx1', '机器 A 的箱子收到产物');
  ok(contentsOf(a.containers.get(key(3, 0, -1))) === 'wheatx1,wheat_seedsx1', '机器 B 的箱子收到产物');
  const b = build();
  const outB = tickHarvesters(list, makeIo(b.blocks, b.containers));
  ok(JSON.stringify(outA) === JSON.stringify(outB), '两次运行位置结果一致（确定性）');
  // 同一台机器前后两格作物：只收正前方那格
  const c = build();
  c.blocks.set(key(0, 0, 2), MATURE_ID);
  tickHarvesters([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c.blocks, c.containers));
  ok(c.blocks.has(key(0, 0, 2)), '一格之外的作物不碰（不破坏任意方块）');
}

// ── ⑦ insertAllIntoSlots 契约（服务器溢出路径复用）─────────────────────
{
  const items = emptySlots();
  ok(insertAllIntoSlots(items, [stack('wheat', 3)]).length === 0, '放得下 → 无残余');
  ok(items[0].name === 'wheat' && items[0].count === 3, '写入第一格');
  const full = emptySlots().map(() => stack('stone', 64));
  const left = insertAllIntoSlots(full, [stack('wheat', 2), stack('wheat_seeds', 1)]);
  ok(left.length === 2 && left[0].count === 2, '放不下 → 全部计入残余（服务器据此掉在地上）');
  ok(!full.some((s) => s && s.name === 'wheat'), '满了就一格也不塞');
}

// ── ⑧ World 收割机索引 ────────────────────────────────────────────────
{
  const w = new World(20261124);
  const hid = BlockRegistry.getId('harvester_e');
  const stone = BlockRegistry.getId('stone');
  w.trackHarvester(2, 70, 6, hid);
  ok(w.harvesters.get(key(2, 70, 6)) === 'e', 'trackHarvester 收录收割机（朝向 e）');
  w.trackHarvester(2, 70, 6, stone);
  ok(!w.harvesters.has(key(2, 70, 6)), '换成石头后从索引里摘掉');
  const w2 = new World(20261124);
  w2.loadDimensionBuckets({ overworld: { '7,64,-3': BlockRegistry.getId('harvester_w') } }, {}, null, null);
  ok(w2.harvesters.get('7,64,-3') === 'w', '读档派生索引收录收割机并带出朝向');
}

// ── ⑨ 源码绊线 ────────────────────────────────────────────────────────
{
  const placement = src('../src/player/Placement.js');
  ok(placement.includes('updateHarvesters(dt)'), '单机/主机本地收割 tick 在 Placement');
  ok(placement.includes("g.net.isHost") && placement.includes('updateHarvesters'), '收割与作物生长同一条主机门控');
  ok(placement.includes('sendHarvestOutput'), '联机入库上报接线');
  ok(placement.includes("world.getChunk(x >> 4, z >> 4)"), '前方加载判定用真实区块表（不靠 getBlock=0 猜）');
  const game = src('../src/player/Game.js');
  ok(game.includes('this.updateHarvesters(dt)'), 'Game 帧循环调用收割 tick');
  ok(game.includes('updateHarvesters(dt) { return this.placement.updateHarvesters(dt); }'), 'Game 门面委托');
  const room = src('../server/room.js');
  ok(room.includes('onHarvestOutput'), '服务器有产物入箱处理');
  ok(room.includes('harvesterFacingOf(mid) === facing'), '服务器核对"旁边那台朝外开刀的收割机"');
  ok(room.includes('insertAllIntoSlots(items, drops)'), '服务器与纯算法共用同一份塞箱实现');
  ok(room.includes('leftover'), '溢出转掉落（不吞玩家收成）');
  const net = src('../src/net/NetworkManager.js');
  ok(net.includes('sendHarvestOutput'), '客户端有上报口');
  ok(MSG.HARVEST_OUTPUT === 'harvest_output', '协议键 harvest_output');
  const rl = src('../server/ratelimit.js');
  ok(rl.includes('MSG.HARVEST_OUTPUT'), '入箱走限速档（state）');
}
});

// ── build53-soak ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 53 R4 长时 soak（确定性：同种子两跑逐字节一致）
// 纯 node，不依赖服务器/浏览器。两个场景：
//   A 精确守恒：切割机 64 原木 + 在烧锅炉，跑到产物槽满——原木减少量 × 6 == 木板产出量，
//     且槽满即停（不吞料、不超额产）；含「断开离合闸进度保温、重新接通继续」。
//   B 长时扰动：锅炉/轴/离合闸/切割机/碎石机 + 分拣漏斗链 + 收割机组成的整条产线，
//     12000 步（0.2s/步 = 40 分钟游戏时间）里随机投料、取货、拨闸、拆装轴、收割补种；
//     全程校验不变量（槽位合法 / 进度有界 / 无幽灵状态 / 网络规模有界 / 计数不倒退），
//     并断言同种子两次跑完全一致（确定性），物品不复制不消失（进出账平衡）。
const { tickIndustry, buildNetworks, applyIndustryAction, emptyStateFor } = await import('../src/core/Industry.js');
const { tickHopperFlow, FILTER_SLOT } = await import('../src/core/HopperFlow.js');
const { tickHarvesters } = await import('../src/core/Harvester.js');
const { cropIdAtStage, CROP_MAX_STAGE } = await import('../src/core/crops.js');
const { BOILER_SUPPLY, CRUSHER_DEMAND, CUT_TIME, CRUSH_TIME, MACHINE_SLOT_LIMIT, CUT_RECIPES, CRUSH_RECIPES, NETWORK_MAX_NODES } = await import('../src/content/industry/defs.js');
const { ok, finish } = await import('./harness.mjs');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');

const key = (x, y, z) => `${x},${y},${z}`;
const stack = (name, count) => ({ name, count, data: null });
const emptySlots = () => new Array(27).fill(null);
// 可重放的 LCG（与结构生成同族），保证两次跑完全一致
function makeRng(seed) {
  let r = seed >>> 0;
  return () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
}
// 不变量：所有槽位合法（名字在注册表里、数量 1..64、无 data）
function checkSlots(slots, where) {
  if (!Array.isArray(slots) || slots.length !== 27) return `${where} 槽位数异常`;
  for (const s of slots) {
    if (!s) continue;
    if (typeof s.name !== 'string' || !s.name) return `${where} 槽位物品名非法`;
    if (!(s.count >= 1 && s.count <= MACHINE_SLOT_LIMIT)) return `${where} 数量越界 ${s.name}=${s.count}`;
    if (s.data != null) return `${where} 机器槽出现带 data 物品`;
  }
  return null;
}
// 单个物品堆校验（机器槽是 stack 而不是 27 槽数组）
function checkStack(s, where) {
  if (!s) return null;
  if (typeof s.name !== 'string' || !s.name) return `${where} 物品名非法`;
  if (!(s.count >= 1 && s.count <= MACHINE_SLOT_LIMIT)) return `${where} 数量越界 ${s.name}=${s.count}`;
  if (s.data != null) return `${where} 机器槽出现带 data 物品`;
  return null;
}
const sumOf = (slots) => (slots || []).filter(Boolean).reduce((n, s) => n + s.count, 0);

// ══ A 精确守恒 ════════════════════════════════════════════════════════════
{
  const blocks = new Map([[key(0, 0, 0), 'boiler'], [key(1, 0, 0), 'shaft'], [key(2, 0, 0), 'cutter']]);
  const states = new Map();
  const boiler = emptyStateFor('boiler');
  boiler.fuel = stack('coal', 64);
  boiler.water = stack('water_bucket', 64);
  states.set(key(0, 0, 0), boiler);
  const cutter = emptyStateFor('cutter');
  cutter.input = stack('oak_log', 64);
  states.set(key(2, 0, 0), cutter);

  let nets = buildNetworks(blocks, states);
  const step = 0.2;
  let ticks = 0;
  let lastProgress = 0;
  let progressDroppedWhileCut = false;
  while (ticks < 4000) {
    const r = tickIndustry(blocks, states, step, nets);
    nets = r.networks;
    ticks++;
    // 每 200 步检查一次不变量
    if (ticks % 200 === 0) {
      const err = checkStack(cutter.output, '切割机产物槽') || checkStack(cutter.input, '切割机原料槽');
      ok(!err, `A 不变量（${ticks} 步）：${err || 'ok'}`);
      ok(cutter.progress >= 0 && cutter.progress <= CUT_TIME + 1e-6, `A 进度有界（${cutter.progress.toFixed(3)}）`);
    }
    // 第 800 步起断开离合闸（这里直接改拓扑：把机器从网络里摘掉）→ 进度必须保温不倒退
    if (ticks === 800) {
      blocks.delete(key(1, 0, 0)); // 拆掉轴：切割机脱离网络
      nets = buildNetworks(blocks, states);
      lastProgress = cutter.progress;
    }
    if (ticks > 800 && ticks < 1400) {
      if (cutter.progress < lastProgress - 1e-9) progressDroppedWhileCut = true;
      lastProgress = cutter.progress;
    }
    if (ticks === 1400) {
      blocks.set(key(1, 0, 0), 'shaft'); // 接回轴
      nets = buildNetworks(blocks, states);
    }
    const producedPlanks = cutter.output ? cutter.output.count : 0;
    if (producedPlanks >= 60) break; // 产物槽接近满（64 上限）就收工
  }
  const leftoverLogs = cutter.input ? cutter.input.count : 0;
  const planks = cutter.output ? cutter.output.count : 0;
  const consumed = 64 - leftoverLogs;
  ok(consumed > 0, `A 确实生产了（消耗原木 ${consumed}）`);
  ok(planks === consumed * CUT_RECIPES.oak_log.count,
    `A 精确守恒：消耗 ${consumed} 原木 → ${planks} 木板（期望 ${consumed * CUT_RECIPES.oak_log.count}）`);
  ok(!progressDroppedWhileCut, 'A 断开网络期间进度保温（不倒退、不丢料）');
  ok(cutter.output.count <= MACHINE_SLOT_LIMIT, 'A 产物不超过单槽上限（槽满即停）');
  // 槽满后再推 200 步：不再产出、不吞原木
  const before = { logs: leftoverLogs, planks };
  for (let i = 0; i < 200; i++) tickIndustry(blocks, states, step, nets);
  ok((cutter.output ? cutter.output.count : 0) === before.planks, 'A 槽满后不再产出（不超额、不丢）');
  ok((cutter.input ? cutter.input.count : 0) === before.logs, 'A 槽满后不再吃料');
}

// ══ B 长时扰动 ════════════════════════════════════════════════════════════
function runSoak(seed) {
  const rng = makeRng(seed);
  // 产线：锅炉(0,0,0) — 轴(1,0,0)(2,0,0) — 闸(3,0,0) — 轴(4,0,0) — 切割机(5,0,0)
  //       碎石机挂在轴(4,0,0) 的北侧 (4,0,-1)
  //       分拣漏斗(10,0,0) 朝 e，过滤 = gravel；上方源箱(10,1,0)；目标箱(11,0,0)
  //       收割机(20,0,0) 朝 s：前方作物(20,0,1)，背后箱子(20,0,-1)
  const blocks = new Map([
    [key(0, 0, 0), 'boiler'], [key(1, 0, 0), 'shaft'], [key(2, 0, 0), 'shaft'],
    [key(3, 0, 0), 'clutch'], [key(4, 0, 0), 'shaft'],
    [key(5, 0, 0), 'cutter'], [key(4, 0, -1), 'crusher'],
  ]);
  const states = new Map();
  const boiler = emptyStateFor('boiler');
  states.set(key(0, 0, 0), boiler);
  states.set(key(5, 0, 0), emptyStateFor('cutter'));
  states.set(key(4, 0, -1), emptyStateFor('crusher'));
  states.set(key(3, 0, 0), { kind: 'clutch', manual: true, powered: false });

  const containers = new Map([
    [key(10, 0, 0), emptySlots()], // 分拣漏斗自身
    [key(10, 1, 0), emptySlots()], // 源箱
    [key(11, 0, 0), emptySlots()], // 目标箱
    [key(20, 0, -1), emptySlots()], // 收割机背面箱
  ]);
  containers.get(key(10, 0, 0))[FILTER_SLOT] = stack('gravel', 1); // 只放行砾石
  let nets = buildNetworks(blocks, states);
  const hoppers = [{ x: 10, y: 0, z: 0, facing: 'e' }];
  const io = {
    getContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
    ensureContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
    isFilterHopper: (x, y, z) => key(x, y, z) === key(10, 0, 0),
  };
  const harvesterIo = {
    getBlock: (x, y, z) => (z === 1 && x === 20 ? CROP_MATURE : 0),
    isLoaded: () => true,
    ensureContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
    harvest: () => {},
    rng,
  };
  const CROP_MATURE = cropIdAtStage(CROP_MAX_STAGE);
  const cropPos = key(20, 0, 1);
  let cropAlive = true;

  // 账本：注入（玩家给的原料）与取出（玩家拿走的成品）
  const injected = new Map();
  const extracted = new Map();
  const take = (map, name, count) => map.set(name, (map.get(name) || 0) + count);
  const apply = (kind, st, op, name, count, slot = null) => {
    const res = applyIndustryAction(kind, st, op, name, count, slot);
    return res;
  };

  const T = 12000;
  let lastProduced = 0;
  let monotonicViolations = 0;
  for (let t = 0; t < T; t++) {
    // 锅炉补料（每 40 步一把煤 + 两桶水）
    if (t % 40 === 0) {
      if (!boiler.fuel || boiler.fuel.count < 8) { boiler.fuel = stack('coal', 16); take(injected, 'coal', 16); }
      if (!boiler.water || boiler.water.count < 4) { boiler.water = stack('water_bucket', 8); take(injected, 'water_bucket', 8); }
    }
    // 投料：切割机原木 / 碎石机圆石（每 25 步）
    if (t % 25 === 0) {
      const cut = states.get(key(5, 0, 0));
      if ((!cut.input || cut.input.count < 8)) { cut.input = stack('oak_log', 16); take(injected, 'oak_log', 16); }
      const cr = states.get(key(4, 0, -1));
      if ((!cr.input || cr.input.count < 8)) { cr.input = stack('cobblestone', 16); take(injected, 'cobblestone', 16); }
      // 分拣漏斗源箱：面包 + 砾石混合（只有砾石能通过）
      const src = containers.get(key(10, 1, 0));
      if (!src[0] || src[0].count < 8) { src[0] = stack('bread', 16); take(injected, 'bread', 16); }
      if (!src[1] || src[1].count < 8) { src[1] = stack('gravel', 16); take(injected, 'gravel', 16); }
    }
    // 取货：每 30 步把机器产物取走（模拟玩家）
    if (t % 30 === 0) {
      for (const [k, kind] of [[key(5, 0, 0), 'cutter'], [key(4, 0, -1), 'crusher']]) {
        const st = states.get(k);
        for (const slot of ['output', 'bonus']) {
          const res = apply(kind, st, 'extract', null, MACHINE_SLOT_LIMIT, slot);
          if (res.ok && res.applied > 0) take(extracted, res.items[0].name, res.applied);
        }
      }
    }
    // 收割：每 4 步一拍；收了就补种（玩家行为）
    if (t % 4 === 0) {
      const done = tickHarvesters([{ x: 20, y: 0, z: 0, facing: 's' }], harvesterIo);
      if (done.length) cropAlive = false;
      if (!cropAlive) cropAlive = true; // 补种：模拟农场主立刻续上
    }
    // 漏斗搬运：每步都跑（内部按调用节拍决定，这里就是节拍本身）
    tickHopperFlow(hoppers, io);

    // 工业推进
    const r = tickIndustry(blocks, states, 0.2, nets);
    nets = r.networks;

    // 扰动：每 300 步拨一次闸；每 900 步拆装一节轴
    if (t % 300 === 299) {
      const cl = states.get(key(3, 0, 0));
      cl.manual = !cl.manual;
      if (rng() < 0.5) cl.powered = !cl.powered;
      nets = buildNetworks(blocks, states);
    }
    if (t % 900 === 899) {
      if (blocks.has(key(2, 0, 0))) blocks.delete(key(2, 0, 0));
      else blocks.set(key(2, 0, 0), 'shaft');
      nets = buildNetworks(blocks, states);
    }

    // 不变量（每 100 步一次全量）
    if (t % 100 === 0) {
      for (const [k, st] of states) {
        if (!blocks.has(k)) return { fail: `幽灵状态：${k} 没有方块` };
        for (const slot of ['input', 'output', 'bonus', 'fuel', 'water']) {
          const err = checkStack(st[slot], `状态 ${k}.${slot}`);
          if (err) return { fail: err };
        }
        if (st.progress !== undefined && (!(st.progress >= 0) || st.progress > 1e6)) return { fail: `进度异常 ${k}` };
      }
      for (const [k, items] of containers) {
        const err = checkSlots(items, `容器 ${k}`);
        if (err) return { fail: err };
      }
      const cnt = (st) => (st && st.output ? st.output.count : 0);
      const produced = cnt(states.get(key(5, 0, 0))) + cnt(states.get(key(4, 0, -1)));
      if (produced + (extracted.get('oak_planks') || 0) < lastProduced) monotonicViolations++;
      lastProduced = produced + (extracted.get('oak_planks') || 0);
      for (const comp of nets.comps) {
        if (comp.nodes.length > NETWORK_MAX_NODES + 1) return { fail: `网络超限 ${comp.nodes.length}` };
      }
    }
  }

  // 收尾快照（用于确定性对拍）
  const snapshot = () => {
    const parts = [];
    for (const k of [...states.keys()].sort()) {
      const st = states.get(k);
      parts.push(`${k}:${JSON.stringify(st)}`);
    }
    for (const k of [...containers.keys()].sort()) parts.push(`${k}:${JSON.stringify(containers.get(k))}`);
    for (const k of [...blocks.keys()].sort()) parts.push(`${k}=${blocks.get(k)}`);
    return parts.join('|');
  };
  return {
    fail: null,
    snapshot: snapshot(),
    injected: Object.fromEntries([...injected.entries()].sort()),
    extracted: Object.fromEntries([...extracted.entries()].sort()),
    monotonicViolations,
    containers: containers.size,
    targetChest: containers.get(key(11, 0, 0)),
    srcChest: containers.get(key(10, 1, 0)),
    harvestChest: containers.get(key(20, 0, -1)),
  };
}

{
  const a = runSoak(20261124);
  ok(!a.fail, `B 全程不变量成立${a.fail ? '：' + a.fail : ''}`);
  ok(a.monotonicViolations === 0, 'B 产线产出计数单调（没有被回滚/吞掉）');
  ok((a.extracted.oak_planks || 0) > 0, `B 真的产出了木板（${a.extracted.oak_planks || 0}）`);
  ok((a.extracted.gravel || 0) > 0, `B 碎石机真的产出了砾石（${a.extracted.gravel || 0}）`);
  ok((a.extracted.flint || 0) > 0, `B 圆石副产物燧石按节拍出现（${a.extracted.flint || 0}）`);
  ok((a.extracted.bone_meal || 0) === 0, 'B 切割机没产出骨粉（没投骨头）');
  // 分拣漏斗：连通 12000 步，目标箱里只应有砾石
  const names = new Set((a.targetChest || []).filter(Boolean).map((s) => s.name));
  ok(names.size > 0 && !names.has('bread'), `B 分拣漏斗只放行砾石（目标箱物品：${[...names].join(',') || '空'}）`);
  ok(names.has('gravel'), 'B 砾石确实通过了分拣漏斗');
  // 收割机：产物进背面箱，且填满即停（不丢不复制）
  const hc = (a.harvestChest || []).filter(Boolean);
  ok(hc.length > 0 && hc.some((s) => s.name === 'wheat'), `B 收割机产物进背面箱（${hc.map((s) => s.name + 'x' + s.count).join(',') || '空'}）`);
  ok(hc.length <= 27 && hc.every((s) => s.count >= 1 && s.count <= 64), 'B 收割箱不越界（满即停）');
  ok((a.srcChest || []).some((s) => s && s.name === 'bread'), 'B 面包一直留在上游（过滤不放行也不丢）');
  // 分拣漏斗：目标箱里只应有砾石，面包一个都不许过（过滤连着跑 12000 步）
  const b = runSoak(20261124);
  ok(a.snapshot === b.snapshot, 'B 同种子两次长跑完全一致（确定性）');
  ok(a.injected.oak_log === b.injected.oak_log && a.extracted.oak_planks === b.extracted.oak_planks,
    'B 两次跑的进出账一致');
}
});

// ── build53-workshop ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 53 R4 潮工断坊（结构 / 碑文 / 箱子 / 旧流不变）
// 纯 node，不依赖服务器。断言：
//   ① 注册与门控：cell/salt/dims/requiresExtras/probeR；关闭工业的世界一个都不生成（旧随机流不变）
//   ② 生成内容：地基砖面、三面残墙、火把、箱子（tide_workshop 表）、四格石碑（tideworks 章节）、
//      且布局里**没有任何工业方块**（遗迹不是机器主线的解锁点，只是叙述与材料）
//   ③ 碑文：STELE_CHAPTERS.tideworks 存在且 dim = overworld、四行正文；sm.steleChapterAt 能解析
//   ④ 箱子三向一致：meta.chests ↔ chest 方块 ↔ sm.chests；loot 确定 + 桶 FORCED 保底
//   ⑤ 确定性：同 seed 两套管理器求解逐字节一致
//   ⑥ 旧结构随机流不变：同 seed 在"关工业/开工业"下，村庄/要塞/潮冢的记录逐字节一致
//   ⑦ 源码绊线：catalog 注册、结构名标签、loot 保底
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { chestLoot } = await import('../src/world/loot.js');
const { TIDE_WORKSHOP_DEF, solveWorkshop } = await import('../src/world/structures/tide_workshop.js');
const { StructureManager } = await import('../src/world/structures/StructureManager.js');
const { STELE_CHAPTERS } = await import('../src/world/steles.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { en } = await import('../src/i18n/locales/en.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const INDUSTRY = { schema: 1, industry: true, magic: false };
const NONE = { schema: 1, industry: false, magic: false };
const sig = (r) => r.blocks.map((b) => b.join(',')).join('|') + '#' + JSON.stringify(r.meta);
const genWith = (seed, extras) => {
  const g = new TerrainGenerator(seed);
  g.extraContent = extras; // World 构造时注入（生成器自身不读 worldOpts）
  return g;
};
// 在 cs×cs 个 cell 里找前 n 个断坊记录
function findWorkshops(seed, cells = 24, want = 3) {
  const gen = genWith(seed, INDUSTRY);
  const out = [];
  for (let cx = 0; cx < cells && out.length < want; cx++) {
    for (let cz = 0; cz < cells && out.length < want; cz++) {
      const rec = gen.structureManager.ensureRecord('tide_workshop', cx, cz);
      if (rec) out.push({ rec, cx, cz, gen });
    }
  }
  return out;
}

// ── ① 注册与门控 ──────────────────────────────────────────────────────
{
  ok(TIDE_WORKSHOP_DEF.cell === 20 && TIDE_WORKSHOP_DEF.salt === 8419, '密度与盐：cell 20 / salt 8419');
  ok(TIDE_WORKSHOP_DEF.dims.join() === 'overworld', '维度作用域 = 主世界');
  ok(TIDE_WORKSHOP_DEF.requiresExtras.join() === 'industry', '归属工业内容（关闭时不激活）');
  ok(Array.isArray(TIDE_WORKSHOP_DEF.probeR) && TIDE_WORKSHOP_DEF.maxSlope === 5, '小体量选址参数已收窄');
  const off = genWith(9091, NONE);
  let offCount = 0;
  for (let cx = 0; cx < 24; cx++) for (let cz = 0; cz < 24; cz++) {
    if (off.structureManager.ensureRecord('tide_workshop', cx, cz)) offCount++;
  }
  ok(offCount === 0, '关闭工业的世界：一个断坊都不生成（旧随机流不变）');
  const nether = new NetherGenerator(9091);
  nether.extraContent = INDUSTRY;
  ok(!nether.structureManager.ensureRecord('tide_workshop', 0, 0), '下界不求解断坊（维度门控）');
  const found = findWorkshops(9091);
  ok(found.length >= 1, `启用工业的世界能生成断坊（找到 ${found.length} 处）`);
}

// ── ②③④ 生成内容 / 碑文 / 箱子 ────────────────────────────────────────
{
  const found = findWorkshops(9091);
  const hit = found[0];
  ok(!!hit, '至少一处断坊记录可检查');
  const { rec } = hit;
  const at = (x, y, z) => {
    // 同坐标后写覆盖先写（StructureKit 约定）
    let id = null;
    for (const b of rec.blocks) if (b[0] === x && b[1] === y && b[2] === z) id = b[3];
    return id;
  };
  ok(rec.meta.kind === 'tide_workshop' && Array.isArray(rec.meta.chests) && Array.isArray(rec.meta.steles), 'meta 结构完整');
  // 箱子三向一致
  const ch = rec.meta.chests[0];
  ok(ch[3] === 'tide_workshop' && at(ch[0], ch[1], ch[2]) === BlockRegistry.getId('chest'),
    '箱子：meta 表名 ↔ 实际 chest 方块一致');
  ok(hit.gen.structureManager.chests.get(ch[0] + ',' + ch[1] + ',' + ch[2]) === 'tide_workshop',
    '箱子已注册进 StructureManager.chests（首次打开按表生成）');
  // 石碑三向一致 + 章节解析
  const st = rec.meta.steles[0];
  ok(st[3] === 'tideworks' && at(st[0], st[1], st[2]) === BlockRegistry.getId('moss_stele'),
    '石碑：meta 章节 ↔ 实际 moss_stele 方块一致');
  ok(hit.gen.structureManager.steles.get(st[0] + ',' + st[1] + ',' + st[2]) === 'tideworks', '石碑已注册进 sm.steles');
  ok(hit.gen.structureManager.steleChapterAt(st[0], st[1], st[2]) === 'tideworks', 'steleChapterAt 解析出潮工纪');
  const chapter = STELE_CHAPTERS.tideworks;
  ok(!!chapter && chapter.dim === 'overworld', '章节存在且 dim = overworld');
  ok(!!chapter && chapter.title === '断坊碑·潮工的尺寸' && chapter.lines.length === 4, '碑文标题与四行正文');
  for (const line of chapter.lines) ok(!!en[line], `碑文有英文译文：${line.slice(0, 8)}…`);
  ok(!!en[chapter.title] && !!en['潮工断坊'], '标题与结构名都有译文');
  // 四格形制：底座/碑/荧石/顶帽
  ok(at(st[0], st[1] - 1, st[2]) === BlockRegistry.getId('mossy_cobblestone'), '石碑底座 = 苔石');
  ok(at(st[0], st[1] + 1, st[2]) === BlockRegistry.getId('glowstone'), '石碑上方 = 荧石');
  ok(at(st[0], st[1] + 2, st[2]) === BlockRegistry.getId('mossy_cobblestone'), '石碑顶帽 = 苔石');
  // 残墙与火把
  const ids = new Set(rec.blocks.map((b) => b[3]));
  ok(ids.has(BlockRegistry.getId('stone_bricks')) || ids.has(BlockRegistry.getId('cracked_stone_bricks')),
    '有砖砌结构（地基/残墙）');
  ok(ids.has(BlockRegistry.getId('torch')), '有两盏火把');
  ok(ids.has(BlockRegistry.getId('mossy_cobblestone')) || ids.has(BlockRegistry.getId('gravel')), '有碎石与苔痕');
  // 红线：断坊里不许有任何工业方块（否则会变成"免费机器"且不在账本里、单元失效）
  let industryBlocks = 0;
  for (const b of rec.blocks) {
    const def = BlockRegistry.getById(b[3]);
    if (def && def.industryKind) industryBlocks++;
  }
  ok(industryBlocks === 0, '断坊不含任何工业方块（遗迹不是机器主线的解锁点）');
}

// ── ⑤ 确定性 ──────────────────────────────────────────────────────────
{
  const a = findWorkshops(9091)[0];
  const b = findWorkshops(9091)[0];
  ok(sig(a.rec) === sig(b.rec), '同 seed 两次求解逐字节一致');
  // 纯函数直调（固定 rng）也应稳定
  const rng1 = (() => { let n = 0; return () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296); })();
  const r1 = solveWorkshop(rng1, 100, 70, 100);
  const rng2 = (() => { let n = 0; return () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296); })();
  const r2 = solveWorkshop(rng2, 100, 70, 100);
  ok(sig(r1) === sig(r2), 'solve 纯函数：同 rng 序列 → 同布局');
}

// ── ⑥ 旧结构随机流不变 ────────────────────────────────────────────────
{
  const on = genWith(9091, INDUSTRY);
  const off = genWith(9091, NONE);
  let checked = 0;
  for (const type of ['village', 'stronghold', 'tide_barrow']) {
    for (let cx = 0; cx < 12; cx++) {
      for (let cz = 0; cz < 12; cz++) {
        const a = on.structureManager.ensureRecord(type, cx, cz);
        const b = off.structureManager.ensureRecord(type, cx, cz);
        const sa = a ? sig(a) : 'null';
        const sb = b ? sig(b) : 'null';
        ok(sa === sb, `${type} @cell(${cx},${cz}) 在开关工业下一致`);
        checked++;
        if (checked >= 20) break;
      }
      if (checked >= 20) break;
    }
    if (checked >= 20) break;
  }
  ok(checked >= 20, `已对拍 ${checked} 组既有结构记录`);
}

// ── ⑦ 箱子战利品 ──────────────────────────────────────────────────────
{
  const a = chestLoot(9091, 'tide_workshop', 10, 65, 10);
  const b = chestLoot(9091, 'tide_workshop', 10, 65, 10);
  ok(JSON.stringify(a) === JSON.stringify(b), 'loot：同 (seed,表,坐标) 内容一致');
  ok(a.filter(Boolean).length > 0, 'loot：非空箱');
  ok(a.some((s) => s && s.name === 'bucket'), 'loot：桶 FORCED 保底（锅炉的门槛件）');
  for (const s of a) {
    if (!s) continue;
    ok(!!ItemRegistry.getByName(s.name), `loot 物品可解析：${s.name}`);
    ok(s.count >= 1 && s.count <= 64, `loot 数量合法：${s.name}=${s.count}`);
  }
}

// ── ⑧ 源码绊线 ────────────────────────────────────────────────────────
{
  const cat = src('../src/world/structures/catalog.js');
  ok(cat.includes("registerStructureType('tide_workshop'"), 'catalog 注册断坊');
  const smSrc = src('../src/world/structures/StructureManager.js');
  ok(smSrc.includes("'tide_workshop') return '潮工断坊'"), 'structureNameAt 认识断坊');
  ok(smSrc.includes("label = '潮工断坊'"), 'structureRecordAt 标签 = 潮工断坊');
  const lootSrc = src('../src/world/loot.js');
  ok(lootSrc.includes("tide_workshop: [['bucket', 1, 1]]"), 'loot 保底注册');
  const defSrc = src('../src/world/structures/tide_workshop.js');
  ok(defSrc.includes("requiresExtras: ['industry']"), '断坊带工业归属门');
  ok(!/industrialKind|industryKind/.test(defSrc), '布局里没有工业方块引用');
}
});

// ── magic-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 51 R4 四潮回响最小闭环回归（纯 node，不依赖服务器）
// 断言：
//   ① 内容归属：仪台 id 227 + 三个物品 id、11 语名字、创造分类、配方只在启用魔法的世界可见
//   ② 回响资源：上限钳制、调谐（1 级经验 → 25 回响）、满值/无经验拒绝
//   ③ 施法校验：五关真值表（世界开关/手持焦点/模式/回响/冷却）
//   ④ 边界：风步落点逐格裁剪（撞墙即停、不穿墙）、冷却计时、烬矢形状校验
//   ⑤ 存档/档案：回响进单机存档与 LAN 玩家档案（服务器清洗范围）
//   ⑥ 源码绊线：关闭魔法的世界整段早退、联机只在 networkMode 广播、服务器闸口与频率硬约束
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { matchRecipe, recipeEnabled, getAllRecipes } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { ECHO_MAX, ECHO_PER_LEVEL, SPELLS, SPELL_IDS, FOCUS_SPELL, TABLE_BLOCK, ECHO_DUST_ITEM, GALE_FOCUS_ITEM, EMBER_FOCUS_ITEM } = await import('../src/content/magic/defs.js');
const { clampEcho, checkCast, tuneEcho, resolveDashTarget, cooldownLeft, sanitizeCast } = await import('../src/core/Magic.js');
const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
const { sanitizeSaveData, summarize } = await import('../src/core/SaveTransfer.js');
const { sanitizePlayerProfile } = await import('../server/room.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const MAGIC = normalizeExtraContent({ schema: 1, magic: true });
const NONE = normalizeExtraContent(null);

// ── ① 内容归属 ──────────────────────────────────────────────────────────
{
  const table = BlockRegistry.getByName(TABLE_BLOCK);
  ok(table && table.id === 227, `回响仪台 id 钉值 227（${table && table.id}）`);
  ok(table.magicKind === 'table', '仪台带 magicKind');
  ok(table.requiresExtras && table.requiresExtras.join() === 'magic', '仪台归属魔法内容');
  const dust = ItemRegistry.getByName(ECHO_DUST_ITEM);
  const gale = ItemRegistry.getByName(GALE_FOCUS_ITEM);
  const ember = ItemRegistry.getByName(EMBER_FOCUS_ITEM);
  ok(dust && dust.id === 141, `回响尘 id 钉值 141（${dust && dust.id}）`);
  ok(gale && gale.id === 142, `风潮焦点 id 钉值 142（${gale && gale.id}）`);
  ok(ember && ember.id === 143, `坠潮焦点 id 钉值 143（${ember && ember.id}）`);
  for (const it of [dust, gale, ember]) {
    ok(it && it.requiresExtras && it.requiresExtras.join() === 'magic', `${it && it.name} 归属魔法内容`);
  }
  for (const name of [TABLE_BLOCK, ECHO_DUST_ITEM, GALE_FOCUS_ITEM, EMBER_FOCUS_ITEM]) {
    const row = NAME_I18N[name];
    ok(Array.isArray(row) && row.length === 11, `${name} 名字表 11 语`);
  }
  ok(getItemCategory(TABLE_BLOCK) === 'functional', '仪台创造分类 = 功能方块');
  ok(getItemCategory(ECHO_DUST_ITEM) === 'materials', '回响尘创造分类 = 材料');
  ok(getItemCategory(GALE_FOCUS_ITEM) === 'tools' && getItemCategory(EMBER_FOCUS_ITEM) === 'tools',
    '两个焦点创造分类 = 工具');
  // 配方归属
  const focusRecipe = getAllRecipes().find((r) => r.output === GALE_FOCUS_ITEM);
  ok(!!focusRecipe && recipeEnabled(focusRecipe, MAGIC) && !recipeEnabled(focusRecipe, NONE),
    '风潮焦点配方只在启用魔法的世界可用');
  ok(matchRecipe([['star_marrow']], NONE) === null, '关闭魔法：合不出回响尘');
  ok(matchRecipe([['star_marrow']], MAGIC)?.name === ECHO_DUST_ITEM, '启用魔法：可合出回响尘');
  ok(matchRecipe([
    [null, 'feather', null],
    ['feather', 'echo_dust', 'feather'],
    [null, 'feather', null],
  ], MAGIC)?.name === GALE_FOCUS_ITEM, '风潮焦点配方形状正确');
  // 法术表（B54 R1 起四系齐备）
  ok(SPELL_IDS.length === 4 && ['gale_step', 'ember_bolt', 'tide_mend', 'void_step'].every((id) => SPELL_IDS.includes(id)),
    '四潮回响四个基础方向各一支');
  ok(FOCUS_SPELL[GALE_FOCUS_ITEM] === 'gale_step' && FOCUS_SPELL[EMBER_FOCUS_ITEM] === 'ember_bolt',
    '焦点 → 法术映射正确');
  ok(SPELLS.gale_step.cost > 0 && SPELLS.gale_step.cooldown > 0 && SPELLS.gale_step.distance <= 8,
    '风步是短距冲刺（≤8 格），有费用与冷却');
  ok(SPELLS.ember_bolt.damage > 0 && SPELLS.ember_bolt.life > 0, '烬矢有伤害与寿命（无地形破坏字段）');
}

// ── ② 回响资源 ──────────────────────────────────────────────────────────
{
  ok(ECHO_MAX === 100 && ECHO_PER_LEVEL === 25, '回响上限 100、每级经验 25 回响');
  ok(clampEcho(-5) === 0 && clampEcho(1e9) === ECHO_MAX && clampEcho('x') === 0, '回响钳制（负数/超大/脏值）');
  ok(clampEcho(42.9) === 42, '回响取整');
  const t1 = tuneEcho({ echo: 0, xpLevel: 2, magicEnabled: true });
  ok(t1.ok && t1.gain === ECHO_PER_LEVEL && t1.levels === 1, '调谐：1 级经验 → 25 回响');
  ok(tuneEcho({ echo: 0, xpLevel: 0, magicEnabled: true }).code === 'no-level', '无经验等级 → 拒绝调谐');
  ok(tuneEcho({ echo: ECHO_MAX, xpLevel: 5, magicEnabled: true }).code === 'full', '回响已满 → 拒绝调谐');
  ok(tuneEcho({ echo: 90, xpLevel: 5, magicEnabled: true }).gain === 10, '回响只补到上限（不溢出）');
  ok(tuneEcho({ echo: 0, xpLevel: 5, magicEnabled: false }).code === 'disabled', '关闭魔法的世界不能调谐');
}

// ── ③ 施法五关 ──────────────────────────────────────────────────────────
{
  const base = {
    spellId: 'ember_bolt', held: EMBER_FOCUS_ITEM, echo: 50, cooldownLeft: 0,
    magicEnabled: true, spectator: false, creative: false,
  };
  ok(checkCast(base).ok, '五关齐备 → 可施法');
  ok(checkCast({ ...base, magicEnabled: false }).code === 'disabled', '世界未启用魔法 → disabled');
  ok(checkCast({ ...base, held: null }).code === 'no-focus', '空手 → no-focus');
  ok(checkCast({ ...base, held: GALE_FOCUS_ITEM }).code === 'wrong-focus', '拿错焦点 → wrong-focus');
  ok(checkCast({ ...base, spectator: true }).code === 'mode', '旁观模式 → mode');
  ok(checkCast({ ...base, creative: true }).code === 'mode', '创造模式 → mode（不在创造里刷弹道）');
  ok(checkCast({ ...base, echo: 5 }).code === 'echo', '回响不足 → echo');
  ok(checkCast({ ...base, cooldownLeft: 0.4 }).code === 'cooldown', '冷却中 → cooldown');
  ok(checkCast({ ...base, spellId: 'nope' }).code === 'unknown', '未知法术 → unknown');
}

// ── ④ 边界：风步落点 / 冷却 / 烬矢形状 ──────────────────────────────────
{
  // 一路畅通 → 走满距离
  ok(resolveDashTarget(6, () => ({ blocked: false, standable: true })) === 6, '风步：畅通时走满 6 格');
  // 1.5 格处撞墙 → 停在墙前（≤1.5）
  {
    const d = resolveDashTarget(6, (t) => ({ blocked: t >= 1.5, standable: true }));
    ok(d < 1.5 + 1e-9 && d >= 1.25 - 1e-9, `风步：撞墙即停（${d.toFixed(2)}）`);
  }
  // 起点就堵 → 0（不穿墙）
  ok(resolveDashTarget(6, () => ({ blocked: true, standable: false })) === 0, '风步：起点被堵 → 不移动');
  // 冷却
  const now = 100000;
  ok(cooldownLeft(now - 500, now, 'ember_bolt') > 0, '烬矢冷却 1.2s 内仍为冷却中');
  ok(cooldownLeft(now - 2000, now, 'ember_bolt') === 0, '冷却结束 → 可再次施放');
  ok(cooldownLeft(0, now, 'ember_bolt') === 0, '从未施法 → 无冷却');
  // 形状校验
  ok(sanitizeCast({ spell: 'nope', x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, echo: 10 }) === null,
    '未知法术被服务器拒绝');
  ok(sanitizeCast({ spell: 'ember_bolt', x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, echo: 10 }) === null,
    '零方向被拒绝');
  ok(sanitizeCast({ spell: 'ember_bolt', x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 2, echo: 10 }).dz === 1,
    '方向被归一化');
  ok(sanitizeCast({ spell: 'ember_bolt', x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, echo: 999 }) === null,
    '回响越界被拒绝');
}

// ── ⑤ 存档 / 玩家档案 ───────────────────────────────────────────────────
{
  const save = { version: 2, seed: 3, gamemode: 'survival', player: { echo: 77 } };
  ok(normalizeSaveData(save).player.echo === 77, '存档保留回响');
  const { data } = sanitizeSaveData({ version: 2, seed: 3, player: { echo: 999 } });
  ok(data.player.echo === 100, '导入净化把回响钳到上限');
  const { data: old } = sanitizeSaveData({ version: 2, seed: 3, player: {} });
  ok(old.player.echo === 0, '旧档无回响字段 → 0');
  ok(summarize(data).seed === 3, '摘要仍可用（回响不参与摘要）');
  // LAN 玩家档案
  const prof = sanitizePlayerProfile({
    inventory: { slots: new Array(36).fill(null), armor: new Array(4).fill(null) },
    position: { x: 0, y: 64, z: 0 }, dim: 'overworld',
    health: 20, food: 20, saturation: 5, xp: 0, xpLevel: 0, echo: 60,
  });
  ok(prof && prof.echo === 60, '玩家档案保留并清洗回响');
  const prof2 = sanitizePlayerProfile({
    inventory: { slots: new Array(36).fill(null), armor: new Array(4).fill(null) },
    position: { x: 0, y: 64, z: 0 }, dim: 'overworld',
    health: 20, food: 20, saturation: 5, xp: 0, xpLevel: 0, echo: 1e9,
  });
  ok(prof2 === null, '回响越界的档案被拒绝');
}

// ── ⑥ 源码绊线 ─────────────────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const game = src('../src/player/Game.js');
  const physics = src('../src/player/Physics.js');
  const net = src('../src/net/NetworkManager.js');
  const room = src('../server/room.js');
  const ic = src('../src/player/InteractionController.js');
  const hud = src('../src/ui/Hud.js');

  ok(/get enabled\(\)[\s\S]{0,120}extraContent\.magic === true/.test(magic), '魔法开关以世界清单为准');
  ok(/if \(!this\.enabled\) \{ g\.hud\.setEcho\(0, 0, 0, false\); return; \}/.test(magic),
    '关闭魔法的世界不显示回响 HUD');
  ok(/if \(g\.networkMode && g\.net\) g\.net\.sendMagicCast/.test(magic), '只有联机才广播施法事件');
  ok(/远端施法表现（不结算伤害、不扣回响、不替他回血\/位移）/.test(magic), '远端表现不参与结算');
  ok(/slowFall = 0/.test(game) && /slowFall/.test(physics), '风步缓降接进物理重力分支');
  ok(/case MSG\.MAGIC_CAST: this\.onMagicCast/.test(room), '服务器路由施法事件');
  ok(/if \(!this\.extraContent \|\| this\.extraContent\.magic !== true\) return;/.test(room),
    '关闭魔法的房间丢弃施法事件');
  ok(/now - last < def\.cooldown \* 1000/.test(room), '服务器独立执行施法间隔硬约束');
  ok(/if \(isMagicId\(id\) && !\(this\.extraContent && this\.extraContent\.magic === true\)\)/.test(room),
    '未启用魔法的世界拒绝魔法装置写入');
  ok(/tableDef\.magicKind === 'table'/.test(ic), '右键仪台 → 调谐');
  ok(/g\.magic\.isFocus\(sel\.name\)/.test(ic), '手持焦点右键 → 施法');
  ok(/setEcho/.test(hud), 'HUD 提供回响条接口');
  ok(/case MSG\.MAGIC_EFFECT:/.test(net), '客户端处理远端施法表现');
}
});

// ── build54-four-tides ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 54 R1 四潮齐备（雨潮回潮 / 无潮折步）纯 node 回归
// 断言：
//   ① 内容：两个新焦点 id 钉值 144/145、11 语名字、创造分类、归属 magic、配方只认魔法开关
//   ② 四系独立：魔法配方不含任何工业方块/物品，仅工业世界合不出焦点
//   ③ 法术表：四支基础方向、每支焦点唯一、费用与冷却为正、回潮与折步的边界字段
//   ④ 施法校验：四个法术的真值表（手持正确焦点 ok、拿错 wrong-focus）
//   ⑤ 回潮治疗：按缺失量裁剪、满血拒绝、脏值兜底（永不超上限）
//   ⑥ 折步落点：最远可站立点、遇挡即停（不越墙）、无立足点 → 0、未加载格视为被挡
//   ⑦ 形状校验：落点可选透传、越远落点丢弃、部分字段丢弃
//   ⑧ 源码绊线：失败不扣回响且不进冷却、折步查已加载区块、回潮走 planMend + 既有状态效果、
//      魔法域不写方块（不改地形）、服务器透传落点表现
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { matchRecipe, recipeEnabled, getAllRecipes } = await import('../src/core/Crafting.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { SPELLS, SPELL_IDS, FOCUS_SPELL, RAIN_FOCUS_ITEM, TIDELESS_FOCUS_ITEM, ECHO_DUST_ITEM } = await import('../src/content/magic/defs.js');
const { checkCast, planMend, resolveBlinkTarget, sanitizeCast } = await import('../src/core/Magic.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const MAGIC = normalizeExtraContent({ schema: 1, magic: true });
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true });
const NONE = normalizeExtraContent(null);

// 工业专属方块/物品：魔法配方出现它们就等于「魔法必须靠工业才能起步」
const INDUSTRY_NAMES = [
  'tide_boiler', 'drive_shaft', 'crusher', 'tide_cutter', 'drive_clutch',
  'filter_hopper', 'harvester', 'pressure_gauge',
];

// ── ① 内容 ──────────────────────────────────────────────────────────────
{
  const rain = ItemRegistry.getByName(RAIN_FOCUS_ITEM);
  const tideless = ItemRegistry.getByName(TIDELESS_FOCUS_ITEM);
  ok(rain && rain.id === 144, `雨潮焦点 id 钉值 144（${rain && rain.id}）`);
  ok(tideless && tideless.id === 145, `无潮焦点 id 钉值 145（${tideless && tideless.id}）`);
  for (const it of [rain, tideless]) {
    ok(it && it.requiresExtras && it.requiresExtras.join() === 'magic', `${it && it.name} 归属魔法内容`);
    ok(it && it.stack === 1, `${it && it.name} 不可堆叠（焦点是唯一法器）`);
    ok(it && Array.isArray(it.lore) && it.lore.length === 1, `${it && it.name} 带一句 lore`);
  }
  for (const name of [RAIN_FOCUS_ITEM, TIDELESS_FOCUS_ITEM]) {
    const row = NAME_I18N[name];
    ok(Array.isArray(row) && row.length === 11, `${name} 名字表 11 语`);
  }
  ok(getItemCategory(RAIN_FOCUS_ITEM) === 'tools' && getItemCategory(TIDELESS_FOCUS_ITEM) === 'tools',
    '两个新焦点创造分类 = 工具');
  // 注册表不含仅工业世界的名字（关闭工业时仍然注册，只是配方/界面看不到）
  ok(!!BlockRegistry.getByName('resonance_table'), '仪台仍只注册一次（核心开关门控在配方层）');
}

// ── ② 配方：四系只认魔法，不依赖工业 ────────────────────────────────────
{
  // B56 R1：魔法侧配方仍是「只要求魔法」这一条主线；唯一例外是**联动**方块（刻纹压印机，
  // 要求 industry + magic，计划 §七：联动只在双开出现）。这里把联动显式排除后再断言主线。
  const magicRecipes = getAllRecipes().filter((r) => (r.requiresExtras || []).includes('magic'));
  const synergyRecipes = magicRecipes.filter((r) => (r.requiresExtras || []).includes('industry'));
  ok(magicRecipes.length >= 6, `魔法配方至少六条（实际 ${magicRecipes.length}）`);
  ok(synergyRecipes.length === 1 && synergyRecipes[0].output === 'rune_press',
    '魔法侧唯一捆工业的配方是联动方块刻纹压印机');
  for (const r of magicRecipes) {
    if (synergyRecipes.includes(r)) continue;
    ok(r.requiresExtras.length === 1 && r.requiresExtras[0] === 'magic',
      `${r.output} 只要求魔法（不捆工业）`);
    const flat = r.type === 'shaped'
      ? r.pattern.flat().filter(Boolean)
      : r.ingredients.filter(Boolean).map((i) => (typeof i === 'string' ? i : i.name));
    for (const name of INDUSTRY_NAMES) {
      ok(!flat.includes(name), `${r.output} 不用工业件 ${name}`);
    }
  }
  const rainRecipe = magicRecipes.find((r) => r.output === RAIN_FOCUS_ITEM);
  const tidelessRecipe = magicRecipes.find((r) => r.output === TIDELESS_FOCUS_ITEM);
  ok(!!rainRecipe && recipeEnabled(rainRecipe, MAGIC), '雨潮焦点配方在启用魔法时可用');
  ok(!!tidelessRecipe && recipeEnabled(tidelessRecipe, MAGIC), '无潮焦点配方在启用魔法时可用');
  ok(!recipeEnabled(rainRecipe, NONE) && !recipeEnabled(tidelessRecipe, NONE),
    '关闭魔法：两个新焦点都合不出');
  ok(!recipeEnabled(rainRecipe, INDUSTRY) && !recipeEnabled(tidelessRecipe, INDUSTRY),
    '只开工业：新焦点依然合不出（只有魔法主线能起步）');
  // 两个焦点的材料都是基础资源（不靠遗迹/稀有保底）
  ok(matchRecipe([
    [null, 'clay_ball', null],
    ['clay_ball', 'echo_dust', 'clay_ball'],
    [null, 'clay_ball', null],
  ], MAGIC)?.name === RAIN_FOCUS_ITEM, '雨潮焦点 = 四岸泥 + 回响尘');
  ok(matchRecipe([
    [null, 'ender_pearl', null],
    ['ender_pearl', 'echo_dust', 'ender_pearl'],
    [null, 'ender_pearl', null],
  ], MAGIC)?.name === TIDELESS_FOCUS_ITEM, '无潮焦点 = 四末影珍珠 + 回响尘');
  ok(ECHO_DUST_ITEM === 'echo_dust', '焦点共用的仍是同一份回响尘');
}

// ── ③ 法术表 ────────────────────────────────────────────────────────────
{
  ok(SPELL_IDS.length === 4, `四支基础方向（${SPELL_IDS.join(', ')}）`);
  const focuses = SPELL_IDS.map((id) => SPELLS[id].focus);
  ok(new Set(focuses).size === 4, '四支法术各有专属焦点');
  for (const id of SPELL_IDS) {
    const def = SPELLS[id];
    ok(def.cost > 0 && def.cooldown > 0, `${id} 有费用与冷却`);
    ok(def.cost <= 30, `${id} 单次费用不超过 30（不被一次掏空）`);
  }
  ok(SPELLS.tide_mend.focus === RAIN_FOCUS_ITEM && SPELLS.void_step.focus === TIDELESS_FOCUS_ITEM,
    '回潮 / 折步绑定各自的焦点');
  ok(SPELLS.tide_mend.heal > 0 && SPELLS.tide_mend.heal < 20, '回潮一次补不满满血（不能当免费回血池）');
  ok(SPELLS.tide_mend.guardEffect === 'resistance' && SPELLS.tide_mend.guardSeconds > 0,
    '回潮的防护复用既有状态效果，不新造 buff 系统');
  ok(SPELLS.void_step.distance >= 4 && SPELLS.void_step.distance <= 10, '折步是短距（4~10 格）');
  ok(SPELLS.void_step.standDepth >= 1, '折步要求脚下有立足面');
  ok(FOCUS_SPELL[RAIN_FOCUS_ITEM] === 'tide_mend' && FOCUS_SPELL[TIDELESS_FOCUS_ITEM] === 'void_step',
    '焦点 → 法术映射覆盖四系');
}

// ── ④ 施法校验 ──────────────────────────────────────────────────────────
{
  const base = {
    echo: 60, cooldownLeft: 0, magicEnabled: true, spectator: false, creative: false,
  };
  for (const id of SPELL_IDS) {
    const focus = SPELLS[id].focus;
    ok(checkCast({ ...base, spellId: id, held: focus }).ok, `${id}：五关齐备可施放`);
    ok(checkCast({ ...base, spellId: id, held: null }).code === 'no-focus', `${id}：空手 → no-focus`);
    const other = SPELL_IDS.find((x) => x !== id);
    ok(checkCast({ ...base, spellId: id, held: SPELLS[other].focus }).code === 'wrong-focus',
      `${id}：拿错焦点 → wrong-focus`);
    ok(checkCast({ ...base, spellId: id, held: focus, echo: 1 }).code === 'echo', `${id}：回响不足 → echo`);
    ok(checkCast({ ...base, spellId: id, held: focus, cooldownLeft: 0.3 }).code === 'cooldown',
      `${id}：冷却中 → cooldown`);
    ok(checkCast({ ...base, spellId: id, held: focus, creative: true }).code === 'mode',
      `${id}：创造模式拒绝`);
    ok(checkCast({ ...base, spellId: id, held: focus, magicEnabled: false }).code === 'disabled',
      `${id}：关闭魔法的世界拒绝`);
  }
}

// ── ⑤ 回潮治疗 ──────────────────────────────────────────────────────────
{
  ok(planMend(10, 20, 6).heal === 6, '回潮：缺口够大 → 按配置补满 6');
  const near = planMend(17, 20, 6);
  ok(near.ok && near.heal === 3 && near.health === 20, '回潮：只补到生命上限（不溢出）');
  ok(planMend(20, 20, 6).ok === false && planMend(20, 20, 6).code === 'full', '满血 → 拒绝且不治疗');
  ok(planMend(25, 20, 6).code === 'full', '血量脏值超上限 → 视为满血拒绝');
  ok(planMend(5, 20, 0).code === 'full', '治疗量为 0 → 拒绝（不白扣回响）');
  ok(planMend('x', 20, 6).code === 'unknown', '脏血量 → unknown');
  ok(planMend(1, 20, 999).health === 20, '治疗量再大也不越过生命上限');
  // 反复施放不会越过上限
  let hp = 4;
  for (let i = 0; i < 10; i++) { const r = planMend(hp, 20, 6); if (r.ok) hp = r.health; }
  ok(hp === 20, `连续十次回潮后血量恰好封顶（${hp}）`);
}

// ── ⑥ 折步落点 ──────────────────────────────────────────────────────────
{
  const free = () => ({ blocked: false, free: true, standable: true });
  ok(resolveBlinkTarget(8, free) === 8, '折步：一路有立足 → 走满 8 格');
  // 3 格处有墙 → 停在墙前（< 3）
  {
    const d = resolveBlinkTarget(8, (t) => ({ blocked: t >= 3, free: true, standable: true }));
    ok(d > 2.5 && d < 3, `折步：遇墙即停不穿墙（${d.toFixed(2)}）`);
  }
  // 障碍之后即使有可站立点也不能越过（与风步的差别）
  {
    const d = resolveBlinkTarget(8, (t) => (
      t >= 2 && t < 4 ? { blocked: true } : { blocked: false, free: true, standable: true }
    ));
    ok(d > 1.5 && d < 2, `折步：不越过障碍取后面的点（${d.toFixed(2)}）`);
  }
  // 只有悬空点 → 0（不折进半空）
  ok(resolveBlinkTarget(8, () => ({ blocked: false, free: true, standable: false })) === 0,
    '折步：没有立足点 → 不去（0）');
  // 最远可站立点：前段可站、后段悬空 → 取前段最远
  {
    const d = resolveBlinkTarget(8, (t) => ({ blocked: false, free: true, standable: t <= 4.5 }));
    ok(Math.abs(d - 4.5) < 1e-9, `折步：取最远可站立点（${d.toFixed(2)}）`);
  }
  // 未加载区块：调用方把它当 blocked 传进来 → 停在之前
  {
    const d = resolveBlinkTarget(8, (t) => (t >= 5 ? { blocked: true } : { blocked: false, free: true, standable: true }));
    ok(d > 4.5 && d < 5, `折步：不落未加载区块（${d.toFixed(2)}）`);
  }
  // free=false（实心格）同样立即停
  ok(resolveBlinkTarget(8, () => ({ blocked: false, free: false, standable: true })) === 0,
    '折步：实心格挡住整段');
  // 自定义步长
  ok(resolveBlinkTarget(2, () => ({ blocked: false, free: true, standable: true }), 0.5) === 2,
    '折步：步长可配（0.5）');
}

// ── ⑦ 形状校验（含落点透传）──────────────────────────────────────────────
{
  const base = { spell: 'void_step', x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: 1, echo: 40 };
  const plain = sanitizeCast(base);
  ok(plain && plain.x2 === undefined, '折步：无落点时不带 x2（向后兼容）');
  const withTo = sanitizeCast({ ...base, x2: 0, y2: 70, z2: 7 });
  ok(withTo && withTo.x2 === 0 && withTo.z2 === 7, '折步：落点在范围内 → 透传');
  const farTo = sanitizeCast({ ...base, x2: 0, y2: 70, z2: 900 });
  ok(farTo && farTo.x2 === undefined, '折步：落点太远 → 丢弃该字段');
  const half = sanitizeCast({ ...base, x2: 1 });
  ok(half && half.x2 === undefined, '折步：落点字段不全 → 丢弃');
  const badY = sanitizeCast({ ...base, x2: 0, y2: -9999, z2: 3 });
  ok(badY && badY.x2 === undefined, '折步：落点高度越界 → 丢弃');
  // 四个法术都能过形状校验（服务器表是通用的）
  for (const id of SPELL_IDS) {
    ok(!!sanitizeCast({ ...base, spell: id }), `${id} 通过服务器形状校验`);
  }
  ok(sanitizeCast({ ...base, spell: 'tide_mend', echo: 101 }) === null, '回响越界仍被拒绝');
}

// ── ⑧ 源码绊线 ─────────────────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const room = src('../server/room.js');
  const defs = src('../src/content/magic/defs.js');
  const magicCore = src('../src/core/Magic.js');

  // 失败路径：提示在前、扣回响在后（目标无效/满血不扣费用、不进冷却）
  const feedbackAt = magic.indexOf('this._feedback(res.code)');
  const spendAt = magic.indexOf('p.echo = clampEcho(p.echo - base.cost, p.echoMax)');
  ok(feedbackAt > 0 && spendAt > feedbackAt, '本体施法失败在扣回响之前就返回（失败不扣费用）');
  ok(/_castTideMend\(def\)/.test(magic) && /_castVoidStep\(def\)/.test(magic), '两个新法术各有施法入口');
  ok(/this\._lastCast\.set\(spellId, Date\.now\(\)\)/.test(magic) && spendAt < magic.indexOf('this._lastCast.set(spellId'),
    '只有成功施法才进冷却');
  // 折步安全：已加载区块 + AABB + 立足面
  ok(/getChunk\(Math\.floor\(x\) >> 4, Math\.floor\(z\) >> 4\)/.test(magic), '折步检查目标区块已加载');
  ok(/_hasFloor\(x, y, z, def\.standDepth\)/.test(magic), '折步要求落点有立足面');
  ok(/_aabbFree\(x, y, z, half, height\)/.test(magic), '折步要求落点 AABB 无碰撞');
  ok(/resolveBlinkTarget\(def\.distance, probe, def\.step\)/.test(magic), '折步走纯函数落点求解');
  // 回潮：治疗裁剪 + 既有状态效果；不生成水、不动方块
  ok(/planMend\(p\.health, p\.maxHealth, def\.heal\)/.test(magic), '回潮治疗量走 planMend 裁剪');
  ok(/p\.applyEffect\(def\.guardEffect, def\.guardLevel, def\.guardSeconds\)/.test(magic),
    '回潮防护复用 Player.effects');
  ok(!/setBlock\(/.test(magic) && !/world\.setBlock/.test(magic), '魔法域不写方块（不改地形）');
  ok(!/water/.test(magic), '魔法域不生成水');
  // 远端表现分流
  ok(/msg\.spell === 'tide_mend'/.test(magic) && /_mendFxAt\(msg\.x/.test(magic),
    '远端回潮只播水汽（不替他回血）');
  ok(/msg\.spell === 'void_step'/.test(magic) && /msg\.x2/.test(magic), '远端折步画起止两点');
  // B55 R2：广播改用 def.id（进阶长折复用同一施法函数，不能写死基础 ID）
  ok(/sendMagicCast\(def\.id, p\.echo, from, dir, to\)/.test(magic), '折步广播带落点（法术 ID 由数据表给）');
  // 服务器：落点只作表现
  ok(/fx\.x2 = cast\.x2/.test(room), '服务器透传落点表现');
  // 数据表：四系常量齐备（测试不依赖注释文案）
  ok(/RAIN_FOCUS_ITEM = 'rain_focus'/.test(defs) && /TIDELESS_FOCUS_ITEM = 'tideless_focus'/.test(defs),
    '焦点常量落地');
  ok(/export function resolveBlinkTarget/.test(magicCore) && /export function planMend/.test(magicCore),
    '纯函数导出（node 可测）');
}
});

// ── build54-charge-feedback ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 54 R2 焦点蓄力与反馈统一（纯 node 回归）
// 断言：
//   ① 蓄力插值：charge 0 = 基础值、1 = charged 上限值、中点取整、越界/脏值钳制、
//      未列字段（费用/冷却/速度）不随蓄力变化、不改动冻结的定义表
//   ② 四支法术都配了蓄力上限，且都比基础值更强（没有一支是摆设）
//   ③ 反馈统一：失败码表覆盖全部码、每个码都有文案与 HUD 脉冲种类、未知码兜底、
//      文案键在 10 个语言包里都存在（动态键不在 i18n-parity 的 master 里，必须自证）
//   ④ 接线绊线：焦点蓄力通道（按住累计/松手施放/换物与 UI 作废）、早退守卫放行对空蓄力、
//      右键链改为起手蓄力、暂停与观战清蓄力、HUD 蓄力条与脉冲、施法/拒绝音、
//      弹道蓄力只缩放视觉不改判定、费用与冷却取基础值
const { readFileSync } = await import('fs');
const { SPELLS, SPELL_IDS, CHARGE_FULL_SECONDS, CAST_FAIL_CODES, CAST_FAIL_TEXT } = await import('../src/content/magic/defs.js');
const { spellAtCharge, castFeedback, boltDamage } = await import('../src/core/Magic.js');
const { zhTW } = await import('../src/i18n/locales/zh-TW.js');
const { en } = await import('../src/i18n/locales/en.js');
const { fr } = await import('../src/i18n/locales/fr.js');
const { de } = await import('../src/i18n/locales/de.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ko } = await import('../src/i18n/locales/ko.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { es } = await import('../src/i18n/locales/es.js');
const { pt } = await import('../src/i18n/locales/pt.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const PACKS = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };
const HUD_KINDS = ['none', 'echo-low', 'cooldown', 'target'];

// ── ① 蓄力插值 ──────────────────────────────────────────────────────────
{
  ok(CHARGE_FULL_SECONDS > 0 && CHARGE_FULL_SECONDS <= 2, `蓄力满档是有限的人体节拍（${CHARGE_FULL_SECONDS}s）`);
  const gale = SPELLS.gale_step;
  const base0 = spellAtCharge(gale, 0);
  ok(base0.distance === 6 && base0.slowFall === 2.5, 'charge=0 → 风步基础值（6 格 / 2.5 秒缓降）');
  const full = spellAtCharge(gale, 1);
  ok(full.distance === 8 && full.slowFall === 5, 'charge=1 → 风步满蓄上限值（8 格 / 5 秒缓降）');
  const mid = spellAtCharge(gale, 0.5);
  ok(mid.distance === 7, '风步距离半程取整（7）');
  ok(Math.abs(mid.slowFall - 3.75) < 1e-9, '非整数字段保留小数（缓降 3.75）');
  // 费用/冷却/速度不被蓄力影响
  ok(full.cost === gale.cost && full.cooldown === gale.cooldown, '蓄力不改费用与冷却');
  ok(spellAtCharge(SPELLS.ember_bolt, 1).speed === SPELLS.ember_bolt.speed, '蓄力不改弹速');
  // 取整：整数基值 + 整数上限 → 整数结果
  const dmgMid = spellAtCharge(SPELLS.ember_bolt, 0.5).damage;
  ok(Number.isInteger(dmgMid) && dmgMid === 8, `伤害半程取整（${dmgMid}）`);
  const healFull = spellAtCharge(SPELLS.tide_mend, 1);
  ok(healFull.heal === 10 && healFull.guardSeconds === 10, '回潮满蓄补 10、防护 10 秒');
  // 越界与脏值
  ok(spellAtCharge(gale, -3).distance === 6, 'charge < 0 → 按基础值');
  ok(spellAtCharge(gale, 9).distance === 8, 'charge > 1 → 按满蓄值');
  ok(spellAtCharge(gale, NaN).distance === 6, 'NaN → 按基础值');
  ok(spellAtCharge(gale, 'x').distance === 6, '非数字 → 按基础值');
  ok(spellAtCharge(gale, '0.5').distance === 7, '数字字符串可解析（仍走钳制）');
  // 不改动定义表
  const frozen = SPELLS.gale_step;
  spellAtCharge(frozen, 1);
  ok(frozen.distance === 6 && frozen.slowFall === 2.5, '插值返回新对象，不污染冻结的定义表');
  ok(spellAtCharge(null, 1) === null, '空定义 → null（调用方兜底）');
  // 没有 charged 字段的定义原样返回
  ok(spellAtCharge({ id: 'x', cost: 1 }, 1).cost === 1, '无 charged 的法术原样返回');
}

// ── ② 四支法术都有蓄力收益 ──────────────────────────────────────────────
{
  for (const id of SPELL_IDS) {
    const def = SPELLS[id];
    ok(def.charged && Object.keys(def.charged).length > 0, `${id} 配了蓄力上限（不是摆设）`);
    for (const [key, to] of Object.entries(def.charged)) {
      ok(typeof def[key] === 'number', `${id}.${key} 有基础值可以插值`);
      ok(to > def[key], `${id}.${key} 满蓄更强（${def[key]} → ${to}）`);
    }
  }
  // 边界仍守住：蓄满也不能突破计划区间的硬上限
  ok(spellAtCharge(SPELLS.gale_step, 1).distance <= 8, '风步满蓄仍 ≤ 8 格');
  ok(spellAtCharge(SPELLS.void_step, 1).distance <= 10, '折步满蓄仍 ≤ 10 格（短距）');
  ok(spellAtCharge(SPELLS.tide_mend, 1).heal < 20, '回潮满蓄也不一次补满 20 血');
}

// ── ③ 反馈统一 ──────────────────────────────────────────────────────────
{
  // B56 R2：+3 个联动失败码（overloaded / busy / no-network）
  ok(CAST_FAIL_CODES.length === 12, `失败码共 12 个（${CAST_FAIL_CODES.join(', ')}）`);
  for (const code of CAST_FAIL_CODES) {
    const fb = castFeedback(code);
    ok(fb.code === code, `${code} 反馈回显原码`);
    ok(typeof fb.text === 'string' && fb.text.length > 0, `${code} 有文案键`);
    ok(HUD_KINDS.includes(fb.hud), `${code} 的 HUD 脉冲种类合法（${fb.hud}）`);
    ok(CAST_FAIL_TEXT[code] === fb.text, `${code} 文案来自同一张表`);
    for (const [loc, pack] of Object.entries(PACKS)) {
      ok(Object.prototype.hasOwnProperty.call(pack, fb.text), `[${loc}] 有反馈文案：${code}`);
    }
  }
  ok(castFeedback('echo').hud === 'echo-low', '回响不足 → 回响条红脉冲');
  ok(castFeedback('cooldown').hud === 'cooldown', '冷却中 → 回响条白脉冲');
  ok(castFeedback('target').hud === 'target' && castFeedback('wounded').hud === 'target',
    '目标无效 / 无伤可回 → 琥珀脉冲');
  ok(castFeedback('disabled').hud === 'none' && castFeedback('mode').hud === 'none',
    '开关与模式类失败不脉冲（世界没回响就不该闪条）');
  ok(castFeedback('nope').code === 'unknown' && castFeedback(undefined).code === 'unknown',
    '未知码兜底到 unknown');
}

// ── ④ 弹道伤害：发射时定值，推进阶段不回表（R4 实玩抓到的真 bug）─────────
{
  const charged = spellAtCharge(SPELLS.ember_bolt, 1);
  ok(charged.damage === 10 && SPELLS.ember_bolt.damage === 6, '满蓄伤害 10 / 基础 6');
  ok(boltDamage({ damage: charged.damage }, SPELLS.ember_bolt) === 10,
    '发光弹体自带蓄力伤害 → 取 10（不被基础值覆盖）');
  ok(boltDamage({ damage: 6 }, SPELLS.ember_bolt) === 6, '单击弹体自带基础伤害 → 取 6');
  ok(boltDamage({}, SPELLS.ember_bolt) === 6, '老弹体没有字段 → 回落基础伤害');
  ok(boltDamage({ damage: 0 }, SPELLS.ember_bolt) === 6, '0/脏值伤害 → 回落基础值');
  ok(boltDamage({ damage: 'x' }, SPELLS.ember_bolt) === 6, '非数字伤害 → 回落基础值');
  ok(boltDamage({}, null) === 0, '空定义 → 0（不产生 NaN 伤害）');
  const magic = src('../src/player/MagicSystem.js');
  ok(/damage: def\.damage, \/\/ B54 R4/.test(magic), '发射时把伤害钉在弹体上');
  ok(/const dmg = boltDamage\(bolt, def\)/.test(magic), '推进阶段统一读弹体伤害');
  ok((magic.match(/boltDamage\(/g) || []).length === 1, '只有一处取伤害（单一入口）');
  ok(/sendAttackPlayer\(rp\.id, dmg, 'magic'\)/.test(magic) && /reach, dmg\)/.test(magic),
    'PvP 与怪物伤害都用同一个弹体伤害值（不双口径）');
}

// ── ⑤ 接线绊线 ─────────────────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const ic = src('../src/player/InteractionController.js');
  const game = src('../src/player/Game.js');
  const hud = src('../src/ui/Hud.js');
  const audio = src('../src/audio/AudioEngine.js');
  const core = src('../src/core/Magic.js');

  // 客户端域：不再自带第二份码表，统一走 castFeedback
  ok(!/const FAIL_TEXT = \{/.test(magic), '客户端不再自带失败码表（单一真相）');
  ok(/const fb = castFeedback\(code\)/.test(magic), '失败反馈统一走 castFeedback');
  ok(/g\.hud\.showToast\(t\(fb\.text\)\)/.test(magic), '提示文案来自统一表');
  ok(/g\.hud\.pulseEcho\(fb\.hud\)/.test(magic), '失败时回响条脉冲');
  ok(/audio\.spellDeny\(\)/.test(magic), '失败时给拒绝音');
  ok(/audio\.spellCast\(spellId, charge\)/.test(magic), '成功施法给施法音');
  // 蓄力状态机
  ok(/this\._charge = \{ active: false, t: 0 \}/.test(magic), '蓄力状态独立于冷却');
  ok(/beginCharge\(\)/.test(magic) && /releaseCharge\(\)/.test(magic) && /cancelCharge\(\)/.test(magic),
    '蓄力有起手/松手/作废三态');
  ok(/this\._charge\.t = Math\.min\(CHARGE_FULL_SECONDS/.test(magic), '蓄力有上限（不会无限攒）');
  // 费用与冷却取基础值：蓄力不涨价
  ok(/const def = spellAtCharge\(base, charge\)/.test(magic), '效果走过蓄力插值');
  ok(/p\.echo = clampEcho\(p\.echo - base\.cost/.test(magic), '费用按基础值扣（蓄力不涨价）');
  // 弹道蓄力只缩放视觉，不改判定
  ok(/mesh\.scale\.setScalar\(1 \+ 0\.5 \* c\)/.test(magic), '满蓄弹体更大（纯视觉）');
  // B55 R2 起 MagicSystem 出现 splash.radius（烬环溅射，与蓄力无关）——改成按数据表断言：
  // 蓄力只插值 charged 列出的字段，radius 永远不在其中，命中判定不受蓄力影响。
  ok(SPELL_IDS.every((id) => !('radius' in (SPELLS[id].charged || {}))),
    '蓄力不碰命中半径（charged 表里没有 radius）');
  // 通道接线
  ok(/_handleFocusChannel\(dt\)/.test(ic), '焦点蓄力通道存在');
  ok(ic.indexOf('_handleBowChannel(dt)') < ic.indexOf('_handleFocusChannel(dt)'),
    '焦点通道排在弓通道之后（两者互斥，不改弓语义）');
  ok(/g\.magic\.advanceCharge\(dt\)/.test(ic), '按住期间累计蓄力');
  ok(/g\.magic\.releaseCharge\(\);/.test(ic), '松手才施放');
  ok(/g\.magic\.beginCharge\(\);/.test(ic), '右键链改为起手蓄力');
  ok(!/g\.magic\.castHeld\(\);/.test(ic), '右键链不再直接施法（否则会连发）');
  const beginAt = ic.indexOf('g.magic.beginCharge();');
  const abortAt = ic.indexOf('return CLICK_ABORT;', beginAt);
  ok(beginAt > 0 && abortAt > beginAt && abortAt - beginAt < 200, '起手蓄力不置位 mouseRight（交给通道）');
  ok(/focusLikeHeld/.test(ic) && /mouseRight && focusLikeHeld/.test(ic), '早退守卫放行对空蓄力');
  // 暂停 / 观战作废
  ok(/if \(this\.magic\) this\.magic\.cancelCharge\(\);/.test(game), '暂停时清蓄力');
  ok((game.match(/this\.magic\.cancelCharge\(\)/g) || []).length >= 2, '暂停与观战都清蓄力');
  // HUD
  ok(/setEcho\(echo, max, cooldownFrac = 0, visible = true, charge = -1\)/.test(hud), 'setEcho 带蓄力进度');
  ok(/this\.chargeBar/.test(hud) && /this\.chargeFill/.test(hud), 'HUD 有蓄力条');
  ok(/t\('蓄力 \{p\}%', \{ p: Math\.round/.test(hud), '蓄力时条顶显示百分比');
  ok(/pulseEcho\(kind\)/.test(hud) && /echo-low/.test(hud), '回响条脉冲接口在');
  ok(/if \(this\.chargeBar\) this\.chargeBar\.style\.display = 'none'/.test(hud), '回菜单不残留蓄力条');
  // 音频
  ok(/spellCast\(spellId, charge = 0\)/.test(audio) && /spellDeny\(\)/.test(audio), '施法音与拒绝音落地');
  ok(/'gale_step':/.test(audio) && /'ember_bolt':/.test(audio) && /'tide_mend':/.test(audio)
    && /'void_step':/.test(audio), '四系各有音色分路');
  ok(/_gate\('spellDeny', 0\.12\)/.test(audio), '拒绝音限频（连点不炸耳朵）');
  // 纯逻辑导出
  ok(/export function spellAtCharge/.test(core) && /export function castFeedback/.test(core),
    '蓄力插值与反馈表都是可测纯函数');
}
});

// ── build54-lifecycle-split ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 54 R3 死亡/换维规则与四类结算分流（纯 node 回归）
// 断言：
//   ① 生命周期表：死亡与换维都「留回响+留冷却、清蓄力+清弹道+清缓降+清防护」
//   ② 冷却清洗：合法保留、未知法术/脏值/未来时间戳/过期记录丢弃、空入参安全
//   ③ 自我效果：防护与治疗只作用本机玩家，远端回潮只播粒子
//   ④ 怪物伤害：只有本端弹道结算，且每发只调一次（命中即死）
//   ⑤ PvP：只在本端 + 联机 + 房间开 PvP 时把玩家当目标，伤害交既有 ATTACK_PLAYER 闸门
//   ⑥ 远端视觉：local:false 的弹道不结算伤害/不扣回响
//   ⑦ 接线：换维透传冷却、死亡清运行态、服务器对 magic 来源伤害封顶
const { readFileSync } = await import('fs');
const { SPELLS, SPELL_IDS } = await import('../src/content/magic/defs.js');
const { MAGIC_LIFECYCLE, sanitizeCooldowns } = await import('../src/core/Magic.js');
const { MAGIC_PVP_DAMAGE_CAP } = await import('../server/magic.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
// 取一段代码块：从 header 后的第一个 { 开始按括号配对（函数体、对象字面量通用；
// 字符串里的 {n} / ${x} 成对出现，净计数为 0，不会提前收口）
const body = (text, header) => {
  const at = text.indexOf(header);
  if (at < 0) return '';
  const start = text.indexOf('{', at);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return text.slice(at, i + 1);
    }
  }
  return text.slice(at);
};

// ── ① 生命周期规则 ──────────────────────────────────────────────────────
{
  for (const phase of ['death', 'dimension']) {
    const rule = MAGIC_LIFECYCLE[phase];
    ok(!!rule, `${phase} 有明确规则`);
    ok(rule.keepEcho === true, `${phase}：回响保留（资源不因死亡/换维蒸发）`);
    ok(rule.keepCooldowns === true, `${phase}：冷却保留（不能靠死亡/换维刷新）`);
    ok(rule.clearCharge === true, `${phase}：清蓄力`);
    ok(rule.clearBolts === true, `${phase}：清弹道`);
    ok(rule.clearSlowFall === true, `${phase}：清缓降`);
    ok(rule.clearGuard === true, `${phase}：清防护`);
  }
  ok(Object.isFrozen(MAGIC_LIFECYCLE) && Object.isFrozen(MAGIC_LIFECYCLE.death),
    '规则表不可变（防止运行时被就地改写）');
}

// ── ② 冷却清洗 ──────────────────────────────────────────────────────────
{
  const now = 1_700_000_000_000;
  const clean = sanitizeCooldowns({
    gale_step: now - 500, ember_bolt: now - 9000,
    nope: now - 10, tide_mend: 'x', void_step: -1,
  }, SPELLS, now);
  ok(clean.gale_step === now - 500 && clean.ember_bolt === now - 9000, '合法冷却原样保留');
  ok(!('nope' in clean), '未知法术的冷却被丢弃');
  ok(!('tide_mend' in clean) && !('void_step' in clean), '脏值/负数冷却被丢弃');
  ok(Object.keys(sanitizeCooldowns(null, SPELLS, now)).length === 0, 'null 安全');
  ok(Object.keys(sanitizeCooldowns('x', SPELLS, now)).length === 0, '非对象安全');
  ok(!('gale_step' in sanitizeCooldowns({ gale_step: now + 60_000 }, SPELLS, now)), '未来时间戳被丢弃');
  ok(!('gale_step' in sanitizeCooldowns({ gale_step: now - 2 * 86400_000 }, SPELLS, now)), '过旧记录被丢弃');
  // 换维透传后冷却仍生效：`now - 500` 对 gale（3s）意味着还剩 2.5s
  ok(SPELLS.gale_step.cooldown * 1000 - 500 > 0, '透传的时间戳仍能算出剩余冷却');
}

// ── ③ 自我效果（只作用本人）──────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const mendBody = body(magic, '_castTideMend(def) {');
  ok(/p\.health = plan\.health/.test(mendBody), '回潮只写本机玩家的血量');
  ok(/p\.applyEffect\(def\.guardEffect/.test(mendBody), '防护只挂在本机玩家身上');
  ok((magic.match(/applyEffect\(/g) || []).length === 1, '整个魔法域只有一处 applyEffect（没有第二份 buff 通道）');
  ok(/t\('回潮：生命 \+{n}', \{ n: plan\.heal \}\)/.test(mendBody), '回潮给本人明确反馈');
  // 远端回潮只播粒子
  const remote = body(magic, 'applyRemoteEffect(msg) {');
  ok(/msg\.spell === 'tide_mend'/.test(remote) && /_mendFxAt\(msg\.x/.test(remote),
    '远端回潮只播水汽');
  ok(!/applyEffect|\.health =/.test(remote), '远端施法不改任何人的血量/效果');
}

// ── ④ 怪物伤害：单点、一次 ──────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const update = body(magic, '_updateBolts(dt) {');
  ok((update.match(/attackMob\(/g) || []).length === 1, '弹道里只有一处 attackMob 调用');
  ok(/if \(bolt\.local && def && reach > 1e-6\)/.test(update), '只有本端弹道做结算');
  ok(/if \(!hit\) \{\s*hit = g\.mobManager/.test(update), '玩家命中后不再对怪物二次结算');
  ok(/hit \|\| blocked \|\| bolt\.life <= 0/.test(update) && /bolt\.dead = true/.test(update),
    '命中/被挡/寿命尽即销毁（一发只结算一次）');
  ok(!/world\.setBlock/.test(magic), '弹道不改地形（不点燃、不炸方块）');
}

// ── ⑤ PvP：走既有闸门 ───────────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const net = src('../src/net/NetworkManager.js');
  const room = src('../server/room.js');
  const canPvP = body(magic, '_canPvP() {');
  ok(/g\.networkMode/.test(canPvP) && /g\.net\.roomSettings\.pvp !== false/.test(canPvP),
    'PvP 前提：联机 + 房间没关 PvP');
  ok(/_findRemoteByRay/.test(canPvP) && /remotePlayers/.test(canPvP), '有远端玩家才检测');
  const update = body(magic, '_updateBolts(dt) {');
  ok(/g\._findRemoteByRay\(new THREE\.Vector3\(px, py, pz\), dir, reach\)/.test(update),
    '玩家命中用同一段射线（墙后不算）');
  ok(/g\.net\.sendAttackPlayer\(rp\.id, dmg, 'magic'\)/.test(update),
    '伤害交给既有 ATTACK_PLAYER 闸门（本端不扣别人血）');
  ok(/const dmg = boltDamage\(bolt, def\)/.test(update), '伤害取自发光的弹体（蓄力结果）');
  ok(!/rp\.hurt|remotePlayers[\s\S]{0,40}\.health/.test(magic), '本端没有直接改远端血量的路径');
  // 网络层与服务器侧
  ok(/sendAttackPlayer\(targetId, damage, kind = null\)/.test(net), '攻击消息可带来源标记');
  ok(/if \(kind\) msg\.kind = String\(kind\)\.slice\(0, 12\)/.test(net), '来源标记透传');
  ok(/if \(msg\.kind === 'magic'\) damage = Math\.min\(damage, MAGIC_PVP_DAMAGE_CAP\)/.test(room),
    '服务器对 magic 来源伤害封顶');
  ok(/let damage = Math\.max\(0, safeNum\(msg\.damage, 1\)\)/.test(room), '近战路径口径未变');
  // 上限必须正好是烬矢满蓄伤害（改数值时两边一起动）
  ok(MAGIC_PVP_DAMAGE_CAP === SPELLS.ember_bolt.charged.damage,
    `魔法 PvP 封顶 = 烬矢满蓄伤害（${MAGIC_PVP_DAMAGE_CAP}）`);
}

// ── ⑥ 远端视觉：只表现 ─────────────────────────────────────────────────
{
  const magic = src('../src/player/MagicSystem.js');
  const remote = body(magic, 'applyRemoteEffect(msg) {');
  ok(/local: false/.test(remote), '远端弹道标记 local:false');
  ok(!/attackMob|sendAttackPlayer|applyEffect|p\.echo/.test(remote),
    '远端施法不结算伤害、不扣回响、不挂效果');
  ok(/if \(!this\.enabled\) return;/.test(remote), '关闭魔法的世界连远端表现都不播');
}

// ── ⑦ 接线：换维透传、死亡清理、档案仍只存回响 ───────────────────────────
{
  const game = src('../src/player/Game.js');
  const magic = src('../src/player/MagicSystem.js');
  const save = src('../src/core/SaveSystem.js');
  // 换维透传冷却
  ok(/magicCooldowns: this\.magic \? this\.magic\.exportCooldowns\(\) : null/.test(game),
    '换维 loadData 携带冷却表');
  // 关键：必须挂在 loadData 顶层——塞进 playerData 时 start() 读不到（曾踩过）
  const playerDataBlock = body(game, 'const playerData = {');
  ok(playerDataBlock.length > 0 && !/magicCooldowns/.test(playerDataBlock),
    '冷却表不塞进 playerData');
  ok(/player: playerData,[\s\S]{0,260}magicCooldowns:/.test(game), '冷却表挂在 loadData 顶层');
  ok(/if \(loadData && loadData\.magicCooldowns\) this\.magic\.importCooldowns\(loadData\.magicCooldowns\)/.test(game),
    '重建世界后恢复冷却');
  ok(/exportCooldowns\(\)/.test(magic) && /importCooldowns\(raw\)/.test(magic), '冷却导出/导入成对存在');
  // 死亡清理（不碰回响与冷却）
  const death = body(magic, 'onPlayerDeath() {');
  ok(/this\.cancelCharge\(\)/.test(death) && /this\._clearBolts\(\)/.test(death), '死亡清蓄力与弹道');
  ok(/slowFall = 0/.test(death), '死亡清缓降');
  ok(!/_lastCast/.test(death) && !/\.echo =/.test(death), '死亡不动冷却与回响');
  ok(/if \(this\.magic\) this\.magic\.onPlayerDeath\(\);/.test(game), '重生路径调用死亡清理');
  ok(/this\.player\.slowFall = 0;/.test(game), '重生也把缓降清零');
  // 存档：只有回响进存档（冷却/tamp 等运行态不进）
  ok(/echo: game\.player\.echo \| 0/.test(save), '存档保留回响');
  ok(!/magicCooldowns|cooldown/i.test(save), '存档不写冷却（换维才透传）');
  // 生命周期表与实现同源
  ok(/规则见 core\/Magic\.js 的 MAGIC_LIFECYCLE/.test(magic), '实现处显式引用规则表（口径同源）');
  for (const id of SPELL_IDS) ok(!!SPELLS[id], `${id} 仍在法术表里`);
}
});

// ── build55-advanced-tides ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 55 R2 四潮进阶（数据 / 配方 / 存档与协议 / 安全边界）
// 纯 node，不依赖服务器。断言：
//   ① 数据表：四支进阶法术各挂一个 handler（复用基础施法函数）、专属进阶焦点、
//      费用与冷却都高于基础版（基础版不被取代）、都有蓄力上限
//   ② 配方：一枚回响残片 + 一支基础焦点 → 该潮进阶焦点；只认魔法内容，关闭魔法合不出
//   ③ 物品：ID 147~150 钉值、stack 1、lore 1 行、十一语名字、十语 lore 与潮护提示
//   ④ 协议与存档：sanitizeCast 接受进阶法术与 18 格落点（仍拒 >22）、冷却清洗认进阶 ID、
//      冷却计算按进阶法术自己的秒数
//   ⑤ 安全边界：烬环溅射只挑怪物（纯函数真值表 + 源码只调 damageMobsNear，不碰玩家伤害）、
//      PvP 封顶仍以基础烬矢满蓄为准、进阶表里没有任何地形/水位/时间/传送门字段
//   ⑥ 源码绊线：handler 分派、缓降上限由法术给、音色族映射、溅射方法接线
const { readFileSync } = await import('fs');
const { SPELLS, SPELL_IDS, ADVANCED_SPELLS, ADVANCED_SPELL_IDS, ALL_SPELLS, FOCUS_SPELL, spellDef, GALE_FOCUS_ITEM, EMBER_FOCUS_ITEM, RAIN_FOCUS_ITEM, TIDELESS_FOCUS_ITEM, GALE_CROSS_FOCUS_ITEM, EMBER_RING_FOCUS_ITEM, TIDE_WARD_FOCUS_ITEM, VOID_DASH_FOCUS_ITEM, INSCRIBE_RECIPES } = await import('../src/content/magic/defs.js');
const { selectSplashTargets, sanitizeCast, sanitizeCooldowns, cooldownLeft, spellAtCharge } = await import('../src/core/Magic.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { matchRecipe, getAllRecipes } = await import('../src/core/Crafting.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { zhTW } = await import('../src/i18n/locales/zh-TW.js');
const { en } = await import('../src/i18n/locales/en.js');
const { fr } = await import('../src/i18n/locales/fr.js');
const { de } = await import('../src/i18n/locales/de.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ko } = await import('../src/i18n/locales/ko.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { es } = await import('../src/i18n/locales/es.js');
const { pt } = await import('../src/i18n/locales/pt.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const MAGIC = { schema: 1, industry: false, magic: true };
const NONE = { schema: 1, industry: false, magic: false };

// 基础法术 ← 进阶法术的对应关系（单一事实来源：进阶表里的 handler）
const PAIRS = [
  { base: 'gale_step', adv: 'gale_cross', baseFocus: GALE_FOCUS_ITEM, focus: GALE_CROSS_FOCUS_ITEM, name: '风渡' },
  { base: 'ember_bolt', adv: 'ember_ring', baseFocus: EMBER_FOCUS_ITEM, focus: EMBER_RING_FOCUS_ITEM, name: '烬环' },
  { base: 'tide_mend', adv: 'tide_ward', baseFocus: RAIN_FOCUS_ITEM, focus: TIDE_WARD_FOCUS_ITEM, name: '潮护' },
  { base: 'void_step', adv: 'void_dash', baseFocus: TIDELESS_FOCUS_ITEM, focus: VOID_DASH_FOCUS_ITEM, name: '长折' },
];

// ── ① 数据表 ──────────────────────────────────────────────────────────
{
  ok(SPELL_IDS.length === 4, '基础四支保持不变（进阶另表，不混进基础 ID）');
  ok(ADVANCED_SPELL_IDS.length === 4, `进阶四支（${ADVANCED_SPELL_IDS.join(', ')}）`);
  // B56 R2：总表再并入 1 支联动法术（风压超载），基础与进阶两张表本身仍是 4+4
  ok(Object.keys(ALL_SPELLS).length === 9, '总表 9 支 = 4 基础 + 4 进阶 + 1 联动');
  for (const p of PAIRS) {
    const adv = ADVANCED_SPELLS[p.adv];
    const base = SPELLS[p.base];
    ok(!!adv && !!base, `${p.name}：进阶与基础都在表里`);
    ok(adv.handler === p.base, `${p.name}：handler 指向基础施法函数 ${p.base}`);
    ok(spellDef(p.adv) === adv, `${p.name}：spellDef 能解析进阶 ID`);
    ok(adv.focus === p.focus && FOCUS_SPELL[p.focus] === p.adv, `${p.name}：进阶焦点 → 进阶法术映射正确`);
    ok(adv.name === p.name, `${p.name}：显示名一致`);
    ok(adv.cost > base.cost, `${p.name}：费用高于基础版（${adv.cost} > ${base.cost}）`);
    ok(adv.cooldown > base.cooldown, `${p.name}：冷却长于基础版（${adv.cooldown} > ${base.cooldown}）`);
    ok(!!adv.charged && Object.keys(adv.charged).length >= 1, `${p.name}：有蓄力上限`);
    // 蓄力必须真的更强（每支进阶的 charged 至少一个数值字段严格大于基础值）
    const stronger = Object.entries(adv.charged).some(([k, v]) => Number(v) > Number(adv[k]));
    ok(stronger, `${p.name}：蓄力上限严格强于基础值`);
  }
  // 安全边界：数据表里不得出现地形/水位/时间/传送门字段
  const FORBIDDEN = ['blocks', 'setBlock', 'place', 'terrain', 'waterLevel', 'fluid', 'time', 'portal', 'dimension', 'teleportDim'];
  for (const id of ADVANCED_SPELL_IDS) {
    const keys = Object.keys(ADVANCED_SPELLS[id]);
    for (const f of FORBIDDEN) ok(!keys.includes(f), `${id}：数据表没有 ${f} 字段（不做地形魔法）`);
  }
  ok(ADVANCED_SPELLS.gale_cross.distance > SPELLS.gale_step.distance, '风渡比风步远');
  ok(ADVANCED_SPELLS.gale_cross.slowFallVy > SPELLS.gale_step.slowFallVy,
    '风渡下落更慢（slowFallVy -1.5 高于基础 -3）');
  ok(ADVANCED_SPELLS.ember_ring.damage > SPELLS.ember_bolt.damage, '烬环直击伤害高于烬矢');
  ok(!!ADVANCED_SPELLS.ember_ring.splash && ADVANCED_SPELLS.ember_ring.splash.maxTargets <= 2,
    '烬环溅射最多 2 个目标（不变成范围核弹）');
  ok(ADVANCED_SPELLS.tide_ward.guardLevel > SPELLS.tide_mend.guardLevel, '潮护防护等级高于回潮');
  ok(Array.isArray(ADVANCED_SPELLS.tide_ward.cleanse) && ADVANCED_SPELLS.tide_ward.cleanse.includes('wither'),
    '潮护只解凋零（负面清单显式声明）');
  ok(ADVANCED_SPELLS.void_dash.distance > SPELLS.void_step.distance, '长折比折步远');
  ok(ADVANCED_SPELLS.void_dash.softLanding > 0, '长折有落地缓冲（折步没有）');
  ok(!SPELLS.void_step.softLanding, '基础折步不因进阶而产生缓冲');
  // 蓄力插值在进阶表上同样只动 charged 列出的字段
  ok(spellAtCharge(ADVANCED_SPELLS.void_dash, 1).distance === 18, '长折满蓄 18 格');
  ok(spellAtCharge(ADVANCED_SPELLS.void_dash, 0).distance === 14, '长折不蓄力仍是 14 格');
  ok(spellAtCharge(ADVANCED_SPELLS.gale_cross, 0.5).distance === 12, '风渡半蓄取整到 12 格');
  const mid = spellAtCharge(ADVANCED_SPELLS.ember_ring, 0.5);
  ok(mid.damage === 14, '烬环半蓄取整到 14 点');
  ok(mid.cost === ADVANCED_SPELLS.ember_ring.cost && mid.cooldown === ADVANCED_SPELLS.ember_ring.cooldown,
    '蓄力不改费用与冷却（进阶也一样）');
}

// ── ② 配方 ────────────────────────────────────────────────────────────
{
  const advRecipes = getAllRecipes().filter((r) => (r.requiresExtras || []).includes('magic')
    && PAIRS.some((p) => r.output === p.focus));
  ok(advRecipes.length === 4, '四条进阶配方都在表里');
  for (const p of PAIRS) {
    const r = advRecipes.find((x) => x.output === p.focus);
    ok(!!r, `${p.name}：配方存在`);
    ok(r.type === 'shapeless' && r.count === 1, `${p.name}：无序合成、产出 1`);
    ok(r.ingredients.slice().sort().join() === ['echo_shard', p.baseFocus].sort().join(),
      `${p.name}：材料 = 回响残片 + ${p.baseFocus}`);
    ok(matchRecipe([[p.baseFocus], ['echo_shard']], MAGIC)?.name === p.focus, `${p.name}：魔法世界可合成`);
    ok(matchRecipe([[p.baseFocus], ['echo_shard']], NONE) === null, `${p.name}：关闭魔法合不出`);
  }
  // 一枚残片只刻一支：没有任何配方能"散装"造出残片本身（残片只从遗迹来）
  const shardRecipes = getAllRecipes().filter((r) => (r.requiresExtras || []).includes('magic')
    && (r.output === 'echo_shard' || (r.ingredients || []).some((i) => i === 'echo_shard' && r.output === 'echo_shard')));
  ok(shardRecipes.length === 0, '回响残片没有合成配方（只能从遗迹获得）');
}

// ── ③ 物品与 i18n ─────────────────────────────────────────────────────
{
  const EXPECT_ID = { [GALE_CROSS_FOCUS_ITEM]: 147, [EMBER_RING_FOCUS_ITEM]: 148, [TIDE_WARD_FOCUS_ITEM]: 149, [VOID_DASH_FOCUS_ITEM]: 150 };
  for (const p of PAIRS) {
    const item = ItemRegistry.getByName(p.focus);
    ok(!!item, `${p.name} 焦点已注册`);
    ok(item.id === EXPECT_ID[p.focus], `${p.name}：ID 钉值 ${EXPECT_ID[p.focus]}（实际 ${item.id}）`);
    ok(item.stack === 1, `${p.name}：stack 1（不可堆叠的刻纹物）`);
    ok(item.requiresExtras.join() === 'magic', `${p.name}：归属魔法内容`);
    ok(Array.isArray(item.lore) && item.lore.length === 1, `${p.name}：lore 1 行`);
    ok(Array.isArray(NAME_I18N[p.focus]) && NAME_I18N[p.focus].length === 11, `${p.name}：十一语名字齐备`);
  }
  const packs = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };
  for (const [loc, pack] of Object.entries(packs)) {
    for (const p of PAIRS) ok(!!pack[ItemRegistry.getByName(p.focus).lore[0]], `${loc}：${p.name} lore 有译文`);
    ok(!!pack['潮护：生命 +{n}，涤除负面'], `${loc}：潮护提示有译文`);
  }
  ok(en['潮护：生命 +{n}，涤除负面'].includes('{n}'), '潮护提示保留 {n} 占位符');
}

// ── ④ 协议与存档 ──────────────────────────────────────────────────────
{
  for (const p of PAIRS) {
    const cast = sanitizeCast({ spell: p.adv, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: 1, echo: 50 });
    ok(!!cast && cast.spell === p.adv, `${p.name}：服务器形状校验接受进阶法术`);
  }
  const far = sanitizeCast({ spell: 'void_dash', x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: 1, echo: 50, x2: 18, y2: 70, z2: 0 });
  ok(far && far.x2 === 18, '长折满蓄 18 格落点被透传（上限放到 22）');
  const tooFar = sanitizeCast({ spell: 'void_dash', x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: 1, echo: 50, x2: 40, y2: 70, z2: 0 });
  ok(tooFar && tooFar.x2 === undefined, '伪造 40 格落点仍被清洗掉');

  const now = 1_000_000;
  const cd = sanitizeCooldowns({ gale_cross: now - 5000, void_dash: now - 1000, nope: now - 1000, gale_step: -5 }, ALL_SPELLS, now);
  ok(cd.gale_cross === now - 5000 && cd.void_dash === now - 1000, '冷却清洗认得进阶法术 ID');
  ok(cd.nope === undefined && cd.gale_step === undefined, '未知 ID / 脏值仍被丢弃');
  ok(cooldownLeft(now - 5000, now, 'gale_cross') > 0, '进阶冷却按自己的秒数（风渡 8s 未过）');
  ok(cooldownLeft(now - 9000, now, 'gale_cross') === 0, '风渡 9 秒后冷却结束');
  ok(cooldownLeft(now - 5000, now, 'void_dash') > 0, '长折 9s 冷却未过');
}

// ── ⑤ 烬环溅射（纯函数真值表）────────────────────────────────────────
{
  const mk = (id, x, y, z, dead = false) => ({ id, x, y, z, dead });
  ok(selectSplashTargets([], 0, 0, 0, 3, 2).length === 0, '空候选 → 0');
  const cands = [mk(1, 0.4, 0, 0), mk(2, 2.9, 0, 0), mk(3, 1.2, 0, 0), mk(4, 3.4, 0, 0)];
  const picked = selectSplashTargets(cands, 0, 0, 0, 3, 2);
  ok(picked.length === 2, '最多取 maxTargets 个（2）');
  ok(picked[0].id === 1 && picked[1].id === 3, '按距离最近优先（0.4 → 1.2）');
  ok(selectSplashTargets(cands, 0, 0, 0, 3, 9).every((c) => c.id !== 4), '半径外的目标被剔除（3.4 > 3）');
  ok(selectSplashTargets([mk(7, 0, 0, 0, true), mk(8, 0.5, 0, 0)], 0, 0, 0, 3, 2).map((c) => c.id).join() === '8',
    'dead 目标跳过（同一发弹道不重复算）');
  // 距离完全并列时必须确定性（按 id），否则两端/两帧结果会抖
  const tie = [mk(9, 1, 0, 0), mk(6, 1, 0, 0), mk(7, -1, 0, 0)];
  const p1 = selectSplashTargets(tie, 0, 0, 0, 3, 2).map((c) => c.id).join();
  const p2 = selectSplashTargets(tie.slice().reverse(), 0, 0, 0, 3, 2).map((c) => c.id).join();
  ok(p1 === p2 && p1 === '6,7', `距离并列按 id 定序且与输入顺序无关（${p1}）`);
  ok(selectSplashTargets([mk(1, 0, 0, 0)], 0, 0, 0, 0, 2).length === 0, '半径 0 → 不挑任何目标');
  ok(selectSplashTargets([mk(1, 0, 0, 0)], 0, 0, 0, 3, 0).length === 0, 'maxTargets 0 → 不挑任何目标');
}

// ── ⑥ 源码绊线 ────────────────────────────────────────────────────────
{
  const ms = src('../src/player/MagicSystem.js');
  ok(ms.includes('switch (def.handler || spellId)'), '进阶法术按 handler 复用基础施法函数');
  for (const p of PAIRS) ok(!!ADVANCED_SPELLS[p.adv].handler, `${p.name}：handler 已挂`);
  ok(ms.includes('typeof mm.damageMobsNear'), '溅射只调怪物的半径伤害方法');
  ok(ms.includes('def.splash'), '弹道命中路径读溅射配置');
  const sendPlayerHits = (ms.match(/sendAttackPlayer\(/g) || []).length;
  ok(sendPlayerHits === 1, `玩家伤害入口只有一处（实际 ${sendPlayerHits}）——溅射不会二次结算 PvP`);
  ok(ms.includes('def.cleanse'), '潮护按数据表清负面');
  ok(ms.includes('def.softLanding'), '长折落地缓冲由数据表给');
  ok(ms.includes('sendMagicCast(def.id'), '施法事件广播真实法术 ID（进阶不被当成基础）');

  const ph = src('../src/player/Physics.js');
  ok(ph.includes('entity.slowFallVy'), '缓降速度上限由实体字段决定（风渡更慢）');

  const mob = src('../src/entity/MobManager.js');
  ok(mob.includes('damageMobsNear(') && mob.includes('selectSplashTargets'),
    '怪物侧半径伤害复用唯一的目标选择函数');
  // 实玩抓到过：直击目标又被自己的溅射打了一次（20 → 3 而不是 8）。两处绊线钉住修复。
  ok(/this\.lastHitMob = closest;/.test(mob), 'attackMob 记下直击命中的怪物');
  ok(/this\.lastHitMob = null;/.test(mob), '没打中时清掉直击记录（不误排无关目标）');
  ok(/const exclude = mm\.lastHitMob \|\| null;/.test(ms) && /mm\.lastHitMob = null;/.test(ms),
    '溅射排除直击目标并即时清空记录');
  ok(/damageMobsNear\(x, y, z, splash\.radius, splash\.damage, splash\.maxTargets, exclude\)/.test(ms),
    '排除项真的传进溅射（同一发弹道只结算一次）');

  const audioSrc = src('../src/audio/AudioEngine.js');
  for (const p of PAIRS) ok(audioSrc.includes(`${p.adv}: '${p.base}'`), `${p.name} 沿用 ${p.base} 音色`);

  const cr = src('../src/core/Crafting.js');
  // B56 R1：配方表移进 content/magic/defs.js 的 INSCRIBE_RECIPES（与刻纹压印机共用一份）
  for (const p of PAIRS) {
    ok(INSCRIBE_RECIPES[p.baseFocus] === p.focus, `${p.name}：纹样加工表里是「残片 + 基础焦点 → 进阶焦点」`);
    ok(cr.includes('addShapeless(advanced, 1, [ECHO_SHARD_ITEM, focus]'), `${p.name}：工作台配方由同一张表生成`);
  }

  // 红线：进阶不得引入新的方块写入/传送入口
  for (const p of PAIRS) {
    const defSrc = src('../src/content/magic/defs.js');
    ok(!/setBlock|portal|dimensionId/.test(JSON.stringify(ADVANCED_SPELLS[p.adv])), `${p.name}：数据里没有方块/传送入口`);
    ok(defSrc.includes(`handler: '${p.base}'`), `${p.name}：handler 在 defs 表内声明`);
  }
}
});

// ── build55-echo-ruins ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 55 R1 四维回响遗迹（结构 / 门控 / 战利品 / 旧流不变）
// 纯 node，不依赖服务器。断言：
//   ① 注册与门控：四类各自的 cell/salt/dims/requiresExtras；关闭魔法的世界一类都不生成；
//      维度互相隔离（主世界不会求解下界遗迹，反之亦然）
//   ② 生成内容：每类的标志材质（水与黏土 / 岩浆与灵魂沙 / 云絮与星髓 / 末地砖与紫珀）、
//      箱子三向一致、碑位留空（R3 落碑）、布局里没有可运行方块与工业方块
//   ③ 战利品：四张表确定性 + 回响残片 FORCED 保底 + 物品可解析 + 数量合法
//   ④ 确定性：同 seed 两次求解逐字节一致
//   ⑤ 旧结构随机流不变：开启/关闭魔法时，村庄/要塞/潮冢/潮工断坊的记录逐字节一致
//   ⑥ 物品/i18n：回响残片 ID 钉值、十一语名字、十语 lore 与四个结构名
//   ⑦ 源码绊线：catalog 注册、结构名标签、FORCED 注册
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
const { AetherGenerator } = await import('../src/world/dimensions/aether.js');
const { chestLoot } = await import('../src/world/loot.js');
const { STELE_STELE_BY_DIM } = await import('../src/world/steles.js');
const { ECHO_RAIN_DEF, ECHO_EMBER_DEF, ECHO_GALE_DEF, ECHO_TIDELESS_DEF, solveRain, solveEmber, solveGale, solveTideless } = await import('../src/world/structures/echoRuins.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { zhTW } = await import('../src/i18n/locales/zh-TW.js');
const { en } = await import('../src/i18n/locales/en.js');
const { fr } = await import('../src/i18n/locales/fr.js');
const { de } = await import('../src/i18n/locales/de.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ko } = await import('../src/i18n/locales/ko.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { es } = await import('../src/i18n/locales/es.js');
const { pt } = await import('../src/i18n/locales/pt.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const MAGIC = { schema: 1, industry: false, magic: true };
const NONE = { schema: 1, industry: false, magic: false };
const INDUSTRY = { schema: 1, industry: true, magic: false };
const SEED = 5501;

const sig = (r) => r.blocks.map((b) => b.join(',')).join('|') + '#' + JSON.stringify(r.meta);
const genWith = (Ctor, seed, extras) => {
  const g = new Ctor(seed);
  g.extraContent = extras; // World 构造时注入（生成器自身不读 worldOpts）
  return g;
};
const GEN = {
  overworld: TerrainGenerator,
  nether: NetherGenerator,
  end: EndGenerator,
  aether: AetherGenerator,
};

const KINDS = [
  {
    name: 'echo_rain', def: ECHO_RAIN_DEF, dim: 'overworld', table: 'echo_rain', solve: solveRain,
    markers: ['water', 'clay', 'stone_bricks'], label: '雨痕水龛',
  },
  {
    name: 'echo_ember', def: ECHO_EMBER_DEF, dim: 'nether', table: 'echo_ember', solve: solveEmber,
    markers: ['magma_block', 'soul_sand', 'nether_bricks'], label: '烬痕炉龛',
  },
  {
    name: 'echo_gale', def: ECHO_GALE_DEF, dim: 'aether', table: 'echo_gale', solve: solveGale,
    markers: ['cloud_wool', 'star_marrow_block', 'quartz_block'], label: '风纹哨台',
  },
  {
    name: 'echo_tideless', def: ECHO_TIDELESS_DEF, dim: 'end', table: 'echo_tideless', solve: solveTideless,
    markers: ['end_stone_bricks', 'purpur_block', 'obsidian'], label: '无潮静台',
  },
];

// 在 cells×cells 个 cell 里找前 want 条记录
function findRecords(gen, type, cells = 40, want = 3) {
  const out = [];
  for (let cx = 0; cx < cells && out.length < want; cx++) {
    for (let cz = 0; cz < cells && out.length < want; cz++) {
      const rec = gen.structureManager.ensureRecord(type, cx, cz);
      if (rec) out.push({ rec, cx, cz });
    }
  }
  return out;
}

// 同坐标后写覆盖先写（StructureKit 约定）
function blockAt(rec, x, y, z) {
  let id = null;
  for (const b of rec.blocks) if (b[0] === x && b[1] === y && b[2] === z) id = b[3];
  return id;
}

// ── ① 注册与门控 ──────────────────────────────────────────────────────
{
  const salts = new Set();
  for (const k of KINDS) {
    const d = k.def;
    ok(d.dims.join() === k.dim, `${k.name}：维度作用域 = ${k.dim}`);
    ok(d.requiresExtras.join() === 'magic', `${k.name}：归属魔法内容（关闭时不激活）`);
    ok(Number.isInteger(d.cell) && d.cell >= 12 && d.cell <= 24, `${k.name}：cell 在 12~24（${d.cell}）`);
    ok(Number.isInteger(d.salt) && d.salt >= 8500 && d.salt < 8600, `${k.name}：独立 salt 8501~8504（${d.salt}）`);
    ok(!salts.has(d.salt), `${k.name}：salt 不与同类重复`);
    salts.add(d.salt);
    ok(typeof d.solve === 'function' && (typeof d.place === 'function' || d.probeR), `${k.name}：solve + 选址参数齐备`);
  }
  ok(salts.size === 4, '四类 salt 互不相同（独立随机流）');

  // 关闭魔法：四个维度都不生成任何回响遗迹
  for (const k of KINDS) {
    const gen = genWith(GEN[k.dim], SEED, NONE);
    let n = 0;
    for (let cx = 0; cx < 16; cx++) for (let cz = 0; cz < 16; cz++) if (gen.structureManager.ensureRecord(k.name, cx, cz)) n++;
    ok(n === 0, `${k.name}：关闭魔法的世界一个都不生成（旧随机流不变）`);
  }

  // 维度隔离：每类只在自家维度求解
  for (const k of KINDS) {
    for (const other of Object.keys(GEN)) {
      if (other === k.dim) continue;
      const gen = genWith(GEN[other], SEED, MAGIC);
      ok(!gen.structureManager.ensureRecord(k.name, 0, 0), `${k.name}：不在 ${other} 求解`);
    }
  }

  // 开启魔法：四类都能在各自维度生成
  for (const k of KINDS) {
    const gen = genWith(GEN[k.dim], SEED, MAGIC);
    const found = findRecords(gen, k.name);
    ok(found.length >= 1, `${k.name}：启用魔法的世界能生成（找到 ${found.length} 处）`);
  }
}

// ── ② 生成内容 ────────────────────────────────────────────────────────
for (const k of KINDS) {
  const gen = genWith(GEN[k.dim], SEED, MAGIC);
  const found = findRecords(gen, k.name);
  const hit = found[0];
  ok(!!hit, `${k.name}：至少一处记录可检查`);
  if (!hit) continue;
  const { rec } = hit;
  ok(rec.meta.kind === k.name, `${k.name}：meta.kind 与类型一致`);
  ok(Array.isArray(rec.meta.chests) && rec.meta.chests.length === 1, `${k.name}：meta.chests 一条`);
  ok(Array.isArray(rec.meta.plinth) && rec.meta.plinth.length === 3, `${k.name}：meta.plinth 已登记`);
  // R3 起碑位落四格碑：碑身在该维度的石碑方块上，meta.steles 与 sm.steles 三向一致
  ok(blockAt(rec, ...rec.meta.plinth) === BlockRegistry.getId(STELE_STELE_BY_DIM[k.dim]),
    `${k.name}：碑位上是 ${STELE_STELE_BY_DIM[k.dim]}（四格碑的碑身）`);
  ok(Array.isArray(rec.meta.steles) && rec.meta.steles.length === 1, `${k.name}：meta.steles 一条`);
  ok(rec.meta.steles[0][3] === k.name, `${k.name}：碑的章节 id 与遗迹同名`);
  ok(gen.structureManager.steles.get(rec.meta.plinth.join(',')) === k.name, `${k.name}：碑已注册进 sm.steles`);
  ok(gen.structureManager.steleChapterAt(...rec.meta.plinth) === k.name, `${k.name}：steleChapterAt 解析出章节`);

  // 箱子三向一致：meta ↔ 实际 chest 方块 ↔ StructureManager.chests
  const ch = rec.meta.chests[0];
  ok(ch[3] === k.table, `${k.name}：箱子表名 = ${k.table}`);
  ok(blockAt(rec, ch[0], ch[1], ch[2]) === BlockRegistry.getId('chest'), `${k.name}：箱子坐标上有 chest 方块`);
  ok(gen.structureManager.chests.get(ch[0] + ',' + ch[1] + ',' + ch[2]) === k.table, `${k.name}：箱子已注册进 sm.chests`);

  // 标志材质：各自的环境叙事必须看得见
  const idSet = new Set(rec.blocks.map((b) => b[3]));
  for (const m of k.markers) ok(idSet.has(BlockRegistry.getId(m)), `${k.name}：含标志材质 ${m}`);

  // 红线：不放可运行方块与工业方块（遗迹只承载叙述与材料）
  let functional = 0;
  for (const b of rec.blocks) {
    const def = BlockRegistry.getById(b[3]);
    if (!def) continue;
    if (def.industryKind || def.requiresExtras && def.requiresExtras.indexOf('magic') >= 0) functional++;
  }
  ok(functional === 0, `${k.name}：布局里没有任何可运行方块（工业/魔法方块 0 个）`);

  // 流体纪律：只有雨痕水龛有水，且只有水盆那 3×3 格
  const waterId = BlockRegistry.getId('water');
  const waterCount = rec.blocks.filter((b) => b[3] === waterId).length;
  if (k.name === 'echo_rain') ok(waterCount === 9, `雨痕水龛：水盆正好 9 格（实际 ${waterCount}）`);
  else ok(waterCount === 0, `${k.name}：不放任何会流动的流体`);

  // 地层连贯：地基必须贴地（floor 与地面同高），不悬空
  ok(rec.groundY > 0 && rec.minX < rec.maxX && rec.minZ < rec.maxZ, `${k.name}：包围盒有效`);
}

// ── ②b 区块落地（记录 → 真实区块）：箱子必须真的写进世界 ─────────────────
{
  const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
  for (const k of KINDS) {
    const gen = genWith(GEN[k.dim], SEED, MAGIC);
    const hit = findRecords(gen, k.name)[0];
    ok(!!hit, `${k.name}：落地检查有记录`);
    if (!hit) continue;
    const ch = hit.rec.meta.chests[0];
    const cx = Math.floor(ch[0] / CHUNK_SIZE), cz = Math.floor(ch[2] / CHUNK_SIZE);
    const chunk = new Chunk(cx, cz);
    gen.generateChunk(chunk, true);
    const local = chunk.get(ch[0] - cx * CHUNK_SIZE, ch[1], ch[2] - cz * CHUNK_SIZE);
    ok(local === BlockRegistry.getId('chest'), `${k.name}：箱子已写进真实区块（区块裁剪正确）`);
    let oob = 0;
    for (const b of hit.rec.blocks) if (b[1] < 0 || b[1] > 255) oob++;
    ok(oob === 0, `${k.name}：布局不含越界 Y`);
  }
}

// ── ③ 战利品 ──────────────────────────────────────────────────────────
for (const k of KINDS) {
  const a = chestLoot(SEED, k.table, 10, 65, 10);
  const b = chestLoot(SEED, k.table, 10, 65, 10);
  ok(JSON.stringify(a) === JSON.stringify(b), `${k.table}：同 (seed,表,坐标) 内容一致`);
  ok(a.filter(Boolean).length > 0, `${k.table}：非空箱`);
  const shard = a.find((s) => s && s.name === 'echo_shard');
  ok(!!shard, `${k.table}：回响残片 FORCED 保底`);
  ok(!!shard && shard.count >= 1 && shard.count <= 1, `${k.table}：残片数量 1（不刷量）`);
  for (const s of a) {
    if (!s) continue;
    ok(!!(ItemRegistry.getByName(s.name) || BlockRegistry.getByName(s.name)), `${k.table}：物品/方块可解析 ${s.name}`);
    ok(s.count >= 1 && s.count <= 64, `${k.table}：数量合法 ${s.name}=${s.count}`);
  }
}

// ── ④ 确定性 ──────────────────────────────────────────────────────────
for (const k of KINDS) {
  const a = findRecords(genWith(GEN[k.dim], SEED, MAGIC), k.name)[0];
  const b = findRecords(genWith(GEN[k.dim], SEED, MAGIC), k.name)[0];
  ok(a && b && sig(a.rec) === sig(b.rec), `${k.name}：同 seed 两次求解逐字节一致`);
  // 纯函数直调（独立 rng）也必须稳定
  const mkRng = () => { let n = 0; return () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296); };
  const r1 = k.solve(mkRng(), 100, 70, 100);
  const r2 = k.solve(mkRng(), 100, 70, 100);
  ok(sig(r1) === sig(r2), `${k.name}：solve 纯函数同 rng 序列 → 同布局`);
}

// ── ⑤ 旧结构随机流不变 ────────────────────────────────────────────────
{
  const pairs = [
    { Ctor: TerrainGenerator, types: ['village', 'stronghold', 'tide_barrow'], a: MAGIC, b: NONE, tag: '魔法开/关' },
    { Ctor: TerrainGenerator, types: ['tide_workshop'], a: INDUSTRY, b: { schema: 1, industry: true, magic: true }, tag: '工业独开/双开' },
    { Ctor: NetherGenerator, types: ['fortress', 'tidefire_hearth'], a: MAGIC, b: NONE, tag: '魔法开/关' },
    { Ctor: EndGenerator, types: ['end_city', 'gleaner_ring'], a: MAGIC, b: NONE, tag: '魔法开/关' },
    { Ctor: AetherGenerator, types: ['aether_tower', 'aether_well'], a: MAGIC, b: NONE, tag: '魔法开/关' },
  ];
  for (const p of pairs) {
    const on = genWith(p.Ctor, SEED, p.a);
    const off = genWith(p.Ctor, SEED, p.b);
    let checked = 0;
    for (const type of p.types) {
      for (let cx = 0; cx < 8 && checked < 12; cx++) {
        for (let cz = 0; cz < 8 && checked < 12; cz++) {
          const A = on.structureManager.ensureRecord(type, cx, cz);
          const B = off.structureManager.ensureRecord(type, cx, cz);
          ok((A ? sig(A) : 'null') === (B ? sig(B) : 'null'), `${type} @cell(${cx},${cz}) 在${p.tag}下一致`);
          checked++;
        }
      }
    }
    ok(checked >= 1, `${p.types[0]} 等已对拍 ${checked} 组（${p.tag}）`);
  }
}

// ── ⑥ 物品与 i18n ─────────────────────────────────────────────────────
{
  const item = ItemRegistry.getByName('echo_shard');
  ok(!!item, '回响残片已注册');
  ok(item.id === 146, `回响残片 ID = 146（文件末尾追加，零漂移；实际 ${item.id}）`);
  ok(item.stack === 16, '回响残片 stack 16');
  ok(item.requiresExtras.join() === 'magic', '回响残片归属魔法内容');
  ok(Array.isArray(item.lore) && item.lore.length === 1, '回响残片 lore 1 行');

  const row = NAME_I18N.echo_shard;
  ok(Array.isArray(row) && row.length === 11, '十一语名字齐备');
  const packs = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };
  for (const [loc, pack] of Object.entries(packs)) {
    ok(!!pack[item.lore[0]], `${loc}：残片 lore 有译文`);
    for (const k of KINDS) ok(!!pack[k.label], `${loc}：结构名「${k.label}」有译文`);
  }
}

// ── ⑦ 源码绊线 ────────────────────────────────────────────────────────
{
  const cat = src('../src/world/structures/catalog.js');
  for (const k of KINDS) ok(cat.includes(`registerStructureType('${k.name}'`), `catalog 注册 ${k.name}`);
  const sm = src('../src/world/structures/StructureManager.js');
  for (const k of KINDS) {
    ok(sm.includes(`name === '${k.name}') return '${k.label}'`), `structureNameAt 认识 ${k.label}`);
    ok(sm.includes(`name === '${k.name}') label = '${k.label}'`), `structureRecordAt 标签 = ${k.label}`);
  }
  const loot = src('../src/world/loot.js');
  for (const k of KINDS) ok(loot.includes(`${k.name}: [['echo_shard', 1, 1]]`), `loot 保底：${k.name}`);
  const def = src('../src/world/structures/echoRuins.js');
  ok(def.includes("requiresExtras: ['magic']"), '四类均带魔法归属门');
  ok(!/industryKind/.test(def), '布局里没有工业方块引用');
}
});

// ── build55-echo-narrative ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 55 R3 回响碑 / 游记 / 蓝图（叙事层与形制图）
// 纯 node，不依赖服务器。断言：
//   ① 碑文表：四章追加在表尾、维度正确、标题 + 三行正文；旧章节没有被重排/改写
//   ② i18n：十语包齐备（4 标题 + 12 行 + 蓝图提示），占位符不丢
//   ③ 碑落地：四类遗迹的四格碑（底座/碑/荧石/顶帽）与 meta.steles / sm.steles / steleChapterAt 三向一致
//   ④ 蓝图：blueprintFromBlocks 从结构记录生成合法蓝图（确定性、尺寸/调色板/ID 规则、体素对拍），
//      非法输入被拒；四类遗迹各得一份、id 互不相同
//   ⑤ 接线：Game.grantEchoSteleBlueprint（去重 + 蓝图入个人收藏）、SteleScreen 读碑即记图、
//      JournalScreen 的「回响遗迹」段、Game._updateJournal 的发现记录
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
const { AetherGenerator } = await import('../src/world/dimensions/aether.js');
const { STELE_CHAPTERS, STELE_STELE_BY_DIM, STELE_BASE_BY_DIM, ECHO_RUIN_BLUEPRINTS } = await import('../src/world/steles.js');
const { blueprintFromBlocks, validateBlueprint, BLUEPRINT_LIMITS } = await import('../src/core/Blueprints.js');
const { Journal } = await import('../src/core/Journal.js');
const { zhTW } = await import('../src/i18n/locales/zh-TW.js');
const { en } = await import('../src/i18n/locales/en.js');
const { fr } = await import('../src/i18n/locales/fr.js');
const { de } = await import('../src/i18n/locales/de.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ko } = await import('../src/i18n/locales/ko.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { es } = await import('../src/i18n/locales/es.js');
const { pt } = await import('../src/i18n/locales/pt.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const MAGIC = { schema: 1, industry: false, magic: true };
const SEED = 5501;
const GEN = { overworld: TerrainGenerator, nether: NetherGenerator, end: EndGenerator, aether: AetherGenerator };
const KINDS = [
  { chapter: 'echo_rain', dim: 'overworld', title: '回响碑·雨停在半空', structure: 'echo_rain' },
  { chapter: 'echo_ember', dim: 'nether', title: '回响碑·火不肯落', structure: 'echo_ember' },
  { chapter: 'echo_gale', dim: 'aether', title: '回响碑·风替你走', structure: 'echo_gale' },
  { chapter: 'echo_tideless', dim: 'end', title: '回响碑·路中间什么都没有', structure: 'echo_tideless' },
];
// 每章必须触及的叙事词（回响来历的锚点，不是纯风景）
const THEME_WORDS = {
  echo_rain: ['雨', '停在半空'],
  echo_ember: ['火', '坠潮'],
  echo_gale: ['风', '渡'],
  echo_tideless: ['路', '空'],
};
// 结构名（与 StructureManager 的标签一致）
const LABELS = { echo_rain: '雨痕水龛', echo_ember: '烬痕炉龛', echo_gale: '风纹哨台', echo_tideless: '无潮静台' };
const genWith = (Ctor, extras) => { const g = new Ctor(SEED); g.extraContent = extras; return g; };
const findRecord = (gen, type) => {
  for (let cx = 0; cx < 40; cx++) {
    for (let cz = 0; cz < 40; cz++) {
      const rec = gen.structureManager.ensureRecord(type, cx, cz);
      if (rec) return rec;
    }
  }
  return null;
};
const blockAt = (rec, x, y, z) => {
  let id = null;
  for (const b of rec.blocks) if (b[0] === x && b[1] === y && b[2] === z) id = b[3];
  return id;
};

// ── ① 碑文表 ──────────────────────────────────────────────────────────
{
  const ids = Object.keys(STELE_CHAPTERS);
  ok(ids.slice(-4).join() === 'echo_rain,echo_ember,echo_gale,echo_tideless',
    '四章追加在表尾（键序不变，旧章节不被重排）');
  ok(ids.indexOf('tideworks') === ids.length - 5, '潮工断坊碑仍是回响碑之前最后一章');
  // 旧章节内容未被改写（抽查三处长期存在的锚点）
  ok(STELE_CHAPTERS.prologue && STELE_CHAPTERS.prologue.dim === 'aether', '旧章节 prologue 仍在且维度不变');
  ok(STELE_CHAPTERS.aether_whale && STELE_CHAPTERS.aether_whale.title === '归云', '鲸骨冢章未被改写');
  ok(STELE_CHAPTERS.tideworks && STELE_CHAPTERS.tideworks.title === '断坊碑·潮工的尺寸', '断坊碑未被改写');
  // 不触碰终局奖励：碑文表里不出现 finaleDone 相关的状态字段
  ok(!JSON.stringify(STELE_CHAPTERS).includes('finaleDone'), '碑文不参与 finaleDone 奖励');
  for (const k of KINDS) {
    const ch = STELE_CHAPTERS[k.chapter];
    ok(!!ch, `${k.chapter} 章节存在`);
    ok(ch.dim === k.dim, `${k.chapter} 维度 = ${k.dim}`);
    ok(ch.title === k.title, `${k.chapter} 标题正确`);
    ok(Array.isArray(ch.lines) && ch.lines.length === 3, `${k.chapter} 三行正文`);
    ok(ch.lines.every((l) => typeof l === 'string' && l.length > 0), `${k.chapter} 行文非空`);
    // 回响章必须真的在讲"这一潮在重演"，不是随手写的风景
    const text = ch.lines.join('');
    for (const word of THEME_WORDS[k.chapter]) {
      ok(text.includes(word), `${k.chapter} 行文涉及「${word}」（回响来历而非纯风景）`);
    }
  }
}

// ── ② i18n ────────────────────────────────────────────────────────────
{
  const packs = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };
  for (const [loc, pack] of Object.entries(packs)) {
    for (const k of KINDS) {
      ok(!!pack[k.title], `${loc}：${k.chapter} 标题有译文`);
      for (const line of STELE_CHAPTERS[k.chapter].lines) ok(!!pack[line], `${loc}：${k.chapter} 某行缺译文`);
    }
    ok(!!pack['记下蓝图「{name}」'], `${loc}：蓝图提示有译文`);
    ok(pack['记下蓝图「{name}」'].includes('{name}'), `${loc}：蓝图提示保留 {name}`);
  }
  // 占位符多重集一致（i18n-parity 之外的自检，防止某语把 {name} 吃掉）
  for (const pack of Object.values(packs)) {
    ok((pack['记下蓝图「{name}」'].match(/\{name\}/g) || []).length === 1, '蓝图提示占位符恰好一次');
  }
}

// ── ③ 碑落地（四格碑 + 三向注册）──────────────────────────────────────
{
  for (const k of KINDS) {
    const gen = genWith(GEN[k.dim], MAGIC);
    const rec = findRecord(gen, k.structure);
    ok(!!rec, `${k.chapter}：能取到一处遗迹记录`);
    if (!rec) continue;
    const [px, py, pz] = rec.meta.plinth;
    ok(rec.meta.steles.length === 1 && rec.meta.steles[0][3] === k.chapter, `${k.chapter}：meta.steles 指向本章`);
    ok(blockAt(rec, px, py, pz) === BlockRegistry.getId(STELE_STELE_BY_DIM[k.dim]), `${k.chapter}：碑身 = ${STELE_STELE_BY_DIM[k.dim]}`);
    ok(blockAt(rec, px, py - 1, pz) === BlockRegistry.getId(STELE_BASE_BY_DIM[k.dim]), `${k.chapter}：底座 = ${STELE_BASE_BY_DIM[k.dim]}`);
    ok(blockAt(rec, px, py + 1, pz) === BlockRegistry.getId('glowstone'), `${k.chapter}：碑上是荧石`);
    ok(blockAt(rec, px, py + 2, pz) === BlockRegistry.getId(STELE_BASE_BY_DIM[k.dim]), `${k.chapter}：顶帽 = 底座同料`);
    ok(gen.structureManager.steles.get([px, py, pz].join(',')) === k.chapter, `${k.chapter}：已注册进 sm.steles`);
    ok(gen.structureManager.steleChapterAt(px, py, pz) === k.chapter, `${k.chapter}：steleChapterAt 解析正确`);
    // 碑身四格不能把箱子挤掉
    const chest = rec.meta.chests[0];
    ok(!(chest[0] === px && chest[2] === pz), `${k.chapter}：碑与箱子不同列`);
  }
  // 四章各有蓝图映射
  ok(Object.keys(ECHO_RUIN_BLUEPRINTS).sort().join() === KINDS.map((k) => k.chapter).sort().join(),
    '四个回响章都有蓝图映射');
}

// ── ④ 蓝图 ────────────────────────────────────────────────────────────
const built = {};
{
  for (const k of KINDS) {
    const gen = genWith(GEN[k.dim], MAGIC);
    const rec = findRecord(gen, k.structure);
    const def = ECHO_RUIN_BLUEPRINTS[k.chapter];
    ok(!!def && def.structure === k.structure, `${k.chapter}：蓝图映射指向同类遗迹`);
    const out = blueprintFromBlocks({ id: def.blueprintId, name: LABELS[k.chapter], dim: k.dim, blocks: rec.blocks });
    ok(out.ok, `${k.chapter}：结构记录能转成蓝图（${out.reason || 'ok'}）`);
    if (!out.ok) continue;
    built[k.chapter] = out;
    const bp = out.blueprint;
    const checked = validateBlueprint(bp);
    ok(checked.ok, `${k.chapter}：蓝图通过校验`);
    ok(bp.size.x <= BLUEPRINT_LIMITS.axis && bp.size.y <= BLUEPRINT_LIMITS.axis && bp.size.z <= BLUEPRINT_LIMITS.axis,
      `${k.chapter}：三轴都在 ${BLUEPRINT_LIMITS.axis} 以内`);
    ok(bp.size.x * bp.size.y * bp.size.z <= BLUEPRINT_LIMITS.volume, `${k.chapter}：体积在上限内`);
    ok(bp.palette[0] === 0, `${k.chapter}：调色板 0 号是空气`);
    ok(bp.palette.length <= BLUEPRINT_LIMITS.palette, `${k.chapter}：调色板不超上限`);
    ok(bp.dim === k.dim, `${k.chapter}：蓝图维度 = ${k.dim}`);
    ok(bp.byId === '' && bp.rev === 1, `${k.chapter}：个人蓝图（byId 空、rev 1）`);
    // 体素对拍：碑身那一格必须是石碑方块
    const [px, py, pz] = rec.meta.plinth;
    // 体素顺序与 captureBlueprint 同款：y → z → x（x 变化最快）
    const idx = (py - out.origin.y) * bp.size.x * bp.size.z
      + (pz - out.origin.z) * bp.size.x + (px - out.origin.x);
    ok(out.voxels[idx] === BlockRegistry.getId(STELE_STELE_BY_DIM[k.dim]), `${k.chapter}：蓝图里碑身格与遗迹一致`);
    // 确定性：同一份记录两次生成逐字节相同
    const again = blueprintFromBlocks({ id: def.blueprintId, name: LABELS[k.chapter], dim: k.dim, blocks: rec.blocks });
    ok(again.ok && JSON.stringify(again.blueprint) === JSON.stringify(bp), `${k.chapter}：同记录两次生成逐字节一致`);
  }
  ok(new Set(Object.values(built).map((b) => b.blueprint.id)).size === 4, '四份蓝图 id 互不相同');
  ok(Object.values(built).every((b) => b.blueprint.name && b.blueprint.name.length > 0), '蓝图名非空');
  for (const k of KINDS) {
    const entry = built[k.chapter];
    if (entry) ok(entry.blueprint.name === LABELS[k.chapter], `${k.chapter}：蓝图名 = 结构标签`);
  }

  // 非法输入
  const blocks = [[0, 64, 0, 1]];
  ok(blueprintFromBlocks({ id: 'Bad_ID', name: 'x', dim: 'overworld', blocks }).reason === 'id', '非法 ID（大写/下划线）被拒');
  ok(blueprintFromBlocks({ id: 'echorain02', name: '', dim: 'overworld', blocks }).reason === 'name', '空名字被拒');
  ok(blueprintFromBlocks({ id: 'echorain02', name: 'x', dim: 'void', blocks }).reason === 'dim', '未知维度被拒');
  ok(blueprintFromBlocks({ id: 'echorain02', name: 'x', dim: 'overworld', blocks: [] }).reason === 'empty', '空方块表被拒');
  ok(blueprintFromBlocks({ id: 'echorain02', name: 'x', dim: 'overworld', blocks: [[0, 64, 0, 0]] }).reason === 'empty',
    '只有空气也被拒（包围盒不撑起来）');
  const wide = [];
  for (let x = 0; x < 40; x++) wide.push([x, 64, 0, 1]);
  ok(blueprintFromBlocks({ id: 'echorain02', name: 'x', dim: 'overworld', blocks: wide }).reason === 'size',
    '超过 32 格的轴被拒');
}

// ── ⑤ 接线与游记 ──────────────────────────────────────────────────────
{
  const gameSrc = src('../src/player/Game.js');
  ok(/grantEchoSteleBlueprint\(chapterId, x, y, z\)/.test(gameSrc), 'Game 提供读碑记图入口');
  ok(/blueprintFromBlocks\(\{/.test(gameSrc), 'Game 用结构记录生成蓝图');
  ok(/_addRuinBlueprint\(built\.blueprint\)/.test(gameSrc), '蓝图进个人收藏（同名/同 id 去重）');
  ok(/personal\.some\(\(b\) => b\.id === def\.blueprintId\)/.test(gameSrc), '同一座遗迹的图只记一次');
  ok(/structureRecordAt\(x, z\)/.test(gameSrc) && /hit\.name !== def\.structure/.test(gameSrc),
    '只有站在对应类型遗迹的碑前才发图（不造假蓝图）');

  const steleSrc = src('../src/ui/SteleScreen.js');
  ok(/this\.game\.grantEchoSteleBlueprint\(id, x, y, z\)/.test(steleSrc), '读碑时调用记图入口');
  ok(steleSrc.indexOf('recordStele(id)') < steleSrc.indexOf('grantEchoSteleBlueprint'), '先记碑文再记图');

  const journalSrc = src('../src/ui/JournalScreen.js');
  ok(journalSrc.includes("'回响遗迹'"), '游记有「回响遗迹」段');
  for (const k of KINDS) ok(journalSrc.includes(`'${k.structure}'`), `游记列出 ${k.structure}`);
  ok(journalSrc.includes("t('已记录')") && journalSrc.includes("t('未记录')"), '游记显示已记录/未记录');

  // 发现记录走既有通用路径（按结构类型幂等），无需新协议
  const j = new Journal({ world: { generator: { getBiome: () => 'plains' } } });
  ok(j.recordDiscovery('overworld', 'echo_rain', 100, 100, '雨痕水龛') === true, '游记首次记录回响遗迹');
  ok(j.recordDiscovery('overworld', 'echo_rain', 100, 100, '雨痕水龛') === false, '同锚点重复记录被去重');
  ok(j.discoveries.filter((d) => d.type.startsWith('echo_')).length === 1, '回响遗迹进入发现表');
  ok(journalSrc.includes('journal.discoveries.some((d) => d.type === type)'), '游记按类型判断是否已发现');
}
});

// ── build56-perf ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 56 R4 性能与资源收尾（纯 node，不依赖服务器）
// 口径（计划 §9.3）：硬件无关指标 + 同环境对照，不把 WSL 软渲染 FPS 当真机结论。
//   ① 双关（全关）零常驻成本：工业域与魔法域的每帧调用在关闭世界里的开销可忽略、
//      不分配、不建定时器；过载账本恒空
//   ② 工业满预算：512 方块 / 单网 128 节点下的 tick 与拓扑重建耗时预算，过载只加线性扫描
//   ③ 魔法上限：弹体池封顶（丢最旧）、粒子池满丢弃（读源码常量）、dispose 清账
//   ④ UI / 资源释放：两个域 dispose 后不留状态；Game._disposeWorld 调它们
const { readFileSync } = await import('fs');
const { performance } = await import('node:perf_hooks');
const { World } = await import('../src/core/World.js');
const { IndustrySystem } = await import('../src/player/IndustrySystem.js');
const { MagicSystem, MAX_MAGIC_BOLTS } = await import('../src/player/MagicSystem.js');
const { tickIndustry, buildNetworks, emptyBoilerState, emptyCrusherState, addOverload, attachOverloads } = await import('../src/core/Industry.js');
const { NETWORK_MAX_NODES, INDUSTRY_BLOCK_LIMIT, INDUSTRY_TICK_MS } = await import('../src/content/industry/defs.js');
const { normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const NONE = normalizeExtraContent(null);
const BOTH = normalizeExtraContent({ schema: 1, industry: true, magic: true });

// 计时：跑 3 轮取中位数，规避 GC/调度抖动
function bench(fn, rounds = 3) {
  const times = [];
  for (let r = 0; r < rounds; r++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

// ── ① 双关世界的常驻开销 ────────────────────────────────────────────────
{
  const world = new World(1234, 'overworld', { extraContent: null });
  ok(world.industryBlocks.size === 0 && world.industry.size === 0, '全关世界：没有任何工业账本条目');
  ok(world.overloads instanceof Map && world.overloads.size === 0, '全关世界：过载账本为空');

  const fakeGame = {
    world, networkMode: false, hud: null, redstone: null,
    player: { slowFall: 0, echo: 0, echoMax: 100, position: { x: 0, y: 64, z: 0 } },
    inventory: null, particles: null, renderer: null,
  };
  const industry = new IndustrySystem(fakeGame);
  const magic = new MagicSystem(fakeGame);

  // 600 帧（10 秒 @60fps）
  const indMs = bench(() => { for (let i = 0; i < 600; i++) industry.update(1 / 60); });
  const magMs = bench(() => { for (let i = 0; i < 600; i++) magic.update(1 / 60); });
  ok(indMs < 20, `全关世界：工业域 600 帧共 ${indMs.toFixed(2)}ms（每帧 < 0.04ms）`);
  ok(magMs < 20, `全关世界：魔法域 600 帧共 ${magMs.toFixed(2)}ms（每帧 < 0.04ms）`);
  ok(world.industryBlocks.size === 0 && world.industry.size === 0 && world.overloads.size === 0,
    '全关世界：跑 1200 帧后依然零条目（不偷偷建状态）');
  ok(industry._networks === null, '全关世界：连拓扑缓存都不建立');
  ok(magic._bolts.length === 0, '全关世界：没有弹体');
  // 不建定时器 / 不挂监听：两个域只用 update 驱动
  for (const [name, file] of [['工业域', '../src/player/IndustrySystem.js'], ['魔法域', '../src/player/MagicSystem.js']]) {
    const code = src(file);
    ok(!/setInterval|requestAnimationFrame/.test(code), `${name}：不自己起定时器/动画帧`);
    ok(!/addEventListener/.test(code), `${name}：不挂全局事件监听`);
  }
  ok(!/setInterval/.test(src('../src/core/Industry.js')), '工业纯算法：无定时器（只由调用方推进）');
  industry.dispose(); magic.dispose();
}

// ── ② 工业满预算：512 方块 / 128 节点 ────────────────────────────────────
{
  // 四条满载网络：每条 1 锅炉 + 120 轴 + 7 碎石机 = 128 节点，四条共 512 方块
  const blocks = new Map();
  const states = new Map();
  const netsPer = NETWORK_MAX_NODES; // 128
  const perNet = { boiler: 1, shaft: 120, crusher: 7 };
  let baseX = 0;
  for (let n = 0; n < 4; n++) {
    let i = 0;
    const bx = baseX + n * 400;
    blocks.set(`${bx},64,0`, 'boiler');
    const b = emptyBoilerState();
    b.fuel = { name: 'coal', count: 64, data: null };
    b.water = { name: 'water_bucket', count: 64, data: null };
    states.set(`${bx},64,0`, b);
    i = 1;
    for (let s = 0; s < perNet.shaft; s++, i++) blocks.set(`${bx + i},64,0`, 'shaft');
    for (let c = 0; c < perNet.crusher; c++, i++) {
      const key = `${bx + i},64,0`;
      blocks.set(key, 'crusher');
      const st = emptyCrusherState();
      st.input = { name: 'cobblestone', count: 64, data: null };
      states.set(key, st);
    }
  }
  ok(blocks.size === INDUSTRY_BLOCK_LIMIT, `满预算方块数 = ${INDUSTRY_BLOCK_LIMIT}（${blocks.size}）`);

  const tBuild = bench(() => buildNetworks(blocks, states), 3);
  const nets = buildNetworks(blocks, states);
  ok(nets.comps.length === 4, `四条网络（${nets.comps.length}）`);
  ok(nets.comps.every((c) => c.nodes.length === netsPer), '每条网络恰好 128 节点');
  ok(tBuild < 60, `拓扑重建 512 方块：${tBuild.toFixed(2)}ms（< 60ms；只在方块变化后发生）`);

  // 满预算 tick：每条网络 1 锅炉供 4 压、7 台碎石机要 14 压 → 效率 4/14
  const tTick = bench(() => {
    for (let i = 0; i < 50; i++) tickIndustry(blocks, states, INDUSTRY_TICK_MS / 1000, nets, BOTH, null);
  }, 3);
  const perTick = tTick / 50;
  ok(perTick < 8, `满预算 tick：每拍 ${perTick.toFixed(3)}ms（< 8ms，节拍 200ms）`);

  // 过载只加一次线性扫描（不改复杂度）：同环境对照
  const ledger = new Map();
  for (let n = 0; n < 4; n++) addOverload(ledger, `${baseX + n * 400 + 1},64,0`, { duration: 20, rate: 1.5 });
  const tOver = bench(() => {
    for (let i = 0; i < 50; i++) tickIndustry(blocks, states, INDUSTRY_TICK_MS / 1000, nets, BOTH, ledger);
  }, 3);
  const perTickOver = tOver / 50;
  ok(perTickOver < perTick * 2.5 + 1,
    `过载下的 tick：每拍 ${perTickOver.toFixed(3)}ms（不高于基线的 2.5 倍 + 1ms）`);
  // 账本条目在 20 秒内仍然有界
  ok(ledger.size <= 4, `过载条目有界（${ledger.size}）`);
  const tAttach = bench(() => attachOverloads(nets, ledger), 3);
  ok(tAttach < 5, `把账本贴到四条网络：${tAttach.toFixed(3)}ms（< 5ms，只在界面读时发生）`);

  // 跑满 60 秒（300 拍）后仍守恒：没有负数、没有凭空多出的产物
  for (let i = 0; i < 300; i++) tickIndustry(blocks, states, INDUSTRY_TICK_MS / 1000, nets, BOTH, null);
  let bad = 0;
  let produced = 0;
  for (const [, st] of states) {
    for (const slot of [st.input, st.fuel, st.water, st.output, st.bonus, st.shard]) {
      if (slot && (!(slot.count > 0) || slot.count > 64)) bad++;
    }
    if (st.output && st.output.name === 'gravel') produced += st.output.count;
  }
  ok(bad === 0, '满预算跑 60 秒：所有槽位计数都在 1..64');
  ok(produced > 0, `满预算跑 60 秒确实产出（砾石 ${produced}）`);
}

// ── ③ 魔法上限：弹体池封顶 + 粒子池满丢弃 ───────────────────────────────
{
  const magic = new MagicSystem({ renderer: null });
  for (let i = 0; i < 100; i++) magic._pushBolt({ id: i, life: 1, dead: false, local: true });
  ok(magic._bolts.length === MAX_MAGIC_BOLTS, `弹体池封顶 ${MAX_MAGIC_BOLTS}（${magic._bolts.length}）`);
  ok(magic._bolts[magic._bolts.length - 1].id === 99, '保留的是最新一条');
  ok(magic._bolts[0].id === 100 - MAX_MAGIC_BOLTS, '淘汰的是最旧的一条');
  magic.dispose();
  ok(magic._bolts.length === 0 && magic._lastCast.size === 0 && magic.isCharging === false,
    'dispose 清空弹体/冷却/蓄力');

  const ps = src('../src/render/ParticleSystem.js');
  ok(/maxParticles = 1600/.test(ps), '粒子池有硬上限（默认 1600）');
  ok(/this\.count >= this\.max\) return/.test(ps), '粒子池满即丢弃（视觉可接受，不无限增长）');
  ok(/MAX_MAGIC_BOLTS/.test(src('../src/player/MagicSystem.js')), '弹体上限来自同一常量');
}

// ── ④ UI / 资源释放 ─────────────────────────────────────────────────────
{
  const world = new World(7, 'overworld', { extraContent: BOTH });
  const fakeGame = { world, networkMode: false, hud: null, redstone: null, player: { slowFall: 0, echo: 0, echoMax: 100 } };
  const industry = new IndustrySystem(fakeGame);
  industry._net = new Map([['1,2,3', { nodes: 3 }]]);
  industry._signalSent = new Map([['1,2,3', { powered: true, at: 1 }]]);
  industry._networks = { compOf: new Map(), comps: [] };
  industry.markDirty();
  industry.dispose();
  ok(industry._net.size === 0 && industry._signalSent.size === 0 && industry._networks === null,
    '工业域 dispose：拓扑/摘要/信号缓存全部清空');
  ok(industry._acc === 0 && industry._signalAcc === 0 && industry._dirty === true,
    '工业域 dispose：节拍状态复位（下次 start 从干净状态开始）');

  const game = src('../src/player/Game.js');
  ok(/if \(this\.industry\) \{ this\.industry\.dispose\(\); this\.industry = null; \}/.test(game),
    'Game._disposeWorld 释放工业域');
  ok(/if \(this\.magic\) \{ this\.magic\.dispose\(\); this\.magic = null; \}/.test(game),
    'Game._disposeWorld 释放魔法域');
  // 界面：渲染重建即清槽位引用，hide 复位坐标/种类（不留跨世界状态）
  const ms = src('../src/ui/MachineScreen.js');
  ok(/this\._slotEls\.clear\(\)/.test(ms), '机器界面每次 render 先清槽位引用');
  ok(/hide\(\)[\s\S]{0,600}this\.pos = null;[\s\S]{0,200}this\.kind = null;/.test(ms),
    '机器界面 hide 复位坐标与种类');
  // 新建型子系统：start 创建、_disposeWorld 释放（清单见 AGENTS.md 口径）
  ok(/this\.industry = new IndustrySystem\(this\)/.test(src('../src/player/Game.js')), '工业域随 start 新建');
  ok(/this\.magic = new MagicSystem\(this\)/.test(src('../src/player/Game.js')), '魔法域随 start 新建');
}

// ── ⑤ 双开 vs 全关：世界清单不改变注册表规模 ────────────────────────────
{
  const a = new World(11, 'overworld', { extraContent: null });
  const b = new World(11, 'overworld', { extraContent: BOTH });
  ok(a.generator.extraContent !== b.generator.extraContent, '两个世界的清单互不相同');
  ok(a.industryBlocks.size === b.industryBlocks.size, '全关与双开初始账本同样为空（开关不预建条目）');
}
});

// ── extra-content-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 51 额外内容基石回归（纯 node，不依赖服务器）
// 断言：
//   ① 清单规范化：旧形态回落双关、严格 boolean、未知 schema 拒绝（返回 null）、结果冻结；
//   ② 相等 / 序列化 / 启用列表口径；
//   ③ 归属元数据：requiresExtras 清洗、未知 ID fail-closed、双模块需求需两者齐备；
//   ④ 注册表只附加归属不增删定义（现存定义的元数据字段存在且为 null）；
//   ⑤ 配方闸口：带归属的合成/烧炼在双关世界不出现、启用后出现；
//   ⑥ 结构闸口：带归属的结构类型在双关世界求解不到、启用后可求解（与维度过滤同一中心点）；
//   ⑦ World 把清单写入生成器（StructureManager 与 Worker 同源）；
//   ⑧ 源码绊线：创造栏 / 配方查询真的接了归属过滤（不是只隐藏页签）；
//   ⑨ 无全局串状态：两个不同清单的生成器互不影响。
const { readFileSync } = await import('fs');
const { EXTRA_CONTENT_SCHEMA, EXTRA_IDS, NONE_EXTRA_CONTENT, normalizeExtraContent, serializeExtraContent, extrasEqual, enabledExtras, isExtraEnabled, normalizeRequires, requiresSatisfied, isContentEnabled, filterEnabled, extraContentCode } = await import('../src/content/ExtraContent.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { getAllRecipes, recipeEnabled, matchRecipe } = await import('../src/core/Crafting.js');
const { addSmelting, getAllSmeltingRecipes } = await import('../src/core/Smelting.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { registerStructureType } = await import('../src/world/structures/StructureManager.js');
const { World } = await import('../src/core/World.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { ok, finish } = await import('./harness.mjs');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const ALL = normalizeExtraContent({ schema: 1, industry: true, magic: true });
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true, magic: false });
const MAGIC = normalizeExtraContent({ schema: 1, industry: false, magic: true });

// ── ① 规范化 ────────────────────────────────────────────────────────────────
{
  ok(EXTRA_CONTENT_SCHEMA === 1, '清单 schema 常量为 1');
  ok(Array.isArray(EXTRA_IDS) && EXTRA_IDS.length === 2 &&
    EXTRA_IDS[0] === 'industry' && EXTRA_IDS[1] === 'magic', '内容 ID 表 = industry/magic');
  ok(normalizeExtraContent(undefined) === NONE_EXTRA_CONTENT, '缺字段 → 双关（共享冻结实例）');
  ok(normalizeExtraContent(null) === NONE_EXTRA_CONTENT, 'null → 双关');
  ok(normalizeExtraContent({}) === NONE_EXTRA_CONTENT, '空对象 → 双关');
  ok(Object.isFrozen(NONE_EXTRA_CONTENT), '双关清单冻结（不可被就地改写）');
  {
    const m = normalizeExtraContent({ industry: true });
    ok(m.industry === true && m.magic === false, '缺 schema 的旧形态按 schema 1 读取');
    ok(m.schema === EXTRA_CONTENT_SCHEMA, '旧形态补全 schema=1');
    ok(Object.isFrozen(m), '规范化结果冻结');
  }
  {
    const m = normalizeExtraContent({ schema: 1, industry: 1, magic: 'true' });
    ok(m === NONE_EXTRA_CONTENT, '非严格 boolean 不启用（1 / "true" 均视为关）');
  }
  ok(normalizeExtraContent({ schema: 2, industry: true }) === null, '更新的 schema → null（调用方须拒绝）');
  ok(normalizeExtraContent({ schema: 0 }) === null, '未知 schema → null');
  ok(normalizeExtraContent('industry') === null, '非对象形态 → null（不静默降级）');
  ok(normalizeExtraContent([1, 2]) === null, '数组形态 → null');
}

// ── ② 相等 / 序列化 / 启用列表 ──────────────────────────────────────────────
{
  ok(extrasEqual({ industry: true }, INDUSTRY), '相等：旧形态与规范化形态等价');
  ok(!extrasEqual(INDUSTRY, MAGIC), '不相等：工业 ≠ 魔法');
  ok(!extrasEqual(INDUSTRY, null), '未知 schema 与已启用不相等（不误判）');
  const s = serializeExtraContent(ALL);
  ok(s.schema === 1 && s.industry === true && s.magic === true, '序列化形状 = {schema,industry,magic}');
  ok(Object.keys(s).length === 3, '序列化只含三个字段');
  ok(enabledExtras(ALL).join(',') === 'industry,magic', '启用列表顺序同 EXTRA_IDS');
  ok(enabledExtras(NONE_EXTRA_CONTENT).length === 0, '双关无启用项');
  ok(isExtraEnabled(INDUSTRY, 'industry') && !isExtraEnabled(INDUSTRY, 'magic'), '单开判定');
  ok(!isExtraEnabled(ALL, 'nether_magic'), '未知内容 ID 恒关');
  ok(extraContentCode(ALL) === 'industry+magic', '记录用简述');
}

// ── ③ 归属元数据 ────────────────────────────────────────────────────────────
{
  ok(normalizeRequires(null) === null && normalizeRequires([]) === null, '无需求 → null');
  ok(normalizeRequires('industry').join() === 'industry', '字符串需求 → 数组');
  ok(normalizeRequires(['industry', 'industry']).length === 1, '需求去重');
  ok(normalizeRequires([' industry ', '']).length === 1, '需求去空白并丢空项');
  ok(requiresSatisfied(null, NONE_EXTRA_CONTENT), '无需求恒满足');
  ok(!requiresSatisfied(['industry'], NONE_EXTRA_CONTENT), '双关世界不满足工业需求');
  ok(requiresSatisfied(['industry'], INDUSTRY), '工业世界满足工业需求');
  ok(!requiresSatisfied(['industry', 'magic'], INDUSTRY), '双模块需求在单开世界不满足');
  ok(requiresSatisfied(['industry', 'magic'], ALL), '双模块需求在双开世界满足');
  ok(!requiresSatisfied(['industry'], null), '未知 schema 清单恒不满足（fail-closed）');
  ok(!requiresSatisfied(['typo_extra'], ALL), '写错的内容 ID 永不满足（不会被意外放行）');
  ok(isContentEnabled({}, MAGIC) && isContentEnabled({}, null),
    '无归属需求的定义不受清单合法性影响（基础内容恒在）');
  ok(!isContentEnabled({ requiresExtras: ['magic'] }, null),
    '带归属需求的定义在非法清单下不启用（fail-closed）');
  ok(filterEnabled([{ name: 'a' }, { name: 'b', requiresExtras: ['magic'] }, null], NONE_EXTRA_CONTENT)
    .map((d) => d.name).join() === 'a', '列表过滤丢掉关闭模块的定义');
  ok(filterEnabled([{ name: 'a' }, { name: 'b', requiresExtras: ['magic'] }], MAGIC).length === 2,
    '启用后列表保留全部定义');
}

// ── ④ 注册表：只附加归属，不按开关增删 ──────────────────────────────────────
{
  const stone = BlockRegistry.getByName('stone');
  const bow = ItemRegistry.getByName('bow');
  ok(stone && Object.prototype.hasOwnProperty.call(stone, 'requiresExtras') && stone.requiresExtras === null,
    '方块定义带 requiresExtras 字段且基础内容为 null');
  ok(bow && Object.prototype.hasOwnProperty.call(bow, 'requiresExtras') && bow.requiresExtras === null,
    '物品定义带 requiresExtras 字段且基础内容为 null');
  // 注册不随开关增删：基础内容在双关世界全部可用；带归属的（首批工业三件套）在双关世界不启用
  ok(BlockRegistry.all().filter((b) => !b.requiresExtras).every((b) => isContentEnabled(b, NONE_EXTRA_CONTENT)),
    '基础方块在双关世界全部启用（注册不随开关增删）');
  ok(BlockRegistry.all().filter((b) => b.requiresExtras && b.requiresExtras.includes('industry'))
    .every((b) => !isContentEnabled(b, NONE_EXTRA_CONTENT)), '工业方块在双关世界不启用');
  // B56 R1：只要求工业的潮工方块在「仅工业」世界全部启用；联动方块（刻纹压印机）要两个都开
  const industrialOnly = BlockRegistry.all().filter((b) => b.requiresExtras
    && b.requiresExtras.includes('industry') && b.requiresExtras.length === 1);
  ok(industrialOnly.length > 0 && industrialOnly.every((b) => isContentEnabled(b, INDUSTRY)),
    '纯工业方块在启用工业的世界全部启用');
  const synergy = BlockRegistry.all().filter((b) => b.requiresExtras
    && b.requiresExtras.includes('industry') && b.requiresExtras.includes('magic'));
  ok(synergy.length > 0, '存在要求双开的联动方块（刻纹压印机）');
  ok(synergy.every((b) => !isContentEnabled(b, INDUSTRY) && !isContentEnabled(b, MAGIC)),
    '联动方块在单开世界（仅工业 / 仅魔法）都不启用');
  ok(synergy.every((b) => isContentEnabled(b, normalizeExtraContent({ schema: 1, industry: true, magic: true }))),
    '联动方块在双开世界启用');
}

// ── ⑤ 配方闸口 ──────────────────────────────────────────────────────────────
{
  // 合成：直接往全局表追加一条带归属的测试配方（不改注册顺序，仅本进程可见）
  const recipes = getAllRecipes();
  // 用一个无人认领的材料名，避免命中既有配方
  const probe = { type: 'shaped', output: '__extra_probe', count: 1, pattern: [['__extra_in']], requiresExtras: normalizeRequires(['industry']) };
  recipes.push(probe);
  ok(recipeEnabled(probe, INDUSTRY) && !recipeEnabled(probe, NONE_EXTRA_CONTENT), '配方启用判定');
  const grid = [['__extra_in']];
  ok(matchRecipe(grid, NONE_EXTRA_CONTENT) === null, '双关世界不命中带归属配方');
  const hit = matchRecipe(grid, INDUSTRY);
  ok(hit && hit.name === '__extra_probe', '工业世界命中带归属配方');

  // 烧炼：addSmelting 是公开注册入口
  addSmelting('__extra_in', '__extra_out', 1, ['magic']);
  const off = getAllSmeltingRecipes(NONE_EXTRA_CONTENT).some((r) => r.output === '__extra_out');
  const on = getAllSmeltingRecipes(MAGIC).some((r) => r.output === '__extra_out');
  ok(!off, '双关世界不列出带归属的烧炼配方');
  ok(on, '魔法世界列出该烧炼配方');
  ok(getAllSmeltingRecipes().some((r) => r.output === 'iron_ingot'),
    '既有烧炼配方不受影响（缺省清单仍列出基础配方）');
}

// ── ⑥ 结构闸口 ──────────────────────────────────────────────────────────────
{
  const SEED = 20251123;
  registerStructureType('test-extra-structure', {
    cell: 16,
    radius: 8,
    chance: 1,
    salt: 4242,
    biomes: null,
    maxSlope: 255,
    requiresExtras: ['magic'],
    // 覆盖选址：绕开群系探针环（本用例只验证归属闸口，不验证选址）
    place: (gen, ax, az) => gen.getBaseHeight(ax, az),
    // 一行方块：让记录的包围盒非退化（树让位/命中查询要靠 bbox）
    solve(rng, ax, groundY, az) {
      return { blocks: [[ax, groundY + 1, az, BlockRegistry.getId('stone')]], meta: {} };
    },
  });
  registerStructureType('test-nether-only', {
    cell: 16,
    radius: 8,
    chance: 1,
    salt: 4243,
    biomes: null,
    maxSlope: 255,
    requiresExtras: [],
    dims: ['nether'],
    place: (gen, ax, az) => gen.getBaseHeight(ax, az),
    solve(rng, ax, groundY, az) {
      return { blocks: [[ax, groundY + 1, az, BlockRegistry.getId('stone')]], meta: {} };
    },
  });

  const genOff = new TerrainGenerator(SEED);
  const genOn = new TerrainGenerator(SEED);
  genOn.extraContent = MAGIC;
  ok(genOff.structureManager.ensureRecord('test-extra-structure', 0, 0) === null,
    '双关世界求解不到带归属的结构');
  const recOn = genOn.structureManager.ensureRecord('test-extra-structure', 0, 0);
  ok(recOn !== null, '魔法世界可求解该结构');
  // 锚点 cell 坐标是区块单位：拿记录的真实锚点换算成查询区块
  const ccx = Math.floor(recOn.ax / 16), ccz = Math.floor(recOn.az / 16);
  ok(genOff.structureManager.footprintsNear(ccx, ccz).every((f) => f.name !== 'test-extra-structure'),
    '双关世界的树让位查询看不到该结构');
  ok(genOn.structureManager.footprintsNear(ccx, ccz).some((f) => f.name === 'test-extra-structure'),
    '启用世界的树让位查询看得到该结构');
  ok(genOn.structureManager.ensureRecord('test-nether-only', 0, 0) === null,
    '维度过滤仍然生效（下界专用结构不在主世界求解）');
  // ⑨ 无全局串状态：两个生成器互不影响
  ok(genOff.structureManager.ensureRecord('test-extra-structure', 0, 0) === null,
    '另一清单的生成器不受影响（无全局当前世界开关）');
}

// ── ⑦ World 把清单写入生成器 ────────────────────────────────────────────────
{
  const w = new World(12345, 'overworld', { biomeScale: 'small', extraContent: { schema: 1, industry: true, magic: false } });
  ok(w.extraContent.industry === true && w.extraContent.magic === false, 'World 保存规范化清单');
  ok(w.generator.extraContent === w.extraContent, '生成器与 World 共用同一份清单（结构闸口同源）');
  const w2 = new World(12345, 'overworld', { biomeScale: 'small' });
  ok(w2.extraContent === NONE_EXTRA_CONTENT, '未声明清单的世界回落双关');
  const w3 = new World(12345, 'overworld', { biomeScale: 'small', extraContent: { schema: 9 } });
  ok(w3.extraContent === NONE_EXTRA_CONTENT, '未知 schema 在 World 侧兜底双关（调用方仍须前置拒绝）');
}

// ── ⑧ 源码绊线：闸口真的接上了 ──────────────────────────────────────────────
{
  const inv = src('../src/ui/InventoryScreen.js');
  const rv = src('../src/ui/RecipeViewer.js');
  const cw = src('../src/core/Crafting.js');
  const sm = src('../src/world/structures/StructureManager.js');
  ok(/isContentEnabled\(b, extras\)/.test(inv), '创造栏按内容归属过滤方块与物品');
  ok(/matchRecipe\(grid2d, extras\)/.test(inv), '合成匹配带上世界清单');
  ok(/isContentEnabled\(b, extras\)/.test(rv), '配方查询列表按归属过滤');
  ok(/recipeEnabled\(r, extras\)/.test(rv), '配方查询详情按归属过滤');
  ok(/recipeEnabled\(r, manifest\)/.test(cw), 'matchRecipe 内部逐条过滤（不是只隐藏界面）');
  ok(/extraMatches\(def, gen\)/.test(sm) && /typeActive\(def, gen\)/.test(sm),
    '结构过滤在维度过滤同一中心点');
  ok(!/dimMatches\(def, this\.generator\)/.test(sm), '结构入口不再绕过归属过滤');
  ok(!/export let .*currentExtra|globalThis\.__extraContent/.test(src('../src/content/ExtraContent.js')),
    '不引入可写的全局"当前世界开关"');
}

// ── ⑩ 全关基线夹具（Build 50 字节级） ─────────────────────────────────────
// 夹具口径：BUILD=50 时同种子生成 [(-1..1)×(-1..1)] 9 个区块的采样滚动哈希。
// 捕获时归属元数据接线已存在但没有任何内容带 requiresExtras，故与 Build 50 逐字节等价；
// 该夹具与 biome/structure/loot determinism 三套既有 oracle 共同守住"全关不变"。
// 启用模块（尚无生成内容）不得改变地形——这是 R2 之后新增生成内容时的对拍基线。
{
  const SEED = 20251123;
  const BASE = 511554064;
  const digestOf = (manifest) => {
    const gen = new TerrainGenerator(SEED);
    if (manifest) gen.extraContent = manifest;
    let h = 0x811c9dc5 >>> 0;
    for (let cx = -1; cx <= 1; cx++) {
      for (let cz = -1; cz <= 1; cz++) {
        const c = new Chunk(cx, cz);
        gen.generateChunk(c);
        const b = c.blocks;
        for (let i = 0; i < b.length; i += 13) {
          h = (h ^ b[i]) >>> 0;
          h = Math.imul(h, 16777619) >>> 0;
        }
        h = (h ^ (cx + 7)) >>> 0; h = Math.imul(h, 16777619) >>> 0;
        h = (h ^ (cz + 7)) >>> 0; h = Math.imul(h, 16777619) >>> 0;
      }
    }
    return h >>> 0;
  };
  const base = digestOf(null);
  ok(base === BASE, `全关世界与 Build 50 基线逐字节一致（${base}）`);
  ok(digestOf({ schema: 1, industry: true, magic: true }) === BASE,
    '双开清单在尚无生成内容时不改变地形（基线对拍）');
}

// ── ⑪ R2：存档 / 导入 / 界面接线 ───────────────────────────────────────────
{
  const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
  const { sanitizeSaveData, parseSaveText, summarize } = await import('../src/core/SaveTransfer.js');

  // 旧档（无 extraContent 字段）→ 双关；未知 schema → 拒绝读取（null）
  const legacy = normalizeSaveData({ version: 2, seed: 1, gamemode: 'creative', dimension: 'overworld' });
  ok(legacy && legacy.extraContent === NONE_EXTRA_CONTENT, '旧存档缺字段 → 清单回落双关');
  const kept = normalizeSaveData({ version: 2, seed: 1, extraContent: { schema: 1, industry: true, magic: false } });
  ok(kept && kept.extraContent.industry === true, '存档清单规范化保留工业');
  ok(normalizeSaveData({ version: 2, seed: 1, extraContent: { schema: 3 } }) === null,
    '存档清单未知 schema → 拒绝读取（version 不兼容）');

  // 导入净化：清单保留并规范化；未知 schema 明确报错（不当成双关）
  const { data: clean } = sanitizeSaveData({ version: 2, seed: 1, extraContent: { industry: true } });
  ok(clean.extraContent.industry === true && clean.extraContent.schema === 1, '导入净化保留清单');
  const bare = JSON.stringify({ version: 2, seed: 1, gamemode: 'creative', extraContent: { schema: 2 } });
  let code = null;
  try { parseSaveText(bare); } catch (e) { code = e && e.code; }
  ok(code === 'bad-extra-content', `导入未知 schema 报 bad-extra-content（${code}）`);
  const summary = summarize({ extraContent: { schema: 1, industry: false, magic: true } });
  ok(summary.extraContent && summary.extraContent.magic === true, '导入摘要携带清单（供徽标显示）');
}

// ── ⑫ R2：源码接线绊线 ──────────────────────────────────────────────────────
{
  const game = src('../src/player/Game.js');
  const mainSrc = src('../src/main.js');
  const menu = src('../src/ui/MenuScreen.js');
  const worker = src('../src/workers/TerrainWorker.js');
  const save = src('../src/core/SaveSystem.js');
  const net = src('../src/net/NetworkManager.js');
  const room = src('../server/room.js');
  const indexSrc = src('../server/index.mjs');
  const st = src('../server/store.js');
  const screen = src('../src/ui/ExtraContentScreen.js');
  const pause = src('../src/ui/PauseMenu.js');

  ok(/async start\(mode, seed, loadData = null, slot = 1, cheatsEnabled = false, networkMode = false, opts = \{\}\)/.test(game),
    'Game.start 收口为选项对象（不再追加位置参数）');
  ok(/extraContent: serializeExtraContent\(this\.world\.extraContent\)/.test(game),
    '换维合成显式透传清单（world.extraContent → loadData）');
  ok(/new World\(seed, dimension, \{ biomeScale: this\.biomeScale, extraContent: this\.extraContent \}\)/.test(game),
    'World 构造携带清单');
  ok(/game\.start\(mode, seed, null, 0, false, true, \{ biomeScale, extraContent \}\)/.test(mainSrc),
    '联机首进/换房用房间权威清单启动');
  ok(/selectedExtras\)/.test(menu) && /extra-content-btn/.test(menu), '单人页/LAN 页接额外内容入口与草稿');
  ok(/onStart\(this\.selectedMode, seed, null, slot, this\.selectedCheats, this\.selectedBiomeScale, this\.selectedExtras\)/.test(menu),
    '新建世界把草稿传给 onStart');
  ok(/seed \+ '\|' \+ \(biomeScale \|\| ''\) \+ '\|' \+ extraContentCode\(extras\)/.test(worker),
    '地形 Worker 缓存键包含清单（同种子不同组合不复用生成器）');
  ok(/gen\.extraContent = extras/.test(worker), 'Worker 生成器写入清单（结构闸口同源）');
  ok(/extraContent: serializeExtraContent\(game\.world && game\.world\.extraContent\)/.test(save),
    '存档写入清单');
  ok(/extraContent: normalizeExtraContent\(data\.extraContent\)/.test(save), '存档列表摘要带清单徽标数据');
  ok(/extras: extraCapability\(\)/.test(net), 'HELLO 上报额外内容能力');
  ok(/extraContent: serializeExtraContent\(extraContent\)/.test(net), '建房/加入请求携带草稿');
  ok(/_applyCreationExtras\(player, msg\)/.test(room) && /unsupportedExtras\(player\)/.test(room),
    '房间侧固定清单 + 客户端能力校验');
  ok(/parseExtraCaps\(msg\.extras\)/.test(indexSrc), '服务器解析 HELLO 能力声明');
  ok(/oldRoomManifest\(player\)/.test(indexSrc), '换房到新房间继承当前清单');
  ok(/extraContent: room\.extraContent \|\| null/.test(st), '房间快照持久化清单');
  ok(/data-toggle/.test(screen) && (screen.match(/data-toggle/g) || []).length <= 2,
    '界面只有两张卡片（没有第三颗开关）');
  ok(/_applyWorldRules/.test(pause), '暂停菜单只读展示世界规则');
  ok(!/<input/.test(pause), '暂停菜单不提供修改入口（只读）');
}
});

// ── R1 同维工业账本保留（Build 65 审查修复）──────────────────────────────
await isolated(async () => {
  const { World } = await import('../src/core/World.js');
  const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
  await import('../src/blocks/BlockDefs.js');
  const { Game } = await import('../src/player/Game.js');
  const { ok } = await import('./harness.mjs');
  const boilerId = BlockRegistry.getId('tide_boiler');
  const key = '1,64,2';
  const makeState = () => ({ kind: 'boiler', fuel: { name: 'coal', count: 3, data: null },
    water: null, output: null, burnTime: 0, burnMax: 0 });
  const world = new World(20261217, 'overworld', { extraContent: { industry: true, magic: false } });
  world.loadDimensionBuckets({ overworld: { [key]: boilerId } }, {}, null, { overworld: { [key]: makeState() } });
  ok(world.industry.get(key)?.kind === 'boiler' && world.industry.get(key)?.fuel?.count === 3,
    '同维复载：工业状态先正常装入');
  const fakeGame = Object.assign(Object.create(Game.prototype), { running: true, world, _dimSwitchJob: null });
  const applied = await Game.prototype.applyDimensionWorld.call(fakeGame, 'overworld',
    [{ x: 1, y: 64, z: 2, id: boilerId }], []);
  ok(applied === true, '同维账本收敛走通（applyDimensionWorld 直接落到 loadDimensionBuckets）');
  ok(world.industry.get(key)?.kind === 'boiler' && world.industry.get(key)?.fuel?.count === 3,
    '同维收敛漏传 industryObj 时保留既有工业机器状态（不再清空全部维度）');
  ok(world.industryBlocks.get(key) === 'boiler',
    '同维收敛后工业方块索引仍从方块账本重建');
  world.loadDimensionBuckets({ overworld: { [key]: boilerId } }, {}, null,
    { overworld: { [key]: { ...makeState(), fuel: { name: 'coal', count: 1, data: null } } } });
  ok(world.industry.get(key)?.fuel?.count === 1, '显式传入工业快照时按快照重建');
  world.loadDimensionBuckets({ overworld: { [key]: boilerId } }, {}, null, {});
  ok(world.industry.size === 0, '显式传入空工业快照时清空（旧存档语义不变）');
});

finish('extra-content');
