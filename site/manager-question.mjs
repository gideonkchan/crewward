// This module prepares text for an operator to review. It never sends a message.
export function makeManagerQuestion({question, taskTitle, taskKey, evidenceUrl, includeEvidence = false} = {}) {
  const ask = typeof question === 'string' ? question.trim() : '';
  if (!ask || ask.length > 600 || /[\u202a-\u202e\u2066-\u2069]/u.test(ask)) return null;
  const context = [];
  if (typeof taskTitle === 'string' && taskTitle.trim()) context.push('Task: '+taskTitle.trim());
  if (typeof taskKey === 'string' && taskKey.trim()) context.push('Task ID: '+taskKey.trim());
  if (includeEvidence && typeof evidenceUrl === 'string') {
    try {
      const evidence=new URL(evidenceUrl);
      // Even selected references must not include bearer-style query strings, fragments, or credentials.
      if (evidence.protocol==='https:'&&!evidence.username&&!evidence.password&&!evidence.search&&!evidence.hash
          && !evidenceUrl.includes('?') && !evidenceUrl.includes('#')) context.push('Unverified evidence link: '+evidence.href);
    } catch { /* omit invalid evidence */ }
  }
  return [...context, 'Question for Codex Manager: '+ask].join('\n');
}
