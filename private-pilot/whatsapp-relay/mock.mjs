import {createRelay} from './relay.mjs';

// Fixed, synthetic configuration. This module has no provider client or network port.
const config = Object.freeze({
  workspace: 'crewward-demo', ownerId: 'owner-demo', channelId: 'channel-demo',
  caActorId: 'advisor-demo', repository: 'example/demo', issue: 1,
  routeName: 'CA', inboundLabel: '[WhatsApp from sample owner]',
  outboundPrefix: '[Demo] Advisor → owner',
});

export async function runRelayDemo() {
  const records = new Map();
  const counts = {inbound: 0, outbound: 0};
  const relay = createRelay(config, {
    receipts: {
      async claim(key) {
        if (records.has(key)) return false;
        records.set(key, {status:'claimed'});
        return true;
      },
      async record(key, receipt) { records.set(key, receipt); },
    },
    async postComment() { counts.inbound++; return {status:'accepted'}; },
    async sendMessage() { counts.outbound++; return {status:'accepted'}; },
  });
  const inbound = {kind:'owner-text', workspace:config.workspace, channelId:config.channelId,
    senderId:config.ownerId, id:'demo-in', text:'CA: What is the next checkpoint?'};
  const outbound = {kind:'ca-comment-created', workspace:config.workspace, repository:config.repository,
    issue:config.issue, actorId:config.caActorId, id:'demo-out',
    text:config.outboundPrefix + ' · The sample checkpoint is tomorrow.'};
  const input = await relay.receive(inbound);
  const output = await relay.receive(outbound);
  const replay = await relay.receive(inbound);
  if (input.status !== 'accepted' || output.status !== 'accepted' || replay.status !== 'duplicate') {
    throw new Error('Relay simulation did not complete');
  }
  return {...counts, duplicates: 1};
}
