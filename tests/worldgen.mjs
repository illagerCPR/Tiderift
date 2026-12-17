// worldgen.mjs -- 世界生成 / 结构 / 维度内容 / 村庄与古迹回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── loot-determinism ────────────────────────────────────────────────────────
await isolated(async () => {
// T5 战利品/交易表确定性回归（node 直跑，无需服务器）
// 断言：
//   ① chestLoot 同 (seed,表,坐标) 双次生成逐字节一致，27 槽、内容非空
//   ② villagerTrades 同 tradeSeed 双次一致、结构合法（6 条、数量≥1、物品存在）
//   ③ 村庄/要塞 solve 产出的 meta.chests：坐标处确有 chest 方块、表名合法
//   ④ 两端独立求解同一区域 → StructureManager.chests 注册表完全一致（联机打开箱子内容一致的根基）
// 用法：node tests/worldgen.mjs（CI 经 server/tests/run-all-tests.sh 调用）
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { chestLoot, villagerTrades } = await import('../src/world/loot.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { pass, fail, finish, configure } = await import('./harness.mjs');

const SEED = 20250903;
const CHEST_ID = BlockRegistry.getId('chest');
const TABLE_NAMES = new Set([
  'village_house', 'village_big', 'stronghold_hub', 'stronghold_library', 'stronghold_storage',
]);

function nameExists(name) {
  return !!(ItemRegistry.getByName(name) || BlockRegistry.getByName(name));
}

// ── ① chestLoot 确定性 ────────────────────────────────────────────────
for (const table of TABLE_NAMES) {
  const a = chestLoot(SEED, table, 123, 70, -456);
  const b = chestLoot(SEED, table, 123, 70, -456);
  if (JSON.stringify(a) !== JSON.stringify(b)) fail(`chestLoot(${table}) 双次生成不一致`);
  if (a.length !== 27) fail(`chestLoot(${table}) 槽数错误: ${a.length}`);
  const filled = a.filter(Boolean);
  if (filled.length < 4) fail(`chestLoot(${table}) 内容过少: ${filled.length} 组`);
  for (const s of filled) {
    if (!nameExists(s.name)) fail(`chestLoot(${table}) 含未知物品: ${s.name}`);
    if (!(s.count >= 1 && s.count <= 64)) fail(`chestLoot(${table}) 数量非法: ${s.name}×${s.count}`);
  }
}
const c1 = chestLoot(SEED, 'stronghold_storage', 100, 20, 100);
const c2 = chestLoot(SEED, 'stronghold_storage', 101, 20, 100);
if (JSON.stringify(c1) === JSON.stringify(c2)) fail('相邻坐标战利品完全相同（坐标未参与种子）');
pass('① chestLoot: 5 张表确定性一致、27 槽、物品/数量合法、相邻坐标去相关');

// ── ② villagerTrades 确定性与结构 ─────────────────────────────────────
{
  const t1 = villagerTrades(SEED, 424242);
  const t2 = villagerTrades(SEED, 424242);
  if (JSON.stringify(t1) !== JSON.stringify(t2)) fail('villagerTrades 双次生成不一致');
  if (t1.length !== 6) fail(`交易条数错误: ${t1.length}`);
  for (const tr of t1) {
    for (const side of [tr.give, tr.get]) {
      if (!nameExists(side.name)) fail(`交易含未知物品: ${side.name}`);
      if (!(side.count >= 1 && side.count <= 64)) fail(`交易数量非法: ${side.name}×${side.count}`);
    }
  }
  const diverge = new Set();
  for (let i = 0; i < 24; i++) diverge.add(JSON.stringify(villagerTrades(SEED, 1000 + i)));
  if (diverge.size < 20) fail(`24 个 tradeSeed 只产生 ${diverge.size} 种交易表（去相关性不足）`);
  pass(`② villagerTrades: 确定性一致、6 条合法、24 seed 产生 ${diverge.size} 种表`);
}

// ── ③/④ 结构箱子注册：坐标=chest 方块、表名合法、两端一致 ────────────
function scanStructures() {
  const gen = new TerrainGenerator(SEED);
  const sm = gen.structureManager;
  const found = [];
  // 村庄：cell=20；要塞：cell=48（环带点落进才放置，取全部记录）
  for (let ccx = -3; ccx <= 3; ccx++) {
    for (let ccz = -3; ccz <= 3; ccz++) {
      const v = sm.ensureRecord('village', ccx, ccz);
      if (v) found.push(v);
      const s = sm.ensureRecord('stronghold', ccx, ccz);
      if (s) found.push(s);
    }
  }
  return { gen, sm, found };
}

const r1 = scanStructures();
const r2 = scanStructures();
if (r1.found.length === 0) fail('扫描区未找到任何村庄/要塞记录（选址异常）');
let chestCount = 0;
for (const rec of r1.found) {
  const chestSet = new Set(rec.blocks.filter(b => b[3] === CHEST_ID).map(b => b[0] + ',' + b[1] + ',' + b[2]));
  const declared = rec.meta.chests || [];
  if (chestSet.size !== declared.length) {
    fail(`${rec.name}@(${rec.ax},${rec.az}) chest 方块 ${chestSet.size} 个但 meta.chests 声明 ${declared.length} 个`);
  }
  for (const [x, y, z, table] of declared) {
    if (!TABLE_NAMES.has(table)) fail(`${rec.name} 箱子表名非法: ${table}`);
    if (!chestSet.has(x + ',' + y + ',' + z)) fail(`${rec.name} meta.chests 坐标 (${x},${y},${z}) 无 chest 方块`);
    chestCount++;
  }
}
const keys1 = [...r1.sm.chests.keys()].sort().join('|');
const keys2 = [...r2.sm.chests.keys()].sort().join('|');
const vals1 = [...r1.sm.chests.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(e => e.join('=')).join('|');
const vals2 = [...r2.sm.chests.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(e => e.join('=')).join('|');
if (keys1 !== keys2 || vals1 !== vals2) fail('两端独立求解的 chests 注册表不一致');
if (r1.sm.chests.size !== chestCount) fail(`注册表 ${r1.sm.chests.size} 项 ≠ 声明总数 ${chestCount}`);
pass(`③④ 结构箱子: ${r1.found.length} 个结构、${chestCount} 个箱子坐标/表名/方块三向一致，两端注册表逐项一致`);

// ── ⑤ W2:建筑归属查询与要塞环带点 ─────────────────────────────────────
{
  const sm = r1.sm;
  const village = r1.found.find(v => v.name === 'village');
  if (village) {
    const at = sm.structureNameAt(village.ax, village.az);
    const expect = village.meta.variant === 'desert' ? '沙漠村庄' : '村庄';
    if (at !== expect) fail(`structureNameAt(村庄锚点) = ${at}，期望 ${expect}`);
  }
  if (sm.structureNameAt(999999, -999999) !== null) fail('荒野坐标应返回 null');
  const { ringPoints } = await import('../src/world/structures/stronghold.js');
  const pts = ringPoints(SEED);
  if (pts.length !== 3) fail(`环带点数 ${pts.length} ≠ 3`);
  // 环带点必须与 stronghold 记录锚点一致（同一公式，勿漂移）
  const strongholds = r1.found.filter(v => v.name === 'stronghold');
  for (const rec of strongholds) {
    const hit = pts.some(p => Math.abs(p.x - rec.ax) <= 8 && Math.abs(p.z - rec.az) <= 8);
    if (!hit) fail(`要塞锚点 (${rec.ax},${rec.az}) 不在 ringPoints 内（公式漂移）`);
  }
  pass(`⑤ 建筑归属: structureNameAt 正确、ringPoints 3 点与 ${strongholds.length} 座要塞锚点一致`);
}
});

// ── cave-determinism ────────────────────────────────────────────────────────
await isolated(async () => {
// W3 自然洞穴生成回归（node 直跑，无需服务器）
// 断言：
//   ① 确定性：同 seed 双次生成含洞穴的区块字节一致（复用 regionDigest 思路）
//   ② 洞穴存在且密度合理（地下空腔占比 2%-12%）
//   ③ 保护规则：y<4 无空腔（基岩层）；水面列水下 5 格壳无直通空腔（防湖海倒灌）
//   ④ 性能：含洞穴雕刻的单区块生成在预算内
// 用法：node tests/worldgen.mjs（CI 经 server/tests/run-all-tests.sh 调用）
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { SEA_LEVEL } = await import('../src/core/Chunk.js');
await import('../src/blocks/BlockDefs.js');
const { pass, fail, finish, configure } = await import('./harness.mjs');

const SEED = 20250903;
const R = 6; // 13×13 区块
const LAVA = BlockRegistry.getId('lava');

function digest(chunks) {
  let h1 = 0x811c9dc5, h2 = 0x01000193, total = 0;
  for (const k of [...chunks.keys()].sort()) {
    const b = chunks.get(k).blocks;
    total += b.length;
    for (let i = 0; i < b.length; i += 7) {
      h1 = Math.imul(h1 ^ b[i], 16777619) >>> 0;
      h2 = Math.imul(h2 ^ b[i], 2246822519) >>> 0;
    }
  }
  return { total, h1, h2 };
}

function genRegion() {
  const gen = new TerrainGenerator(SEED);
  const chunks = new Map();
  for (let cx = -R; cx <= R; cx++)
    for (let cz = -R; cz <= R; cz++) {
      const c = new Chunk(cx, cz);
      gen.generateChunk(c);
      chunks.set(cx + ',' + cz, c);
    }
  return { gen, chunks };
}

// ── ① 确定性 ──────────────────────────────────────────────────────────
const t0 = performance.now();
const a = genRegion();
const tGen = performance.now() - t0;
const b = genRegion();
const da = digest(a.chunks), db = digest(b.chunks);
if (da.total !== db.total || da.h1 !== db.h1 || da.h2 !== db.h2) {
  fail(`含洞穴双次生成不一致: ${JSON.stringify(da)} vs ${JSON.stringify(db)}`);
}
pass(`① 确定性: ${da.total} 字节两次一致（含洞穴雕刻）`);

// ── ②③④ 密度 / 保护 / 性能 ───────────────────────────────────────────
let cave = 0, solid = 0, mouthCols = 0, cols = 0, deepAir = 0;
for (const [key, c] of a.chunks) {
  const [cx, cz] = key.split(',').map(Number);
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      cols++;
      const wx = cx * 16 + x, wz = cz * 16 + z;
      const h = a.gen.getBaseHeight(wx, wz);
      for (let y = 4; y < h; y++) {
        const blk = c.get(x, y, z);
        if (blk === 0 || blk === LAVA) cave++;
        else solid++;
      }
      if (c.get(x, h - 1, z) === 0 || c.get(x, h - 1, z) === LAVA) mouthCols++;
      // 基岩保护层
      for (let y = 0; y < 4; y++) {
        if (c.get(x, y, z) === 0) deepAir++;
      }
      // 水面列保护壳：水下 [h-5, h-1] 不允许空气（挖穿即倒灌）
      if (h < SEA_LEVEL) {
        for (let y = Math.max(4, h - 5); y < h; y++) {
          const blk = c.get(x, y, z);
          if (blk === 0) fail(`水面列 (${wx},${y},${wz}) 地下水壳被挖穿`);
          if (blk === LAVA && y > h - 3) fail(`水面列 (${wx},${y},${wz}) 近水岩浆`);
        }
      }
    }
  }
}
const ratio = cave / (cave + solid);
if (ratio < 0.02 || ratio > 0.12) fail(`洞穴密度异常: ${(ratio * 100).toFixed(1)}%（期望 2%-12%）`);
if (mouthCols / cols > 0.06) fail(`露头率过高: ${(mouthCols / cols * 100).toFixed(2)}%`);
if (deepAir > 0) fail(`基岩保护层出现 ${deepAir} 个空气格`);
const perChunkMs = tGen / ((2 * R + 1) ** 2);
if (perChunkMs > 25) fail(`单区块生成 ${perChunkMs.toFixed(1)}ms 超预算`);
pass(`② 密度: 空腔占比 ${(ratio * 100).toFixed(1)}%，露头 ${(mouthCols / cols * 100).toFixed(2)}% 列`);
pass('③ 保护: 基岩层完整、水面列 5 格壳无破口');
pass(`④ 性能: 单区块平均 ${perChunkMs.toFixed(1)}ms（含洞穴场采样与雕刻）`);
});

// ── biome-determinism ────────────────────────────────────────────────────────
await isolated(async () => {
// 主世界群系生成确定性回归（node 直跑，无需服务器）
// 断言：
//   ① 同 seed 双次 getBiome/getBaseHeight 完全一致（纯函数根基）
//   ② 顺序无关（乱序抽样与顺序扫描同值）
//   ③ 群系在场性：B1 七群系全部出现且占比在合理区间
//   ④ 高山海拔锚点：存在 >100 的峰顶列；高山均高显著高于平原
//   ⑤ 相邻列连续性：非高山区域高度不突变（山脉陡峭属预期，单独放宽）
//   ⑥ 扫描耗时预算
// 用法：node tests/worldgen.mjs（CI 经 server/tests/run-all-tests.sh 调用）
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Biomes, BiomeConfig, BiomeNames } = await import('../src/world/biomes.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { pass, fail, finish, configure } = await import('./harness.mjs');

const SEEDS = [42, 20250903, 777];
const SCAN = 512; // 每 seed 扫 512×512 列
const STEP = 2;   // 采样步长（覆盖 256×256 有效格，足够统计）

// ① 同 seed 双次一致 + ③ 群系占比统计
const COUNTS = {}; // biome -> count
const PEAKS = { maxMountainH: 0, mountainHSum: 0, mountainN: 0, plainsHSum: 0, plainsN: 0 };
const SWAMP_STATS = { n: 0, pond: 0 };
const t0 = Date.now();
for (const seed of SEEDS) {
  const g1 = new TerrainGenerator(seed);
  const g2 = new TerrainGenerator(seed);
  for (let x = 0; x < SCAN; x += STEP) {
    for (let z = 0; z < SCAN; z += STEP) {
      const b1 = g1.getBiome(x, z);
      const b2 = g2.getBiome(x, z);
      if (b1 !== b2) fail(`seed=${seed} (${x},${z}) 群系双次不一致 ${b1}!=${b2}`);
      const h1 = g1.getBaseHeight(x, z);
      const h2 = g2.getBaseHeight(x, z);
      if (h1 !== h2) fail(`seed=${seed} (${x},${z}) 高度双次不一致 ${h1}!=${h2}`);
      COUNTS[b1] = (COUNTS[b1] || 0) + 1;
      const h = g1.getBaseHeight(x, z);
      if (b1 === Biomes.MOUNTAINS) {
        PEAKS.mountainN++;
        PEAKS.mountainHSum += h;
        if (h > PEAKS.maxMountainH) PEAKS.maxMountainH = h;
      } else if (b1 === Biomes.PLAINS) {
        PEAKS.plainsN++;
        PEAKS.plainsHSum += h;
      } else if (b1 === Biomes.SWAMP) {
        SWAMP_STATS.n++;
        if (h < 64) SWAMP_STATS.pond++; // 水洼列
      }
    }
  }
}
const elapsed = Date.now() - t0;

// ② 顺序无关：乱序抽样与顺序扫描同值
{
  const g = new TerrainGenerator(42);
  const pts = [];
  for (let i = 0; i < 500; i++) pts.push([(i * 977) % 5000, (i * 2357) % 5000]);
  for (const [x, z] of pts) {
    const b = g.getBiome(x, z);
    const h = g.getBaseHeight(x, z);
    if (b !== g.getBiome(x, z) || h !== g.getBaseHeight(x, z)) {
      fail(`顺序无关破坏 (${x},${z})`);
    }
  }
  pass('顺序无关：500 乱序点重复求值一致');
}

// ③ 群系在场性 + 占比区间（三 seed 合并）
const total = Object.values(COUNTS).reduce((a, b) => a + b, 0);
const pct = (b) => ((COUNTS[b] || 0) / total) * 100;
const EXPECT = [
  [Biomes.PLAINS, 10, 70],
  [Biomes.RIVER, 0.05, 15], // 河道为细线状，占比天然低（基线 ~0.3%，STEP 采样进一步稀释）
  [Biomes.MOUNTAINS, 2, 25],
  [Biomes.BIRCH_FOREST, 3, 30],
  [Biomes.TAIGA, 0.5, 20],
  [Biomes.DESERT, 1, 25],
  [Biomes.SNOWY_TAIGA, 0.5, 25],
  [Biomes.SWAMP, 2, 20],
  [Biomes.SUNFLOWER_PLAINS, 0.3, 8],
  [Biomes.MUSHROOM_FIELDS, 0.3, 8],
];
for (const [b, lo, hi] of EXPECT) {
  const p = pct(b);
  if (!COUNTS[b]) fail(`群系 ${BiomeConfig[b].name} 未出现`);
  if (p < lo || p > hi) fail(`群系 ${BiomeConfig[b].name} 占比 ${p.toFixed(1)}% 超出 [${lo},${hi}]%`);
  pass(`群系 ${BiomeConfig[b].name} 在场，占比 ${p.toFixed(1)}%`);
}

// ③b 沼泽水洼率（零散水塘是沼泽辨识核心；过低=无水塘，过高=成湖）
{
  const rate = SWAMP_STATS.pond / Math.max(1, SWAMP_STATS.n) * 100;
  if (rate < 5 || rate > 60) fail(`沼泽水洼率 ${rate.toFixed(1)}% 超出 [5,60]%`);
  pass(`沼泽水洼率 ${rate.toFixed(1)}%（${SWAMP_STATS.pond}/${SWAMP_STATS.n} 列）`);
}

// ③c 沼泽区块生成健全性：水洼底=粘土、水面有睡莲、群系命名表完备
{
  const g = new TerrainGenerator('42');
  let lilyCount = 0, clayCount = 0, blocksScanned = 0, chunksMade = 0;
  for (let cx = -8; cx <= 8 && chunksMade < 12; cx++) {
    for (let cz = -8; cz <= 8 && chunksMade < 12; cz++) {
      // 区块中心是沼泽才生成（ Swamp 区块抽样）
      const wx = cx * 16 + 8, wz = cz * 16 + 8;
      if (g.getBiome(wx, wz) !== Biomes.SWAMP) continue;
      const chunk = new Chunk(cx, cz);
      g.generateChunk(chunk);
      chunksMade++;
      for (let i = 0; i < chunk.blocks.length; i++) {
        const id = chunk.blocks[i];
        if (!id) continue;
        const name = BlockRegistry.getById(id)?.name;
        if (name === 'lily_pad') {
          lilyCount++;
          const y = Math.floor(i / (16 * 16)); // blocks 索引 = (x*16+z)*256+y 布局按 Chunk.set 实现取 y
          if (y !== 64) fail(`睡莲位于 y=${y}，应为顶层水格 64`);
        }
        else if (name === 'clay') clayCount++;
        blocksScanned++;
      }
    }
  }
  if (clayCount === 0) fail('沼泽区块未生成粘土水底');
  pass(`沼泽区块粘土水底在场（${clayCount} 格 / ${chunksMade} 区块）`);
  if (lilyCount === 0) fail('沼泽区块未生成睡莲');
  pass(`睡莲在场（${lilyCount} 格 / ${chunksMade} 区块，扫 ${blocksScanned} 非空方块）`);
  if (!BiomeNames[Biomes.SWAMP]) fail('SWAMP 缺少中文名');
  pass(`群系名表完备（${BiomeNames[Biomes.SWAMP]}）`);
}

// ③d B3 区块生成健全性：菌丝体地表 + 巨型蘑菇 + 向日葵花海
{
  const g = new TerrainGenerator('42');
  const findChunks = (biome, limit) => {
    const out = [];
    for (let cx = -10; cx <= 10 && out.length < limit; cx++) {
      for (let cz = -10; cz <= 10 && out.length < limit; cz++) {
        if (g.getBiome(cx * 16 + 8, cz * 16 + 8) === biome) out.push([cx, cz]);
      }
    }
    return out;
  };
  const scan = (chunks) => {
    const names = {};
    for (const [cx, cz] of chunks) {
      const chunk = new Chunk(cx, cz);
      g.generateChunk(chunk);
      for (const id of chunk.blocks) {
        if (!id) continue;
        const n = BlockRegistry.getById(id)?.name;
        if (n) names[n] = (names[n] || 0) + 1;
      }
    }
    return names;
  };
  const mush = scan(findChunks(Biomes.MUSHROOM_FIELDS, 8));
  if (!mush['mycelium']) fail('蘑菇岛区块未生成菌丝体地表');
  if (!mush['mushroom_stem'] || !mush['mushroom_cap_red'] && !mush['mushroom_cap_brown']) fail('蘑菇岛区块未生成巨型蘑菇');
  pass(`蘑菇岛健全：菌丝体 ${mush['mycelium']}、菌柄 ${mush['mushroom_stem']}、红盖 ${mush['mushroom_cap_red'] || 0}、棕盖 ${mush['mushroom_cap_brown'] || 0}、小蘑菇 ${(mush['red_mushroom'] || 0) + (mush['brown_mushroom'] || 0)}`);
  const sf = scan(findChunks(Biomes.SUNFLOWER_PLAINS, 6));
  if (!sf['sunflower']) fail('向日葵平原区块未生成向日葵');
  pass(`向日葵平原健全：向日葵 ${sf['sunflower']} 格`);
}

// ④ 高山海拔锚点
const mountainAvg = PEAKS.mountainHSum / PEAKS.mountainN;
const plainsAvg = PEAKS.plainsHSum / Math.max(1, PEAKS.plainsN);
if (PEAKS.maxMountainH <= 100) fail(`高山峰顶最高 ${PEAKS.maxMountainH}，未超过 100`);
pass(`高山峰顶最高 ${PEAKS.maxMountainH}`);
if (mountainAvg < plainsAvg + 15) fail(`高山均高 ${mountainAvg.toFixed(1)} 未显著高于平原 ${plainsAvg.toFixed(1)}`);
pass(`高山均高 ${mountainAvg.toFixed(1)} > 平原均高 ${plainsAvg.toFixed(1)} + 15`);

// ⑤ 相邻列连续性（非高山：|dh|≤12；高山对允许陡峭，≤30）
{
  const g = new TerrainGenerator(42);
  let worstNormal = 0, worstMountain = 0;
  for (let i = 0; i < 4000; i++) {
    const x = (i * 7919) % 4000, z = (i * 104729) % 4000;
    const hA = g.getBaseHeight(x, z);
    const hB = g.getBaseHeight(x + 1, z);
    const dh = Math.abs(hA - hB);
    const mountain = g.getBiome(x, z) === Biomes.MOUNTAINS || g.getBiome(x + 1, z) === Biomes.MOUNTAINS;
    if (mountain) { if (dh > worstMountain) worstMountain = dh; }
    else if (dh > worstNormal) worstNormal = dh;
  }
  if (worstNormal > 12) fail(`非高山相邻列最大高差 ${worstNormal} > 12`);
  if (worstMountain > 30) fail(`高山相邻列最大高差 ${worstMountain} > 30`);
  pass(`相邻列连续性：非高山最大高差 ${worstNormal}，高山 ${worstMountain}（陡峭属预期）`);
}

// ⑥ 耗时预算
if (elapsed > 30000) fail(`三 seed × ${SCAN}² 扫描耗时 ${elapsed}ms 超预算`);
pass(`三 seed × ${SCAN}² 扫描耗时 ${elapsed}ms`);
});

// ── biome-scale-determinism ────────────────────────────────────────────────────────
await isolated(async () => {
// 生物群系规模档位回归（node 直跑，无需服务器）// 断言四条不变量：
//   ① 同 seed 同档位双次 getBiome → 完全一致（确定性根基）
//   ② small 档位与无参构造 → getBiome 逐采样一致 + 区块字节一致（旧世界零变化锚点）
//   ③ 群系斑块尺寸随档位单调放大（相邻 16 格同群系占比 small < medium < large < huge）
//   ④ 采样与单区块生成耗时在预算内（频率缩放不引入可感知开销）
// 用法：node tests/worldgen.mjs（CI 经 server/tests/run-all-tests.sh 调用）
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { BIOME_SCALES, DEFAULT_BIOME_SCALE, safeBiomeScale } = await import('../src/world/biomes.js');
await import('../src/blocks/BlockDefs.js');
const { check, finish } = await import('./harness.mjs');

const SEED = 42;
const SAMPLE_STEP_X = 7, SAMPLE_STEP_Z = 11, SAMPLE_RANGE = 2000;

// 采样网格：固定步长覆盖 ±2000（覆盖群系特征周期的多倍，避免小窗口假阴性）
function sampleBiomes(gen) {
  const out = [];
  for (let x = -SAMPLE_RANGE; x < SAMPLE_RANGE; x += SAMPLE_STEP_X)
    for (let z = -SAMPLE_RANGE; z < SAMPLE_RANGE; z += SAMPLE_STEP_Z)
      out.push(gen.getBiome(x, z));
  return out;
}

// 区块字节摘要（双滚动哈希，步长 7 采样）
function chunkDigest(gen, cx, cz) {
  const c = new Chunk(cx, cz);
  gen.generateChunk(c);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const b = c.blocks;
  for (let i = 0; i < b.length; i += 7) {
    h1 = (h1 ^ b[i]) * 16777619 >>> 0;
    h2 = (h2 + b[i] * (i + 1)) >>> 0;
  }
  return `${h1},${h2}`;
}

console.log('=== biome-scale-determinism ===');

// ① 同 seed 同档位双次一致
{
  const a = sampleBiomes(new TerrainGenerator(SEED, 'large'));
  const b = sampleBiomes(new TerrainGenerator(SEED, 'large'));
  check('① 同档位双次 getBiome 一致', a.length === b.length && a.every((v, i) => v === b[i]),
    `${a.length} 采样点`);
}

// ② small 与无参构造一致（旧世界不变锚点）——getBiome 与区块字节双验证
{
  const g0 = new TerrainGenerator(SEED);
  const g1 = new TerrainGenerator(SEED, 'small');
  const b0 = sampleBiomes(g0), b1 = sampleBiomes(g1);
  const same = b0.length === b1.length && b0.every((v, i) => v === b1[i]);
  check('②a small 与无参构造 getBiome 一致', same, `${b0.length} 采样点`);
  const d0 = chunkDigest(g0, 3, -5), d1 = chunkDigest(g1, 3, -5);
  check('②b small 与无参构造区块字节一致', d0 === d1, `chunk(3,-5) digest=${d0}`);
}

// ③ 斑块尺寸单调放大：相邻 16 格同群系占比（步长抽稀控制耗时，2 seeds 取均值）
{
  function continuity(scale, seed) {
    const g = new TerrainGenerator(seed, scale);
    let same = 0, n = 0;
    for (let x = 0; x < 3000; x += 3)
      for (let z = 0; z < 3000; z += 16) {
        if (g.getBiome(x, z) === g.getBiome(x + 16, z)) same++;
        n++;
      }
    return same / n;
  }
  const scales = Object.keys(BIOME_SCALES);
  const avg = {};
  for (const s of scales) avg[s] = (continuity(s, 7) + continuity(s, 2027)) / 2;
  const mono = avg.small < avg.medium && avg.medium < avg.large && avg.large < avg.huge;
  check('③ 群系连通占比单调放大', mono,
    scales.map(s => `${BIOME_SCALES[s].label}=${avg[s].toFixed(3)}`).join(' '));
  // small（现状）应明显低于 huge：档位间要有可感知差异，不是装饰性参数
  check('③b huge 与 small 差异可感知', avg.huge - avg.small > 0.1,
    `Δ=${(avg.huge - avg.small).toFixed(3)}（阈值 0.1）`);
}

// ④ 档位清洗 + 耗时预算
{
  check('④a safeBiomeScale 非法值回落 small',
    safeBiomeScale('xxx') === DEFAULT_BIOME_SCALE && safeBiomeScale(undefined) === DEFAULT_BIOME_SCALE
      && safeBiomeScale('HUGE') === DEFAULT_BIOME_SCALE && safeBiomeScale('huge') === 'huge');
  const t0 = performance.now();
  sampleBiomes(new TerrainGenerator(SEED, 'huge'));
  const ms = performance.now() - t0;
  check('④b 采样耗时预算', ms < 3000, `${ms.toFixed(0)}ms / ${sampleBiomes(new TerrainGenerator(SEED, 'huge')).length} 点（阈值 3000ms）`);
}
});

// ── dimension-determinism ────────────────────────────────────────────────────────
await isolated(async () => {
// 维度地形生成确定性回归（node 直跑，无需服务器）
// 对注册表中每个已实现维度断言：
//   ① 同 seed 双次生成 → 区块字节完全一致
//   ② 区块生成顺序无关（正向 vs 逆序）→ 字节一致
//   ③ 孤立生成 vs 区域生成 → 字节一致（生成必须是纯函数，不得读邻居状态）
//   ④ 出生点确定性 + 落点安全（2 格空气 + 实心地板，重新生成区块验证）
//   ⑤ 内容健全性：指定特征方块必须出现（下界：netherrack/lava/bedrock）
//   ⑥ 单区块生成耗时预算
// 用法：node tests/worldgen.mjs（CI 经 server/tests/run-all-tests.sh 调用）
const { Chunk, CHUNK_HEIGHT } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { DIMENSIONS } = await import('../src/core/dimensions.js');
await import('../src/blocks/BlockDefs.js');
const { fail, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];
const REGION = 3; // 区块范围 [-3,3]，7×7
// 每维度必须出现的特征方块（生成管线/装饰遍健全性）
const EXPECT_BLOCKS = {
  nether: ['netherrack', 'lava', 'bedrock', 'glowstone'],
  end: ['end_stone', 'obsidian', 'bedrock', 'end_crystal'], // 柱顶=基岩底座+末影水晶（M2 起替代荧石）
  aether: ['grass_block', 'dirt', 'stone'],
};

function chunkDigest(c) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const b = c.blocks;
  for (let i = 0; i < b.length; i += 7) {
    h1 = Math.imul(h1 ^ b[i], 16777619) >>> 0;
    h2 = Math.imul(h2 ^ b[i], 2246822519) >>> 0;
  }
  return { h1, h2 };
}

function genRegion(dimId, seed, order = 'forward') {
  const gen = DIMENSIONS[dimId].createGenerator(seed);
  const coords = [];
  for (let cx = -REGION; cx <= REGION; cx++)
    for (let cz = -REGION; cz <= REGION; cz++)
      coords.push([cx, cz]);
  if (order === 'reverse') coords.reverse();
  const chunks = new Map();
  for (const [cx, cz] of coords) {
    const c = new Chunk(cx, cz);
    gen.generateChunk(c);
    chunks.set(cx + ',' + cz, c);
  }
  return { gen, chunks };
}

function regionDigest(chunks) {
  let h1 = 0x811c9dc5, h2 = 0x01000193, total = 0;
  const keys = [...chunks.keys()].sort();
  for (const k of keys) {
    const b = chunks.get(k).blocks;
    total += b.length;
    for (let i = 0; i < b.length; i += 7) {
      h1 = Math.imul(h1 ^ b[i], 16777619) >>> 0;
      h2 = Math.imul(h2 ^ b[i], 2246822519) >>> 0;
    }
  }
  return { total, h1, h2 };
}

let dimsTested = 0;
for (const def of Object.values(DIMENSIONS)) {
  if (!def.implemented || typeof def.createGenerator !== 'function') continue;
  dimsTested++;
  console.log(`── 维度 [${def.id}] ${def.name} ──`);

  for (const seed of SEEDS) {
    // ① 同 seed 双次生成字节一致
    const c1 = new Chunk(3, -2);
    const c2 = new Chunk(3, -2);
    DIMENSIONS[def.id].createGenerator(seed).generateChunk(c1);
    DIMENSIONS[def.id].createGenerator(seed).generateChunk(c2);
    const d1 = chunkDigest(c1), d2 = chunkDigest(c2);
    if (d1.h1 !== d2.h1 || d1.h2 !== d2.h2) fail(`[${def.id}] seed=${seed} 双次生成不一致`);
    if (d1.h1 === 0 && d1.h2 === 0) fail(`[${def.id}] seed=${seed} 区块全空（方块注册缺失？检查 BlockDefs import）`);

    // ② 顺序无关 + ③ 孤立生成 = 区域生成
    const fw = genRegion(def.id, seed, 'forward');
    const rv = genRegion(def.id, seed, 'reverse');
    const dfw = regionDigest(fw.chunks), drv = regionDigest(rv.chunks);
    if (dfw.h1 !== drv.h1 || dfw.h2 !== drv.h2) fail(`[${def.id}] seed=${seed} 生成顺序相关`);
    const key = '1,1';
    const inRegion = fw.chunks.get(key);
    const alone = new Chunk(1, 1);
    DIMENSIONS[def.id].createGenerator(seed).generateChunk(alone);
    const dIn = chunkDigest(inRegion), dAlone = chunkDigest(alone);
    if (dIn.h1 !== dAlone.h1 || dIn.h2 !== dAlone.h2) fail(`[${def.id}] seed=${seed} 孤立生成与区域生成不一致（读了邻居状态）`);

    // ⑤ 内容健全性：特征方块必须出现
    const expected = EXPECT_BLOCKS[def.id] || [];
    if (expected.length > 0) {
      const present = new Set();
      for (const [, c] of fw.chunks) {
        const b = c.blocks;
        for (let i = 0; i < b.length; i++) if (b[i] !== 0) present.add(b[i]);
      }
      for (const name of expected) {
        const id = BlockRegistry.getId(name);
        if (!present.has(id)) fail(`[${def.id}] seed=${seed} 区域内未见特征方块 ${name}`);
      }
    }

    // ④ 出生点：确定性 + 落点安全（用重新生成的区块验证）
    if (typeof fw.gen.findSpawn === 'function') {
      const sp1 = fw.gen.findSpawn();
      const sp2 = DIMENSIONS[def.id].createGenerator(seed).findSpawn();
      if (sp1.x !== sp2.x || sp1.y !== sp2.y || sp1.z !== sp2.z) {
        fail(`[${def.id}] seed=${seed} 出生点不确定: ${JSON.stringify(sp1)} vs ${JSON.stringify(sp2)}`);
      }
      const bx = Math.floor(sp1.x), by = Math.floor(sp1.y), bz = Math.floor(sp1.z);
      const sc = new Chunk(Math.floor(bx / 16), Math.floor(bz / 16));
      DIMENSIONS[def.id].createGenerator(seed).generateChunk(sc);
      const lx = bx - sc.cx * 16, lz = bz - sc.cz * 16;
      if (sc.get(lx, by, lz) !== 0 || sc.get(lx, by + 1, lz) !== 0) {
        fail(`[${def.id}] seed=${seed} 出生点非空气 @(${bx},${by},${bz})`);
      }
      const below = BlockRegistry.getById(sc.get(lx, by - 1, lz));
      if (!below || !below.solid) fail(`[${def.id}] seed=${seed} 出生点地板非实心 @(${bx},${by - 1},${bz})`);
      if (by < 1 || by >= CHUNK_HEIGHT) fail(`[${def.id}] seed=${seed} 出生点 y 越界: ${by}`);
    }

    // ⑦ 生物群系：确定性 + 名表完备（InfoBar 全维度生物群系显示依赖）
    if (typeof fw.gen.getBiome !== 'function') {
      fail(`[${def.id}] 缺少 getBiome（InfoBar 全维度生物群系依赖）`);
    } else {
      const probes = [[0, 0], [37, -51], [-88, 120], [400, -400]];
      for (const [px, pz] of probes) {
        const b1 = fw.gen.getBiome(px, pz);
        const b2 = DIMENSIONS[def.id].createGenerator(seed).getBiome(px, pz);
        if (b1 !== b2) fail(`[${def.id}] seed=${seed} 生物群系不确定 @(${px},${pz}): ${b1} vs ${b2}`);
        if (fw.gen.biomeNames && !fw.gen.biomeNames[b1]) {
          fail(`[${def.id}] seed=${seed} 生物群系 ${b1} 缺少中文名（generator.biomeNames）`);
        }
      }
    }

    // ⑧ 下界专属：灵魂沙峡谷群系在场 + 峡谷列可行走地面 = 灵魂沙
    //（getBiome 单一来源 → 地表盖层一致；种子固定，断言结果稳定）
    if (def.id === 'nether') {
      let valleyCol = null;
      outer:
      for (let gx = -640; gx <= 640 && !valleyCol; gx += 16) {
        for (let gz = -640; gz <= 640; gz += 16) {
          if (fw.gen.getBiome(gx, gz) === 'soul_sand_valley') { valleyCol = [gx, gz]; break outer; }
        }
      }
      if (!valleyCol) fail(`[nether] seed=${seed} ±640 格扫描未见灵魂沙峡谷（VALLEY_T 或频率改动过严？）`);
      const vcx = Math.floor(valleyCol[0] / 16), vcz = Math.floor(valleyCol[1] / 16);
      const vc = new Chunk(vcx, vcz);
      DIMENSIONS.nether.createGenerator(seed).generateChunk(vc);
      const lx = valleyCol[0] - vcx * 16, lz = valleyCol[1] - vcz * 16;
      // 下探式找可行走地面：穿过悬挂实心体，落入空气后向下找首个实心 → 即立足地面
      let surface = -1, sy = 190;
      while (sy > 4) {
        if (vc.get(lx, sy, lz) !== 0) { sy--; continue; }
        while (sy > 4 && vc.get(lx, sy, lz) === 0) sy--;
        surface = vc.get(lx, sy, lz);
        break;
      }
      if (surface === BlockRegistry.getId('netherrack')) {
        fail(`[nether] seed=${seed} 峡谷列 @(${valleyCol[0]},${sy},${valleyCol[1]}) 行走地面未铺灵魂沙`);
      }
    }

    // ⑨ 末地专属：外岛锚点场群系在场（末地城/折跃门落点依赖）
    if (def.id === 'end') {
      const found = { highlands: false, small: false };
      for (let gx = -640; gx <= 640 && !(found.highlands && found.small); gx += 16) {
        for (let gz = -640; gz <= 640; gz += 16) {
          const b = fw.gen.getBiome(gx, gz);
          if (b === 'end_highlands') found.highlands = true;
          else if (b === 'small_end_islands') found.small = true;
        }
      }
      if (!found.highlands) fail(`[end] seed=${seed} ±640 未见末地高原（外岛锚点场改动过严？）`);
      if (!found.small) fail(`[end] seed=${seed} ±640 未见末地碎岛`);
    }

    // ⑩ 天域专属：四群系在场 + 群系列剖面一致（frost 顶=雪 / crystal 顶=石）
    if (def.id === 'aether') {
      const found = { verdant: false, crystal: false, frost: false, autumn: false };
      const cols = {};
      for (let gx = -640; gx <= 640; gx += 16) {
        for (let gz = -640; gz <= 640; gz += 16) {
          const b = fw.gen.getBiome(gx, gz);
          if (b in found && !found[b]) found[b] = true;
          if ((b === 'crystal' || b === 'frost') && !cols[b]) cols[b] = [gx, gz];
        }
      }
      for (const k of ['verdant', 'crystal', 'frost', 'autumn']) {
        if (!found[k]) fail(`[aether] seed=${seed} ±640 未见群系 ${k}（阈值/频率改动过严？）`);
      }
      for (const [b, [gx, gz]] of Object.entries(cols)) {
        const bcx = Math.floor(gx / 16), bcz = Math.floor(gz / 16);
        const bc = new Chunk(bcx, bcz);
        DIMENSIONS.aether.createGenerator(seed).generateChunk(bc);
        const lx = gx - bcx * 16, lz = gz - bcz * 16;
        let sy = 130;
        while (sy > 4 && bc.get(lx, sy, lz) === 0) sy--;
        const expect = b === 'frost' ? 'snow_block' : 'stone';
        if (bc.get(lx, sy, lz) !== BlockRegistry.getId(expect)) {
          fail(`[aether] seed=${seed} ${b} 列 @(${gx},?,${gz}) 顶面非 ${expect}（剖面与 getBiome 脱钩？）`);
        }
      }
    }
  }

  // ⑥ 单区块生成耗时预算
  {
    const gen = DIMENSIONS[def.id].createGenerator(SEEDS[0]);
    const c = new Chunk(0, 0);
    const t0 = performance.now();
    gen.generateChunk(c);
    const ms = performance.now() - t0;
    if (ms > 100) fail(`[${def.id}] 单区块生成耗时异常: ${ms.toFixed(1)}ms`);
    console.log(`  性能: 单区块 ${ms.toFixed(1)}ms | 区域 7×7 = ${49} 块`);
  }
}

if (dimsTested === 0) fail('注册表中没有任何已实现维度（dimensions.js 完整性）');
});

