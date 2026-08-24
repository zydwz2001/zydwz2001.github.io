import Peer, { type DataConnection, type PeerOptions } from 'peerjs'
import { AVATARS, NICKNAMES } from '../data/gameData'
import { applyCommand, type GameCommand } from '../game/engine'
import { createPrivateProjection, createPublicProjection } from '../game/projection'
import { resolveVoteTimeout, setPlayerConnectionStatus } from '../game/rules'
import type { AuthoritativeGameState, PlayerState, PrivatePlayerState, PublicGameState } from '../game/types'
import { randomUuid } from '../utils/id'
import {
  clientMessageSchema,
  hostMessageSchema,
  makeClientMessage,
  makeHostMessage,
  type ClientMessage,
  type CommandPayload,
  type HostMessage,
} from './protocol'

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed'

export interface RoomCallbacks {
  onSnapshot: (publicState: PublicGameState, privateState: PrivatePlayerState) => void
  onJoined: (playerId: string, resumed: boolean) => void
  onStatus: (status: ConnectionStatus, message?: string) => void
  onError: (message: string) => void
  onRoomClosed: (reason: string) => void
}

interface ProfileForNetwork {
  playerToken: string
  nickname: string
  avatarId: string
}

interface AuthEntry {
  playerToken: string
  playerId: string
}

interface HostRecoverySnapshot {
  schemaVersion: 1
  expiresAt: number
  state: AuthoritativeGameState
  authEntries: AuthEntry[]
}

const HOST_SNAPSHOT_PREFIX = 'textMahjong.hostSnapshot:'
const HEARTBEAT_INTERVAL_MS = 2_000
const OFFLINE_AFTER_MS = 5_000
const SNAPSHOT_TTL_MS = 2 * 60 * 60 * 1_000

function hostPeerId(roomId: string) {
  const environment = (import.meta.env.MODE || 'dev').replace(/[^a-z0-9-]/gi, '').toLowerCase()
  return `tm-${environment}-host-${roomId.toLowerCase()}`
}

function peerOptions(): PeerOptions {
  const host = import.meta.env.VITE_PEER_HOST
  if (!host) return { debug: 1 }
  const options: PeerOptions = {
    host,
    port: Number(import.meta.env.VITE_PEER_PORT || 443),
    path: import.meta.env.VITE_PEER_PATH || '/',
    secure: import.meta.env.VITE_PEER_SECURE !== 'false',
    debug: 1,
  }
  const turnUrl = import.meta.env.VITE_TURN_URL
  if (turnUrl) {
    options.config = {
      iceServers: [{
        urls: turnUrl,
        username: import.meta.env.VITE_TURN_USERNAME || undefined,
        credential: import.meta.env.VITE_TURN_CREDENTIAL || undefined,
      }],
    }
  }
  return options
}

function validIdentity(profile: ProfileForNetwork) {
  return NICKNAMES.includes(profile.nickname as typeof NICKNAMES[number])
    && AVATARS.some((avatar) => avatar.id === profile.avatarId)
}

function newPlayer(profile: ProfileForNetwork, seat: number, isHost: boolean): PlayerState {
  return {
    playerId: randomUuid(),
    seat,
    nicknameId: profile.nickname,
    nickname: profile.nickname,
    avatarId: profile.avatarId,
    isHost,
    isReady: false,
    status: 'online',
    hand: [],
    successfulPlayCount: 0,
    drawCount: 0,
  }
}

function snapshotKey(roomId: string) {
  return `${HOST_SNAPSHOT_PREFIX}${roomId}`
}

export function readHostRecovery(roomId: string, hostToken: string): HostRecoverySnapshot | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(snapshotKey(roomId)) || 'null') as HostRecoverySnapshot | null
    if (!parsed || parsed.schemaVersion !== 1 || parsed.expiresAt < Date.now()) return null
    if (parsed.state?.schemaVersion !== 1 || parsed.state.roomId !== roomId || !Array.isArray(parsed.state.players)) return null
    const hostPlayerId = parsed.authEntries.find((entry) => entry.playerToken === hostToken)?.playerId
    if (!hostPlayerId || !parsed.state.players.some((player) => player.playerId === hostPlayerId && player.isHost)) return null
    return parsed
  } catch {
    return null
  }
}

export interface RoomTransport {
  send: (command: CommandPayload) => void
  close: (reason?: string) => void
}

export class HostRoom implements RoomTransport {
  private peer: Peer | null = null
  private connections = new Map<string, DataConnection>()
  private lastHeartbeat = new Map<string, number>()
  private authByToken = new Map<string, string>()
  private processedMessageIds: string[] = []
  private timer: number | null = null
  private closed = false
  private readonly hostPlayerId: string

