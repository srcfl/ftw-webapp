# FTW webapp guide

FTW's installable web client: TypeScript and Svelte 5, built with Vite,
shipped as a static web app. It reaches the box over an encrypted session.
The box is the authority; this app shows a cached copy of it.

Read [README.md](README.md) first, [docs/architecture.md](docs/architecture.md)
before a structural change, and [docs/protocol.md](docs/protocol.md) before
touching the wire. Product requirements live in the architecture doc.
Fredrik owns the direction
([FTW's vision](https://github.com/srcfl/ftw/blob/master/VISION.md)); outside
pull requests are welcome, best from an issue ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Lean, snappy, just works

This outranks every other preference here, and it binds the code, not only
the design.

- **Nothing blocks the first frame**: no network round trip, key unwrap or
  passkey prompt. Paint from cache, then catch up.
- **Few required choices.** Keep transport and server choices out of the
  normal flow. Keep expert settings reachable and say what they do.
- **Failures heal themselves where they can.** A dropped connection
  reconnects alone and shows only as an older freshness stamp. There is no
  reconnect button, and reloading is never the fix.
- **Errors say what happens now**, not what broke inside.
- **Least code that does the whole job.**

Someone who has never heard of a passkey or a kilowatt should understand
their house at a glance.

## The iPhone app is the reference

The web app follows the iPhone app (`ftw-app`) in design, function, tabs and
words, as far as the web allows (Fredrik, 22 November 2026). Port its rules,
tests and English words rather than writing new ones. Where the web cannot
match it (widgets, the watch, haptics), say so in the PR. A change to the
iPhone app names what the web owes; that work lands here in a paired PR.

## Invariants

- **Never fake live.** Every reading carries its age. An unreachable box
  shows its last value with that value's time.
- **Freshness is two fields**, `carrier` and `srcState`, from the registry.
  Never merge them into one.
- **The app expresses intent; the box decides.** No control logic here. A
  command carries an expiry and preconditions, and the box checks them
  against fresh state. Never replay a queued command silently.
- **Positive watts flow into the site, negative out.** The UI never shows a
  raw minus; it says "drawing" or "exporting".
- **Nothing between the app and the box can read or forge the session.**
  FTW Cloud carries it blind (`tests/end-to-end-encrypted.test.ts`).
- **Lane 0 frames are fixed length.** Padding is a privacy control
  (`src/lib/protocol/frame.test.ts`).
- **Local storage is a cache.** Browsers evict it; the box holds the record.
- **The cache key is not PRF-wrapped**, so a cold start paints before any
  passkey prompt. PRF gates enrollment and privileged commands, not reading.
  See "Identity" in the architecture doc.
- **An authorized agent** is a client of the same Core authority and reads
  only what the user grants.

## Shared contracts

- `contract/` holds byte copies of Core's `contract/` files (Apache-2.0).
  Never hand-write a scope, capability, field id or error code. Change Core
  first, then copy its files here in a paired PR. Core never needs this
  repo.
- `docs/protocol.md` is this client's working copy of Core's; tests read it.
  Change both together.
- Crypto is Noise_IK_25519_ChaChaPoly_SHA256, byte-identical with the Swift,
  Kotlin and Go code. The passkey RP ID is `app.ftw.energy`.
- `src/styles/tokens.css` stays in step with Core's
  `web/components/theme.css`. Components read roles (`--surface-raised`,
  `--fg-dim`), never raw colours.

## Conventions

- Error codes are stable `E_` strings with machine-readable args. The box
  sends codes; this app owns the words. Push payloads are the exception:
  their templates come from Core's push catalogue.
- Tests sit beside the code as `*.test.ts`; full-flow tests live in `tests/`.
- A 1 Hz stream must not re-render the tree. Readings live in one session
  value and everything derived from it memoises, so a frame that changes
  nothing repaints nothing.
- Code PRs include tests, and a `.changeset/` note when required.

## Check

```bash
npm ci
npm run dev       # dev server
npm test          # unit and contract tests
npm run check     # types
npm run verify    # all of the above plus the production builds
npm run check:contract ../FTW/contract/registry.yaml   # needs a Core checkout
npm run check:tokens ../FTW/web/components/theme.css
```

Run the narrow test while working, `npm run verify` before handoff, and look
at UI changes in a browser. CI (`.github/workflows/ci.yml`) also runs the two
drift checks, the bundle budget and the launch-bundle guards.

## Licence

The web app is AGPL-3.0-only with the Energyplan permission in
[LICENSE](LICENSE) (Fredrik and the team, 7 December 2026). `contract/`
stays Apache-2.0 and public in Core. Keep third-party notices. Outside
contributors sign CLA.md once, with the comment it gives, so Sourceful can
also offer the app on other terms. No check does this: look for the comment
before an outside PR is merged. About FTW links the source of the build's
exact commit. CI runs on the office Mac mini only while this repo is
private; public, it runs on GitHub's machines, since PRs from forks must
never reach the Mac mini.