// ── portals-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Portals 逻辑单测（node 直跑，无需服务器）：假 World 内存方块表验证框校验/填充/拆门/建门/搜门
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { detectPortalInterior, fillPortal, findPortalNear, buildReturnPortal, removeConnectedPortals, detectEndRing, fillEndPortalCenter, buildEndReturnPad, findOpenFloorY } = await import('../src/core/Portals.js');
const { matchRecipe } = await import('../src/core/Crafting.js');
await import('../src/items/ItemDefs.js');
const { assert, finish } = await import('./harness.mjs');

function fakeWorld() {
  const blocks = new Map();
  const ledger = new Map();
  const k = (x, y, z) => `${x},${y},${z}`;
  return {
    blocks, modifiedBlocks: ledger,
    getBlock(x, y, z) { return blocks.get(k(x, y, z)) || 0; },
    setBlock(x, y, z, id) {
      blocks.set(k(x, y, z), id);
      if (id === 0) blocks.delete(k(x, y, z));
      ledger.set(k(x, y, z), id);
    },
    findGroundY(x, z, top = 254) {
      for (let y = Math.min(top, 254); y >= 1; y--) {
        const def = BlockRegistry.getById(this.getBlock(x, y, z));
        if (def && def.solid) return y + 1;
      }
      return -1;
    },
  };
}

const OBS = BlockRegistry.getId('obsidian');
const GLOW = BlockRegistry.getId('glowstone');
const NP = BlockRegistry.getId('nether_portal');
const AP = BlockRegistry.getId('aether_portal');

// ── ① x/y 平面 4×5 框（内 2×3）──
{
  const w = fakeWorld();
  // 底/顶行
  for (let x = 0; x < 4; x++) { w.setBlock(x, 0, 0, OBS); w.setBlock(x, 4, 0, OBS); }
  // 左右柱
  for (let y = 1; y <= 3; y++) { w.setBlock(0, y, 0, OBS); w.setBlock(3, y, 0, OBS); }
  const det = detectPortalInterior(w, 1, 1, 0, OBS);
  assert('① x 平面框校验通过', !!det && det.axis === 'x' && det.cells.length === 6);
  fillPortal(w, det, NP);
  assert('① 填充后 6 内格全为 nether_portal',
    [[1, 1], [2, 1], [1, 2], [2, 2], [1, 3], [2, 3]].every(([x, y]) => w.getBlock(x, y, 0) === NP));
}

// ── ② z/y 平面框 ──
{
  const w = fakeWorld();
  for (let z = 0; z < 4; z++) { w.setBlock(0, 10, z, OBS); w.setBlock(0, 14, z, OBS); }
  for (let y = 11; y <= 13; y++) { w.setBlock(0, y, 0, OBS); w.setBlock(0, y, 3, OBS); }
  const det = detectPortalInterior(w, 0, 11, 1, OBS);
  assert('② z 平面框校验通过', !!det && det.axis === 'z' && det.cells.length === 6);
}

// ── ③ 缺口框拒绝 ──
{
  const w = fakeWorld();
  for (let x = 0; x < 4; x++) { w.setBlock(x, 0, 0, OBS); w.setBlock(x, 4, 0, OBS); }
  for (let y = 1; y <= 3; y++) { w.setBlock(0, y, 0, OBS); } // 右柱缺失
  const det = detectPortalInterior(w, 1, 1, 0, OBS);
  assert('③ 右柱缺失 → 校验拒绝', det === null);
}

// ── ④ 荧石框（天域门）──
{
  const w = fakeWorld();
  for (let x = 5; x < 9; x++) { w.setBlock(x, 0, 0, GLOW); w.setBlock(x, 4, 0, GLOW); }
  for (let y = 1; y <= 3; y++) { w.setBlock(5, y, 0, GLOW); w.setBlock(8, y, 0, GLOW); }
  const det = detectPortalInterior(w, 6, 2, 0, GLOW);
  assert('④ 荧石框校验通过（从中间行探测）', !!det && det.cells.length === 6);
  fillPortal(w, det, AP);
  assert('④ 天域门方块填充正确', w.getBlock(6, 2, 0) === AP);
}

// ── ⑤ 大框（3×4 内）也能识别 ──
{
  const w = fakeWorld();
  for (let x = 0; x < 5; x++) { w.setBlock(x, 0, 0, OBS); w.setBlock(x, 5, 0, OBS); }
  for (let y = 1; y <= 4; y++) { w.setBlock(0, y, 0, OBS); w.setBlock(4, y, 0, OBS); }
  const det = detectPortalInterior(w, 1, 1, 0, OBS);
  assert('⑤ 3×4 大内框校验通过', !!det && det.cells.length === 12);
}

// ── ⑥ 拆框洪水清门 ──
{
  const w = fakeWorld();
  for (let x = 0; x < 4; x++) { w.setBlock(x, 0, 0, OBS); w.setBlock(x, 4, 0, OBS); }
  for (let y = 1; y <= 3; y++) { w.setBlock(0, y, 0, OBS); w.setBlock(3, y, 0, OBS); }
  const det = detectPortalInterior(w, 1, 1, 0, OBS);
  fillPortal(w, det, NP);
  assert('⑥ 前置：门已填充', w.getBlock(1, 1, 0) === NP);
  removeConnectedPortals(w, 0, 1, 0); // 打掉左柱一格 → 连通门全清
  const portalLeft = [...w.blocks.values()].filter((id) => id === NP).length;
  assert('⑥ 打掉框柱 → 6 门方块全清', portalLeft === 0);
}

// ── ⑦ 自动返程门（有地面 / 无地面垫平台）──
{
  const w = fakeWorld();
  for (let x = -2; x <= 20; x++) for (let z = -2; z <= 2; z++) w.setBlock(x, 30, z, OBS); // 地板 y30
  const pos = buildReturnPortal(w, 'nether', 10, 0, {});
  assert('⑦ 有地面：门底落在地板上', pos.y === 32 && w.getBlock(10, 31, 0) === OBS && w.getBlock(11, 32, 0) === NP);
  const w2 = fakeWorld(); // 全虚空
  const pos2 = buildReturnPortal(w2, 'aether', 0, 0, { platform: { y: 90, block: 'glowstone' } });
  assert('⑦ 无地面：垫 y90 荧石平台 + 门', pos2.y === 91 && w2.getBlock(-1, 89, 0) === GLOW && w2.getBlock(1, 91, 0) === AP);
}

// ── ⑧ 搜门：账本半径最近 ──
{
  const w = fakeWorld();
  w.setBlock(100, 40, 0, NP);
  w.setBlock(105, 40, 0, NP);
  const near = findPortalNear(w, 101, 0, NP, 24);
  assert('⑧ 半径内最近门命中 (100,40)', !!near && near.x === 100.5 && near.y === 40);
  assert('⑧ 半径外门不命中', findPortalNear(w, 200, 0, NP, 24) === null);
}

// ── ⑨ 末地环检测：5×5 环 11 眼 + 1 框 → eyes=11；缺环位 → null ──
{
  const w = fakeWorld();
  const FRAME = BlockRegistry.getId('end_portal_frame');
  const EYE = BlockRegistry.getId('end_portal_frame_eye');
  const EP = BlockRegistry.getId('end_portal');
  const y = 50;
  for (let ix = 0; ix < 5; ix++) {
    for (let iz = 0; iz < 5; iz++) {
      const corner = (ix === 0 || ix === 4) && (iz === 0 || iz === 4);
      const edge = ix === 0 || ix === 4 || iz === 0 || iz === 4;
      if (!edge || corner) continue;
      w.setBlock(10 + ix, y, 10 + iz, (ix + iz) % 2 === 0 ? EYE : FRAME); // 混合 6/6
    }
  }
  const r1 = detectEndRing(w, 12, y, 10, FRAME, EYE); // 点顶边中格（环位）
  assert('⑨ 混合环检出：eyes+frames=12', !!r1 && r1.eyes + r1.frames === 12 && r1.y === y);
  const r1b = detectEndRing(w, 14, y, 12, FRAME, EYE); // 点远边格（窗口原点偏移 -4 场景）
  assert('⑨ 远边格点击同样检出', !!r1b && r1b.eyes + r1b.frames === 12);
  assert('⑨ 非环位点击 → null', detectEndRing(w, 12, y, 12, FRAME, EYE) === null); // 中心格
  // 补齐全部 12 眼 → eyes=12
  for (let ix = 0; ix < 5; ix++) {
    for (let iz = 0; iz < 5; iz++) {
      const corner = (ix === 0 || ix === 4) && (iz === 0 || iz === 4);
      const edge = ix === 0 || ix === 4 || iz === 0 || iz === 4;
      if (edge && !corner) w.setBlock(10 + ix, y, 10 + iz, EYE);
    }
  }
  const r2 = detectEndRing(w, 12, y, 10, FRAME, EYE);
  assert('⑨ 12 眼齐：eyes=12', !!r2 && r2.eyes === 12);
  // 激活：中心 3×3 填门体
  fillEndPortalCenter(w, r2, EP);
  const centerAll = [];
  for (let ix = 1; ix <= 3; ix++) for (let iz = 1; iz <= 3; iz++) centerAll.push(w.getBlock(10 + ix, y, 10 + iz));
  assert('⑨ 激活后中心 3×3 = end_portal', centerAll.every(c => c === EP));
  // 已激活环（中心非空气）不再被检出 → 不会重复激活
  assert('⑨ 已激活环不再检出', detectEndRing(w, 12, y, 10, FRAME, EYE) === null);
}

// ── ⑩ 末地回程垫：立地面/垫平台 ──
{
  const w = fakeWorld();
  for (let x = -4; x <= 16; x++) for (let z = -4; z <= 16; z++) w.setBlock(x, 30, z, BlockRegistry.getId('end_stone'));
  const pos = buildEndReturnPad(w, 0, 0, { top: 140, platformY: 64 });
  const EP = BlockRegistry.getId('end_portal');
  const EYE = BlockRegistry.getId('end_portal_frame_eye');
  assert('⑩ 有地面：垫心站位在环心上方', pos.x === 2.5 && pos.y === 32 && pos.z === 2.5);
  assert('⑩ 垫中心 3×3 = end_portal', [1, 2, 3].every(ix => [1, 2, 3].every(iz => w.getBlock(ix, 31, iz) === EP)));
  assert('⑩ 环 12 格 = frame_eye（激活态）', w.getBlock(0, 31, 2) === EYE && w.getBlock(4, 31, 2) === EYE);
  const w2 = fakeWorld(); // 全虚空
  const pos2 = buildEndReturnPad(w2, 0, 0, { top: 140, platformY: 64 });
  assert('⑩ 无地面：垫 y64 黑曜石台 + 门垫', pos2.y === 65 && w2.getBlock(-1, 63, -1) === BlockRegistry.getId('obsidian'));
}

// ── ⑪ 末地合成链：烈焰棒→2 烈焰粉；烈焰粉+末影珍珠→末影之眼 ──
{
  const p1 = matchRecipe([['blaze_rod']]);
  assert('⑪ 烈焰棒合成 2 烈焰粉', !!p1 && p1.name === 'blaze_powder' && p1.count === 2);
  const p2 = matchRecipe([['blaze_powder'], ['ender_pearl']]);
  assert('⑪ 烈焰粉+末影珍珠合成末影之眼', !!p2 && p2.name === 'ender_eye' && p2.count === 1);
  const p3 = matchRecipe([['ender_pearl'], ['blaze_powder']]);
  assert('⑪ 顺序颠倒不匹配（shaped）', p3 === null);
}

