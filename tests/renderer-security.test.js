import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getRendererEntryUrl, isRendererDocument, trustedRendererIpc } from '../src/main/renderer-security.ts';

test('packaged windows trust only the bundled document, including after reload', () => {
  const index = path.resolve('dist/index.html');
  const entry = getRendererEntryUrl(index, true, 'http://localhost:5173');
  assert.equal(entry, pathToFileURL(index).href);
  assert.ok(isRendererDocument(entry + '?theme=dark#library', entry));
  assert.ok(isRendererDocument(entry + '?mode=overlay', entry));
  if (process.platform === 'win32') {
    const toggledDrive = entry.replace(/^file:\/\/\/([a-zA-Z]):\//, (_m, drive) =>
      `file:///${drive === drive.toUpperCase() ? drive.toLowerCase() : drive.toUpperCase()}:/`
    );
    assert.ok(isRendererDocument(toggledDrive + '?mode=overlay', entry));
    assert.equal(isRendererDocument(toggledDrive.replace(/index\.html$/, '../other/index.html'), entry), false);
  }
  assert.equal(isRendererDocument(pathToFileURL(path.resolve('other/index.html')).href, entry), false);
  assert.equal(isRendererDocument('http://localhost:5173/', entry), false);
});

test('development can load only the configured loopback document', () => {
  const index = path.resolve('dist/index.html');
  const entry = getRendererEntryUrl(index, false, 'http://localhost:5173');
  assert.equal(entry, 'http://localhost:5173/');
  assert.ok(isRendererDocument(entry + '#settings', entry));
  assert.equal(isRendererDocument(entry + 'other.html', entry), false);
  assert.equal(isRendererDocument('http://localhost:5174/', entry), false);
  assert.equal(getRendererEntryUrl(index, false, 'https://example.org'), pathToFileURL(index).href);
});

test('privileged IPC invokes handlers only for the current main frame and document', () => {
  const url = 'http://localhost:5173/';
  const mainFrame = { url };
  const sender = { mainFrame, isDestroyed: () => false };
  let invoke;
  let calls = 0;
  const ipc = trustedRendererIpc({ handle: (_channel, fn) => { invoke = fn; } }, () => sender, url);
  ipc.handle('status', (_event, value) => { calls++; return value; });
  assert.equal(invoke({ sender, senderFrame: mainFrame }, 42), 42);
  for (const event of [
    { sender, senderFrame: { url } },
    { sender: {}, senderFrame: mainFrame },
    { sender, senderFrame: null },
  ]) {
    assert.throws(() => invoke(event), /Untrusted renderer/);
  }
  mainFrame.url = 'about:blank';
  assert.throws(() => invoke({ sender, senderFrame: mainFrame }), /Untrusted renderer/);
  assert.equal(calls, 1);
});
