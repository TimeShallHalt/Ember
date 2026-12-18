import type { ProviderId } from 'common/types/ember'
import type { Provider } from './types'

const registry = new Map<ProviderId, Provider>()

export function registerProvider(provider: Provider): void {
  if (registry.has(provider.id)) {
    throw new Error(`provider ${provider.id} already registered`)
  }
  registry.set(provider.id, provider)
}

export function getProvider(id: ProviderId): Provider {
  const provider = registry.get(id)
  if (!provider) throw new Error(`unknown provider ${id}`)
  return provider
}

export function allProviders(): Provider[] {
  return [...registry.values()]
}