// ── ⑫ 下界寻址：实心岩层内垫平台 + 门厅清空（修复"门嵌进 netherrack 玩家被埋"）──
{
  const w = fakeWorld();
  const NR = BlockRegistry.getId('netherrack');
  for (let y = 1; y <= 199; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, NR);
  const pos = buildReturnPortal(w, 'nether', 0, 0, { top: 200, platform: { y: 40, block: 'obsidian' } });
  assert('⑫ 岩层内垫 y40 平台', pos.y === 41 && w.getBlock(0, 39, 0) === BlockRegistry.getId('obsidian'));
  // 门厅全开（除门框/门体位）：站位格非实心、门厅圈无 netherrack 残留
  const solidAt = (x, y, z) => { const d = BlockRegistry.getById(w.getBlock(x, y, z)); return !!(d && d.solid); };
  assert('⑫ 站位格与头部格非实心', !solidAt(1, 41, 0) && !solidAt(1, 42, 0));
  let buried = 0;
  for (let x = -1; x <= 4; x++) for (let z = -1; z <= 1; z++) {
    for (let y = 40; y <= 45; y++) {
      const id = w.getBlock(x, y, z);
      if (id === NR) buried++;
    }
  }
  assert('⑫ 门厅 6×7×3 无岩层残留', buried === 0);
  assert('⑫ 门框立起（底行框+左柱）', w.getBlock(0, 40, 0) === OBS && w.getBlock(0, 41, 0) === OBS);
}

// ── ⑬ 下界寻址：空腔立地面（下探穿悬挂体，门贴空腔底）──
{
  const w = fakeWorld();
  const NR = BlockRegistry.getId('netherrack');
  for (let y = 50; y <= 199; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, NR); // 顶部悬挂岩（直达扫描顶）
  for (let y = 20; y <= 39; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, NR); // 底部岩
  for (let y = 40; y <= 49; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, 0);  // 空腔
  const floor = findOpenFloorY(w, 1, 0, 200);
  assert('⑬ findOpenFloorY 命中空腔底 y40', floor === 40);
  const pos = buildReturnPortal(w, 'nether', 0, 0, { top: 200, platform: { y: 40, block: 'obsidian' } });
  assert('⑬ 门贴空腔底', pos.y === 41 && w.getBlock(0, 40, 0) === OBS);
  assert('⑬ 门内 portal 填充', w.getBlock(1, 41, 0) === NP && w.getBlock(2, 42, 0) === NP);
}

// ── ⑭ 下界寻址：熔岩海打断空气段 → 垫平台（门不立熔岩上）──
{
  const w = fakeWorld();
  const LAVA = BlockRegistry.getId('lava');
  const NR = BlockRegistry.getId('netherrack');
  for (let y = 45; y <= 199; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, NR);
  for (let y = 35; y <= 44; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, LAVA);
  for (let y = 1; y <= 34; y++) for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) w.setBlock(x, y, z, NR);
  assert('⑭ 熔岩列无可立地面', findOpenFloorY(w, 1, 0, 200) === -1);
  const pos = buildReturnPortal(w, 'nether', 0, 0, { top: 200, platform: { y: 40, block: 'obsidian' } });
  const solidAt = (x, y, z) => { const d = BlockRegistry.getById(w.getBlock(x, y, z)); return !!(d && d.solid); };
  assert('⑭ 熔岩海垫平台立门且门厅清空', pos.y === 41 && !solidAt(1, 41, 0) && w.getBlock(0, 40, 0) === OBS);
}

// ── ⑮ 真实下界生成器集成：首次到达建门不埋人（8 确定性落点，需 ensureChunk 后扫描）──
{
  const { World } = await import('../src/core/World.js');
  const spots = [[50, 50], [-80, 120], [200, -40], [-150, -150], [8, 8], [-8, 8], [300, 300], [-200, 60]];
  let ok = 0;
  for (const [bx, bz] of spots) {
    const world = new World(20250903, 'nether');
    world.ensureChunk(Math.floor((bx + 1) / 16), Math.floor(bz / 16));
    const pos = buildReturnPortal(world, 'nether', bx, bz, { top: 200, platform: { y: 40, block: 'obsidian' } });
    const sx = Math.floor(pos.x), sy = Math.floor(pos.y), sz = Math.floor(pos.z);
    const solidAt = (x, y, z) => { const d = BlockRegistry.getById(world.getBlock(x, y, z)); return !!(d && d.solid); };
    const fluidAt = (x, y, z) => { const d = BlockRegistry.getById(world.getBlock(x, y, z)); return !!(d && d.fluid); };
    const stand = !solidAt(sx, sy, sz) && !solidAt(sx, sy + 1, sz) && !fluidAt(sx, sy, sz);
    const portalOk = world.getBlock(bx + 1, sy, sz) === NP || world.getBlock(bx + 1, sy - 1, sz) === NP;
    let exits = 0;
    for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) if (!solidAt(sx + dx, sy, sz + dz)) exits++;
    if (stand && portalOk && exits >= 1) ok++;
  }
  assert('⑮ 真实下界 8 落点：站位通行+portal 在场+门厅有开口', ok === spots.length);
}
});

