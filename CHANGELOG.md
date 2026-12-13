# Changelog

Install or update with [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) → **Custom WGT
File** → `LightKickTV.wgt` from the release. Followed channels, resume points and settings are kept.

<!-- Each release's notes on GitHub are taken from its section below (scripts/release_notes.py). -->

## v1.3.2

- **Older Samsung TVs (Tizen 4, 2018) no longer close when a stream starts**: on a UN50NU7100 the
  app quit without an error as soon as playback began with hls.js 1.7.3. On Tizen 4 TVs only, the
  app now uses hls.js 1.4.14 (the official build, bundled) with lighter settings: Auto quality up
  to 720p (1080p can still be chosen), smaller buffers, no speed menu and no live catch-up, chat
  off at first (it can be turned on), and the home screen's pictures let go when playback starts.
  Newer TVs are unchanged. Contributed by tomas-barros1, who found and tested it on the TV (#2,
  fixes #1).
- **No more stutters after seeking several times**: while seeking, the starting spot's video is
  kept (so Back returns there at once), but every spot passed on the way was kept in memory too,
  and a few more seconds after OK. After 5-10 seeks at 1080p that was over 100 MB, more than the
  TV's video buffer holds, and playback then stuttered while the TV made room. Now only the
  starting spot and the current one are kept while seeking, and only the video around the playing
  spot once playback continues (about 50 s, as in normal playback).

## v1.3.1

- **Past broadcasts are back**: Kick stopped sending the video address in its list of a channel's
  past broadcasts, so none were shown. The app now reads Kick's new list (web.kick.com) and asks
  for a broadcast's address when it is focused or opened (one small request, usually done before
  OK). Resume points, "Watched" marks and view counts saved before keep working (the broadcasts are
  matched with Kick's older list), and each past broadcast now shows its own preview picture.
  Up next, rewinding a live stream and the Following screen's "last live" use the new list too.

## v1.3.0

- **Playback speed for past broadcasts**: ↑ in the player opens the quality menu with a second
  column, Speed (0.75x, 1x, 1.25x, 1.5x, 2x; ← → between the columns). The chosen speed shows next
  to the quality and stays for the next past broadcasts until changed or the app is closed. Live
  always plays at normal speed.
- **About on the channel page**: the channel's description, a verified mark and its accounts
  elsewhere (Instagram, X, YouTube, TikTok, Discord, Facebook) as text, from data the page already
  loads.
- **"Went live" notice**: on the home screen, when a followed channel that was offline at the
  previous check is live now, a notice shows for 8 seconds. OK watches it (several at once: OK
  opens Following), Back or an arrow key closes it. It uses the live count's own checks (at most
  every 5 minutes), so no extra requests.
- **Faster start**: the splash needs 0.6 s at least instead of 1 s and fades in 0.3 s instead of
  0.5 s; the live list is asked for first thing, before anything else is set up (on the TV the
  set-up, registering the remote's keys included, held the request back by up to 2.5 s; it now
  runs while Kick answers); the player, chat and "What's new" files load after that request has
  gone out; and the package's scripts come without comments and
  indentation (280 KB -> 227 KB, lines kept, names unchanged).
- **Start-up error only after 25 s**: some TVs need about 10 s to reach Kick the first time after
  the app opens (slow name lookup); the "couldn't load" message on the splash came at 10 s and
  could appear just before the list arrived. (Without a connection it still shows at once.)
- **Fixes**: the red live dot on recently watched channels was cut off at the edge of the picture,
  and when the app opened straight into a profile (one profile, or "Ask for a profile at start"
  off) the dots only appeared after opening a channel and coming back. With long channel names,
  the last recently watched channels ran off the screen; the row now slides sideways with the focus.
  The "What's new" window shows only the newest version when two don't fit the screen.
- **Seeking lands on piece starts, so the picture comes sooner**: Kick cuts a past broadcast into
  files of about 10-12 s. A seek used to land anywhere inside one, and its picture could only show
  once everything before that spot in the file had arrived. Now seeks go to where a piece starts
  (the first press lines up with the next start that way, e.g. 3:25 -> 3:30, the next ones go piece
  to piece; the real starts are read from the broadcast's piece list, as their lengths vary). The
  picture is at the very start of the file and shows as soon as the first bytes arrive: in tests
  0.5-1.1 s sooner (35-43 %), and playing on has the whole piece ahead.
- **No more replay after a seek or a pause**: pressing OK on a past broadcast's still frame (after a
  seek, or a pause while it was still loading) could play a moment, jump back and play the same
  part again. The player cut the piece being downloaded short and, on OK, started loading again at
  the playing point, which fetched that piece once more (from its start, or in another quality)
  and wrote it over the picture being shown. Now a pause only stops new pieces (the one on its way
  finishes) and OK just carries on, so nothing is fetched twice. Seeking elsewhere still drops the
  old spot's download at once, so seeking is as quick as before.
