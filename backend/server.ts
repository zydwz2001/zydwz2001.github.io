import { createServer } from 'node:http'
import express from 'express'
import { Server, type Socket } from 'socket.io'
import { applyCommand, type GameCommand } from '../src/game/engine'
import { createPrivateProjection, createPublicProjection } from '../src/game/projection'
import { createLobbyState, resolveVoteTimeout, setPlayerConnectionStatus } from '../src/game/rules'
import type { AuthoritativeGameState, PlayerState } from '../src/game/types'
import {
  clientMessageSchema,
  makeHostMessage,
  type ClientMessage,
  type HostMessage,
} from '../src/network/protocol'
import { randomUuid } from '../src/utils/id'

interface RoomRecord {
  state: AuthoritativeGameState
  processedMessageIds: string[]
  playerIdByToken: Map<string, string>
  socketIdByPlayerId: Map<string, string>
  updatedAt: number
}

const PORT = Number(process.env.PORT || 3000)
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS || 2 * 60 * 60 * 1_000)
const allowedOrigins = (process.env.CORS_ORIGINS || '*')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

export const rooms = new Map<string, RoomRecord>()

const app = express()
app.disable('x-powered-by')
app.get('/', (_request, response) => {
  response.json({ name: '文字麻将实时服务', ok: true })
})
app.get('/health', (_request, response) => {
  response.json({ ok: true, rooms: rooms.size, time: new Date().toISOString() })
})

