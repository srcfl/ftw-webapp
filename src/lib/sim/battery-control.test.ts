import { describe, expect, it } from 'vitest'
import { Session } from '$lib/protocol/session'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

const NOON = new Date(2026, 6, 15, 12, 0, 0).getTime()
type Row = { driver: string; kind: string; status: string; reason: string; limit_w?: number }

async function rows(box: SimBox): Promise<Row[]> {
  const session = new Session({ build: 'test' })
  session.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 2))
  const res = await session.api({ method: 'GET', path: '/api/status' })
  return (JSON.parse(new TextDecoder().decode(res.body)) as { control_feedback: Row[] }).control_feedback
}

describe('the demo battery’s control row', () => {
  it('follows FTW by itself', async () => {
    const battery = (await rows(new SimBox({ now: () => NOON }))).find((r) => r.kind === 'battery')
    expect(battery).toMatchObject({ driver: 'lynx', status: 'following', reason: 'power_observed' })
  })

  it('takes the verdict the console lays over it, and only the battery’s', async () => {
    const box = new SimBox({ now: () => NOON })
    box.faults = { ...box.faults, batteryControl: { status: 'limited', reason: 'learned_limit', severity: 'info', limit_kind: 'grid_import', limit_w: 4316 } }
    const list = await rows(box)
    expect(list.find((r) => r.kind === 'battery')).toMatchObject({ driver: 'lynx', status: 'limited', reason: 'learned_limit', limit_w: 4316 })
    expect(list.find((r) => r.kind === 'ev')).toMatchObject({ driver: 'easee', status: 'following', reason: 'power_observed' })
  })
})
