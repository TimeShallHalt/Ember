import type { GameSummary } from 'common/types/ember'
import { GameCard } from 'frontend/components/ember'
import { gameKey, useEmber } from 'frontend/shell/useEmber'
import { WindowedRows } from './WindowedRows'
import { useViewportWidth } from './Shared'
import { gridColumns } from './window'
import './library.css'

export function GameGrid({ games }: { games: GameSummary[] }) {
  const { settings } = useEmber()
  const columns = gridColumns(useViewportWidth(), settings.cardSize)
  return (
    <WindowedRows
      className="library-grid"
      items={games}
      label="Games"
      columns={columns}
      gap={24}
      itemKey={gameKey}
      render={(game) => <GameCard game={game} variant="portrait" />}
    />
  )
}
