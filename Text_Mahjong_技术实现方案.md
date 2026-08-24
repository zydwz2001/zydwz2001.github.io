# 文字麻将（Text Mahjong）技术实现方案

> 对应需求文档：`Text_Mahjong_PRD.pdf` v1.0.0  
> 文档版本：v1.0.0  
> 目标平台：现代桌面端与移动端浏览器、腾讯云 CloudBase 静态网站托管  
> 核心模式：3～6 人、服务端权威、Socket.IO 实时联机

> 2026-08-24 实施变更：生产联网架构已由本文初稿中的 PeerJS/WebRTC 房主权威模式，调整为“GitHub Pages 静态前端 + 腾讯云 CloudBase Run Node.js/Express/Socket.IO 权威后端”。房间、牌库和完整状态仅保存在服务端，客户端只发送操作命令并接收公开状态与自己的私有手牌。下文涉及 PeerJS、STUN、TURN、房主本地快照的内容均作为早期方案记录，不再代表当前实现；当前实现和部署方式以 `README.md`、`backend/server.ts`、`src/network/socketRoom.ts` 为准。

## 1. 方案概述

本项目采用“腾讯云静态托管 + 信令服务 + WebRTC 数据通道”的实现方式。React 构建产物部署至腾讯云 CloudBase 静态网站托管，由其提供 HTTPS 和 CDN 分发；房主浏览器保存完整且权威的游戏状态，其他玩家只向房主发送操作指令并接收经过裁剪的状态。客户端之间不直接互相同步游戏状态，避免多副本同时写入造成冲突。

推荐技术栈如下：

| 领域 | 选型 | 说明 |
| --- | --- | --- |
| 构建与语言 | Vite + React + TypeScript | 适合纯静态部署，类型约束便于维护消息协议和游戏状态 |
| 样式 | CSS Modules + CSS Variables | 无运行时依赖，便于实现麻将牌、响应式布局和灰阶状态 |
| 客户端状态 | Zustand | 管理页面状态、公开游戏状态和玩家私有手牌 |
| 游戏核心 | 纯 TypeScript reducer/service | 与 UI、网络解耦，可直接做确定性单元测试 |
| P2P 通信 | PeerJS（WebRTC DataChannel） | 房主为中心节点，客户只连接房主 |
| 数据校验 | Zod | 所有跨网络消息在使用前做运行时校验 |
| 测试 | Vitest + React Testing Library + Playwright | 覆盖规则、组件、断线和 3～6 人联机流程 |
| 部署 | 腾讯云 CloudBase 静态网站托管 | 托管 `dist` 静态产物，提供 CDN、HTTPS 和自定义域名 |

### 1.1 目标

- 完整实现大厅、创建/加入房间、3～6 人对局、投票、回合记录和排行榜。
- 房主作为唯一写入者，确保牌库、手牌、回合和投票结果一致。
- 不把其他玩家手牌或牌库顺序广播给普通客户端。
- 支持普通玩家刷新后 30 秒内恢复身份和手牌。
- 在腾讯云默认测试域名和生产自定义域名下均可访问，页面刷新不会丢失房间参数。

### 1.2 非目标与边界

- 首版不提供账号、好友、匹配、聊天、战绩云存储和观战。
- 首版不支持游戏中途加入；只能恢复已有玩家席位。
- 首版不做房主迁移。房主短暂刷新可由本地快照恢复；房主永久离开则本房间结束。
- “匿名投票”指其他玩家只能看到汇总结果，房主因去重和裁决需要知道投票者身份，无法对房主实现密码学匿名。
- 仅依靠公共 STUN 时，部分严格 NAT、企业网络可能无法建立 P2P 连接。要保证高可用，需要额外配置 TURN 服务；CloudBase 静态网站托管只负责前端资源，不能替代 PeerJS 信令或 TURN。

## 2. PRD 歧义与工程规则定稿

以下规则是实现所需的明确约定；如产品侧有不同意见，应先更新本节和自动化测试再开发。

