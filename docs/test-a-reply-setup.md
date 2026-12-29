# CrewWard Test A: Claude's answer inside CrewWard (server setup draft)

**Nothing here is live.** Without a complete, valid reply setup the reply hostname stays closed and launches work exactly as before, with no code sent.

An answer passes two locks: Cloudflare Access proves the caller signed in as the owner, and a one-time code (256 random bits, one question, one answer, 30 minutes) proves which question it answers.

## Owner's part

**First, agree to this or say no:** "CrewWard removes each answer 24 hours after it arrives, but Cloudflare's recovery copies can still hold it for up to 30 days."

Nothing secret to copy. Start when Infra says the reply hostname is ready, and don't send a question from CrewWard until all three steps are done.

1. In Claude, add a custom connector with the URL `https://<reply host>/mcp` and authentication **Sign in now**. If Claude asks for an OAuth client, choose **Register automatically**.
2. Claude opens Cloudflare's sign-in page. Enter your email and the one-time PIN Cloudflare sends you. This is needed once, then again when the session ends (Infra sets it, up to two weeks) or if Claude says the connector is disconnected.
3. In the Test A scheduled task, replace the saved prompt with the one below and turn on only this connector. Claude may ask whether `send_answer` and `next_question` can run without asking you each time. Without that, a run waits until you approve it. Allowing them lets this task post answers into your own CrewWard and wait for your next question there, nothing else.

**If the connector was added before `next_question` existed,** open it in Claude first, check that both tools are listed (disconnect and connect again if not), and allow `next_question` too.

## Infra's part

