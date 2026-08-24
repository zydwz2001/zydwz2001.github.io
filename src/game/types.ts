export type TileCategory =
  | 'function'
  | 'person'
  | 'time-place'
  | 'action'
  | 'state'
  | 'daily'
  | 'emotion'
  | 'quantity'
  | 'culture'
  | 'fun'
  | 'common'

export interface Tile {
  tileId: string
  char: string
  category: TileCategory
}

export type GamePhase = 'lobby' | 'turn' | 'voting' | 'ended'
export type PlayerStatus = 'online' | 'reconnecting' | 'left'
export type Vote = 'approve' | 'reject'

export interface PlayerState {
  playerId: string
  seat: number
  nicknameId: string
  nickname: string
  avatarId: string
  isHost: boolean
  isReady: boolean
  status: PlayerStatus
  hand: Tile[]
  successfulPlayCount: number
  drawCount: number
}

export interface ProposalState {
  proposalId: string
  playerId: string
  tileIdsInOrder: string[]
  eligibleVoterIds: string[]
  votesByPlayerId: Record<string, Vote>
  voteDurationMs: number
  voteEndsAt: number
  hostNow: number
}

export type ActionLogType = 'draw' | 'pass' | 'play-approved' | 'play-rejected' | 'system'

export interface ActionLogItem {
  logId: string
  turnNumber: number
  roundNumber?: number
  playerId?: string
  nickname?: string
  type: ActionLogType
  tiles?: Tile[]
  createdAt: number
  text: string
}

export interface PlayedSentence {
  proposalId: string
  playerId: string
  nickname: string
  tiles: Tile[]
  turnNumber: number
  roundNumber?: number
}

export interface RankingItem {
  rank: number
  playerId: string
  nickname: string
  avatarId: string
  handCount: number
  successfulPlayCount: number
  hasLeft: boolean
  isWinner: boolean
}

export interface GameResult {
  reason: 'hand-empty' | 'stalled' | 'not-enough-players'
  winnerId?: string
  rankings: RankingItem[]
}

export interface AuthoritativeGameState {
  schemaVersion: 1
  roomId: string
  gameId: string
  revision: number
  phase: GamePhase
  players: PlayerState[]
  drawPile: Tile[]
  discardHistory: PlayedSentence[]
  actionLog: ActionLogItem[]
  activeSeat: number
  turnNumber: number
  roundNumber: number
  roundActedPlayerIds?: string[]
  noSuccessfulPlayStreak: number
  pendingProposal?: ProposalState
  result?: GameResult
}

export type RuleResult =
  | { ok: true; state: AuthoritativeGameState }
  | { ok: false; state: AuthoritativeGameState; error: string }

export interface PublicPlayerState extends Omit<PlayerState, 'hand'> {
  handCount: number
}

export interface PublicProposalState extends Omit<ProposalState, 'eligibleVoterIds' | 'votesByPlayerId'> {
  approveCount: number
  rejectCount: number
  pendingCount: number
  tileCharsInOrder: string[]
  playerNickname: string
}

export interface PublicGameState extends Omit<AuthoritativeGameState, 'players' | 'drawPile' | 'pendingProposal' | 'roundActedPlayerIds'> {
  players: PublicPlayerState[]
  drawPileCount: number
  pendingProposal?: PublicProposalState
}

export interface PrivatePlayerState {
  playerId: string
  hand: Tile[]
  lockedTileIds: string[]
  canVote: boolean
  hasVoted: boolean
}