| 项目 | 实现约定 |
| --- | --- |
| 初始手牌 | 每人 13 张；开局按座位顺序发牌，剩余牌进入公共抽牌堆 |
| 本局牌库 | 从 500+ 张“牌实例”中无放回随机抽取 144 张；同一个汉字可有多个实例 |
| 首位玩家 | 创建游戏时随机打乱座位，0 号座位先行动；房主不保证先手 |
| 句子顺序 | 以玩家点击选牌的先后顺序组成句子，至少 3 张；服务端只校验牌权和数量，语义由投票决定 |
| 存活玩家 | 未主动退出、未被判定掉线退出的玩家；暂时离线但仍在 30 秒恢复窗口内保留席位 |
| 投票资格 | 提案产生时，除出牌者外的所有存活玩家；20 秒未投票者由房主自动记为同意 |
| 出牌失败 | 牌在投票期间仅被锁定、不真正移出手牌；失败后解锁，仍由原玩家继续行动 |
| 牌堆耗尽 | 摸走最后一张牌后继续游戏；牌堆为空时“抓牌”变为“结束行动”。连续存活玩家数次行动无人成功出牌后结算 |
| 同牌数排名 | 先比较剩余手牌数，再比较成功出牌句子数；仍相同则并列。采用 PRD 5.2 的详细规则，不再以抓牌次数破同分 |
| 离开判负 | 主动退出立即判定为 `abandoned`；断线超过 30 秒也判定为 `abandoned`，结算时统一列为倒数第一 |
| 重复身份 | 同一房间昵称和头像均不可重复选择；重连凭恢复令牌找回原席位，不重新选择身份 |
| 再来一局 | 仅房主可发起；所有仍在线且未退出的玩家回到等待确认状态，至少 3 人后开局 |

## 3. 总体架构

```mermaid
flowchart TB
    Hosting[腾讯云 CloudBase 静态托管<br/>HTTPS / CDN / HTML / JS / CSS / JSON]
    Signal[PeerJS 信令服务<br/>仅协商连接]
    Host[房主浏览器<br/>权威 GameEngine]
    G1[玩家 B]
    G2[玩家 C]
    GN[玩家 D～F]

    Hosting --> Host
    Hosting --> G1
    Hosting --> G2
    Hosting --> GN
    Host -. 建连协商 .-> Signal
    G1 -. 建连协商 .-> Signal
    G2 -. 建连协商 .-> Signal
    GN -. 建连协商 .-> Signal
    Host <-->|WebRTC DataChannel| G1
    Host <-->|WebRTC DataChannel| G2
    Host <-->|WebRTC DataChannel| GN
```

### 3.1 房主权威模型

房主维护 `AuthoritativeGameState`，负责洗牌、发牌、校验动作、推进回合、投票计时、断线计时和结算。客户机只维护：

- `PublicGameState`：所有人都能看到的状态，如座位、手牌数量、当前回合、剩余牌数和日志。
- `PrivatePlayerState`：仅发给该连接的手牌和恢复信息。
- 本地 UI 状态：已选牌、弹窗、连接提示等，不参与游戏裁决。

每次合法操作均遵循“客户发命令 → 房主校验并修改 → revision 加一 → 广播公开投影 → 单播私有投影”的单向流程。客户不得直接提交修改后的完整状态。

### 3.2 房间寻址

- 房间码使用 4 位数字，例如 `4826`，支持前导零，方便口头分享和手机输入。
- PeerJS 房主 ID 由环境前缀和房间码确定，例如 `tm-prod-host-4826`。
- 邀请链接采用 `https://game.example.com/#room=4826`。房间参数使用 Hash，不经过 CDN 缓存键和服务器路由，也不会因直接刷新 SPA 路径产生 404。
- 创建房间如遇 Peer ID 已占用，重新生成房间码；手输房间码仅接受 4 位数字。
- 4 位数字房间码可被枚举，不能视为私密访问凭据。熟人测试房可直接使用；若需要私密房间，应增加独立口令及后端鉴权。

## 4. 前端模块划分

建议目录结构：

