import { io, type Socket } from 'socket.io-client'
import type { PrivatePlayerState, PublicGameState } from '../game/types'
import {
  clientMessageSchema,
  hostMessageSchema,
  makeClientMessage,
  type ClientMessage,
  type CommandPayload,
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

export interface RoomTransport {
  send: (command: CommandPayload) => void
  close: () => void
}

const PUBLIC_REALTIME_SERVER_URL =
  'https://hjyisaipm-d3gg9h2ygb51dc621-1460353596.ap-shanghai.app.tcloudbase.com'

function realtimeServerConfig() {
  const configured = import.meta.env.VITE_REALTIME_SERVER_URL?.trim()
  const usesPublicServer = location.hostname.endsWith('.github.io') || location.hostname.endsWith('.tcloudbaseapp.com')
  return {
    url: configured?.replace(/\/+$/, '') || (usesPublicServer ? PUBLIC_REALTIME_SERVER_URL : 'http://localhost:3000'),
    path: import.meta.env.VITE_REALTIME_SOCKET_PATH?.trim()
      || (usesPublicServer && !configured ? '/text-mahjong/socket.io' : '/socket.io'),
  }
}

export class SocketRoom implements RoomTransport {
  private socket: Socket | null = null
  private playerId: string | null = null
  private revision = 0
  private joined = false
  private closed = false

  constructor(
    private readonly roomId: string,
    private readonly profile: ProfileForNetwork,
    private readonly mode: 'create' | 'join',
    private readonly callbacks: RoomCallbacks,
  ) {}

  start(): Promise<void> {
    this.callbacks.onStatus('connecting', this.mode === 'create' ? '正在创建房间…' : '正在连接房间…')
    return new Promise((resolve, reject) => {
      let settled = false
      const server = realtimeServerConfig()
      const socket = io(server.url, {
        path: server.path,
        transports: ['websocket', 'polling'],
        timeout: 12_000,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 700,
        reconnectionDelayMax: 5_000,
      })
      this.socket = socket

      socket.on('connect', () => {
        if (this.closed) return
        const type = this.mode === 'create' && !this.joined ? 'CREATE_ROOM' : 'JOIN_ROOM'
        socket.emit('client_message', makeClientMessage<ClientMessage>({
          roomId: this.roomId,
          senderId: this.playerId ?? 'anonymous',
          type,
          payload: this.profile,
        } as Omit<ClientMessage, 'protocolVersion' | 'messageId' | 'sentAt'>))
      })

      socket.on('server_message', (raw: unknown) => {
        if (JSON.stringify(raw).length > 65_536) return
        const parsed = hostMessageSchema.safeParse(raw)
        if (!parsed.success || parsed.data.roomId !== this.roomId) return
        const message = parsed.data
        switch (message.type) {
          case 'JOIN_ACCEPTED':
            this.playerId = message.payload.playerId
            this.joined = true
            this.callbacks.onJoined(this.playerId, message.payload.resumed)
            this.callbacks.onStatus('connected')
            if (!settled) {
              settled = true
              resolve()
            }
            break
          case 'STATE_SNAPSHOT':
            if (message.payload.publicState.revision < this.revision) return
            this.revision = message.payload.publicState.revision
            this.callbacks.onSnapshot(message.payload.publicState, message.payload.privateState)
            break
          case 'COMMAND_REJECTED':
            this.callbacks.onError(message.payload.error)
            if (!this.joined && !settled) {
              settled = true
              reject(new Error(message.payload.error))
            }
            break
          case 'ROOM_CLOSED':
            this.callbacks.onRoomClosed(message.payload.reason)
            this.close()
            if (!settled) {
              settled = true
              reject(new Error(message.payload.reason))
            }
            break
          case 'PONG':
            break
        }
      })

      socket.on('disconnect', () => {
        if (!this.closed) this.callbacks.onStatus('reconnecting', '连接暂时中断，正在恢复…')
      })
      socket.on('connect_error', (error) => {
        if (!this.closed) this.callbacks.onStatus('reconnecting', `服务器连接失败，正在重试：${error.message}`)
      })
    })
  }

  send(command: CommandPayload) {
    if (!this.socket?.connected || !this.playerId) {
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
    const parsed = clientMessageSchema.safeParse(message)
    if (parsed.success) this.socket.emit('client_message', parsed.data)
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.socket?.disconnect()
    this.socket = null
    this.callbacks.onStatus('closed')
  }
}