  constructor(
    private state: AuthoritativeGameState,
    private readonly profile: ProfileForNetwork,
    private readonly callbacks: RoomCallbacks,
    recovery?: HostRecoverySnapshot,
  ) {
    if (recovery) {
      this.state = recovery.state
      this.authByToken = new Map(recovery.authEntries.map((entry) => [entry.playerToken, entry.playerId]))
    }
    const existingHostId = this.authByToken.get(profile.playerToken)
    const host = existingHostId
      ? this.state.players.find((player) => player.playerId === existingHostId)
      : this.state.players.find((player) => player.isHost)
    if (!host) throw new Error('房主状态损坏')
    this.hostPlayerId = host.playerId
    this.authByToken.set(profile.playerToken, host.playerId)
  }

  start(): Promise<void> {
    this.callbacks.onStatus('connecting', '正在创建房间…')
    return new Promise((resolve, reject) => {
      const peer = new Peer(hostPeerId(this.state.roomId), peerOptions())
      this.peer = peer
      peer.once('open', () => {
        this.callbacks.onStatus('connected')
        this.emitLocalSnapshot()
        this.persist()
        this.timer = window.setInterval(() => this.tick(), 250)
        resolve()
      })
      peer.on('connection', (connection) => this.acceptConnection(connection))
      peer.on('error', (error) => {
        const message = error.type === 'unavailable-id' ? '房间号已被占用，请重新创建' : `房间连接失败：${error.message}`
        this.callbacks.onError(message)
        reject(new Error(message))
      })
      peer.on('disconnected', () => this.callbacks.onStatus('reconnecting', '信令连接中断，正在恢复…'))
    })
  }

  send(command: CommandPayload) {
    if (this.closed) return
    this.applyGameCommand({
      ...command,
      messageId: randomUuid(),
      senderId: this.hostPlayerId,
      expectedRevision: this.state.revision,
    } as GameCommand)
  }

  close(reason = '房主关闭了房间') {
    if (this.closed) return
    this.closed = true
    const message = makeHostMessage<Extract<HostMessage, { type: 'ROOM_CLOSED' }>>(this.state.roomId, 'ROOM_CLOSED', { reason })
    for (const connection of this.connections.values()) {
      if (connection.open) connection.send(message)
      connection.close()
    }
    if (this.timer) window.clearInterval(this.timer)
    this.peer?.destroy()
    localStorage.removeItem(snapshotKey(this.state.roomId))
    this.callbacks.onStatus('closed')
  }

  private acceptConnection(connection: DataConnection) {
    let authenticatedPlayerId: string | null = null
    connection.on('data', (raw) => {
      if (JSON.stringify(raw).length > 32_768) {
        connection.close()
        return
      }
      const parsed = clientMessageSchema.safeParse(raw)
      if (!parsed.success || parsed.data.roomId !== this.state.roomId) return
      const message = parsed.data
      if (message.type === 'JOIN_ROOM') {
        authenticatedPlayerId = this.join(connection, message)
        return
      }
      if (!authenticatedPlayerId || message.senderId !== authenticatedPlayerId) return
      this.lastHeartbeat.set(authenticatedPlayerId, Date.now())
      if (message.type === 'PING') {
        connection.send(makeHostMessage<Extract<HostMessage, { type: 'PONG' }>>(this.state.roomId, 'PONG', {
          clientNow: message.payload.clientNow,
          hostNow: Date.now(),
        }))
        return
      }
      const command = this.toGameCommand(message, authenticatedPlayerId)
      if (command) this.applyGameCommand(command, connection)
    })
    connection.on('close', () => {
      if (!authenticatedPlayerId || this.connections.get(authenticatedPlayerId) !== connection) return
      this.markReconnecting(authenticatedPlayerId)
    })
    connection.on('error', () => {
      if (authenticatedPlayerId) this.markReconnecting(authenticatedPlayerId)
    })
  }

  private join(connection: DataConnection, message: Extract<ClientMessage, { type: 'JOIN_ROOM' }>): string | null {
    const profile = message.payload
    if (!validIdentity(profile)) {
      this.reject(connection, '头像或昵称不在允许列表中')
      return null
    }
    let playerId = this.authByToken.get(profile.playerToken)
    let resumed = Boolean(playerId)
    if (playerId) {
      const player = this.state.players.find((item) => item.playerId === playerId)
      if (!player || player.status === 'left') {
        this.reject(connection, '该身份已经主动退出本局')
        return null
      }
      this.connections.get(playerId)?.close()
      const restored = setPlayerConnectionStatus(this.state, playerId, 'online')
      if (restored.ok) this.state = restored.state
    } else {
      if (this.state.phase !== 'lobby') {
        this.reject(connection, '游戏已经开始，不能中途加入')
        return null
      }
      if (this.state.players.filter((player) => player.status !== 'left').length >= 6) {
        this.reject(connection, '房间人数已满')
        return null
      }
      if (this.state.players.some((player) => player.status !== 'left' && player.nickname === profile.nickname)) {
        this.reject(connection, '该昵称已被房间内其他玩家使用')
        return null
      }
      const player = newPlayer(profile, this.state.players.length, false)
      playerId = player.playerId
      this.authByToken.set(profile.playerToken, playerId)
      this.state = { ...this.state, revision: this.state.revision + 1, players: [...this.state.players, player] }
      resumed = false
    }
    this.connections.set(playerId, connection)
    this.lastHeartbeat.set(playerId, Date.now())
    connection.send(makeHostMessage<Extract<HostMessage, { type: 'JOIN_ACCEPTED' }>>(this.state.roomId, 'JOIN_ACCEPTED', { playerId, resumed }))
    this.broadcast()
    return playerId
  }

