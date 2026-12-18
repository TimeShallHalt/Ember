function buildMacOsShortcutLaunchCommand(
  executable: string,
  appName: string,
  runner: string
) {
  const launchUrl = `ember://launch?appName=${encodeURIComponent(appName)}&runner=${runner}`
  return `${executable} --no-gui "${launchUrl}"`
}

export { buildMacOsShortcutLaunchCommand }
