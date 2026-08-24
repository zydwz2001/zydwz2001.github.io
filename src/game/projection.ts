import type { AuthoritativeGameState, PrivatePlayerState, PublicGameState } from './types'

export function createPublicProjection(state: AuthoritativeGameState): PublicGameState {
  const proposal = state.pendingProposal
  const proposer = proposal ? state.players.find((player) => player.playerId === proposal.playerId) : undefined
  const proposerTiles = proposal
    ? new Map(proposer?.hand.map((tile) => [tile.tileId, tile.char]) ?? [])
    : new Map<string, string>()
  const votes = proposal ? Object.values(proposal.votesByPlayerId) : []

  return {
    schemaVersion: state.schemaVersion,
    roomId: state.roomId,
    gameId: state.gameId,
    revision: state.revision,
    phase: state.phase,
    players: state.players.map(({ hand, ...player }) => ({ ...player, handCount: hand.length })),
    drawPileCount: state.drawPile.length,
    discardHistory: state.discardHistory,
    actionLog: state.actionLog,
    activeSeat: state.activeSeat,
    turnNumber: state.turnNumber,
    roundNumber: state.roundNumber,
    noSuccessfulPlayStreak: state.noSuccessfulPlayStreak,
    result: state.result,
    pendingProposal: proposal ? {
      proposalId: proposal.proposalId,
      playerId: proposal.playerId,
      tileIdsInOrder: proposal.tileIdsInOrder,
      voteDurationMs: proposal.voteDurationMs,
      voteEndsAt: proposal.voteEndsAt,
      hostNow: proposal.hostNow,
      approveCount: votes.filter((vote) => vote === 'approve').length,
      rejectCount: votes.filter((vote) => vote === 'reject').length,
      pendingCount: proposal.eligibleVoterIds.length - votes.length,
      tileCharsInOrder: proposal.tileIdsInOrder.map((tileId) => proposerTiles.get(tileId) ?? '?'),
      playerNickname: proposer?.nickname ?? '未知玩家',
    } : undefined,
  }
}

export function createPrivateProjection(
  state: AuthoritativeGameState,
  playerId: string,
): PrivatePlayerState | undefined {
  const player = state.players.find((item) => item.playerId === playerId)
  if (!player) return undefined
  return {
    playerId,
    hand: player.hand,
    lockedTileIds: state.pendingProposal?.playerId === playerId
      ? state.pendingProposal.tileIdsInOrder
      : [],
    canVote: Boolean(state.pendingProposal?.eligibleVoterIds.includes(playerId)),
    hasVoted: Boolean(state.pendingProposal?.votesByPlayerId[playerId]),
  }
}
