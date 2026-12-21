import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Cloud,
  HardDrive,
  LockKeyhole,
  Trophy
} from 'lucide-react'
import type { Achievement, GameDetail } from 'common/types/ember'
import {
  Button,
  EmptyState,
  ProgressBar,
  ProviderMark
} from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { LocalInfo } from './LocalInfo'
import { MediaGallery } from './MediaGallery'
import { RequirementTable } from './RequirementTable'
import { dateLabel, sizeLabel } from './storefront'

function Description({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const paragraph = ref.current
    if (!paragraph || expanded) return
    const observer = new ResizeObserver(() => {
      setOverflow(paragraph.scrollHeight > paragraph.clientHeight + 1)
    })
    observer.observe(paragraph)
    return () => observer.disconnect()
  }, [text, expanded])
  return (
    <section className="emb-detail__description">
      <h2>About this game</h2>
      <p id="emb-game-description" ref={ref} data-clamped={!expanded}>
        {text}
      </p>
      {(overflow || expanded) && (
        <Button
          variant="ghost"
          size="sm"
          aria-controls="emb-game-description"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <>
              Show less <ChevronUp size={16} aria-hidden />
            </>
          ) : (
            <>
              Show more <ChevronDown size={16} aria-hidden />
            </>
          )}
        </Button>
      )}
    </section>
  )
}

export function Badge({ award }: { award: Achievement }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="emb-detail__badge" aria-hidden="true">
      {award.iconUrl && !failed ? (
        <img
          loading="lazy"
          width={48}
          height={48}
          src={award.iconUrl}
          alt=""
          onError={() => setFailed(true)}
        />
      ) : award.unlocked ? (
        <Trophy size={22} />
      ) : (
        <LockKeyhole size={22} />
      )}
    </span>
  )
}

export function AchievementProgress({
  summary
}: {
  summary: NonNullable<GameDetail['achievements']>
}) {
  const value = summary.total
    ? Math.floor((100 * summary.earned) / summary.total)
    : 0
  return (
    <div className="emb-detail__progress">
      <div>
        <span>
          {summary.earned} of {summary.total} unlocked
        </span>
        <strong>{value}%</strong>
      </div>
      <ProgressBar value={value} label="Achievements unlocked" />
    </div>
  )
}

function DetailsRail({
  game,
  showAchievements
}: {
  game: GameDetail
  showAchievements: () => void
}) {
  const { providerName, entry, can } = useEmber()
  const { achievements, reviewSummary } = game
  const bytes = entry(game)?.sizeOnDisk ?? game.sizeBytes
  const fields = [
    ['Developer', game.developers.join(', ')],
    ['Publisher', game.publishers.join(', ')],
    ['Release date', game.releaseDate ? dateLabel(game.releaseDate) : ''],
    ['Genre', game.genres.join(', ')],
    ['Languages', game.languages.join(', ')]
  ]
  return (
    <aside className="emb-detail__rail">
      <section>
        <h3>Game details</h3>
        <dl>
          {fields.map(
            ([title, value]) =>
              value && (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>{value}</dd>
                </div>
              )
          )}
          <div>
            <dt>{game.provider === 'local' ? 'Library' : 'Store'}</dt>
            <dd className="emb-detail__provider">
              <ProviderMark provider={game.provider} size={18} />
              {providerName(game.provider)}
            </dd>
          </div>
        </dl>
        {bytes !== undefined && (
          <div className="emb-detail__info">
            <HardDrive size={17} aria-hidden />
            {game.installed ? 'Size on disk' : 'Storage required'}
            <strong>{sizeLabel(bytes)}</strong>
          </div>
        )}
        {can(game.provider, 'cloud-saves') && (
          <div className="emb-detail__info">
            <Cloud size={17} aria-hidden /> Cloud saves{' '}
            <strong>Supported</strong>
          </div>
        )}
      </section>
      {!!achievements?.total && (
        <section>
          <h3>Achievements</h3>
          <AchievementProgress summary={achievements} />
          <div className="emb-detail__recent">
            {achievements.recent
              ?.filter((award) => award.unlocked)
              .slice(0, 3)
              .map((award) => (
                <div
                  key={award.id}
                  title={award.name}
                  aria-label={award.name}
                  role="img"
                >
                  <Badge award={award} />
                </div>
              ))}
            <Button
              size="sm"
              variant="ghost"
              aria-label="View all achievements"
              onClick={showAchievements}
            >
              View all
            </Button>
          </div>
        </section>
      )}
      {reviewSummary && (
        <section>
          <h3>Reviews</h3>
          <div className="emb-detail__reviews">
            <strong>{reviewSummary.score}%</strong>
            <div>
              {reviewSummary.label}
              <small>{reviewSummary.count.toLocaleString()} reviews</small>
            </div>
          </div>
        </section>
      )}
    </aside>
  )
}

export function Overview({
  game,
  showAchievements
}: {
  game: GameDetail
  showAchievements: () => void
}) {
  const supplied = game.features?.length ? game.features : game.tags
  // The sideload manager marks every executable as playable offline.
  const features =
    game.provider === 'local'
      ? supplied.filter((feature) => feature !== 'Offline play')
      : supplied
  const description = game.description || game.tagline
  return (
    <div className="emb-detail__overview">
      <div className="emb-detail__body">
        {(game.provider === 'local' ||
          (game.provider === 'steam' && game.localInfo)) && (
          <LocalInfo game={game} readOnly={game.provider !== 'local'} />
        )}
        <MediaGallery items={game.gallery} title={game.title} />
        {description && <Description text={description} />}
        {!!features.length && (
          <section>
            <h2>Features</h2>
            <ul className="emb-detail__features">
              {features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </section>
        )}
        <RequirementTable requirements={game.requirements} />
        {game.provider !== 'local' &&
          !description &&
          !features.length &&
          !game.gallery.length &&
          !game.requirements && (
            <EmptyState title="No additional details available." />
          )}
      </div>
      <DetailsRail game={game} showAchievements={showAchievements} />
    </div>
  )
}
