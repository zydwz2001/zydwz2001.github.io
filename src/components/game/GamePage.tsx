import { useEffect, useState } from 'react'
import { AVATARS } from '../../data/gameData'
import { useGameStore } from '../../stores/gameStore'
import { Tile } from '../common/Tile'
import { GameModals } from './GameModals'

const avatarSrc = (id: string) => AVATARS.find((avatar) => avatar.id === id)?.src ?? AVATARS[0].src

function shuffledVoteDots(yes: number, no: number, pending: number, revision: number) {
  const dots = [...Array(yes).fill('yes'), ...Array(no).fill('no'), ...Array(pending).fill('pending')] as string[]
  let seed = revision * 1103515245 + 12345
  for (let index = dots.length - 1; index > 0; index -= 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const other = seed % (index + 1)
    ;[dots[index], dots[other]] = [dots[other]!, dots[index]!]
  }
  return dots
}

export function GamePage() {
  const game = useGameStore((store) => store.game)
  const privateState = useGameStore((store) => store.privateState)
  const currentPlayerId = useGameStore((store) => store.currentPlayerId)
  const selectedTileIds = useGameStore((store) => store.selectedTileIds)
  const drawnTile = useGameStore((store) => store.drawnTile)
  const toggleTile = useGameStore((store) => store.toggleTile)
  const confirmPlay = useGameStore((store) => store.confirmPlay)
  const performDraw = useGameStore((store) => store.drawOrPass)
  const vote = useGameStore((store) => store.vote)
  const openModal = useGameStore((store) => store.openModal)
  const connectionStatus = useGameStore((store) => store.connectionStatus)
  const connectionMessage = useGameStore((store) => store.connectionMessage)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (game?.phase === 'ended') openModal('result')
  }, [game?.phase, openModal])

  const voteDots = (() => {
    const proposal = game?.pendingProposal
    if (!proposal) return []
    return shuffledVoteDots(
      proposal.approveCount,
      proposal.rejectCount,
      proposal.pendingCount,
      game.revision,
    )
  })()

  if (!game || !privateState) return null
  const me = game.players.find((player) => player.playerId === currentPlayerId)
  if (!me) return null
  const active = game.players.find((player) => player.seat === game.activeSeat)
  const myTurn = game.phase === 'turn' && active?.playerId === me.playerId
  const selectedTiles = selectedTileIds.map((tileId) => privateState.hand.find((tile) => tile.tileId === tileId)).filter(Boolean)
  const proposal = game.pendingProposal
  const proposer = proposal ? game.players.find((player) => player.playerId === proposal.playerId) : undefined
  const proposalTiles = proposal?.tileIdsInOrder.map((tileId, index) => ({ tileId, char: proposal.tileCharsInOrder[index] ?? '?' })) ?? []
  const canVote = Boolean(privateState.canVote && !privateState.hasVoted)
  const seconds = proposal ? Math.max(0, Math.ceil((proposal.voteEndsAt - now) / 1000)) : 0
  const lastLog = game.actionLog.slice(0, 3)
  const visibleHand = privateState.hand.filter((tile) => tile.tileId !== drawnTile?.tileId)

  return (
    <main className="game-page">
      {connectionStatus !== 'connected' && <div className="connection-banner" role="status">{connectionMessage || '正在恢复连接…'}</div>}
      <nav className="game-status" aria-label="牌局状态和工具">
        <div className="status-pills">
          <span>牌库 <strong>{game.drawPileCount}</strong></span>
          <span className="turn-status">第 <strong>{game.roundNumber}</strong> 回合 · 行动玩家 <strong>{active?.nickname ?? '等待中'}</strong></span>
        </div>
        <div className="game-tools">
          <button onClick={() => openModal('rules')}><span aria-hidden>📖</span><b>游戏规则</b></button>
          <button onClick={() => openModal('history')}><span aria-hidden>📜</span><b>回合记录</b></button>
          <button onClick={() => openModal('exit')}><span aria-hidden>🚪</span><b>退出游戏</b></button>
        </div>
      </nav>

      <div className="game-table">
        <aside className="side-panel players-panel">
          <p className="panel-label">牌 桌 玩 家</p>
          <div className="game-players">
            {game.players.map((player) => (
              <article className={`mini-player ${player.seat === game.activeSeat ? 'is-active' : ''} ${player.status !== 'online' ? 'is-offline' : ''}`} key={player.playerId}>
                <span className="mini-player__avatar">{avatarSrc(player.avatarId) && <img src={avatarSrc(player.avatarId)} alt="" />}</span>
                <span><strong>{player.nickname}</strong><small>{player.status === 'left' ? '已退出' : player.status === 'reconnecting' ? '重连中' : player.seat === game.activeSeat ? '正在出牌' : '等待行动'}</small></span>
                <b>{player.handCount} 张</b>
              </article>
            ))}
          </div>
        </aside>

        <section className="table-center" aria-live="polite">
          <span className="turn-badge">{game.phase === 'voting' ? `${proposer?.nickname} 已出牌` : myTurn ? '你的回合 · 请组句' : `等待 ${active?.nickname} 出牌`}</span>
          <p className="center-kicker">{game.phase === 'voting' ? '待裁决短句' : '待出牌区'}</p>
          <div className="played-tiles">
            {(game.phase === 'voting' ? proposalTiles : selectedTiles).map((tile) => tile && <Tile tile={tile} key={tile.tileId} />)}
          </div>
          {game.phase === 'voting' ? (
            <div className="vote-area">
              <p>{canVote ? `请投票是否通顺 · 还剩 ${seconds} 秒` : privateState.hasVoted ? `已投票，等待其他玩家 · 还剩 ${seconds} 秒` : `等待其他玩家裁决 · 还剩 ${seconds} 秒`}</p>
              <div className="vote-dots">{voteDots.map((dot, index) => <span key={`${dot}-${index}`} className={`vote-dot vote-dot--${dot}`} />)}<small>{voteDots.filter((dot) => dot === 'yes').length} 同意 · {voteDots.filter((dot) => dot === 'pending').length} 待投</small></div>
              {canVote && <div className="vote-actions"><button className="reject" onClick={() => vote('reject')}>👎 不合理</button><button onClick={() => vote('approve')}>👍 语义通顺</button></div>}
            </div>
          ) : (
            <p className="center-message">{myTurn ? (selectedTileIds.length < 3 ? `从下方手牌选择至少 3 个字` : '顺序确认无误后即可出牌') : '牌友正在思考，请稍候'}</p>
          )}
        </section>

        <aside className="side-panel feed-panel">
          <p className="panel-label">实 时 公 示</p>
          <div className="activity-list">
            {lastLog.length === 0 && <p className="activity-item"><strong>系统</strong>牌局开始，首家额外摸取了 1 张牌</p>}
            {lastLog.map((log) => <p className="activity-item" key={log.logId}><strong>第 {log.roundNumber ?? Math.floor((log.turnNumber - 1) / Math.max(1, game.players.length)) + 1} 回合</strong>{log.nickname} {log.text}</p>)}
          </div>
        </aside>
      </div>

      <section className="hand-dock">
        <div className="hand-area">
          <div className="hand-head"><strong>我的手牌 {visibleHand.length} 张</strong><span>点击字牌加入待出牌区</span></div>
          <div className="hand-tiles">
            {visibleHand.map((tile) => {
              const order = selectedTileIds.indexOf(tile.tileId) + 1
              return <Tile key={tile.tileId} tile={tile} selected={order > 0} order={order || undefined} disabled={!myTurn} onClick={() => toggleTile(tile.tileId)} />
            })}
          </div>
        </div>
        <div className="dock-actions">
          <small>已选 {selectedTileIds.length} 张 · {selectedTileIds.length < 3 ? `至少还需 ${3 - selectedTileIds.length} 张` : '可以继续加牌'}</small>
          <button className="button button--dark-ghost" disabled={!myTurn || connectionStatus !== 'connected'} onClick={performDraw}>{game.drawPileCount ? '抓一张牌' : '结束行动'}</button>
          <button className="button button--secondary" disabled={!myTurn || selectedTileIds.length < 3 || connectionStatus !== 'connected'} onClick={confirmPlay}>确认出牌</button>
        </div>
      </section>
      {drawnTile && <div className="draw-reveal" role="status"><p>你摸到了</p><Tile tile={drawnTile} /></div>}
      <GameModals />
    </main>
  )
}