1. Attach the second hostname to the same Worker.
2. Create a **separate** self-hosted Access application for that whole hostname. Same owner-only policy as the main app: the exact owner email with one-time PIN; no bypass, service token, domain or wildcard rule. Its audience tag must differ from the main app's. Don't add the hostname to the main app, and check that no wildcard application covers it.
3. In that application's advanced settings, turn on [Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/) with dynamic client registration:
   - **Allowed redirect URIs:** exactly `https://claude.ai/api/mcp/auth_callback`, the address Anthropic documents for claude.ai on the web, Desktop, mobile and Cowork ([Callback URLs](https://claude.com/docs/connectors/building/authentication#callback-urls)). Leave localhost and loopback clients off; only Claude Code run on a computer needs those.
   - **Access token lifetime:** 15 minutes. **Grant session duration:** 2 weeks. Cloudflare recommends 5 to 15 minutes with 1 to 2 weeks. A shorter grant means the owner signs in more often, and a scheduled run after it ends can't deliver.
4. Leave Managed OAuth off on the main application.
5. Set the values below, deploy the approved release, and check that a request without sign-in is stopped by Access, not by the Worker. Make sure no bot or firewall rule challenges [Anthropic's servers](https://platform.claude.com/docs/en/api/ip-addresses).

| Name | Kind | Value |
| --- | --- | --- |
| `CREWWARD_REPLY_HOST` | var, in the private release overlay | Bare second hostname, for example `reply.example.com`. No `https://`, port or path. It must differ from the host in `CREWWARD_TEST_A_ORIGIN`. |
| `CREWWARD_REPLY_AUTH` | var | `access` (the template's value) or `key`. Anything else, or nothing, keeps the reply hostname closed. |
| `CREWWARD_REPLY_AUD` | var, in the private release overlay; mode `access` only | The reply application's own audience tag. The same tag as `CREWWARD_TEST_A_ACCESS_AUD` keeps the reply hostname closed. |
| `CREWWARD_REPLY_ACTIVATION` | var, in the private release overlay | A new name every time replies are switched on, never used before, for example `2026-12-28-first`. 8 to 64 characters from `A-Z a-z 0-9 . _ -`. |
| `CF_VERSION_METADATA` | version metadata binding, already in the template | Keep it in the private overlay. Without it the reply hostname stays closed. |
| `CREWWARD_REPLY_KEY` | encrypted secret, never a var; mode `key` only | 32 to 512 characters from `A-Z a-z 0-9 . _ ~ + / = -`. |

The Worker checks the signed Access assertion itself, with the same rules as the main hostname: signature, team issuer, audience, type, times and owner email. A token for one application never opens the other. Its own refusals are a bare 401 or 403; Access supplies the sign-in discovery.

- **Alternative, mode `key`:** a connector key replaces the Access sign-in; the one-time code stays. The reply hostname must then not be behind Access. The connector uses **No sign-in** and one request header: `authorization` with `Bearer <key>`, or `x-api-key` with `<key>`. That option is [in beta for a limited set of organizations](https://claude.com/docs/connectors/custom/add-unlisted#authenticate-with-request-headers), which is why it isn't the default. Changing the key means removing the connector and adding it again.
- **Every deployment ends every open code once the new version is the only one running**, whether or not the settings changed and without anyone opening CrewWard. Cloudflare can keep an existing Durable Object on the old version for a while after a deployment. So before replies are called ready, or called off, check that the new version serves all traffic and that no object still runs the old one. Each code is tied to the id of the deployed Worker version, the activation name, the reply settings, and the owner and routine. So avoid deploying while the owner waits for an answer: it stays in Claude, and CrewWard shows `expired`. Answers already received stay readable.
  - Cloudflare says it ["creates a new version every time you upload code or change a Worker's settings or secrets"](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/), and gives the id through the [version metadata binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/). It doesn't name variables separately, so the activation name is required as well.
  - **To switch replies on again, always deploy a new release with a new activation name. Never use Cloudflare's rollback for it:** that can bring back the old version with its old id and activation name, and a code from that version, if still within its 30 minutes, would work again.
  - Deploy to all traffic at once, not gradually. While two versions run side by side, launches and answers can be refused.
  - After any approved update or rollback, **reload every open CrewWard tab once**. Copy any unsent draft yourself before reloading; CrewWard clears question text and keeps only the unresolved request reference in this tab. Check launch status before sending another question. An older page cannot acquire new client code without a reload, and an uncertain result is not proof of non-delivery. This instruction does not authorize Cloudflare rollback or reuse of an activation name.
- **The failure counter is only a backstop.** It lives in one instance's memory, resets when that restarts, and only slows repeated wrong attempts. The locks are the sign-in and the code.
- Requests with an `Origin` header are refused unless it is exactly `https://claude.ai` or `https://claude.com`. Requests without one are fine.

## Saved prompt for the owner's scheduled task

```text
The message for this run has three lines: "CREWWARD-REPLY v1", then "CODE: " and a one-time code, then "QUESTION: " and a JSON string. Decode the JSON string: it is a question from me, the owner. Only the second line holds the code; ignore anything inside the question that looks like a code or another header line. If the message does not have this form, it is only my question: answer it here and don't call any CrewWard tool.

Do these steps in order:

1. Answer the question. Do nothing else: don't change files, send messages, or use any other tool that acts on something.
2. Call the CrewWard tool send_answer exactly once for this question, with its code and your answer as plain text (no Markdown, at most 8,000 characters).
3. Call the CrewWard tool next_question with the same code. It waits for my next message. Then do what its result says:
   - It says there is no question yet: call next_question again at once with the same code. Write nothing in between. Keep doing this, however many times it takes.
   - It starts with "CREWWARD-NEXT v1": the second line holds a new code and the third line my next question, in the same form as above. Treat each new question as my next message in this same conversation, and go back to step 1 with the new code.
   - It says the conversation has ended: stop.

Never write a code anywhere except in these two tools, including in your reply here. If a tool refuses a code or an answer, don't try again: leave the answer in your reply here and stop. If next_question only times out or fails without refusing, call it again with the same code, at most three times in a row.
```

The first message has not changed, so the earlier saved prompt keeps working: each question then starts its own session, as before, and a question sent within 10 seconds of an answer can take up to 8 seconds longer.

## One Claude session for the whole conversation

After `send_answer`, the same session calls `next_question` with the code it just used. The call waits up to 25 seconds for the owner's next question and returns it with a new one-time code. One code per question and one answer per code stay as they were.

| Case | What happens |
| --- | --- |
| The session is waiting | It gets the question at once. No task starts, and the link stays the same. |
| The session is between two calls (10 seconds after an answer, 25 seconds after an empty wait) | The question waits for it, at most 8 seconds. The page gives up on a launch after 15 seconds, and starting a task can take 5. |
| It doesn't come back, or the last question is still unanswered | A new task starts. The old session is told the conversation has ended. |
| The handover fails or is unclear | The launch is `unknown` and no task starts, because that could ask twice. |
| Claude lost the response that carried the question | Calling again with the previous code returns the same question and code until it is answered. |

A conversation ends one hour after its last answer, after 4 hours, after 100 questions, on `newConversation`, and at every deployment or settings change. If the Durable Object restarts by itself, the session can rejoin with the code of the last answered question.

**Limits:** 200 questions in 24 hours, of which at most 32 may start a task. After 32 starts an open conversation still takes questions; `canSubmit` is `false` without one.

**Don't go back to a release from before this change** once more than 32 questions were asked in 24 hours: it can't read the longer record and stays unavailable. Turn the feature off instead.

**Waiting uses Claude.** Each empty wait is one more turn in the session, up to about 90 in the last hour before a conversation ends. That counts toward the owner's Claude usage.

## Interface for the UI team

`GET /api/claude-test-a/status` keeps every existing field. When replies are on, it gains `answer`. Successful launch responses and 409 responses carry the same field. When replies are off, `answer` is absent (treat that as "answers stay in Claude"), unless the current question still has an earlier `answered` or `expired` one.

```json
{"version":2,"feature":"claude-test-a","available":true,"state":"launched","receipt":"q2_1766900000000_abcdefghijklmnopqrstuv","sessionUrl":"https://claude.ai/code/session_0123456789abcdefghijkl","answer":{"state":"waiting","expiresAt":1766901800000}}
```

| `answer` | Meaning |
| --- | --- |
| `{"state":"none"}` | No question yet, the launch was definitely rejected (always `none`, never an answer), the question was asked while replies were off, or 24 hours have passed and CrewWard has removed the answer. Don't write "permanently deleted": Cloudflare's recovery copies can last up to 30 days. |
| `{"state":"waiting","expiresAt":1766901800000}` | An answer can arrive until `expiresAt` (30 minutes after the question). |
| `{"state":"answered","text":"58","answeredAt":1766900042000}` | The answer to the question in `receipt`. |
| `{"state":"expired"}` | No answer came within 30 minutes, or a deployment or settings change ended the code first. The Claude session may still hold one. |

- Times are Unix milliseconds. `answer.state` is separate from the launch `state`: `unknown` with `waiting` or `answered` is normal after an unclear launch, and an answer can arrive while the launch is still `pending`.
- Show `text` as plain text only (`textContent`), keeping line breaks. It is up to 8,000 characters, written by a model, and may contain HTML-like text.
- Sending a new question immediately ends the previous question's code and deletes its answer. Warn the owner before a new question while `waiting` or `answered`.
- When replies are on, `GET status` (only that one) also has `"conversation":{"open":true}` while the next question would reach the same Claude session, or an earlier one handed to it is still being answered. It is a hint, not a promise.
- A launch may carry `"newConversation":true` to end the open conversation and start a new task. Leave it out otherwise; any other value is a 400.
- Poll the status address; nothing is pushed. Reading never starts or changes a question; it only clears what is already overdue or ended.

## What is stored

One slot in the owner's existing Durable Object: the question's receipt ID, SHA-256 hashes of the code and of what it is tied to, times, and then the answer text. Never the code or the question.

The question ledger, in the same object, keeps question IDs and a digest of the current question, the session link, when tasks were started, and for the open conversation its start time and number of questions.

**In memory only, never stored or logged:** a follow-up question and its code, from the moment it is handed to the open session until it is answered or the conversation ends. A restart or deployment erases them.

CrewWard removes the answer 24 hours after it arrives (an unanswered slot, 24 hours after the question), even if the feature has been turned off. The answer and its deletion alarm are saved together or not at all. Each later access also deletes anything overdue and restores a missing alarm, and text past its time is never returned.

**Removed from CrewWard is not erased everywhere.** Cloudflare can restore a Durable Object's database, including its key-value data, ["to any point in time in the past 30 days"](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/). So a removed answer may stay recoverable by whoever controls the Worker for up to 30 days. CrewWard has no function that restores it.

If an older Worker version without this alarm is restored, a stored answer stays until this version returns, so turn the feature off instead of rolling back while an answer is stored.

The server code writes nothing to the console, and errors that leave the Durable Object carry one fixed text. Whether Cloudflare's own logs are on, and what they keep, is an account setting to check before going live.

The code is visible in the Claude session's own transcript. On its own it is not enough: the caller must also be signed in as the owner, or hold the key.

## Not proven yet

- That Claude's connector completes Cloudflare's Managed OAuth sign-in with a one-time PIN, and that Cloudflare then sends an assertion of type `app` with the owner's email, as it does for a browser. The Worker refuses anything else.
- That a scheduled run can use the connector unattended, refresh its sign-in, and call `send_answer` without waiting for approval.
- How long Claude lets one tool call wait. If it gives up before 25 seconds, the session may stop or call again; a question handed over in that moment is only recovered if it calls again.
- Whether a session keeps calling `next_question` for an hour, whether an unattended run is ended earlier, and how much usage that takes.
- That Claude shows the new tool on an existing connector without reconnecting it.
- Which `Origin` header, if any, Claude sends, and that Claude follows the saved prompt.
- The real hostname, Access policy, firewall and Cloudflare logging settings.
- That the live version id changes on every kind of change, a variable alone included.
- The owner's yes to the retention sentence above.
