# Matched CrewWard usage ledger (offline)
Companion to `tools/mailbox-benchmark.mjs`, not a replacement. The benchmark exercises a synthetic transport and screens one hypothetical meter pair. This ledger screens multiple manually recorded matched windows, pairing each workload, retaining excluded conditions and operational counters, and checking both route orders. No network, credentials, provider call, logs from a real account, persistence, or changes to CrewWard behavior.

    node tools/usage-ledger.mjs test/usage-ledger-fixtures/matched-synthetic.json
    node --test test/usage-ledger.test.mjs

Use one private local JSON under your control (regular file, at most 256 KiB). The fixture documents the exact schema. Replace the sample's provenance with `manual` only when each measurement is actually taken and all receipt attestations are true. Refer to the approved owner UAT and existing benchmark protocol before taking any real measurement. This ledger alone does not authorize live tests.
- Copy the same offline preregistered workload ID (random 16 lowercase hex characters, not a hash of prompt text), matched model/context/settings profile ID, same meter ID, and cycle identifiers. These values are local random labels, not actual account IDs. Consecutive blocks in a cycle must be monotonic and non-overlapping; use both direct-first and CrewWard-first. Do not enter prompt text, reply text, email, real identifiers, credentials, screenshots, or provider receipts themselves.
- UTC window timestamps require canonical `YYYY-MM-DDTHH:mm:ss.sssZ`; each end reading must be stable. Mark `meterStable` only if the same meter definition held and delayed updates settled. Any reset crossing, meter rebound or overlapping recording is ineligible. Reusing a raw snapshot or guessing a cluster of events is not proof.
- Use cumulative counted values from an exact tokens-used ledger, or the same account usage meter (% points remaining or used). Record `step` for rounded display. A figure observed only as whole percentages has step 1; set 0 only for an independently supported exact metric, not to force a pass. Never compare raw tokens to account percentage or infer quota from request count.
- `sent`, `matched` and `resends` measure observed submitted requests, displayed matched replies, and repeats. Enter one latency in milliseconds for each matched reply (elapsed from verified submit to first visible correct answer); no guessed time for absent reply. `polls` must be a subset of `transportRequests`. Use `reviewRequests` for measured workflow review calls, not unrelated code reviews. If a review is out of scope or any unrelated provider work used the meter, record `otherProviderRequests` and mark not isolated even if it cannot be enumerated. The ledger never allocates metered cost to polling, review, or transport events.
- `receiptVerified` means an operator independently matched successful responses and rollup to verified recordings; the tool verifies format and consistency, not the underlying provider receipt. Any mismatch, no work, incomplete reply or resend excludes that pair from usage math but leaves outcome counters visible. Do not suppress excluded trials; absence of enough usable trials is a result.

Report relative overhead as 100(C−D)/D (not percentage-point difference). For N eligible rounded pairs each route sum has worst-case quantization error E=N×step. Bounds are 100[(max(0,C−E)/(D+E))−1, (C+E)/(D−E)−1], only when D>E. The result is a quantization screen, not a confidence interval or a universal claim: the criterion needs at least two matched pairs with opposite route orders. When there is no observed difference, target 5% requires aggregate D≥41E; splitting into many short rounded blocks does not improve that worst-case bound. Planning scenarios estimate block size at hypothetical 0%, 1% or 3% overhead, under constant measured usage per matched turn, and are not spending recommendations. Prefer higher-resolution usage evidence before enlarging workload. Synthetic output never has an observed overhead value or a pass.

The signed-in **Usage measurement** screen also offers a smaller, session-only
ledger of up to 16 reviewed pairs. It uses relative minute windows instead of
UTC timestamps and privacy-preserving A–C aliases. Compare a pair and then
explicitly record it (including failed or contaminated attempts when the fields
are structurally valid). Use a single scenario/profile/cycle and meter/increment
per ledger. **Prepare next pair (same setup)** reuses only the aliases and
meter settings, not readings, outcomes or attestations. The repeated-series estimate sums only eligible pairs, checks
overlap and reversal across every recorded window, and requires both orders
before displaying a target interpretation. Absolute direct and CrewWard
deltas, exclusions, the conservative quantization-only interval and the
equal-difference precision example stay visible. No account credentials,
provider calls, import/export, saved history, or automatic result is involved;
sign-out, expiry and pagehide clear the ledger. Use the CLI if exact UTC
timestamps, higher-resolution exact counters, latency and operational counts
are required. Neither route establishes a live usage measurement by itself.
