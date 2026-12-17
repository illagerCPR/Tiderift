#!/usr/bin/env bash
# run-all-tests.sh -- 一键回归：纯 node 套件（tests/ + server/tests 纯 Room/store 套件）→ 清状态 → 起真实服务器 → 跑 server/tests 联机套件 → 停服
# 套件清单以本脚本内数组/循环为准，勿写死数量

set -u

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SERVER_TESTS_DIR="server/tests"
cd "$ROOT_DIR"

# ── 纯 node 套件（tests/，不依赖服务器）──
PURE_NODE_SUITES=(
    worldgen                # 世界生成/结构/维度内容/村庄与古迹回归
    endgame                 # 末影龙/折跃门/守誓巨像/终局篇回归
    rendering               # 网格/光照/阴影/天空/水色/交叉面回归
    player-animation        # 皮肤/骨架/动作/蹲伏/表情回归
    player-world            # 流体/物理/设置/爆炸/索敌/射线/账本索引回归
    content                 # 门床形制/方块材质/更名/草径/存档导入导出回归
    gameplay-systems        # 游记/航标/竞速/蓝图/遗迹/漏斗/熔炉/现象/教程/成就回归
    extra-content           # 工业/魔法/额外内容组合与性能回归
    ui                      # 主界面/菜单/槽位/调试屏/书写方向/布局回归
    net-tooling             # 网络消息/账本/重连/落盘回放/镜像与发布脚本回归
    i18n-parity             # 语言包对齐与动态键覆盖
    leak-guards             # 资源释放守卫
    version-pin             # 版本常量唯一来源
    framework-guard         # 测试框架元断言
    game-behavior           # Game.js node 级行为回归
    ui-audio-smoke          # src/ui + src/audio import 冒烟
)

for t in "${PURE_NODE_SUITES[@]}"; do
    echo "=== $t ==="
    if node "tests/$t.mjs"; then
        echo "$t: OK"
    else
        echo "$t: FAILED"
        exit 1
    fi
done

# ── server/tests 纯 node 套件（Room/store 直接实例化，不依赖运行中的服务器）──
SERVER_PURE_SUITES=(
    test-store
    test-hardening-store
    test-blueprint
    test-journal
    test-waymark
    test-race
    test-ruin
)

for t in "${SERVER_PURE_SUITES[@]}"; do
    echo "=== $t ==="
    if node "$SERVER_TESTS_DIR/$t.mjs"; then
        echo "$t: OK"
    else
        echo "$t: FAILED"
        exit 1
    fi
done

# 测试非幂等：先确认 3001 空闲，再清空运行时数据保证干净状态
if (exec 3<>/dev/tcp/127.0.0.1/3001) 2>/dev/null; then
    exec 3>&- 3<&- 2>/dev/null
    echo "ERROR: port 3001 already in use. Stop the LAN server first (./start.sh server-stop)." >&2
    exit 1
fi
rm -rf server/world
rm -f server/config.json

./start.sh server >/dev/null 2>&1

# 等端口 3001 就绪（最多 10 秒）
port_ready=0
for i in $(seq 1 20); do
    if (exec 3<>/dev/tcp/127.0.0.1/3001) 2>/dev/null; then
        exec 3>&- 3<&- 2>/dev/null
        port_ready=1
        break
    fi
    sleep 0.5
done
if [ "$port_ready" -ne 1 ]; then
    echo "ERROR: LAN server did not listen on 3001 in time. See server-err.log." >&2
    ./start.sh server-stop >/dev/null 2>&1
    exit 1
fi

# ── server/tests 联机套件（需 3001 已起服；顺序保持既有依赖）──
SERVER_LIVE_SUITES=(
    test-mp
    test-admin
    test-stage5
    test-stage6
    test-stage10
    test-stage11
    test-idea2
    test-emote
    test-profile
    test-idea4
    test-t5
    test-dim
    test-reconnect
    test-skinlog
    test-hardening-net
    test-hardening-edge
    test-flow
    test-furnace
    test-stage12
    test-extra-content
    test-industry
    test-magic
    test-extra-synergy
    test-extra-matrix
)

failed=0
for t in "${SERVER_LIVE_SUITES[@]}"; do
    echo "=== $t ==="
    if node "$SERVER_TESTS_DIR/$t.mjs"; then
        echo "$t: OK"
    else
        echo "$t: FAILED"
        failed=1
    fi
done

./start.sh server-stop >/dev/null 2>&1

# Build 23：跑批结束自动清除鉴权账号与测试世界（与跑批前清理对称）。
# 面板/多账号套件会持久化 adminAccounts 到 config.json，遗留鉴权态会让
# 后续人工调用 401；stage11 已有 API 级收尾，此处文件级兜底回到默认无鉴权状态。
rm -rf server/world
rm -f server/config.json
echo "cleanup: 服务器测试数据与鉴权账号已清除"

if [ "$failed" -ne 0 ]; then
    echo "RESULT: FAILED"
    exit 1
fi
echo "RESULT: ALL PASS"
