import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { GameDetail, ProviderId } from 'common/types/ember'

const entry = z.object({ date: z.number().int().nonnegative() })
const history = z.object({
  sessions: z.array(
    entry.extend({ durationMinutes: z.number().nonnegative() })
  ),
  events: z.array(entry.extend({ label: z.string().max(120) }))
})
type History = z.infer<typeof history>
const retained = 250

/** Store only dates, elapsed time and event labels, scoped to one account and title. */
export class NativeActivity {
  private readonly directory: string
  private readonly file: string

  constructor(
    folder: string,
    provider: ProviderId,
    account: string | undefined,
    id: string
  ) {
    const hash = createHash('sha256')
      .update(JSON.stringify([provider, account, id]))
      .digest('hex')
    this.directory = join(folder, 'activity')
    this.file = join(this.directory, hash + '.json')
  }

  private async read(): Promise<History> {
    try {
      return history.parse(JSON.parse(await readFile(this.file, 'utf8')))
    } catch {
      return { sessions: [], events: [] }
    }
  }

  async include(detail: GameDetail): Promise<GameDetail> {
    const { sessions, events } = await this.read()
    return {
      ...detail,
      sessions: [...sessions, ...(detail.sessions || [])],
      events: [...events, ...(detail.events || [])]
    }
  }

  async log(event: { label: string } | { startedAt: number }) {
    const data = await this.read()
    const date = Date.now()
    if ('label' in event) {
      data.events.unshift({ date, label: event.label })
    } else {
      data.sessions.unshift({
        date: event.startedAt,
        durationMinutes: Math.max(
          0,
          Math.round((date - event.startedAt) / 60000)
        )
      })
    }
    data.sessions.splice(retained)
    data.events.splice(retained)
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const temp = join(this.directory, randomUUID() + '.tmp')
    try {
      await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
      await rename(temp, this.file)
    } finally {
      await unlink(temp).catch(() => undefined)
    }
  }
}
