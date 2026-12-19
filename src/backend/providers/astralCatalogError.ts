const messages = {
  denied: 'The store declined the catalog request. Try again later.',
  rate: 'The store is limiting requests. Wait a few minutes before retrying.',
  format: 'The store returned an unreadable catalog. Try searching by title.',
  unavailable: 'The store catalog is unavailable. Try again later.',
  timeout: 'The catalog request timed out. Check your connection and retry.',
  network: 'Could not reach the store catalog. Check your connection and retry.'
} as const

export class CatalogError extends Error {
  constructor(readonly reason: keyof typeof messages) {
    super(messages[reason])
  }
}

/** Keep request URLs and transport errors out of the renderer. */
export function catalogErrorMessage(error: unknown): string {
  if (error instanceof CatalogError && Object.hasOwn(messages, error.reason))
    return messages[error.reason]
  return messages.unavailable
}
