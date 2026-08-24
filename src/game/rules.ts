import { createGameDeck, dealInitialHands, secureRandomIndex, type RandomIndex } from './deck'
import { randomUuid } from '../utils/id'
import type {
  ActionLogItem,
  AuthoritativeGameState,
  GameResult,
  PlayerState,
  RankingItem,
  RuleResult,
  Tile,
  Vote,
} from './types'

const VOTE_DURATION_MS = 20_000

const newId = (prefix: string) => `${prefix}-${randomUuid()}`

function success(state: AuthoritativeGameState): RuleResult {
  return { ok: true, state: { ...state, revision: state.revision + 1 } }
}

function failure(state: AuthoritativeGameState, error: string): RuleResult {
  return { ok: false, state, error }
}

export function createLobbyState(roomId: string, players: PlayerState[]): AuthoritativeGameState {
  return {
    schemaVersion: 1,
    roomId,
    gameId: newId('game'),
    revision: 0,
    phase: 'lobby',
    players: players.map((player, seat) => ({ ...player, seat, hand: [] })),
    drawPile: [],
    discardHistory: [],
    actionLog: [],
    activeSeat: 0,
    turnNumber: 1,
    roundNumber: 1,
    roundActedPlayerIds: [],
    noSuccessfulPlayStreak: 0,
  }
}

export function setPlayerReady(
  state: AuthoritativeGameState,
  playerId: string,
  isReady: boolean,
): RuleResult {
  if (state.phase !== 'lobby') return failure(state, '游戏已经开始，不能修改准备状态')
  const player = state.players.find((item) => item.playerId === playerId)
  if (!player || player.status !== 'online') return failure(state, '玩家当前不在房间内')
  return success({
    ...state,
    players: state.players.map((item) => item.playerId === playerId ? { ...item, isReady } : item),
  })
}

export function startGame(
  state: AuthoritativeGameState,
  randomIndex: RandomIndex = secureRandomIndex,
): RuleResult {
  if (state.phase !== 'lobby') return failure(state, '当前房间不能开始游戏')
  const players = state.players.filter((player) => player.status !== 'left')
  if (players.length < 3 || players.length > 6) return failure(state, '需要 3～6 名玩家才能开始')
  if (players.some((player) => player.status !== 'online' || !player.isReady)) {
    return failure(state, '所有玩家在线并准备后才能开始')
  }

  const deck = createGameDeck(randomIndex)
  const firstPlayerIndex = randomIndex(players.length)
  const { hands, drawPile } = dealInitialHands(deck, players.length, firstPlayerIndex)
  const dealtPlayers = players.map((player, index) => ({
    ...player,
    seat: index,
    isReady: false,
    hand: hands[index] ?? [],
    successfulPlayCount: 0,
    drawCount: 0,
  }))

  return success({
    ...state,
    gameId: newId('game'),
    phase: 'turn',
    players: dealtPlayers,
    drawPile,
    discardHistory: [],
    actionLog: [],
    activeSeat: dealtPlayers[firstPlayerIndex]?.seat ?? 0,
    turnNumber: 1,
    roundNumber: 1,
    roundActedPlayerIds: [],
    noSuccessfulPlayStreak: 0,
    pendingProposal: undefined,
    result: undefined,
  })
}

function currentPlayer(state: AuthoritativeGameState): PlayerState | undefined {
  return state.players.find((player) => player.seat === state.activeSeat)
}

function playablePlayers(state: AuthoritativeGameState): PlayerState[] {
  return state.players.filter((player) => player.status === 'online')
}

function remainingPlayers(state: AuthoritativeGameState): PlayerState[] {
  return state.players.filter((player) => player.status !== 'left')
}

