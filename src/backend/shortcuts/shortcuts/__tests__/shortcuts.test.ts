import { buildMacOsShortcutLaunchCommand } from '../macos_shortcut'

describe('macOS shortcuts', () => {
  test('quotes the launch URL as one shell argument', () => {
    expect(
      buildMacOsShortcutLaunchCommand(
        '/Applications/Ember.app/Contents/MacOS/Ember',
        'test-app',
        'sideload'
      )
    ).toBe(
      '/Applications/Ember.app/Contents/MacOS/Ember --no-gui "ember://launch?appName=test-app&runner=sideload"'
    )
  })
})