const httpServer = createServer(app)
const io = new Server(httpServer, {
  cors: { origin: allowedOrigins.includes('*') ? true : allowedOrigins, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 65_536,
  pingInterval: 10_000,
  pingTimeout: 15_000,
})

function validProfile(profile: { playerToken: string; nickname: string; avatarId: string }) {
  const nicknames = ['小韩', '小刘', '小李', '大张', '中张', '小张', '小杨', '小胡']
  return nicknames.includes(profile.nickname) && /^avatar-0[1-8]$/.test(profile.avatarId)
}

function newPlayer(profile: { nickname: string; avatarId: string }, seat: number): PlayerState {
  return {
    playerId: randomUuid(),
    seat,
    nicknameId: profile.nickname,
    nickname: profile.nickname,
    avatarId: profile.avatarId,
    isHost: seat === 0,
    isReady: false,
    status: 'online',
    hand: [],
    successfulPlayCount: 0,
    drawCount: 0,
  }
}

function send<T extends HostMessage>(socket: Socket, roomId: string, type: T['type'], payload: T['payload']) {
  socket.emit('server_message', makeHostMessage<T>(roomId, type, payload))
}

function reject(socket: Socket, roomId: string, error: string) {
  send<Extract<HostMessage, { type: 'COMMAND_REJECTED' }>>(socket, roomId, 'COMMAND_REJECTED', { error })
}

function closePreviousConnection(room: RoomRecord, playerId: string, currentSocketId: string) {
  const previousSocketId = room.socketIdByPlayerId.get(playerId)
  if (!previousSocketId || previousSocketId === currentSocketId) return
  io.sockets.sockets.get(previousSocketId)?.disconnect(true)
}

function broadcast(room: RoomRecord) {
  const publicState = createPublicProjection(room.state)
  for (const [playerId, socketId] of room.socketIdByPlayerId) {
    const socket = io.sockets.sockets.get(socketId)
    const privateState = createPrivateProjection(room.state, playerId)
    if (!socket?.connected || !privateState) continue
    send<Extract<HostMessage, { type: 'STATE_SNAPSHOT' }>>(socket, room.state.roomId, 'STATE_SNAPSHOT', {
      publicState,
      privateState,
      hostNow: Date.now(),
    })
  }
  room.updatedAt = Date.now()
}

function acceptPlayer(socket: Socket, room: RoomRecord, playerId: string, resumed: boolean) {
  closePreviousConnection(room, playerId, socket.id)
  room.socketIdByPlayerId.set(playerId, socket.id)
  socket.data.roomId = room.state.roomId
  socket.data.playerId = playerId
  send<Extract<HostMessage, { type: 'JOIN_ACCEPTED' }>>(socket, room.state.roomId, 'JOIN_ACCEPTED', { playerId, resumed })
  broadcast(room)
}

function createRoom(socket: Socket, message: Extract<ClientMessage, { type: 'CREATE_ROOM' }>) {
  const { roomId } = message
  const profile = message.payload
  if (!validProfile(profile)) return reject(socket, roomId, '头像或昵称不在允许列表中')
  const existing = rooms.get(roomId)
  if (existing) {
    const existingPlayerId = existing.playerIdByToken.get(profile.playerToken)
    const existingPlayer = existing.state.players.find((player) => player.playerId === existingPlayerId)
    if (existingPlayer?.isHost && existingPlayer.status !== 'left') {
      const restored = setPlayerConnectionStatus(existing.state, existingPlayer.playerId, 'online')
      if (restored.ok) existing.state = restored.state
      acceptPlayer(socket, existing, existingPlayer.playerId, true)
      return
    }
    reject(socket, roomId, '房间号已被占用，请重新创建')
    return
  }

  const player = newPlayer(profile, 0)
  const room: RoomRecord = {
    state: createLobbyState(roomId, [player]),
    processedMessageIds: [],
    playerIdByToken: new Map([[profile.playerToken, player.playerId]]),
    socketIdByPlayerId: new Map(),
    updatedAt: Date.now(),
  }
  rooms.set(roomId, room)
  acceptPlayer(socket, room, player.playerId, false)
}

function joinRoom(socket: Socket, message: Extract<ClientMessage, { type: 'JOIN_ROOM' }>) {
  const { roomId } = message
  const profile = message.payload
  if (!validProfile(profile)) return reject(socket, roomId, '头像或昵称不在允许列表中')
  const room = rooms.get(roomId)
  if (!room) return reject(socket, roomId, '房间不存在或已经关闭')

  const knownPlayerId = room.playerIdByToken.get(profile.playerToken)
  if (knownPlayerId) {
    const player = room.state.players.find((item) => item.playerId === knownPlayerId)
    if (!player || player.status === 'left') return reject(socket, roomId, '该身份已经退出本局')
    const restored = setPlayerConnectionStatus(room.state, knownPlayerId, 'online')
    if (restored.ok) room.state = restored.state
    acceptPlayer(socket, room, knownPlayerId, true)
    return
  }

  if (room.state.phase !== 'lobby') return reject(socket, roomId, '游戏已经开始，不能中途加入')
  if (room.state.players.length >= 6) return reject(socket, roomId, '房间人数已满')
  if (room.state.players.some((player) => player.nickname === profile.nickname)) {
    return reject(socket, roomId, '该昵称已被房间内其他玩家使用')
  }

  const player = newPlayer(profile, room.state.players.length)
  room.playerIdByToken.set(profile.playerToken, player.playerId)
  room.state = {
    ...room.state,
    revision: room.state.revision + 1,
    players: [...room.state.players, player],
  }
  acceptPlayer(socket, room, player.playerId, false)
}

function toGameCommand(
  message: Exclude<ClientMessage, { type: 'CREATE_ROOM' | 'JOIN_ROOM' | 'PING' }>,
  playerId: string,
  currentRevision: number,
): GameCommand {
  const base = {
    messageId: message.messageId,
    senderId: playerId,
    // Socket.IO delivers commands to this single authoritative process in order.
    // Validate each command against the latest server revision so ordinary WAN
    // latency does not reject simultaneous ready/vote actions from different players.
    expectedRevision: currentRevision,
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

function applyPlayerCommand(
  socket: Socket,
  room: RoomRecord,
  message: Exclude<ClientMessage, { type: 'CREATE_ROOM' | 'JOIN_ROOM' | 'PING' }>,
) {
  const playerId = socket.data.playerId as string | undefined
  if (!playerId || message.senderId !== playerId) return reject(socket, room.state.roomId, '玩家身份校验失败')
  const wasLobbyLeave = message.type === 'LEAVE_GAME' && room.state.phase === 'lobby'
  const result = applyCommand(
    { game: room.state, processedMessageIds: room.processedMessageIds },
    toGameCommand(message, playerId, room.state.revision),
  )
  if (!result.ok) return reject(socket, room.state.roomId, result.error)
  room.state = result.engine.game
  room.processedMessageIds = result.engine.processedMessageIds

  if (wasLobbyLeave && !result.duplicate) {
    for (const [token, mappedPlayerId] of room.playerIdByToken) {
      if (mappedPlayerId === playerId) room.playerIdByToken.delete(token)
    }
    room.socketIdByPlayerId.delete(playerId)
  }
  if (!result.duplicate) broadcast(room)
  if (room.state.players.length === 0) rooms.delete(room.state.roomId)
}

io.on('connection', (socket) => {
  socket.on('client_message', (raw: unknown) => {
    if (JSON.stringify(raw).length > 65_536) return socket.disconnect(true)
    const parsed = clientMessageSchema.safeParse(raw)
    if (!parsed.success) return
    const message = parsed.data
    if (message.type === 'CREATE_ROOM') return createRoom(socket, message)
    if (message.type === 'JOIN_ROOM') return joinRoom(socket, message)
    const room = rooms.get(message.roomId)
    if (!room) return reject(socket, message.roomId, '房间不存在或已经关闭')
    if (message.type === 'PING') {
      return send<Extract<HostMessage, { type: 'PONG' }>>(socket, message.roomId, 'PONG', {
        clientNow: message.payload.clientNow,
        hostNow: Date.now(),
      })
    }
    applyPlayerCommand(socket, room, message)
  })

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId as string | undefined
    const playerId = socket.data.playerId as string | undefined
    if (!roomId || !playerId) return
    const room = rooms.get(roomId)
    if (!room || room.socketIdByPlayerId.get(playerId) !== socket.id) return
    room.socketIdByPlayerId.delete(playerId)
    const result = setPlayerConnectionStatus(room.state, playerId, 'reconnecting')
    if (result.ok) {
      room.state = result.state
      broadcast(room)
    }
  })
})

setInterval(() => {
  const now = Date.now()
  for (const [roomId, room] of rooms) {
    if (room.state.phase === 'voting' && room.state.pendingProposal && now >= room.state.pendingProposal.voteEndsAt) {
      const result = resolveVoteTimeout(room.state, now)
      if (result.ok) {
        room.state = result.state
        broadcast(room)
      }
    }
    if (room.socketIdByPlayerId.size === 0 && now - room.updatedAt > ROOM_TTL_MS) rooms.delete(roomId)
  }
}, 250).unref()

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Text Mahjong realtime server listening on ${PORT}`)
})
