/* Run with: node scripts/test-legacy-player.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('app/js/player.js', 'utf8').replace(
  'return { legacyTV: legacyTV,',
  'return { testPick: pickStartLevel, testChat: chatEnabled, testLoad: function () { opts = {kind: "vod"}; video = {}; loadNow("https://example.com/test.m3u8", 0); }, testBuffers: function () { setFrameBuffer(true); setFrameBuffer(false); }, legacyTV: legacyTV,'
);
function run(ua, legacyQuality) {
  let config, scriptPath;
  function Hls(c) { config = c; this.config = c; }
  Hls.isSupported = () => true;
  Hls.Events = {};
  Hls.DefaultConfig = {loader: function () {}};
  Hls.prototype.on = Hls.prototype.loadSource = Hls.prototype.attachMedia = function () {};
  const context = {
    navigator: {userAgent: ua}, Nav: {KEY: {}},
    Store: {get: (key, fallback) => key === 'kickizle.quality' ? 1080 :
      key === 'kickizle.quality.legacy' && legacyQuality !== undefined ? legacyQuality : fallback},
    window: {Hls}, Hls, Api: {DEV: false},
    document: {
      addEventListener: function () {},
      createElement: () => ({}),
      head: {appendChild: script => { scriptPath = script.src; }}
    }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return {
    player: context.Player, config: () => config,
    preloadPath: () => { delete context.window.Hls; context.Player.preload(); return scriptPath; }
  };
}
const levels = [{height: 360, bitrate: 500000}, {height: 480, bitrate: 1000000}, {height: 720, bitrate: 2500000}, {height: 1080, bitrate: 6000000}];
for (const ua of ['Mozilla/5.0 (SMART-TV; LINUX; Tizen 4.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 TV Safari/537.36', 'Mozilla/5.0 (SMART-TV; Linux; Tizen 4.0) Chrome/56.0', 'SMART-TV Chrome/56.0']) {
  const t = run(ua);
  assert.strictEqual(t.player.legacyTV, true);
  assert.strictEqual(t.player.testChat(), false);
  assert.strictEqual(t.player.testPick(levels, false).i, 2);
  assert.strictEqual(t.player.testPick(levels, false).fixed, false);
  const manual = run(ua, 1080).player.testPick(levels, false);
  assert.strictEqual(manual.i, 3);
  assert.strictEqual(manual.fixed, true);
  assert.strictEqual(run(ua, 480).player.testPick(levels, true).i, 1);
  assert.strictEqual(run(ua, 2160).player.testPick(levels, false).i, 2);
  assert.strictEqual(t.player.testPick([{height: 720, bitrate: 2000000}, {height: 1080, bitrate: 6000000}], true).i, 0);
  t.player.testLoad();
  const c = t.config();
  assert.strictEqual(c.enableWorker, false);
  assert.strictEqual(c.startFragPrefetch, false);
  assert.strictEqual(c.maxLiveSyncPlaybackRate, 1);
  assert.strictEqual(c.backBufferLength, 0);
  assert.strictEqual(c.maxBufferSize, 8000000);
  t.player.testBuffers();
  assert.strictEqual(c.maxBufferLength, 10);
  assert.strictEqual(c.maxMaxBufferLength, 15);
  assert.strictEqual(t.preloadPath(), 'lib/hls.legacy.light.min.js');
}
for (const ua of ['Mozilla/5.0 Chrome/130.0', 'SMART-TV Tizen 6.0 Chrome/76.0']) {
  const t = run(ua);
  assert.strictEqual(t.player.legacyTV, false);
  assert.strictEqual(t.player.testChat(), true);
  assert.strictEqual(t.player.testPick(levels, false).i, 3);
  t.player.testLoad();
  assert.strictEqual(t.config().enableWorker, true);
  assert.strictEqual(t.config().maxBufferSize, 40000000);
  assert.strictEqual(t.preloadPath(), 'lib/hls.light.min.js');
}
assert.strictEqual(require('../app/lib/hls.legacy.light.min.js').version, '1.4.14');
assert.strictEqual(require('../app/lib/hls.light.min.js').version, '1.7.3');
console.log('Legacy player profile and library selection tests passed');
