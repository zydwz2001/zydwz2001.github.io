import type { RandomIndex } from './deck'
import {
  castVote,
  drawOrPass,
  leaveGame,
  proposePlay,
  resetForRematch,
  setPlayerReady,
  startGame,
} from './rules'
import type { AuthoritativeGameState, RuleResult, Vote } from './types'

interface CommandBase {
  messageId: string
  senderId: string
  expectedRevision: number
}

export type GameCommand =
  | (CommandBase & { type: 'SET_READY'; payload: { isReady: boolean } })
  | (CommandBase & { type: 'START_GAME'; payload: Record<string, never> })
  | (CommandBase & { type: 'PROPOSE_PLAY'; payload: { tileIdsInOrder: string[]; now?: number } })
  | (CommandBase & { type: 'CAST_VOTE'; payload: { vote: Vote; now?: number } })
  | (CommandBase & { type: 'DRAW_OR_PASS'; payload: { now?: number } })
  | (CommandBase & { type: 'LEAVE_GAME'; payload: { now?: number } })
  | (CommandBase & { type: 'REMATCH'; payload: Record<string, never> })

export interface EngineState {
  game: AuthoritativeGameState
  processedMessageIds: string[]
}

export type EngineResult =
  | { ok: true; engine: EngineState; duplicate: boolean }
  | { ok: false; engine: EngineState; error: string }

export function createEngineState(game: AuthoritativeGameState): EngineState {
  return { game, processedMessageIds: [] }
}

export function applyCommand(
  engine: EngineState,
  command: GameCommand,
  options: { randomIndex?: RandomIndex } = {},
): EngineResult {
  if (engine.processedMessageIds.includes(command.messageId)) {
    return { ok: true, engine, duplicate: true }
  }
  if (command.expectedRevision !== engine.game.revision) {
    return { ok: false, engine, error: '状态已更新，请同步后重试' }
  }

  let result: RuleResult
  switch (command.type) {
    case 'SET_READY':
      result = setPlayerReady(engine.game, command.senderId, command.payload.isReady)
      break
    case 'START_GAME':
      result = startGame(engine.game, options.randomIndex)
      break
    case 'PROPOSE_PLAY':
      result = proposePlay(engine.game, command.senderId, command.payload.tileIdsInOrder, command.payload.now)
      break
    case 'CAST_VOTE':
      result = castVote(engine.game, command.senderId, command.payload.vote, command.payload.now)
      break
    case 'DRAW_OR_PASS':
      result = drawOrPass(engine.game, command.senderId, command.payload.now)
      break
    case 'LEAVE_GAME':
      result = leaveGame(engine.game, command.senderId, command.payload.now)
      break
    case 'REMATCH':
      result = resetForRematch(engine.game)
      break
  }
  if (!result.ok) return { ok: false, engine, error: result.error }

  return {
    ok: true,
    duplicate: false,
    engine: {
      game: result.state,
      processedMessageIds: [...engine.processedMessageIds, command.messageId].slice(-100),
    },
  }
}
