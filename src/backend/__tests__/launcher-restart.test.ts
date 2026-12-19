import { hasRunningLaunches, launchEventCallback } from '../launcher'
import { setUpdateRestarting } from '../updates/restart'

// Stop at the game-settings boundary. No test starts a game or a helper.
const mockSettings = jest.fn<Promise<never>, []>()
jest.mock('../storeManagers', () => ({
  libraryManagerMap: {
    sideload: {
      getGame: () => ({
        getGameInfo: () => ({ install: {} }),
        getSettings: () => mockSettings()
      })
    }
  }
}))
jest.mock('../logger', () => ({}))
jest.mock('../config', () => ({}))
jest.mock('../constants/key_value_stores', () => ({}))
jest.mock('../online_monitor', () => ({}))
jest.mock('../dialog/dialog', () => ({}))
jest.mock('../utils', () => ({}))
jest.mock('../tools', () => ({}))
jest.mock('../storeManagers/gog/setup', () => ({}))
jest.mock('../storeManagers/nile/setup', () => ({}))
jest.mock('../storeManagers/legendary/setup', () => ({}))
jest.mock('../storeManagers/gog/presence', () => ({}))
jest.mock('../storeManagers/legendary/eos_overlay/eos_overlay', () => ({}))
jest.mock('../utils/systeminfo', () => ({}))
jest.mock('../known_fixes/utils', () => ({}))
jest.mock('../anticheat/utils', () => ({}))

const launch = (appName: string) =>
  launchEventCallback({ appName, runner: 'sideload' })

afterEach(() => setUpdateRestarting(false))

it('prevents launches during updater handoff and permits retry after failure', async () => {
  setUpdateRestarting(true)
  await expect(launch('blocked')).resolves.toEqual({ status: 'abort' })
  expect(mockSettings).not.toHaveBeenCalled()
  expect(hasRunningLaunches()).toBe(false)
  setUpdateRestarting(false)
  mockSettings.mockRejectedValueOnce(new Error('Cancelled'))
  await expect(launch('retry')).rejects.toThrow('Cancelled')
  expect(hasRunningLaunches()).toBe(false)
})

it('tracks simultaneous launches until the last promise settles', async () => {
  let cancel!: (reason: Error) => void
  mockSettings
    .mockImplementationOnce(
      () =>
        new Promise<never>((_, reject) => {
          cancel = reject
        })
    )
    .mockRejectedValueOnce(new Error('Second cancelled'))
  const first = launch('first')
  expect(hasRunningLaunches()).toBe(true)
  await expect(launch('second')).rejects.toThrow('Second cancelled')
  expect(hasRunningLaunches()).toBe(true)
  cancel(new Error('First cancelled'))
  await expect(first).rejects.toThrow('First cancelled')
  expect(hasRunningLaunches()).toBe(false)
})
