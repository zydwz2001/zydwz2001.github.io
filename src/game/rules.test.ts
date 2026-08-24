import { AVATARS, NICKNAMES, TILE_LIBRARY } from '../data/gameData'
import { createGameDeck, dealInitialHands } from './deck'
import { applyCommand, createEngineState } from './engine'
import { createPrivateProjection, createPublicProjection } from './projection'
import {
  calculateRankings,
  castVote,
  createLobbyState,
  drawOrPass,
  proposePlay,
  resolveVoteTimeout,
  resetForRematch,
  setPlayerConnectionStatus,
  startGame,
} from './rules'
import type { AuthoritativeGameState, PlayerState } from './types'

function players(count = 3): PlayerState[] {
  return Array.from({ length: count }, (_, index) => ({
    playerId: `p${index + 1}`,
    seat: index,
    nicknameId: `n${index + 1}`,
    nickname: NICKNAMES[index] ?? `玩家 ${index + 1}`,
    avatarId: AVATARS[index]?.id ?? AVATARS[0].id,
    isHost: index === 0,
    isReady: true,
    status: 'online',
    hand: [],
    successfulPlayCount: 0,
    drawCount: 0,
  }))
}

function startedState(count = 3): AuthoritativeGameState {
  const result = startGame(createLobbyState('ABC123', players(count)), () => 0)
  if (!result.ok) throw new Error(result.error)
  return result.state
}

describe('牌库与发牌', () => {
  it('生成 733 个字种、999 张唯一实例', () => {
    expect(new Set(TILE_LIBRARY.map((tile) => tile.char))).toHaveLength(733)
    expect(TILE_LIBRARY).toHaveLength(999)
    expect(new Set(TILE_LIBRARY.map((tile) => tile.tileId))).toHaveLength(999)
  })

  it('从总牌库抽取 144 张且不重复实例', () => {
    const deck = createGameDeck(() => 0)
    expect(deck).toHaveLength(144)
    expect(new Set(deck.map((tile) => tile.tileId))).toHaveLength(144)
  })

  it('每人 13 张，首家额外获得 1 张', () => {
    const deck = createGameDeck(() => 0)
    const dealt = dealInitialHands(deck, 4, 2)
    expect(dealt.hands.map((hand) => hand.length)).toEqual([13, 13, 14, 13])
    expect(dealt.drawPile).toHaveLength(91)
  })
})

describe('出牌与投票', () => {
  it('拒绝少于三张、重复牌和伪造牌', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    expect(proposePlay(state, active.playerId, active.hand.slice(0, 2).map((tile) => tile.tileId)).ok).toBe(false)
    expect(proposePlay(state, active.playerId, [active.hand[0]!.tileId, active.hand[0]!.tileId, active.hand[1]!.tileId]).ok).toBe(false)
    expect(proposePlay(state, active.playerId, ['fake-1', 'fake-2', 'fake-3']).ok).toBe(false)
  })

  it('出现反对票后等待其余玩家投票，再退回并由原玩家继续', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    const tileIds = active.hand.slice(0, 3).map((tile) => tile.tileId)
    const proposed = proposePlay(state, active.playerId, tileIds, 1_000)
    if (!proposed.ok) throw new Error(proposed.error)
    const voters = proposed.state.pendingProposal!.eligibleVoterIds
    const firstVote = castVote(proposed.state, voters[0] as string, 'reject', 2_000)
    if (!firstVote.ok) throw new Error(firstVote.error)
    expect(firstVote.state.phase).toBe('voting')
    const rejected = castVote(firstVote.state, voters[1] as string, 'approve', 3_000)
    if (!rejected.ok) throw new Error(rejected.error)
    expect(rejected.state.phase).toBe('turn')
    expect(rejected.state.activeSeat).toBe(state.activeSeat)
    expect(rejected.state.players.find((player) => player.playerId === active.playerId)?.hand).toHaveLength(14)
  })

  it('全员赞成后移除牌并轮转', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    const proposed = proposePlay(state, active.playerId, active.hand.slice(0, 3).map((tile) => tile.tileId), 1_000)
    if (!proposed.ok) throw new Error(proposed.error)
    let voting = proposed.state
    for (const voter of proposed.state.pendingProposal!.eligibleVoterIds) {
      const result = castVote(voting, voter, 'approve', 2_000)
      if (!result.ok) throw new Error(result.error)
      voting = result.state
    }
    expect(voting.phase).toBe('turn')
    expect(voting.activeSeat).not.toBe(state.activeSeat)
    expect(voting.players.find((player) => player.playerId === active.playerId)?.hand).toHaveLength(11)
    expect(voting.discardHistory[0]?.tiles.map((tile) => tile.tileId)).toEqual(active.hand.slice(0, 3).map((tile) => tile.tileId))
  })

  it('20 秒超时后未投票者按同意处理', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    const proposed = proposePlay(state, active.playerId, active.hand.slice(0, 3).map((tile) => tile.tileId), 5_000)
    if (!proposed.ok) throw new Error(proposed.error)
    expect(resolveVoteTimeout(proposed.state, 24_999).ok).toBe(false)
    const resolved = resolveVoteTimeout(proposed.state, 25_000)
    expect(resolved.ok && resolved.state.phase).toBe('turn')
  })
})

