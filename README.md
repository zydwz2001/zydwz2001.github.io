# 文字麻将

基于 `Text_Mahjong_PRD.md` 与交互原型开发的响应式 Web 文字麻将。

## 在线地址

- GitHub Pages（主要入口）：<https://zydwz2001.github.io/>
- 腾讯云 CloudBase（部署镜像）：<https://hjyisaipm-d3gg9h2ygb51dc621-1460353596.tcloudbaseapp.com/>
- 腾讯云实时服务健康检查：<https://hjyisaipm-d3gg9h2ygb51dc621-1460353596.ap-shanghai.app.tcloudbase.com/text-mahjong/health>
- GitHub 仓库：<https://github.com/zydwz2001/zydwz2001.github.io>

## 当前进度

- 已建立 Vite + React + TypeScript 工程。
- 已实现 733 字种 / 999 张权重牌库、单局安全抽取 144 张、13+1 发牌。
- 已实现可测试的服务端权威规则内核：准备、随机首家、顺序出牌、匿名投票、超时同意、摸牌/轮转、退出、停滞结算与并列排名。
- 已实现公开/私有状态投影与命令幂等处理。
- 已实现身份页、等待房、游戏桌、规则/记录/退出/结算弹窗和移动端布局。
- 已接入腾讯云 Node.js + Express + Socket.IO 实时后端，并支持所有玩家刷新后恢复身份和进度。

原始单页交互稿保留在 `prototype.html`。

## 本地运行

```bash
npm install
npm run dev
```

另开一个终端启动实时后端：

```bash
npm run server
```

浏览器打开 Vite 显示的本地地址，创建房间后把邀请链接发给另外两名玩家。测试时请使用三个独立浏览器或无痕上下文，避免同一 `playerToken` 被视为重复登录。

生产前端默认连接本项目的腾讯云路由。本地需要联调其他后端时可配置：

```text
VITE_REALTIME_SERVER_URL=https://example.com
VITE_REALTIME_SOCKET_PATH=/socket.io
```

## 腾讯云实时后端

后端由根目录 `Dockerfile` 构建，房间暂存在单实例内存中。部署命令：

```bash
tcb cloudrun deploy --serviceName text-mahjong --port 3000 --source . --force
```

生产路由为 `/text-mahjong`，Socket.IO 路径为 `/text-mahjong/socket.io`。服务重启会清空房间；若未来启用多个实例，需要引入 Redis/数据库和 Socket.IO Adapter。

## 质量检查

```bash
npm run typecheck
npm run lint
npm test
npm run build:server
npm run test:realtime
npm run build
```

生产构建输出到 `dist/`，可以直接部署到静态网站托管。
