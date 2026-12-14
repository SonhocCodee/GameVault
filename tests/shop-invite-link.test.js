import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../status-worker/index.js';
import { inviteFromArgs } from '../src/main/invite-link.ts';

const visit = path => worker.fetch(new Request('https://gametracking.id.vn' + path), {});

test('invite landing offers the Windows download and a desktop link carrying the same code', async () => {
  const response = await visit('/invite/gv-abc123de/');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  const html = await response.text();
  assert.match(html, /href="\/downloads\/latest"/);
  assert.match(html, /200 xu/);
  assert.match(html, /400 xu/);
  assert.match(html, /<code>GV-ABC123DE<\/code>/);
  const [, url] = html.match(/href="(gamevault:[^"]+)"/);
  assert.equal(inviteFromArgs(['GameVault.exe', '--', url]), 'GV-ABC123DE');
  assert.equal(inviteFromArgs([url.toLowerCase()]), 'GV-ABC123DE');
});

test('malformed or nested invite paths cannot reach the desktop or be embedded in a page', async () => {
  for (const code of ['GV-ABC', 'GV-123456789', 'GV-ABC123DE/more', '%22%3E', 'GV-ABC123D!']) {
    assert.equal((await visit('/invite/' + code)).status, 404);
    assert.equal(inviteFromArgs(['gamevault://invite/' + code]), null);
  }
  for (const prefix of ['https://invite/', 'gamevault://other/', 'gamevault://foo@invite/']) {
    assert.equal(inviteFromArgs([prefix + 'GV-ABC123DE']), null);
  }
  assert.equal(inviteFromArgs(['--hidden']), null);
});
