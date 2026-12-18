import type { Game } from 'common/types/game_manager'
import * as shortcuts from '../nonesteamgame'

jest.mock('../legacy-shortcuts', () => {
  throw new Error('The launcher must not load a shortcut editor')
})

test('uninstall does not inspect a game or load any Steam shortcut editor', async () => {
  const getGameInfo = jest.fn()
  expect(Object.keys(shortcuts)).toEqual(['removeNonSteamGame'])
  expect(
    await shortcuts.removeNonSteamGame({ getGameInfo } as unknown as Game)
  ).toBe(false)
  expect(getGameInfo).not.toHaveBeenCalled()
})
