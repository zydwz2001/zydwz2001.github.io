import { create } from 'zustand'
import { AVATARS, NICKNAMES } from '../data/gameData'
import { createLobbyState } from '../game/rules'
import type { PlayerState, PrivatePlayerState, PublicGameState, Tile, Vote } from '../game/types'
import { randomUuid } from '../utils/id'
import {
  ClientRoom,
  HostRoom,
  readHostRecovery,
  type ConnectionStatus,
  type RoomCallbacks,
  type RoomTransport,
} from '../network/peerRoom'

type Page = 'identity' | 'room' | 'game'
type ModalName = 'rules' | 'history' | 'exit' | 'result' | null

interface Profile {
  playerToken: string
  avatarId: string
  nickname: string
}

interface GameStore {
  page: Page
  profile: Profile
  roomInput: string
  game: PublicGameState | null
  privateState: PrivatePlayerState | null
  currentPlayerId: string | null
  selectedTileIds: string[]
  drawnTile: Tile | null
  modal: ModalName
  toast: string
  connectionStatus: ConnectionStatus
  connectionMessage: string
  isHost: boolean
  initialized: boolean
  initialize: () => void
  setAvatar: (avatarId: string) => void
  setNickname: (nickname: string) => void
  setRoomInput: (roomInput: string) => void
  createRoom: () => void
  joinRoom: () => void
  leaveWaitingRoom: () => void
  toggleReady: () => void
  beginGame: () => void
  toggleTile: (tileId: string) => void
  confirmPlay: () => void
  drawOrPass: () => void
  vote: (vote: Vote) => void
  openModal: (modal: Exclude<ModalName, null>) => void
  closeModal: () => void
  confirmExit: () => void
  playAgain: () => void
  backToLobby: () => void
  clearToast: () => void
}

const PROFILE_KEY = 'textMahjong.profile'
const TOKEN_KEY = 'textMahjong.playerToken'
const LAST_ROOM_KEY = 'textMahjong.lastRoom'
let transport: RoomTransport | null = null

function getOrCreateToken() {
  const existing = localStorage.getItem(TOKEN_KEY)
  if (existing) return existing
  const token = randomUuid()
  localStorage.setItem(TOKEN_KEY, token)
  return token
}

function persistedProfile(): Profile {
  const playerToken = getOrCreateToken()
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}') as Partial<Profile>
    return {
      playerToken,
      avatarId: AVATARS.some((avatar) => avatar.id === saved.avatarId) ? saved.avatarId as string : AVATARS[0].id,
      nickname: NICKNAMES.includes(saved.nickname as typeof NICKNAMES[number]) ? saved.nickname as string : NICKNAMES[0],
    }
  } catch {
    return { playerToken, avatarId: AVATARS[0].id, nickname: NICKNAMES[0] }
  }
}

function saveProfile(profile: Profile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify({ avatarId: profile.avatarId, nickname: profile.nickname }))
}

function newRoomCode(): string {
  const random = new Uint32Array(1)
  crypto.getRandomValues(random)
  return String((random[0] ?? 0) % 10_000).padStart(4, '0')
}

