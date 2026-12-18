import type { DMQueueElement } from 'common/types'

export function jobKey({ params }: DMQueueElement) {
  return params.runner + ':' + params.appName
}

/**
 * Each helper owns mutable installation records. Independent stores can run
 * concurrently, but jobs for a single store must retain their queue order.
 * The legacy abort registry also shares keys between equal app names.
 */
export function runnableJobs(
  queue: DMQueueElement[],
  active: Iterable<DMQueueElement>,
  limit: number
) {
  const running = [...active]
  const blocked = new Set(running.map(({ params }) => params.runner))
  const names = new Set(running.map(({ params }) => params.appName))
  const ready: DMQueueElement[] = []
  for (const job of queue) {
    if (running.length + ready.length >= limit) break
    const { runner, appName } = job.params
    if (blocked.has(runner) || names.has(appName)) continue
    if (job.status === 'paused') {
      if (appName === 'gog-redist') blocked.add(runner)
      continue
    }
    ready.push(job)
    blocked.add(runner)
    names.add(appName)
  }
  return ready
}

export function prioritizeJob(
  queue: DMQueueElement[],
  selected: DMQueueElement
) {
  const index = queue.indexOf(selected)
  if (index <= 0) return
  let target = 0
  if (selected.params.runner === 'gog') {
    // Never move a Windows install ahead of its prerequisite.
    const dependency = queue
      .slice(0, index)
      .findLastIndex(
        (job) =>
          job.params.runner === 'gog' && job.params.appName === 'gog-redist'
      )
    target = dependency + 1
  }
  queue.splice(index, 1)
  queue.splice(target, 0, selected)
}

/** GOG's helper expects an explicit, supported language argument. */
export function installLanguage(available: string[], preferred = 'en-US') {
  const code = preferred.replace('_', '-').toLowerCase()
  return (
    available.find((lang) => lang.toLowerCase() === code) ??
    available.find(
      (lang) => lang.toLowerCase().split('-')[0] === code.split('-')[0]
    ) ??
    available.find((lang) => lang.startsWith('en')) ??
    available[0] ??
    'en-US'
  )
}
