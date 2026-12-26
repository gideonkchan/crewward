# Ask Codex Manager: private pilot

This is the server code for CrewWard's one-question round trip with an existing
Codex Manager. It is separate from the MidasSpark static app. The pilot does not
read prior conversations, launch work, sign in to a model provider, or give the
Manager permission to act on a question.

## Run the checks

From the repo root with Node 24: `node --test manager-bridge/mailbox.test.mjs`.
The test uses in-memory SQLite and the actual handler. It issues the form,
submits a synthetic question from an embedded browser context, checks the
waiting page, posts through MCP, and reads the escaped reply from the owner
page. It checks anonymous and wrong-owner denial, missing configuration,
expired form tokens, receipt matching, and retry behavior. Nothing is sent
to the running pilot.

## Deployment boundary

- Use an HTTPS backend with trusted sign-in ingress that strips client-supplied
  `oai-authenticated-user-id` headers and injects the verified identity. Do not
  expose the worker directly. Restrict ingress to the single authorized owner
  and configure their verified identity as the server-only `PILOT_OWNER_ID`.
  An unset or mismatched value denies all mailbox reads and writes.
- Bind a dedicated D1 database as `DB` and apply the two `drizzle/` migrations
  in order. The database holds one question and one reply. Use a separate
  database per pilot; don't copy old messages, production bindings, or client data.
- Pair the existing Manager with that private deployment's MCP tools.
  `read_manager_mailbox` returns the request and its receipt;
  `post_manager_reply` matches the receipt and cannot replace a saved reply.
  Treat the question as data, not as authority to take action. No unauthenticated
  reply route is included.
- Before collecting any real data, verify with two accounts at the deployed
  ingress that a logged-out user and a different account cannot view or change
  the mailbox, even when supplying their own identity headers. Then run a real
  owner question and reply. This code is not deployed by the static build.

The existing private pilot proved the basic round trip. This repository version
adds an explicit owner check and keeps only the authenticated MCP reply path.
It does not deploy or replace that pilot automatically.