- **Faster screens**:
  - A channel page opens complete at once after resting on its card for a moment: the warm-up now
    loads its past broadcasts too (also for channel cards, recently watched and Following), and
    opening it while that warm-up is still loading waits for it instead of asking Kick again.
  - Games & categories: the first page is kept on the TV, so the screen fills at once even right
    after start; a fresh copy is fetched quietly a few seconds after start. Switching profiles
    draws it again with that profile's 18+ setting.
  - Followed channels are checked 10 at a time instead of 4 (12 channels: 0.5 s instead of
    0.75-1.2 s); this speeds up the Following screen, its live count and the live dots.
  - Home thumbnails get their connection prepared at start (images use their own connection).
- **Rewind from live opens with one piece**: when the recording's real length differed from the
  estimate, it fetched the estimated spot's piece first and then the right one; now it loads only
  the right one, so the still frame comes sooner.

## v1.2.0

- **Profiles**: after the splash, "Who's watching?" lets you pick a profile (up to 5). Each profile
  has its own followed channels, recently watched channels, Continue watching, resume points,
  Watched/New labels, recent searches and stream filter. Add, rename, change the picture (10 to
  choose from) or delete profiles there ("Manage profiles"); deleting asks first.
- **First start**: a new install starts on "Create your profile" (name, picture, optional PIN).
  After an update, the same screen says profiles have arrived and the followed channels, history
  and Continue watching kept so far move into the profile created there. With one profile, later
  starts open it straight away.
- **Followed screen**: "Following" in the top bar lists every followed channel, the live ones first
  (most watched first), then the others with when they were last live. The followed-live row on
  the home screen is gone.
- **Profile picture in the top bar**: it replaces the gear and still opens Settings, which now has
  "Edit profile" and "Switch profile".
- **Unfollow from the Following screen**: "Edit" marks every card "Unfollow"; OK removes it. The
  followed list in Settings is gone (it lives on the Following screen now).
- **"Last live" in minutes and hours** for the past day ("3 h ago"), then "Yesterday", "3 days ago".
- **Interface language per profile**: each profile keeps the language chosen in its Settings; a new
  profile starts with the current one.
- **Clock**: in the top bar, and in the player (top right) with, live, how long the stream has been
  on ("Live for 2h 15m"). With chat open, the player's info stops at the chat instead of running
  under it.
- **Up next**: when a past broadcast ends, the channel's next broadcast (the one that started after
  it) begins after a 10-second countdown; OK starts it now, Back cancels. If there is no newer one
  (or the next is still live), the player closes as before.
- **18+ filter**: "Hide 18+ streams" in the stream filter (off by default, per profile) removes
  streams and categories Kick marks as mature from the home list, categories, category pages and
  game results. Mature streams that are shown carry an "18+" badge.
  A channel page shows the badge too when its live stream is marked mature.
