const messages = {
  session:
    'Steam Store sign-in expired or changed. Sign in to the same account in the Steam Store window and sync again, or reconnect Steam.',
  key: 'Steam rejected your Web API key. Check the key in Settings under Integrations.',
  private:
    'Set your Steam profile and game details to public to import your owned games.',
  malformed: 'Steam returned an incomplete game list. Try syncing again.',
  timeout: 'Steam took too long to respond. Try syncing again.',
  rate: 'Steam is limiting requests. Try syncing again later.',
  offline:
    'Could not reach Steam. Check your internet connection and try again.',
  unavailable:
    'The Steam library service is unavailable. Try syncing again later.',
  storage:
    'Could not save your Steam library. Check your storage and try again.'
} as const

export class SteamSyncError extends Error {
  constructor(readonly reason: keyof typeof messages) {
    super(messages[reason])
    this.name = 'SteamSyncError'
  }
}

/** Never forward response bodies, credentials or raw exception messages. */
export function steamSyncMessage(error: unknown): string | undefined {
  if (error instanceof SteamSyncError && Object.hasOwn(messages, error.reason))
    return messages[error.reason]
  return undefined
}