  private toGameCommand(message: Exclude<ClientMessage, { type: 'JOIN_ROOM' | 'PING' }>, senderId: string): GameCommand | null {
    const base = {
      messageId: message.messageId,
      senderId,
      expectedRevision: message.expectedRevision ?? -1,
    }
    switch (message.type) {
      case 'SET_READY': return { ...base, type: 'SET_READY', payload: message.payload }
      case 'START_GAME': return { ...base, type: 'START_GAME', payload: {} }
      case 'PROPOSE_PLAY': return { ...base, type: 'PROPOSE_PLAY', payload: message.payload }
      case 'CAST_VOTE': return { ...base, type: 'CAST_VOTE', payload: message.payload }
      case 'DRAW_OR_PASS': return { ...base, type: 'DRAW_OR_PASS', payload: {} }
      case 'LEAVE_GAME': return { ...base, type: 'LEAVE_GAME', payload: {} }
      case 'REMATCH': return { ...base, type: 'REMATCH', payload: {} }
    }
  }

  private applyGameCommand(command: GameCommand, connection?: DataConnection) {
    const wasLobbyLeave = command.type === 'LEAVE_GAME' && this.state.phase === 'lobby'
    const result = applyCommand({ game: this.state, processedMessageIds: this.processedMessageIds }, command)
    if (!result.ok) {
      if (connection) this.reject(connection, result.error)
      else this.callbacks.onError(result.error)
      return
    }
    this.state = result.engine.game
    this.processedMessageIds = result.engine.processedMessageIds
    if (wasLobbyLeave && !result.duplicate) {
      for (const [token, playerId] of this.authByToken) {
        if (playerId === command.senderId) this.authByToken.delete(token)
      }
    }
    if (!result.duplicate) this.broadcast()
  }

  private reject(connection: DataConnection, error: string) {
    if (connection.open) connection.send(makeHostMessage<Extract<HostMessage, { type: 'COMMAND_REJECTED' }>>(this.state.roomId, 'COMMAND_REJECTED', { error }))
  }

  private markReconnecting(playerId: string) {
    this.connections.delete(playerId)
    this.lastHeartbeat.delete(playerId)
    const result = setPlayerConnectionStatus(this.state, playerId, 'reconnecting')
    if (result.ok && result.state !== this.state) {
      this.state = result.state
      this.broadcast()
    }
  }

  private tick() {
    const now = Date.now()
    if (this.state.phase === 'voting' && this.state.pendingProposal && now >= this.state.pendingProposal.voteEndsAt) {
      const result = resolveVoteTimeout(this.state, now)
      if (result.ok) {
        this.state = result.state
        this.broadcast()
      }
    }
    for (const [playerId, lastSeen] of this.lastHeartbeat) {
      if (now - lastSeen > OFFLINE_AFTER_MS) this.markReconnecting(playerId)
    }
  }

  private emitLocalSnapshot() {
    const privateState = createPrivateProjection(this.state, this.hostPlayerId)
    if (privateState) this.callbacks.onSnapshot(createPublicProjection(this.state), privateState)
  }

  private broadcast() {
    this.emitLocalSnapshot()
    const publicState = createPublicProjection(this.state)
    for (const [playerId, connection] of this.connections) {
      const privateState = createPrivateProjection(this.state, playerId)
      if (!connection.open || !privateState) continue
      connection.send(makeHostMessage<Extract<HostMessage, { type: 'STATE_SNAPSHOT' }>>(this.state.roomId, 'STATE_SNAPSHOT', {
        publicState,
        privateState,
        hostNow: Date.now(),
      }))
    }
    this.persist()
  }

  private persist() {
    const snapshot: HostRecoverySnapshot = {
      schemaVersion: 1,
      expiresAt: Date.now() + SNAPSHOT_TTL_MS,
      state: this.state,
      authEntries: [...this.authByToken].map(([playerToken, playerId]) => ({ playerToken, playerId })),
    }
    localStorage.setItem(snapshotKey(this.state.roomId), JSON.stringify(snapshot))
  }
}

