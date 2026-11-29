<p align="center"><img src="docs/icon.png" width="128" alt="Light Kick TV icon"></p>

<h1 align="center">Light Kick TV</h1>

<p align="center">
  A lightweight, unofficial <a href="https://kick.com">Kick</a> client for Samsung Tizen TVs.<br>
  Live streams, <b>past broadcasts (VODs)</b> and live chat, built to stay smooth on slow TV hardware.
</p>

---

## Why this exists

On some Samsung TVs, apps that play Kick through Samsung's native player (AVPlay) fail with
`PLAYER_ERROR_CONNECTION_FAILED`, even though kick.com plays fine in the TV's own browser.
Light Kick TV plays streams **the way the browser does** (hls.js + HTML5 video), so it works on
those TVs. It also adds the thing the other TV apps were missing: **past broadcasts**.

## Features

- **Live streams** with a **filter**: one or more stream languages (or all), sorted by Recommended or
  Most viewers. Changes apply only when you press Apply, so browsing the options costs nothing.
- **Search** channels and **games** using Kick's own search, with your **recent searches** under the
  search box
- **Games & categories**: browse every category, most watched first, and open one to see its live
  streams (most viewers first, in the languages chosen in the home filter)
- **Channel page** with the live stream, the full list of **past broadcasts**, the channel's
  most viewed **clips** and an About section (description, verified mark, accounts elsewhere)
- **Know when a stream starts**: an offline channel's page checks every 15 s while it's open; when
  the stream starts, "Watch live" appears and a message says so (nothing plays by itself)
- **Rewind live streams**: press ← while watching live to go back into the running stream's
  recording; seek and pause as in a past broadcast, seek to the end to return to live. Chat closes
  while rewinding and comes back with live.
