// build59-water-lightcolor.mjs -- Build 59 R5 水体观感回归（纯 node）
// 断言分四组：
//   ① 水深色表：单调压暗、向蓝收敛、取值合法、深度覆盖足够
//   ② 网格：水深采样助手存在；合并水顶面按四角深度写顶点色（不新增顶点属性）
//   ③ 水体着色器：三组八度波纹、振幅随视角变化、菲涅尔分层反射强度、日月高光
//   ④ 接线/红线：水材质仍走既有注入、新增顶点属性为 0 字节、worker 路径共用同一收集代码
import { readFileSync } from 'fs';
import { WATER_DEPTH_TINT } from '../src/render/ChunkMesh.js';
import { ok, finish } from './harness.mjs';

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ── ① 水深色表 ─────────────────────────────────────────────────────────
{
  ok(Array.isArray(WATER_DEPTH_TINT) && WATER_DEPTH_TINT.length >= 10,
    '色表覆盖至少 10 个深度档（当前 ' + WATER_DEPTH_TINT.length + '）');
  ok(WATER_DEPTH_TINT[0] === null, '0 号是占位（深度从 1 起）');
  let valid = true, mono = true, bluer = true;
  for (let i = 1; i < WATER_DEPTH_TINT.length; i++) {
    const t = WATER_DEPTH_TINT[i];
    if (!Array.isArray(t) || t.length !== 3) { valid = false; continue; }
    for (const v of t) if (!(v >= 0 && v <= 1)) valid = false;
    if (i > 1 && lum(t) > lum(WATER_DEPTH_TINT[i - 1]) + 1e-9) mono = false;
    if (i > 1 && (t[2] - t[0]) < (WATER_DEPTH_TINT[i - 1][2] - WATER_DEPTH_TINT[i - 1][0])) bluer = false;
  }
  ok(valid, '所有档位都是 3 个 [0,1] 分量');
  ok(mono, '深度越大越暗（吸收色单调压暗）');
  ok(bluer, '深度越大越偏蓝（R−B 单调变负）');
  ok(lum(WATER_DEPTH_TINT[1]) - lum(WATER_DEPTH_TINT[WATER_DEPTH_TINT.length - 1]) > 0.45,
    '最浅与最深档亮度差 > 45%（实测屏幕亮度差 31.6%，浅/深一眼能分出来）');
  ok(lum(WATER_DEPTH_TINT[1]) > 0.8, '最浅档基本不压暗（浅水保持通透）');
}

// ── ② 网格端 ───────────────────────────────────────────────────────────
{
  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(cm.includes('_waterDepthAt('), '有水深采样助手');
  ok(cm.includes("if (this._solidAt(x, yy, z) !== waterId) break;"),
    '水深 = 从水面格向下连续同 id 水的格数');
  ok(cm.includes('WATER_DEPTH_TINT[this._waterDepthAt(cxr, y, czr)]'),
    '合并水顶面按四角各自深度取色（不是整片一个色）');
  ok(cm.includes('wCol.push(k[0], k[1], k[2])'), '深度色写进顶点色（复用既有通道）');
  ok(cm.includes("for (const [cxr, czr] of [[x0, z0], [x0, z1], [x1, z0], [x1, z1]])"),
    '四角顺序与顶点顺序一致（不会被搅成条纹）');
  // 红线：水材质顶点属性集合不变
  const waterAttr = cm.slice(cm.indexOf("geo.setAttribute('voxelLight'"));
  ok(!waterAttr.includes("geo.setAttribute('aDepth'"), '没有新增水深顶点属性');
  ok(cm.includes("geo.setAttribute('color', new THREE.Float32BufferAttribute(g.color, 3))"),
    '水仍用 position/normal/uv/color/voxelLight 五个属性（新增属性 0 字节）');
  // worker 与同步路径共用同一收集函数（深度染色两条路径都生效）
  ok(cm.includes('_collectData(') && cm.includes('this._mergeWaterTops('),
    '合并水顶面在共享收集流程里（worker 路径同样有水深色）');
}

// ── ③ 水体着色器 ───────────────────────────────────────────────────────
{
  const voxel = srcOf('../src/render/VoxelLight.js');
  ok(voxel.includes('float ripAmp = mix(0.030, 0.075, 1.0 - ndv)'),
    '波纹振幅随视角变化（正视平缓、掠射起伏明显）');
  ok(voxel.includes("+ 0.35 * sin((vWorldPos.x + vWorldPos.z) * 4.3 + uTime * 3.1)"),
    '第三组八度（不同频率/相位叠加，不是单波形）');
  ok(voxel.includes("+ 0.35 * cos((vWorldPos.x - vWorldPos.z) * 3.9 - uTime * 2.7)"),
    '第二轴的第三组八度');
  ok(voxel.includes('mix(0.30, 0.86, fresnel)'),
    '反射强度按菲涅尔分层（正视 0.30 / 掠射 0.86）');
  ok(!voxel.includes('fresnel * 0.55'), '旧的固定 0.55 反射权重已移除');
  ok(voxel.includes("uSunColor * specS * sunVis * 1.1") && voxel.includes('specM * moonVis'),
    '太阳/月亮高光仍按各自光色标定');
  // B60 R2：方块光倒影改按顶点色号染色（火把旁暖橙、海晶灯旁青），未染色处回落 uTorchTint
  ok(voxel.includes('blkTint * vVoxelLight.y * glint'), '火光倒影（近岸暖光斑）保留，且随色号染色');
  ok(voxel.includes('mix(uTorchTint, length(vBlockColor) > 0.002 ? vBlockColor : uTorchTint, uColoredLight)'),
    '染色兜底式：关彩色/未染色处等于 uTorchTint');
  ok(voxel.includes('const FOG_HEIGHT_GLSL') && voxel.includes("replace('#include <fog_fragment>', FOG_HEIGHT_GLSL)"),
    '水体同样吃高度雾（两条 fog chunk 替换都还在）');
}

// ── ④ 校验线 ───────────────────────────────────────────────────────────
{
  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(!cm.includes('WATER_DEPTH_TINT[0] ='), '色表是常量表，不在运行时改写');
  ok(cm.includes('export const WATER_DEPTH_TINT'), '色表对外导出（可被测试与调参引用）');
  // 深度上限：24 格（避免深井扫描过长，超出后按最深一档收口）
  ok(cm.includes('yy > y - 24'), '水深扫描上限 24 格（构建耗时受控）');
}

finish();
