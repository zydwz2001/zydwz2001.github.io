import type { Tile, TileCategory } from '../game/types'
import avatar01 from '../assets/avatars/avatar-01.jpg'
import avatar02 from '../assets/avatars/avatar-02.jpg'
import avatar03 from '../assets/avatars/avatar-03.jpg'
import avatar04 from '../assets/avatars/avatar-04.jpg'
import avatar05 from '../assets/avatars/avatar-05.jpg'
import avatar06 from '../assets/avatars/avatar-06.jpg'
import avatar07 from '../assets/avatars/avatar-07.jpg'
import avatar08 from '../assets/avatars/avatar-08.jpg'

export const AVATARS = [
  { id: 'avatar-01', src: avatar01, label: '头像 1' },
  { id: 'avatar-02', src: avatar02, label: '头像 2' },
  { id: 'avatar-03', src: avatar03, label: '头像 3' },
  { id: 'avatar-04', src: avatar04, label: '头像 4' },
  { id: 'avatar-05', src: avatar05, label: '头像 5' },
  { id: 'avatar-06', src: avatar06, label: '头像 6' },
  { id: 'avatar-07', src: avatar07, label: '头像 7' },
  { id: 'avatar-08', src: avatar08, label: '头像 8' },
] as const

export const NICKNAMES = [
  '小韩', '小刘', '小李', '大张', '中张', '小张', '小杨', '小胡',
] as const

const A_CHARS = `
的 了 是 在 有 和 不 我 你 他 她 它 们 这 那 哪 谁 什 么 怎
为 被 把 给 对 向 从 到 跟 与 或 而 但 却 也 都 很 太 更 最
还 又 再 才 就 只 可 能 会 要 想 让 将 得 着 过 呢 吗 吧 啊
呀 哦 哎 若 如 因 所 以 于 其 之 乎 者 里 上 下 中 外 前 后
内 没 自 无 应 该 必 须 候 经 用 作 请 需`

const B_CHARS = `
人 大 小 好 来 去 回 看 听 说 问 吃 喝 做 打 开 关 走 跑
坐 站 睡 醒 笑 哭 玩 等 找 见 帮 买 卖 穿 洗 抱 爱 怕 知
记 生 活 起 落 进 出 年 月 日 天 地 今 明 早 晚 夜 东 西
南 北 高 低 长 短 多 少 新 老 真 假 快 慢 冷 热 美 家 心
手 头`

