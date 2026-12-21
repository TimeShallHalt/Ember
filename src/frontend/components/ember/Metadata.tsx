import { HardDrive, Store, FileCode2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faAmazon, faItchIo, faSteam } from '@fortawesome/free-brands-svg-icons'
import cn from 'classnames'
import Epic from 'frontend/assets/epic-logo.svg?react'
import Humble from 'frontend/assets/humble-logo.svg?react'
import type { PriceInfo, ProviderId } from 'common/types/ember'

export interface ProviderMarkProps {
  provider: ProviderId
  size?: number
  label?: string
  className?: string
}

const marks: Partial<Record<ProviderId, ReactNode>> = {
  amazon: <FontAwesomeIcon icon={faAmazon} />,
  steam: <FontAwesomeIcon icon={faSteam} />,
  manifests: <FileCode2 />,
  itchio: <FontAwesomeIcon icon={faItchIo} />,
  epic: <Epic />,
  // The upstream GOG SVG contains a named symbol. Keep it out of the
  // document tree so multiple cards never introduce duplicate IDs.
  gog: <span className="e-mark__gog" />,
  humble: <Humble className="e-mark__humble" />,
  local: <HardDrive />
}

export function ProviderMark({
  provider,
  size = 20,
  label,
  className
}: ProviderMarkProps) {
  return (
    <span
      className={cn('e-mark', className)}
      style={{ width: size, height: size }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={!label}
    >
      {marks[provider] ?? <Store />}
    </span>
  )
}

const formatters = new Map<string, Intl.NumberFormat>()

export function formatPrice(price?: PriceInfo) {
  if (!price?.available || !Number.isFinite(price.finalCents))
    return 'Unavailable'
  if (!price.finalCents) return 'Free'
  const { currency, finalCents } = price
  if (!/^[A-Za-z]{3}$/.test(currency)) return 'Unavailable'
  let formatter = formatters.get(currency)
  if (!formatter) {
    formatter = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency
    })
    formatters.set(currency, formatter)
  }
  return formatter.format(finalCents / 100)
}

export interface PriceTagProps {
  price?: PriceInfo
  className?: string
  hideDiscount?: boolean
}

export function PriceTag({ price, className, hideDiscount }: PriceTagProps) {
  const discount = price?.available && price.discountPercent
  return (
    <span className={cn('e-price', className)}>
      {!hideDiscount && discount && discount > 0 ? (
        <span className="e-discount">−{discount}%</span>
      ) : null}
      {price?.available &&
      price.originalCents &&
      price.originalCents > price.finalCents ? (
        <s>{formatPrice({ ...price, finalCents: price.originalCents })}</s>
      ) : null}
      <span>{formatPrice(price)}</span>
    </span>
  )
}
