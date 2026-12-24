import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoticeMonitor } from '../src/main/admin-notice-monitor.ts';

function fixture(t) {
  const seen = new Map();
  const state = { notice: { id: 'one' }, foreground: false, paused: false, enabled: true,
    clicks: [], shown: [], opens: 0, closes: 0 };
  const host = {
    fetch: async () => ({ notice: state.notice }),
    account: () => 'test', paused: () => state.paused,
    foreground: () => state.foreground, enabled: () => state.enabled,
    last: key => seen.get(key), remember: (key,id) => seen.set(key,id),
    deliver: notice => state.shown.push(notice?.id),
    reveal: () => state.opens++,
    toast: (_,click) => { state.clicks.push(click); return () => state.closes++; },
  };
  const monitor = createNoticeMonitor(host);
  t.after(() => monitor.stop());
  return { state, host, monitor };
}

test('tray notification opens the app, is deduplicated across restarts and dismissed on removal', async t => {
  const { state, host, monitor } = fixture(t);
  await monitor.refresh();
  await monitor.refresh();
  assert.equal(state.clicks.length, 1);
  state.clicks[0]();
  assert.equal(state.opens, 1);
  await new Promise(resolve => setImmediate(resolve));
  state.notice = null;
  await monitor.refresh();
  assert.equal(state.closes, 1);
  assert.equal(state.shown.at(-1), undefined);
  state.clicks[0]();
  assert.equal(state.opens, 1);
  monitor.stop();
  state.notice = { id: 'one' };
  const second = createNoticeMonitor(host);
  await second.refresh();
  second.stop();
  assert.equal(state.clicks.length, 1);
});

test('no Windows toast while gaming, focused, disabled or expired', async t => {
  const { state, monitor } = fixture(t);
  state.paused = true;
  await monitor.refresh();
  assert.equal(state.shown.length, 0);
  state.paused = false;
  state.foreground = true;
  await monitor.refresh();
  state.foreground = false;
  await monitor.refresh();
  state.enabled = false;
  state.notice = { id: 'two' };
  await monitor.refresh();
  state.enabled = true;
  state.notice = { id: 'three', expiresAt: 1 };
  await monitor.refresh();
  assert.equal(state.clicks.length, 0);
  assert.deepEqual(state.shown, ['one','one','two',undefined]);
  state.notice = { id: 'four' };
  await monitor.refresh();
  assert.equal(state.clicks.length, 1);
});
