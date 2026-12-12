# Tizen 4 playback compatibility

## Device validation

Tested on a Samsung UN50NU7100, reporting Tizen 4.0 through SDB.
Actual user agent:

```
Mozilla/5.0 (SMART-TV; LINUX; Tizen 4.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 TV Safari/537.36
```

Reducing resolution to 480p, disabling workers and playback-rate catch-up, reducing
buffers and initially disabling chat did **not** fix the process termination with
hls.js 1.7.3. Remote debugging captured MANIFEST_PARSED, MEDIA_ATTACHED,
LEVEL_LOADED and LEVEL_UPDATED, then the debugging socket disconnected and the TV
returned to Smart Hub. No JavaScript exception or HLS error was captured, and no
FRAG_LOADING event was captured in the detailed reproduction. This narrows the
failure but does not establish the native crash instruction or an OOM diagnosis.

Replacing only the HLS library in the remote session with 1.4.14, retaining the
conservative profile, allowed segment loading, buffer appends and playback.
The video element reported 852x480, paused=false, readyState=3, advancing
currentTime and no media error. Subsequent remote manual quality switches also
played at 1280x720 and 1920x1080 with paused=false, readyState=4 and no media error.
The temporary 480p restriction was therefore removed. A non-fatal HLS
`bufferStalledError` occurred during the switch to 720p; playback subsequently
resumed. No media error here means `HTMLMediaElement.error` was null in the
snapshots, not that HLS emitted no warnings. These are short playback checks,
not exhaustive VOD/rewind or long-duration stability tests.

See `tizen4-playback-log.txt` for timestamped excerpts and `tizen4-dev-report.md`
for a ready-to-send upstream report.

## Implementation

`player.js` selects `lib/hls.legacy.light.min.js` (pinned 1.4.14) only for the
legacy Samsung profile. Other devices retain `lib/hls.light.min.js` (1.7.3).
The UA check uses the Tizen version because the real TV does not include a Chrome
version in its UA. Old SMART-TV UAs with Chrome <=56 are also recognized.

The legacy profile retains conservative settings: Auto starts at/caps at a rendition
up to 720p (or lowest advertised bitrate if none exists), no worker, no progressive
loading, no fragment prefetch, playback rate 1, small buffers, immediate release of
browsing images and a separate chat preference initially off. The full quality menu
is available, including manual 1080p, and a separate legacy quality preference is
saved. The Auto cap is not a restriction on manual quality. Streams without a
rendition at or below 720p cannot be forced to that resolution by the client.

Vendored legacy library and MIT license:

- https://cdn.jsdelivr.net/npm/hls.js@1.4.14/dist/hls.light.min.js
- https://cdn.jsdelivr.net/npm/hls.js@1.4.14/LICENSE

Run `node scripts/test-legacy-player.js` and `python scripts/build.py`.
Install the rebuilt `dist/LightKickTV.wgt` through Apps2Samsung for signing.
Remote runtime injection is temporary and does not update the installed widget.
