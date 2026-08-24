import { AVATARS } from '../../data/gameData'
import { useGameStore } from '../../stores/gameStore'

const avatarSrc = (id: string) => AVATARS.find((avatar) => avatar.id === id)?.src ?? AVATARS[0].src

export function WaitingRoomPage() {
  const game = useGameStore((store) => store.game)
  const currentPlayerId = useGameStore((store) => store.currentPlayerId)
  const toggleReady = useGameStore((store) => store.toggleReady)
  const beginGame = useGameStore((store) => store.beginGame)
  const leaveWaitingRoom = useGameStore((store) => store.leaveWaitingRoom)
  const connectionStatus = useGameStore((store) => store.connectionStatus)
  const connectionMessage = useGameStore((store) => store.connectionMessage)

  if (!game) return <main className="connection-page"><div className="connection-card"><span className="connection-spinner" /><h1>正在连接牌桌</h1><p>{connectionMessage || '正在与房主建立安全连接…'}</p><button className="button button--ghost" onClick={leaveWaitingRoom}>返回首页</button></div></main>
  const me = game.players.find((player) => player.playerId === currentPlayerId)
  const allReady = game.players.length >= 3 && game.players.every((player) => player.isReady && player.status === 'online')

  async function copyInvite() {
    const link = `${location.origin}${location.pathname}#room=${game!.roomId}`
    try { await navigator.clipboard.writeText(link) } catch { window.prompt('请手动复制邀请链接', link) }
  }

  return (
    <main className="waiting-page">
      <div className="waiting-head">
        <div><button className="text-button" onClick={leaveWaitingRoom}>← 返回首页</button><h1>等牌友入座</h1></div>
        <section className="room-code-card">
          <small>房间号 · 分享给好友</small>
          <div><strong>{game.roomId}</strong><button onClick={copyInvite}>复制邀请链接</button></div>
        </section>
      </div>
      <section className="waiting-card">
        <header><h2>本局玩家</h2><strong>{game.players.length} / 6 人</strong></header>
        <div className="player-slots">
          {game.players.map((player) => (
            <article className="player-slot" key={player.playerId}>
              <span className="player-slot__avatar">{avatarSrc(player.avatarId) && <img src={avatarSrc(player.avatarId)} alt="" />}</span>
              <strong>{player.nickname}</strong>
              <small className={player.isReady ? 'ready' : ''}>{player.status === 'reconnecting' ? '重连中' : player.isReady ? '已准备' : '未准备'}</small>
            </article>
          ))}
          {Array.from({ length: 6 - game.players.length }, (_, index) => (
            <article className="player-slot player-slot--empty" key={index}><span>＋</span><small>等待加入</small></article>
          ))}
        </div>
        <footer className="waiting-footer">
          <p>{connectionStatus !== 'connected' ? connectionMessage : allReady ? '全员准备完成，任意玩家都可以发起开局。' : '满 3 人且全员准备后即可开局。'}</p>
          <div>
            <button className={`button ${me?.isReady ? 'button--ghost' : 'button--secondary'}`} onClick={toggleReady}>{me?.isReady ? '取消准备' : '准备'}</button>
            <button className="button button--primary" disabled={!allReady} onClick={beginGame}>开始游戏</button>
          </div>
        </footer>
      </section>
    </main>
  )
}