function nextTurn(
  state: AuthoritativeGameState,
  actedPlayerId?: string,
): Pick<AuthoritativeGameState, 'activeSeat' | 'turnNumber' | 'roundNumber' | 'roundActedPlayerIds'> {
  const candidates = playablePlayers(state).sort((a, b) => a.seat - b.seat)
  const actedPlayerIds = new Set(state.roundActedPlayerIds ?? [])
  if (actedPlayerId) actedPlayerIds.add(actedPlayerId)
  const allPlayersActed = candidates.length > 0 && candidates.every((player) => actedPlayerIds.has(player.playerId))
  const roundActedPlayerIds = allPlayersActed
    ? []
    : [...actedPlayerIds].filter((playerId) => candidates.some((player) => player.playerId === playerId))
  if (candidates.length === 0) {
    return {
      activeSeat: state.activeSeat,
      turnNumber: state.turnNumber,
      roundNumber: state.roundNumber,
      roundActedPlayerIds,
    }
  }
  const next = candidates.find((player) => player.seat > state.activeSeat) ?? candidates[0] as PlayerState
  return {
    activeSeat: next.seat,
    turnNumber: state.turnNumber + 1,
    roundNumber: state.roundNumber + (allPlayersActed ? 1 : 0),
    roundActedPlayerIds,
  }
}

function logItem(
  state: AuthoritativeGameState,
  player: PlayerState | undefined,
  type: ActionLogItem['type'],
  text: string,
  now: number,
  tiles?: Tile[],
): ActionLogItem {
  return {
    logId: newId('log'),
    turnNumber: state.turnNumber,
    roundNumber: state.roundNumber,
    playerId: player?.playerId,
    nickname: player?.nickname,
    type,
    tiles,
    createdAt: now,
    text,
  }
}

export function proposePlay(
  state: AuthoritativeGameState,
  playerId: string,
  tileIdsInOrder: string[],
  now = Date.now(),
): RuleResult {
  if (state.phase !== 'turn' || state.pendingProposal) return failure(state, '当前不能出牌')
  const player = currentPlayer(state)
  if (!player || player.playerId !== playerId) return failure(state, '还没有轮到你')
  if (player.status !== 'online') return failure(state, '玩家当前离线')
  if (tileIdsInOrder.length < 3) return failure(state, '至少需要选择 3 张牌')
  if (new Set(tileIdsInOrder).size !== tileIdsInOrder.length) return failure(state, '不能重复提交同一张牌')
  const handIds = new Set(player.hand.map((tile) => tile.tileId))
  if (tileIdsInOrder.some((tileId) => !handIds.has(tileId))) return failure(state, '提交的牌不属于当前手牌')

  const eligibleVoterIds = state.players
    .filter((item) => item.playerId !== playerId && item.status === 'online')
    .map((item) => item.playerId)
  if (eligibleVoterIds.length === 0) return failure(state, '当前没有可参与裁决的玩家')

  return success({
    ...state,
    phase: 'voting',
    pendingProposal: {
      proposalId: newId('proposal'),
      playerId,
      tileIdsInOrder: [...tileIdsInOrder],
      eligibleVoterIds,
      votesByPlayerId: {},
      voteDurationMs: VOTE_DURATION_MS,
      voteEndsAt: now + VOTE_DURATION_MS,
      hostNow: now,
    },
  })
}

export function castVote(
  state: AuthoritativeGameState,
  playerId: string,
  vote: Vote,
  now = Date.now(),
): RuleResult {
  const proposal = state.pendingProposal
  if (state.phase !== 'voting' || !proposal) return failure(state, '当前没有待裁决的出牌')
  if (now >= proposal.voteEndsAt) return failure(state, '投票已经截止')
  if (!proposal.eligibleVoterIds.includes(playerId)) return failure(state, '你没有本次投票资格')
  if (proposal.votesByPlayerId[playerId]) return failure(state, '本次投票已经提交')

  const votesByPlayerId = { ...proposal.votesByPlayerId, [playerId]: vote }
  const next = { ...state, pendingProposal: { ...proposal, votesByPlayerId, hostNow: now } }
  if (Object.keys(votesByPlayerId).length === proposal.eligibleVoterIds.length) {
    return resolveProposal(next, !Object.values(votesByPlayerId).includes('reject'), now)
  }
  return success(next)
}

export function resolveVoteTimeout(state: AuthoritativeGameState, now = Date.now()): RuleResult {
  const proposal = state.pendingProposal
  if (state.phase !== 'voting' || !proposal) return failure(state, '当前没有待裁决的出牌')
  if (now < proposal.voteEndsAt) return failure(state, '投票尚未截止')
  return resolveProposal(state, !Object.values(proposal.votesByPlayerId).includes('reject'), now)
}

