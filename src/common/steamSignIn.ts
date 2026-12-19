export const steamSignInMessages = {
  cancelled: 'Steam sign-in cancelled.',
  timeout: 'Steam sign-in timed out. Try signing in again.',
  load: "Couldn't load Steam sign-in. Check your connection and try again.",
  unavailable:
    'Steam declined the sign-in request. Wait a few minutes and try again.',
  network:
    "Couldn't reach Steam to verify your sign-in. Check your connection and try again.",
  verification:
    "Couldn't verify your Steam sign-in. Check your system clock and try again.",
  storage:
    "Couldn't save your Steam account. Check that Ember can write to its data folder.",
  busy: 'Wait for the current Steam sync to finish, then try again.'
} as const

export type SteamSignInFailure = keyof typeof steamSignInMessages

// Return only local copy. An exception might otherwise expose an OpenID URL.
export function steamSignInMessage(error: unknown): string | undefined {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? error.message
      : error
  const prefix = "Error invoking remote method 'ember:connect': Error: "
  return Object.values(steamSignInMessages).find(
    (text) => message === text || message === prefix + text
  )
}
