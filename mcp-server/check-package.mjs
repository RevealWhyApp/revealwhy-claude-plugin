// Exercise the actual npm payload. Source-tree smoke tests can see omitted modules.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(process.cwd(), '.pack-check-'));
const client = new Client({ name: 'package-check', version: '1' }, { capabilities: {} });
try {
  const [pkg] = JSON.parse(execFileSync('npm', ['pack','--json','--ignore-scripts','--pack-destination',dir], {encoding:'utf8'}));
  execFileSync('tar', ['-xzf',join(dir,pkg.filename),'-C',dir]);
  await client.connect(new StdioClientTransport({
    command:process.execPath, args:[join(dir,'package/dist/index.js')], cwd:dir, env:{HOME:dir}
  }));
  assert.equal(client.getServerVersion()?.version,pkg.version);
  const {tools}=await client.listTools();
  for (const name of ['sign_in_status','audit_agent_journey','walk_journey','review_journey']) {
    assert.ok(tools.some(t=>t.name===name),name);
  }
  assert.ok(tools.find(t=>t.name==='review_journey').inputSchema.properties.check);
  console.log('Verified npm payload',pkg.version,tools.length,'tools');
} finally {
  await client.close();
  rmSync(dir,{recursive:true,force:true});
}
