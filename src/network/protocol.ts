import { z } from 'zod'
import type { PrivatePlayerState, PublicGameState, Vote } from '../game/types'
import { randomUuid } from '../utils/id'

export const PROTOCOL_VERSION = 1 as const

const roomIdSchema = z.string().regex(/^\d{4}$/)
const idSchema = z.string().min(1).max(128)
const baseSchema = z.object({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  roomId: roomIdSchema,
  messageId: idSchema,
  senderId: idSchema,
  expectedRevision: z.number().int().nonnegative().optional(),
  sentAt: z.number().finite(),
})

export const clientMessageSchema = z.discriminatedUnion('type', [
  baseSchema.extend({
    type: z.literal('CREATE_ROOM'),
    payload: z.object({
      playerToken: z.string().uuid(),
      nickname: z.string().min(1).max(24),
      avatarId: idSchema,
    }),
  }),
  baseSchema.extend({
    type: z.literal('JOIN_ROOM'),
    payload: z.object({
      playerToken: z.string().uuid(),
      nickname: z.string().min(1).max(24),
      avatarId: idSchema,
    }),
  }),
  baseSchema.extend({ type: z.literal('SET_READY'), payload: z.object({ isReady: z.boolean() }) }),
  baseSchema.extend({ type: z.literal('START_GAME'), payload: z.object({}) }),
  baseSchema.extend({ type: z.literal('PROPOSE_PLAY'), payload: z.object({ tileIdsInOrder: z.array(idSchema).min(3).max(144) }) }),
  baseSchema.extend({ type: z.literal('CAST_VOTE'), payload: z.object({ vote: z.enum(['approve', 'reject']) }) }),
  baseSchema.extend({ type: z.literal('DRAW_OR_PASS'), payload: z.object({}) }),
  baseSchema.extend({ type: z.literal('LEAVE_GAME'), payload: z.object({}) }),
  baseSchema.extend({ type: z.literal('REMATCH'), payload: z.object({}) }),
  baseSchema.extend({ type: z.literal('PING'), payload: z.object({ clientNow: z.number().finite() }) }),
])

const hostMessageBase = z.object({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  roomId: roomIdSchema,
  messageId: idSchema,
  sentAt: z.number().finite(),
})

export const hostMessageSchema = z.discriminatedUnion('type', [
  hostMessageBase.extend({
    type: z.literal('JOIN_ACCEPTED'),
    payload: z.object({ playerId: idSchema, resumed: z.boolean() }),
  }),
  hostMessageBase.extend({
    type: z.literal('STATE_SNAPSHOT'),
    payload: z.object({
      publicState: z.custom<PublicGameState>((value) => Boolean(value && typeof value === 'object')),
      privateState: z.custom<PrivatePlayerState>((value) => Boolean(value && typeof value === 'object')),
      hostNow: z.number().finite(),
    }),
  }),
  hostMessageBase.extend({
    type: z.literal('COMMAND_REJECTED'),
    payload: z.object({ error: z.string().min(1).max(300) }),
  }),
  hostMessageBase.extend({
    type: z.literal('ROOM_CLOSED'),
    payload: z.object({ reason: z.string().min(1).max(300) }),
  }),
  hostMessageBase.extend({
    type: z.literal('PONG'),
    payload: z.object({ clientNow: z.number().finite(), hostNow: z.number().finite() }),
  }),
])

export type ClientMessage = z.infer<typeof clientMessageSchema>
export type HostMessage = z.infer<typeof hostMessageSchema>
export type ClientCommandType = Exclude<ClientMessage['type'], 'CREATE_ROOM' | 'JOIN_ROOM' | 'PING'>

export type CommandPayload =
  | { type: 'SET_READY'; payload: { isReady: boolean } }
  | { type: 'START_GAME'; payload: Record<string, never> }
  | { type: 'PROPOSE_PLAY'; payload: { tileIdsInOrder: string[] } }
  | { type: 'CAST_VOTE'; payload: { vote: Vote } }
  | { type: 'DRAW_OR_PASS'; payload: Record<string, never> }
  | { type: 'LEAVE_GAME'; payload: Record<string, never> }
  | { type: 'REMATCH'; payload: Record<string, never> }

export function makeClientMessage<T extends ClientMessage>(
  message: Omit<T, 'protocolVersion' | 'messageId' | 'sentAt'>,
): T {
  return {
    ...message,
    protocolVersion: PROTOCOL_VERSION,
    messageId: randomUuid(),
    sentAt: Date.now(),
  } as T
}

export function makeHostMessage<T extends HostMessage>(
  roomId: string,
  type: T['type'],
  payload: T['payload'],
): T {
  return {
    protocolVersion: PROTOCOL_VERSION,
    roomId,
    messageId: randomUuid(),
    sentAt: Date.now(),
    type,
    payload,
  } as T
}