// ── overworld-steles ────────────────────────────────────────────────────────
await isolated(async () => {
// 主世界·雨土纪基石（世界观批次 W1）内容回归（node 直跑，无需服务器）
// 断言：
//   ① 苔纹石碑方块注册完备：displayName / 不可破坏 / SVG 键 / 追加纪律（id > ember_stele）
//   ② 雨潮残页物品注册完备：displayName / stack / lore / 创造分类 materials
//   ③ 凋灵骷髅头（物品）禁忌拼合 lore：2 行且与灵魂沙 lore 并存不冲突
//   ④ 雨土纪章节表：3 章在场且 dim='overworld'；全章 dim 计数 天域9/下界4/主世界3/末地0
//   ⑤ 章节行文纪律：标题非空 / 行数 1-6 / 行文非空 / id 无 ','
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { ItemSVGDefinitions } = await import('../src/items/ItemDefs.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { STELE_CHAPTERS } = await import('../src/world/steles.js');
const { ok, finish } = await import('./harness.mjs');

// ── ① 苔纹石碑 ──
const stele = BlockRegistry.getByName('moss_stele');
ok(!!stele, '方块注册: moss_stele');
ok(stele.displayName === '苔纹石碑', `displayName: moss_stele (${stele.displayName})`);
ok(stele.hardness === -1, 'moss_stele 不可破坏（-1，石碑家族同档）');
ok(BlockSVGDefinitions.moss_stele !== undefined, 'SVG 纹理键在场: moss_stele');
ok(stele.light === 0 && stele.solid === true, 'moss_stele 非光源实体方块');
ok(stele.id > BlockRegistry.getId('ember_stele'), '追加纪律: moss_stele id > ember_stele（append-only）');

// ── ② 雨潮残页 ──
const page = ItemRegistry.getByName('page_rain');
ok(!!page, '物品注册: page_rain');
ok(page.displayName === '雨潮残页', `displayName: page_rain (${page.displayName})`);
ok(page.stack === 16, `stack 16 (${page.stack})`);
ok(Array.isArray(page.lore) && page.lore.length === 2, 'page_rain lore 2 行');
ok(page.lore.some((l) => l.includes('雨是咸的')), 'page_rain lore 扣雨民祖训');
ok(ItemSVGDefinitions.page_rain !== undefined, 'SVG 纹理键在场: page_rain');
ok(getItemCategory('page_rain') === 'materials', '创造分类 materials（page_rain）');
ok(getItemCategory('moss_stele') === 'functional', '创造分类 functional（moss_stele）');

// ── ③ 凋灵骷髅头（物品）lore ──
const skull = ItemRegistry.getByName('wither_skeleton_skull');
ok(!!skull, '物品注册: wither_skeleton_skull');
ok(Array.isArray(skull.lore) && skull.lore.length === 2, '凋灵骷髅头物品 lore 2 行');
ok(skull.lore[0].includes('熏黑卫'), '骷髅头 lore 扣熏黑卫来历');
ok(skull.lore[1].includes('颅骨'), '骷髅头 lore 扣三头拼合');
const soul = BlockRegistry.getByName('soul_sand');
ok(Array.isArray(soul.lore) && soul.lore.length === 2, '灵魂沙 N1 lore 未被破坏（2 行）');

// ── ④ 雨土纪章节表 ──
const RAIN_IDS = ['rain_salted', 'rain_pattern', 'rain_hall'];
const RAIN_TITLES = { rain_salted: '咸雨', rain_pattern: '纹样', rain_hall: '门厅' };
for (const id of RAIN_IDS) {
  const ch = STELE_CHAPTERS[id];
  ok(!!ch, `雨土纪章节在场: ${id}`);
  ok(ch.dim === 'overworld', `章节 dim=overworld: ${id} (${ch.dim})`);
  ok(ch.title === RAIN_TITLES[id], `章节标题: ${id} (${ch.title})`);
}
const byDim = {};
for (const [id, ch] of Object.entries(STELE_CHAPTERS)) {
  byDim[ch.dim] = (byDim[ch.dim] || 0) + 1;
}
ok(byDim.aether === 12, `天域 12 章（含回响碑）（${byDim.aether}）`);
ok(byDim.nether === 5, `下界 5 章（含回响碑）（${byDim.nether}）`);
// B53 R4：主世界再添「潮工纪」（断坊碑）——雨土纪 3 章不动，计数随新增章节 +1
ok(byDim.overworld === 5, `主世界 5 章（雨土纪 3 + 潮工纪 1 + 回响 1）（${byDim.overworld}）`);
ok(byDim.end === 3, `末地 3 章（E1 两章 + 回响 1）(${byDim.end})`);

// ── ⑤ 行文纪律（全表兜底）──
for (const [id, ch] of Object.entries(STELE_CHAPTERS)) {
  ok(typeof ch.title === 'string' && ch.title.length > 0, `标题非空: ${id}`);
  ok(Array.isArray(ch.lines) && ch.lines.length >= 1 && ch.lines.length <= 6, `行数 1-6: ${id}`);
  ok(ch.lines.every((l) => typeof l === 'string' && l.length > 0), `行文非空: ${id}`);
  ok(!id.includes(','), `章节 id 不含 ',': ${id}`);
}
});

// ── overworld-structures ────────────────────────────────────────────────────────
await isolated(async () => {
// 潮冢回归（世界观批次 W2，node 直跑，无需服务器）
// 断言：
//   ① 结构类型注册 + 维度作用域（下界/末地/天域生成器不求解）
//   ② 选址漏斗（方案 A' 锚点随河）：cell28 扫描（双 seed）至少一例
//   ③ 坑体落地：显式水填（不改变水体语义）/ 星髓碎屑 / 骨环（毛块+四骷髅头）/ 沉船残骸在位
//   ④ 箱子三向一致：meta.chests ↔ chest 方块 ↔ sm.chests（tide_barrow 表）
//   ⑤ 石碑三向一致：meta.steles ↔ moss_stele 方块 ↔ sm.steles（rain_salted，整体没入水下）
//   ⑥ 陆地零命中：干燥锚点 place 返回 -1（河段门控不误放）
//   ⑦ structureNameAt：坑心报「潮冢」
//   ⑧ 双次求解确定性：blocks+meta 逐字节一致（同 seed 两管理器对拍）
//   ⑨ loot：tide_barrow 表确定性 + page_rain FORCED 必出
const { SEA_LEVEL } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
const { chestLoot } = await import('../src/world/loot.js');
const { TIDE_BARROW_DEF } = await import('../src/world/structures/tide_barrow.js');
const { Biomes } = await import('../src/world/biomes.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

const sig = (r) => r.blocks.map(b => b.join(',')).join('|') + '#' + JSON.stringify(r.meta);

// ① 维度作用域
{
  const nGen = new NetherGenerator(42);
  const eGen = new EndGenerator(42);
  ok(!nGen.structureManager.ensureRecord('tide_barrow', 0, 0), '下界不应求解 tide_barrow');
  ok(!eGen.structureManager.ensureRecord('tide_barrow', 0, 0), '末地不应求解 tide_barrow');
}
ok(TIDE_BARROW_DEF.cell === 28 && TIDE_BARROW_DEF.salt === 7267, '密度预案：cell 28 / salt 7267');
ok(TIDE_BARROW_DEF.chance === 1 && typeof TIDE_BARROW_DEF.anchorForCell === 'function',
  '概率门移入 anchorForCell（覆盖时管理器门不生效）');

for (const seed of SEEDS) {
  const gen = new TerrainGenerator(seed);

  // ② 选址漏斗：±3 cell 扫描至少一例（cell28 → 672 格见方）
  let found = null;
  const R = 3;
  outer:
  for (let cx = -R; cx <= R; cx++) {
    for (let cz = -R; cz <= R; cz++) {
      const rec = gen.structureManager.ensureRecord('tide_barrow', cx, cz);
      if (rec) { found = rec; break outer; }
    }
  }
  ok(!!found, `seed=${seed} 扫描区未找到 tide_barrow（河段门控过严或密度参数改动）`);
  if (!found) continue;
  const rec = found;
  const sm = gen.structureManager;

  // ③ 坑体落地：签名方块计数
  const count = {};
  for (const b of rec.blocks) count[b[3]] = (count[b[3]] || 0) + 1;
  const id = (n) => BlockRegistry.getId(n);
  ok((count[id('water')] || 0) > 500, `显式水填在场 (${count[id('water')] || 0})`);
  ok((count[id('star_marrow_block')] || 0) === 6, `星髓碎屑 6 枚 (${count[id('star_marrow_block')] || 0})`);
  ok((count[id('white_wool')] || 0) === 4, `骨环毛块 4 (${count[id('white_wool')] || 0})`);
  ok((count[id('wither_skeleton_skull')] || 0) === 4, `骨环骷髅头 4 (${count[id('wither_skeleton_skull')] || 0})`);
  ok((count[id('spruce_log')] || 0) === 2 && (count[id('spruce_planks')] || 0) === 3, '沉船残骸（云杉木半页）在位');
  ok((count[id('moss_stele')] || 0) === 1 && (count[id('chest')] || 0) === 1, '苔纹石碑×1 + 箱×1');
  ok(rec.blocks.every(b => b[3] !== id('water') || b[1] <= SEA_LEVEL), '水填不超海平面（不改变水体语义）');

  // ④ 箱子三向一致
  {
    const [x, y, z, table] = rec.meta.chests[0];
    ok(table === 'tide_barrow', `箱表名 tide_barrow (${table})`);
    ok(rec.blocks.some(b => b[0] === x && b[1] === y && b[2] === z && b[3] === id('chest')), '箱方块在声明坐标');
    ok(sm.chests.get(x + ',' + y + ',' + z) === 'tide_barrow', 'sm.chests 注册一致');
    const loot = chestLoot(seed, 'tide_barrow', x, y, z);
    ok(loot.some(s => s && s.name === 'page_rain' && s.count === 1), 'FORCED：雨潮残页必出 ×1');
  }

  // ⑤ 石碑三向一致 + 没入水下
  {
    const [x, y, z, chapter] = rec.meta.steles[0];
    ok(chapter === 'rain_salted', `碑章 rain_salted (${chapter})`);
    ok(rec.blocks.some(b => b[0] === x && b[1] === y && b[2] === z && b[3] === id('moss_stele')), '苔碑方块在声明坐标');
    ok(sm.steles.get(x + ',' + y + ',' + z) === 'rain_salted', 'sm.steles 注册一致');
    ok(y <= SEA_LEVEL - 1, `石碑整体没入水面下 (${y} ≤ ${SEA_LEVEL - 1})`);
    ok(y === rec.groundY - 2, `碑立于坑底（groundY-2） (${y})`);
  }

  // ⑦ structureNameAt：坑心报「潮冢」
  {
    const [mx, , mz] = rec.meta.center;
    ok(sm.structureNameAt(mx, mz) === '潮冢', `structureNameAt 坑心 = 潮冢 (${sm.structureNameAt(mx, mz)})`);
  }

  // ⑧ 双次求解确定性（新管理器同 seed 对拍）
  {
    const gen2 = new TerrainGenerator(seed);
    const rec2 = gen2.structureManager.ensureRecord('tide_barrow', Math.floor(rec.ax / 16 / TIDE_BARROW_DEF.cell), Math.floor(rec.az / 16 / TIDE_BARROW_DEF.cell));
    ok(!!rec2, '同 seed 二次求解命中同一 cell');
    ok(sig(rec) === sig(rec2), '同 seed 两管理器 blocks+meta 逐字节一致');
  }
}

// ⑥ 陆地零命中：干燥锚点（PLAINS 且海拔 > 70）place 返回 -1
{
  const gen = new TerrainGenerator(42);
  let tested = 0;
  for (let x = -512; x <= 512 && tested < 3; x += 64) {
    for (let z = -512; z <= 512 && tested < 3; z += 64) {
      if (gen.getBiome(x, z) !== Biomes.PLAINS) continue;
      if (gen.getBaseHeight(x, z) <= 70) continue;
      ok(TIDE_BARROW_DEF.place(gen, x, z) === -1, `干燥锚点零命中 (${x},${z})`);
      tested++;
    }
  }
  ok(tested === 3, `陆地零命中样本数 3 (${tested})`);
}

// ── W3 碑位布点：村庄井旁（纹样）+ 要塞门厅（门厅）──
{
  const gen = new TerrainGenerator(42);
  const sm = gen.structureManager;

  // 村庄（cell20）：门控严（平原/沙漠+海拔窗），±10 cell 扫描
  let vil = null;
  for (let cx = -10; cx <= 10 && !vil; cx++) {
    for (let cz = -10; cz <= 10 && !vil; cz++) vil = sm.ensureRecord('village', cx, cz);
  }
  ok(!!vil, '扫描区找到村庄（W3 村庄碑位前置）');
  if (vil) {
    ok(Array.isArray(vil.meta.steles) && vil.meta.steles.length === 1, `村庄碑位 1 处 (${(vil.meta.steles || []).length})`);
    const [sx, sy, sz, ch] = vil.meta.steles[0];
    ok(ch === 'rain_pattern', `村庄碑章 rain_pattern (${ch})`);
    ok(vil.blocks.some(b => b[0] === sx && b[1] === sy && b[2] === sz && b[3] === BlockRegistry.getId('moss_stele')), '村庄苔碑方块在声明坐标');
    ok(sm.steles.get(sx + ',' + sy + ',' + sz) === 'rain_pattern', '村庄碑 sm.steles 注册一致');
    ok(sx === vil.ax + 3 && sz === vil.az - 2 && sy === vil.groundY + 1, '碑位在井旁 (ax+3, groundY+1, az-2)');
    ok(sm.structureNameAt(vil.ax, vil.az) === '村庄', `村庄 bbox 判定不受碑位影响 (${sm.structureNameAt(vil.ax, vil.az)})`);
    ok(sx >= vil.minX && sx <= vil.maxX && sz >= vil.minZ && sz <= vil.maxZ, '碑位不外扩村庄 bbox');
    // 村民出生景位未被碑位侵占（井旁两景位仍在）
    ok(vil.meta.villagerSpawns.length >= 2, '村民出生景位不受碑位影响');
  }

  // 要塞（cell48 环带）：ccx/ccz -2..2 扫描（环带半径 700-956 → cell 索引 ±2 内）
  let sho = null;
  for (let cx = -2; cx <= 2 && !sho; cx++) {
    for (let cz = -2; cz <= 2 && !sho; cz++) sho = sm.ensureRecord('stronghold', cx, cz);
  }
  ok(!!sho, '扫描区找到要塞（W3 门厅碑位前置）');
  if (sho) {
    ok(Array.isArray(sho.meta.steles) && sho.meta.steles.length === 1, `要塞碑位 1 处 (${(sho.meta.steles || []).length})`);
    const [sx, sy, sz, ch] = sho.meta.steles[0];
    ok(ch === 'rain_hall', `要塞碑章 rain_hall (${ch})`);
    ok(sho.blocks.some(b => b[0] === sx && b[1] === sy && b[2] === sz && b[3] === BlockRegistry.getId('moss_stele')), '要塞苔碑方块在声明坐标');
    ok(sm.steles.get(sx + ',' + sy + ',' + sz) === 'rain_hall', '要塞碑 sm.steles 注册一致');
    ok(sx === sho.ax + 4 && sz === sho.az + 2, '碑位在枢纽东墙内侧 (ax+4, az+2)');
    ok(sy >= 14 && sy <= 38 && sy < sho.groundY, `碑位在地下枢纽（hubY） (${sy})`);
    ok(sm.structureNameAt(sho.ax, sho.az) === '要塞', `要塞 bbox 判定正常 (${sm.structureNameAt(sho.ax, sho.az)})`);
  }
}
});

// ── nether-fortress ────────────────────────────────────────────────────────
await isolated(async () => {
// 下界要塞结构回归（纯 node，不占 3001）
// 断言：
//   ① 结构注册 + 维度作用域（下界可见 fortress，主世界不可见；村庄/要塞不进下界）
//   ② cell 扫描能找到要塞记录，bbox/方块/箱子声明自洽
//   ③ 布局确定性：两个独立生成器同 cell 记录逐字节一致
//   ④ 区块装饰落地：要塞方块真实出现在覆盖区块内；首次求解耗时预算
//   ⑤ 箱子战利品表确定性（fortress 表惰性生成两次一致）
const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { DIMENSIONS } = await import('../src/core/dimensions.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { chestLoot } = await import('../src/world/loot.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish, configure } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

const BRICK_ID = BlockRegistry.getId('nether_bricks');
const CHEST_ID = BlockRegistry.getId('chest');

for (const seed of SEEDS) {
  const gen = new NetherGenerator(seed);
  ok(gen.structureManager && gen.dimensionId === 'nether', `[${seed}] 下界生成器带 structureManager + dimensionId=nether`);

  // ① cell 扫描找要塞
  const sm = gen.structureManager;
  let found = null;
  for (let ccx = -2; ccx <= 2 && !found; ccx++) {
    for (let ccz = -2; ccz <= 2 && !found; ccz++) {
      const rec = sm.ensureRecord('fortress', ccx, ccz);
      if (rec) found = rec;
    }
  }
  ok(!!found, `[${seed}] ±2 cell 扫描存在下界要塞记录`);

  // ② 记录自洽：bbox / 方块 / 箱子声明
  const keyOf = (x, y, z) => x + ',' + y + ',' + z;
  const chestKeys = new Set(found.blocks.filter(b => b[3] === CHEST_ID).map(b => keyOf(b[0], b[1], b[2])));
  ok(found.blocks.every(b => b[1] >= 33 && b[1] <= found.groundY + 10), `[${seed}] 要塞方块 y 都在 [33, groundY+10] 内`);
  ok(found.blocks.some(b => b[3] === BRICK_ID), `[${seed}] 布局含下界砖`);
  ok(found.meta.chests.length === 4, `[${seed}] 箱子声明 4 处（主堡×2/桥头堡/南桥头）`);
  ok(found.meta.chests.every(c => chestKeys.has(keyOf(c[0], c[1], c[2]))), `[${seed}] 每个箱子声明坐标都有 chest 方块`);
  ok(found.minX <= found.ax && found.ax <= found.maxX && found.minZ <= found.az && found.az <= found.maxZ,
    `[${seed}] bbox 覆盖锚点（烈焰人生成门控依赖 bbox）`);
  ok(sm.chests.get(keyOf(found.meta.chests[0][0], found.meta.chests[0][1], found.meta.chests[0][2])) === 'fortress',
    `[${seed}] chests 注册表含 fortress 表名`);

  // ③ 确定性：独立生成器同 cell 记录一致
  const gen2 = new NetherGenerator(seed);
  const rec2 = gen2.structureManager.ensureRecord('fortress', Math.floor(found.ax / (20 * CHUNK_SIZE)), Math.floor(found.az / (20 * CHUNK_SIZE)));
  ok(JSON.stringify(rec2.blocks) === JSON.stringify(found.blocks), `[${seed}] 同 cell 两生成器布局逐字节一致`);

  // ④ 区块装饰落地 + 首次求解耗时预算
  const platformBlock = found.blocks.find(b => b[3] === BRICK_ID);
  const fcx = Math.floor(platformBlock[0] / CHUNK_SIZE), fcz = Math.floor(platformBlock[2] / CHUNK_SIZE);
  const g3 = new NetherGenerator(seed);
  const c3 = new Chunk(fcx, fcz);
  const t0 = performance.now();
  g3.generateChunk(c3);
  const ms = performance.now() - t0;
  ok(ms < 200, `[${seed}] 要塞区块生成耗时 ${ms.toFixed(1)}ms < 200ms`);
  ok(c3.get(platformBlock[0] - fcx * CHUNK_SIZE, platformBlock[1], platformBlock[2] - fcz * CHUNK_SIZE) === BRICK_ID,
    `[${seed}] 平台方块真实落入区块`);

  // ①维度作用域：主世界不可见 fortress，下界不可见村庄/主世界要塞
  const ov = new TerrainGenerator(seed);
  ok(ov.structureManager.recordsAround('fortress', 0, 0, 2).length === 0, `[${seed}] 主世界 recordsAround('fortress') 为空`);
  ok(sm.recordsAround('village', found.ax, found.az, 1).length === 0, `[${seed}] 下界 recordsAround('village') 为空`);
  ok(sm.recordsAround('stronghold', found.ax, found.az, 1).length === 0, `[${seed}] 下界 recordsAround('stronghold') 为空`);
  ok(sm.structureNameAt(found.ax, found.az) === '下界要塞', `[${seed}] structureNameAt(锚点) = 下界要塞`);
  ok(ov.structureManager.structureNameAt(found.ax, found.az) === null, `[${seed}] 主世界 structureNameAt(要塞锚点) = null`);
}

// ⑤ fortress 表确定性 + 合法性
{
  const a = chestLoot(42, 'fortress', 100, 47, -200);
  const b = chestLoot(42, 'fortress', 100, 47, -200);
  ok(JSON.stringify(a) === JSON.stringify(b), 'fortress 表两次生成逐字节一致');
  ok(a.some(s => s && s.name), 'fortress 表生成非空内容');
  const legal = new Set(['gold_nugget', 'gold_ingot', 'iron_ingot', 'coal', 'bone', 'obsidian', 'flint', 'blaze_rod', 'golden_apple', 'diamond', 'saddle']);
  ok(a.every(s => !s || legal.has(s.name)), 'fortress 表条目全部在声明清单内');
}

// 主世界结构回归不受 dims 过滤影响（村庄锚点仍可解）
{
  const ov = new TerrainGenerator(42);
  const v = ov.structureManager.ensureRecord('village', 1, 1);
  ok(v === null || v.name === 'village', '主世界村庄 ensureRecord 行为不变（null 或 village）');
}
});

// ── nether-mobs ────────────────────────────────────────────────────────
await isolated(async () => {
// 下界怪物回归（纯 node）：类型注册/模型一致/生成表分布/中立与悬浮标记
const { MobTypes, generateMobSkinSVGs } = await import('../src/entity/MobTextures.js');
const { Mob } = await import('../src/entity/Mob.js');
const { pickNetherSpawn } = await import('../src/entity/MobManager.js');
const { World } = await import('../src/core/World.js');
const { ok, finish, configure } = await import('./harness.mjs');

// ① 类型注册与模型一致性
for (const name of ['zombified_piglin', 'wither_skeleton', 'blaze', 'mourn_howler']) {
  const t = MobTypes[name];
  ok(!!t, `MobTypes.${name} 已注册`);
  ok(t.displayName && t.model && t.model.parts.length >= 4, `MobTypes.${name} 有中文名与模型部件`);
  ok(t.drops && t.drops.every(d => d.name && d.max >= d.min), `MobTypes.${name} 掉落表合法`);
  // 部件盒合法（min<max）且最高点 ≤ type.height + 0.01
  for (const p of t.model.parts) {
    const [x0, y0, z0, x1, y1, z1] = p.box;
    ok(x0 < x1 && y0 < y1 && z0 < z1, `MobTypes.${name} 部件 ${p.name} 盒尺寸合法`);
    ok(y1 <= t.height + 0.06, `MobTypes.${name} 部件 ${p.name} 顶点 ${y1} 与实体高度 ${t.height} 一致（人形头顶惯例容差）`);
  }
  const skins = generateMobSkinSVGs();
  ok(typeof skins[name] === 'string' && skins[name].includes('<svg'), `${name} 皮肤 SVG 已生成`);
}
ok(MobTypes.zombified_piglin.neutral === true, '僵尸猪灵 neutral=true');
ok(MobTypes.blaze.flying === true && MobTypes.blaze.igniteOnHit === true, '烈焰人 flying+igniteOnHit');
ok(MobTypes.wither_skeleton.height === 2.4, '凋零骷髅 2.4 高');
ok(MobTypes.villager.passive === true, '村民仍在册（面板全生物纳入的前提）');
// 哭嚎者（世界观批次 N3）：flying 中立 + 哀潮之泪必掉 1-2
ok(MobTypes.mourn_howler.flying === true && MobTypes.mourn_howler.neutral === true, '哭嚎者 flying+neutral（受击激怒走 attackMob 通用链）');
ok(MobTypes.mourn_howler.displayName === '哭嚎者', '哭嚎者中文名');
const hwDrops = MobTypes.mourn_howler.drops;
ok(hwDrops.length === 1 && hwDrops[0].name === 'mourn_tear' && hwDrops[0].min === 1 && hwDrops[0].max === 2 && hwDrops[0].chance === 1.0, '哭嚎者必掉哀潮之泪 1-2');
ok(MobTypes.mourn_howler.detectionRange === 20 && MobTypes.mourn_howler.damage === 4, '哭嚎者侦测 20 / 伤 4');

// ② Mob 实体标记传递
{
  const world = new World(42, 'nether');
  const blaze = new Mob('blaze', world);
  ok(blaze.flying === true && blaze.neutral === false && blaze.hoverBaseY === null, 'Mob(blaze) 悬浮标记就位（hoverBaseY 待首帧锚定）');
  const piglin = new Mob('zombified_piglin', world);
  ok(piglin.neutral === true && piglin.aggro === false && piglin.aggroTimer === 0, 'Mob(zombified_piglin) 中立未激怒初始态');
  const howler = new Mob('mourn_howler', world);
  ok(howler.flying === true && howler.neutral === true && howler.aggro === false, 'Mob(mourn_howler) flying 中立初始态');
  const wither = new Mob('wither_skeleton', world);
  ok(wither.height === 2.4 && wither.attackDamage === 4, 'Mob(wither_skeleton) 高个 4 伤');
}

// ③ 生成表分布（确定性伪随机流统计，阈值宽松防抖）
{
  let seed = 12345;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const tally = (biome, inFortress, n = 3000) => {
    const c = {};
    for (let i = 0; i < n; i++) {
      const t = pickNetherSpawn(biome, inFortress, rand);
      c[t] = (c[t] || 0) + 1;
    }
    return c;
  };
  const f = tally(null, true);
  ok(f.blaze / 3000 > 0.6 && f.blaze / 3000 < 0.8, `要塞内烈焰人 ~70%（实测 ${(f.blaze / 3000 * 100).toFixed(1)}%）`);
  ok(f.zombified_piglin / 3000 > 0.12 && f.zombified_piglin / 3000 < 0.28, `要塞内僵尸猪灵 ~20%（实测 ${(f.zombified_piglin / 3000 * 100).toFixed(1)}%）`);
  ok(f.wither_skeleton / 3000 > 0.04 && f.wither_skeleton / 3000 < 0.16, `要塞内凋零骷髅 ~10%（实测 ${(f.wither_skeleton / 3000 * 100).toFixed(1)}%）`);
  const v = tally('soul_sand_valley', false);
  ok(v.mourn_howler / 3000 > 0.18 && v.mourn_howler / 3000 < 0.32, `峡谷哭嚎者 ~25%（实测 ${(v.mourn_howler / 3000 * 100).toFixed(1)}%）`);
  ok(v.wither_skeleton / 3000 > 0.33 && v.wither_skeleton / 3000 < 0.50, `峡谷凋零骷髅 ~41%（实测 ${(v.wither_skeleton / 3000 * 100).toFixed(1)}%）`);
  ok(!v.blaze, '要塞外不生成烈焰人（峡谷表）');
  const w = tally('wastes', false);
  ok(w.mourn_howler / 3000 > 0.06 && w.mourn_howler / 3000 < 0.18, `荒地哭嚎者 ~12%（实测 ${(w.mourn_howler / 3000 * 100).toFixed(1)}%）`);
  ok(w.zombified_piglin / 3000 > 0.68, `荒地僵尸猪灵 ~74%（实测 ${(w.zombified_piglin / 3000 * 100).toFixed(1)}%）`);
  ok(!w.blaze, '要塞外不生成烈焰人（荒地表）');
  ok(!tally(null, true).mourn_howler, '要塞平台层不生成哭嚎者（炉卫主导）');
}

// ④ 全部怪物类型都能构造（面板动态枚举的兜底保障：任何注册类型不缺字段）
for (const name of Object.keys(MobTypes)) {
  const world = new World(42, 'nether');
  const m = new Mob(name, world);
  ok(m.typeName === name && m.maxHealth > 0 && m.width > 0 && m.height > 0, `Mob(${name}) 可构造且属性齐全`);
}
});

// ── nether-steles ────────────────────────────────────────────────────────
await isolated(async () => {
// 下界·烬火纪基石（世界观批次 N1）内容回归（node 直跑，无需服务器）
// 断言：
//   ① 烬纹石碑方块注册完备：displayName / 不可破坏 / SVG 键 / 追加纪律（id > tide_altar）
//   ② 哀潮之泪物品注册完备：displayName / stack / lore / 创造分类 materials
//   ③ 方块 lore 落位：灵魂沙 / 荧石（BlockRegistry.lore，InventoryScreen._bindHover 消费）
//   ④ 石碑章节表跨维度完备：dim 字段必填且合法；天域 11 章 / 下界 4 章；标题行文非空且行数克制（≤6）
//   ⑤ 无字碑回落：STELE_BLANK 在场
//   ⑥ 命令面板按维度过滤的数据面：全章 dim 值与 world.dimension 值域一致（'overworld' 等不缺漏）
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { ItemSVGDefinitions } = await import('../src/items/ItemDefs.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { STELE_CHAPTERS, STELE_BLANK } = await import('../src/world/steles.js');
const { ok, finish } = await import('./harness.mjs');

// ── ① 烬纹石碑 ──
const stele = BlockRegistry.getByName('ember_stele');
ok(!!stele, '方块注册: ember_stele');
ok(stele.displayName === '烬纹石碑', `displayName: ember_stele (${stele.displayName})`);
ok(stele.hardness === -1, 'ember_stele 不可破坏（-1，风纹石碑同档）');
ok(BlockSVGDefinitions.ember_stele !== undefined, 'SVG 纹理键在场: ember_stele');
ok(stele.light === 0 && stele.solid === true, 'ember_stele 非光源实体方块');
ok(stele.id > BlockRegistry.getId('tide_altar'), '追加纪律: ember_stele id > tide_altar（append-only）');

// ── ② 哀潮之泪 ──
const tear = ItemRegistry.getByName('mourn_tear');
ok(!!tear, '物品注册: mourn_tear');
ok(tear.displayName === '哀潮之泪', `displayName: mourn_tear (${tear.displayName})`);
ok(tear.stack === 16, `stack 16 (${tear.stack})`);
ok(Array.isArray(tear.lore) && tear.lore.length === 2, 'mourn_tear lore 2 行');
ok(ItemSVGDefinitions.mourn_tear !== undefined, 'SVG 纹理键在场: mourn_tear');
ok(getItemCategory('mourn_tear') === 'materials', '创造分类 materials');
ok(getItemCategory('ember_stele') === 'functional', '创造分类 functional（ember_stele）');

// ── ③ 方块 lore 落位 ──
const soul = BlockRegistry.getByName('soul_sand');
const glow = BlockRegistry.getByName('glowstone');
ok(Array.isArray(soul.lore) && soul.lore.length === 2, '灵魂沙方块 lore 2 行');
ok(Array.isArray(glow.lore) && glow.lore.length === 2, '荧石方块 lore 2 行');
ok(soul.lore[0].includes('坠潮'), '灵魂沙 lore 扣坠潮设定');
ok(glow.lore[1].includes('长明灯石'), '荧石 lore 扣长明灯石重释');

// ── ④ 石碑章节表跨维度完备 ──
const VALID_DIMS = ['overworld', 'nether', 'end', 'aether'];
const byDim = {};
for (const [id, ch] of Object.entries(STELE_CHAPTERS)) {
  ok(ch && typeof ch.title === 'string' && ch.title.length > 0, `章节标题非空: ${id}`);
  ok(Array.isArray(ch.lines) && ch.lines.length >= 1 && ch.lines.length <= 6, `章节行数 1-6: ${id} (${(ch.lines || []).length})`);
  ok(ch.lines.every((l) => typeof l === 'string' && l.length > 0), `章节行文均为非空字符串: ${id}`);
  ok(VALID_DIMS.includes(ch.dim), `dim 字段合法: ${id} (${ch.dim})`);
  byDim[ch.dim] = (byDim[ch.dim] || 0) + 1;
}
ok(byDim.aether === 12, `天域 12 章（含回响碑）（${byDim.aether}）`);
ok(byDim.nether === 5, `下界 5 章（含回响碑）（${byDim.nether}）`);
// B53 R4：主世界新增「潮工纪」一章（断坊碑）——既有雨土纪 3 章不动，末地仍 2 章
ok(byDim.overworld === 5 && byDim.end === 3, `主世界 5 章（雨土纪 3 + 潮工纪 1 + 回响 1）/ 末地 3 章（实际 ${byDim.overworld}/${byDim.end}）`);
ok(!!STELE_CHAPTERS.tideworks && STELE_CHAPTERS.tideworks.dim === 'overworld', '潮工纪章节在场（B53 R4）');
const EMBER_IDS = ['ember_sinking', 'ember_hearth', 'ember_sooted', 'ember_mourning'];
for (const id of EMBER_IDS) ok(!!STELE_CHAPTERS[id], `烬火纪章节在场: ${id}`);
ok(!!STELE_CHAPTERS.prologue && !!STELE_CHAPTERS.renewal, '天域既有章节未被破坏（prologue/renewal）');

// ── ⑤ 无字碑回落 ──
ok(STELE_BLANK && typeof STELE_BLANK.title === 'string' && Array.isArray(STELE_BLANK.lines), 'STELE_BLANK 在场（未注册石碑回落）');

// ── ⑥ 数据面：章节数与章 id 无分隔符冲突（steleChapterAt 以 ',' 连接键）──
for (const id of Object.keys(STELE_CHAPTERS)) {
  ok(!id.includes(','), `章节 id 不含 ','（注册表键格式安全）: ${id}`);
}
});

// ── nether-structures ────────────────────────────────────────────────────────
await isolated(async () => {
// 潮火之炉回归（世界观批次 N2，node 直跑，无需服务器）
// 断言：
//   ① 结构类型注册 + 维度作用域（主世界/末地生成器不求解）
//   ② 选址漏斗：±2 cell 扫描（双 seed）至少一例
//   ③ 结构落地：下界砖招牌方块 / 炉膛岩浆块 / 长明灯石在位
//   ④ 箱子三向一致：meta.chests ↔ chest 方块 ↔ sm.chests
//   ⑤ 石碑三向一致：meta.steles ↔ ember_stele 方块 ↔ sm.steles（炉火/熏黑/哀鸣）
//   ⑥ 要塞碑位（N2 追加）：ember_sinking 就位且不破坏既有箱子声明（4 处）
//   ⑦ loot：tidefire_hearth 表确定性 + mourn_tear FORCED 必出
//   ⑧ 双次求解确定性：blocks 逐字节一致
const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
const { chestLoot } = await import('../src/world/loot.js');
const { STELE_CHAPTERS: steleChapters } = await import('../src/world/steles.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

// ① 维度作用域
{
  const owGen = new TerrainGenerator(42);
  const eGen = new EndGenerator(42);
  ok(!owGen.structureManager.ensureRecord('tidefire_hearth', 0, 0), '主世界不应求解 tidefire_hearth');
  ok(!eGen.structureManager.ensureRecord('tidefire_hearth', 0, 0), '末地不应求解 tidefire_hearth');
}

const sig = (r) => r.blocks.map(b => b.join(',')).join('|') + '#' + JSON.stringify(r.meta.chests) + '#' + JSON.stringify(r.meta.steles || []);

for (const seed of SEEDS) {
  const gen = new NetherGenerator(seed);

  // ② 选址漏斗：cell24 → ±2 cell 扫描
  let found = null;
  const R = 2;
  outer:
  for (let cx = -R; cx <= R; cx++) {
    for (let cz = -R; cz <= R; cz++) {
      const rec = gen.structureManager.ensureRecord('tidefire_hearth', cx, cz);
      if (rec) { found = rec; break outer; }
    }
  }
  ok(!!found, `seed=${seed} 扫描区未找到 tidefire_hearth（选址门过严或密度参数改动）`);

  // ③④⑤ 落地与三向一致
  const NB = BlockRegistry.getId('nether_bricks');
  const MG = BlockRegistry.getId('magma_block');
  const GS = BlockRegistry.getId('glowstone');
  const CH = BlockRegistry.getId('chest');
  const ES = BlockRegistry.getId('ember_stele');
  {
    const rec = found;
    const touched = new Map();
    const chunkAt = (x, z) => {
      const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
      const k = cx + ',' + cz;
      if (!touched.has(k)) { const c = new Chunk(cx, cz); gen.generateChunk(c); touched.set(k, c); }
      return touched.get(k);
    };
    const blockAt = (x, y, z) => {
      const c = chunkAt(x, z);
      return c.get(((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE, y, ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE);
    };
    // 招牌方块落地：下界砖 / 岩浆块 / 荧石
    const count = (id) => rec.blocks.filter(b => b[3] === id && blockAt(b[0], b[1], b[2]) === id).length;
    ok(count(NB) >= 60, `seed=${seed} 下界砖落地不足: ${count(NB)}`);
    ok(count(MG) >= 9, `seed=${seed} 炉膛岩浆块不足: ${count(MG)}`);
    ok(count(GS) >= 4, `seed=${seed} 长明灯石不足: ${count(GS)}`);
    // 箱子三向
    for (const c of rec.meta.chests) {
      ok(c[3] === 'tidefire_hearth', `未知 loot 表: ${c[3]}`);
      ok(blockAt(c[0], c[1], c[2]) === CH, `chest 方块缺失 @(${c[0]},${c[1]},${c[2]})`);
      ok(gen.structureManager.chests.get(c[0] + ',' + c[1] + ',' + c[2]) === c[3],
        `sm.chests 注册缺失 @(${c[0]},${c[1]},${c[2]})`);
    }
    ok(rec.meta.chests.length === 2, `炉侧房箱数应为 2 (${rec.meta.chests.length})`);
    // 石碑三向（烬火纪 3 章）
    ok(rec.meta.steles.length === 3, `烬纹石碑应为 3 块 (${rec.meta.steles.length})`);
    for (const s of rec.meta.steles) {
      ok(!!steleChapters[s[3]] && steleChapters[s[3]].dim === 'nether', `未知/非下界章节: ${s[3]}`);
      ok(blockAt(s[0], s[1], s[2]) === ES, `ember_stele 方块缺失 @(${s[0]},${s[1]},${s[2]})`);
      ok(gen.structureManager.steles.get(s[0] + ',' + s[1] + ',' + s[2]) === s[3],
        `sm.steles 注册缺失 @(${s[0]},${s[1]},${s[2]})`);
    }
    const chapterSet = rec.meta.steles.map(s => s[3]).sort().join(',');
    ok(chapterSet === 'ember_hearth,ember_mourning,ember_sooted', `碑文章节组合 (${chapterSet})`);
  }

  // ⑧ 双次求解确定性：第二个生成器 ensureRecord 同 cell 后 sig 对拍
  {
    const gen2 = new NetherGenerator(seed);
    const R2 = 2;
    let again = null;
    outer2:
    for (let cx = -R2; cx <= R2; cx++) {
      for (let cz = -R2; cz <= R2; cz++) {
        const rec2 = gen2.structureManager.ensureRecord('tidefire_hearth', cx, cz);
        if (rec2) { again = rec2; break outer2; }
      }
    }
    ok(!!again, `seed=${seed} 第二次求解未命中`);
    if (again) ok(sig(again) === sig(found), `seed=${seed} 双次求解不一致`);
  }

  // ⑥ 要塞碑位（N2 追加，同 seed 同生成器内扫描）
  let fort = null;
  const FR = 2;
  outerFort:
  for (let cx = -FR; cx <= FR; cx++) {
    for (let cz = -FR; cz <= FR; cz++) {
      const rec = gen.structureManager.ensureRecord('fortress', cx, cz);
      if (rec) { fort = rec; break outerFort; }
    }
  }
  ok(!!fort, `seed=${seed} 扫描区未找到 fortress（回归基线破坏）`);
  ok(fort.meta.chests.length === 4, `seed=${seed} fortress 箱子仍为 4 处 (${fort.meta.chests.length})`);
  ok(fort.meta.steles.length === 1 && fort.meta.steles[0][3] === 'ember_sinking',
    `seed=${seed} fortress 碑位 ember_sinking 缺失`);
  {
    const ES = BlockRegistry.getId('ember_stele');
    const s = fort.meta.steles[0];
    const touched = new Map();
    const chunkAt = (x, z) => {
      const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
      const k = cx + ',' + cz;
      if (!touched.has(k)) { const c = new Chunk(cx, cz); gen.generateChunk(c); touched.set(k, c); }
      return touched.get(k);
    };
    const blockAt = (x, y, z) => chunkAt(x, z).get(((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE, y, ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE);
    ok(blockAt(s[0], s[1], s[2]) === ES, `fortress ember_stele 方块缺失 @(${s[0]},${s[1]},${s[2]})`);
    ok(gen.structureManager.steles.get(s[0] + ',' + s[1] + ',' + s[2]) === 'ember_sinking', 'fortress sm.steles 注册缺失');
  }

  // ⑦ loot：确定性 + FORCED 必出
  const t = found.meta.chests[0];
  const a = chestLoot(seed, 'tidefire_hearth', t[0], t[1], t[2]);
  const b = chestLoot(seed, 'tidefire_hearth', t[0], t[1], t[2]);
  ok(JSON.stringify(a) === JSON.stringify(b), 'tidefire_hearth 表两次生成逐字节一致');
  const names = a.filter(Boolean).map(i => i.name);
  ok(names.includes('mourn_tear'), `mourn_tear FORCED 未必出 (${names.join(',')})`);
  ok(a.filter(Boolean).filter(i => i.name === 'mourn_tear').every(i => i.count >= 1 && i.count <= 2), 'mourn_tear 数量 1-2');
}
});

// ── end-islands ────────────────────────────────────────────────────────
await isolated(async () => {
// 末地外岛锚点场地形回归（node 直跑，无需服务器）
// 断言：
//   ① 外岛群系在场：末地高原 + 末地碎岛（±640 扫描，双 seed）
//   ② 群系密度带宽（锚点场参数改动过严/过密的回归线）
//   ③ outerAnchors 锚点表：确定性 / 角度有序 / 全部在主岛外
//   ④ 群系→方块单一来源：getBiome 列的区块填充与 _outerSpan 轮廓一致
//   ⑤ 群系分界单调：end_highlands ⇔ 岛基准半径 ≥ HIGHLANDS_MIN_R
//   ⑥ biomeNames 四项完备（InfoBar 显示依赖）
//   ⑦ 主岛不动：原点列仍为 main_island（出生/柱环/龙战链依赖）
//   ⑧ 单区块生成耗时预算
const { Chunk } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { EndGenerator, HIGHLANDS_MIN_R } = await import('../src/world/dimensions/end.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

const ES = BlockRegistry.getId('end_stone');

for (const seed of SEEDS) {
  const gen = new EndGenerator(seed);

  // ① 群系在场 + ② 密度带宽（±640 列扫描，步 16）
  let highlands = 0, small = 0, total = 0;
  for (let x = -640; x <= 640; x += 16) {
    for (let z = -640; z <= 640; z += 16) {
      total++;
      const b = gen.getBiome(x, z);
      if (b === 'end_highlands') highlands++;
      else if (b === 'small_end_islands') small++;
    }
  }
  ok(highlands > 0, `[end] seed=${seed} ±640 未见末地高原（锚点场密度改动过严？）`);
  ok(small > 0, `[end] seed=${seed} ±640 未见末地碎岛`);
  const hp = highlands / total, sp = small / total;
  ok(hp > 0.04 && hp < 0.30, `[end] seed=${seed} 高原列占比 ${hp.toFixed(3)} 超出带宽 [0.04, 0.30]`);
  ok(sp > 0.005 && sp < 0.15, `[end] seed=${seed} 碎岛列占比 ${sp.toFixed(3)} 超出带宽 [0.005, 0.15]`);

  // ③ 锚点表：确定性（双生成器逐项深比较）/ 角度有序 / 全部在主岛外
  const a1 = gen.outerAnchors();
  const a2 = new EndGenerator(seed).outerAnchors();
  ok(a1.length >= 4, `[end] seed=${seed} 外圈锚点仅 ${a1.length} 个（折跃门映射候选不足）`);
  const sig = (a) => a.map((p) => `${p.x},${p.z},${p.rad},${p.top}`).join('|');
  ok(sig(a1) === sig(a2), `[end] seed=${seed} outerAnchors 不确定`);
  for (let i = 1; i < a1.length; i++) {
    ok(Math.atan2(a1[i - 1].z, a1[i - 1].x) <= Math.atan2(a1[i].z, a1[i].x),
      `[end] seed=${seed} outerAnchors 未按角度排序 @${i}`);
  }
  for (const a of a1) {
    ok(Math.hypot(a.x, a.z) > 100, `[end] seed=${seed} 锚点 (${a.x},${a.z}) 落在主岛范围 (r=${Math.hypot(a.x, a.z).toFixed(0)})`);
    ok(a.rad >= 24 && a.rad <= 40 && a.top >= 55 && a.top <= 74, `[end] seed=${seed} 锚点参数越界: ${JSON.stringify(a)}`);
  }

  // ④ 群系→方块单一来源 + ⑤ 分界单调：抽样外岛列，区块填充与 span 一致
  let checked = 0;
  for (let x = -640; x <= 640 && checked < 10; x += 16) {
    for (let z = -640; z <= 640 && checked < 10; z += 16) {
      const b = gen.getBiome(x, z);
      if (b !== 'end_highlands' && b !== 'small_end_islands') continue;
      const span = gen._outerSpan(x, z);
      ok(!!span, `[end] seed=${seed} getBiome=${b} 但 _outerSpan=null @(${x},${z})`);
      const wantHigh = span.rad >= HIGHLANDS_MIN_R;
      ok(wantHigh === (b === 'end_highlands'),
        `[end] seed=${seed} 群系分界与 rad=${span.rad} 不一致 @(${x},${z}): ${b}`);
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      const c = new Chunk(cx, cz);
      gen.generateChunk(c);
      const lx = x - cx * 16, lz = z - cz * 16;
      let solid = 0;
      for (let y = Math.max(0, span.bottom); y <= span.top; y++) {
        if (c.get(lx, y, lz) === ES) solid++;
      }
      const thickness = span.top - Math.max(0, span.bottom) + 1;
      ok(solid === thickness,
        `[end] seed=${seed} 外岛列 @(${x},${z}) 填充 ${solid}/${thickness} 与轮廓不符（getBiome 与 generateChunk 非同源）`);
      checked++;
    }
  }
  ok(checked >= 6, `[end] seed=${seed} 外岛抽样列不足（${checked}）`);

  // ⑥ biomeNames 四项完备
  for (const k of ['main_island', 'end_highlands', 'small_end_islands', 'void']) {
    ok(typeof gen.biomeNames[k] === 'string' && gen.biomeNames[k].length > 0,
      `[end] seed=${seed} biomeNames 缺少 ${k}`);
  }

  // ⑦ 主岛不动：原点列主岛 + 主岛方块仍在
  ok(gen.getBiome(0, 0) === 'main_island', `[end] seed=${seed} 原点列不再是主岛`);
  const c0 = new Chunk(0, 0);
  gen.generateChunk(c0);
  let hasES = false;
  for (let i = 0; i < c0.blocks.length; i++) if (c0.blocks[i] === ES) { hasES = true; break; }
  ok(hasES, `[end] seed=${seed} 原点区块无 end_stone（主岛被误改？）`);
}

// ⑧ 耗时预算
{
  const gen = new EndGenerator(SEEDS[0]);
  const c = new Chunk(0, 0);
  const t0 = performance.now();
  gen.generateChunk(c);
  const ms = performance.now() - t0;
  ok(ms < 30, `[end] 单区块生成耗时异常: ${ms.toFixed(1)}ms`);
}
});

// ── end-steles ────────────────────────────────────────────────────────
await isolated(async () => {
// 末地·无潮彼岸基石（世界观批次 E1）内容回归（node 直跑，无需服务器）
// 断言：
//   ① 界纹石碑方块注册完备：displayName / 不可破坏 / stele 家族标记 / SVG 键 / 追加纪律（id > moss_stele）
//   ② 彼岸碑文 2 章：dim='end'；全章 dim 计数 天域9/下界4/主世界3/末地2
//   ③ 潜影盒 / 鞘翅 / 紫颂 lore（拾遗者体系重释，§3.4）
//   ④ 龙刻意留白：末地碑文不直写龙（碑文不写满）
//   ⑤ 行文纪律（全表兜底）
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { STELE_CHAPTERS } = await import('../src/world/steles.js');
const { ok, finish } = await import('./harness.mjs');

// ── ① 界纹石碑 ──
const stele = BlockRegistry.getByName('end_stele');
ok(!!stele, '方块注册: end_stele');
ok(stele.displayName === '界纹石碑', `displayName: end_stele (${stele.displayName})`);
ok(stele.hardness === -1, 'end_stele 不可破坏（-1，石碑家族同档）');
ok(stele.stele === true, 'end_stele 挂石碑家族标记（右键阅读走 targetDef.stele）');
ok(BlockSVGDefinitions.end_stele !== undefined, 'SVG 纹理键在场: end_stele');
ok(stele.id > BlockRegistry.getId('moss_stele'), '追加纪律: end_stele id > moss_stele（append-only）');
ok(getItemCategory('end_stele') === 'functional', '创造分类 functional（end_stele）');

// ── ② 彼岸碑文 2 章 ──
const END_IDS = ['end_gleaner', 'end_watch'];
const END_TITLES = { end_gleaner: '拾遗', end_watch: '守望' };
for (const id of END_IDS) {
  const ch = STELE_CHAPTERS[id];
  ok(!!ch, `彼岸碑文章节在场: ${id}`);
  ok(ch.dim === 'end', `章节 dim=end: ${id} (${ch.dim})`);
  ok(ch.title === END_TITLES[id], `章节标题: ${id} (${ch.title})`);
}
const byDim = {};
for (const [id, ch] of Object.entries(STELE_CHAPTERS)) {
  byDim[ch.dim] = (byDim[ch.dim] || 0) + 1;
}
ok(byDim.aether === 12, `天域 12 章（含回响碑）（${byDim.aether}）`);
ok(byDim.nether === 5, `下界 5 章（含回响碑）（${byDim.nether}）`);
// B53 R4：主世界 +1（潮工纪）；末地计数仍 2 章
ok(byDim.overworld === 5, `主世界 5 章（雨土纪 + 潮工纪 + 回响碑）（${byDim.overworld}）`);
ok(byDim.end === 3, `末地 3 章（含回响碑）（${byDim.end}）`);

// ── ③ 潜影盒 / 鞘翅 / 紫颂 lore ──
const elytra = ItemRegistry.getByName('elytra');
ok(!!elytra, '物品注册: elytra');
ok(Array.isArray(elytra.lore) && elytra.lore.length === 2, '鞘翅 lore 2 行');
ok(elytra.lore.some((l) => l.includes('拾遗者')), '鞘翅 lore 扣膜翼来历（拾遗者滑过界壁）');
const chorus = ItemRegistry.getByName('chorus_fruit');
ok(!!chorus, '物品注册: chorus_fruit');
ok(Array.isArray(chorus.lore) && chorus.lore.length === 2, '紫颂果 lore 2 行');
ok(chorus.lore.some((l) => l.includes('种子')), '紫颂果 lore 扣彼岸种子');
ok(chorus.food === 4, '紫颂果 food 数值未被 lore 破坏（4）');
const shulker = BlockRegistry.getByName('shulker_box');
ok(!!shulker, '方块注册: shulker_box');
ok(Array.isArray(shulker.lore) && shulker.lore.length === 2, '潜影盒方块 lore 2 行');
ok(shulker.lore.some((l) => l.includes('行囊')), '潜影盒 lore 扣拾遗者行囊（仅 lore，机制不动）');
ok(shulker.hardness === 2, '潜影盒 hardness 未被 lore 破坏（2）');

// ── ④ 龙刻意留白 ──
const endText = JSON.stringify([STELE_CHAPTERS.end_gleaner, STELE_CHAPTERS.end_watch]);
ok(!endText.includes('龙'), '末地碑文不直写龙（§3.4 碑文不写满）');
ok(!endText.includes('末影龙'), '末地碑文不写末影龙全名（留白纪律）');

// ── ⑤ 行文纪律（全表兜底）──
const VALID_DIMS = ['aether', 'nether', 'overworld', 'end'];
for (const [id, ch] of Object.entries(STELE_CHAPTERS)) {
  ok(typeof ch.title === 'string' && ch.title.length > 0, `标题非空: ${id}`);
  ok(Array.isArray(ch.lines) && ch.lines.length >= 1 && ch.lines.length <= 6, `行数 1-6: ${id}`);
  ok(ch.lines.every((l) => typeof l === 'string' && l.length > 0), `行文非空: ${id}`);
  ok(!id.includes(','), `章节 id 不含 ',': ${id}`);
  ok(VALID_DIMS.includes(ch.dim), `dim 字段合法: ${id} (${ch.dim})`);
}
});

// ── end-structures ────────────────────────────────────────────────────────
await isolated(async () => {
// 拾遗者石环 + 主岛守望界碑回归（世界观批次 E2，node 直跑，无需服务器）
// 断言：
//   ① 密度预案：cell 14 / attempts 2 / chance 0.5 / salt 7268；dims ['end']
//   ② 维度作用域：下界/主世界生成器不求解 gleaner_ring
//   ③ 选址门控：非高原群系（main_island/small_end_islands/void）place 一律 -1
//   ④ 选址漏斗（×2 seed）：外环 cell 扫描至少一例石环
//   ⑤ 石环落地：界碑三向一致（end_gleaner）/ 箱三向一致（gleaner_ring 表）/ 碎岛柱环 / 卫星碎岛
//   ⑥ structureNameAt：环心报「拾遗者石环」
//   ⑦ 双次求解确定性：blocks+meta 逐字节一致（同 seed 两生成器对拍）
//   ⑧ 主岛守望界碑：(26,top+1,26) 硬编码位 end_stele 方块 + sm.steles 注册 end_watch；
//      decorate=false 探针不注册（防递归污染）
//   ⑨ 不变量绊线：折跃门内缘半径 / 高原分界半径未被本批改动
//   ⑩ i18n 盲区键：「拾遗者石环」（structureNameAt 返回值，动态扫描盲区）×10 包在场
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { EndGenerator, GATEWAY_INNER_R, HIGHLANDS_MIN_R } = await import('../src/world/dimensions/end.js');
const { chestLoot } = await import('../src/world/loot.js');
const { GLEANER_RING_DEF } = await import('../src/world/structures/gleaner_ring.js');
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

const SEEDS = [42, 20250903];

const sig = (r) => r.blocks.map((b) => b.join(',')).join('|') + '#' + JSON.stringify(r.meta);
const id = (n) => BlockRegistry.getId(n);

// ① 密度预案
ok(GLEANER_RING_DEF.cell === 14 && GLEANER_RING_DEF.attempts === 2 && GLEANER_RING_DEF.chance === 0.5
  && GLEANER_RING_DEF.salt === 7268, `密度预案 cell14/att2/chance0.5/salt7268 (${GLEANER_RING_DEF.cell}/${GLEANER_RING_DEF.attempts}/${GLEANER_RING_DEF.chance}/${GLEANER_RING_DEF.salt})`);
ok(Array.isArray(GLEANER_RING_DEF.dims) && GLEANER_RING_DEF.dims.length === 1 && GLEANER_RING_DEF.dims[0] === 'end', "dims ['end']");
ok(typeof GLEANER_RING_DEF.place === 'function' && typeof GLEANER_RING_DEF.solve === 'function', 'place/solve 均为函数（无 anchorForCell 覆盖，管理器概率门生效）');

// ② 维度作用域
{
  const nGen = new NetherGenerator(42);
  const tGen = new TerrainGenerator(42);
  ok(!nGen.structureManager.ensureRecord('gleaner_ring', 0, 0), '下界不应求解 gleaner_ring');
  ok(!tGen.structureManager.ensureRecord('gleaner_ring', 0, 0), '主世界不应求解 gleaner_ring');
}

// ③ 选址门控：非高原群系一律拒绝（biome 门先于临时区块探测）
{
  for (const biome of ['main_island', 'small_end_islands', 'void']) {
    const fake = { getBiome: () => biome };
    ok(GLEANER_RING_DEF.place(fake, 800, 800) === -1, `非高原拒绝: ${biome}`);
  }
}

// ④-⑥ 选址漏斗 + 落地 + 名称（×2 seed）
for (const seed of SEEDS) {
  const gen = new EndGenerator(seed);
  const sm = gen.structureManager;

  let found = null;
  outer:
  for (let cx = 2; cx <= 8; cx++) {
    for (let cz = 2; cz <= 8; cz++) {
      const rec = sm.ensureRecord('gleaner_ring', cx, cz);
      if (rec) { found = rec; break outer; }
    }
  }
  ok(!!found, `seed=${seed} 外环扫描区未找到 gleaner_ring（高原门控过严或密度参数改动）`);
  if (!found) continue;
  const rec = found;

  // ⑤ 石环落地：签名方块计数 + 三向注册
  const count = {};
  for (const b of rec.blocks) count[b[3]] = (count[b[3]] || 0) + 1;
  ok((count[id('end_stele')] || 0) === 1, `界纹石碑 ×1 (${count[id('end_stele')] || 0})`);
  ok((count[id('end_stone_bricks')] || 0) >= 8, `碎岛柱环砖石在位 (${count[id('end_stone_bricks')] || 0})`);
  ok((count[id('end_stone')] || 0) >= 10, `末地石底座/卫星碎岛在位 (${count[id('end_stone')] || 0})`);
  ok((count[id('chest')] || 0) === 1, `存物箱 ×1 (${count[id('chest')] || 0})`);
  ok((count[id('chorus_flower')] || 0) === 2, `卫星碎岛紫颂 ×2 (${count[id('chorus_flower')] || 0})`);

  {
    const [x, y, z, chapter] = rec.meta.steles[0];
    ok(chapter === 'end_gleaner', `碑章 end_gleaner (${chapter})`);
    ok(rec.blocks.some((b) => b[0] === x && b[1] === y && b[2] === z && b[3] === id('end_stele')), '界碑方块在声明坐标（环心圆台上）');
    ok(sm.steles.get(x + ',' + y + ',' + z) === 'end_gleaner', 'sm.steles 注册一致');
    ok(y === rec.groundY, `碑立于圆台上（groundY） (${y})`);
  }
  {
    const [x, y, z, table] = rec.meta.chests[0];
    ok(table === 'gleaner_ring', `箱表名 gleaner_ring (${table})`);
    ok(rec.blocks.some((b) => b[0] === x && b[1] === y && b[2] === z && b[3] === id('chest')), '箱方块在声明坐标');
    ok(sm.chests.get(x + ',' + y + ',' + z) === 'gleaner_ring', 'sm.chests 注册一致');
    const loot = chestLoot(seed, 'gleaner_ring', x, y, z);
    const items = loot.filter(Boolean);
    ok(items.length > 0, `箱表可开出物品 (${items.length} 组)`);
    ok(items.every((s) => s && s.name && s.count >= 1), '箱表条目结构合法');
  }
  ok(rec.blocks.every((b) => Math.abs(b[0] - rec.ax) <= 20 && Math.abs(b[2] - rec.az) <= 20), '方块均在锚点 ±20 内（环体规模不失控）');
  ok(rec.blocks.every((b) => b[1] >= 30 && b[1] <= 96), '方块高度在末地外岛合理域');

  // ⑥ structureNameAt：环心报「拾遗者石环」
  ok(sm.structureNameAt(rec.ax, rec.az) === '拾遗者石环', `structureNameAt 环心 = 拾遗者石环 (${sm.structureNameAt(rec.ax, rec.az)})`);

  // ⑦ 双次求解确定性（新生成器同 seed 对拍）
  {
    const gen2 = new EndGenerator(seed);
    let rec2 = null;
    for (let cx = 2; cx <= 8 && !rec2; cx++) {
      for (let cz = 2; cz <= 8 && !rec2; cz++) {
        rec2 = gen2.structureManager.ensureRecord('gleaner_ring', cx, cz);
      }
    }
    ok(!!rec2 && sig(rec2) === sig(rec), '同 seed 两生成器求解逐字节一致');
  }
}

// ⑧ 主岛守望界碑（×2 seed）：块写入 + 注册；探针路径不注册
for (const seed of SEEDS) {
  const gen = new EndGenerator(seed);
  const span = gen._islandSpan(26, 26);
  ok(!!span, `seed=${seed} (26,26) 在主岛内（守望碑位有效）`);
  if (!span) continue;
  const c = new Chunk(1, 1);
  gen.generateChunk(c, true);
  const lx = 26 - 16, lz = 26 - 16;
  ok(c.get(lx, span.top + 1, lz) === id('end_stele'), `守望碑方块在 (26,${span.top + 1},26)`);
  ok(gen.structureManager.steles.get(`26,${span.top + 1},26`) === 'end_watch', 'sm.steles 注册 end_watch');
  // 周边无柱环冲突绊线：Build 20 ① 四格形制——碑座=紫珀底座、碑列完整、下方仍是主岛末地石
  ok(c.get(lx, span.top, lz) === id('purpur_block'), '碑座为紫珀底座（Build 20 ① 四格形制）');
  ok(c.get(lx, span.top + 2, lz) === id('glowstone') && c.get(lx, span.top + 3, lz) === id('purpur_block'),
    '碑列荧石/顶帽完整（四格形制）');
  ok(c.get(lx, span.top - 1, lz) === id('end_stone'), '碑位下方为主岛末地石（未被黑曜石柱覆盖）');

  const gen2 = new EndGenerator(seed);
  const c2 = new Chunk(1, 1);
  gen2.generateChunk(c2, false);
  ok(gen2.structureManager.steles.size === 0, 'decorate=false 选址/出生探针不注册碑章（防递归污染）');
}

// ⑨ 不变量绊线：本批不得改动折跃门/群系边界常量
ok(GATEWAY_INNER_R === 50, `折跃门内缘半径不变 (${GATEWAY_INNER_R})`);
ok(HIGHLANDS_MIN_R === 28, `高原分界半径不变 (${HIGHLANDS_MIN_R})`);

// ⑩ i18n 盲区键：structureNameAt 返回值 ×10 包在场
for (const [loc, pack] of Object.entries({ 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt })) {
  ok(Object.prototype.hasOwnProperty.call(pack, '拾遗者石环'), `[${loc}] 盲区键在场: 拾遗者石环`);
}
});

// ── end-city ────────────────────────────────────────────────────────
await isolated(async () => {
// 末地城结构回归（node 直跑，无需服务器）
// 断言：
//   ① 末地城方块注册：紫珀/末地砖/紫颂（textures 与 SVG 一致性）
//   ② 潜影贝类型注册：stationary / 属性 / 掉落 / 部件盒 / 皮肤
//   ③ 选址漏斗：±2 cell 扫描（双 seed）找到末地城记录；仅 end 维度参与
//   ④ 结构落地：底台/塔身/战利品房方块进区块；紫颂花园；bbox 一致
//   ⑤ 箱子三向一致：meta.chests ↔ chest 方块 ↔ sm.chests 注册（end_city/end_ship 表）
//   ⑥ loot：末地城三表确定性 + 船长箱鞘翅必出 + 旧表（fortress）内容不受 forced 改动影响
//   ⑦ 末地城确定性：双次求解 blocks 逐字节一致
const { World } = await import('../src/core/World.js');
const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { chestLoot } = await import('../src/world/loot.js');
const { MobTypes, generateMobSkinSVGs } = await import('../src/entity/MobTextures.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

// ① 方块注册
for (const name of ['purpur_block', 'purpur_pillar', 'end_stone_bricks', 'chorus_plant', 'chorus_flower']) {
  const id = BlockRegistry.getId(name);
  ok(!!BlockRegistry.getById(id), `方块 ${name} 未注册`);
}
{
  const pillar = BlockRegistry.getById(BlockRegistry.getId('purpur_pillar'));
  ok(pillar.top === 'purpur_pillar_top' && pillar.side === 'purpur_pillar_side' && pillar.bottom === 'purpur_pillar_top',
    'purpur_pillar 纹理字段缺失（多面方块必须显式声明，防图集 fallback）');
}

// ② 潜影贝注册
{
  const sh = MobTypes.shulker;
  ok(!!sh, 'MobTypes.shulker 未注册');
  ok(sh.displayName === '潜影贝' && sh.stationary === true, '潜影贝 stationary/displayName 异常');
  ok(sh.health === 30 && sh.damage >= 3, '潜影贝属性异常');
  ok(sh.drops.some(d => d.name === 'shulker_shell'), '潜影贝掉落缺少 shulker_shell');
  ok(ItemRegistry.getByName('shulker_shell'), 'shulker_shell 物品未注册');
  ok(ItemRegistry.getByName('elytra'), 'elytra 物品未注册');
  ok(ItemRegistry.getByName('chorus_fruit').food > 0, 'chorus_fruit 缺 food 字段');
  const parts = sh.model.parts;
  ok(parts.length === 2, '潜影贝部件应为壳+底座');
  for (const p of parts) {
    const [x0, y0, z0, x1, y1, z1] = p.box;
    ok(x1 > x0 && y1 > y0 && z1 > z0 && y1 <= sh.height + 0.06, `潜影贝部件 ${p.name} 盒无效`);
  }
  ok(typeof generateMobSkinSVGs().shulker === 'string', '潜影贝皮肤未生成');
}

// ③④⑤⑥⑦ 共用：真末地生成器（结构经 catalog 注册）
for (const seed of SEEDS) {
  const gen = new EndGenerator(seed);
  // ③ 选址：±3 cell 扫描（cell=16 区块=256 格）找城（主岛外真空区需跳过近距 cell）
  let rec = null;
  const CELL = 16 * CHUNK_SIZE;
  outer:
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      rec = gen.structureManager.ensureRecord('end_city', cx, cz);
      if (rec) break outer;
    }
  }
  ok(!!rec, `seed=${seed} ±3 cell 未找到末地城（选址门过严或密度参数改动）`);

  // ③b 维度作用域：主世界/下界生成器不求解 end_city
  const owGen = new TerrainGenerator(seed);
  ok(!owGen.structureManager.ensureRecord('end_city', 0, 0), '主世界不应求解末地城（dims 过滤失效）');
  const nGen = new NetherGenerator(seed);
  ok(!nGen.structureManager.ensureRecord('end_city', 0, 0), '下界不应求解末地城（dims 过滤失效）');

  // ④ 结构落地：底台 end_stone_bricks / 塔身 purpur_block 进区块
  const EB = BlockRegistry.getId('end_stone_bricks');
  const PB = BlockRegistry.getId('purpur_block');
  const CF = BlockRegistry.getId('chorus_flower');
  const CH = BlockRegistry.getId('chest');
  const touched = new Map(); // "cx,cz" -> chunk
  const chunkAt = (x, z) => {
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const k = cx + ',' + cz;
    if (!touched.has(k)) { const c = new Chunk(cx, cz); gen.generateChunk(c); touched.set(k, c); }
    return touched.get(k);
  };
  const blockAt = (x, y, z) => {
    const c = chunkAt(x, z);
    return c.get(((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE, y, ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE);
  };
  let ebCount = 0, pbCount = 0, cfCount = 0, chestCount = 0;
  for (const [x, y, z, id] of rec.blocks) {
    if (id === EB) ebCount++;
    if (id === PB) pbCount++;
    if (id === CF) cfCount++;
    if (id === CH) chestCount++;
  }
  ok(ebCount >= 100, `底台末地砖不足: ${ebCount}`);
  ok(pbCount >= 80, `塔身紫珀不足: ${pbCount}`);
  ok(cfCount >= 4, `紫颂花不足: ${cfCount}`);
  ok(chestCount === rec.meta.chests.length, `chest 方块 ${chestCount} 与声明 ${rec.meta.chests.length} 不一致`);
  // 落地抽查：底台四角 + 中心
  const y0 = rec.groundY - 1;
  for (const [tx, tz] of [[rec.ax - 6, rec.az - 6], [rec.ax + 6, rec.az + 6], [rec.ax, rec.az]]) {
    ok(blockAt(tx, y0, tz) === EB, `底台未落地 @(${tx},${y0},${tz})`);
  }
  // 落地抽查：战利品房门洞（东侧）为空气
  ok(blockAt(rec.ax + 4, rec.groundY + 9, rec.az) === 0, '战利品房东门未开洞');

  // ⑤ 箱子三向一致
  for (const c of rec.meta.chests) {
    ok(c[3] === 'end_city' || c[3] === 'end_ship' || c[3] === 'end_ship_captain',
      `未知 loot 表: ${c[3]}`);
    ok(blockAt(c[0], c[1], c[2]) === CH, `chest 方块缺失 @(${c[0]},${c[1]},${c[2]})`);
    ok(gen.structureManager.chests.get(c[0] + ',' + c[1] + ',' + c[2]) === c[3],
      `sm.chests 注册缺失 @(${c[0]},${c[1]},${c[2]})`);
  }

  // ⑤b 潜影贝点位在城内
  for (const [x, , z] of rec.meta.shulkerSpawns) {
    ok(x >= rec.minX && x <= rec.maxX && z >= rec.minZ && z <= rec.maxZ, '潜影贝点位越出 bbox');
  }

  // ⑦ 确定性：重新求解（新缓存）逐字节一致（同扫描序找到同一城）
  const gen2 = new EndGenerator(seed);
  let rec2 = null;
  outer2:
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      rec2 = gen2.structureManager.ensureRecord('end_city', cx, cz);
      if (rec2) break outer2;
    }
  }
  const sig = (r) => r.blocks.map(b => b.join(',')).join('|') + '#' + JSON.stringify(r.meta.chests);
  ok(sig(rec) === sig(rec2), `seed=${seed} 末地城双次求解不一致`);
}

// ⑥ loot：确定性 + 鞘翅保底 + 旧表不变性
{
  // 船长箱：鞘翅必出（30 个坐标全部含 elytra）
  for (let i = 0; i < 30; i++) {
    const slots = chestLoot(42, 'end_ship_captain', i * 7, 70, i * 13);
    ok(slots.some(s => s && s.name === 'elytra'), `船长箱鞘翅保底失效 @i=${i}`);
  }
  // 确定性：同坐标两次一致
  const a = chestLoot(42, 'end_city', 10, 70, 10);
  const b = chestLoot(42, 'end_city', 10, 70, 10);
  ok(JSON.stringify(a) === JSON.stringify(b), 'end_city loot 不确定');
  // 旧表不受 forced 改动影响：fortress 表不含 elytra 且条目可解析（物品或方块）
  const resolvable = (name) => !!ItemRegistry.getByName(name) || !!BlockRegistry.getById(BlockRegistry.getId(name));
  for (let i = 0; i < 10; i++) {
    const slots = chestLoot(42, 'fortress', i * 11, 70, i * 3);
    ok(!slots.some(s => s && s.name === 'elytra'), 'fortress 表不应含鞘翅（forced 污染旧表）');
    ok(slots.length === 27 && slots.every(s => s === null || (s.count >= 1 && resolvable(s.name))), 'fortress loot 结构非法');
  }
  // end_city/end_ship 表合法性
  for (const t of ['end_city', 'end_ship', 'end_ship_captain']) {
    const slots = chestLoot(42, t, 5, 70, 5);
    ok(slots.every(s => s === null || resolvable(s.name)), `${t} 表含未注册物品`);
  }
}
});

// ── aether-structures ────────────────────────────────────────────────────────
await isolated(async () => {
// 天域三结构回归（node 直跑，无需服务器）
// 断言：
//   ① 结构类型注册 + 维度作用域（主世界/下界/末地生成器不求解 aether_*）
//   ② 选址漏斗：±4 cell 扫描（双 seed）三种结构各至少一例；神殿必须在水晶秘境
//   ③ 结构落地：底台石英/塔身白桦/沉船浮空进区块；bbox 一致
//   ④ 箱子三向一致：meta.chests ↔ chest 方块 ↔ sm.chests 注册（三表）
//   ⑤ loot：三表确定性 + 条目可解析
//   ⑥ 双次求解确定性：blocks 逐字节一致
const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { AetherGenerator } = await import('../src/world/dimensions/aether.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
const { chestLoot } = await import('../src/world/loot.js');
const { STELE_CHAPTERS: steleChapters } = await import('../src/world/steles.js');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

const TYPES = ['aether_temple', 'aether_tower', 'aether_ship', 'aether_well', 'aether_gate'];

// ① 维度作用域：其他维度生成器不求解 aether_*
{
  const owGen = new TerrainGenerator(42);
  const nGen = new NetherGenerator(42);
  const eGen = new EndGenerator(42);
  for (const t of TYPES) {
    ok(!owGen.structureManager.ensureRecord(t, 0, 0), `主世界不应求解 ${t}（dims 过滤失效）`);
    ok(!nGen.structureManager.ensureRecord(t, 0, 0), `下界不应求解 ${t}（dims 过滤失效）`);
    ok(!eGen.structureManager.ensureRecord(t, 0, 0), `末地不应求解 ${t}（dims 过滤失效）`);
  }
}

const sig = (r) => r.blocks.map(b => b.join(',')).join('|') + '#' + JSON.stringify(r.meta.chests) + '#' + JSON.stringify(r.meta.steles || []);
const RES = { aether_temple: null, aether_tower: null, aether_ship: null, aether_well: null, aether_gate: null };

for (const seed of SEEDS) {
  const gen = new AetherGenerator(seed);

  // ② 选址漏斗：按类型扫描（ship/gate 网格大，半径同步放大）找到各至少一例
  const CELLS = { aether_temple: 14, aether_tower: 14, aether_ship: 32, aether_well: 12, aether_gate: 24 };
  const found = {};
  for (const t of TYPES) {
    const CELL = CELLS[t] * CHUNK_SIZE;
    const R = (t === "aether_temple" || t === "aether_tower") ? 4 : 6;
    outer:
    for (let cx = -R; cx <= R; cx++) {
      for (let cz = -R; cz <= R; cz++) {
        const rec = gen.structureManager.ensureRecord(t, cx, cz);
        if (rec) { found[t] = rec; break outer; }
      }
    }
    ok(!!found[t], `seed=${seed} 扫描区未找到 ${t}（选址门过严或密度参数改动）`);
  }

  // ②b 神殿群系门：锚点必须在水晶秘境
  ok(gen.getBiome(found.aether_temple.ax, found.aether_temple.az) === 'crystal',
    `seed=${seed} 神殿锚点不在水晶秘境（群系门失效）`);

  // ③ 结构落地 + ④ 箱子三向一致
  const QB = BlockRegistry.getId('quartz_block');
  const BP = BlockRegistry.getId('birch_planks');
  const CH = BlockRegistry.getId('chest');
  for (const t of TYPES) {
    const rec = found[t];
    const touched = new Map();
    const chunkAt = (x, z) => {
      const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
      const k = cx + ',' + cz;
      if (!touched.has(k)) { const c = new Chunk(cx, cz); gen.generateChunk(c); touched.set(k, c); }
      return touched.get(k);
    };
    const blockAt = (x, y, z) => {
      const c = chunkAt(x, z);
      return c.get(((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE, y, ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE);
    };
    // 落地抽查：每类结构的招牌方块在布局坐标处可读回
    const SB = BlockRegistry.getId('stone_bricks');
    const WC = BlockRegistry.getId('wind_current');
    const want = t === 'aether_temple' ? QB : t === 'aether_tower' ? BP : t === 'aether_ship' ? BP
      : t === 'aether_well' ? WC : QB;
    let hits = 0;
    for (const [x, y, z, id] of rec.blocks) {
      if (id === want && blockAt(x, y, z) === want) hits++;
    }
    ok(hits >= 20, `seed=${seed} ${t} 招牌方块落地不足: ${hits}/${rec.blocks.length}`);
    // 落地抽查：全部声明 chest 方块就位
    for (const c of rec.meta.chests) {
      ok(c[3].startsWith('aether_'), `未知 loot 表: ${c[3]}`);
      ok(blockAt(c[0], c[1], c[2]) === CH, `${t} chest 方块缺失 @(${c[0]},${c[1]},${c[2]})`);
      ok(gen.structureManager.chests.get(c[0] + ',' + c[1] + ',' + c[2]) === c[3],
        `${t} sm.chests 注册缺失 @(${c[0]},${c[1]},${c[2]})`);
    }
    // 石碑三向一致（批次 B）：meta.steles ↔ wind_stele 方块 ↔ sm.steles 注册
    const WS = BlockRegistry.getId('wind_stele');
    for (const s of (rec.meta.steles || [])) {
      ok(!!steleChapters[s[3]], `未知碑文章节: ${s[3]}`);
      ok(blockAt(s[0], s[1], s[2]) === WS, `${t} wind_stele 方块缺失 @(${s[0]},${s[1]},${s[2]})`);
      ok(gen.structureManager.steles.get(s[0] + ',' + s[1] + ',' + s[2]) === s[3],
        `${t} sm.steles 注册缺失 @(${s[0]},${s[1]},${s[2]})`);
    }
    // 沉船浮空：全部方块高于立地面 8 格以上（悬于岛上）
    if (t === 'aether_ship') {
      const minY = Math.min(...rec.blocks.map(b => b[1]));
      ok(minY >= rec.groundY + 8, `seed=${seed} 沉船未浮空（minY=${minY} < groundY+8=${rec.groundY + 8}）`);
    }
    // 漩风井（批次 B）：中央气流柱 ≥18 格且方块为 wind_current
    if (t === 'aether_well') {
      const WC = BlockRegistry.getId('wind_current');
      const cols = rec.blocks.filter(b => b[3] === WC);
      ok(cols.length >= 18, `seed=${seed} 漩风井气流柱不足: ${cols.length}`);
    }
    // 神殿内殿（批次 B）：恒昼祭坛 + 封门星髓块 + 圣所地面就位
    if (t === 'aether_temple') {
      const AL = BlockRegistry.getId('aether_altar');
      const SM = BlockRegistry.getId('star_marrow_block');
      const altar = rec.blocks.find(b => b[3] === AL);
      const hatch = rec.blocks.find(b => b[3] === SM);
      ok(!!altar, 'seed=' + seed + ' 神殿缺恒昼祭坛');
      ok(!!hatch, 'seed=' + seed + ' 神殿缺封门星髓块');
      ok(rec.meta.steles.length === 2, 'seed=' + seed + ' 内殿双碑（sundering/command）');
      ok(blockAt(altar[0], altar[1] - 1, altar[2]) === QB, '祭坛下方圣所地面缺失');
    }
    RES[t] = RES[t] || { seed, sig: sig(rec) };
  }

  // ⑥ 双次求解确定性
  const gen2 = new AetherGenerator(seed);
  for (const t of TYPES) {
    const CELL = CELLS[t] * CHUNK_SIZE;
    const R2 = (t === "aether_temple" || t === "aether_tower") ? 4 : 6;
    outer2:
    for (let cx = -R2; cx <= R2; cx++) {
      for (let cz = -R2; cz <= R2; cz++) {
        const rec2 = gen2.structureManager.ensureRecord(t, cx, cz);
        if (rec2) {
          ok(sig(rec2) === sig(found[t]), `seed=${seed} ${t} 双次求解不一致`);
          break outer2;
        }
      }
    }
  }
}

// ⑤ loot：确定性 + 条目可解析（含批次 B 内殿圣所表 + FORCED 星髓保底）
{
  const resolvable = (name) => !!ItemRegistry.getByName(name) || !!BlockRegistry.getById(BlockRegistry.getId(name));
  for (const t of ['aether_temple', 'aether_tower', 'aether_ship', 'aether_sanctum']) {
    const a = chestLoot(42, t, 10, 70, 10);
    const b = chestLoot(42, t, 10, 70, 10);
    ok(JSON.stringify(a) === JSON.stringify(b), `${t} loot 不确定`);
    ok(a.length === 27 && a.every(s => s === null || (s.count >= 1 && resolvable(s.name))), `${t} loot 结构非法`);
  }
  const sanctum = chestLoot(42, 'aether_sanctum', 10, 70, 10);
  ok(sanctum.some(s => s && s.name === 'star_marrow' && s.count >= 2), '内殿圣所 FORCED 星髓保底生效');
}

// ⑦ 出生岛引路碑（批次 B）：原点区块 (8,8) 列必置石碑且注册 prologue 章节
{
  const gen = new AetherGenerator(SEEDS[0]);
  const c = new Chunk(0, 0);
  gen.generateChunk(c);
  const WS = BlockRegistry.getId('wind_stele');
  let steleY = -1;
  for (let y = 130; y >= 40; y--) {
    if (c.get(8, y, 8) === WS) { steleY = y; break; }
  }
  ok(steleY > 0, `出生岛引路碑就位 (y=${steleY})`);
  ok(gen.structureManager.steles.get(`8,${steleY},8`) === 'prologue', '引路碑章节注册 prologue');
  // 出生态探针（decorate=false）不置碑不注册章节（递归防护）
  const gen2 = new AetherGenerator(SEEDS[0]);
  const c2 = new Chunk(0, 0);
  gen2.generateChunk(c2, false);
  let steleY2 = -1;
  for (let y = 130; y >= 40; y--) {
    if (c2.get(8, y, 8) === WS) { steleY2 = y; break; }
  }
  ok(steleY2 < 0, 'decorate=false 探针不置碑（递归防护）');
  ok(gen2.structureManager.steles.size === 0, 'decorate=false 探针不注册章节');
}
});

// ── aether-mobs ────────────────────────────────────────────────────────
await isolated(async () => {
// 天域生物回归（纯 node）：类型注册/模型一致/生成表分布/悬浮与被动标记
// 批次 B：新增云绒兽/岚隼/潮鸣，生成表升级 pickAetherSpawnV2（潮鸣入水晶秘境表）
const { MobTypes, generateMobSkinSVGs } = await import('../src/entity/MobTextures.js');
const { Mob } = await import('../src/entity/Mob.js');
const { pickAetherSpawnV2, MobManager } = await import('../src/entity/MobManager.js');
const { World } = await import('../src/core/World.js');
const { ok, finish, configure } = await import('./harness.mjs');

// ① 类型注册与模型一致性
for (const name of ['wisp', 'aether_guard', 'cloud_lamb', 'gale_hawk', 'tide_echo']) {
  const t = MobTypes[name];
  ok(!!t, `MobTypes.${name} 已注册`);
  ok(!!t.displayName && !!t.model && t.model.parts.length >= 4, `MobTypes.${name} 有中文名与模型部件`);
  ok(t.drops && t.drops.every(d => d.name && d.max >= d.min), `MobTypes.${name} 掉落表合法`);
  for (const p of t.model.parts) {
    const [x0, y0, z0, x1, y1, z1] = p.box;
    ok(x0 < x1 && y0 < y1 && z0 < z1, `MobTypes.${name} 部件 ${p.name} 盒尺寸合法`);
    ok(y1 <= t.height + 0.06, `MobTypes.${name} 部件 ${p.name} 顶点 ${y1} 与实体高度 ${t.height} 一致`);
  }
  const skins = generateMobSkinSVGs();
  ok(typeof skins[name] === 'string' && skins[name].includes('<svg'), `${name} 皮肤 SVG 已生成`);
}
ok(MobTypes.wisp.flying === true && MobTypes.wisp.passive === true && MobTypes.wisp.damage === 0,
  '风灵 flying+passive+无伤');
ok(MobTypes.aether_guard.flying === true && !MobTypes.aether_guard.passive && MobTypes.aether_guard.damage >= 3,
  '天域守卫 flying+敌对+有伤');
ok(MobTypes.cloud_lamb.passive === true && MobTypes.cloud_lamb.flying !== true &&
   MobTypes.cloud_lamb.drops.some(d => d.name === 'cloud_fluff'),
  '云绒兽 陆行被动 + 掉云絮（批次 B）');
ok(MobTypes.gale_hawk.flying === true && !MobTypes.gale_hawk.passive && MobTypes.gale_hawk.damage >= 3,
  '岚隼 flying+敌对+有伤（批次 B）');
ok(MobTypes.tide_echo.neutral === true && MobTypes.tide_echo.flying === true && MobTypes.tide_echo.damage >= 3,
  '潮鸣 中立悬浮有伤（批次 B）');
ok(['wisp', 'aether_guard', 'cloud_lamb', 'gale_hawk', 'tide_echo'].every(n => MobTypes[n].burningInDay === false),
  '天域生物永昼不燃烧（burningInDay=false）');
ok(MobTypes.villager.passive === true, '村民 passive 标记仍在（威胁过滤通用化不回归）');

// ② Mob 实体标记传递（含生成所需 world 维度）
{
  const world = new World(42, 'aether');
  const wisp = new Mob('wisp', world);
  ok(wisp.flying === true && wisp.type.passive === true && wisp.hoverBaseY === null,
    'Mob(wisp) 悬浮被动标记就位（hoverBaseY 待首帧锚定）');
  const guard = new Mob('aether_guard', world);
  ok(guard.flying === true && guard.attackDamage === 4 && !guard.passive,
    'Mob(aether_guard) 悬浮 4 伤敌对');
  const lamb = new Mob('cloud_lamb', world);
  ok(lamb.type.passive === true && !lamb.flying && lamb.type.drops.some(d => d.name === 'cloud_fluff'),
    'Mob(cloud_lamb) 被动陆行（批次 B）');
  const hawk = new Mob('gale_hawk', world);
  ok(hawk.flying === true && !hawk.passive && hawk.attackDamage === 3,
    'Mob(gale_hawk) 悬浮 3 伤敌对（批次 B）');
  const echo = new Mob('tide_echo', world);
  ok(echo.neutral === true && echo.flying === true && echo.aggro === false && echo.aggroTimer === 0,
    'Mob(tide_echo) 中立未激怒（aggro/aggroTimer 初始零，批次 B）');
}

// ③ 生成表分布（确定性伪随机流统计，阈值宽松防抖）——批次 B pickAetherSpawnV2
{
  let seed = 98765;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const tally = (biome, nearTemple, n = 3000) => {
    const c = {};
    for (let i = 0; i < n; i++) {
      const t = pickAetherSpawnV2(biome, nearTemple, false, rand);
      c[t] = (c[t] || 0) + 1;
    }
    return c;
  };
  const plain = tally('verdant', false);
  ok(plain.wisp / 3000 > 0.85 && (plain.gale_hawk || 0) / 3000 > 0.05 && (plain.gale_hawk || 0) / 3000 < 0.11,
    `草原风灵主导、岚隼 ~8%（实测岚隼 ${((plain.gale_hawk || 0) / 3000 * 100).toFixed(1)}%）`);
  ok(!plain.aether_guard && !plain.tide_echo, '草原不出守卫/潮鸣');
  const crystal = tally('crystal', false);
  ok(crystal.aether_guard / 3000 > 0.30 && crystal.aether_guard / 3000 < 0.50,
    `水晶秘境守卫 ~40%（实测 ${(crystal.aether_guard / 3000 * 100).toFixed(1)}%）`);
  ok((crystal.tide_echo || 0) / 3000 > 0.20 && (crystal.tide_echo || 0) / 3000 < 0.40,
    `水晶秘境潮鸣 ~30%（实测 ${((crystal.tide_echo || 0) / 3000 * 100).toFixed(1)}%）`);
  const temple = tally('crystal', true);
  ok(temple.aether_guard / 3000 > 0.45 && temple.aether_guard / 3000 < 0.65,
    `神殿周边守卫主导 ~55%（实测 ${(temple.aether_guard / 3000 * 100).toFixed(1)}%）`);
  const frost = tally('frost', false);
  ok(frost.aether_guard / 3000 > 0.05 && frost.aether_guard / 3000 < 0.15,
    `银霜守卫少量 ~10%（实测 ${(frost.aether_guard / 3000 * 100).toFixed(1)}%）`);
  ok((frost.gale_hawk || 0) / 3000 > 0.07 && (frost.gale_hawk || 0) / 3000 < 0.17,
    `银霜岚隼 ~12%（实测 ${((frost.gale_hawk || 0) / 3000 * 100).toFixed(1)}%）`);
}

// ④ 表覆盖完备性：全部天域群系返回已注册类型
{
  let seed = 24680;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (const biome of ['verdant', 'crystal', 'frost', 'autumn', null]) {
    for (let i = 0; i < 50; i++) {
      const t = pickAetherSpawnV2(biome, false, false, rand);
      ok(!!MobTypes[t], `群系 ${biome} 生成类型 ${t} 已注册`);
      const tN = pickAetherSpawnV2(biome, false, true, rand); // 批次 D：夜表也全部合法
      ok(!!MobTypes[tN], `群系 ${biome} 夜间类型 ${tN} 已注册`);
    }
  }
  // 夜表威胁加成（批次 D）：夜晚岚隼/守卫显著高于白天
  {
    let s1 = 13579;
    const r1 = () => { s1 = (Math.imul(s1, 1664525) + 1013904223) >>> 0; return s1 / 4294967296; };
    const tallyN = (biome, n = 2000) => {
      const c = {};
      for (let i = 0; i < n; i++) { const t = pickAetherSpawnV2(biome, false, true, r1); c[t] = (c[t] || 0) + 1; }
      return c;
    };
    const night = tallyN('verdant');
    ok((night.gale_hawk || 0) / 2000 > 0.14 && (night.gale_hawk || 0) / 2000 < 0.22,
      `夜表岚隼加成 ~18%（实测 ${((night.gale_hawk || 0) / 2000 * 100).toFixed(1)}%）`);
    const nightCrystal = tallyN('crystal');
    ok((nightCrystal.aether_guard || 0) / 2000 > 0.42 && (nightCrystal.aether_guard || 0) / 2000 < 0.58,
      `夜表水晶守卫加成 ~50%（实测 ${((nightCrystal.aether_guard || 0) / 2000 * 100).toFixed(1)}%）`);
  }
}

// ⑤ angerTideEchoes（真实 MobManager）：挖星髓激怒 16 格内潮鸣 + 同族一层传播（批次 B）
{
  const world = new World(42, 'aether');
  const fakeScene = { add() {}, remove() {} };
  const mgr = new MobManager(world, fakeScene, new Map(), {});
  const mk = (type, x, z) => {
    const m = new Mob(type, world);
    m.position.set(x, 90, z);
    mgr.mobs.push(m);
    return m;
  };
  const echoNear = mk('tide_echo', 10, 10);
  const echoNear2 = mk('tide_echo', 14, 12); // 传播目标（距近潮鸣 ~5 格）
  const echoFar = mk('tide_echo', 200, 200);
  const guard = mk('aether_guard', 12, 12);  // 非潮鸣不受影响
  mgr.angerTideEchoes(8, 90, 8);
  ok(echoNear.aggro === true && echoNear.aggroTimer === 25, '16 格内潮鸣被激怒 25s');
  ok(echoNear2.aggro === true, '同族一层传播生效');
  ok(echoFar.aggro === false, '远处潮鸣不受影响');
  ok(guard.aggro === false, '非潮鸣生物不受影响');
  mgr.dispose?.();
}
});

// ── aether-content ────────────────────────────────────────────────────────
await isolated(async () => {
// 天域叙事基石（批次 A）内容回归（node 直跑，无需服务器）
// 断言：
//   ① 方块注册完备：6 新方块 + displayName + SVG 纹理键在场 + 关键 def 字段
//   ② 物品注册完备：10 新物品 + displayName + 战斗/护甲字段 + lore
//   ③ 创造分类：新内容均有登记分类（misc 为有意兜底）
//   ④ 碑文章节表：9 章 + 无字碑，标题/行文完备
//   ⑤ StructureManager 石碑注册表：键格式一致 + 未注册返回 null
//   ⑥ 追加纪律：新方块 id 恒大于既有尾部方块（beacon）——防中途插入导致存档 id 错位
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { ItemSVGDefinitions } = await import('../src/items/ItemDefs.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { STELE_CHAPTERS, STELE_BLANK } = await import('../src/world/steles.js');
const { StructureManager } = await import('../src/world/structures/StructureManager.js');
const { setAetherDuskProfile, DIMENSIONS } = await import('../src/core/dimensions.js');
const { ok, finish } = await import('./harness.mjs');

// ── ① 方块 ──
const BLOCKS = {
  star_marrow_ore: { displayName: '星髓矿石', tool: 'pickaxe', minTier: 2, light: 0 },
  star_marrow_block: { displayName: '星髓块', light: 13 },
  cloud_wool: { displayName: '云绒块', light: 0 },
  wind_stele: { displayName: '风纹石碑', hardness: -1 },
  aether_altar: { displayName: '恒昼祭坛', light: 13, hardness: -1 },
  wind_current: { displayName: '气流', solid: false, transparent: true },
  gale_block: { displayName: '风阵块', light: 0 },
  tide_altar: { displayName: '潮心祭坛', light: 13, hardness: -1 },
};
for (const [name, want] of Object.entries(BLOCKS)) {
  const b = BlockRegistry.getByName(name);
  ok(!!b, `方块注册: ${name}`);
  ok(b.displayName === want.displayName, `displayName: ${name} (${b.displayName})`);
  ok(BlockSVGDefinitions[name] !== undefined, `SVG 纹理键在场: ${name}`);
  for (const [k, v] of Object.entries(want)) {
    if (k === 'displayName') continue;
    ok(b[k] === v, `def.${k}: ${name} (${b[k]} != ${v})`);
  }
}
ok(BlockRegistry.getByName('cloud_wool').solid === true, 'cloud_wool solid');
ok(BlockRegistry.getByName('wind_current').hardness === 0.3, 'wind_current 可破坏（0.3）');
ok(BlockRegistry.getByName('wind_current').renderType === 'cross', 'wind_current cross 渲染（solid 材质 alphaTest 纪律）');
ok(BlockRegistry.getByName('wind_current').updraft === true, 'wind_current updraft 标记（Game._updateUpdraftState 消费）');
ok(BlockRegistry.getByName('star_marrow_ore').hardness === 3, 'star_marrow_ore hardness 3');
ok(BlockRegistry.getByName('gale_block').updraft === false, 'gale_block 本体非气流（发射器只写柱）');

// ── ② 物品 ──
const ITEMS = {
  cloud_fluff: { displayName: '云絮', stack: 64 },
  star_marrow: { displayName: '星髓', stack: 64 },
  page_rising: { displayName: '潮汐残页·涨潮', lore: 2 },
  page_marrow: { displayName: '潮汐残页·星髓', lore: 2 },
  page_sunder: { displayName: '潮汐残页·裂潮', lore: 2 },
  storm_totem: { displayName: '风暴图腾', stack: 1, lore: 2 },
  storm_core: { displayName: '风暴之核', lore: 1 },
  heart_shard: { displayName: '心核碎片', lore: 1 },
  wind_brand: { displayName: '缚风之剑', damage: 7, tool: 'sword' },
  gale_cloak: { displayName: '御风斗篷', armorSlot: 'chest', armorPoints: 3 },
};
for (const [name, want] of Object.entries(ITEMS)) {
  const it = ItemRegistry.getByName(name);
  ok(!!it, `物品注册: ${name}`);
  ok(it.displayName === want.displayName, `displayName: ${name} (${it.displayName})`);
  ok(ItemSVGDefinitions[name] !== undefined, `SVG 在场: ${name}`);
  for (const [k, v] of Object.entries(want)) {
    if (k === 'displayName') continue;
    if (k === 'lore') ok(Array.isArray(it.lore) && it.lore.length === v, `lore 行数: ${name}`);
    else ok(it[k] === v, `def.${k}: ${name} (${it[k]} != ${v})`);
  }
}

// ── ③ 创造分类 ──
const WANT_CAT = {
  star_marrow_ore: 'nature', star_marrow_block: 'building', cloud_wool: 'building',
  wind_stele: 'functional', aether_altar: 'functional', wind_current: 'functional', gale_block: 'functional',
  cloud_fluff: 'materials', star_marrow: 'materials', storm_core: 'materials',
  page_rising: 'misc', page_marrow: 'misc', page_sunder: 'misc',
  storm_totem: 'misc', heart_shard: 'misc', wind_brand: 'tools', gale_cloak: 'tools',
};
for (const [name, cat] of Object.entries(WANT_CAT)) {
  ok(getItemCategory(name) === cat, `分类: ${name} → ${cat} (got ${getItemCategory(name)})`);
}

// ── ④ 碑文章节表（世界观批次 N1 起表为跨维度共享：本测试只锁天域碑文章的相对顺序）──
const EXPECT_CHAPTERS = ['prologue', 'tide', 'voyage', 'marrow', 'gate', 'delving', 'sundering', 'command', 'renewal'];
const allIds = Object.keys(STELE_CHAPTERS);
ok(JSON.stringify(allIds.slice(0, EXPECT_CHAPTERS.length)) === JSON.stringify(EXPECT_CHAPTERS),
  `天域章节前缀顺序不变 (${allIds.slice(0, EXPECT_CHAPTERS.length).join(',')})`);
for (const id of allIds) {
  ok(['aether', 'nether', 'overworld', 'end'].includes(STELE_CHAPTERS[id].dim),
    `章节 dim 值域（四维度合法值）: ${id}`);
}
for (const [id, ch] of Object.entries(STELE_CHAPTERS)) {
  ok(typeof ch.title === 'string' && ch.title.length > 1, `章节标题: ${id}`);
  ok(Array.isArray(ch.lines) && ch.lines.length >= 3, `章节行文 ≥3 行: ${id}`);
  for (const l of ch.lines) ok(typeof l === 'string' && l.length > 4, `行文非空: ${id}`);
}
ok(!!STELE_BLANK.title && STELE_BLANK.lines.length === 1, '无字碑回落内容');

// ── ⑤ StructureManager 石碑注册表 ──
const fakeGen = { dimensionId: 'aether' };
const sm = new StructureManager(fakeGen, 42);
ok(sm.steles instanceof Map && sm.steles.size === 0, 'steles 注册表初始化为空');
ok(sm.steleChapterAt(1, 2, 3) === null, '未注册石碑返回 null');
sm.steles.set('1,2,3', 'prologue');
ok(sm.steleChapterAt(1, 2, 3) === 'prologue', '键格式 "x,y,z" 一致');

// ── ⑥ 追加纪律（防存档 id 错位）──
const beaconId = BlockRegistry.getId('beacon');
for (const name of [...Object.keys(BLOCKS)]) {
  ok(BlockRegistry.getId(name) > beaconId, `id 追加纪律: ${name} (${BlockRegistry.getId(name)}) > beacon (${beaconId})`);
}

// ── ⑦ 复潮档案切换（批次 D，§5.4 不变量 1/2/3）──
{
  setAetherDuskProfile(true);
  const d = DIMENSIONS.aether;
  ok(d.sky.fixedColor === null, '复潮：fixedColor 置 null（昼夜锚点生效）');
  ok(d.sky.polarDay === false, '复潮：polarDay 关闭（太阳正常升落）');
  ok(d.light.skyLightLevel === null, '复潮：skyLightLevel 置 null（体素光跟随昼夜）');
  setAetherDuskProfile(false);
  ok(Array.isArray(d.sky.fixedColor) && d.sky.polarDay === true && d.light.skyLightLevel === 1.0,
    '回滚：档案一键还原永昼');
}

// ── ⑧ 生物名 i18n 全员覆盖（Build 19 K2：堵命令面板怪物下拉的翻译盲区）──
const { MobTypes } = await import('../src/entity/MobTextures.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const missingNames = Object.keys(MobTypes).filter((k) => !Array.isArray(NAME_I18N[k]) || NAME_I18N[k].length !== 11);
ok(missingNames.length === 0, `MobTypes 全员 names.js 11 列覆盖（缺: ${missingNames.join(',') || '无'}）`);
ok(NAME_I18N.cloud_lamb && NAME_I18N.gale_hawk && NAME_I18N.tide_echo, 'K2 补全三行: cloud_lamb/gale_hawk/tide_echo');
});

// ── whale-barrow ────────────────────────────────────────────────────────
await isolated(async () => {
// 鲸骨冢篇 K1 内容回归（node 直跑，无需服务器）
// 断言：
//   ① 鲸骨块注册：displayName / hardness / SVG 键 / names.js 11 列 / 追加纪律 / 分类
//   ② 归云章：dim=aether / 3 行 / 留白纪律（龙零出场）；dim 计数 aether 11
//   ③ solve 确定性 ×2 seed：块序列签名对拍 + 关键件在场（章位/箱/风柱/星髓/头骨拱门）
//   ④ 维度作用域与选址：dims ['aether']；非白名单群系 place 拒绝
//   ⑤ loot 表在场（零 FORCED 依赖线核对）
//   ⑥ 接线绊线：catalog 注册 / structureNameAt / 命令面板探索列表 / BUILD 不 bump
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { WHALE_BARROW_DEF, solveWhale } = await import('../src/world/structures/whale_barrow.js');
const { STELE_CHAPTERS } = await import('../src/world/steles.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { readFileSync } = await import('fs');
const { ok, finish } = await import('./harness.mjs');

// ── ① 鲸骨块 ──
const wb = BlockRegistry.getByName('whale_bone_block');
ok(!!wb, '方块注册: whale_bone_block');
ok(wb.displayName === '鲸骨块', `displayName: whale_bone_block (${wb.displayName})`);
ok(wb.hardness === 1.5 && wb.tool === 'pickaxe', 'whale_bone_block 可采集建材（hardness 1.5 / pickaxe）');
ok(BlockSVGDefinitions.whale_bone_block !== undefined, 'SVG 纹理键在场: whale_bone_block');
ok(wb.id > BlockRegistry.getId('primordial_altar'), '追加纪律: whale_bone_block id > primordial_altar（append-only）');
ok(getItemCategory('whale_bone_block') === 'building', '创造分类 building（whale_bone_block）');
const wbName = NAME_I18N.whale_bone_block;
ok(Array.isArray(wbName) && wbName.length === 11 && wbName[0] === '鲸骨块', 'names.js 11 列首列简体（whale_bone_block）');

// ── ② 归云章 ──
const ch = STELE_CHAPTERS.aether_whale;
ok(!!ch, '归云章在场: aether_whale');
ok(ch.dim === 'aether', `章节 dim=aether (${ch.dim})`);
ok(ch.title === '归云', `章节标题: 归云 (${ch.title})`);
ok(ch.lines.length === 3, '归云章 3 行');
const chText = JSON.stringify(ch);
ok(!chText.includes('龙'), '归云章龙零出场（留白纪律）');
ok(!chText.includes('原初纹章') && !chText.includes('纹章'), '归云章不涉及终局信物（时序中立）');
ok(chText.includes('潮退的时候'), '归云章开场锚定退潮时刻');
const byDim = {};
for (const [, c] of Object.entries(STELE_CHAPTERS)) byDim[c.dim] = (byDim[c.dim] || 0) + 1;
ok(byDim.aether === 12, `天域 12 章（含回响碑）（${byDim.aether}）`);
// B53 R4：主世界新增潮工纪一章（3 → 4）；下界/末地计数不变
ok(byDim.nether === 5 && byDim.overworld === 5 && byDim.end === 3,
  `第一章计数：下界 5 / 主世界 5（含潮工纪与回响碑）/ 末地 3 (${byDim.nether}/${byDim.overworld}/${byDim.end})`);

// ── ③ solve 确定性 ×2 seed ──
function sig(seed) {
  const rng = (() => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
  const { blocks, meta } = solveWhale(rng, 100, 65, 200);
  return JSON.stringify([blocks, meta]);
}
ok(sig(42) === sig(42), '同 seed 块序列逐字节一致（确定性）');
ok(sig(42) !== sig(20250916), '不同 seed 布局不同（掷签生效）');
const r1 = solveWhale((() => { let s = 42; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })(), 100, 65, 200);
const { blocks, meta } = r1;
ok(meta.kind === 'whale_barrow' && meta.steles.length === 1 && meta.steles[0][3] === 'aether_whale', '章位注册: aether_whale');
ok(meta.chests.length === 1 && meta.chests[0][3] === 'whale_barrow', '考古箱注册: whale_barrow 表');
const has = (id, rx, ry, rz) => blocks.some((b) => b[0] === rx && b[1] === ry && b[2] === rz && b[3] === id);
ok(has(BlockRegistry.getId('wind_stele'), 100, 65, 202), '风纹石碑在场（章位方块）');
ok(has(BlockRegistry.getId('chest'), 100, 65, 198), '箱子在场');
const WC = BlockRegistry.getId('wind_current');
ok(blocks.filter((b) => b[3] === WC).length === 14, `风柱 ×2（8+6 段，${blocks.filter((b) => b[3] === WC).length} 格）`);
ok(blocks.some((b) => b[3] === BlockRegistry.getId('star_marrow_block')), '星髓碎屑在场');
ok(blocks.filter((b) => b[3] === BlockRegistry.getId('whale_bone_block')).length > 80, `骨块体量（${blocks.filter((b) => b[3] === BlockRegistry.getId('whale_bone_block')).length} 块）`);
// 头骨拱门顶横 + 风柱穿门（门心 y0+4 被风柱覆盖 = 通风口）
ok(has(BlockRegistry.getId('whale_bone_block'), 113, 69, 200), '头骨拱门顶横在场 (ax+13)');
ok(has(WC, 113, 69, 200), '风柱穿门心（后写覆盖顶横中格 = 通风口）');

// ── ④ 维度作用域与选址 ──
ok(JSON.stringify(WHALE_BARROW_DEF.dims) === '["aether"]', 'dims 仅天域');
const fakeGen = { getBiome: () => 'plains', generateChunk: () => {} };
ok(WHALE_BARROW_DEF.place(fakeGen, 0, 0) === -1, '非天域群系选址拒绝');
ok(WHALE_BARROW_DEF.cell === 48 && WHALE_BARROW_DEF.salt === 7291, '密度预案 cell48/salt7291（与既有 salt 错开）');

// ── ⑤ loot 表 ──
const lootSrc = readFileSync('./src/world/loot.js', 'utf8');
ok(lootSrc.includes('whale_barrow: ['), 'loot 表 whale_barrow 在场');
ok(lootSrc.includes("['star_marrow', 2, 4, 12]") && lootSrc.includes("['cloud_fluff', 2, 5, 10]"), '考古收获（星髓/云絮）');
ok(!/whale_barrow:\s*\[[^\]]*FORCED/s.test(lootSrc), '零 FORCED 依赖线（考古箱无保底挂钩）');

// ── ⑥ 接线绊线 ──
const catSrc = readFileSync('./src/world/structures/catalog.js', 'utf8');
ok(catSrc.includes("registerStructureType('whale_barrow', WHALE_BARROW_DEF);"), 'catalog 注册在场');
const smSrc = readFileSync('./src/world/structures/StructureManager.js', 'utf8');
ok(smSrc.includes("if (name === 'whale_barrow') return '鲸骨冢';"), 'structureNameAt 鲸骨冢在场');
const cpSrc = readFileSync('./src/ui/CommandPanel.js', 'utf8');
ok(cpSrc.includes("sm.recordsAround('whale_barrow', p.x, p.z, 2)"), '命令面板探索列表纳入（用户要求）');
ok(cpSrc.includes("name: '鲸骨冢'"), '探索列表条目名在场');
});

// ── build20-fixes ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 20 修复与改进批次回归（node 直跑，无需服务器）
// 断言：
//   ① 石碑四格形制：steleStack 纯函数（四维度映射/坐标序列/回落）+ 全部 14 处碑位
//      （9 个结构 solve 行为级 + aether/end 维度生成器源码绊线）
//   ② 末地折跃门末地传送门式效果：去 cross、非固体发光、SVG 纹理键、粒子绿色星尘
//   ③ 创造中键取物：Controls 中键回调 / BlockRegistry.getNameById / Game 接线绊线
//   ④ 创造不激怒生物：Mob 索敌排除绊线 + MobManager.attackMob provoke 行为级
//   ⑤ F5 视角循环 + F6 保存：Player.updateCamera 三态行为级 + Raycast t 字段 +
//      Game/MenuScreen/语言包接线绊线 + LocalPlayerModel/RemotePlayer PARTS 共源
//   ⑥ 命令面板终局演出全维度可用：finaleWrap 独立行绊线
//   ⑦ 天域永昼解除仅本存档生效：单机存档严格恢复/联机保留/returnToMenu 复位绊线
const { readFileSync } = await import('fs');
const THREE = await import('three');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { steleStack, STELE_BASE_BY_DIM, STELE_STELE_BY_DIM } = await import('../src/world/steles.js');
const { solveTemple, solveSeaGate } = await import('../src/world/structures/aetherStructures.js');
const { solveWhale } = await import('../src/world/structures/whale_barrow.js');
const { solveFortress } = await import('../src/world/structures/fortress.js');
const { solveHearth } = await import('../src/world/structures/tidefire_hearth.js');
const { solveBarrow } = await import('../src/world/structures/tide_barrow.js');
const { solveRing } = await import('../src/world/structures/gleaner_ring.js');
const { solveVillage } = await import('../src/world/structures/village.js');
const { solveStronghold } = await import('../src/world/structures/stronghold.js');
const { MobManager } = await import('../src/entity/MobManager.js');
const { Player } = await import('../src/player/Player.js');
const { Raycast } = await import('../src/player/Raycast.js');
const { PARTS } = await import('../src/entity/RemotePlayer.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }

// blocks 追加列表取格：后写覆盖先写（与 applyBlocks 语义一致），返回最终方块 id
function blockAt(blocks, x, y, z) {
  let id = 0;
  for (const b of blocks) {
    if (b[0] === x && b[1] === y && b[2] === z) id = b[3];
  }
  return id;
}
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 4294967296;
  };
}
const mockGen = { getBaseHeight: () => 64, getBiome: () => 0 };

// ── ① steleStack 纯函数 ──
{
  for (const dim of ['overworld', 'nether', 'end', 'aether']) {
    const st = steleStack(10, 40, 20, dim);
    ok(st.length === 4, `${dim} 石碑应为 4 格`);
    ok(st[0][1] === 39 && st[1][1] === 40 && st[2][1] === 41 && st[3][1] === 42,
      `${dim} 坐标序列应为 y0-1/y0/y0+1/y0+2`);
    ok(st[1][3] === BlockRegistry.getId(STELE_STELE_BY_DIM[dim]), `${dim} 第 2 格=该维度石碑`);
    ok(st[2][3] === BlockRegistry.getId('glowstone'), `${dim} 第 3 格=荧石`);
    ok(st[0][3] === st[3][3] && st[0][3] === BlockRegistry.getId(STELE_BASE_BY_DIM[dim]),
      `${dim} 第 1/4 格=维度特色方块（同块）`);
    for (const b of st) ok(b[0] === 10 && b[2] === 20, `${dim} 四格同列`);
  }
  const fb = steleStack(0, 0, 0, 'unknown_dim');
  ok(fb[1][3] === BlockRegistry.getId('moss_stele') && fb[0][3] === BlockRegistry.getId('mossy_cobblestone'),
    '未知维度回落主世界形制');
}

// 通用：按 meta.steles 验证四格（底座=维度特色块/碑/荧石/顶帽=维度特色块）
function verifyStacks(blocks, meta, dim, label) {
  const baseId = BlockRegistry.getId(STELE_BASE_BY_DIM[dim]);
  const steleId = BlockRegistry.getId(STELE_STELE_BY_DIM[dim]);
  const glowId = BlockRegistry.getId('glowstone');
  ok(meta.steles.length >= 1, `${label} 至少 1 处碑位`);
  for (const [x, y, z] of meta.steles) {
    ok(blockAt(blocks, x, y - 1, z) === baseId, `${label} 碑(${x},${y},${z}) 底座=维度特色块`);
    ok(blockAt(blocks, x, y, z) === steleId, `${label} 碑(${x},${y},${z}) 碑体=该维度石碑`);
    ok(blockAt(blocks, x, y + 1, z) === glowId, `${label} 碑(${x},${y},${z}) 荧石`);
    ok(blockAt(blocks, x, y + 2, z) === baseId, `${label} 碑(${x},${y},${z}) 顶帽=维度特色块`);
  }
}

// 天域三结构
{
  const rng = makeRng(20200101);
  const t = solveTemple(rng, 100, 70, 100);
  verifyStacks(t.blocks, t.meta, 'aether', '天空神殿');
  const g = solveSeaGate(rng, 200, 70, 200);
  verifyStacks(g.blocks, g.meta, 'aether', '天海之门');
  const w = solveWhale(rng, 300, 70, 300);
  verifyStacks(w.blocks, w.meta, 'aether', '鲸骨冢');
}
// 下界两结构（hearth 3 碑）
{
  const rng = makeRng(20200202);
  const f = solveFortress(rng, 0, 64, 0);
  verifyStacks(f.blocks, f.meta, 'nether', '下界要塞');
  const h = solveHearth(rng, 400, 64, 400);
  ok(h.meta.steles.length === 3, '潮火之炉应有 3 处碑位');
  verifyStacks(h.blocks, h.meta, 'nether', '潮火之炉');
}
// 主世界三结构 + 末地两结构
{
  const rng = makeRng(20200303);
  const b = solveBarrow(rng, 0, 64, 0, null);
  verifyStacks(b.blocks, b.meta, 'overworld', '潮冢');
  const v = solveVillage(rng, 0, 64, 0, mockGen);
  verifyStacks(v.blocks, v.meta, 'overworld', '村庄');
  const s = solveStronghold(rng, 0, 64, 0, mockGen);
  verifyStacks(s.blocks, s.meta, 'overworld', '要塞门厅');
  const r = solveRing(rng, 500, 64, 500);
  verifyStacks(r.blocks, r.meta, 'end', '拾遗者石环');
}
// 维度生成器（出生岛引路碑/主岛守望界碑）接线绊线
ok(srcOf('../src/world/dimensions/aether.js').includes("steleStack(sx, top + 1, sz, 'aether')"),
  'aether.js 出生岛引路碑走 steleStack 四格');
ok(srcOf('../src/world/dimensions/end.js').includes("steleStack(26, wSpan.top + 1, 26, 'end')"),
  'end.js 主岛守望界碑走 steleStack 四格');
// 碑格注册键不变（steleChapterAt 兼容）：meta.steles 坐标即碑体所在格
{
  const w = solveWhale(makeRng(7), 300, 70, 300);
  const [sx, sy, sz] = w.meta.steles[0];
  ok(blockAt(w.blocks, sx, sy, sz) === BlockRegistry.getId('wind_stele'),
    'meta.steles 注册坐标=碑体格（章节解析兼容）');
}

// ── ② 末地折跃门：末地传送门式效果 ──
{
  const def = BlockRegistry.getById(BlockRegistry.getId('end_gateway'));
  ok(def.renderType !== 'cross', 'end_gateway 已去 cross（正常立方面渲染）');
  ok(def.solid === false && def.transparent === true, 'end_gateway 保持非固体透明（陷入触发语义不变）');
  ok(def.light === 15, 'end_gateway 保持 light 15（进 light mesh 全亮）');
  ok(BlockSVGDefinitions.end_gateway !== undefined, 'end_gateway SVG 纹理键在场');
  ok(srcOf('../src/render/ParticleSystem.js').includes("end_gateway: [[0.55, 0.95, 0.65]"),
    '折跃门粒子已改绿色星尘（与星空纹理同调）');
}

// ── ③ 创造中键取物 ──
ok(BlockRegistry.getNameById(BlockRegistry.getId('stone')) === 'stone', 'BlockRegistry.getNameById id 反查');
ok(BlockRegistry.getNameById(99999) === null, 'getNameById 未注册 id 返回 null');
{
  const ctrl = srcOf('../src/player/Controls.js');
  ok(ctrl.includes('e.button === 1'), 'Controls 监听中键');
  ok(ctrl.includes('onPickBlock'), 'Controls 暴露 onPickBlock 回调');
  ok(ctrl.includes('e.preventDefault()'), '中键 preventDefault（防浏览器自动滚动）');
  const game = srcOf('../src/player/Game.js');
  ok(game.includes('_pickBlock'), 'Game 定义 _pickBlock');
  ok(game.includes('this.controls.onPickBlock = () => this._pickBlock();'), 'Game 构造注入中键回调');
  ok(game.includes('if (!this.player.creative || !this.selectedBlock || !this.world) return;'),
    '_pickBlock 仅创造模式响应');
  ok(game.includes('for (let i = 0; i < 9; i++)'), '_pickBlock 热栏已有则选中');
  ok(game.includes('slots[sel] = { name, count: 1 };'), '_pickBlock 无则替换当前选中格');
}

// ── ④ 创造不激怒生物 ──
{
  const mob = srcOf('../src/entity/Mob.js');
  ok((mob.match(/playerTargetable/g) || []).length >= 3, 'Mob 索敌链 playerTargetable 排除（普通目标/激怒追击等）');
  ok(mob.includes('player.creative || player.spectator'), 'Mob 创造/旁观玩家排除');
  ok(mob.includes('player.dead || player.creative || player.spectator'), '潜影贝 AI 排除创造玩家');
  const mm = srcOf('../src/entity/MobManager.js');
  ok(mm.includes('opts.provoke !== false'), 'attackMob provoke 开关');
  ok(srcOf('../src/player/InteractionController.js').includes("{ provoke: !g.player.creative }"),
    'Game 攻击调用按模式传 provoke');
}
// 行为级：provoke=false 不设置激怒，默认（生存）仍激怒
{
  const mkMob = () => ({
    position: new THREE.Vector3(5, 64, 0), width: 0.6, height: 1.8,
    health: 20, dead: false, dyingAnim: false, typeName: 'zombie_piglin',
    type: { neutral: true }, netId: null, hitFlash: 0,
    knockback: new THREE.Vector3(),
  });
  const attack = (provoke) => {
    const m = mkMob();
    const manager = Object.create(MobManager.prototype);
    manager.mobs = [m];
    const origin = new THREE.Vector3(0, 65, 0);
    const dir = new THREE.Vector3(1, 0, 0);
    const hit = provoke === undefined
      ? manager.attackMob(origin, dir, 6, 5)
      : manager.attackMob(origin, dir, 6, 5, { provoke });
    return { hit, m };
  };
  const a = attack(false);
  ok(a.hit === true && !a.m.aggro && a.m.health === 15, 'provoke=false：命中生效但不激怒');
  const b = attack(true);
  ok(b.hit === true && b.m.aggro === true && b.m.aggroTimer === 25, 'provoke=true：命中并激怒 25s');
  const c = attack(undefined);
  ok(c.m.aggro === true, '缺省 opts：保持既有激怒行为（生存路径）');
}

// ── ⑤ F5 视角 + F6 保存 ──
{
  const cam = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
  const p = new Player(cam);
  p.position.set(10, 64, 10);
  p.yaw = 0; p.pitch = 0; // 面朝 -Z
  p.updateCamera(null);
  ok(Math.abs(cam.position.x - 10) < 1e-6 && Math.abs(cam.position.y - 65.62) < 1e-6 &&
     Math.abs(cam.position.z - 10) < 1e-6, '第一人称：眼点=脚位+1.62');
  p.viewMode = 1;
  p.updateCamera(null);
  ok(Math.abs(cam.position.z - 14) < 1e-6 && cam.position.x === 10,
    '第三人称背后：视线反方向退 4 格（yaw=0 → +Z）');
  ok(cam.rotation.y === 0 && cam.rotation.x === 0, '第三人称背后：朝向不变');
  p.viewMode = 2;
  p.updateCamera(null);
  ok(Math.abs(cam.position.z - 6) < 1e-6, '第三人称正面：视线正方向退 4 格（-Z）');
  ok(Math.abs(cam.rotation.y - Math.PI) < 1e-6, '第三人称正面：回望玩家');
  p.viewMode = 0; p.pitch = 0.4;
  p.updateCamera(null);
  ok(cam.rotation.x === 0.4, '第一人称：俯仰直通');
}
// Raycast 命中带 t（第三人称遮挡裁剪依赖）
{
  const world = {
    getBlock(x, y, z) {
      return (y === 60 && x === 10 && z === 4) ? BlockRegistry.getId('stone') : 0;
    },
  };
  const rc = new Raycast(world);
  const hit = rc.cast(new THREE.Vector3(10, 60.5, 8), new THREE.Vector3(0, 0, -1), 8);
  ok(!!hit && hit.t != null && Math.abs(hit.t - 3) < 1e-6, 'Raycast 返回命中距离 t（遮挡裁剪用）');
}
{
  const game = srcOf('../src/player/Game.js');
  ok(game.includes("if (e.code === 'F5')") && game.includes("(this.player.viewMode + 1) % 3"),
    'F5 视角三态循环');
  ok(game.includes("if (this.spectating) {\n          this.cycleSpectateTarget();"),
    '观战模式 F5 仍为切换目标（键位不冲突）');
  ok(game.includes("if (e.code === 'F6')") && game.includes('!this.networkMode) SaveSystem.save(this)'),
    'F6 手动保存（原 F5 功能挪位）');
  ok((game.match(/e\.code === 'F6'/g) || []).length >= 2, 'F6 保存分支 + editable 放行 F6');
  ok(game.includes('this.player.resetForWorld()') && srcOf('../src/player/Player.js').includes('this.viewMode = 0;'),
    'start 复位视角（跨存档共享 Player：统一走 Player.resetForWorld）');
  ok(game.includes('this.playerModel.update(0, this.player, false, false)'), 'start/回菜单隐藏第三人称模型');
  ok(game.includes('new LocalPlayerModel(this.renderer.scene, this)'), '本地玩家模型挂场景');
  ok(game.includes('this.player.updateCamera(this.world)'), 'updateCamera 传入 world（遮挡裁剪）');
  ok(game.includes('this.player.viewMode === 0'), '第三人称隐藏第一人称手');
  ok(srcOf('../src/entity/LocalPlayerModel.js').includes("import { buildParts } from './RemotePlayer.js'"),
    'LocalPlayerModel 与 RemotePlayer 共用部件布局（单一来源）');
  // B62：主菜单不再显示键位指导块（改由手册「基础操作」章承载）——此处反向断言防回退
  ok(!srcOf('../src/ui/MenuScreen.js').includes('F5 切换视角 / F6 手动保存'),
    '主菜单已移除键位提示块（B62 起键位说明只保留在手册）');
  for (const lang of ['en', 'ja', 'ar', 'ru', 'pt']) {
    ok(srcOf(`../src/i18n/locales/${lang}.js`).includes('F5 切换视角 / F6 手动保存'),
      `语言包 ${lang} 键位提示键保留（旧键不删，避免存档/外部引用悬空）`);
  }
}

// ── ⑥ 终局演出全维度可用 ──
{
  const cp = srcOf('../src/ui/CommandPanel.js');
  ok(cp.includes('this.finaleWrap') && cp.includes('aetherCard.appendChild(finaleWrap)'),
    '终局演出独立行（duskWrap 之外）');
  ok(/_refreshDimTools\(\) \{[\s\S]*?this\.aetherCard\.style\.display = 'flex';/.test(cp),
    '维度检查卡恒显示（终局演出不再随天域隐藏）');
  ok(cp.includes("this.duskWrap.style.display = isAether ? 'flex' : 'none'"),
    '复潮控件仍仅天域显示');
}

// ── ⑦ 天域永昼仅本存档生效 ──
{
  const game = srcOf('../src/player/Game.js');
  ok(game.includes('this.aetherDusk = !!(loadData && loadData.aetherDusk);'),
    '单机：复潮状态只信存档字段（无字段=未复潮，杜绝跨存档泄漏）');
  ok(game.includes('if (this.networkMode) {\n      // 联机：保留现值'), '联机保留现值（房间权威）');
  ok(game.includes('this.aetherDusk = false; // Build 20 ⑦'), 'returnToMenu 复位复潮状态');
  ok(game.includes('aetherDusk: !!this.aetherDusk, // 天域复潮状态跨维透传（批次 D：换维重建不丢）'),
    '换维透传字段保留（单机换维 loadData 合成携带该字段）');
  ok(srcOf('../src/core/SaveSystem.js').includes('aetherDusk: !!game.aetherDusk'), '存档仍持久化复潮状态');
}
});

// ── build25-fixes ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 25（村庄耕地麦田 + 树让位结构 + 多群系无建筑全景）回归（node 直跑，无需服务器）
// B57 起：全景改为展示额外内容、烘焙世界恢复结构生成——本节对应断言已同步（单机位连续性不变）。
// 断言：
//   ① 树让位结构：footprintsNear/disabled 源码绊线 + 行为级（seed 20250903 村庄足迹本体
//     与外扩1内树冠方块数=0，周边环带仍有树——修复前树冠伸进建筑）
//   ② 村庄农田改原版式：行为级（耕地+每格 wheat_crop_0..7+水渠贴耕地）+ 源码绊线（melon 移除）
//   ③ 全景烘焙：单机位连续拍摄 + 多群系交界选点（B57 起作为额外内容展示机位的兜底）+ 光照增强默认完整档绊线
//   ④ BUILD = 26（B26 流体模拟批次 bump）
const { readFileSync } = await import('fs');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }

// ── ① 树让位结构 ──
{
  const sm = srcOf('../src/world/structures/StructureManager.js');
  ok(sm.includes('this.disabled = false'), 'StructureManager 持有 disabled 开关');
  ok(sm.includes('if (this.disabled) return;'), 'decorateChunk 对 disabled 短路（烘焙零建筑）');
  ok(sm.includes('footprintsNear(cx, cz, margin = 3)'), 'footprintsNear 树让位查询存在');
  ok(sm.includes('rec.minX - margin, maxX: rec.maxX + margin'), '足迹盒外扩 margin（盖树冠半径）');

  const tr = srcOf('../src/world/terrain.js');
  ok(tr.includes('const TREE_CLEAR_MARGIN = 3'), '树让位外扩常量 = 3（树冠半径 ≤2 + 余量）');
  ok(tr.includes('footprintsNear(cx, cz, TREE_CLEAR_MARGIN)'), '树 pass 前查询本区块相关足迹盒');
  ok(tr.includes('generateStructures(chunk, footprints = [])'), 'generateStructures 接收足迹盒');
  const treeIdx = tr.indexOf('if (cfg.treeChance && rand() < cfg.treeChance');
  const treeBody = tr.slice(treeIdx, treeIdx + 220);
  ok(treeBody.includes('!inFootprint(wx, wz)'), '树判定含足迹让位守卫');
  const mushIdx = tr.indexOf('if (cfg.hugeMushroomChance && rand() < cfg.hugeMushroomChance');
  const mushBody = tr.slice(mushIdx, mushIdx + 260);
  ok(mushBody.includes('!inFootprint(wx, wz)'), '巨型蘑菇判定含足迹让位守卫');
}

// ── ①b 树让位行为级（seed 20250903 村庄 cell(-1,-2)）──
{
  const gen = new TerrainGenerator(20250903);
  const rec = gen.structureManager.ensureRecord('village', -1, -2);
  ok(!!rec, 'seed 20250903 cell(-1,-2) 存在村庄记录');
  const LEAF = new Set(['oak_leaves', 'spruce_leaves', 'birch_leaves']);
  const load = (m) => {
    const x0 = rec.minX - m, x1 = rec.maxX + m, z0 = rec.minZ - m, z1 = rec.maxZ + m;
    const chunks = new Map();
    for (let cx = Math.floor(x0 / 16); cx <= Math.floor(x1 / 16); cx++) {
      for (let cz = Math.floor(z0 / 16); cz <= Math.floor(z1 / 16); cz++) {
        const c = new Chunk(cx, cz);
        gen.generateChunk(c);
        chunks.set(cx + ',' + cz, c);
      }
    }
    const at = (wx, wy, wz) => {
      const c = chunks.get(Math.floor(wx / 16) + ',' + Math.floor(wz / 16));
      return c ? c.get(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16) : -1;
    };
    const nameOf = (id) => (BlockRegistry.getById(id) || {}).name || '';
    return { x0, x1, z0, z1, at, nameOf };
  };
  const leafCount = (r, at, nameOf) => {
    let n = 0;
    for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++)
      for (let y = 40; y < 110; y++) if (LEAF.has(nameOf(at(x, y, z)))) n++;
    return n;
  };
  const inner = load(0);
  ok(leafCount(inner, inner.at, inner.nameOf) === 0, '建筑足迹本体内树冠方块数=0（修复前树冠穿屋顶）');
  const near1 = load(1);
  ok(leafCount(near1, near1.at, near1.nameOf) === 0, '足迹外扩1内树冠方块数=0（树冠不接触建筑）');
  const ring = load(14);
  ok(leafCount(ring, ring.at, ring.nameOf) > 0, '足迹外环带仍有树（让位≠无树）');
}

// ── ② 村庄农田改原版式耕地+小麦 ──
{
  const gen = new TerrainGenerator(20250903);
  const rec = gen.structureManager.ensureRecord('village', -1, -2);
  const chunks = new Map();
  for (let cx = Math.floor((rec.minX - 4) / 16); cx <= Math.floor((rec.maxX + 4) / 16); cx++) {
    for (let cz = Math.floor((rec.minZ - 4) / 16); cz <= Math.floor((rec.maxZ + 4) / 16); cz++) {
      const c = new Chunk(cx, cz);
      gen.generateChunk(c);
      chunks.set(cx + ',' + cz, c);
    }
  }
  const at = (wx, wy, wz) => {
    const c = chunks.get(Math.floor(wx / 16) + ',' + Math.floor(wz / 16));
    return c ? c.get(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16) : -1;
  };
  const nameOf = (id) => (BlockRegistry.getById(id) || {}).name || '';
  let farmland = 0, wheat = 0, wheatBad = 0, farmWater = 0, pumpkins = 0;
  const isWheat = (n) => /^wheat_crop_[0-7]$/.test(n);
  for (let x = rec.minX; x <= rec.maxX; x++) {
    for (let z = rec.minZ; z <= rec.maxZ; z++) {
      for (let y = 55; y < 80; y++) {
        const n = nameOf(at(x, y, z));
        if (n === 'farmland') {
          farmland++;
          const up = nameOf(at(x, y + 1, z));
          if (isWheat(up)) wheat++; else wheatBad++;
        } else if (isWheat(n)) {
          wheat++; // 麦子计入总数（不计坏格）
          if (nameOf(at(x, y - 1, z)) !== 'farmland') wheatBad++;
        }
        if (n === 'pumpkin') pumpkins++;
      }
    }
  }
  ok(farmland > 0, '村庄耕地方块数>0（实际 ' + farmland + '）');
  ok(wheatBad === 0, '每块耕地上方都是 wheat_crop_0..7 且无悬空麦子（bad=' + wheatBad + '）');
  ok(wheat >= farmland, '耕地全覆麦（wheat=' + wheat + ' farmland=' + farmland + '）');
  ok(farmWaterAt(at, nameOf, rec) > 0, '农田含水渠（水贴耕地）');
  ok(pumpkins < 5, '农田不再成垄南瓜/西瓜（残留干草料堆点缀 ≤4，实际 ' + pumpkins + '）');

  const vil = srcOf('../src/world/structures/village.js');
  ok(vil.includes('ID.farmland'), '农田材料含 farmland');
  ok(vil.includes("blockId('wheat_crop_' + stage)"), '小麦按确定性阶段放置');
  ok(vil.includes('Math.floor(rng() * 8)'), '生长阶段由布局 rng 抛签（确定性不变量）');
  ok(vil.includes('ID.melon') === false, '西瓜已从农田移除');
}

// 水渠检测：水与其四向邻格之一为耕地（同层相邻，农田水渠）
function farmWaterAt(at, nameOf, rec) {
  let n = 0;
  for (let x = rec.minX; x <= rec.maxX; x++) {
    for (let z = rec.minZ; z <= rec.maxZ; z++) {
      for (let y = 55; y < 80; y++) {
        if (nameOf(at(x, y, z)) !== 'water') continue;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (nameOf(at(x + dx, y, z + dz)) === 'farmland') { n++; break; }
        }
      }
    }
  }
  return n;
}

// ── ③ 全景烘焙：禁结构 + 单机位多群系交界 + 同点六面连续拍摄 ──
{
  const bake = srcOf('../src/render/PanoramaBake.js');
  // B57（2026-12-01）：全景改为"额外内容展示"，烘焙世界恢复结构生成（原"画面零建筑"口径作废）；
  // 单机位连续拍摄与多群系交界选点（现在作为找不到成对遗迹时的兜底）保持不变。
  ok(bake.includes('structureManager.disabled = true') === false, 'B57：烘焙世界恢复结构生成（额外内容入镜）');
  ok(bake.includes('function pickPanoramaSpot'), '单机位多群系交界选点存在（额外内容机位的兜底）');
  ok(bake.includes('const SPOT_PROBES'), '群系多样性探针集存在');
  ok(bake.includes('Biomes.MUSHROOM_FIELDS'), '蘑菇岛入镜优先（斑块锚点）');
  ok(bake.includes('avoidWaterYaw'), '水平面避水偏航存在');
  ok(bake.includes('const FACES = ['), '固定 FACES 六面共享同一 center（cubemap 连续无分界）');
  ok(bake.includes('FACE_PLANS') === false, '六面独立机位计划已移除（分界返工）');
  ok(bake.includes('releaseFace') === false, 'per-face 生命周期已移除（分界返工）');

  const settings = srcOf('../src/core/Settings.js');
  ok(settings.includes("gfx: 'full'"), '光照增强默认完整档（大满）');
  for (const k of ['gfxBloom: true', 'gfxGodRays: true', 'gfxWaterReflection: true', 'gfxShadows: true']) {
    ok(settings.includes(k), `完整档子项默认全开: ${k.split(':')[0]}`);
  }
}
});

// ── build48-bed-door ────────────────────────────────────────────────────────
await isolated(async () => {
// B48 轮 1 回归：村庄双格床 + 开门可通行（纯 node，不依赖服务器）
// 断言：
//   ① 村庄床成对：每个 bed_foot 都有同朝向、同 baseBlock 的相邻 bed_head（3 个 seed），
//     头尾数量相等，且床格没有被后续陈设覆盖（blocks 数组同格最后一次写入必须是床）
//   ② 注册面：16 个开门态 passable=true / 16 个关门态 false，活板门不受影响，solid 全部保持 true
//   ③ 碰撞面：村庄真实门洞里关门挡人、开门可过；可用横向窗口 ≥ 0.38（旧实现 0.2125，被门板吃掉）
//   ④ 小台阶：autoJump=false 时 1/16 门槛仍可踏越、整格台阶仍被挡（B42 语义不回退）
//   ⑤ 实体物理同口径（村民/僵尸走 EntityPhysics 也能过开门）
//   ⑥ 源码绊线：passable 白名单 / 两套物理跳过 / SMALL_STEP 常量 / 村庄双写床
const { readFileSync } = await import('fs');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { solveVillage } = await import('../src/world/structures/village.js');
const { Physics } = await import('../src/player/Physics.js');
const { EntityPhysics } = await import('../src/entity/EntityPhysics.js');
const { RedstoneSystem } = await import('../src/core/RedstoneSystem.js');
const { doorId } = await import('../src/core/blockShape.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const DIRS = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };
const makeRng = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; }; };
const mockGen = { getBaseHeight: () => 64, getBiome: () => 0 };

// ── ① 村庄床成对 ──
{
  let totalPairs = 0;
  for (const seed of [20200303, 777, 424242]) {
    const v = solveVillage(makeRng(seed), 0, 64, 0, mockGen);
    const feet = v.blocks.filter(([, , , id]) => BlockRegistry.getById(id)?.part === 'bed_foot');
    const heads = v.blocks.filter(([, , , id]) => BlockRegistry.getById(id)?.part === 'bed_head');
    ok(feet.length > 0, `seed ${seed} 有床（${feet.length} 张）`);
    ok(feet.length === heads.length, `seed ${seed} 床头床尾数量相等（${feet.length}/${heads.length}）`);
    let pairs = 0;
    for (const [x, y, z, id] of feet) {
      const def = BlockRegistry.getById(id);
      const [dx, dz] = DIRS[def.facing] || [0, 0];
      const head = heads.find(([hx, hy, hz]) => hx === x + dx && hy === y && hz === z + dz);
      ok(!!head, `seed ${seed} 床尾 (${x},${y},${z}) facing=${def.facing} 有相邻床头`);
      const hdef = BlockRegistry.getById(head[3]);
      ok(hdef.facing === def.facing && hdef.baseBlock === def.baseBlock, '床头与床尾同朝向同家族');
      pairs++;
    }
    totalPairs += pairs;

    // 同格最后写入者必须是床：防止床格被箱子/工作台/火把覆盖成"半张床"
    const lastAt = new Map();
    for (const [x, y, z, id] of v.blocks) lastAt.set(`${x},${y},${z}`, id);
    for (const [x, y, z, id] of [...feet, ...heads]) {
      const last = lastAt.get(`${x},${y},${z}`);
      const d = BlockRegistry.getById(last);
      ok(last === id && (d.part === 'bed_foot' || d.part === 'bed_head'),
        `床格 (${x},${y},${z}) 未被其它陈设覆盖（最后写入 ${d?.name}）`);
    }
  }
  ok(totalPairs >= 6, `三个 seed 合计床对数 ${totalPairs}（≥6）`);
}

// ── ② 注册面：passable 只在开门态 ──
{
  const doors = BlockRegistry.all().filter((b) => b.part === 'door_lower' || b.part === 'door_upper');
  const openDoors = doors.filter((b) => b.open);
  const closedDoors = doors.filter((b) => !b.open);
  ok(doors.length === 32, `门状态 32 个（当前 ${doors.length}）`);
  ok(openDoors.length === 16 && openDoors.every((b) => b.passable === true),
    '16 个开门态全部 passable=true');
  ok(closedDoors.length === 16 && closedDoors.every((b) => b.passable === false),
    '16 个关门态全部 passable=false（关门照旧挡人）');
  ok(doors.every((b) => b.solid === true), '门家族 solid 保持 true（渲染/剔除/光照/选取不受影响）');
  const traps = BlockRegistry.all().filter((b) => b.part === 'trapdoor');
  ok(traps.length === 8 && traps.every((b) => b.passable === false), '活板门 8 态都不受 passable 影响');
  ok(doors.every((b) => !!b.shape), '门仍带格内 shape（渲染 addBox 与关门碰撞同源）');
}

// ── 村庄平铺：把布局铺进抹平的世界（真实村庄方块，不掺地形）──
const STONE = BlockRegistry.getId('stone');
function flatVillageWorld() {
  const v = solveVillage(makeRng(20200303), 0, 64, 0, mockGen);
  const world = new World(20250903);
  for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) world.ensureChunk(cx, cz);
  for (let x = -48; x <= 48; x++) for (let z = -48; z <= 48; z++) {
    for (let y = 60; y <= 75; y++) world.setBlock(x, y, z, y <= 63 ? STONE : 0, false);
  }
  for (const [x, y, z, id] of v.blocks) world.setBlock(x, y, z, id, false);
  return { world, v };
}

// ── ③ 碰撞面：村庄门洞 ──
{
  const { world, v } = flatVillageWorld();
  const house = v.meta.houses[0];
  const [dx, dz] = house.door;
  const gy = house.groundY;
  const rs = new RedstoneSystem(world);
  const isOpenState = (x, y, z) => !!BlockRegistry.getById(world.getBlock(x, y, z))?.open;

  const phys = new Physics(world);
  const mk = (x, y, z, vz) => ({
    position: { x, y, z }, velocity: { x: 0, y: 0, z: vz },
    onGround: true, flying: false, gliding: false, spectator: false, inWater: false,
  });
  // 门外 → 门内（门朝 z-，门外在 z-1；脚踩草径顶面 15/16）
  const walk = (startX, frames = 120) => {
    const e = mk(startX, gy + 1 - 1 / 16, dz - 1.5, 4.3);
    for (let i = 0; i < frames; i++) { phys.collide(e, 1 / 60); e.velocity.z = 4.3; }
    return e;
  };

  // 关门：挡在门外
  const closed = walk(dx + 0.5);
  ok(!isOpenState(dx, gy + 1, dz), '门初始为关态');
  ok(closed.position.z < dz - 0.2, `关门挡人（停在 z=${closed.position.z.toFixed(3)}）`);

  // 开门：整段门洞里可用窗口 ≥ 0.38（旧实现只有 0.2125，且 11.5 只剩 1.25cm 余量）
  rs.toggleDoor(dx, gy + 1, dz);
  ok(isOpenState(dx, gy + 1, dz) && isOpenState(dx, gy + 2, dz), '整扇门切到开态（上下半同步）');
  let lo = Infinity, hi = -Infinity;
  for (let x = dx + 0.02; x <= dx + 0.98; x += 0.01) {
    const e = walk(x, 150);
    if (e.position.z > dz + 1.5) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  }
  const window = hi - lo;
  ok(window >= 0.38, `开门通行窗口 ${window.toFixed(3)}m（≥0.38；旧实现 0.2125）`);
  ok(lo < dx + 0.45 && hi > dx + 0.55, `窗口覆盖门格中线（${lo.toFixed(2)}~${hi.toFixed(2)}）`);

  // 门内 → 门外（回程同样可过）
  const e2 = mk(dx + 0.5, gy + 1, dz + 2.5, -4.3);
  for (let i = 0; i < 150; i++) { phys.collide(e2, 1 / 60); e2.velocity.z = -4.3; }
  ok(e2.position.z < dz - 0.5, `开门可从屋内出来（z=${e2.position.z.toFixed(3)}）`);

  // ⑤ 实体物理同口径：等高的走廊里，开门可过 / 关门挡人（EntityPhysics 无 auto-step，
  //    所以用平地面走廊而不是起伏的村庄内部）
  const corridor = () => {
    const w = new World(4321);
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk(cx, cz);
    for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) {
      for (let y = 60; y <= 70; y++) w.setBlock(x, y, z, y <= 63 ? STONE : 0, false);
    }
    for (let x = -4; x <= 4; x++) for (let y = 64; y <= 65; y++) w.setBlock(x, y, 0, STONE, false);
    w.setBlock(0, 64, 0, doorId('oak_door', 'lower', 'n', false), false);
    w.setBlock(0, 65, 0, doorId('oak_door', 'upper', 'n', false), false);
    return w;
  };
  const runMob = (w) => {
    const ep = new EntityPhysics(w);
    const mob = {
      position: { x: 0.5, y: 64.001, z: -1.5 }, velocity: { x: 0, y: 0, z: 4.3 },
      half: 0.3, height: 1.9, onGround: true, flying: false, noClip: false, dead: false,
    };
    for (let i = 0; i < 120; i++) { mob.velocity.z = 4.3; ep.collide(mob, 1 / 60); }
    return mob;
  };
  const wc = corridor();
  const mobClosed = runMob(wc);
  ok(mobClosed.position.z < -0.2, `实体物理：关门挡人（z=${mobClosed.position.z.toFixed(3)}）`);
  wc.setBlock(0, 64, 0, doorId('oak_door', 'lower', 'n', true), false);
  wc.setBlock(0, 65, 0, doorId('oak_door', 'upper', 'n', true), false);
  const mobOpen = runMob(wc);
  ok(mobOpen.position.z > 0.6, `实体物理：开门可过（z=${mobOpen.position.z.toFixed(3)}）`);
}

// ── ④ 小台阶：autoJump=false 时的 1/16 门槛与整格台阶 ──
{
  const { world, v } = flatVillageWorld();
  const house = v.meta.houses[0];
  const [dx, dz] = house.door;
  const gy = house.groundY;
  const rs = new RedstoneSystem(world);
  rs.toggleDoor(dx, gy + 1, dz);
  const phys = new Physics(world);
  phys.autoJump = false;
  const e = {
    position: { x: dx + 0.5, y: gy + 1 - 1 / 16, z: dz - 1.5 }, velocity: { x: 0, y: 0, z: 4.3 },
    onGround: true, flying: false, gliding: false, spectator: false, inWater: false,
  };
  for (let i = 0; i < 150; i++) { phys.collide(e, 1 / 60); e.velocity.z = 4.3; }
  ok(e.position.z > dz + 1.0, `关掉自动跳跃也能迈过 1/16 门槛进门（z=${e.position.z.toFixed(3)}）`);
  ok(Math.abs(e.position.y - (gy + 1)) < 0.02, `站在木地板高度（y=${e.position.y.toFixed(3)}）`);

  // 整格台阶仍受开关门控（B42 语义不回退）
  const w2 = new World(999);
  for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w2.ensureChunk(cx, cz);
  for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) {
    for (let y = 60; y <= 68; y++) w2.setBlock(x, y, z, y <= 63 ? STONE : 0, false);
  }
  for (let z = 0; z <= 3; z++) for (let x = -4; x <= 4; x++) w2.setBlock(x, 64, z, STONE, false);
  const step = (auto) => {
    const p = new Physics(w2); p.autoJump = auto;
    const ent = {
      position: { x: 0.5, y: 64, z: -2.5 }, velocity: { x: 0, y: 0, z: 4.3 },
      onGround: true, flying: false, gliding: false, spectator: false, inWater: false,
    };
    for (let i = 0; i < 60; i++) { p.collide(ent, 1 / 60); ent.velocity.z = 4.3; }
    return ent;
  };
  ok(step(true).position.y > 64.9, 'autoJump=true：整格台阶照旧踏越');
  const off = step(false);
  ok(off.position.y < 64.05 && off.position.z < -0.2, `autoJump=false：整格台阶仍被挡（y=${off.position.y.toFixed(3)}）`);
}

// ── ⑥ 源码绊线 ──
{
  const vil = srcOf('../src/world/structures/village.js');
  ok(vil.includes("bedId('head', 's')") && vil.includes("bedId('foot', 's')"), '村庄床头尾双写');
  ok(!/setAt\([^)]*ID\.bed\)/.test(vil), '旧的单格 ID.bed 写法已退场');

  const bd = srcOf('../src/blocks/BlockDefs.js');
  ok(bd.includes('passable: open'), '开门态由 open 派生 passable');

  const reg = srcOf('../src/core/BlockRegistry.js');
  ok(reg.includes('passable: def.passable ?? false'), 'passable 进 BlockRegistry 白名单');

  const phy = srcOf('../src/player/Physics.js');
  ok(phy.includes('if (def.passable) continue;'), 'Physics：碰撞循环跳过 passable');
  ok(phy.includes('const SMALL_STEP = 0.6;'), 'Physics：原版步高常量存在');
  ok(phy.includes('smallStep || entity.isMob || this.autoJump'), '小台阶不受自动跳跃开关门控');
  ok((phy.match(/if \(def\.passable\) continue;/g) || []).length >= 2,
    'Physics 的 moveAxis 与 _yClearAt 都跳过 passable（两处）');

  const ephy = srcOf('../src/entity/EntityPhysics.js');
  ok(ephy.includes('if (def.passable) continue;'), 'EntityPhysics 同口径跳过 passable');
}
});

// ── structure-determinism ────────────────────────────────────────────────────────
await isolated(async () => {
// 结构生成确定性回归（node 直跑，无需服务器）
// 断言四条不变量：
//   ① 同 seed 双次生成 → 区块字节完全一致
//   ② 区块生成顺序无关（正向 vs 逆序）→ 字节一致（跨区块裁剪正确性的根基）
//   ③ 跨区块结构连续：测试平台横跨多个区块，逐列读回不断裂
//   ④ 单区块生成耗时在预算内（结构扫描不拖垮区块管线）
// 用法：node tests/worldgen.mjs（CI 经 server/tests/run-all-tests.sh 调用）
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { registerStructureType } = await import('../src/world/structures/StructureManager.js');
const { fillBox } = await import('../src/world/structures/StructureKit.js');
await import('../src/blocks/BlockDefs.js');
const { pass, fail, finish, configure } = await import('./harness.mjs');

const SEED = 20250903;
const REGION = 16; // 区块范围 [-16,16]，33×33=1089 块（cell=16 的锚点抖动跨 16 区块，区域须盖满候选）
const PLATFORM_ID_NAME = 'stone_bricks';

// 测试结构：chance=1 + 无坡度限制 → 命中 cell 必放置；平台 97×5 横跨约 6 个区块
registerStructureType('test-platform', {
  cell: 16,
  radius: 48,
  chance: 1,
  salt: 777,
  biomes: null,
  maxSlope: 255,
  solve(rng, ax, groundY, az) {
    const blocks = [];
    fillBox(blocks, ax - 48, groundY, az - 2, ax + 48, groundY, az + 2,
      BlockRegistry.getId(PLATFORM_ID_NAME));
    return { blocks, meta: {} };
  },
});

function makeGen() { return new TerrainGenerator(SEED); }

function genRegion(order = 'forward') {
  const gen = makeGen();
  const coords = [];
  for (let cx = -REGION; cx <= REGION; cx++)
    for (let cz = -REGION; cz <= REGION; cz++)
      coords.push([cx, cz]);
  if (order === 'reverse') coords.reverse();
  const chunks = new Map();
  for (const [cx, cz] of coords) {
    const c = new Chunk(cx, cz);
    gen.generateChunk(c);
    chunks.set(cx + ',' + cz, c);
  }
  return { gen, chunks };
}

function regionDigest(chunks) {
  // 按键名排序后串联哈希（Map 插入序=生成序，直接遍历会对顺序敏感）；
  // 区块内步长 7 采样双滚动哈希
  let h1 = 0x811c9dc5, h2 = 0x01000193, total = 0;
  const keys = [...chunks.keys()].sort();
  for (const k of keys) {
    const b = chunks.get(k).blocks;
    total += b.length;
    for (let i = 0; i < b.length; i += 7) {
      h1 = Math.imul(h1 ^ b[i], 16777619) >>> 0;
      h2 = Math.imul(h2 ^ b[i], 2246822519) >>> 0;
    }
  }
  return { total, h1, h2 };
}

function readBlock(chunks, wx, wy, wz) {
  const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
  const c = chunks.get(cx + ',' + cz);
  if (!c) return -1;
  return c.get(wx - cx * 16, wy, wz - cz * 16);
}

// ── ① 同 seed 双次生成字节一致 ─────────────────────────────────────────
const a = genRegion('forward');
const b = genRegion('forward');
const da = regionDigest(a.chunks), db = regionDigest(b.chunks);
if (da.total !== db.total || da.h1 !== db.h1 || da.h2 !== db.h2) {
  fail(`双次生成不一致: ${JSON.stringify(da)} vs ${JSON.stringify(db)}`);
}
pass(`① 确定性: ${da.total} 字节, 两次一致`);

// ── ② 生成顺序无关 ─────────────────────────────────────────────────────
const r = genRegion('reverse');
const dr = regionDigest(r.chunks);
if (dr.total !== da.total || dr.h1 !== da.h1 || dr.h2 !== da.h2) {
  fail(`顺序相关: 正序 ${JSON.stringify(da)} vs 逆序 ${JSON.stringify(dr)}`);
}
pass('② 顺序无关: 正序/逆序字节一致');

// ── ③ 跨区块结构连续 ───────────────────────────────────────────────────
const worldMin = -REGION * 16, worldMax = REGION * 16 + 15;
const allRecs = a.gen.structureManager.debugRecords().filter(x => x.name === 'test-platform');
// 只断言完全落在生成区域内的记录（边界处的锚点其平台延伸到未生成区块，属正常）
const recs = allRecs.filter(x => x.minX >= worldMin && x.maxX <= worldMax && x.minZ >= worldMin && x.maxZ <= worldMax);
if (allRecs.length === 0) fail('区域内未找到任何测试结构锚点（扫描/选址失效）');
if (recs.length === 0) fail(`${allRecs.length} 个锚点全部越出区域（区域过小或抖动异常），无法做连续性断言`);
const platformId = BlockRegistry.getId(PLATFORM_ID_NAME);
let checked = 0;
for (const rec of recs) {
  for (let wx = rec.minX; wx <= rec.maxX; wx++) {
    const id = readBlock(a.chunks, wx, rec.groundY, rec.az);
    if (id !== platformId) {
      fail(`平台断裂 @(${wx},${rec.groundY},${rec.az}) 期望 ${platformId} 实得 ${id}（锚点 ${rec.ax},${rec.az}）`);
    }
    checked++;
  }
}
pass(`③ 跨区块连续: ${recs.length} 个锚点平台逐列检查 ${checked} 列无断裂`);

// ── ④ 单区块生成耗时预算 ───────────────────────────────────────────────
{
  const gen = makeGen();
  const c = new Chunk(0, 0);
  const t0 = performance.now();
  gen.generateChunk(c);
  const ms = performance.now() - t0;
  if (ms > 200) fail(`单区块生成耗时异常: ${ms.toFixed(1)}ms`);
  pass(`④ 性能: 单区块生成 ${ms.toFixed(1)}ms（含测试结构扫描）`);
}
});

finish('worldgen');
