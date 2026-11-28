# Architecture

What was decided, what was rejected, and why. Read this before changing
anything structural.

## Product requirements

Follow [FTW's vision](https://github.com/srcfl/ftw/blob/master/VISION.md). The normal UI should
show requested intent, Core acceptance, device response, measured effect and
freshness. Opening after car connection should expose the SoC control without
extra navigation or a Save step, then show the accepted plan. Keep offline-car
estimates distinct from readings. Charging failures and goal risks require
notifications, including when the app is closed.

Agent access is part of the product direction. A cloud MCP endpoint may be an
authorized client of the box; FTW Cloud still carries the box session encrypted.
An authorized endpoint can read its granted data, so its access must be explicit
and revocable. Reuse the session where suitable and test Core authorization,
expiry and outcome reporting. This section adds no operation or grant to the
current protocol. Retain the difference between persistent schedule changes
and temporary control that needs renewal.

## The model

**The box decides; the client caches; the tunnel stays encrypted.**

The box at home is the system of record. It measures, controls, stores the
full history, holds identity and decides what is safe. It works with the
cloud switched off.

This app is a cached projection of the box. It renders from its own store
first and replaces that with fresher data when a carrier answers. It expresses
intent; it never decides.

The web app and iPhone reach the same FTW Cloud service. The browser opens
`/v1/app?home=…` over WebSocket and runs Noise IK to the service's pinned key.
Its own Noise session with the box rides inside that session as `tun`. The
box's first handshake may ride in `now.tun`, as on iPhone. Cloud cannot read
or forge that inner session. It sees the stable home id, addresses and timing.

The readable copy runs while FTW Cloud is on. Pairing accepts the Cloud terms,
once, as on the iPhone: the line under the pair action says so and links the
terms. The phone then owes the box a grant, and gives it the first time it
streams from the box as the home's owner (`src/lib/state/cloud-terms.ts`):
nothing when `GET /api/cloud` says the box already runs Cloud on these terms,
else one `POST /api/cloud/grant` with every scope in `cloud_scopes` and the
policy. A viewer grants nothing; a box without `cloud.link`, on other terms,
naming other Cloud scopes, or refusing the POST keeps the grant owed until a
later connection. Statistics come with the terms; the copy has no
switch of its own, and turning FTW Cloud off stops both the copy and remote
access. Sourceful can read that copy; this
client uses the tunnel for reads,
history and commands, and does not display the copy's envelopes. See
[srcfl/ftw ADR 0008](https://github.com/srcfl/ftw/blob/master/docs/adr/0008-ftw-cloud.md)
and the normative [Cloud protocol](https://github.com/srcfl/ftw/blob/master/docs/protocol-cloud.md).

Pairing requires QR v3, with the Cloud home id. Existing installations without
it pair again; there is no other path. The origin and RP ID stay
`app.ftw.energy`. A visible tab holds one Web Lock for its home's connection;
a second tab waits. A hidden tab closes its session and releases the lock.
A replaced session does not try to take the device slot back in a loop.

The web app connects and pairs exactly as the iPhone app does (Fredrik,
28 November 2026). The relay, its rotating handles and the sealed recovery
copy are gone; nothing in this app or this repository runs them.

## One origin, three carriers

The app lives at one origin. **The box is never an origin and never serves
HTML.** Everything persistent — service worker, IndexedDB, keys, the passkey
— belongs to that single origin, so there is one installation, one cache and
one identity.

Behind a common session abstraction sit three carriers:

| Carrier | Role | Status |
|---|---|---|
| Cloud tunnel | The remote box session, over WebSocket | current |
| Cache | Read-only view when nothing reaches the box | v1 |
| WebRTC DataChannel | Opportunistic LAN shortcut | after measurement |

The app picks silently. There is no home/away switch, because the user does
not care which wire carries the frame — only how fresh the number is.

**Cache is a carrier, not a failure state.** Treating it as one is what makes
the app open instantly instead of showing an error while it reconnects.

### Why WebRTC for the LAN, later

A cloud-origin page cannot open an insecure connection to `192.168.x.x`, and a
box on a private network has no CA-signed certificate. WebRTC sidesteps both:
`RTCPeerConnection` is exempt from mixed-content rules, and DTLS authenticates
by certificate fingerprint — which the app pins optically from the QR code at
enrollment. No DNS, no ACME, no certificate warning.

It is deferred because ICE-lite with a hand-built SDP answer is weeks of work,
the Cloud tunnel at 200–600 ms already satisfies "readings appear immediately", and
local network access is being permission-gated in both Chrome and Safari. The
carrier abstraction ships with two implementations so it can be added without
changing anything above it.

**Open risk:** Safari appears to filter ICE host candidates without camera
permission. If so, iPhone has no LAN path when the internet is down. A rig —
a Pi and a static page, four yes/no gates — settles it before that work
starts. Building the LAN carrier before running it would be a guess.

## What was rejected

**Per-box public DNS with a real certificate** (the Plex `plex.direct`
pattern). It needs recursive DNS over the WAN to reach a box three metres
away, so it fails exactly when the internet does — the case it was supposed
to solve. DNS rebinding protection in ordinary consumer routers breaks it
permanently, and the fix requires the homeowner to edit router configuration.
Every issued certificate lands in Certificate Transparency, publishing the
installed base as a permanently enumerable list along with each home's
internal addressing. And because the cloud would own both the zone and the
ACME delegation, the cloud could issue a valid certificate for any box and
intercept the "secure" LAN path. The certificate machinery makes the threat
model worse, not better.

**The box serving the app on the LAN**, giving two origins. IndexedDB, OPFS,
Cache Storage, service worker registration and push subscriptions are all
origin-partitioned without exception. That means two identities, two caches,
two installations — two home screen icons for one product, one of which
breaks the moment the user leaves the house. It also forces the RP ID wide
enough that any origin under the domain could derive the encryption key.

**TURN and WebRTC over the WAN.** The Cloud tunnel carries the same Noise
session through one service instead of two, without bandwidth that scales with
the share of households behind hard NAT.

**WebTransport with `serverCertificateHashes` as the LAN carrier.** The
implementation has landed but exposure on iOS is unmeasured, and the
certificate must be short-lived enough to need hash chains synced in advance.
Tracked as a replacement for the WebRTC carrier — if Apple exposes it, it is
simpler and we switch.

## Identity

No accounts. No email, no password, no username. A passkey is the identity.

The RP ID is scoped to the app subdomain, **not** the registrable domain. This
is a security decision, not a convenience one: WebAuthn PRF output is bound to
the RP ID rather than the origin, so the RP ID's scope decides which origins
may derive the encryption key. Since the box is never an origin, a wider scope
buys nothing and costs the guarantee.

Key hierarchy:

- PRF derives a wrapping key, used at enrollment and before privileged
  commands.
- A device key is stored wrapped, with one wrapped copy per registered
  credential — an Apple passkey and an Android passkey produce different PRF
  output, so classic key wrapping covers both.
- **The cache key is separate and is not PRF-wrapped.** It is a
  non-extractable AES-GCM key in IndexedDB. This is what makes a cold start
  paint before any Face ID prompt, and that is the whole point of the app. The
  honest claim: it resists offline disk reads and code on other origins. It
  does not resist an attacker holding the unlocked device.

Enrollment is optical. The QR carries the box's static key, a single-use
pairing code and a LAN hint, all in the URL fragment so none of it reaches
any server. The trust anchor arrives out of band, which is why a hostile or
compelled cloud can deny service but cannot impersonate a box.

The device key never leaves the phone. A phone that loses it pairs again with
a new QR from the box's Settings → FTW app, as on the iPhone. Nothing off the
phone holds a copy to restore.

## Reaching the box's own API

The app could name six things to ask its box. The box's own web page can name
132. Every new view therefore cost a box release, so the session now carries
the box's HTTP API directly: `api.req` in, a status and a byte stream back. A
view over a route the box already serves is now the app's own work alone.
The wire is in [docs/protocol.md](protocol.md); what belongs here is why it is
not a widening of the trust boundary.

**Those 132 routes are already served on the home LAN with no
authentication at all.** Anything on the network can call them. Reaching the
same handlers through a Noise session, pinned to a device the box enrolled
optically, with a role attached and a passkey ceremony in front of every
write, is strictly stronger than what households run today. This is a security
improvement; the LAN is the thing still waiting to be fixed.

Five things keep it from becoming a hole:

- **Only `/api/`.** The box's static handler stays unreachable. Serving HTML
  through the session would make the box a second origin under another name,
  which is the arrangement rejected above and for the same reasons.
- **A route nobody priced is closed.** The box decides what a route costs
  beside the handler, one line per route, and never from the method — a GET
  that hands out a password and a POST that drives a battery both read as
  ordinary from their verb. A path no route claims is refused rather than
  served. The cost is a view the app cannot draw until somebody names the
  path; the alternative was a control a stranger could reach.
- **No headers field on the wire.** The caller's identity is put on the
  request context inside the box process by the session that authenticated it.
  There is no byte a client can send that becomes a claim about who is asking.
- **Actuation keeps its own door.** An HTTP request has no expiry, and the
  invariant is that a command carries one and is revalidated against fresh
  state at the dispatch boundary. So routes that move energy are refused
  through the passthrough for every role and stay on `cmd`.
- **A guest's role is the box's to decide.** Inviting someone asks for a
  viewer, and the box grants a viewer over a session whatever the request
  says — an owner is admitted at the box, in the house. The app sends the
  role in the body, where the box reads it, and refuses to draw a square the
  box did not describe as view-only. It went in the query string for a
  release, where the box does not look; a role that does not arrive used to be
  read as an owner's, so the invite button asked to share a view and handed
  over the house. This app's simulator now refuses that shape too, because a
  peer that shares the app's misreading hides it.

The honest limit: a role is checked at the box, and this app hides what a
viewer cannot use. Hiding is presentation. Nothing here is what stops a
modified client — an enrolled device could already send a command before any
of this existed. What the box adds is the part only it can do: refuse, count
and record.

## Privacy, stated honestly

FTW Cloud cannot decrypt the box session. That is architecture, not policy,
and a CI test (`tests/end-to-end-encrypted.test.ts`) proves it by reading every
byte the transport in the middle carried and failing on any recognisable
plaintext.

Frames on the telemetry lane are padded to a fixed size and sent at a constant
cadence whether or not anything changed. Without this, a 1 Hz power stream
leaks the household's load pattern through perfect encryption — when people
wake, cook, leave and come home. A second test asserts that frame length is
the same however much state changes.

**The cloud still serves the JavaScript.** An encrypted tunnel does not change that:
we could ship a build that reads decrypted data in the browser and sends it
home. The mitigations are an append-only build transparency log, a service
worker that refuses a bundle whose hash is not in it, no third-party scripts
and no analytics. They reduce the risk; they do not remove it.

So the claim is **"FTW Cloud cannot decrypt the session between this app and
your box"** — not "it is mathematically impossible for Sourceful to ever access
anything". The second sentence is marketing. The first is true. It does not
cover the readable copy the box sends FTW Cloud while Cloud is on;
[ADR 0008](https://github.com/srcfl/ftw/blob/master/docs/adr/0008-ftw-cloud.md) states that service's own claim.

### What is not yet true

An adversarial review of the crypto, identity and transport layers found the
content half of that promise sound and the metadata half not.

- **Device admission now runs at both ends.** Cloud admits the device key
  from the signed roster, or once from a pending pairing proof. The box
  checks the actual code inside its own Noise handshake.
- **The app-to-box direction has constant frame size but not constant
  cadence.** Frames leave only on user action, so FTW Cloud can see when
  someone opened the app and how many times — a much thinner channel than the
  1 Hz telemetry stream, and the one that survives its padding.
- **The passkey gate can degrade to no gate.** A failed ceremony that is not
  a user cancellation currently falls back to a local key with no prompt,
  and that copy persists.

Fixed since that review: a handshake can no longer be split twice (which
would have reused a nonce); clearing a device now clears the sealed
projection along with the identity, so a phone handed on cannot paint the
previous household's home.

### What the Go cross-check found

Building the box's half of the protocol and running both implementations
against each other found things neither suite could see alone. Two are worth
recording because of *how* they hid.

**The PV sign was wrong in this app, and the simulator agreed with it.**
FTW's convention is that PV is never positive — `pv_w = -3000` means
generating 3 kW, and `grid_w = load_w + bat_w + pv_w`. The simulator emitted
it positive and the explanation layer tested `solar > 0`, so against real
hardware every sentence about solar would have been wrong. Every test passed,
because the simulator carried the same mistake. That is the one failure mode a
simulator cannot catch: not a case it fails to cover, but an assumption it
shares.

**`controlRev` is inert on both sides.** The app sends `expect.rev` and the
box compares it, but nothing increments it, so the conflict check described
above currently passes everything. Worse, when something does start bumping
it, the app has no way to resync mid-session. Fixing it needs both sides and
is not done.

## Deliberately not in v1

Each of these is deferred with a reason, not forgotten.

| Deferred | Why |
|---|---|
| Push and the event model | As large as the other three layers combined, and nothing in the thesis needs it. Safari also forbids silent pushes, so it can never be a sync engine. |
| WebRTC LAN carrier | Blocked on the iOS measurement above. |
| Support and managed-service grants | Real product need, zero proof value for v1. |
| Delegation, installer role, per-asset constraints | Two roles cover the demo: owner and viewer. |
| Multi-site, i18n, offline command queue | Additive, none load-bearing. |
| Session resume, dictionary cache, deflate | Solve bandwidth problems that do not exist at 2 kB snapshots. |
| Bundle signing in the service worker | Keep "no skipWaiting" now, which is free; add the signature with the transparency log. |

## The demo that proves it

If this sequence feels like magic, the product is real:

Open a URL on an iPhone. Add it to the home screen. Scan the QR on the box.
Face ID. The energy flow appears immediately. Close the app and reopen it —
no loading screen. Leave the house; the same view arrives over the encrypted
Cloud tunnel. Share read-only access with someone; they create a passkey and
see only what was shared. Revoke it, and their session dies mid-stream.
