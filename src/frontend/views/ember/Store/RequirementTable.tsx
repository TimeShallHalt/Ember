import { useState } from 'react'
import type { GameDetail } from 'common/types/ember'
import { SegmentedControl } from 'frontend/components/ember'
import './RequirementTable.css'

type Systems = NonNullable<GameDetail['requirements']>
const platforms = [
  { value: 'windows', label: 'Windows' },
  { value: 'linux', label: 'Linux' }
] as const
const tiers = { minimum: 'Minimum', recommended: 'Recommended', high: 'High' }

export function RequirementTable({ requirements }: { requirements?: Systems }) {
  const [system, setSystem] = useState<keyof Systems>('windows')
  const available = platforms.filter(
    (platform) => requirements?.[platform.value]?.length
  )
  const chosen =
    available.find((platform) => platform.value === system) ?? available[0]
  if (!chosen || !requirements) return null
  const options = requirements[chosen.value]
  return (
    <section className="emb-requirements">
      <header>
        <h2>System requirements</h2>
        <SegmentedControl
          label="Operating system"
          options={available}
          value={chosen.value}
          onChange={setSystem}
        />
      </header>
      <table aria-label={chosen.label + ' system requirements'}>
        {options?.map((row) => (
          <tbody key={row.tier}>
            <tr>
              <th scope="rowgroup" colSpan={2}>
                {tiers[row.tier]}
              </th>
            </tr>
            {Object.entries(row.specs).map(([name, value]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  )
}