export class ClientRoom implements RoomTransport {
  private peer: Peer | null = null
  private connection: DataConnection | null = null
  private playerId: string | null = null
  private revision = 0
  private heartbeat: number | null = null
  private retryTimer: number | null = null
  private retryAttempt = 0
  private closed = false

  constructor(
    private readonly roomId: string,
    private readonly profile: ProfileForNetwork,
    private readonly callbacks: RoomCallbacks,
  ) {}

  start(): Promise<void> {
    this.callbacks.onStatus('connecting', '正在连接房间…')
    return new Promise((resolve, reject) => {
      const peer = new Peer(peerOptions())
      this.peer = peer
      peer.once('open', () => {
        this.connect(resolve)
      })
      peer.on('error', (error) => {
        if (error.type === 'peer-unavailable') {
          this.callbacks.onError('房间不存在、已经关闭或房主暂时离线')
        } else {
          this.callbacks.onError(`连接失败：${error.message}`)
        }
        if (!this.playerId) reject(error)
      })
      peer.on('disconnected', () => this.scheduleRetry())
    })
  }

  send(command: CommandPayload) {
    if (!this.connection?.open || !this.playerId) {
      this.callbacks.onError('连接尚未恢复，请稍候')
      return
    }
    const message = makeClientMessage<ClientMessage>({
      roomId: this.roomId,
      senderId: this.playerId,
      expectedRevision: this.revision,
      type: command.type,
      payload: command.payload,
    } as Omit<ClientMessage, 'protocolVersion' | 'messageId' | 'sentAt'>)
    this.connection.send(message)
  }

  close() {
    this.closed = true
    if (this.heartbeat) window.clearInterval(this.heartbeat)
    if (this.retryTimer) window.clearTimeout(this.retryTimer)
    this.connection?.close()
    this.peer?.destroy()
    this.callbacks.onStatus('closed')
  }

  private connect(onFirstOpen?: () => void) {
    if (!this.peer || this.closed) return
    const connection = this.peer.connect(hostPeerId(this.roomId), { reliable: true, serialization: 'json' })
    this.connection = connection
    connection.on('open', () => {
      this.retryAttempt = 0
      connection.send(makeClientMessage<Extract<ClientMessage, { type: 'JOIN_ROOM' }>>({
        roomId: this.roomId,
        senderId: 'anonymous',
        type: 'JOIN_ROOM',
        payload: this.profile,
      }))
      onFirstOpen?.()
    })
    connection.on('data', (raw) => this.receive(raw))
    connection.on('close', () => this.scheduleRetry())
    connection.on('error', () => this.scheduleRetry())
  }

  private receive(raw: unknown) {
    if (JSON.stringify(raw).length > 32_768) return
    const parsed = hostMessageSchema.safeParse(raw)
    if (!parsed.success || parsed.data.roomId !== this.roomId) return
    const message = parsed.data
    switch (message.type) {
      case 'JOIN_ACCEPTED':
        this.playerId = message.payload.playerId
        this.callbacks.onJoined(this.playerId, message.payload.resumed)
        this.callbacks.onStatus('connected')
        this.startHeartbeat()
        break
      case 'STATE_SNAPSHOT':
        if (message.payload.publicState.revision < this.revision) return
        this.revision = message.payload.publicState.revision
        this.callbacks.onSnapshot(message.payload.publicState, message.payload.privateState)
        break
      case 'COMMAND_REJECTED':
        this.callbacks.onError(message.payload.error)
        if (!this.playerId) {
          this.callbacks.onRoomClosed(message.payload.error)
          this.close()
        }
        break
      case 'ROOM_CLOSED':
        this.callbacks.onRoomClosed(message.payload.reason)
        this.close()
        break
      case 'PONG':
        break
    }
  }

  private startHeartbeat() {
    if (this.heartbeat) window.clearInterval(this.heartbeat)
    const ping = () => {
      if (!this.connection?.open || !this.playerId) return
      this.connection.send(makeClientMessage<Extract<ClientMessage, { type: 'PING' }>>({
        roomId: this.roomId,
        senderId: this.playerId,
        type: 'PING',
        payload: { clientNow: Date.now() },
      }))
    }
    ping()
    this.heartbeat = window.setInterval(ping, HEARTBEAT_INTERVAL_MS)
  }

  private scheduleRetry() {
    if (this.closed || this.retryTimer) return
    this.callbacks.onStatus('reconnecting', '房主暂时离线，正在等待房间恢复…')
    const delay = Math.min(8_000, 1_000 * 2 ** this.retryAttempt)
    this.retryAttempt += 1
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null
      if (this.peer?.disconnected) this.peer.reconnect()
      this.connect()
    }, delay)
  }
}
