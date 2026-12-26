# CrewWard WhatsApp relay demo

The authenticated CrewWard pilot can show a deterministic, local simulation of
the standalone relay. Set `CREWWARD_WHATSAPP_RELAY_DEMO=1` only on the separate
private pilot server, then open **WhatsApp relay** from the signed-in workspace.
It is off by default and unavailable in the static MidasSpark build. No input
or secrets are collected. Only the three synthetic outcome counts are shown.
Opening or reloading the page does not contact WhatsApp, GitHub, or an agent.

`relay.mjs` is an unmodified snapshot of the framework-independent standalone
W1 core, not a second implementation. Keep it byte-for-byte aligned with the
source in `apps/wa-relay/src/relay.mjs` until a versioned shared package exists.
`mock.mjs` only supplies CrewWard's fixture configuration and in-memory ports;
this test adapter is not a durable receipt store.

A live integration is deliberately absent. It needs owner authorization beyond
the static admin screen, market eligibility and provider setup, reviewed
server-side transport, durable receipt storage, and a separate real round trip.
