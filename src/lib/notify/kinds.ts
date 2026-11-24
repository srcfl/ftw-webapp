/* The push kinds, for the toggles and nothing else.
 *
 * The sentences live in contract/push-catalogue.yaml and are rendered by the
 * box — a push must read as a sentence when this app is not running to write
 * one. The app never parses the catalogue at runtime: all it needs is which
 * kinds exist, so someone can turn each one off. This list is that, written
 * by hand and held to the catalogue by tests/push-contract.test.ts the same
 * way the protocol tables are held to the registry.
 */

export const KINDS = [
  'charging.connected',
  'charging.session_complete',
  'charging.goal_at_risk',
  'charging.interrupted',
  'update.available',
  'update.installed',
  'driver.offline',
  'fuse.over_limit',
  'control.not_following',
  'box.unreachable',
  'cloud.granted',
  'cloud.revoked',
  'agent.added',
  'agent.request',
  'agent.expiring',
  'approval.key.set',
  'owner.added',
  'car.which',
] as const

export type PushKind = (typeof KINDS)[number]

/**
 * The kinds the box's rules document governs. box.unreachable is not among
 * them and cannot be: the box cannot gate a message about its own absence —
 * the relay holds that one, and it follows the subscription itself. Turning
 * notifications off is what turns it off.
 */
export const RULE_KINDS = KINDS.filter((k) => k !== 'box.unreachable')

/**
 * What each toggle says. The app's prose, not the catalogue's: the catalogue
 * writes the notification itself, this names the decision to receive it.
 */
export const KIND_LABELS: Record<PushKind, string> = {
  'charging.connected': 'When the car is plugged in',
  'charging.session_complete': 'When the car finishes charging',
  'charging.goal_at_risk': 'If the car may not be ready in time',
  'charging.interrupted': 'If charging stops before it is done',
  'update.available': 'When a newer FTW is ready to install',
  'update.installed': 'When an update is done',
  'driver.offline': 'If a device goes quiet',
  'fuse.over_limit': 'If the house draws more than the fuse allows',
  'control.not_following': 'If a device does not do what FTW asks',
  'box.unreachable': 'If your box goes out of reach',
  'cloud.granted': 'When FTW Cloud is turned on',
  'cloud.revoked': 'When FTW Cloud is turned off',
  'agent.added': 'When an assistant or Sourceful gets access',
  'agent.request': 'When an assistant asks to change a setting',
  'agent.expiring': "When an assistant's or Sourceful's access is about to end",
  'approval.key.set': 'When a phone sets up the key that approves access',
  'owner.added': 'When a phone is paired as an owner',
  'car.which': 'When the box asks which car is plugged in',
}

/** What a notification is about: the switches stand in three groups. */
export type KindGroup = 'car' | 'home' | 'access'

/** The groups, in the iPhone's order, with its words. */
export const KIND_GROUPS: readonly { group: KindGroup; title: string }[] = [
  { group: 'car', title: 'The car' },
  { group: 'home', title: 'The box and its devices' },
  { group: 'access', title: 'Access' },
]

const HOME_KINDS: readonly string[] = [
  'update.available',
  'update.installed',
  'driver.offline',
  'fuse.over_limit',
  'control.not_following',
  'box.unreachable',
]

/** Which group a kind stands in; anything about who may reach the home is
 * access. The iPhone's NotifyRules.group. */
export function kindGroup(kind: string): KindGroup {
  if (kind.startsWith('charging.') || kind === 'car.which') return 'car'
  if (HOME_KINDS.includes(kind)) return 'home'
  return 'access'
}