```text
src/
├─ app/                    # 应用入口、路由和全局错误边界
├─ assets/                 # 12 个固定头像、音效和字体资源
├─ components/
│  ├─ common/              # Button、Modal、Toast、Countdown
│  ├─ lobby/               # 身份选择、房间码、等待区
│  ├─ game/                # 手牌、牌、玩家列表、投票区、状态栏
│  └─ result/              # 排行榜和再来一局
├─ game/
│  ├─ engine.ts            # 权威状态转换入口
│  ├─ rules.ts             # 出牌、摸牌、轮转、结束与排名规则
│  ├─ deck.ts              # 抽样、洗牌、发牌
│  ├─ projection.ts        # 权威状态裁剪为公开/私有视图
│  └─ types.ts
├─ network/
│  ├─ peerHost.ts          # 房主连接管理与广播
│  ├─ peerClient.ts        # 客户连接、重连和心跳
│  ├─ protocol.ts          # 消息 schema、版本和错误码
│  └─ retry.ts
├─ stores/                 # connection、lobby、game、ui store
├─ data/
│  ├─ tiles.json           # 500+ 牌实例
│  ├─ avatars.json         # 固定头像配置
│  └─ nicknames.json       # 30+ 固定昵称
├─ persistence/            # localStorage schema 和迁移
└─ test/                   # fixtures、虚拟时钟、P2P 测试适配器
```

页面不必引入服务端路由。由顶层状态决定显示 `IdentityPage`、`WaitingRoomPage`、`GamePage` 或 `ResultPage`，规则、日志和退出确认采用模态框叠加。

## 5. 核心数据模型

所有 ID 都是不可变字符串；单张字牌必须使用唯一 `tileId`，不能用汉字本身标识，否则重复字牌无法正确选取和回收。

```ts
type GamePhase = 'lobby' | 'turn' | 'voting' | 'ended';
type PlayerStatus = 'online' | 'reconnecting' | 'abandoned';

interface Tile {
  tileId: string;            // 例如 "wo-003"
  char: string;              // 单个可显示汉字
  category: 'noun' | 'verb' | 'adj' | 'adv' | 'pronoun' | 'prep' | 'conj' | 'other';
}

interface PlayerState {
  playerId: string;
  seat: number;
  nicknameId: string;
  avatarId: string;
  status: PlayerStatus;
  hand: Tile[];              // 只存在于权威状态和本人私有投影
  successfulPlayCount: number;
  drawCount: number;
  reconnectDeadlineAt?: number;
}

interface ProposalState {
  proposalId: string;
  playerId: string;
  tileIdsInOrder: string[];
  eligibleVoterIds: string[];
  votesByPlayerId: Record<string, 'approve' | 'reject'>;
  deadlineAt: number;
}

interface AuthoritativeGameState {
  schemaVersion: 1;
  roomId: string;
  gameId: string;
  revision: number;
  phase: GamePhase;
  players: PlayerState[];
  drawPile: Tile[];
  discardHistory: PlayedSentence[];
  actionLog: ActionLogItem[];
  activeSeat: number;
  roundNumber: number;
  roundActedPlayerIds: string[];
  noSuccessfulPlayStreak: number;
  pendingProposal?: ProposalState;
  result?: GameResult;
}
```

### 5.1 字牌数据

`tiles.json` 保存牌实例而不是 500 个互不重复的汉字，以便通过高频字的多副本提高成句概率：

```json
[
  { "tileId": "wo-001", "char": "我", "category": "pronoun" },
  { "tileId": "wo-002", "char": "我", "category": "pronoun" },
  { "tileId": "ai-001", "char": "爱", "category": "verb" }
]
```

构建阶段校验：`tileId` 全局唯一、`char` 恰为一个 Unicode 字素、总实例数不少于 144、必填字段完整。开局使用 `crypto.getRandomValues` 驱动 Fisher–Yates 洗牌，然后取前 144 张，不使用 `Math.random()`。

## 6. 游戏状态机与规则实现

