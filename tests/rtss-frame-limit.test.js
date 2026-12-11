import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRtssExeName, writeRtssProfileFile } from '../src/main/rtss-frame-limit.ts';
import { toFrameLimitFps } from '../src/shared/frame-limit.ts';

test('converts FPS and frame intervals to the RTSS rate without treating invalid input as off', () => {
  assert.equal(toFrameLimitFps({ unit: 'fps', value: 59.94 }), 59.94);
  assert.equal(toFrameLimitFps({ unit: 'ms', value: 12.5 }), 80);
  assert.equal(toFrameLimitFps({ unit: 'off' }), 0);
  for (const value of [0, -1, 0.5, 1001, NaN, Infinity, '60']) {
    assert.equal(toFrameLimitFps({ unit: 'fps', value }), null);
  }
});

test('targets a game executable only, never an RTSS global profile or a renderer-supplied path', () => {
  assert.equal(getRtssExeName({ exe_name: 'Example Game.exe' }), 'Example Game.exe');
  assert.equal(getRtssExeName({ exe_path: 'D:\\Games\\Example.exe' }), 'Example.exe');
  for (const exe_name of ['Global', '..\\Example.exe', 'CON.exe', 'Example.exe:profile.exe']) {
    assert.equal(getRtssExeName({ exe_name }), undefined);
  }
});

test('writes a verified per-game RTSS profile while preserving global and unrelated settings', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-rtss-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profiles = path.join(dir, 'Profiles');
  fs.mkdirSync(profiles);
  const global = path.join(profiles, 'Global');
  const app = path.join(profiles, 'Example Game.exe.cfg');
  const globalSettings = '[Framerate]\r\nLimit=144\r\nLimitDenominator=1\r\n';
  fs.writeFileSync(global, globalSettings);

  assert.equal(await writeRtssProfileFile(dir, 'Example Game.exe', 59.94), 'written');
  const updated = fs.readFileSync(app, 'utf8');
  assert.match(updated, /^Limit=5994\r?$/im);
  assert.match(updated, /^LimitDenominator=100\r?$/im);
  fs.appendFileSync(app, '[OSD]\r\nEnableOSD=0\r\n');

  assert.equal(await writeRtssProfileFile(dir, 'Example Game.exe', 0), 'written');
  const disabled = fs.readFileSync(app, 'utf8');
  assert.match(disabled, /^Limit=0\r?$/im);
  assert.match(disabled, /^LimitDenominator=1\r?$/im);
  assert.match(disabled, /^LimitTime=0\r?$/im);
  assert.match(disabled, /\[OSD\]\r?\nEnableOSD=0/);
  assert.equal(fs.readFileSync(global, 'utf8'), globalSettings);
  assert.deepEqual(fs.readdirSync(profiles).sort(), ['Example Game.exe.cfg', 'Global']);
});
