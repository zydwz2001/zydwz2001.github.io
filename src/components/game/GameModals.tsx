import { AVATARS } from '../../data/gameData'
import { useGameStore } from '../../stores/gameStore'
import { Modal } from '../common/Modal'
import { Tile } from '../common/Tile'

const avatarSrc = (id: string) => AVATARS.find((avatar) => avatar.id === id)?.src ?? AVATARS[0].src

const RULES = [
  ['轮到你时', '按想要的语序选择至少 3 张字牌，组成语义通顺、逻辑合理的短句，然后确认出牌。单次出牌没有最高数量限制。'],
  ['全员匿名投票', '除出牌者外，其他在线玩家匿名选择“语义通顺”或“不合理”。所有人看到同一份 20 秒倒计时；所有人投完或倒计时结束后统一裁决，超时未投默认同意。'],
  ['出牌被否决', '只要出现 1 票反对，字牌就会退回。你可以重新组句，或抓 1 张牌结束本次行动。'],
  ['摸牌与空牌堆', '不想或不能出牌时，可抓 1 张牌并结束本次行动。牌堆摸空后仍可继续出牌，按钮会改为“结束行动”。'],
  ['获胜与排名', '率先清空手牌者立即获胜。若牌堆摸空且完整一轮无人成功出牌，则剩余手牌越少排名越高；手牌相同看成功出牌句数。'],
] as const

export function GameModals() {
  const modal = useGameStore((store) => store.modal)
  const game = useGameStore((store) => store.game)
  const closeModal = useGameStore((store) => store.closeModal)
  const confirmExit = useGameStore((store) => store.confirmExit)
  const playAgain = useGameStore((store) => store.playAgain)
  const backToLobby = useGameStore((store) => store.backToLobby)
  if (!game || !modal) return null
  const historyGroups = game.actionLog.reduce<Array<{ roundNumber: number; logs: typeof game.actionLog }>>((groups, log) => {
    const roundNumber = log.roundNumber ?? Math.floor((log.turnNumber - 1) / Math.max(1, game.players.length)) + 1
    const group = groups.find((item) => item.roundNumber === roundNumber)
    if (group) group.logs.push(log)
    else groups.push({ roundNumber, logs: [log] })
    return groups
  }, [])

  if (modal === 'rules') {
    return (
      <Modal title="游戏规则" onClose={closeModal} footer={<button className="button button--primary" onClick={closeModal}>知道了，返回游戏</button>}>
        <p className="modal-subtitle">选字成句，先出完手牌的人获胜</p>
        <ol className="rules-list">
          {RULES.map(([title, text], index) => <li key={title}><span>{index + 1}</span><div><strong>{title}</strong><p>{text}</p></div></li>)}
        </ol>
        <div className="rules-boundary"><strong>组句边界</strong><p>不限主题、文风和断句方式；禁止拼写现实人物姓名、玩家昵称、外号或明确角色名。有争议时以本桌投票为准。</p><small>示例：[我][爱][吃] · [今][日][地][里][忙] · [猫][在][桌][上][睡]</small></div>
      </Modal>
    )
  }

  if (modal === 'history') {
    return (
      <Modal title="回合记录" onClose={closeModal}>
        <div className="history-list">
          {game.actionLog.length === 0 && <p className="empty-state">牌局刚刚开始，还没有回合记录。</p>}
          {historyGroups.map((group) => (
            <section className="history-round" key={group.roundNumber}>
              <h3>第 {group.roundNumber} 回合</h3>
              <div className="history-round__actions">
                {group.logs.map((log) => (
                  <article className="history-row" key={log.logId}>
                    <small>{log.nickname ?? '系统'}</small>
                    <div><span>{log.text}</span>{log.tiles?.map((tile) => <Tile tile={tile} mini key={tile.tileId} />)}</div>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      </Modal>
    )
  }

  if (modal === 'exit') {
    return (
      <Modal title="确认退出牌局？" onClose={closeModal} footer={<><button className="button button--ghost" onClick={closeModal}>继续游戏</button><button className="button button--danger" onClick={confirmExit}>确认退出</button></>}>
        <div className="warning-box">退出后将无法继续参与本局，你会被直接记为最后一名，当前手牌会被移出游戏。</div>
      </Modal>
    )
  }

  const rankings = game.result?.rankings ?? []
  const winner = rankings.find((item) => item.isWinner) ?? rankings[0]
  return (
    <Modal title="本局排名" footer={<><button className="button button--ghost" onClick={backToLobby}>返回大厅</button><button className="button button--primary" onClick={playAgain}>再来一局</button></>}>
      <p className="modal-subtitle">{winner ? `“${winner.nickname}”获得本局第一名。` : '本局已经结束。'}</p>
      <div className="leaderboard">
        {rankings.map((player) => (
          <article className="rank-row" key={player.playerId}>
            <strong className="rank-row__number">{player.rank}</strong>
            <span className="rank-row__avatar">{avatarSrc(player.avatarId) && <img src={avatarSrc(player.avatarId)} alt="" />}</span>
            <span><strong>{player.nickname}</strong><small>{player.hasLeft ? '中途退出' : `成功出牌 ${player.successfulPlayCount} 句`}</small></span>
            <strong className="rank-row__stat">{player.handCount}<small>剩余手牌</small></strong>
          </article>
        ))}
      </div>
    </Modal>
  )
}