```mermaid
stateDiagram-v2
    [*] --> Lobby
    Lobby --> Turn: 房主开始且在线人数 3～6
    Turn --> Voting: 当前玩家提交至少 3 张牌
    Turn --> Turn: 摸 1 张/空牌堆结束行动
    Voting --> Turn: 全票同意，移除牌并切换玩家
    Voting --> Turn: 任一反对，解锁牌且仍为原玩家
    Voting --> Ended: 全票同意后出牌者清空手牌
    Turn --> Ended: 空牌堆且连续一轮无人成功出牌
    Ended --> Lobby: 再来一局
```

### 6.1 开局

1. 房主检查在线、未退出玩家为 3～6 人，并拒绝重复身份。
2. 随机打乱玩家座位和 500+ 牌实例，从中取 144 张。
3. 按轮发牌，每人 13 张；其余牌作为抽牌堆。
4. 初始化随机 `activeSeat`、`roundNumber = 1`、`roundActedPlayerIds = []`、连续未成功出牌数为 0。
5. 广播公开状态，并向每位玩家单播自己的手牌。

### 6.2 提交出牌

房主依次校验：

- 游戏处于 `turn`，发送者是当前行动玩家。
- `expectedRevision` 等于房主当前 revision，避免旧页面重复操作。
- 牌 ID 无重复、数量至少 3，且全部属于发送者手牌。
- 当前没有未决提案，命令 `messageId` 未处理过。

通过后仅把这些牌标为锁定并进入 `voting`，不立即移出手牌。按钮进入不可重复点击状态。

### 6.3 投票

- 客户向房主发送带 `proposalId` 的赞成或反对票；房主按 `playerId` 去重。
- 出牌者无投票按钮；无资格、过期或重复投票返回明确错误码。
- 向客户广播的内容只包含 `approveCount`、`rejectCount`、`pendingCount`，不包含玩家与票的映射。
- 页面每次根据计数生成红、绿、白状态点并随机排列，降低根据投票顺序猜测身份的可能。
- 反对票不会提前结束投票；全部有资格玩家提交后，或倒计时结束后统一裁决。存在任意反对票时牌解锁，仍由原玩家操作。
- 所有资格玩家同意则成功：从手牌移除锁定牌、写入历史、成功出牌数加一并将连续未成功计数清零。
- 20 秒截止时，由房主为所有未投玩家补赞成票；倒计时显示以 `deadlineAt - Date.now()` 计算，最终裁决只以房主时钟为准。

### 6.4 摸牌、轮转与牌堆耗尽

- 有牌时，当前玩家点击“抓一张牌”后，房主从抽牌堆尾部取 1 张加入其手牌，连续未成功出牌数加一并轮转。
- 无牌时，按钮显示“结束行动”，不增加手牌，同样计为本次行动未成功出牌。
- 下一位为座位顺序中首个非 `abandoned` 玩家；暂时离线玩家自动跳过。
- 玩家成功出牌、抓牌或空牌堆结束行动后，将其写入 `roundActedPlayerIds`；当当前全部在线玩家都已行动，`roundNumber` 加一并清空该集合。
- 仅当抽牌堆为空，且 `noSuccessfulPlayStreak >= 当前存活玩家数` 时触发牌堆耗尽结算。
- 成功出牌会把连续计数归零；被否决的提案不结束本次行动，也不改变计数。

### 6.5 结束与排名

- 玩家成功出牌后手牌为 0：该玩家固定第一名并立即结束。
- 否则按剩余手牌升序、成功出牌句子数降序排列；两项都相同者使用同一名次。
- 所有 `abandoned` 玩家移到有效玩家之后并列倒数第一；界面标注“中途退出”。
- 排名计算写成无副作用纯函数，并保存计算时的快照，结束后不再响应游戏动作。

## 7. 通信协议

### 7.1 统一信封

```ts
interface MessageEnvelope<T> {
  protocolVersion: 1;
  roomId: string;
  gameId?: string;
  messageId: string;         // UUID，用于幂等
  senderId: string;
  expectedRevision?: number;
  sentAt: number;
  type: string;
  payload: T;
}
```

所有消息在网络边界用 Zod `safeParse`；单条消息限制在合理大小（例如 32 KB）以内。协议版本不兼容时提示用户刷新，不尝试带病运行。