describe('轮转、排名和投影', () => {
  it('所有玩家各行动一次后才进入下一回合，并让本轮日志共用回合号', () => {
    const started = startGame(createLobbyState('ABC123', players()), (maxExclusive) => maxExclusive === 3 ? 2 : 0)
    if (!started.ok) throw new Error(started.error)
    let state = started.state
    expect(state.activeSeat).toBe(2)

    for (let index = 0; index < 2; index += 1) {
      const player = state.players.find((item) => item.seat === state.activeSeat) as PlayerState
      const result = drawOrPass(state, player.playerId)
      if (!result.ok) throw new Error(result.error)
      state = result.state
      expect(state.roundNumber).toBe(1)
    }

    const thirdPlayer = state.players.find((item) => item.seat === state.activeSeat) as PlayerState
    const thirdResult = drawOrPass(state, thirdPlayer.playerId)
    if (!thirdResult.ok) throw new Error(thirdResult.error)
    state = thirdResult.state
    expect(state.roundNumber).toBe(2)
    expect(state.actionLog).toHaveLength(3)
    expect(state.actionLog.every((log) => log.roundNumber === 1)).toBe(true)

    const fourthPlayer = state.players.find((item) => item.seat === state.activeSeat) as PlayerState
    const fourthResult = drawOrPass(state, fourthPlayer.playerId)
    if (!fourthResult.ok) throw new Error(fourthResult.error)
    expect(fourthResult.state.actionLog[0]?.roundNumber).toBe(2)
  })

  it('摸走最后一张后等完整一轮停滞才结束', () => {
    let state = startedState()
    state = { ...state, drawPile: [state.drawPile[0]!], noSuccessfulPlayStreak: 0 }
    for (let index = 0; index < 2; index += 1) {
      const player = state.players.find((item) => item.seat === state.activeSeat) as PlayerState
      const result = drawOrPass(state, player.playerId)
      if (!result.ok) throw new Error(result.error)
      state = result.state
      expect(state.phase).toBe('turn')
    }
    const player = state.players.find((item) => item.seat === state.activeSeat) as PlayerState
    const result = drawOrPass(state, player.playerId)
    expect(result.ok && result.state.phase).toBe('ended')
  })

  it('相同手牌数与成功次数并列，退出者并列最后', () => {
    const state = startedState(4)
    state.players[0]!.hand = state.players[0]!.hand.slice(0, 5)
    state.players[1]!.hand = state.players[1]!.hand.slice(0, 5)
    state.players[0]!.successfulPlayCount = 2
    state.players[1]!.successfulPlayCount = 2
    state.players[2]!.hand = state.players[2]!.hand.slice(0, 7)
    state.players[3]!.status = 'left'
    state.players[3]!.hand = []
    const rankings = calculateRankings(state)
    expect(rankings.map((item) => item.rank)).toEqual([1, 1, 3, 4])
    expect(rankings[3]?.hasLeft).toBe(true)
  })

  it('公开投影不包含手牌、牌序和个人投票映射', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    const result = proposePlay(state, active.playerId, active.hand.slice(0, 3).map((tile) => tile.tileId))
    if (!result.ok) throw new Error(result.error)
    const publicJson = JSON.stringify(createPublicProjection(result.state))
    expect(publicJson).not.toContain('votesByPlayerId')
    expect(publicJson).not.toContain('eligibleVoterIds')
    expect(publicJson).not.toContain('"drawPile":')
    expect(createPrivateProjection(result.state, active.playerId)?.hand).toHaveLength(14)
    expect(createPrivateProjection(result.state, active.playerId)?.lockedTileIds).toHaveLength(3)
    expect(createPrivateProjection(result.state, active.playerId)?.canVote).toBe(false)
  })

  it('相同 messageId 的摸牌命令只执行一次', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    const command = {
      type: 'DRAW_OR_PASS' as const,
      messageId: 'message-1',
      senderId: active.playerId,
      expectedRevision: state.revision,
      payload: {},
    }
    const first = applyCommand(createEngineState(state), command)
    if (!first.ok) throw new Error(first.error)
    const second = applyCommand(first.engine, command)
    if (!second.ok) throw new Error(second.error)
    expect(second.duplicate).toBe(true)
    expect(second.engine.game.drawPile.length).toBe(state.drawPile.length - 1)
    expect(second.engine.game.revision).toBe(first.engine.game.revision)
  })

  it('当前玩家断线时保留手牌并自动跳过回合', () => {
    const state = startedState()
    const active = state.players.find((player) => player.seat === state.activeSeat) as PlayerState
    const handCount = active.hand.length
    const result = setPlayerConnectionStatus(state, active.playerId, 'reconnecting')
    if (!result.ok) throw new Error(result.error)
    const disconnected = result.state.players.find((player) => player.playerId === active.playerId)
    expect(disconnected?.status).toBe('reconnecting')
    expect(disconnected?.hand).toHaveLength(handCount)
    expect(result.state.activeSeat).not.toBe(active.seat)
  })

  it('再来一局只保留在线玩家并重置准备和手牌', () => {
    const state = startedState()
    const ended = { ...state, phase: 'ended' as const, result: { reason: 'stalled' as const, rankings: calculateRankings(state) } }
    ended.players[2]!.status = 'reconnecting'
    const result = resetForRematch(ended)
    if (!result.ok) throw new Error(result.error)
    expect(result.state.phase).toBe('lobby')
    expect(result.state.players).toHaveLength(2)
    expect(result.state.players.every((player) => !player.isReady && player.hand.length === 0)).toBe(true)
  })
})
