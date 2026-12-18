import type { Game } from 'common/types/game_manager'

/**
 * The imported managers call this hook even when shortcut creation is off.
 * Ember owns no Steam shortcuts, so uninstalling a game must never touch the
 * Steam profile, enable client debugging or contact a running Steam client.
 * Keep the old editor and its fixture tests out of the runtime import graph.
 */
export const removeNonSteamGame: (game: Game) => Promise<boolean> = () =>
  Promise.resolve(false)