### 7.2 主要消息

| 方向 | 消息 | 用途 |
| --- | --- | --- |
| 客户 → 房主 | `JOIN_ROOM` | 新玩家用固定头像和昵称加入 |
| 客户 → 房主 | `RESUME_SESSION` | 携带 playerId 和 reconnectToken 恢复席位 |
| 客户 → 房主 | `PROPOSE_PLAY` | 按顺序提交 tile ID |
| 客户 → 房主 | `CAST_VOTE` | 对指定 proposal 投票 |
| 客户 → 房主 | `DRAW_OR_PASS` | 有牌时摸牌，无牌时结束行动 |
| 客户 → 房主 | `LEAVE_GAME` | 主动退出 |
| 客户 → 房主 | `REQUEST_SNAPSHOT` | revision 缺失或重连后请求完整投影 |
| 双向 | `PING` / `PONG` | 心跳和延迟估计 |
| 房主 → 客户 | `JOIN_ACCEPTED` | 分配 playerId、seat、恢复令牌 |
| 房主 → 客户 | `PUBLIC_SNAPSHOT` | 可公开的完整状态投影 |
| 房主 → 客户 | `PRIVATE_SNAPSHOT` | 仅本人的手牌及锁定状态 |
| 房主 → 客户 | `STATE_PATCH` | 常规小范围状态更新；携带新 revision |
| 房主 → 客户 | `COMMAND_REJECTED` | 非法操作、状态过期或权限错误 |
| 房主 → 客户 | `ROOM_CLOSED` | 房主离开或无法恢复 |

### 7.3 一致性与幂等

- 房主为每个 `gameId` 维护单调递增 revision。
- 每条客户命令带 `expectedRevision`；过期命令不执行，房主返回最新快照。
- 房主缓存每个连接最近 100 个 `messageId`，重复消息直接返回上次结果。
- 客户只接受 revision 更大的更新；如果发现 revision 跳号，立即请求快照。
- 每隔固定 revision 或重大阶段变化发送完整投影，降低补丁丢失后的恢复成本。

## 8. 断线、刷新与恢复

### 8.1 普通玩家

1. 每 2 秒发送一次心跳；连续 5 秒无响应时房主将玩家标记为 `reconnecting`，头像灰阶并跳过其回合。
2. 首次加入时房主生成高熵 `reconnectToken`，客户按房间保存到 `localStorage`。令牌只在本人连接中传输。
3. 页面刷新后客户用房间码、playerId 和令牌重连；房主校验后关闭旧连接并发送公开、私有快照。
4. 30 秒仍未恢复则变为 `abandoned`，手牌从对局中销毁，结算列为最后一名。
5. 如断线发生在投票中，其资格保留到投票截止，并按超时默认同意处理。

### 8.2 房主

- 房主每次权威状态变更后，把带 schema 版本和过期时间的快照写入 `localStorage`。
- 房主刷新后用原房间码重新注册 Peer ID、恢复未过期快照并接受玩家重连。
- 未决投票恢复后重算剩余时间；若截止时间已过，立即执行默认投票和裁决。
- 客户与房主失联后显示“房主重连中”，按 1、2、4、8 秒退避重试，最长等待 30 秒。
- 房主主动确认退出或 30 秒仍未恢复，房间关闭。首版不把完整牌库和他人手牌移交给新房主，以免泄露和分叉。

## 9. 本地持久化

建议使用以下键，并给每类数据加 schema 版本：

| Key | 内容 | 生命周期 |
| --- | --- | --- |
| `tm:profile:v1` | 上次选择的 avatarId、nicknameId | 用户主动清除前 |
| `tm:session:<roomId>:v1` | playerId、reconnectToken、hostPeerId | 游戏结束或返回大厅时清除 |
| `tm:host:<roomId>:v1` | 房主权威快照和过期时间 | 房间关闭后清除，最长保留 2 小时 |

从本地读取的数据与网络数据一样必须校验。排行榜点击“返回大厅”时删除房间会话；“再来一局”保留连接与身份，但生成新的 `gameId`。

