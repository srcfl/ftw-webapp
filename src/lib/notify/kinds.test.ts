import { describe, it, expect } from 'vitest'
import { KINDS, KIND_GROUPS, kindGroup } from './kinds'

/* The iPhone's NotifyRulesTests.everyChoiceHasAGroupALabelAndSwedish, the
 * parts the web app shares. */
describe('kindGroup', () => {
  it('puts each kind where the iPhone puts it', () => {
    expect(kindGroup('car.which')).toBe('car')
    expect(kindGroup('charging.goal_at_risk')).toBe('car')
    expect(kindGroup('control.not_following')).toBe('home')
    expect(kindGroup('owner.added')).toBe('access')
    expect(kindGroup('cloud.granted')).toBe('access')
    // The relay's own: no switch, but it is about the box.
    expect(kindGroup('box.unreachable')).toBe('home')
  })

  it('leaves no group empty', () => {
    for (const { group } of KIND_GROUPS) {
      expect(KINDS.some((k) => kindGroup(k) === group), group).toBe(true)
    }
  })
})
