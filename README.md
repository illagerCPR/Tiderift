# Project-MC · 早期版本

> 本分支保存的是 **Project-MC** 可追溯的最早版本，原样留档。
> 项目后续更名为 **Tiderift（裂潮）** 并持续演进，最新代码与发布见 [master 分支](https://github.com/illagerCPR/Tiderift/tree/master)。本分支不再更新。

## 这是什么

一个纯前端的网页体素沙盒：**Vite 5 + Three.js 0.160**，在浏览器里直接跑，不需要任何后端服务。

- **三种模式**：创造 / 生存 / 旁观，本地多槽位存档
- **程序化地形**：平原、沙漠、积雪针叶林、河流四种群系，洞穴与岩浆湖，同种子世界完全一致
- **建造与生存**：方块与物品注册、合成、背包与快捷栏、食物与饥饿、工具与盔甲、红石电路（拉杆 / 按钮 / 红石线 / 活塞 / TNT / 门）
- **怪物**：僵尸、骷髅、苦力怕、蜘蛛，夜间生成，带掉落物与受击反馈
- **界面**：HUD、信息栏、快捷栏、背包 / 合成、暂停与死亡界面、主菜单存档选择、命令面板
- **光照与昼夜**：体素光扩散、天空颜色随太阳位置变化
- **联机设计**：[`docs/lan-multiplayer-design.md`](docs/lan-multiplayer-design.md) 是当时对局域网联机做的方案设计（本版本只实现到单机）

## 自行编译

本分支**只提供源码**，请自行编译运行。只需要 Node.js（建议 18 及以上）与 npm：

```bash
npm install      # 安装依赖（vite、three）
npm run dev      # 开发服务器，默认 http://127.0.0.1:5173
npm run build    # 生产构建，输出到 dist/
npm run preview  # 本地预览构建产物
```

Windows 下也可以用 `start.cmd` 在后台启停开发服务器：

```bat
start.cmd start     :: 后台启动（最小化窗口 vite-dev-server）
start.cmd status    :: 查看运行状态
start.cmd stop      :: 停止
start.cmd restart   :: 重启
```

构建产物是纯静态文件，把 `dist/` 放到任意静态文件服务器上即可访问。

## 关于 GitHub Actions

**本分支不支持任何 GitHub Actions。**

- **不配置工作流**：仓库在该分支上没有 `.github/workflows`，推送到本分支不会触发任何检查、构建或部署。
- **不产出制品**：没有自动构建的发布包、没有 Docker 镜像、没有 GitHub Pages 站点，也没有任何在线试玩地址。
- **唯一获取途径**：克隆本分支源码，按上面的命令自行编译。

这是有意为之：早期版本的依赖与工具链已经过时，为其维护一条注定会失败的流水线没有意义，因此保持"纯源码"形态。

## 已知限制

- 这是历史快照，**不再维护**，不保证在新版浏览器或新版 Node.js 上完全正常。
- 没有测试套件、没有 CI，已知问题不会修复，也不接受针对本分支的功能请求。
- 仓库中的 `AGENTS.md` 是开发期写给编码助手的项目须知，不是用户文档。

## 许可证

本项目以 [GNU Affero General Public License v3.0](LICENSE)（AGPL-3.0）授权。
