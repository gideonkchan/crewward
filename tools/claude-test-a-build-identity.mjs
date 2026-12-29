// Build-time only: fixed reviewed source/asset inputs, never configuration secrets,
// machine metadata, timestamps, tests, or generated output.
import {createHash} from 'node:crypto';
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const buildInputs=Object.freeze([
  "package-lock.json",
  "package.json",
  "server/claude-test-a-composition.mjs",
  "server/claude-test-a-conversation.mjs",
  "server/claude-test-a-entry-core.mjs",
  "server/claude-test-a-entry.mjs",
  "server/claude-test-a-offline.mjs",
  "server/claude-test-a-owner-do.mjs",
  "server/claude-test-a-provider.mjs",
  "server/claude-test-a-reply.mjs",
  "server/claude-test-a-worker.mjs",
  "site/admin-route.mjs",
  "site/admin.css",
  "site/closure-plan-view.mjs",
  "site/closure-plan.mjs",
  "site/decision-queue.mjs",
  "site/handoff-drafts.mjs",
  "site/handoff-packet.mjs",
  "site/handoff-readiness.mjs",
  "site/mailbox-view.mjs",
  "site/manager-question.mjs",
  "site/meeting-agenda.mjs",
  "site/meeting-followup.mjs",
  "site/meeting-portability.mjs",
  "site/meeting-progress.mjs",
  "site/midas-admin.mjs",
  "site/midas-build-policy.mjs",
  "site/midas-mailbox.mjs",
  "site/midas-owner-wiring.mjs",
  "site/occurrence-status.mjs",
  "site/outcome-receipts.mjs",
  "site/owner-overview.mjs",
  "site/owner-pairing-prototype.mjs",
  "site/owner-workload.mjs",
  "site/private-desk.mjs",
  "site/private-meetings.mjs",
  "site/project-portfolio.mjs",
  "site/role-backup-view.mjs",
  "site/role-backup.mjs",
  "site/role-find.mjs",
  "site/role-import.mjs",
  "site/role-labels.mjs",
  "site/role-roster.mjs",
  "site/session-overview.mjs",
  "site/task-backup-view.mjs",
  "site/task-backup.mjs",
  "site/task-dependencies.mjs",
  "site/task-finder.mjs",
  "site/task-import.mjs",
  "site/task-plan-export.mjs",
  "site/task-reconcile.mjs",
  "site/usage-ledger-portability.mjs",
  "site/usage-measurement.mjs",
  "site/usage-overhead-view.css",
  "site/usage-overhead-view.mjs",
  "site/waiting-digest.mjs",
  "site/work-inbox.mjs",
  "site/work-status-now.mjs",
  "site/workload-baseline.mjs",
  "standalone/claude-test-a.mjs",
  "standalone/entry.mjs",
  "standalone/index.html",
  "tools/build-claude-test-a-worker.mjs",
  "tools/claude-test-a-build-identity.mjs",
  "tools/generate-claude-test-a-assets.mjs",
  "vite.standalone.config.mjs"
]);
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const limit=2*1024*1024;
const canonicalRead=path=>{
  const absolute=resolve(root,path),stat=lstatSync(absolute);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size<1||stat.size>limit||realpathSync(absolute)!==absolute)
    throw Error('Unexpected build identity input: '+path);
  const bytes=readFileSync(absolute);
  if(bytes.length!==stat.size)throw Error('Build input changed: '+path);
  return bytes;
};
// Fixed order and length-framed path/content digest, independent of filesystem
// order. Injected reader exists for deterministic offline tests only.
export function computeBuildIdentity(read=canonicalRead){
  const hash=createHash('sha256').update('crewward-test-a-build-v1\0');
  for(const path of buildInputs){
    const bytes=read(path);
    if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>limit)throw Error('Invalid build identity input: '+path);
    hash.update(path+'\0'+bytes.length+'\0').update(bytes);
  }
  return hash.digest('hex');
}