function resolveProposal(state: AuthoritativeGameState, approved: boolean, now: number): RuleResult {
  const proposal = state.pendingProposal
  if (!proposal) return failure(state, '找不到待裁决的出牌')
  const player = state.players.find((item) => item.playerId === proposal.playerId)
  if (!player || player.status === 'left') {
    return success({ ...state, phase: 'turn', pendingProposal: undefined })
  }
  const tileById = new Map(player.hand.map((tile) => [tile.tileId, tile]))
  const playedTiles = proposal.tileIdsInOrder.map((tileId) => tileById.get(tileId)).filter((tile): tile is Tile => Boolean(tile))

  if (!approved) {
    return success({
      ...state,
      phase: 'turn',
      pendingProposal: undefined,
      actionLog: [logItem(state, player, 'play-rejected', '出牌被退回', now, playedTiles), ...state.actionLog],
    })
  }

  const playedIds = new Set(proposal.tileIdsInOrder)
  const updatedPlayers = state.players.map((item) => item.playerId === player.playerId
    ? { ...item, hand: item.hand.filter((tile) => !playedIds.has(tile.tileId)), successfulPlayCount: item.successfulPlayCount + 1 }
    : item)
  const updatedPlayer = updatedPlayers.find((item) => item.playerId === player.playerId) as PlayerState
  const approvedState: AuthoritativeGameState = {
    ...state,
    players: updatedPlayers,
    phase: 'turn',
    pendingProposal: undefined,
    discardHistory: [{
      proposalId: proposal.proposalId,
      playerId: player.playerId,
      nickname: player.nickname,
      tiles: playedTiles,
      turnNumber: state.turnNumber,
      roundNumber: state.roundNumber,
    }, ...state.discardHistory],
    actionLog: [logItem(state, player, 'play-approved', '出牌通过', now, playedTiles), ...state.actionLog],
    noSuccessfulPlayStreak: 0,
  }

  if (updatedPlayer.hand.length === 0) {
    return success(endGame(approvedState, 'hand-empty', player.playerId))
  }
  return success({ ...approvedState, ...nextTurn(approvedState, player.playerId) })
}

export function drawOrPass(
  state: AuthoritativeGameState,
  playerId: string,
  now = Date.now(),
): RuleResult {
  if (state.phase !== 'turn' || state.pendingProposal) return failure(state, '当前不能抓牌或结束行动')
  const player = currentPlayer(state)
  if (!player || player.playerId !== playerId) return failure(state, '还没有轮到你')
  const drawPile = [...state.drawPile]
  const tile = drawPile.pop()
  const players = state.players.map((item) => item.playerId === playerId
    ? { ...item, hand: tile ? [...item.hand, tile] : item.hand, drawCount: item.drawCount + (tile ? 1 : 0) }
    : item)
  const noSuccessfulPlayStreak = state.noSuccessfulPlayStreak + 1
  const next: AuthoritativeGameState = {
    ...state,
    players,
    drawPile,
    noSuccessfulPlayStreak,
    actionLog: [
      logItem(state, player, tile ? 'draw' : 'pass', tile ? '摸取了 1 张牌' : '结束了本次行动', now),
      ...state.actionLog,
    ],
  }

  if (drawPile.length === 0 && noSuccessfulPlayStreak >= Math.max(1, playablePlayers(next).length)) {
    return success(endGame(next, 'stalled'))
  }
  return success({ ...next, ...nextTurn(next, player.playerId) })
}

export function leaveGame(
  state: AuthoritativeGameState,
  playerId: string,
  now = Date.now(),
): RuleResult {
  const leaving = state.players.find((player) => player.playerId === playerId)
  if (!leaving || leaving.status === 'left') return failure(state, '玩家已经不在本局中')
  if (state.phase === 'lobby') {
    return success({
      ...state,
      players: state.players
        .filter((player) => player.playerId !== playerId)
        .map((player, seat) => ({ ...player, seat })),
    })
  }
  const players = state.players.map((player) => player.playerId === playerId
    ? { ...player, status: 'left' as const, hand: [], isReady: false }
    : player)
  let next: AuthoritativeGameState = {
    ...state,
    players,
    actionLog: [logItem(state, leaving, 'system', '主动退出了牌局', now), ...state.actionLog],
  }

  if (remainingPlayers(next).length < 2) {
    return success(endGame(next, 'not-enough-players'))
  }
  if (state.pendingProposal?.playerId === playerId) {
    next = { ...next, phase: 'turn', pendingProposal: undefined, ...nextTurn(next) }
  } else if (state.phase === 'turn' && state.activeSeat === leaving.seat) {
    next = { ...next, ...nextTurn(next) }
  }
  return success(next)
}

