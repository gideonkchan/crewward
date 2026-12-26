import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, rm, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';

const cap = 64 * 1024;
const empty = () => ({task:null, teams:{}});
export function createPilotStore(file) {
  if (!isAbsolute(file)) throw Error('An absolute private state path is required');
  let tail = Promise.resolve();
  async function read() {
    const parent = await lstat(dirname(file));
    if (!parent.isDirectory() || parent.mode & 0o077) throw Error('State directory must be private');
    let h;
    try { h = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }
    try {
      const stat = await h.stat();
      if (!stat.isFile() || stat.mode & 0o077 || stat.size > cap) throw Error('Invalid state file');
      const bytes = Buffer.alloc(cap + 1);
      let n = 0;
      while (n < bytes.length) {
        const {bytesRead} = await h.read(bytes,n,bytes.length-n,n);
        if (!bytesRead) break;
        n += bytesRead;
      }
      if (n > cap) throw Error('State file too large');
      const value = JSON.parse(bytes.subarray(0,n).toString('utf8'));
      if (!value || typeof value !== 'object' || !Object.hasOwn(value,'task')
        || !value.teams || Array.isArray(value.teams) || typeof value.teams !== 'object') throw Error('Invalid state');
      return value;
    } finally { await h.close(); }
  }
  async function update(change) {
    const operation = tail.then(async () => {
      const next = await change(await read());
      const body = JSON.stringify(next);
      if (Buffer.byteLength(body) > cap) throw Error('State file too large');
      const tmp = join(dirname(file),'.crewward-'+randomUUID());
      try {
        const h = await open(tmp,'wx',0o600);
        try { await h.writeFile(body,'utf8'); await h.sync(); } finally { await h.close(); }
        await rename(tmp,file);
        const dir = await open(dirname(file),'r');
        try { await dir.sync(); } finally { await dir.close(); }
        return next;
      } finally { await rm(tmp,{force:true}); }
    });
    tail = operation.catch(() => {});
    return operation;
  }
  return {read,update};
}
