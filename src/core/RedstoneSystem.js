// RedstoneSystem.js -- 红石信号传播与方块交互
// 最小实现：lever/button 激活 -> 红石粉传播 -> piston/lamp/TNT/door 响应
import { doorId, trapdoorId } from './blockShape.js';
import { BlockRegistry } from '../core/BlockRegistry.js';
import { posKey, parsePosKey } from './posKey.js';

const REDSTONE_WIRE = 'redstone_wire';
const REDSTONE_TORCH = 'redstone_torch';
const REDSTONE_BLOCK = 'redstone_block';
const REDSTONE_LAMP = 'redstone_lamp';
const LEVER = 'lever';
const STONE_BUTTON = 'stone_button';
const OAK_BUTTON = 'oak_button';
const PISTON = 'piston';
const STICKY_PISTON = 'sticky_piston';
const PISTON_HEAD = 'piston_head';
const TNT = 'tnt';
const OAK_DOOR = 'oak_door';
const IRON_DOOR = 'iron_door';
const OAK_TRAPDOOR = 'oak_trapdoor';

const POWER_SOURCES = new Set([LEVER, STONE_BUTTON, OAK_BUTTON, REDSTONE_TORCH, REDSTONE_BLOCK]);
const POWER_CONSUMERS = new Set([REDSTONE_LAMP, PISTON, STICKY_PISTON, TNT, OAK_DOOR, IRON_DOOR, OAK_TRAPDOOR]);

export class RedstoneSystem {
  constructor(world) {
    this.world = world;
    this.poweredBlocks = new Map(); // "x,y,z" -> boolean
    this.pendingUpdates = new Map(); // 待处理坐标："x,y,z" -> [x,y,z]（BFS 复用入队坐标，免逐键反解析）
    this.buttonTimers = new Map(); // "x,y,z" -> 剩余激活时间
    this.onStateChange = null;    // 红石源状态回调 (x,y,z,on) => void，由 Game 注入（联机广播）
    // B48：TNT 通电回调 (x,y,z) => void，由 Game 注入 → TntSystem.prime（引信/爆炸/表现都归 TntSystem）
    this.onTntPowered = null;
  }

  key(x, y, z) { return posKey(x, y, z); }

  // 玩家右键交互：切换拉杆/按钮状态
  onBlockInteract(x, y, z, blockId) {
    const def = BlockRegistry.getById(blockId);
    if (!def) return false;
    
    if (def.name === LEVER) {
      const k = this.key(x, y, z);
      const current = this.poweredBlocks.get(k) || false;
      const next = !current;
      if (next) this.poweredBlocks.set(k, true);
      else this.poweredBlocks.delete(k);
      this.scheduleUpdate(x, y, z);
      if (this.onStateChange) this.onStateChange(x, y, z, next);
      return true;
    }
    
    if (def.name === STONE_BUTTON || def.name === OAK_BUTTON) {
      const k = this.key(x, y, z);
      this.poweredBlocks.set(k, true);
      this.buttonTimers.set(k, 1.0); // 1秒后自动关闭
      this.scheduleUpdate(x, y, z);
      if (this.onStateChange) this.onStateChange(x, y, z, true);
      return true;
    }
    
    return false;
  }

  // 联机远端红石源状态落地（lever/button 对齐，红石网络随之收敛）
  applyRemoteState(x, y, z, on) {
    const k = this.key(x, y, z);
    const bid = this.world.getBlock(x, y, z);
    const def = BlockRegistry.getById(bid);
    if (on) {
      this.poweredBlocks.set(k, true);
      if (def && (def.name === STONE_BUTTON || def.name === OAK_BUTTON)) {
        this.buttonTimers.set(k, 1.0);
      }
    } else {
      this.poweredBlocks.delete(k);
      this.buttonTimers.delete(k);
    }
    this.scheduleUpdate(x, y, z);
  }

