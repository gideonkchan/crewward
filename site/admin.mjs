export function adminContent(home) {
  return `<main class="cw-admin" data-admin-panel><p class="cw-admin-kicker">CrewWard · Private pilot</p><h1 data-admin-heading>Sign in to CrewWard</h1>
  <p data-admin-help>Enter the administrator password set for this site in Midas.</p>
  <form data-admin-form>
    <label for="cw-admin-code">Administrator password</label>
    <input id="cw-admin-code" data-admin-code type="password" autocomplete="current-password" required disabled>
    <button data-admin-submit type="submit" disabled>Sign in</button>
  </form>
  <p data-admin-status role="status" aria-live="polite">Sign-in is not available. The site owner must configure it in Midas on the published site.</p>
  <button type="button" data-admin-end hidden>End this session</button>
  <section class="cw-desk" data-private-desk hidden aria-label="CrewWard operations desk"></section>
  <div data-admin-agent-home hidden>
  <section data-mailbox aria-labelledby="cw-mailbox" hidden>
    <h2 id="cw-mailbox">Ask Codex Manager</h2>
    <p data-mailbox-status role="status" aria-live="polite"></p>
    <div data-mailbox-exchange hidden>
      <h3>Your question</h3>
      <time data-mailbox-sent></time>
      <p data-mailbox-question class="mailbox-message"></p>
      <h3 data-mailbox-reply-heading hidden>Reply</h3>
      <time data-mailbox-replied></time>
      <p data-mailbox-answer class="mailbox-message" hidden></p>
    </div>
    <form data-mailbox-form hidden>
      <label for="cw-mailbox-input">Your question</label>
      <textarea id="cw-mailbox-input" data-mailbox-input required maxlength="600" rows="4" aria-describedby="cw-mailbox-count cw-mailbox-privacy"></textarea>
      <p id="cw-mailbox-count" data-mailbox-count>0 of 600 characters used</p>
      <p id="cw-mailbox-privacy">Anyone with this site's administrator password can read and ask in this inbox. Do not include passwords, keys, or sensitive client details.</p>
      <button type="submit" data-mailbox-send>Send question</button>
    </form>
    <button type="button" data-mailbox-refresh>Check for a reply</button>
    <button type="button" data-mailbox-clear hidden>Clear this exchange</button>
    <form data-mailbox-confirm hidden>
      <p>Clear the current question and reply? This cannot be undone.</p>
      <button type="submit">Confirm clear</button>
      <button type="button" data-mailbox-cancel>Cancel</button>
    </form>
  </section>
  </div>
  <p><a data-admin-back href="${home}">Back to the public preview</a></p></main>`;
}