const CATEGORY_TEXT: ReadonlyArray<[TileCategory, string]> = [
  ['function', `的 了 是 在 有 和 不 我 你 他 她 它 们 这 那 哪 谁 什 么 怎 为 被 把 给 对 向 从 到 跟 与 或 而 但 却 也 都 很 太 更 最 还 又 再 才 就 只 可 能 会 要 想 让 将 得 着 过 呢 吗 吧 啊 呀 哦 哎 若 如 因 所 以 于 其 之 乎 者 里 上 下 中 外 前 后 内`],
  ['person', `人 男 女 老 少 大 小 爸 妈 父 母 哥 弟 姐 妹 爷 奶 儿 子 孩 家 友 客 主 师 生 同 伴 亲 爱 情 心 王 君 官 兵 医 工 农 商 邻 婚 妻 夫 敌 神 鬼 仙 佛 魔 妖 怪 兽 龙 猫 狗 牛 马 羊 猪 鸟 鱼 虫 鼠`],
  ['time-place', `今 昨 明 早 晚 夜 日 月 年 春 夏 秋 冬 时 分 秒 周 点 刻 朝 暮 古 现 未 久 刚 曾 常 偶 永 瞬 东 西 南 北 左 右 旁 边 间 处 远 近 高 低 头 尾 顶 底 地 天 海 山 江 河 湖 城 村 路 门 口`],
  ['action', `看 听 说 讲 叫 问 答 读 写 学 教 吃 喝 做 干 打 拉 推 拿 放 开 关 来 去 回 走 跑 跳 飞 坐 站 躺 睡 醒 笑 哭 唱 舞 玩 追 等 找 见 遇 帮 救 送 接 买 卖 借 穿 脱 洗 烧 煮 切 尝 闻 摸 抱 吻 恨 怕 惊 梦 忘 记 猜 懂 知 觉 信 骗 偷 抢 赢 输 选 换 变 成 死 活 住 停 起 落 进 出 入 离 爬 游 藏 丢 捡 画 拍 照 种 长 收 发`],
  ['state', `好 坏 美 丑 真 假 新 旧 强 弱 快 慢 多 短 宽 窄 胖 瘦 轻 重 冷 热 暖 凉 甜 苦 酸 辣 香 臭 湿 净 脏 亮 暗 黑 白 红 黄 蓝 绿 紫 灰 深 浅 满 空 忙 闲 累 困 饿 饱 痛 痒 病 健 康 安 危 难 易 错 整 乱 清 浑 静 吵 柔 硬 软 脆 黏 滑 直 弯 圆 方 奇 普 通 特 别 乖 疯 傻 聪 笨 富 穷 贵 便 宜 吉 凶 旺 爽 酷 萌`],
  ['daily', `风 云 雨 雪 雷 电 光 影 火 水 土 木 石 沙 泥 草 花 树 林 叶 果 星 阳 阴 晴 雾 霜 冰 烟 气 声 色 味 房 屋 床 桌 椅 书 纸 笔 字 诗 歌 词 句 话 名 茶 酒 饭 米 面 菜 肉 蛋 糖 盐 油 汤 药 衣 裤 鞋 帽 包 伞 车 船 灯 锁 钟 钱 票 牌 球 刀 剑 杯 碗 盘 手 机 脑 网 络 戏`],
  ['emotion', `喜 欢 乐 怒 哀 愁 烦 慌 急 羞 呆 懒 勇 敢 惜 疼 念 思 忧 恐 惧 恋 迷 醉 痴 狂 闷 妙 绝 棒 差 惨 怜 幸 福 运 希 望 愿 求 祝 赞 骂 嫌 疑 诚 骄 傲 谦 害 羡 慕 尴 尬`],
  ['quantity', `一 二 三 四 五 六 七 八 九 十 百 千 万 亿 零 半 双 两 几 每 各 某 全 些 群 次 个 张 片 条 本 颗 斤 岁 第 非 极 较 稍 已 正 仍 突 然 终 实 原 虽 并 且 除`],
  ['culture', `曲 文 墨 琴 棋 故 事 剧 章 篇 幻 玄 灵 魂 凤 宇 宙 英 雄 豪 杰 侠 帝 皇 公 视 频 播 评 论 享 表 粉 丝 聊 线`],
  ['fun', `财 暴 滚 啦 哈 呵 嘿 喂 喊 闹 搞 砸 卷 锋 霸 帅 毒 咸 淡 鲜 破 烂 飘 努 力 忍 伤`],
  ['common', `没 自 无 应 该 必 须 候 经 用 作 请 告 诉 准 备 始 结 束 继 续 需 讨 厌 决 定 班 司 校 国 民 物 行 道 法 当 部 理 意 动 样 由 利 世 位 度 任 先 提 立 比 员 解 义 认 平 系 题 感 建 务 场 件 管 期 市 麻 瓜`],
]

const chars = (value: string) => value.trim().split(/\s+/u)

export const CORE_CHARS = new Set(chars(A_CHARS))
export const FREQUENT_CHARS = new Set(chars(B_CHARS))

export function buildTileLibrary(): Tile[] {
  const categories = new Map<string, TileCategory>()
  for (const [category, text] of CATEGORY_TEXT) {
    for (const char of chars(text)) {
      if (!categories.has(char)) categories.set(char, category)
    }
  }

  return [...categories].flatMap(([char, category]) => {
    const copies = CORE_CHARS.has(char) ? 3 : FREQUENT_CHARS.has(char) ? 2 : 1
    const slug = char.codePointAt(0)?.toString(16) ?? 'unknown'
    return Array.from({ length: copies }, (_, index) => ({
      tileId: `${slug}-${String(index + 1).padStart(2, '0')}`,
      char,
      category,
    }))
  })
}

export const TILE_LIBRARY = buildTileLibrary()
