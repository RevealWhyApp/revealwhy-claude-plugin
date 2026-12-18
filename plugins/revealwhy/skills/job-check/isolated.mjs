// Trusted local adapters only. Never accept a command or a mount from a job list.
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, linkSync, openSync, closeSync, fstatSync, constants } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const file = (dir, key) => {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(key)) throw Error('Invalid mailbox name');
  return join(dir, key);
};

// Each process gets a fresh filesystem, loopback-only network and one private
// mailbox. The adapter is responsible for seeding fake users and its local DB.
export async function isolated({ image, command, mounts = [], env = {}, writable = [], timeout = 120 }, run) {
  if (!/^[a-z0-9][a-z0-9._/:@-]+$/.test(image) || !Array.isArray(command) || !command.length ||
      !Number.isInteger(timeout) || timeout < 1 || timeout > 900) throw Error('Invalid adapter');
  const attempt = randomUUID();
  const name = 'rw-check-' + attempt;
  const args = ['run','--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL',
    '--security-opt=no-new-privileges','--name',name,'--user',process.getuid()+':'+process.getgid(),
    '--workdir','/app','--tmpfs','/tmp:rw,nosuid,nodev,size=128m'];
  for (const [source, target] of mounts) {
    if (!source.startsWith('/') || /[:,]/.test(source) || !/^\/(?:app|fixtures)(?:\/[\w.-]+)*$/.test(target) ||
        target.includes('..')) throw Error('Invalid adapter mount');
    args.push('--volume',source+':'+target+':ro');
  }
  for (const dir of writable) {
    if (!/^\/app(?:\/[\w.-]+)+$/.test(dir) || dir.includes('..')) throw Error('Invalid scratch folder');
    args.push('--tmpfs',dir+':rw,nosuid,nodev,size=64m,mode=1777');
  }
  for (const [key,value] of Object.entries(env)) {
    if (!/^[A-Z][A-Z_0-9]+$/.test(key) || typeof value !== 'string') throw Error('Use explicit fixture settings');
    args.push('--env',key+'='+value);
  }
  const dir = mkdtempSync(join(tmpdir(),'rw-private-'));
  const child = spawn('docker',[...args,'--volume',dir+':/bridge','--env','RW_ATTEMPT='+attempt,
    image,'timeout',String(timeout),...command],{stdio:['ignore','inherit','inherit']});
  const done = new Promise(resolve => {
    child.once('error',()=>resolve(-1));
    child.once('close',code=>resolve(code ?? -1));
  });
  const until = Date.now()+timeout*1000;
  let closed = false;
  const bridge = {
    attempt, done,
    send(key,payload) {
      if (closed || Date.now() >= until) throw Error('Attempt expired');
      const temp = join(dir,randomUUID());
      writeFileSync(temp,JSON.stringify(payload),{mode:0o600,flag:'wx'});
      linkSync(temp,file(dir,key)); // never replace an earlier action
    },
    async receive(key) {
      const path = file(dir,key);
      while (!closed && Date.now()<until) {
        let fd;
        try {
          fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
          const stat=fstatSync(fd);
          if (!stat.isFile() || stat.size>16*1024*1024) throw Error('Invalid fixture response');
          return JSON.parse(readFileSync(fd,'utf8'));
        } catch(e) {
          if (e.code!=='ENOENT' && !(e instanceof SyntaxError)) throw e;
        } finally { if (fd!==undefined) closeSync(fd); }
        if (child.exitCode!==null) break;
        await delay(80);
      }
      throw Error('No fixture response for '+key);
    },
  };
  try {
    const result = await run(bridge);
    if (await done !== 0) throw Error('Isolated adapter did not complete');
    return result;
  } finally {
    closed=true;
    try {
      if (child.exitCode===null && child.pid) {
        child.kill();
        await done;
        const docker=(...a)=>execFileSync('docker',a,{encoding:'utf8',timeout:15000}).trim();
        if (docker('ps','-aq','--filter','name=^/'+name+'$')) docker('rm','-f',name);
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  }
}
