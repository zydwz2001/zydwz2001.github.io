import { AVATARS, NICKNAMES } from '../../data/gameData'
import { useGameStore } from '../../stores/gameStore'

export function IdentityPage() {
  const profile = useGameStore((store) => store.profile)
  const roomInput = useGameStore((store) => store.roomInput)
  const setAvatar = useGameStore((store) => store.setAvatar)
  const setNickname = useGameStore((store) => store.setNickname)
  const setRoomInput = useGameStore((store) => store.setRoomInput)
  const createRoom = useGameStore((store) => store.createRoom)
  const joinRoom = useGameStore((store) => store.joinRoom)

  return (
    <main className="landing-page">
      <div className="landing-layout">
        <section className="hero">
          <h1>文字麻将</h1>
          <p className="eyebrow">以字入牌，以句会友</p>
        </section>

        <section className="identity-card" aria-label="玩家身份与房间">
          <label className="field-label">选择头像</label>
          <div className="avatar-grid">
            {AVATARS.map((avatar) => (
              <button
                key={avatar.id}
                className={`avatar-option ${profile.avatarId === avatar.id ? 'is-selected' : ''}`}
                onClick={() => setAvatar(avatar.id)}
                aria-pressed={profile.avatarId === avatar.id}
                aria-label={`选择头像：${avatar.label}`}
              ><img src={avatar.src} alt="" /></button>
            ))}
          </div>
          <label className="field-label" htmlFor="nickname">选择昵称</label>
          <select id="nickname" value={profile.nickname} onChange={(event) => setNickname(event.target.value)}>
            {NICKNAMES.map((nickname) => <option key={nickname}>{nickname}</option>)}
          </select>
          <button className="button button--primary button--wide create-button" onClick={createRoom}>创建房间</button>
          <div className="divider">加入已有房间</div>
          <div className="join-row">
            <input
              value={roomInput}
              onChange={(event) => setRoomInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') joinRoom() }}
              maxLength={4}
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="四位数字房间号"
              placeholder="输入 4 位房间号"
            />
            <button className="button button--ghost" onClick={joinRoom}>加入房间</button>
          </div>
        </section>
      </div>
    </main>
  )
}
