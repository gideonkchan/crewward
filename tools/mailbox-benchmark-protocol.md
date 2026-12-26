# Measuring CrewWard's incremental provider usage

## What can be measured now

Run from the CrewWard repository on Node 24:

```sh
node tools/mailbox-benchmark.mjs
node --test test/mailbox-benchmark.test.mjs
```

The tool mounts the current signed-in client and mailbox code in a synthetic DOM, intercepts every transport, and advances a virtual clock. It does not read environment variables, query any account, contact a model or site, store user data, or install anything. It prints counts and simulated times, not question, reply, cookie, proof or receipt values. The two identical seeded prompts use the same synthetic 20-second compute delay in the direct comparison and mailbox fixture.

| Control | Observed in fixture |
| --- | --- |
| Two questions, with replies read and manually cleared | One synthetic admin sign-in, one mock owner pairing, seven mailbox reads (one initial + three per question), two ask POSTs, two clear POSTs |
| Same reply becomes available after 20 seconds | It appears in CrewWard at 24 seconds, a four-second visibility lag for this schedule |
| Idle foreground, no exchange / reply not cleared | Zero / four reads in 60 seconds |
| Hidden pending tab | Zero reads in 60 seconds; one when visible again |
| Unaccepted first ask, deliberate retry | No automatic ask; repeat kept the entire idempotency tuple and was accepted once in the fixture |
| First ask accepted but acknowledgement lost | Readback did not establish match; no further post, and stale private text stayed hidden |
| Owner proof locally expires | Sign-in returned, private view cleared, no subsequent requests |

The direct path's HTTP internals and dispatches are not observed. One invocation per direct prompt and one per unique accepted mailbox ask are explicitly assumptions, not evidence of billed usage. The benchmark makes zero actual model calls. A client GET, a clear, a guessed invocation and a provider quota unit are different measures. The post-answer polling result is an optimization candidate, not a confirmed provider-usage expense; any change must preserve authorization-revocation behavior. No live mailbox enablement or provider usage is proved.

## Live measurement protocol, only after the named-owner pilot works

1. Pre-register two matched blocks of **N** new, non-sensitive questions with fixed text, deterministic order, short capped replies, no tools, and no old conversation history or unrelated context. Use the same signed-in provider account, model, settings and comparable initial role/context in both routes. If the existing Manager presents materially different carried context or the same meter does not cover both routes, say the comparison is not controlled. Do not open cross-account access. Run the same questions in both blocks; each must have one visible matched reply and no resend. Keep the tab visible and clear once after each receipt for the active-work comparison. Separately, use the offline idle results to design an approved live idle control if needed.
2. Wait for a stable account meter, note its display step and reset window privately, and avoid other usage (reviews, other sessions, scheduled jobs) during the test without changing any schedules. If isolation is not possible, defer or mark the estimate contaminated. Avoid crossing a reset. Immediately before and after each block record the same meter's remaining value and UTC time once updates stabilize. Use only normal messages, no extra follow-ups, retries, transport test messages or paid calls. Place one block through the direct Manager route and one through paired CrewWard. Keep direct and CrewWard provider-turn receipts, visible-reply time, and request counts separate and never record content or secrets. Record unmatched results as a failed test instead of silently dropping them.
3. Let **D = direct start − end** and **C = CrewWard start − end** in the same percentage-point meter. Relative overhead is **100 × (C − D) / D**, not C − D. With display step **s** and a stable, consistently rounded meter, each consumption estimate has uncertainty of up to **s**. If D ≤ s or those telemetry conditions do not hold, report insufficient precision. Otherwise the conservative quantization-only range is `100 × [(max(0,C−s)/(D+s))−1, ((C+s)/(D−s))−1]`; `matchedUsage` implements that screening calculation. Upper bound ≤5% is compatible with the target for this controlled pair only; lower bound >5% misses it; otherwise unresolved. Actual account usage may have other uncertainty not captured by rounding.
4. If unresolved, favor a finer-resolution trusted receipt or repeat another comparably sized, approved pair in reversed route order (avoids one-sided time-of-day/cache effects), rather than spending quota just to move a whole-percent meter. Keep counts and failures, and report uncertainty. Do not interpret an unchanged percentage as zero overhead. Do not announce a pass unless actual receipts and repeated controlled results support it.

The protocol is documentation, not authorization to run live. Before any measurement, the separate named-owner and same-Manager two-message gate still needs approved deployment, independent review, and actual proof.