## 10. UI 与交互实现

### 10.1 响应式布局

- 桌面端使用三栏 CSS Grid：左侧玩家列表、中部公共区、右侧公示栏，底部固定本人手牌和操作区。
- 移动端改为单列：顶部状态、横向玩家条、公共区、手牌区；日志收进弹窗，避免压缩核心操作。
- 手牌区允许横向滚动，不通过缩小字号牺牲可读性；选中牌使用 `transform: translateY(-10px)` 和边框高亮。
- 所有按钮都要有文字标签，不能只依赖 emoji；焦点状态、禁用原因和倒计时需可被辅助技术读取。

### 10.2 关键交互保护

- “确认出牌”仅在轮到本人、选中至少 3 张、连接正常且无未决请求时启用。
- 提交后立即进入 pending 状态，收到房主确认或拒绝后解除，防止连点。
- 投票按钮点击一次后锁定；匿名状态点不展示昵称、头像或可推断身份的固定位置。
- 退出使用二次确认；主动退出成功后再清理本地房间会话。
- 日志中的字牌统一复用 `MiniTile` 组件，昵称仅作纯文本渲染，避免 HTML 注入。
- 复制邀请链接优先用 Clipboard API，失败时回退到只读输入框和手动复制提示。

## 11. 安全与隐私

- 所有游戏规则均由房主复验，不信任客户提供的手牌、回合、计票或排名。
- 公开投影只含其他玩家的手牌数；私有投影必须按连接逐一生成，禁止复用包含某位玩家手牌的广播对象。
- 昵称、头像只能提交配置表中的 ID；渲染一律使用 React 文本节点，不使用 `dangerouslySetInnerHTML`。
- PeerJS 连接建立后先完成房间码、协议版本和会话令牌校验，未认证连接不能发送游戏命令。
- 设置 CSP，至少限制 `default-src 'self'`，并按实际 PeerJS 信令、WebSocket、STUN/TURN 地址开放 `connect-src`。
- 不记录完整邀请链接、恢复令牌、手牌或牌库到远程日志。首版默认不接入第三方分析脚本。
- 房主仍可通过修改本地代码作弊；纯 P2P 房主权威方案只能提供一致性，不能提供与可信服务器相同的反作弊能力。

## 12. PeerJS 与腾讯云网络配置

CloudBase 静态网站托管只分发前端文件，不承担 WebRTC 信令和中继。开发环境可先使用 PeerJS 公共云信令服务验证玩法；生产环境若要求可控性，建议在腾讯云 CVM 上部署 PeerServer，并按实网测试结果部署 coturn。前端配置集中放在构建环境变量中：

```text
VITE_PEER_HOST=
VITE_PEER_PORT=
VITE_PEER_PATH=
VITE_PEER_SECURE=true
VITE_TURN_URL=
VITE_TURN_USERNAME=
VITE_TURN_CREDENTIAL=
```

注意：长期使用公共信令服务的容量、可用性和数据政策不可由项目控制；无 TURN 时也无法覆盖所有网络环境。上线前至少要做不同运营商、移动热点、校园网和企业网的交叉连接测试。若部署自有 PeerServer，应通过 `wss://` 暴露信令入口；若部署 coturn，应为其配置独立域名、TLS 证书、限时凭据、带宽告警及严格的安全组端口。两项服务均需在隐私说明中披露用途。

## 13. 测试方案

### 13.1 单元测试

- 144 张抽样、13 张发牌、重复汉字不同 tile ID。
- 非本人回合、少于 3 张、重复 tile ID、伪造手牌均被拒绝。
- 全员同意、单票反对但等待其余玩家、20 秒超时默认同意及失败后重新出牌。
- 跳过退出/离线玩家的回合轮转。
- 摸走最后一张牌后不立即结束；连续完整一轮无成功出牌后结束。
- 清空手牌、同手牌数、同成功次数、退出玩家的排名。
- 重复 messageId 不产生二次摸牌或二次出牌。
- 公开投影永不包含他人手牌、恢复令牌和牌库顺序。