- **Profile PIN** (optional): a 4-digit PIN asked before entering, editing or deleting a profile,
  typed with the remote's number keys or an on-screen pad. A profile without a PIN opens as before.
  A wrong PIN says how many tries are left; after 5 it waits 1 minute, then 5, then 15 for every
  further 5 (restarting the app doesn't reset it, the right PIN does). A new PIN that doesn't match
  its second entry starts again from the first.
  Coming back to the app after 5+ minutes away (a Samsung TV turned off usually only suspends it)
  on a profile with a PIN stops playback and asks the PIN again. The PIN is kept on the TV only, as
  a light lock for a shared TV.
- **Preferences** in Settings: "Ask for a profile at start" (on by default; when off, the app opens
  the last profile, still asking its PIN if it has one) and "Play the next broadcast automatically"
  (per profile, on by default). With a single profile without a PIN, the app opens straight to it.
  Switching to a profile with the same stream filter keeps the home list just loaded.
- **Live count on Following**: the top-bar button shows how many followed channels are live,
  checked on the home screen at most every 5 minutes.
- **Fixes** (from a full review of the changes since 1.0.8):
  - Back could show the wrong channel or category after reaching the same kind of page again
    through the top bar, and the logo could stop short of the home screen after a lot of hopping
    between Search and Categories. Each screen is now in the history only once.
  - Arrow keys pressed while a category page was still loading could leave the focus on the top
    bar; they now wait, and the first card is focused when the streams arrive.
  - A recording that is still running, opened from Continue watching, no longer uses a cached
    playlist, so rewinding into it isn't shorter than the real recording.
  - If the remembered chat server settings stop working, chat fetches fresh ones after the second
    failed attempt instead of retrying for up to a day.
  - At the "Press OK to go live" prompt, → followed by Back now leaves the player as expected.
  - The red dot on recent channels only trusts the home stream list while it is fresh, and asks
    again for followed channels whose check failed.
  - When a channel page can't load, the focus goes to its Retry button; Settings opens on the
    current interface language.

## v1.1.3

- **Fewer requests on the home screen**: the live dot on recently watched channels no longer asks
  Kick about channels that are already known: those in the home stream list (live) and followed
  channels just checked for the "followed live" row. In testing, 5 checks instead of 7 at start-up.
- **Live channel pages open at once**: a live card focused for 0.6 s fetches its channel (kept
  2 minutes) and its stream's playlists, so the channel page shows immediately (70 ms in testing)
  and "Watch live" starts fast.
- **Chat connects sooner**: the chat server settings are remembered (refreshed once a day in the
  background), so chat skips a request before connecting (about 1.0 s down to 0.7 s in testing),
  and the chat server's address is looked up while the app starts.

## v1.1.2

- **Live is about 10 s closer to real time**: live streams now play 6-10 s behind the live edge
  instead of 18 s (Kick's playlists declare 6 s pieces although they are 2 s long, so "three pieces
  behind" meant 18 s). Picture and chat line up much better.
- **Adapts to the connection**: it starts where it settled last time (8 s the first time). A stall
  moves it 2 s further back (at most 10 s); a minute without one moves it 1 s closer (at least 6 s).
  It catches up by playing up to 8 % faster for a moment, so there's no jump.
- **Faster live start**: a live stream comes from three servers; the channel page now connects to
  all three ahead (it fetches the start quality's piece list and preconnects to the video host),
  so "Watch live" doesn't wait for two more address lookups.

## v1.1.1

- **Past broadcasts open much faster**:
  - The connection to Kick's video server is set up while the app starts, not when you press OK.
  - When a past broadcast's card (Continue watching or a channel page) is focused for a moment, its
    playlists are fetched in the background, so OK goes straight to the first video piece.
  - On Automatic quality the first 10-second piece is chosen by the connection speed measured last
    time: a fast connection starts at 1080p60 as before; otherwise it starts at 720p60 (about 4 MB
    instead of 10.5 MB) and moves up right after. A quality you picked is kept.
  - The player library is prepared in the background when Continue watching is on the home screen.
  - Progressive loading: a past broadcast's 10-second pieces start playing while they download
    (TVs with Chromium 66+, i.e. Tizen 5.0 and newer; older TVs keep the previous loader). Showing a
    still frame while seeking also stops downloading as soon as that frame is in.
  - Resuming starts at the beginning of the piece holding your resume point (up to ~10 s earlier), so
    playback doesn't stall again right after it begins.

## v1.1.0

- **Top bar on every screen**: the Kick logo, Search, Categories, the stream filter and Settings stay
  at the top of every screen (not in the player). The section you are in is shown in green, and the logo goes back to
  the home screen. The remote reaches the bar with ↑ from anywhere.
- **Filter on category pages**: the stream filter is available everywhere; changing the languages on a
  category page reloads that category's streams (and the home list).
- **Resume shows where you are at once**: opening a half-watched past broadcast (from Continue
  watching or a channel page) now puts the bar and time at the resume point immediately, instead of
  at the start until playback begins. "Paused" no longer shows while it is still opening.

## v1.0.9

- **Back cancels a seek**: pressing Back while seeking (before playing on) returns to where the seek
  started and carries on as it was, playing or paused. The video around that spot is kept while
  seeking, so it continues at once. Back again leaves the player. While seeking, the hint line says
  so ("OK play from here · Back: cancel seek").
- **No accidental jump to live**: while rewinding, seeking to the end no longer switches to live
  on its own. It stops at the end with "Press OK to go live"; OK goes live, ← seeks back into the
  recording. (Playing up to the end still rejoins live as before.)
- **Correct bar when rewind opens**: while the recording is opening, the progress bar and the
  "behind live" time now show the requested spot right away, instead of an old position left over
  from the last video (or the live stream's length) for a few seconds.
- **Fine seeking after holding**: holding ← / → still speeds up (10 s → 30 s → 1 min → 3 min), but
  letting go now resets it, and separate presses always move 10 s. Before, presses right after a
  long hold kept jumping minutes at a time, and quick taps sped up too.

## v1.0.8

- **Continue watching**: the home screen shows your last 4 half-watched past broadcasts in one row;
  OK resumes where you left off.
- **New broadcasts**: past broadcasts released since your last visit to a channel are marked "New"
  until you start them.
- **Live details**: live cards show how long the stream has been on, recently watched channels that
  are live get a red dot, and the player shows the viewer count (refreshed once a minute).
- **Watched broadcasts stay marked**: a past broadcast watched to the end keeps a full bar and a
  “Watched” label (it still starts from the beginning when opened again).
- **Lighter on memory**: images far off screen are released while you scroll. A list scrolled to its
  end now keeps about 36 pictures instead of 96 (roughly 90 MB down to 35 MB of decoded thumbnails on
  the home screen).
- **Thumbnails ready at start**: the first screen's thumbnails download while the splash is showing,
  so they're already there when it fades.
- **Smoother channel pages**: the video library is prepared after the page is drawn, clips load only
  when their tab is opened, and coming back from a video only updates the progress bars instead of
  rebuilding the list.
- **Closed screens let go of their images**: leaving Categories, a category, search or a channel
  page frees its pictures; they load again if you go back.
- **Shorter splash**: on a fast connection the app now opens after 1 s instead of 1.3 s.
- **Smaller video library**: the player now uses hls.js's light build (377 KB instead of 605 KB,
  about 40 % less to parse), which leaves out subtitles, alternate audio and DRM. Kick's streams
  don't use them.
- **Fixes**:
  - Seeking right after opening a past broadcast at its resume point started from the beginning and
    lost the resume point; it now seeks from where you left off (and Back while it opens keeps it).
  - Rewind: pressing OK while the recording was opening left seeking stuck until the end; reopening
    the recording after reaching its end no longer skips ahead; → while it opens goes back to live.
  - A rewind or back-to-live answer arriving after you left the player no longer affects the next
    stream.
  - Settings' followed list updates after you unfollow on a channel page.
  - The focus no longer jumps to the top when a channel page finishes loading after you've moved,
    and no longer gets lost after a search with no results or a retry.
  - The What's new window waits for the home screen instead of being skipped.

## v1.0.7

- **What's new window**: after an update, the app shows what changed in the new version, in your
  language. Open it again any time from Settings › About.

## v1.0.6

- **Games & categories**: a new Categories button on the home screen lists every category, most
  watched first. Open one to see its live streams, sorted by viewers, in the languages chosen in the
  home filter. Search finds games too, in a "Games & categories" row above the channels.
- **Clips**: the channel page has two tabs, Past broadcasts and Clips (the channel's most viewed
  clips of the last month, or of all time). Clips show their real resolution.
- **Know when a stream starts**: an offline channel's page checks every 15 s while it's open. When
  the stream starts, "Watch live" appears and a message says so; nothing plays by itself.
- **Update notice**: once a day the app checks GitHub for a newer release. When there is one, a
  message says so once, a green dot appears on the ⚙ icon, and Settings › About shows the version.

## v1.0.5

- **Rewind live streams**: press ← (or ⏪) while watching live to go back into the running stream's
  recording, paused 10 s back. Seek and pause as in a past broadcast; the screen shows how far behind
  live you are. Seek to the end to return to live. Chat closes while rewinding and comes back with
  live.
- Chat lines and emotes are cleared when you leave the player, so they don't stay in memory.

## v1.0.4

- Past broadcasts show their own preview again (Kick's API started returning the channel's current
  thumbnail for every broadcast).
- Live chat opens with the last ~25 messages instead of starting empty.

## v1.0.3

- **Faster start**: a splash stays until the stream list is ready; if loading fails or takes over
  10 s, the error shows on the splash and OK retries. Connections to Kick open while the app loads.
- **Faster live start**: about 1.2 s down to 0.7-0.9 s to the first picture in testing.
- **Nothing runs in the background**: in another app or the TV menu, video, downloads, chat and
  timers stop; live rejoins at the live edge when you come back.
- **Lighter on memory**: after 2 minutes in the player, the screens behind it release their images.

## v1.0.2

- **Stream filter** on the home screen: one or more languages (or all), Recommended or Most viewers.
  Nothing reloads until you press Apply.
- **Interface in 10 languages**: English, Türkçe, Español, العربية, Português, Deutsch, Français,
  Русский, Polski, Italiano.
- Smoother seeking: the target frame loads 1 s after the last press, and OK applies a seek at once.
- New icon: Kick's K with LIGHT.

## v1.0.1

- **Recent searches** under the search box. Opening search no longer pops up the keyboard: press OK
  on the box to type, or ↓ to pick a recent search.

## v1.0.0

- First release: live streams, past broadcasts with resume, read-only live chat with emotes,
  quality menu, follow channels without an account, recently watched channels.
