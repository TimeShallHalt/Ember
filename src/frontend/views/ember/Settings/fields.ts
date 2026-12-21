export const titles = {
  general: 'General',
  appearance: 'Appearance',
  downloads: 'Downloads',
  storage: 'Storage',
  integrations: 'Integrations',
  advanced: 'Advanced',
  about: 'About'
} as const

export type Section = keyof typeof titles

const sections = {
  general: {
    language: 'Language',
    startup: 'Start on boot',
    tray: 'Minimise to tray',
    close: 'Close behaviour',
    defaultView: 'Default view'
  },
  appearance: {
    theme: 'Theme',
    accent: 'Accent colour',
    cardSize: 'Card size',
    reduceMotion: 'Reduce motion',
    uiScale: 'UI scale'
  },
  downloads: {
    locations: 'Download folders',
    concurrent: 'Concurrent downloads',
    speed: 'Speed limit',
    updates: 'Automatic game updates',
    schedule: 'Bandwidth schedule'
  },
  storage: {
    usage: 'Disk usage',
    cleanup: 'Clean up orphaned files'
  },
  integrations: {
    accounts: 'Connected accounts',
    steamApiKey: 'Steam Web API key',
    localMetadata: 'Look up local game info',
    gameDatabase: 'Game database',
    gameDetection: 'Game detection list',
    scan: 'Scan for installed games',
    heroic: 'Import from Heroic'
  },
  advanced: {
    logLevel: 'Log level',
    config: 'Configuration folder',
    transfer: 'Export or import settings',
    cache: 'Clear image cache',
    onboarding: 'Reset onboarding'
  },
  about: {
    version: 'Version',
    licence: 'Licence',
    credits: 'Credits',
    check: 'Check for updates'
  }
} as const satisfies Record<Section, Record<string, string>>

export type Field = {
  [K in Section]: keyof (typeof sections)[K]
}[Section]

export const settingsFields = (Object.keys(sections) as Section[]).flatMap(
  (tab) =>
    Object.entries(sections[tab]).map(([id, title]) => ({ tab, id, title }))
)

export function fieldTitle(id: Field) {
  return settingsFields.find((field) => field.id === id)?.title
}