function roomFromHash(): string | null {
  const match = location.hash.match(/(?:^#|&)room=(\d{4})(?:&|$)/)
  return match?.[1] ?? null
}

function hostPlayer(profile: Profile): PlayerState {
  return {
    playerId: randomUuid(),
    seat: 0,
    nicknameId: profile.nickname,
    nickname: profile.nickname,
    avatarId: profile.avatarId,
    isHost: true,
    isReady: false,
    status: 'online',
    hand: [],
    successfulPlayCount: 0,
    drawCount: 0,
  }
}

function clearRoomLocation() {
  localStorage.removeItem(LAST_ROOM_KEY)
  history.replaceState(null, '', `${location.pathname}${location.search}`)
}

export const useGameStore = create<GameStore>((set, get) => {
  const callbacks = (): RoomCallbacks => ({
    onSnapshot: (game, privateState) => {
      const store = get()
      const latestLog = game.actionLog[0]
      const votingJustResolved = store.game?.phase === 'voting' && game.phase !== 'voting'
      const resultToast = votingJustResolved && latestLog?.type === 'play-approved'
        ? '出牌成功！'
        : votingJustResolved && latestLog?.type === 'play-rejected'
          ? '出牌失败，有玩家认为句子不通顺'
          : store.toast
      const previousHandIds = new Set(store.privateState?.hand.map((tile) => tile.tileId) ?? [])
      const newlyDrawnTile = store.privateState
        && latestLog?.type === 'draw'
        && latestLog.playerId === privateState.playerId
        ? privateState.hand.find((tile) => !previousHandIds.has(tile.tileId))
        : undefined

      set({
        game,
        privateState,
        currentPlayerId: privateState.playerId,
        page: game.phase === 'lobby' ? 'room' : 'game',
        selectedTileIds: game.phase === 'turn' && game.activeSeat === game.players.find((player) => player.playerId === privateState.playerId)?.seat
          ? store.selectedTileIds.filter((tileId) => privateState.hand.some((tile) => tile.tileId === tileId))
          : [],
        drawnTile: newlyDrawnTile ?? store.drawnTile,
        toast: resultToast,
        modal: game.phase === 'ended' ? 'result' : (store.modal === 'result' ? null : store.modal),
      })
      if (newlyDrawnTile) {
        window.setTimeout(() => set((current) => current.drawnTile?.tileId === newlyDrawnTile.tileId ? { drawnTile: null } : {}), 2_000)
      }
    },
    onJoined: (playerId, resumed) => set({
      currentPlayerId: playerId,
      toast: resumed ? '已恢复身份，游戏进度已同步' : '已加入房间',
    }),
    onStatus: (connectionStatus, message = '') => set({ connectionStatus, connectionMessage: message }),
    onError: (toast) => set({ toast }),
    onRoomClosed: (reason) => {
      clearRoomLocation()
      set({ page: 'identity', game: null, privateState: null, currentPlayerId: null, drawnTile: null, connectionStatus: 'closed', toast: reason })
    },
  })

  async function startHost(roomId: string, profile: Profile, recovery = readHostRecovery(roomId, profile.playerToken)) {
    transport?.close()
    const state = recovery?.state ?? createLobbyState(roomId, [hostPlayer(profile)])
    const host = new HostRoom(state, profile, callbacks(), recovery ?? undefined)
    transport = host
    set({ page: 'room', game: null, privateState: null, drawnTile: null, isHost: true, connectionStatus: 'connecting', connectionMessage: '正在创建房间…' })
    try {
      await host.start()
    } catch {
      transport = null
    }
  }

  async function startClient(roomId: string, profile: Profile) {
    transport?.close()
    const client = new ClientRoom(roomId, profile, callbacks())
    transport = client
    set({ page: 'room', game: null, privateState: null, drawnTile: null, isHost: false, connectionStatus: 'connecting', connectionMessage: '正在连接房间…' })
    try {
      await client.start()
    } catch {
      client.close()
      if (transport === client) transport = null
      set({ page: 'identity', game: null, privateState: null, connectionStatus: 'closed' })
      localStorage.removeItem(LAST_ROOM_KEY)
    }
  }

  return {
    page: 'identity',
    profile: persistedProfile(),
    roomInput: roomFromHash() ?? '',
    game: null,
    privateState: null,
    currentPlayerId: null,
    selectedTileIds: [],
    drawnTile: null,
    modal: null,
    toast: '',
    connectionStatus: 'closed',
    connectionMessage: '',
    isHost: false,
    initialized: false,

    initialize: () => {
      if (get().initialized) return
      set({ initialized: true })
      const inviteRoom = roomFromHash()
      const lastRoom = localStorage.getItem(LAST_ROOM_KEY)
      if (inviteRoom && inviteRoom !== lastRoom) {
        set({ roomInput: inviteRoom })
        return
      }
      const roomId = inviteRoom ?? lastRoom
      if (!roomId || !/^\d{4}$/.test(roomId)) return
      const profile = get().profile
      localStorage.setItem(LAST_ROOM_KEY, roomId)
      if (readHostRecovery(roomId, profile.playerToken)) void startHost(roomId, profile)
      else void startClient(roomId, profile)
    },
    setAvatar: (avatarId) => set((store) => {
      const profile = { ...store.profile, avatarId }
      saveProfile(profile)
      return { profile }
    }),
    setNickname: (nickname) => set((store) => {
      const profile = { ...store.profile, nickname }
      saveProfile(profile)
      return { profile }
    }),
    setRoomInput: (roomInput) => set({ roomInput: roomInput.replace(/\D/g, '').slice(0, 4) }),
    createRoom: () => {
      const code = newRoomCode()
      const profile = get().profile
      localStorage.setItem(LAST_ROOM_KEY, code)
      window.location.hash = `room=${code}`
      set({ roomInput: code, toast: '' })
      void startHost(code, profile, null)
    },
    joinRoom: () => {
      const { roomInput, profile } = get()
      if (!/^\d{4}$/.test(roomInput)) {
        set({ toast: '请输入 4 位数字房间号' })
        return
      }
      localStorage.setItem(LAST_ROOM_KEY, roomInput)
      window.location.hash = `room=${roomInput}`
      void startClient(roomInput, profile)
    },
    leaveWaitingRoom: () => {
      const leavingTransport = transport
      leavingTransport?.send({ type: 'LEAVE_GAME', payload: {} })
      window.setTimeout(() => {
        leavingTransport?.close()
        if (transport === leavingTransport) transport = null
      }, 150)
      clearRoomLocation()
      set({ page: 'identity', game: null, privateState: null, currentPlayerId: null, selectedTileIds: [], drawnTile: null, modal: null, connectionStatus: 'closed' })
    },
    toggleReady: () => {
      const store = get()
      const me = store.game?.players.find((player) => player.playerId === store.currentPlayerId)
      if (!me) return
      transport?.send({ type: 'SET_READY', payload: { isReady: !me.isReady } })
    },
    beginGame: () => transport?.send({ type: 'START_GAME', payload: {} }),
    toggleTile: (tileId) => set((store) => {
      if (!store.game || store.game.phase !== 'turn') return {}
      const me = store.game.players.find((player) => player.playerId === store.currentPlayerId)
      if (!me || me.seat !== store.game.activeSeat) return { toast: '还没有轮到你' }
      const selectedTileIds = store.selectedTileIds.includes(tileId)
        ? store.selectedTileIds.filter((id) => id !== tileId)
        : [...store.selectedTileIds, tileId]
      return { selectedTileIds }
    }),
    confirmPlay: () => {
      const selected = get().selectedTileIds
      if (selected.length < 3) return
      transport?.send({ type: 'PROPOSE_PLAY', payload: { tileIdsInOrder: selected } })
      set({ selectedTileIds: [] })
    },
    drawOrPass: () => {
      transport?.send({ type: 'DRAW_OR_PASS', payload: {} })
      set({ selectedTileIds: [] })
    },
    vote: (vote) => {
      transport?.send({ type: 'CAST_VOTE', payload: { vote } })
    },
    openModal: (modal) => set({ modal }),
    closeModal: () => set((store) => ({ modal: store.game?.phase === 'ended' ? 'result' : null })),
    confirmExit: () => {
      transport?.send({ type: 'LEAVE_GAME', payload: {} })
      window.setTimeout(() => {
        transport?.close()
        transport = null
      }, 150)
      clearRoomLocation()
      set({ page: 'identity', game: null, privateState: null, currentPlayerId: null, selectedTileIds: [], drawnTile: null, modal: null, toast: '已退出本局' })
    },
    playAgain: () => transport?.send({ type: 'REMATCH', payload: {} }),
    backToLobby: () => {
      transport?.close()
      transport = null
      clearRoomLocation()
      set({ page: 'identity', game: null, privateState: null, currentPlayerId: null, selectedTileIds: [], drawnTile: null, modal: null, connectionStatus: 'closed', toast: '' })
    },
    clearToast: () => set({ toast: '' }),
  }
})