### 13.2 集成与端到端测试

- 使用内存网络适配器模拟 3、4、5、6 人房间，不依赖真实 PeerJS 服务完成规则回归。
- Playwright 多浏览器上下文验证创建、链接加入、开始、出牌、投票、日志和结算。
- 在 `voting`、摸牌前后、房主 revision 更新期间注入断线和重复消息。
- 验证普通玩家刷新 30 秒内恢复、超时后判负；验证房主刷新从快照恢复。
- 验证手机窄屏、桌面宽屏、键盘操作、弱网和页面后台计时器降频。
- 用真实公网环境做 WebRTC 冒烟测试，覆盖有 TURN 与无 TURN 两组配置。

### 13.3 PRD 验收清单

- 12 个固定头像、30+ 固定昵称，选中态明确且不可自由输入。
- 3 人前不能开始，6 人后拒绝加入，游戏中禁止新加入。
- 邀请链接和手输 Room ID 都能进入同一等待区。
- 选牌顺序正确，少于 3 张不可提交，摸牌会结束本次行动。
- 投票不暴露身份；否决后牌返回操作态，全票/超时同意后正式移除。
- 离线头像灰阶，回合可继续，30 秒内可恢复。
- 规则、退出确认、回合记录三个弹窗符合 PRD，日志字牌使用迷你牌样式。
- 两种结束条件和排行榜规则正确；再来一局保留连接，返回大厅清理状态。

## 14. 构建与部署

### 14.1 腾讯云资源

默认使用腾讯云 CloudBase“静态网站托管”，不为纯前端额外购买 CVM：

1. 创建独立的开发、生产 CloudBase 环境，避免测试发布覆盖正式站点。
2. 开发验证可使用系统分配的 `*.tcloudbaseapp.com` 域名；该默认域名仅用于开发测试。
3. 生产环境绑定已备案的自定义域名并启用 HTTPS，例如 `game.example.com`，按控制台提供的 CNAME 完成解析。
4. 将静态网站的默认首页设置为 `index.html`。本项目不使用前端 path 路由，房间码存放在 Hash 中，因此不依赖额外的 SPA 回退规则。
5. Vite 部署到域名根路径时设置 `base: '/'`；如果同一域名下使用 `/text-mahjong/` 子路径，则 Vite `base` 和 CloudBase 部署路径必须同时设置为 `/text-mahjong/`。

### 14.2 构建与发布流程

CloudBase 支持控制台上传、Git 仓库构建及 CLI 部署。为确保测试不被绕过，推荐由 CI 先生成并验证 `dist`，再使用 CloudBase CLI 上传同一份产物：

```bash
npm ci
npm run typecheck
npm run lint
npm run test
npm run build
tcb hosting deploy dist -e "$TCB_ENV_ID"
```

- CI 中的腾讯云访问密钥和 `TCB_ENV_ID` 只放在加密 Secret 中，不写入仓库、构建产物或前端环境变量。
- 发布身份使用最小权限的腾讯云子账号，不使用主账号密钥，并建立轮换机制。
- `VITE_*` 会进入浏览器产物，只能存放公开配置；TURN 长期凭据不能写在其中。生产 TURN 应使用后端签发的限时凭据。
- 若直接使用 CloudBase 的 Git 仓库部署，安装命令使用锁文件对应的包管理器，构建命令为 `npm run build`，输出目录为 `dist`。
- 部署失败时保留上一版可访问产物；发布后执行首页、房间 Hash、静态资源、PeerJS 连接的冒烟测试，再确认完成。

### 14.3 CDN 与安全配置

- Vite 带内容哈希的 JS、CSS、头像等资源设置长缓存；`index.html` 设置不缓存或很短缓存，防止前端与通信协议版本不一致。
- 发布后主动刷新 `index.html` 的 CDN 缓存；CloudBase 缓存规则变更存在短暂生效时间，不能把“本机刷新成功”当作全网生效。
- 在 CloudBase HTTP 访问服务中配置安全响应头，包括 CSP、`X-Content-Type-Options: nosniff`、合适的 `Referrer-Policy` 和页面嵌入策略。
- 为静态托管、PeerServer 和 TURN 分别设置用量/带宽告警，防止异常连接或资源盗刷产生超预期费用。

