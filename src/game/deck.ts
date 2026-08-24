import { TILE_LIBRARY } from '../data/gameData'
import type { Tile } from './types'

export type RandomIndex = (maxExclusive: number) => number

export function secureRandomIndex(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new Error('maxExclusive 必须是正整数')
  }
  const ceiling = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive
  const buffer = new Uint32Array(1)
  let value: number
  do {
    crypto.getRandomValues(buffer)
    value = buffer[0] ?? 0
  } while (value >= ceiling)
  return value % maxExclusive
}

export function shuffle<T>(items: readonly T[], randomIndex: RandomIndex = secureRandomIndex): T[] {
  const copy = [...items]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = randomIndex(index + 1)
    ;[copy[index], copy[other]] = [copy[other] as T, copy[index] as T]
  }
  return copy
}

export function createGameDeck(randomIndex: RandomIndex = secureRandomIndex): Tile[] {
  if (TILE_LIBRARY.length !== 999) {
    throw new Error(`牌库实例数异常：期望 999，实际 ${TILE_LIBRARY.length}`)
  }
  return shuffle(TILE_LIBRARY, randomIndex).slice(0, 144)
}

export function dealInitialHands(
  deck: readonly Tile[],
  playerCount: number,
  firstPlayerIndex: number,
): { hands: Tile[][]; drawPile: Tile[] } {
  if (playerCount < 3 || playerCount > 6) throw new Error('玩家人数必须为 3～6 人')
  const required = playerCount * 13 + 1
  if (deck.length < required) throw new Error('牌堆不足以完成发牌')
  const hands = Array.from({ length: playerCount }, () => [] as Tile[])
  let cursor = 0
  for (let round = 0; round < 13; round += 1) {
    for (let player = 0; player < playerCount; player += 1) {
      hands[player]?.push(deck[cursor] as Tile)
      cursor += 1
    }
  }
  hands[firstPlayerIndex]?.push(deck[cursor] as Tile)
  cursor += 1
  return { hands, drawPile: deck.slice(cursor) }
}