  // 安排红石更新（标记周围方块需要重新计算信号）
  scheduleUpdate(x, y, z) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bx = x + dx, by = y + dy, bz = z + dz;
          this.pendingUpdates.set(this.key(bx, by, bz), [bx, by, bz]);
        }
      }
    }
    this.pendingUpdates.set(this.key(x, y, z), [x, y, z]);
  }

  // 获取方块的信号强度（0-15）
  getPower(x, y, z, excludeDir = null) {
    let maxPower = 0;
    
    // 检查6个相邻方块
    const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (const [dx, dy, dz] of dirs) {
      if (excludeDir && dx === excludeDir[0] && dy === excludeDir[1] && dz === excludeDir[2]) continue;
      const bid = this.world.getBlock(x + dx, y + dy, z + dz);
      if (bid === 0) continue;
      const def = BlockRegistry.getById(bid);
      if (!def) continue;
      
      const k = this.key(x + dx, y + dy, z + dz);
      
      if (def.name === LEVER || def.name === STONE_BUTTON || def.name === OAK_BUTTON) {
        if (this.poweredBlocks.get(k)) maxPower = Math.max(maxPower, 15);
      } else if (def.name === REDSTONE_TORCH) {
        maxPower = Math.max(maxPower, 15);
      } else if (def.name === REDSTONE_BLOCK) {
        maxPower = Math.max(maxPower, 15);
      } else if (def.name === REDSTONE_WIRE) {
        const wirePower = this.poweredBlocks.get(k) ? 15 : 0;
        if (wirePower > 0) maxPower = Math.max(maxPower, wirePower - 1);
      }
    }
    
    return maxPower;
  }

  // 更新红石网络（每帧调用，处理 pendingUpdates）
  update(dt) {
    // 按钮计时器
    for (const [k, time] of this.buttonTimers) {
      const newTime = time - dt;
      if (newTime <= 0) {
        this.buttonTimers.delete(k);
        this.poweredBlocks.delete(k);
        const { x, y, z } = parsePosKey(k);
        this.scheduleUpdate(x, y, z);
        if (this.onStateChange) this.onStateChange(x, y, z, false); // 按钮自动关闭也要广播
      } else {
        this.buttonTimers.set(k, newTime);
      }
    }
    
    if (this.pendingUpdates.size === 0) return;
    
    // BFS 传播红石信号
    const toProcess = [...this.pendingUpdates];
    this.pendingUpdates.clear();
    
    for (const [k, [x, y, z]] of toProcess) {
      const bid = this.world.getBlock(x, y, z);
      if (bid === 0) { this.poweredBlocks.delete(k); this.buttonTimers.delete(k); continue; }
      const def = BlockRegistry.getById(bid);
      if (!def) { this.poweredBlocks.delete(k); this.buttonTimers.delete(k); continue; }
      
      if (def.name === LEVER || def.name === STONE_BUTTON || def.name === OAK_BUTTON) {
        // 源方块状态由交互/按钮计时器维护；更新传播不重算、也不清理
      } else if (def.name === REDSTONE_WIRE) {
        const power = this.getPower(x, y, z);
        const wasPowered = this.poweredBlocks.get(k) || false;
        const isPowered = power > 0;
        if (wasPowered !== isPowered) {
          if (isPowered) this.poweredBlocks.set(k, true);
          else this.poweredBlocks.delete(k);
          this.scheduleUpdate(x, y, z);
        }
      } else if (def.baseBlock === REDSTONE_LAMP) {
        // B28：红石灯 = 未充能本名 + `_lit` 两态方块（此前恒亮 light:15、充能与否无外观差别）
        const power = this.getPower(x, y, z);
        const wasPowered = this.poweredBlocks.get(k) || false;
        const isPowered = power > 0;
        if (wasPowered !== isPowered) {
          if (isPowered) this.poweredBlocks.set(k, true);
          else this.poweredBlocks.delete(k);
          this.setLampLit(x, y, z, isPowered);
          this.scheduleUpdate(x, y, z);
        }
      } else if (def.name === PISTON || def.name === STICKY_PISTON) {
        const power = this.getPower(x, y, z);
        const wasPowered = this.poweredBlocks.get(k) || false;
        const isPowered = power > 0;
        if (wasPowered !== isPowered) {
          if (isPowered) this.poweredBlocks.set(k, true);
          else this.poweredBlocks.delete(k);
          if (isPowered) {
            this.activatePiston(x, y, z, def.name === STICKY_PISTON);
          } else {
            this.retractPiston(x, y, z, def.name === STICKY_PISTON);
          }
        }
      } else if (def.name === TNT) {
        this.poweredBlocks.delete(k); // TNT 充能状态不需要持久化
        const power = this.getPower(x, y, z);
        if (power > 0) {
          // B48：通电只"点燃"（交给 TntSystem 走 4s 引信），不再当帧爆炸
          if (this.onTntPowered) this.onTntPowered(x, y, z);
        }
      } else if (def.part === 'door_lower' || def.part === 'door_upper') {
        // B27/Build 65 R6：整扇门只在「下半」记一份红石状态（旧版上下半各记一份会让
        // 同一轮 BFS 门被切换两次，且断电分支旧代码不写方块导致门永不关闭）。
        const yLower = def.part === 'door_upper' ? y - 1 : y;
        const lowerKey = this.key(x, yLower, z);
        const upperKey = this.key(x, yLower + 1, z);
        if (k !== lowerKey) this.poweredBlocks.delete(k); // 清掉旧存档/旧逻辑的上半条目
        const lowerDef = BlockRegistry.getById(this.world.getBlock(x, yLower, z));
        if (!lowerDef || (lowerDef.part !== 'door_lower' && lowerDef.part !== 'door_upper')) {
          this.poweredBlocks.delete(lowerKey);
          continue;
        }
        // 红石源可能贴着任一半；两半取最大信号（原版语义：门任一半充能即开）
        const power = Math.max(this.getPower(x, yLower, z), this.getPower(x, yLower + 1, z));
        const isPowered = power > 0;
        const wasPowered = this.poweredBlocks.get(lowerKey) || false;
        if (wasPowered !== isPowered) {
          if (isPowered) this.poweredBlocks.set(lowerKey, true);
          else this.poweredBlocks.delete(lowerKey);
          this.poweredBlocks.delete(upperKey); // 规范账本：门状态只存下半键
          this.setDoorOpen(x, yLower, z, isPowered);
        }
      } else if (def.part === 'trapdoor') {
        const power = this.getPower(x, y, z);
        const wasPowered = this.poweredBlocks.get(k) || false;
        const isPowered = power > 0;
        if (wasPowered !== isPowered) {
          if (isPowered) this.poweredBlocks.set(k, true);
          else this.poweredBlocks.delete(k);
          this.setTrapdoorOpen(x, y, z, isPowered);
        }
      } else {
        // 非红石状态载体：清掉遗留条目（防止 poweredBlocks 只增不减并写进存档）
        this.poweredBlocks.delete(k);
        this.buttonTimers.delete(k);
      }
    }
  }

  // 激活活塞（推出活塞头）
  activatePiston(x, y, z, sticky) {
    // 简化：不实际推动方块，只放置 piston_head
    const headId = BlockRegistry.getId('piston_head');
    // 检查上方是否为空
    const above = this.world.getBlock(x, y + 1, z);
    if (above === 0) {
      this.world.setBlock(x, y + 1, z, headId);
    }
  }

  // 收回活塞
  retractPiston(x, y, z, sticky) {
    const headId = BlockRegistry.getId('piston_head');
    const above = this.world.getBlock(x, y + 1, z);
    if (above === headId) {
      this.world.setBlock(x, y + 1, z, 0);
    }
    if (sticky) {
      // 粘性活塞拉回上方方块（简化：只拉一格）
      const aboveAbove = this.world.getBlock(x, y + 2, z);
      if (aboveAbove !== 0 && aboveAbove !== headId) {
        const def = BlockRegistry.getById(aboveAbove);
        if (def && !def.solid) return;
        this.world.setBlock(x, y + 2, z, 0);
        this.world.setBlock(x, y + 1, z, aboveAbove);
      }
    }
  }

  // B28：红石灯充能态切换（未充能本名 ⇄ `redstone_lamp_lit`）。方块 ID 即状态，
  // 落 World.setBlock（存档/联机账本/光照增量全路径收口）；light 15 只在充能态生效。
  setLampLit(x, y, z, lit) {
    const def = BlockRegistry.getById(this.world.getBlock(x, y, z));
    if (!def || def.baseBlock !== REDSTONE_LAMP) return false;
    if (def.lit === lit) return false;
    const nid = BlockRegistry.getId(lit ? `${REDSTONE_LAMP}_lit` : REDSTONE_LAMP);
    if (!nid) return false;
    this.world.setBlock(x, y, z, nid);
    return true;
  }

  // 切换门/活板门开合（B27：状态 = 方块 ID 家族；废除旧"删除方块表示打开"）
  toggleDoor(x, y, z) {
    const bid = this.world.getBlock(x, y, z);
    if (bid === 0) return false;
    const def = BlockRegistry.getById(bid);
    if (!def || !def.part) return false;
    if (def.part === 'trapdoor') {
      const nid = trapdoorId(def.facing, !def.open);
      if (!nid) return false;
      this.world.setBlock(x, y, z, nid);
      return true;
    }
    return this.setDoorOpen(x, y, z, !def.open);
  }

  // 把整扇门（上下半同步）切到目标开合态；从任一半的坐标调用均可。
  // 返回 true = 已切换（setBlock 落账本/联机自动同步）。
  setDoorOpen(x, y, z, open) {
    const def = BlockRegistry.getById(this.world.getBlock(x, y, z));
    if (!def || (def.part !== 'door_lower' && def.part !== 'door_upper')) return false;
    const yLower = def.part === 'door_upper' ? y - 1 : y;
    const lid = doorId(def.baseBlock, 'lower', def.facing, open);
    const uid = doorId(def.baseBlock, 'upper', def.facing, open);
    if (!lid || !uid) return false;
    if (this.world.getBlock(x, yLower, z) === lid && this.world.getBlock(x, yLower + 1, z) === uid) {
      return true; // 已是目标态：不重复写方块（联机回执落地不会回环刷包）
    }
    this.world.setBlock(x, yLower, z, lid);
    this.world.setBlock(x, yLower + 1, z, uid);
    return true;
  }

  // 活板门设置到目标开合态（红石强制开/关；与玩家右键的 toggleDoor 区分）
  setTrapdoorOpen(x, y, z, open) {
    const def = BlockRegistry.getById(this.world.getBlock(x, y, z));
    if (!def || def.part !== 'trapdoor') return false;
    if (!!def.open === !!open) return true;
    const nid = trapdoorId(def.facing, !!open);
    if (!nid) return false;
    this.world.setBlock(x, y, z, nid);
    return true;
  }

  // 检查方块是否被充能
  isPowered(x, y, z) {
    return this.poweredBlocks.get(this.key(x, y, z)) || false;
  }

  // 方块被放置或破坏时调用；remote=true 来自联机回执（保留同一红石载体上的充能态，
  // 避免远端红石状态落地被当成新放置而重复触发；本地放置/破坏则一律清掉旧状态）。
  onBlockChange(x, y, z, remote = false) {
    const k = this.key(x, y, z);
    const def = BlockRegistry.getById(this.world.getBlock(x, y, z));
    const isSource = !!def && (def.name === LEVER || def.name === STONE_BUTTON || def.name === OAK_BUTTON);
    if (!remote) {
      this.poweredBlocks.delete(k);
      this.buttonTimers.delete(k);
      if (def && (def.part === 'door_lower' || def.part === 'door_upper')) {
        const yLower = def.part === 'door_upper' ? y - 1 : y;
        this.poweredBlocks.delete(this.key(x, yLower, z));
      }
    } else if (!def || !this._storesPowerState(def) || isSource || def.part === 'door_upper') {
      // 远端回执：空气/非状态载体或新放置的源方块清状态；门只保留规范的下半键
      this.poweredBlocks.delete(k);
      this.buttonTimers.delete(k);
    }
    this.scheduleUpdate(x, y, z);
  }

  // 该方块是否需要把红石充能状态记入 poweredBlocks（保存/清理判定共用）
  _storesPowerState(def) {
    if (!def) return false;
    return def.name === LEVER || def.name === STONE_BUTTON || def.name === OAK_BUTTON ||
      def.name === REDSTONE_WIRE || def.baseBlock === REDSTONE_LAMP ||
      def.name === PISTON || def.name === STICKY_PISTON ||
      def.part === 'door_lower' || def.part === 'trapdoor';
  }

  // 存档前清理已加载区块里不再承载红石状态的遗留条目（未加载区块保持原状，避免误删）
  pruneStaleState() {
    const world = this.world;
    if (!world || typeof world.getChunk !== 'function') return;
    const loaded = (k) => {
      const { x, z } = parsePosKey(k);
      return !!world.getChunk(Math.floor(x / 16), Math.floor(z / 16));
    };
    for (const k of [...this.poweredBlocks.keys()]) {
      if (!loaded(k)) continue;
      const { x, y, z } = parsePosKey(k);
      if (!this._storesPowerState(BlockRegistry.getById(world.getBlock(x, y, z)))) {
        this.poweredBlocks.delete(k);
      }
    }
    for (const k of [...this.buttonTimers.keys()]) {
      if (!loaded(k)) continue;
      const { x, y, z } = parsePosKey(k);
      const def = BlockRegistry.getById(world.getBlock(x, y, z));
      if (!def || (def.name !== STONE_BUTTON && def.name !== OAK_BUTTON)) {
        this.buttonTimers.delete(k);
        this.poweredBlocks.delete(k);
      }
    }
  }

  // 序列化状态（用于存档）
  serialize() {
    this.pruneStaleState();
    return {
      powered: Object.fromEntries(this.poweredBlocks),
      timers: Object.fromEntries(this.buttonTimers)
    };
  }

  deserialize(data) {
    if (!data) return;
    if (data.powered && typeof data.powered === 'object' && !Array.isArray(data.powered)) {
      const next = new Map();
      for (const [k, v] of Object.entries(data.powered)) if (v === true) next.set(k, true);
      this.poweredBlocks = next;
    }
    if (data.timers && typeof data.timers === 'object' && !Array.isArray(data.timers)) {
      const next = new Map();
      for (const [k, v] of Object.entries(data.timers)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) next.set(k, v);
      }
      this.buttonTimers = next;
    }
  }
}
