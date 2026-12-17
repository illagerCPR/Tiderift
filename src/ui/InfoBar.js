// InfoBar.js -- 游戏内左上角信息栏：坐标 / 生物群系 / 时间 / 准星目标 / 所处建筑 /（联机）网络 RTT
import { t } from '../i18n/index.js';
import { BiomeNames } from '../world/biomes.js';
import { anchorToSide } from './direction.js'; // B63：LTR/RTL 贴边镜像

const BUILDING_CHECK_INTERVAL = 500; // 建筑归属查询节流（毫秒）——recordsAround 按需求解不宜每帧

export class InfoBar {
  constructor() {
    this.el = document.createElement('div');
    this.el.style.cssText = `
      position: absolute; top: 8px; z-index: 10;
      padding: 6px 10px; background: rgba(0,0,0,0.45);
      border: 1px solid rgba(255,255,255,0.2); border-radius: 2px;
      color: #fff; font-family: monospace; font-size: 13px;
      line-height: 1.5; pointer-events: none; display: none;
      text-shadow: 1px 1px 0 #000;
    `;
    this.coordLine = document.createElement('div');
    this.biomeLine = document.createElement('div');
    this.biomeLine.style.cssText = 'color: #a0e0ff; margin-top: 2px;';
    this.timeLine = document.createElement('div');
    this.timeLine.style.cssText = 'color: #ffe0a0; margin-top: 2px;';
    this.targetLine = document.createElement('div');
    this.targetLine.style.cssText = 'color: #c0ffc0; margin-top: 2px;';
    this.buildingLine = document.createElement('div'); // W2：所处建筑（荒野时隐藏）
    this.buildingLine.style.cssText = 'color: #ffc0e0; margin-top: 2px; display: none;';
    this.rttLine = document.createElement('div'); // 阶段10：联机 RTT（无数据显示且不占行高）
    this.rttLine.style.cssText = 'color: #c8b8ff; margin-top: 2px; display: none;';
    this.el.appendChild(this.coordLine);
    this.el.appendChild(this.biomeLine);
    this.el.appendChild(this.timeLine);
    this.el.appendChild(this.targetLine);
    this.el.appendChild(this.buildingLine);
    this.el.appendChild(this.rttLine);
    anchorToSide(this.el, 'left', '8px'); // B63：RTL 时信息栏换到右上角
    document.body.appendChild(this.el);
    this._biomeCache = new Map();
    this._buildingCheckAt = 0;
    this._building = null;
    // Build 65 R7：缓存上一次写入的文本，只在内容变化时写 DOM（原每帧写全部行）
    this._textCache = { coord: '', biome: '', time: '', target: '', building: '', rtt: '' };
  }

  show() { this.el.style.display = 'block'; }
  hide() { this.el.style.display = 'none'; }

