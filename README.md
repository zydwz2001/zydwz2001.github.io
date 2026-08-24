# 文字麻将

基于 `Text_Mahjong_PRD.md` 与交互原型开发的响应式 Web 文字麻将。

## 在线地址

- GitHub Pages（主要入口）：<https://zydwz2001.github.io/>
- 腾讯云 CloudBase（部署镜像）：<https://hjyisaipm-d3gg9h2ygb51dc621-1460353596.tcloudbaseapp.com/>
- GitHub 仓库：<https://github.com/zydwz2001/zydwz2001.github.io>

## 当前进度

- 已建立 Vite + React + TypeScript 工程。
- 已实现 733 字种 / 999 张权重牌库、单局安全抽取 144 张、13+1 发牌。
- 已实现可测试的房主权威规则内核：准备、随机首家、顺序出牌、匿名投票、超时同意、摸牌/轮转、退出、停滞结算与并列排名。
- 已实现公开/私有状态投影与命令幂等处理。
- 已实现身份页、等待房、游戏桌、规则/记录/退出/结算弹窗和移动端布局。
- 已接入 PeerJS/WebRTC 星型联机、心跳、普通玩家刷新恢复与房主本地快照恢复。

原始单页交互稿保留在 `prototype.html`。

## 本地运行

```bash
npm install
npm run dev
```

浏览器打开终端显示的本地地址，创建房间后把邀请链接发给另外两名玩家。测试时请使用三个独立浏览器或无痕上下文，避免同一 `playerToken` 被视为重复登录。

默认使用 PeerJS 公共信令服务。生产环境可通过 `.env` 配置自建服务：

```text
VITE_PEER_HOST=
VITE_PEER_PORT=443
VITE_PEER_PATH=/
VITE_PEER_SECURE=true
VITE_TURN_URL=
VITE_TURN_USERNAME=
VITE_TURN_CREDENTIAL=
```

## 质量检查

```bash
npm run typecheck
npm run lint
npm test
npm run test:peer
npm run build
```

生产构建输出到 `dist/`，可以直接部署到静态网站托管。
