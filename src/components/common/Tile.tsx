import type { Tile as TileType } from '../../game/types'

export function Tile({
  tile,
  mini = false,
  selected = false,
  disabled = false,
  order,
  onClick,
}: {
  tile: Pick<TileType, 'tileId' | 'char'>
  mini?: boolean
  selected?: boolean
  disabled?: boolean
  order?: number
  onClick?: () => void
}) {
  if (!onClick) {
    return <span className={`tile ${mini ? 'tile--mini' : ''}`}>{tile.char}</span>
  }
  return (
    <button
      className={`tile tile--button ${mini ? 'tile--mini' : ''} ${selected ? 'is-selected' : ''}`}
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      aria-label={`${selected ? '取消选择' : '选择'}字牌 ${tile.char}${order ? `，当前第 ${order} 个` : ''}`}
    >
      {order && <span className="tile__order">{order}</span>}
      {tile.char}
    </button>
  )
}
