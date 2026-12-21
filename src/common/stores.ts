import type { ProviderId } from './types/ember'

/** Storefronts that browse without an account. */
export const publicStores: ReadonlySet<ProviderId> = new Set<ProviderId>([
  'steam',
  'epic',
  'manifests'
])

/** Public stores whose first sync must not wait for external store managers. */
export const independentStores: ReadonlySet<ProviderId> = new Set<ProviderId>([
  'steam',
  'manifests'
])