- **Seeking that respects the TV**: pressing ← / → pauses the video and shows the target frame
  (landing where one of the broadcast's pieces starts, so it shows sooner); press OK to continue
  from there (see [Performance](#performance))
- **Playback speed** for past broadcasts (0.75x to 2x), next to the quality menu
- **Resume** past broadcasts where you left off, with a progress bar on each card
- **Quality menu** (Automatic / 1080p60 / 720p60 / …). Automatic starts at the best quality and steps
  down only if the network can't keep up. Your choice is remembered.
- **Live chat** (read-only) with Kick emotes, toggled with ↓; opens with the last ~25 messages
- **Follow channels** without a Kick account. The Following button in the top bar shows how many
  of them are live, and the home screen tells you when one of them goes live.
- **Recently watched** channels
- **Profiles** (up to 5; the first is created on first start, chosen after the splash when there are more): each has its own follows, recently watched,
  Continue watching, resume points, searches, filter and interface language; 10 pictures to choose
  from and an optional 4-digit PIN
- **Following** screen: every followed channel, live ones first, the others with when they were
  last live
- **Settings** (profile picture in the top bar): edit or switch the profile, ask for a profile at
  start or not, play the next broadcast automatically or not, the interface language, the app version
- **Update notice**: once a day the app checks GitHub for a newer release and tells you once when
  there is one (install it with Apps2Samsung as before)
- **What's new**: after an update, a short list of what changed, in your language (again any time
  from Settings › About). Full history in [CHANGELOG.md](CHANGELOG.md).
- Interface in **10 languages**: English, Türkçe, Español, العربية, Português, Deutsch, Français,
  Русский, Polski, Italiano. The app starts in the TV's menu language when it's one of these,
  otherwise in English. Numbers and dates follow the chosen language.

## Install on your TV

You need a Samsung TV running Tizen 4.0 or newer (2018+), and a computer or Android phone on the same
network.

1. **Enable Developer Mode on the TV**
   1. Open **Apps** on the TV.
   2. Type `1` `2` `3` `4` `5` with the remote (smart remotes: open the number pad with the `123` button).
   3. Switch **Developer Mode** on and enter your computer's local IP address as **Host PC IP**.
   4. Restart the TV fully: hold the power button until the Samsung logo appears.
2. **Download** `LightKickTV.wgt` from the [latest release](../../releases/latest).
3. **Install with [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung)**
   1. Open Apps2Samsung and choose **Custom WGT File**.
   2. Select `LightKickTV.wgt` and your TV.
   3. Click **Install**. Sign in to a Samsung account if asked; Apps2Samsung uses it to create a
      certificate for your TV and signs the package. No Tizen Studio needed.

Light Kick TV then appears in the TV's **Apps** list. To update, install the new `.wgt` the same way;
your followed channels, resume points and settings are kept.

## Remote control

| Where | Button | Action |
|---|---|---|
| Menus | Arrows / OK | Move / select |
| Menus | Back | Previous screen (press twice on the home screen to exit) |
| Player | ↑ | Quality menu |
| Player (live) | ↓ | Show / hide chat |
| Player (live) | ← / ⏪ | Rewind: opens the stream's recording 10 s back, paused; seek on from there |
| Player (rewinding) | → to the end | Back to live (also happens automatically when you catch up) |
| Player (past broadcast) | ← → / ⏪ ⏩ | Pause and seek: 10 s steps, growing to 30 s, 1 min and 3 min while held. The frame appears 1 s after you let go. |
| Player (past broadcast) | OK / ⏯ | Play / pause |
| Player | Back / ⏹ | Leave the player |

While the on-screen info is hidden, the first press of ↑, ← or → only shows it, so a stray press
never seeks or opens a menu. The dedicated ⏪ ⏩ ⏯ buttons and OK always act immediately.

## Performance

TV web engines are far weaker than a desktop browser, so the player is deliberately frugal:

- **Nothing downloads while paused.** Pausing stops loading completely.
- **Frame-only seeking.** Seeking pauses playback and, once you stop pressing, fetches only the
  single segment that contains the target frame. In a side-by-side test (one big jump plus two
  corrections) this used **36 % less data and decoded 63 % fewer frames** than seeking while playing.
- **Small buffers**: about 30 s ahead for past broadcasts and 15 s for live streams.
- **No quality ramp-up.** Automatic starts at the top quality instead of starting low and
  re-downloading the same segments in higher quality.
- **Light overlays**: no gradients, shadows or animations drawn on top of the video. The on-screen
  info is removed from the page (not just hidden) while it's off.
- **Batched chat**: messages are added twice a second and capped at 50.
- **Bounded lists** and small thumbnails, so long browsing sessions don't fill the TV's memory.
- **Fast startup**: the video library (hls.js, its 380 KB light build without subtitles, alternate
  audio or DRM) isn't loaded at launch. It loads in the background once a channel page is drawn,
  so it's ready by the time you press play.
- **Lazy thumbnails**: images load only when a card gets within about one screen of view
  (16 instead of 24 on the first home screen; the rest as you scroll).
- **Channel cache**: re-opening a channel within 2 minutes is instant and makes no network
  requests. Starting a live stream always fetches a fresh stream link.
- **Cheap navigation**: each arrow press reads every item's position once.
- **Memory while watching**: after 2 minutes in the player, the screens behind it let go of their
  images. The home list, outdated by then, is reloaded fresh when you return; a short look keeps
  everything as it was.
- **Faster past broadcasts**: the video server connection is opened at start-up, a focused card's
  playlists are fetched ahead, and on Automatic the first 10 s piece matches the last measured
  connection speed (1080p60 on a fast line, otherwise 720p60 then up).
- **Closer to live**: live plays 6-10 s behind the live edge (not the 18 s Kick's playlists would give), moving back after a stall and closer again when the connection is steady.
- **Faster live start**: the channel page connects ahead to all three servers a live stream uses; the stream's main playlist is fetched when a live channel page opens and a
  fresh stream link is reused, so "Watch live" waits for fewer requests (about 1.2 s down to
  0.7-0.9 s to the first picture in testing).
- **Faster start**: a splash (Kick's K and LIGHT) shows while the app connects and stays until the
  stream list is ready. If it fails or takes more than 10 s, the error appears on the splash and OK
  retries. Connections to Kick's servers are opened as the page starts loading, before any script
  runs, so the first list and thumbnails don't wait for connection setup. The home screen always
  shows fresh data.
- **Nothing runs in the background**: when you switch to another app or the TV menu, video,
  downloads, chat and timers stop. A live stream rejoins at the live edge when you come back.

## Privacy

- No Kick account, no sign-in, no server of our own, no analytics.
- Everything the app remembers (followed channels, recently watched, resume points, settings) is
  stored **only on your TV**.
- The app talks only to Kick's public endpoints (`kick.com`, `web.kick.com`), Kick's video and image
  CDNs (`*.live-video.net`, `stream.kick.com`, `clips.kick.com`, `images.kick.com`, `files.kick.com`) and Kick's public
  chat feed on Pusher (read-only). Once a day it also asks GitHub's public API
  (`api.github.com`) for the newest release of this app; nothing about you is sent.

## Development

Requirements: [Node.js](https://nodejs.org) 18+ for the dev server and Python 3 for packaging.
There are no npm dependencies and no build step; the app is plain ES5 JavaScript so it runs on older
Tizen versions.

```sh
node dev/server.js        # open http://localhost:8099
```

In the browser, the arrow keys, Enter and Esc (Back) behave like the remote. A desktop browser blocks
Kick's API with CORS, so the dev server relays requests through a small local proxy. The TV doesn't
need it: Tizen apps connect directly.

To test start-up errors, open `http://localhost:8099/?simulate=offline` (Kick requests fail) or
`?simulate=slow` (responses arrive after 12 s). This only works on the dev server.

```sh
python scripts/build.py   # creates dist/LightKickTV.wgt (unsigned) and its .sha256
```

### Project layout

```
app/                 The TV app (packaged into the .wgt)
  config.xml         Tizen manifest
  index.html         All screens
  css/style.css      1920x1080 TV layout
  js/api.js          Kick endpoints
  js/app.js          Screens: home, search, channel, settings
  js/player.js       hls.js player: quality, seeking, resume
  js/chat.js         Read-only live chat
  js/nav.js          Remote-control (spatial) navigation
  js/store.js        Local storage: follows, recents, resume points
  js/i18n.js         Interface texts in 10 languages
  lib/hls.light.min.js  hls.js 1.7.3, light build (no subtitles, alternate audio or DRM)
dev/server.js        Local dev server and proxy
scripts/build.py     .wgt packager
```

### Releasing

Bump `version` in `app/config.xml`, add the version's section to [CHANGELOG.md](CHANGELOG.md) (the
release notes on GitHub come from it) and its in-app "What's new" list to `app/js/whatsnew.js`,
commit, then push a matching tag:

```sh
git tag v1.0.1 && git push origin v1.0.1
```

A GitHub Actions workflow builds `LightKickTV.wgt` and attaches it to a new release.

## Known limitations

- Built for a 2022 Samsung S95B (Tizen 6.5). Other Tizen 4.0+ TVs should work but are untested;
  reports are welcome.
- Kick's public endpoints are undocumented and may change without notice.
- Chat is read-only, and following is local to each TV (it doesn't sync with your Kick account).

## Credits

- [hls.js](https://github.com/video-dev/hls.js) (Apache 2.0) plays the streams.
- [corekill/kick-tv-tizen](https://github.com/corekill/kick-tv-tizen) (MIT) was the reference for
  Kick's chat connection and endpoints.
- [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) makes installing on a TV painless.

## Disclaimer

Light Kick TV is an independent, unofficial project. It is not affiliated with, endorsed by or
sponsored by Kick or Samsung. "Kick" and the Kick logo are trademarks of their respective owner and
are used only to identify the service this app connects to.

## License

[MIT](LICENSE) © 2026 Mahmut Işık