  // update(player, generator, sky, crosshairInfo, rttMs = null, dimensionName = null, rttJitterMs = null)
  //   crosshairInfo: null 或 { type: 'block'|'mob', displayName, name }
  //   rttMs: 阶段10 联机平滑 RTT（毫秒），null=单机/未测得（隐藏该行）
  //   dimensionName: 非主世界维度名（生物群系行加"维度: X ｜"前缀；null=主世界）
  //   rttJitterMs: 阶段11 RTT 抖动（毫秒），null=未测得（网络行不显示 ± 部分）
  //   viewPos: B41 灵魂出窍时的相机坐标（null=玩家坐标）
  // viewPos（B41）：灵魂出窍时用相机坐标（侦察坐标才有意义）；null=用玩家坐标
  update(player, generator, sky, crosshairInfo, rttMs = null, dimensionName = null, rttJitterMs = null, viewPos = null) {
    const at = viewPos || player.position;
    const x = at.x;
    const y = at.y;
    const z = at.z;
    const coordText = `XYZ: ${x.toFixed(2)} / ${y.toFixed(2)} / ${z.toFixed(2)}`;
    if (this._textCache.coord !== coordText) {
      this._textCache.coord = coordText;
      this.coordLine.textContent = coordText;
    }

    // 生物群系全维度显示：维度生成器自带 biomeNames 名表（主世界走 biomes.js 的 BiomeNames）；
    // 非主世界额外前缀"维度: X ｜"
    const biome = generator.getBiome(x, z);
    const biomeLabel = generator.biomeNames ? generator.biomeNames[biome] : BiomeNames[biome];
    const biomeText = dimensionName
      ? t('维度: {d} ｜ 生物群系: {b}', { d: t(dimensionName), b: biomeLabel ? t(biomeLabel) : t('未知') })
      : t('生物群系: {b}', { b: biomeLabel ? t(biomeLabel) : t('未知') });
    if (this._textCache.biome !== biomeText) {
      this._textCache.biome = biomeText;
      this.biomeLine.textContent = biomeText;
    }

    if (sky) {
      let timeText;
      if (sky.dimDef && sky.dimDef.sky && sky.dimDef.sky.polarDay) {
        // 永昼维度（天域）：太阳恒亮无时钟语义
        timeText = t('时间: 永昼');
      } else if (sky.dimDef && sky.dimDef.noDayCycle) {
        // 无昼夜维度（下界/末地）：时钟无意义
        timeText = t('时间: 无昼夜');
      } else {
        // 局部变量命名 timeVal——避开 i18n 的 t()（Build 5，遮蔽会让 t('...') 命中数字报错）
        const timeVal = sky.time;
        const totalMinutes = Math.floor(timeVal * 24 * 60);
        const hh = Math.floor(totalMinutes / 60) % 24;
        const mm = totalMinutes % 60;
        const hhStr = String(hh).padStart(2, '0');
        const mmStr = String(mm).padStart(2, '0');
        timeText = t('时间: {t}', { t: `${hhStr}:${mmStr}` });
      }
      if (this._textCache.time !== timeText) {
        this._textCache.time = timeText;
        this.timeLine.textContent = timeText;
      }
    }

    let targetText;
    if (crosshairInfo) {
      const label = crosshairInfo.type === 'mob' ? t('准星实体') : t('准星方块');
      targetText = `${label}: ${crosshairInfo.displayName}`;
    } else {
      targetText = '';
    }
    if (this._textCache.target !== targetText) {
      this._textCache.target = targetText;
      this.targetLine.textContent = targetText;
    }

    // W2：所处建筑（0.5s 节流；荒野隐藏该行）
    const now = performance.now();
    if (now - this._buildingCheckAt > BUILDING_CHECK_INTERVAL) {
      this._buildingCheckAt = now;
      const sm = generator && generator.structureManager;
      this._building = (sm && sm.structureNameAt) ? sm.structureNameAt(x, z) : null;
    }
    if (this._building) {
      if (this.buildingLine.style.display !== 'block') this.buildingLine.style.display = 'block';
      const buildingText = t('建筑: {b}', { b: t(this._building) });
      if (this._textCache.building !== buildingText) {
        this._textCache.building = buildingText;
        this.buildingLine.textContent = buildingText;
      }
    } else {
      if (this.buildingLine.style.display !== 'none') this.buildingLine.style.display = 'none';
    }

    if (rttMs != null) {
      if (this.rttLine.style.display !== 'block') this.rttLine.style.display = 'block';
      // 阶段11：抖动可测时显示 ± 部分（jitter 为相邻 RTT 样本差的 EMA，向上取整）
      const rttText = rttJitterMs != null
        ? t('网络: {v}', { v: `${Math.round(rttMs)}ms ±${Math.ceil(rttJitterMs)}ms` })
        : t('网络: {v}', { v: `${Math.round(rttMs)}ms` });
      if (this._textCache.rtt !== rttText) {
        this._textCache.rtt = rttText;
        this.rttLine.textContent = rttText;
      }
    } else {
      if (this.rttLine.style.display !== 'none') this.rttLine.style.display = 'none';
    }
  }
}
