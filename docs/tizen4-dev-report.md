# Samsung NU7100 / Tizen 4: immediate app exit with hls.js 1.7.3; 1.4.14 plays up to 1080p

## Device / symptom

- Samsung UN50NU7100 (2018), Tizen 4.0, ARMv7 (confirmed through SDB).
- Light Kick TV 1.3.1, bundled hls.js 1.7.3.
- Opening a live stream displays the loading overlay, then returns to Samsung Smart Hub before the first video frame.
- This is an app/process exit, not just a black video or a handled HLS network error.

Actual user agent (no Chrome version is exposed):

```
Mozilla/5.0 (SMART-TV; LINUX; Tizen 4.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 TV Safari/537.36
```

## What was tested

1. Kept hls.js 1.7.3 but forced a <=480p rendition, disabled the worker, progressive loading, fragment prefetch and playback-rate catch-up, reduced buffers, disabled chat initially and released background thumbnails immediately. **The app still exited.**
2. Captured events through the TV's remote Web Inspector. The detailed reproduction reached:
   `MANIFEST_PARSED -> LEVEL_SWITCHING -> LEVEL_LOADING -> MEDIA_ATTACHED -> LEVEL_LOADED -> LEVEL_UPDATED`, then the debugger connection closed abnormally (WebSocket code 1006).
3. No JavaScript exception, HLS error or `FRAG_LOADING` event was captured before the exit in that detailed reproduction.
4. Relaunched the app, replaced only `window.Hls` with the official **hls.js 1.4.14 light build** before starting playback, leaving the conservative player settings unchanged. Playback succeeded.
5. Using that working instance, manually switched to **720p** and then **1080p**. Both played. Video element snapshots:

```text
2026-12-12T11:42:58.861Z  hls=1.4.14  852x480    paused=false  readyState=3  currentTime=42.126   error=null
2026-12-12T11:48:31.848Z  hls=1.4.14  1280x720   paused=false  readyState=4  currentTime=263.468  error=null
2026-12-12T11:49:06.060Z  hls=1.4.14  1920x1080  paused=false  readyState=4  currentTime=296.444  error=null
```

Timestamps are from the diagnostic PC's clock. A non-fatal `bufferStalledError` was captured during the switch to 720p; the later snapshot confirms playback resumed. `error=null` in the snapshots refers to `HTMLMediaElement.error`, not an assertion that HLS emitted no warnings. These are short playback/quality-switch checks, not a long-term stability or full VOD/rewind test suite.

## Why the earlier workaround did not fix it

The failure still occurred with 1.7.3 at low resolution, without a worker or chat, and with small buffers. Reducing quality alone was therefore insufficient. Changing the HLS library to 1.4.14 made playback work, including at 1080p, which points to a compatibility regression in the newer library's interaction with this TV's old media implementation rather than a blanket inability to decode HD video.

**The exact native cause is not proven.** `LEVEL_UPDATED` is the last captured event, not a native stack trace. We cannot claim a specific MediaSource API, an out-of-memory kill, or a decoder defect as the root cause. The TV reports `log_enable:disabled` and `intershell_support:disabled`; system crash logs were not available. A version bisect / native crash trace would be needed to identify the precise regression.

## Implemented compatibility workaround

- Vendor the official `hls.js@1.4.14/dist/hls.light.min.js` with its MIT license as a separate legacy library.
- Select it for Tizen <=4 / old Samsung TV user agents. Keep 1.7.3 on newer TVs and desktop.
- Do not rely only on `Hls.isSupported()`: it returns true on the affected TV, but startup still terminates the app.
- Retain the conservative buffer/worker settings initially. Auto now starts at/caps at 720p; the full manual quality menu, including 1080p, is available. The initial 480p diagnostic restriction is removed.
- Keep the legacy library locally packaged, not downloaded from a CDN at runtime.

Relevant changes: `app/js/player.js`, `app/js/app.js`, `app/lib/hls.legacy.light.min.js` and `app/lib/hls.legacy.LICENSE`. Regression checks: `node scripts/test-legacy-player.js`.

Attached log: `tizen4-playback-log.txt` (selected remote-debug events and evaluation results; repetitive segment/buffer events omitted). The downgrade is a device-specific workaround, not a recommendation to downgrade every device or proof that all intermediate HLS versions fail.