建议流水线门禁：

```text
typecheck → lint → unit test → build → deploy CloudBase → Playwright smoke
```

## 15. 实施顺序

### 阶段 1：离线规则内核

- 建立工程、类型、字牌/昵称/头像配置和数据校验。
- 完成洗牌、发牌、出牌、投票、回合、退出、结束和排名纯函数。
- 用虚拟时钟完成规则单元测试。

### 阶段 2：单机 UI

- 完成身份页、等待区、游戏主界面、三个弹窗和排行榜。
- 使用本地模拟器驱动 3～6 个虚拟玩家，先验证完整闭环和响应式布局。

### 阶段 3：P2P 联机

- 接入 PeerJS 主机/客户适配器、消息 schema、快照/补丁和幂等处理。
- 完成房间链接、心跳、普通玩家重连和匿名投票广播。

### 阶段 4：恢复与发布

- 完成房主快照恢复、牌堆耗尽、再来一局和协议错误处理。
- 执行公网、弱网、多浏览器测试，配置 CloudBase 环境、自定义域名、CDN 缓存和自动部署。

## 16. 主要风险与处置

| 风险 | 影响 | 处置 |
| --- | --- | --- |
| 无 TURN 导致部分玩家无法连接 | 房间无法开始 | 上线前实网测试；正式运营在腾讯云部署 TURN |
| 房主永久离线 | 全房间终止 | 明确产品提示；短断线用本地快照恢复；后续版本再评估房主迁移 |
| 房主作弊或窥视手牌 | 公平性受损 | 首版声明熟人房模式；高公平场景改用可信后端 |
| 静态站点暴露 TURN 凭据 | 服务被盗用 | 使用限时凭据服务、域名/配额限制，不嵌入长期密钥 |
| CDN 缓存旧版入口文件 | 新旧协议不兼容 | `index.html` 短缓存，发布后刷新缓存，协议不兼容时提示刷新 |
| 云资源被异常刷量 | 产生额外费用 | 设置预算、流量和带宽告警，对信令与 TURN 限频限额 |
| 浏览器后台节流计时器 | 投票显示不准 | 使用绝对截止时间；裁决只由房主时间决定 |
| 协议版本不一致 | 状态错误 | 消息携带 protocolVersion，不兼容时强制刷新 |
| 字库组合性差 | 大量回合只能摸牌 | 高频功能字多副本；用模拟对局统计可出牌率并迭代权重 |

## 17. 后续可选增强

- 自建轻量房间服务、PeerServer 和 TURN，提供监控与稳定性保障。
- 使用 Web Worker 承载游戏内核及计时，减少 UI 卡顿影响。
- 开局公布牌堆承诺哈希、结局公开 nonce 和牌序，提供可验证洗牌。
- 房主迁移，但需要加密转移全量状态、选主协议和分叉处理，不建议放入首版。
- PWA 离线资源缓存、音效开关、色弱模式和国际化。

## 18. 腾讯云参考资料

- [CloudBase 静态网站托管](https://cloud.tencent.com/document/product/876/46900)：部署方式、构建配置、域名、路由及缓存设置。
- [CloudBase CLI 使用指南](https://cloud.tencent.com/document/product/876/41539)：`tcb hosting deploy`、应用部署及环境管理。
- [CloudBase HTTP 访问服务](https://cloud.tencent.com/document/product/876/130728)：自定义域名、CNAME、HTTPS、路由和响应头配置。

---

本方案的首要实现原则是：游戏状态只由房主修改，网络只传“命令”和“裁剪后的结果”，所有规则先写成可测试的纯函数。腾讯云 CloudBase 负责安全、快速地交付静态前端，PeerJS/PeerServer 与 TURN 负责联机，两者边界清晰，从而把多人联机中最容易出现的重复操作、状态分叉和隐私泄露控制在明确范围内。