export function setPlayerConnectionStatus(
  state: AuthoritativeGameState,
  playerId: string,
  status: 'online' | 'reconnecting',
  now = Date.now(),
): RuleResult {
  const player = state.players.find((item) => item.playerId === playerId)
  if (!player || player.status === 'left') return failure(state, '找不到可更新的玩家')
  if (player.status === status) return { ok: true, state }

  let next: AuthoritativeGameState = {
    ...state,
    players: state.players.map((item) => item.playerId === playerId ? { ...item, status } : item),
    actionLog: [
      logItem(state, player, 'system', status === 'online' ? '已重新连接' : '暂时离线，等待重连', now),
      ...state.actionLog,
    ],
  }
  if (status === 'reconnecting' && state.pendingProposal?.playerId === playerId) {
    next = { ...next, phase: 'turn', pendingProposal: undefined, ...nextTurn(next) }
  } else if (status === 'reconnecting' && state.phase === 'turn' && state.activeSeat === player.seat) {
    next = { ...next, ...nextTurn(next) }
  }
  return success(next)
}

export function resetForRematch(state: AuthoritativeGameState): RuleResult {
  if (state.phase !== 'ended') return failure(state, '本局尚未结束')
  const players = state.players
    .filter((player) => player.status === 'online')
    .map((player, seat) => ({
      ...player,
      seat,
      isReady: false,
      hand: [],
      successfulPlayCount: 0,
      drawCount: 0,
    }))
  return success({
    ...state,
    gameId: newId('game'),
    phase: 'lobby',
    players,
    drawPile: [],
    discardHistory: [],
    actionLog: [],
    activeSeat: 0,
    turnNumber: 1,
    roundNumber: 1,
    roundActedPlayerIds: [],
    noSuccessfulPlayStreak: 0,
    pendingProposal: undefined,
    result: undefined,
  })
}

export function calculateRankings(state: AuthoritativeGameState, winnerId?: string): RankingItem[] {
  const active = state.players
    .filter((player) => player.status !== 'left')
    .sort((a, b) => {
      if (a.playerId === winnerId) return -1
      if (b.playerId === winnerId) return 1
      return a.hand.length - b.hand.length || b.successfulPlayCount - a.successfulPlayCount
    })
  let previous: PlayerState | undefined
  let previousRank = 0
  const rankedActive = active.map((player, index) => {
    const tied = previous
      && previous.playerId !== winnerId
      && player.playerId !== winnerId
      && previous.hand.length === player.hand.length
      && previous.successfulPlayCount === player.successfulPlayCount
    const rank = tied ? previousRank : index + 1
    previous = player
    previousRank = rank
    return toRanking(player, rank, winnerId)
  })
  const lastRank = active.length + 1
  const left = state.players
    .filter((player) => player.status === 'left')
    .map((player) => toRanking(player, lastRank, winnerId))
  return [...rankedActive, ...left]
}

function toRanking(player: PlayerState, rank: number, winnerId?: string): RankingItem {
  return {
    rank,
    playerId: player.playerId,
    nickname: player.nickname,
    avatarId: player.avatarId,
    handCount: player.hand.length,
    successfulPlayCount: player.successfulPlayCount,
    hasLeft: player.status === 'left',
    isWinner: player.playerId === winnerId,
  }
}

function endGame(
  state: AuthoritativeGameState,
  reason: GameResult['reason'],
  winnerId?: string,
): AuthoritativeGameState {
  return {
    ...state,
    phase: 'ended',
    pendingProposal: undefined,
    result: { reason, winnerId, rankings: calculateRankings(state, winnerId) },
  }
}
