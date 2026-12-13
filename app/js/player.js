/* Web tabanlı oynatıcı: hls.js + HTML5 video (kick.com'un tarayıcıda kullandığı yönteme benzer). */
var Player = (function () {
  'use strict';
  var K = Nav.KEY;
  // Samsung 2018 TVs (NU7100 / Tizen 4) use an old MSE implementation.
  // Keep this profile local to old Samsung TVs; desktop and newer TVs are unchanged.
  var ua = navigator.userAgent || '';
  var tvVersion = /Tizen[\/ ](\d+)/i.exec(ua);
  var chromeVersion = /Chrome\/(\d+)/i.exec(ua);
  var legacyTV = !!((tvVersion && +tvVersion[1] <= 4) ||
    (/SMART-TV|SMARTTV/i.test(ua) && chromeVersion && +chromeVersion[1] <= 56));
  function chatEnabled() { return Store.get(legacyTV ? 'kickizle.chat.legacy' : 'kickizle.chat', !legacyTV); }
  function qualityKey() { return legacyTV ? 'kickizle.quality.legacy' : 'kickizle.quality'; }
  function safeLevel(list) {
    var pick = -1, low = 0;
    for (var i = 0; i < list.length; i++) {
      if ((list[i].bitrate || 0) < (list[low].bitrate || 0)) low = i;
      if (list[i].height > 0 && list[i].height <= 720 &&
          (pick < 0 || list[i].height > list[pick].height ||
           (list[i].height === list[pick].height && list[i].bitrate < list[pick].bitrate))) pick = i;
    }
    return pick < 0 ? low : pick;
  }
  var video, hls = null, opts = null, onExit = null;
  var osdTimer = null, seekTimer = null, saveTimer = null, retryTimer = null;
  var pendingSeek = null, lastSeekAt = 0, seekStreak = 0, retries = 0;
  var menuOpen = false, chatOn = false, levels = [];
  var loadingStopped = false, frameOnly = false, lastProgressAt = 0, waitTimer = null;
  /* Rewind (live): Kick records a running stream and serves the recording so far as a finished
     playlist. Rewinding switches the player to that recording (it then behaves like a past broadcast)
     and back to the live stream when you reach its end. */
  var rewind = null;              // { snapAt: ms when the recording was opened } while rewinding
  var rewindBusy = false, startPaused = false;
  // While the recording is opening the player doesn't know its position yet (it reads 0), so ← / →
  // pressed in that time only change how far back to go (rewindTarget, seconds from the end).
  var rewindLoading = false, rewindTarget = 10;
  var RECORD_LAG_S = 15;          // the recording's end trails the live picture by roughly this much
  var SEEK_SETTLE_MS = 1000;  // sarmayı bıraktıktan sonra karenin yükleneceği bekleme süresi
  var OSD_HIDE_MS = 2500;     // oynatma sırasında bilgi çubuğunun kaybolma süresi

  function el(id) { return document.getElementById(id); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(sec);
  }
  function isVod() { return opts && opts.kind === 'vod'; }

  /* ---------- Durum katmanı ---------- */
  function status(titleKey, detail, isError) {
    var box = el('playerStatus');
    box.classList.remove('hidden');
    box.classList.toggle('error', !!isError);
    el('statusTitle').textContent = I18n.t(titleKey);
    el('statusDetail').textContent = detail || '';
  }
  function hideStatus() { el('playerStatus').classList.add('hidden'); }

  /* ---------- Ekran bilgisi (OSD) ---------- */
  function osdVisible() { return !el('osd').classList.contains('faded'); }
  function showOsd(keep) {
    if (!osdVisible()) { el('osd').classList.remove('faded'); if (pendingSeek === null) updateProgress(); }
    clearTimeout(osdTimer);
    if (!keep && !menuOpen && !(isVod() && video.paused)) osdTimer = setTimeout(function () { el('osd').classList.add('faded'); }, OSD_HIDE_MS);
  }
  function duration() {
    var d = video.duration;
    if (isFinite(d) && d > 0) return d;
    if (video.seekable && video.seekable.length) return video.seekable.end(video.seekable.length - 1);
    return (opts && opts.duration) || 0;
  }
  /* Where playback is: the seek target while seeking; while a past broadcast is still opening at
     its resume point, that point (the video reads 0 until it gets there). */
  var startTarget = null;
  function position() {
    if (liveArmed) return duration();
    if (pendingSeek !== null) return pendingSeek;
    if (startTarget !== null) return startTarget;
    return video.currentTime;
  }
  function reachedStart() {
    if (startTarget !== null && video.currentTime > 0 && Math.abs(video.currentTime - startTarget) < 15) startTarget = null;
  }
  function updateProgress(at) {
    if (!isVod()) return;
    // Sarma sürerken her zaman hedef noktayı göster (eski konuma geri sıçramasın).
    var d = duration(), t = at !== undefined && at !== null ? at : position();
    // Rewind still opening: the recording's position isn't known yet; show the requested distance
    // from its end (from the estimated length) instead of an old or empty bar.
    // (The video element still holds the live stream then, so its own length means nothing.)
    var opening = opts.rewind && rewindLoading;
    if (opening) { d = opts.duration || 0; t = Math.max(0, d - rewindTarget); }
    var pct = d ? Math.min(100, t / d * 100) : (opening ? 100 : 0);
    el('progressFill').style.width = pct + '%';
    el('progressKnob').style.left = pct + '%';
    var buf = 0;
    for (var i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime + 1) buf = video.buffered.end(i);
    el('progressBuffer').style.width = (d ? Math.min(100, buf / d * 100) : 0) + '%';
    var label = fmt(t) + ' / ' + fmt(d);
    if (opts.rewind && rewind) label = I18n.t('behindLive', { t: fmt(Math.max(0, d - t) + (Date.now() - rewind.snapAt) / 1000 + RECORD_LAG_S) });
    if (liveArmed) { el('osdTime').textContent = I18n.t('okForLive'); return; }
    if (opening) { el('osdTime').textContent = I18n.t('behindLive', { t: fmt(rewindTarget + RECORD_LAG_S) }); return; }
    // "Paused" only once there is a picture (not while it is still opening).
    el('osdTime').textContent = label + (video.paused && video.readyState >= 2 ? '  ·  ' + I18n.t('paused') : '');
  }
  function qualityLabel(i) {
    var l = levels[i]; if (!l) return '';
    // A single-quality playlist (clips) doesn't state its size: take it from the video itself.
    var h = l.height || (levels.length === 1 ? video.videoHeight : 0);
    if (!h) return '';
    var fps = l.frameRate && l.frameRate > 31 ? Math.round(l.frameRate) : '';
    return h + 'p' + fps;
  }
  function updateQualityText() {
    var sp = isVod() && speed !== 1 ? '  \u00b7  ' + speedLabel(speed) : '';
    if (!hls) { el('osdQuality').textContent = sp; return; }
    var cur = hls.currentLevel, txt = cur >= 0 ? qualityLabel(cur) : '';
    if (levels.length <= 1) { el('osdQuality').textContent = qualityLabel(0) + sp; return; }  // nothing to choose
    el('osdQuality').textContent = (hls.autoLevelEnabled ? I18n.t('auto') + (txt ? ' (' + txt + ')' : '') : txt) + sp;
  }
  /* Playback speed for past broadcasts (live always plays at 1x). It stays for the next ones until
     changed again or the app is closed. */
  var SPEEDS = [0.75, 1, 1.25, 1.5, 2], speed = 1;
  function speedLabel(r) { return String(r).replace('.', I18n.t('decimalSep')) + '\u00d7'; }
  function applySpeed() {
    var r = !legacyTV && isVod() ? speed : 1;
    try { video.defaultPlaybackRate = r; video.playbackRate = r; } catch (e) {}
  }

  /* ---------- Yükleme ---------- */
  function destroyHls() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    levels = [];
  }
  function play() {
    var p = video.play();
    if (p && p['catch']) p['catch'](function () {});
  }
  /* hls.js is fetched and parsed only when it is first needed, so the app starts faster. The "light"
     build (~380 KB instead of ~600 KB) leaves out subtitles, alternate audio and DRM, which Kick's
     streams don't need (their audio is in the video segments). */
  var hlsLoading = null, loadSeq = 0;
  function ensureHls(cb) {
    if (window.Hls) { cb(); return; }
    if (!hlsLoading) {
      hlsLoading = [];
      var s = document.createElement('script');
      // 1.7.3 terminates the NU7100 web process after LEVEL_UPDATED, before
      // FRAG_LOADING. 1.4.14 was tested on the same TV/stream and reaches playing.
      // Keep the older MSE path confined to legacy TVs, not all installations.
      s.src = legacyTV ? 'lib/hls.legacy.light.min.js' : 'lib/hls.light.min.js';
      s.onload = s.onerror = function () { var q = hlsLoading; hlsLoading = null; for (var i = 0; i < q.length; i++) q[i](); };
      document.head.appendChild(s);
    }
    hlsLoading.push(cb);
  }
  /* Called when a channel page opens: likely to play soon, so warm the player up in the background. */
  function preload() { ensureHls(function () {}); }

  /* Live start-up: the stream's main playlist is fetched as soon as a live channel page opens.
     When "Watch live" is pressed within 90 s with the same link, the player gets it instantly instead
     of waiting for that request (the slowest single step before the first picture). Kick serves it
     uncacheable, so the browser can't do this on its own. */
  var prefetched = {}, PREFETCH_MS = 90000;
  function prefetchManifest(url) {
    if (!url || (prefetched[url] && Date.now() - prefetched[url].at < PREFETCH_MS)) return;
    var xhr = new XMLHttpRequest();
    try {
      xhr.open('GET', Api.proxied(url), true);
      xhr.timeout = 8000;
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText.indexOf('#EXTM3U') === 0) {
          prefetched = {};  // keep only the latest one
          prefetched[url] = { text: xhr.responseText, at: Date.now() };
          warmLiveServers(xhr.responseText, url);
        }
      };
      xhr.send();
    } catch (e) {}
  }
  /* Past broadcasts: when a card has been focused for a moment, its two playlists (the quality list
     and the list of the quality it will start with, a few KB each, compressed) are fetched in the
     background. Pressing OK then goes straight to the first video piece: no address lookup,
     connection setup or two playlist round trips. They don't change, so they're kept 10 minutes. */
  /* Progressive loading: a past broadcast's 10 s pieces start playing while they download, instead
     of after the whole piece (10.5 MB at 1080p60) has arrived. Needs streaming fetch (Chromium 66+;
     older TVs keep the normal loader). Only for Kick's past-broadcast server, which allows it
     (Access-Control-Allow-Origin: *); live keeps the normal loader (2 s pieces anyway). */
  var CAN_STREAM = (function () {
    try { return !!(window.fetch && window.AbortController && window.ReadableStream && window.Request && new window.ReadableStream({})); }
    catch (e) { return false; }
  }());
  /* Resuming: start at the beginning of the piece that holds the resume point (up to ~10 s earlier),
     so the whole piece plays while the next one downloads, instead of stalling again right away.
     hls.js does it in its one start-up seek (startOnSegmentBoundary), so playback starts once. */
  var alignResume = false;
  var vodCache = {}, VOD_CACHE_MS = 600000;
  function vodCached(url) {
    var hit = vodCache[url];
    return hit && Date.now() - hit.at < VOD_CACHE_MS ? hit.text : null;
  }
  function vodPut(url, text) {
    vodCache[url] = { text: text, at: Date.now() };
    var keys = Object.keys(vodCache).sort(function (a, b) { return vodCache[b].at - vodCache[a].at; });
    for (var i = 8; i < keys.length; i++) delete vodCache[keys[i]];  // the last few cards only
  }
  function fetchText(url, cb) {
    var xhr = new XMLHttpRequest();
    try {
      xhr.open('GET', Api.proxied(url), true);
      xhr.timeout = 8000;
      xhr.onload = function () { cb(xhr.status >= 200 && xhr.status < 300 && xhr.responseText.indexOf('#EXTM3U') === 0 ? xhr.responseText : null); };
      xhr.onerror = xhr.ontimeout = function () { cb(null); };
      xhr.send();
    } catch (e) { cb(null); }
  }
  /* The qualities in a master playlist: [{ height, bitrate, url }] */
  function parseMaster(text, base) {
    var lines = text.split(/\r?\n/), out = [];
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
      var bw = /[:,]BANDWIDTH=(\d+)/.exec(lines[i]), res = /RESOLUTION=\d+x(\d+)/.exec(lines[i]);
      var uri = '';
      for (var j = i + 1; j < lines.length && !uri; j++) if (lines[j] && lines[j].charAt(0) !== '#') uri = lines[j];
      if (!uri) continue;
      try { uri = new URL(uri, base).href; } catch (e) {}
      out.push({ height: res ? +res[1] : 0, bitrate: bw ? +bw[1] : 0, url: uri });
    }
    return out;
  }
  function prefetchVod(url) {
    if (!url || vodCached(url)) return;
    fetchText(url, function (master) {
      if (!master) return;
      vodPut(url, master);
      var levels = parseMaster(master, url);
      var pick = pickStartLevel(levels, true), lv = levels[pick.i];
      if (lv && !vodCached(lv.url)) fetchText(lv.url, function (t) { if (t) vodPut(lv.url, t); });
    });
  }
  /* Which quality to start with. A chosen quality is kept. On Automatic, live starts at the best
     (2 s pieces), but a past broadcast's first piece is 10 s long (about 10.5 MB at 1080p60), so it
     starts at the best quality whose first piece arrives in about 2.5 s at the connection speed
     measured last time (unknown: assume 16 Mbit/s, i.e. 720p60); it moves up right after if the
     connection allows. -> { i, fixed } */
  var BW_KEY = 'kickizle.bw';
  function pickStartLevel(levels, vod) {
    var pref = Store.get(qualityKey(), 'auto'), i, best = 0;
    if (pref !== 'auto') for (i = 0; i < levels.length; i++) if (levels[i].height === pref) return { i: i, fixed: true };
    // Legacy Auto starts at/caps at 720p; manual choices (including 1080p) are kept.
    if (legacyTV) return { i: safeLevel(levels), fixed: false };
    for (i = 1; i < levels.length; i++) if (levels[i].height > levels[best].height || (levels[i].height === levels[best].height && levels[i].bitrate > levels[best].bitrate)) best = i;
    if (!vod) return { i: best, fixed: false };
    // Kick's declared bitrates aren't reliable (some recordings list 1080p below 720p), so a quality's
    // weight is at least what that resolution typically needs; the tallest one that fits wins.
    function weight(l) {
      var h = l.height, typical = h >= 1080 ? 8500000 : h >= 720 ? 3500000 : h >= 480 ? 1500000 : 700000;
      return Math.max(l.bitrate || 0, typical);
    }
    var cap = (Store.get(BW_KEY, 0) || 16000000) / 4, pick = -1, low = 0;
    for (i = 0; i < levels.length; i++) {
      if (weight(levels[i]) < weight(levels[low])) low = i;
      if (weight(levels[i]) <= cap && (pick < 0 || levels[i].height > levels[pick].height ||
          (levels[i].height === levels[pick].height && levels[i].bitrate > levels[pick].bitrate))) pick = i;
    }
    return { i: pick >= 0 ? pick : low, fixed: false };
  }
  var bwSavedAt = 0;
  function saveBandwidth(force) {
    if (!hls || !(hls.bandwidthEstimate > 0)) return;
    var now = Date.now();
    if (!force && now - bwSavedAt < 20000) return;
    bwSavedAt = now;
    Store.set(BW_KEY, Math.round(hls.bandwidthEstimate));
  }
  /* A live stream comes from three servers: the quality list (fetched above), the piece lists and
     the video pieces, each on its own host name. Fetching the start quality's piece list once opens
     the second; a preconnect to the host in it opens the third. So "Watch live" doesn't wait for two
     more address lookups (slow on TVs) and connection setups. The list itself isn't kept: live
     lists change every 2 s. */
  var warmed = {};
  function preconnect(origin) {
    if (!origin || warmed[origin] && Date.now() - warmed[origin] < 60000) return;
    warmed[origin] = Date.now();
    try {
      var l = document.createElement('link');
      l.rel = 'preconnect'; l.href = origin; l.crossOrigin = 'anonymous';
      document.head.appendChild(l);
      setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 30000);
    } catch (e) {}
  }
  function warmLiveServers(master, url) {
    var levels = parseMaster(master, url), lv = levels[pickStartLevel(levels, false).i];
    if (!lv) return;
    fetchText(lv.url, function (list) {
      if (!list) return;
      var m = /^(https?:\/\/[^\/\s]+)\//m.exec(list.replace(/^#.*$/mg, ''));
      if (m) preconnect(m[1]);
    });
  }
  /* How far behind live to play: starts where it settled last time (8 s the first time). A stall
     moves it 2 s further back (at most 10 s); a minute without one moves it 1 s closer (at least
     6 s). The player catches up gently (slightly faster playback), so the change isn't a jump. */
  var LIVE_MIN = 6, LIVE_MAX = 10, LIVE_KEY = 'kickizle.liveLatency';
  var liveTarget = Math.max(LIVE_MIN, Math.min(LIVE_MAX, Store.get(LIVE_KEY, 8) || 8));
  var liveTimer = null, liveStallAt = 0, liveStartAt = 0;
  function setLiveTarget(t) {
    liveTarget = t;
    Store.set(LIVE_KEY, t);
    try { if (hls) hls.targetLatency = t; } catch (e) {}
  }
  function liveLatencyStart() {
    clearInterval(liveTimer);
    if (!opts || opts.kind !== 'live') return;
    liveStartAt = liveStallAt = Date.now();
    liveTimer = setInterval(function () {
      if (!opts || opts.kind !== 'live' || !hls || video.paused || inBackground) return;
      if (Date.now() - liveStallAt >= 60000 && liveTarget > LIVE_MIN) { setLiveTarget(liveTarget - 1); liveStallAt = Date.now(); }
    }, 15000);
  }
  function liveStalled() {
    if (!opts || opts.kind !== 'live' || video.paused || inBackground) return;
    var now = Date.now();
    liveStallAt = now;
    if (now - liveStartAt < 5000) return;  // the first seconds always wait for data
    if (liveTarget < LIVE_MAX) setLiveTarget(Math.min(LIVE_MAX, liveTarget + 2));
  }
  function takePrefetched(url) {
    var hit = prefetched[url];
    delete prefetched[url];
    return hit && Date.now() - hit.at < PREFETCH_MS ? hit.text : null;
  }
  /* Playlist loader that answers the main playlist from the prefetch, and otherwise behaves
     exactly like hls.js's own loader. */
  function makePlaylistLoader() {
    var Base = Hls.DefaultConfig.loader;
    function Loader(config) { this.inner = new Base(config); this.stats = this.inner.stats; this.context = null; }
    Loader.prototype.load = function (context, config, callbacks) {
      var text = (context.type === 'manifest' ? takePrefetched(context.url) : null) || (opts && opts.rewind ? null : vodCached(context.url));
      if (text) {
        var now = performance.now(), st = this.stats;
        st.loading.start = st.loading.first = st.loading.end = now;
        st.loaded = st.total = text.length;
        this.context = context;
        var self = this;
        setTimeout(function () { callbacks.onSuccess({ url: context.url, data: text }, st, context, null); self.stats = st; }, 0);
        return;
      }
      this.inner.load(context, config, callbacks);
      this.stats = this.inner.stats;
      this.context = context;
    };
    Loader.prototype.abort = function () { this.inner.abort(); };
    Loader.prototype.destroy = function () { this.inner.destroy(); };
    Loader.prototype.getCacheAge = function () { return this.inner.getCacheAge ? this.inner.getCacheAge() : null; };
    Loader.prototype.getResponseHeader = function (n) { return this.inner.getResponseHeader ? this.inner.getResponseHeader(n) : null; };
    return Loader;
  }

  function load(url, startAt, paused) {
    var my = ++loadSeq;
    destroyHls();
    clearTimeout(retryTimer);
    startPaused = !!paused;
    startTarget = isVod() && startAt > 0 ? startAt : null;
    ensureHls(function () { if (my === loadSeq && opts) loadNow(url, startAt); });
  }
  function loadNow(url, startAt) {
    if (window.Hls && Hls.isSupported()) {
      var cfg = {
        enableWorker: !legacyTV, startPosition: (startTarget !== null ? startTarget : startAt) || -1,
        capLevelToPlayerSize: false, enableWebVTT: false, enableIMSC1: false, enableCEA708Captions: false,
        // TV belleği az: VOD'da ~30 sn, canlıda ~15 sn ileriyi tut.
        maxBufferLength: isVod() ? 30 : 15, maxMaxBufferLength: isVod() ? 40 : 20, backBufferLength: isVod() ? 10 : 5,
        maxBufferSize: 40 * 1000 * 1000,
        // Bağlantı iyiyse en baştan yüksek kaliteyle başla (düşükten başlayıp aynı parçaları tekrar indirmesin).
        abrEwmaDefaultEstimate: Store.get(BW_KEY, 0) || 8000000,
        // Live: 6-10 s behind the live edge, adapting to the connection (see liveLatency below).
        // (Kick's playlists declare 6 s pieces although they are 2 s long, so the default "3 pieces
        // behind" meant 18 s.) Behind the target it plays up to 8 % faster to catch up; drifting past
        // 24 s jumps back. hls.js's own stall back-off is off: ours is capped at 10 s.
        liveSyncDuration: liveTarget, liveMaxLatencyDuration: 24, maxLiveSyncPlaybackRate: 1.08, liveSyncOnStallIncrease: 0,
        manifestLoadingMaxRetry: 4, levelLoadingMaxRetry: 4, fragLoadingMaxRetry: 6
      };
      if (legacyTV) {
        cfg.maxBufferLength = isVod() ? 10 : 6;
        cfg.maxMaxBufferLength = isVod() ? 15 : 10;
        cfg.backBufferLength = 0;
        cfg.maxBufferSize = 8 * 1000 * 1000;
        cfg.maxLiveSyncPlaybackRate = 1;
        cfg.lowLatencyMode = false;
      }
      if (Api.DEV) cfg.xhrSetup = function (xhr, u) { xhr.open('GET', Api.proxied(u), true); };
      if (alignResume && isVod() && !opts.rewind) cfg.startOnSegmentBoundary = true;
      alignResume = false;  // only for this opening
      if (!legacyTV && CAN_STREAM && isVod() && /^https:\/\/stream\.kick\.com\//.test(url)) {
        cfg.progressive = true;
        if (Api.DEV) cfg.fetchSetup = function (context, init) { return new Request(Api.proxied(context.url), init); };
      }
      cfg.startFragPrefetch = !legacyTV;
      try { cfg.pLoader = makePlaylistLoader(); } catch (e) {}
      if (startPaused) { cfg.maxBufferLength = 1; cfg.maxMaxBufferLength = 1; }  // just the frame
      hls = new Hls(cfg);
      loadingStopped = false; frameOnly = startPaused;
      if (opts.rewind && rewindLoading) {
        // First open of the recording: its real length is known once its playlist arrives; if our
        // estimate of the start point was off, move to the requested distance from the end.
        // (Not when it is reopened at the current spot after reaching its end.)
        hls.once(Hls.Events.LEVEL_LOADED, function (e, d) {
          var total = d && d.details && d.details.totalduration;
          if (!total) return;
          var want = Math.max(0, total - rewindTarget);
          // Restart the loader there (nothing is shown yet): moving the video instead let it fetch the
          // estimated spot's piece first and then the right one.
          if (startAt > total - 3 || Math.abs(want - startAt) > 2) hls.startLoad(want);
        });
      }
      if (!isVod()) liveLatencyStart();
      hls.on(Hls.Events.MANIFEST_PARSED, function () {
        levels = hls.levels || [];
        try { hls.subtitleTrack = -1; hls.subtitleDisplay = false; } catch (e) {}
        if (legacyTV && levels.length) hls.autoLevelCapping = safeLevel(levels);
        var pick = pickStartLevel(levels, isVod());
        if (pick.fixed) hls.currentLevel = pick.i; else hls.startLevel = pick.i;
        if (!startPaused) play();
        updateQualityText();
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, updateQualityText);
      hls.on(Hls.Events.FRAG_BUFFERED, function () {
        saveBandwidth(false);
        if (startPaused) {
          // Opened on a still frame (rewind): it's here. Still paused: stop downloading and show the
          // pause icon. OK may have been pressed while it opened: then it just keeps playing.
          startPaused = false; frameOnly = false;
          if (video.paused) { stopLoading(); el('pauseIcon').classList.remove('hidden'); }
          hideStatus();
          if (opts.rewind && rewindLoading) {
            rewindLoading = false;
            var want = Math.max(0, duration() - rewindTarget);
            if (duration() && Math.abs(video.currentTime - want) > 3) { pendingSeek = want; settleSeek(); }
          }
          updateProgress(); showOsd(true);
        }
      });
      hls.on(Hls.Events.ERROR, function (e, d) {
        if (d && !d.fatal && d.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) liveStalled();
        if (!d || !d.fatal) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 6) {
          retries++;
          status('networkError', '');
          var h = hls;
          retryTimer = setTimeout(function () { if (h === hls) h.startLoad(); }, 1500 * retries);
        } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && retries < 3) {
          retries++;
          hls.recoverMediaError();
        } else {
          rewindLoading = false; startPaused = false;
          status('playError', d.details || '', true);
          showOsd(true);
        }
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.load();
      if (startAt) video.currentTime = startAt;
      play();
    } else {
      status('playError', I18n.t('hlsUnsupported'), true);
    }
  }

  /* ---------- Duraklatınca indirmeyi durdur ----------
     Paused (or on a seek's still frame), a past broadcast fetches nothing new: its buffer target
     drops to 1 s (a piece already on its way finishes). Playing on lifts the limit and loading just
     carries on. Loading is never restarted at the playing point: that fetched the playing piece
     again (from its start, or in another quality) and wrote it over the picture being shown, which
     on the TV looked like a short play, a jump back and the same part again. (A seek to another spot
     drops a download for the old one by itself: hls.js cancels it when the video moves.) */
  function stopLoading() {
    if (hls && isVod()) setFrameBuffer(true);
  }
  function resumeLoading() {
    setFrameBuffer(false);
    if (hls && loadingStopped) { loadingStopped = false; hls.startLoad(video.currentTime); }
  }
  /* Kare modu: tampon sınırı 1 sn olunca hls.js sadece hedef noktayı içeren tek parçayı indirir. */
  function setFrameBuffer(on) {
    if (!hls) return;
    var c = hls.config;
    c.maxBufferLength = on ? 1 : (legacyTV ? (isVod() ? 10 : 6) : (isVod() ? 30 : 15));
    c.maxMaxBufferLength = on ? 1 : (legacyTV ? (isVod() ? 15 : 10) : (isVod() ? 40 : 20));
  }
  function isBuffered(t) {
    for (var i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= t + 0.1 && video.buffered.end(i) > t + 0.5) return true;
    return false;
  }

  /* ---------- Video olayları (bir kez bağlanır) ---------- */
  function bindVideo() {
    video = el('video');
    // Show "Buffering" only if the stall lasts: brief decoder hiccups shouldn't flash a message.
    video.addEventListener('waiting', function () {
      clearTimeout(waitTimer);
      waitTimer = setTimeout(function () { if (opts && !video.paused && video.readyState < 3) status('buffering', ''); }, 600);
    });
    video.addEventListener('canplay', function () { clearTimeout(waitTimer); });
    video.addEventListener('seeked', reachedStart);
    video.addEventListener('playing', reachedStart);
    video.addEventListener('playing', function () { clearTimeout(waitTimer); retries = 0; hideStatus(); el('pauseIcon').classList.add('hidden'); showOsd(); });
    video.addEventListener('play', function () { endSeekSession(); frameOnly = false; el('pauseIcon').classList.add('hidden'); resumeLoading(); });
    video.addEventListener('pause', function () {
      if (!opts || video.ended) return;
      hideStatus();  // duraklatınca dönen arabellek göstergesini kaldır
      if (isVod()) { el('pauseIcon').classList.remove('hidden'); stopLoading(); }
      updateProgress();
      showOsd(true);
    });
    video.addEventListener('seeked', function () {
      // Paused seek: the spot's frame is showing. (The rest of its piece may still be arriving; the
      // 1 s buffer limit lets it finish and fetches nothing more.)
      if (frameOnly && video.paused) { frameOnly = false; hideStatus(); el('pauseIcon').classList.remove('hidden'); updateProgress(); }
    });
    video.addEventListener('timeupdate', function () {
      if (!opts || pendingSeek !== null || !osdVisible()) return;
      var now = Date.now();
      if (now - lastProgressAt < 900) return;
      lastProgressAt = now;
      updateProgress();
    });
    // The picture size is known (or changed): single-quality clips show it as their quality.
    video.addEventListener('resize', function () { if (opts && levels.length === 1) updateQualityText(); });
    video.addEventListener('ended', function () {
      if (!opts) return;
      if (opts.rewind) { rewindReachedEnd(); return; }
      if (isVod()) {
        Store.setWatched(opts.vodId); Store.setResume(opts.vodId, 0, 0);
        if (!opts.getNext) { exit(); return; }
        var session = opts;
        opts.getNext(function (nv) {
          if (opts !== session) return;
          if (nv) showNextUp(nv); else exit();  // no newer broadcast: leave as before
        });
      }
      else { status('streamEnded', '', true); }
    });
    video.addEventListener('error', function () {
      if (opts && !hls) status('playError', video.error ? 'MEDIA_ERR ' + video.error.code : '', true);
    });
  }

  /* ---------- Sarma ---------- */
  /* Seek step: 10 s per press. Only while ← / → is held down (the remote repeats the key) do the
     steps grow to 30 s, 1 min and 3 min; letting go resets it, so the next presses fine-tune in
     10 s steps again. (If a TV sent no key-up, quick presses would still count as held.) */
  var seekKey = null, seekRepeat = false;
  document.addEventListener('keyup', function (e) {
    if (e.keyCode === seekKey) { seekKey = null; seekStreak = 0; }
  }, true);
  function seekStep() {
    var now = Date.now();
    seekStreak = seekRepeat ? seekStreak + 1 : 0;
    seekRepeat = false;
    lastSeekAt = now;
    return seekStreak < 4 ? 10 : seekStreak < 10 ? 30 : seekStreak < 20 ? 60 : 180;
  }
  /* Seek targets land where one of the recording's pieces starts (Kick cuts it into files of about
     10-12 s, not all the same length). The picture there is at the very start of its file, so it
     shows as soon as the first bytes arrive (a spot in the middle waits for everything before it),
     and playing on has the whole piece ahead. The first press lines up with the pieces, the next
     ones go from piece to piece. */
  function pieceList() {
    if (!hls || !hls.levels || !hls.levels.length) return null;
    var lv = hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : Math.max(0, hls.loadLevel)];
    var fr = lv && lv.details && lv.details.fragments;
    return fr && fr.length > 1 ? fr : null;
  }
  function snapToPiece(raw, base, dir, d) {
    var fr = pieceList();
    if (!fr) return raw;
    var lo = 0, hi = fr.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (fr[mid].start <= raw) lo = mid; else hi = mid - 1; }
    var i = lo, b = 0, bh = fr.length - 1;
    while (b < bh) { var m = (b + bh + 1) >> 1; if (fr[m].start <= base + 0.25) b = m; else bh = m - 1; }
    if (Math.abs(base - fr[b].start - 0.1) > 0.25) {
      // Not on a piece start yet: this press lines up with the next start that way (3:25 -> 3:30).
      i = dir > 0 ? Math.min(b + 1, fr.length - 1) : b;
    } else if (i + 1 < fr.length && fr[i + 1].start - raw < raw - fr[i].start) {
      i++;  // on a start already: the start nearest to the step
    }
    // At least 2 s in the pressed direction.
    while (dir > 0 && i + 1 < fr.length && fr[i].start < base + 2) i++;
    while (dir < 0 && i > 0 && fr[i].start > base - 2) i--;
    var t = fr[i].start + 0.1;  // just inside the piece (its first picture)
    if ((dir > 0 && t <= base) || (dir < 0 && t >= base) || (d && t > d - 3)) return raw;
    return t;
  }
  /* Presses while the recording is still opening: move the target, show how far back. */
  function adjustRewind(dir) {
    if (dir > 0 && rewindTarget <= 10) { if (opts.rewind) armLive(); return; }  // → at the nearest point: offer live
    if (liveArmed) disarmLive();
    rewindTarget = Math.max(10, rewindTarget - dir * seekStep());
    el('osdTime').textContent = I18n.t('behindLive', { t: fmt(rewindTarget + RECORD_LAG_S) });
    showOsd(true);
  }
  function seekBy(dir) {
    if (!isVod()) return;
    if (opts.rewind && rewindLoading) { adjustRewind(dir); return; }
    if (liveArmed && dir > 0) { showOsd(true); return; }  // already at the end: OK goes live
    alignResume = false;  // a chosen spot is kept exactly
    if (hls && hls.config.startOnSegmentBoundary) hls.config.startOnSegmentBoundary = false;
    startSeekSession();
    var step = seekStep();
    var d = duration(), base = position();
    if (liveArmed) {
      if (dir > 0) { showOsd(true); return; }  // already at the end: OK goes live
      disarmLive();
      base = Math.max(0, d - 3);  // seek back from the end
    }
    if (opts.rewind && dir > 0 && d && base + step >= d - 3) { armLive(); return; }
    pendingSeek = snapToPiece(Math.max(0, Math.min(d ? d - 3 : base + step, base + dir * step)), base, dir, d);
    // Seeking while it is still opening: it opens paused on the target's frame, like any other seek.
    if (video.readyState < 1 && !startPaused) { startPaused = true; setFrameBuffer(true); }
    // Sarmaya başlayınca yayını duraklat: sarma sırasında video çözülmesin, boşuna indirilmesin.
    if (!video.paused) video.pause();
    // Seeking again while the previous spot's frame is still downloading: the viewer has moved on
    // (that download is dropped when the new spot is set; the loader is never stopped and restarted,
    // which could fetch the playing piece again later).
    if (frameOnly) {
      frameOnly = false;
      hideStatus();
      el('pauseIcon').classList.remove('hidden');
    }
    updateProgress(pendingSeek);
    showOsd(true);
    clearTimeout(seekTimer);
    // Tuşa basmayı bırakıp SEEK_SETTLE_MS beklenince o noktanın tek karesini getir; OK ile oradan devam edilir.
    seekTimer = setTimeout(settleSeek, SEEK_SETTLE_MS);
  }
  /* Back while seeking cancels it: playback returns to where the seek started and carries on as it
     was (playing or paused). The old spot's buffered video is kept during a seek, so it continues
     at once. A second Back leaves the player. The seek "session" ends when playback resumes. */
  var seekOrigin = null, seekOriginPlaying = false, savedBackBuffer = null;
  function startSeekSession() {
    if (seekOrigin !== null) return;
    seekOrigin = position();
    seekOriginPlaying = !video.paused || (video.readyState < 1 && !startPaused);  // still opening: it was going to play
    if (hls && savedBackBuffer === null) { savedBackBuffer = hls.config.backBufferLength; hls.config.backBufferLength = Infinity; }
    el('osdHint').textContent = I18n.t('hintSeeking');  // while seeking, Back cancels instead of leaving
  }
  function endSeekSession() {
    var ended = seekOrigin !== null;
    if (ended && opts) el('osdHint').textContent = I18n.t(opts.rewind ? 'hintRewind' : isVod() ? 'hintVod' : 'hintLive');
    seekOrigin = null;
    if (hls && savedBackBuffer !== null) hls.config.backBufferLength = savedBackBuffer;
    savedBackBuffer = null;
    // Playing on from here: only the video around this spot is needed now.
    if (ended) keepOnly([[video.currentTime - 10, video.currentTime + 60]]);
  }
  /* Seeking keeps the starting spot's video (Back returns there at once) and fetches each new spot's
     piece. Without trimming, every spot passed on the way stayed in memory as well: 5-10 seeks at
     1080p add up to well over 100 MB, more than a TV's video buffer holds, and playback then
     stutters while the TV makes room. Video outside the given time windows is let go. */
  function keepOnly(wins) {
    if (!hls || !window.Hls || !video.buffered.length) return;
    var cuts = [];
    for (var i = 0; i < video.buffered.length; i++) {
      var parts = [[video.buffered.start(i), video.buffered.end(i)]];
      wins.forEach(function (w) {
        var next = [];
        parts.forEach(function (q) {
          if (w[1] <= q[0] || w[0] >= q[1]) { next.push(q); return; }
          if (w[0] > q[0]) next.push([q[0], w[0]]);
          if (w[1] < q[1]) next.push([w[1], q[1]]);
        });
        parts = next;
      });
      parts.forEach(function (q) { if (q[1] - q[0] > 1) cuts.push(q); });
    }
    cuts.forEach(function (c) { hls.trigger(Hls.Events.BUFFER_FLUSHING, { startOffset: c[0], endOffset: c[1], type: null }); });
  }
  function cancelSeek() {
    var target = seekOrigin, resume = seekOriginPlaying;
    clearTimeout(seekTimer);
    pendingSeek = null;
    disarmLive();
    frameOnly = false;
    startPaused = false;
    setFrameBuffer(false);
    hideStatus();
    if (hls && loadingStopped) { loadingStopped = false; hls.startLoad(target); }
    placeAt(target);  // hls drops a frame download elsewhere by itself; the buffer is kept
    endSeekSession();
    if (resume) play();
    else { el('pauseIcon').classList.remove('hidden'); if (video.readyState >= 1) stopLoading(); }
    updateProgress();
    showOsd(true);
  }
  /* The seek target is chosen: fetch just that frame (paused) or jump there (playing). */
  function settleSeek() {
    clearTimeout(seekTimer);
    if (pendingSeek === null) return;
    if (!video.paused) { commitSeek(); return; }  // playback already resumed: never use frame-only mode
    var target = pendingSeek;
    pendingSeek = null;
    // Keep the starting spot (for Back) and the new one; spots passed on the way are let go.
    if (seekOrigin !== null) keepOnly([[seekOrigin - 15, seekOrigin + 45], [target - 2, target + 25]]);
    if (hls) {
      frameOnly = true;
      setFrameBuffer(true);
      if (!isBuffered(target)) {
        loadingStopped = false;
        hls.startLoad(target);
        // The frame needs a download: show a spinner instead of the pause icon until it arrives.
        el('pauseIcon').classList.add('hidden');
        status('buffering', '');
      }
    }
    placeAt(target);
    updateProgress();
  }
  /* Apply a seek that is still waiting for the settle delay, right now and with normal buffering.
     Used when the viewer presses play before the delay ends, so playback starts at the target
     instead of playing a moment from the old position first. */
  function commitSeek() {
    if (pendingSeek === null) return false;
    clearTimeout(seekTimer);
    var target = pendingSeek;
    pendingSeek = null;
    frameOnly = false;
    setFrameBuffer(false);
    if (hls && (loadingStopped || video.readyState < 1)) { loadingStopped = false; hls.startLoad(target); }
    placeAt(target);
    updateProgress();
    return true;
  }
  /* Move playback to a seek target. While the video is still opening (no picture yet) it can't
     jump: the target becomes the start point instead (also for a player not created yet). */
  function placeAt(target) {
    if (video.readyState < 1) {
      startTarget = target;
      if (hls) hls.config.startPosition = target;
      return;
    }
    video.currentTime = target;
    startTarget = null;
  }

  /* ---------- Kalite menüsü ---------- */
  function openMenu() {
    if (!hls || (levels.length < 2 && !isVod())) return;  // one quality only (clips): no menu
    var listEl = el('qualityList'), selected = null;
    listEl.innerHTML = '';
    var order = levels.map(function (l, i) { return i; }).sort(function (a, b) { return levels[b].height - levels[a].height || levels[b].bitrate - levels[a].bitrate; });
    order.unshift(-1);
    order.forEach(function (idx) {
      var b = document.createElement('button');
      b.className = 'menu-item focusable';
      b.textContent = idx < 0 ? I18n.t('auto') : qualityLabel(idx);
      var isSel = idx < 0 ? hls.autoLevelEnabled : (!hls.autoLevelEnabled && hls.currentLevel === idx);
      if (isSel) { b.classList.add('selected'); selected = b; }
      b.onclick = function () {
        hls.currentLevel = idx;
        Store.set(qualityKey(), idx < 0 ? 'auto' : levels[idx].height);
        closeMenu();
        updateQualityText();
      };
      listEl.appendChild(b);
    });
    // Past broadcasts: speeds in a second column (← → between the two).
    var sCol = el('speedCol'), sList = el('speedList');
    sCol.classList.toggle('hidden', legacyTV || !isVod());
    sList.innerHTML = '';
    if (!legacyTV && isVod()) SPEEDS.forEach(function (r) {
      var b = document.createElement('button');
      b.className = 'menu-item focusable' + (r === speed ? ' selected' : '');
      b.textContent = r === 1 ? speedLabel(1) + '  ' + I18n.t('normalSpeed') : speedLabel(r);
      b.onclick = function () { speed = r; applySpeed(); closeMenu(); updateQualityText(); };
      sList.appendChild(b);
    });
    if (!selected) selected = sList.querySelector('.selected') || listEl.firstChild;
    menuOpen = true;
    el('qualityMenu').classList.remove('hidden');
    Nav.setScope(el('qualityMenu'), selected);
    showOsd(true);
  }
  function closeMenu() {
    menuOpen = false;
    el('qualityMenu').classList.add('hidden');
    Nav.setScope(el('player'));
    showOsd();
  }

  /* ---------- Sohbet ---------- */
  function applyChat() {
    el('player').classList.toggle('with-chat', chatOn);
    el('chatPanel').classList.toggle('hidden', !chatOn);
  }
  function toggleChat() {
    if (!opts || isVod()) return;  // past broadcasts and rewind have no chat
    chatOn = !chatOn;
    Store.set(legacyTV ? 'kickizle.chat.legacy' : 'kickizle.chat', chatOn);
    applyChat();
    if (chatOn) Chat.connect(opts.channelId, opts.chatroomId); else Chat.disconnect();
  }

  /* ---------- Rewind ---------- */
  /* Clock (top right) and, live, how long the stream has been on; refreshed every 20 s while open. */
  var clockTimer = null;
  function clockText() {
    var d = new Date();
    try { return d.toLocaleTimeString(I18n.locale(), { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
  }
  function updateClock() {
    if (!opts) return;
    el('osdClock').textContent = clockText();
    var up = '';
    if (opts.kind === 'live' && opts.started) {
      var s = String(opts.started), t = new Date(s.replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')).getTime();
      var mins = Math.floor((Date.now() - t) / 60000);
      if (mins >= 1) {
        var h = Math.floor(mins / 60);
        up = I18n.t('liveFor', { t: h ? I18n.t('durHM', { h: h, m: mins % 60 }) : I18n.t('durM', { m: mins }) });
      }
    }
    el('osdUptime').textContent = up ? '\u00b7  ' + up : '';
  }
  /* Live viewer count next to the LIVE badge: one small request a minute while watching live. */
  var viewersTimer = null;
  function showViewers(n) { el('osdViewers').textContent = n ? '● ' + I18n.t('viewers', { n: I18n.number(n) }) : ''; }
  function startViewers() {
    clearInterval(viewersTimer);
    showViewers(opts && opts.kind === 'live' ? opts.viewers : 0);
    if (!opts || opts.kind !== 'live' || !opts.getViewers) return;
    var session = opts;
    viewersTimer = setInterval(function () {
      if (opts !== session) { clearInterval(viewersTimer); return; }
      if (inBackground || opts.kind !== 'live') return;  // nothing while away or rewinding
      session.getViewers(function (n) {
        if (opts === session && opts.kind === 'live' && n) { opts.viewers = n; showViewers(n); }
      });
    }, 60000);
  }
  function applyMode() {
    var badge = el('osdLive');
    el('osdViewers').classList.toggle('hidden', isVod());
    el('osdUptime').classList.toggle('hidden', isVod());
    badge.textContent = I18n.t(opts.rewind ? 'rewindBadge' : 'live');
    badge.className = 'badge ' + (opts.rewind ? 'behind' : 'live') + (isVod() && !opts.rewind ? ' hidden' : '');
    el('progress').classList.toggle('hidden', !isVod());
    el('osdHint').textContent = I18n.t(opts.rewind ? 'hintRewind' : isVod() ? 'hintVod' : 'hintLive');
    if (!isVod()) el('osdTime').textContent = '';
  }
  /* From live: open the recording `back` seconds behind the live picture, paused on that frame. */
  function enterRewind(back) {
    if (!opts || opts.kind !== 'live' || !opts.getRecording) return;
    if (rewindBusy) { adjustRewind(-1); return; }  // already opening: go further back
    rewindBusy = true;
    rewindLoading = true;
    liveArmed = false;
    seekOrigin = null; savedBackBuffer = null;
    rewindTarget = back;
    seekStep();  // start the press streak so held presses accelerate
    status('loadingStream', '');
    var session = opts;
    opts.getRecording(function (src, startedAt) {
      if (opts !== session) return;  // the player was closed or another stream opened meanwhile
      rewindBusy = false;
      if (opts.kind !== 'live') return;
      if (!src) { rewindLoading = false; hideStatus(); toast(I18n.t('rewindUnavailable')); return; }
      // Estimate the recording's length from the stream start; corrected when its playlist loads.
      var started = startedAt ? Date.parse(String(startedAt).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(startedAt) ? '' : 'Z')) : NaN;
      var length = isNaN(started) ? 0 : (Date.now() - started) / 1000 - RECORD_LAG_S;
      opts.liveUrl = opts.url; opts.url = src; opts.kind = 'vod'; opts.rewind = true;
      opts.duration = length > 0 ? length : 0;  // until the recording's real length is known
      rewind = { snapAt: Date.now() };
      pendingSeek = null; clearTimeout(seekTimer);
      // The chat belongs to the live moment, not to what you're rewatching: close it (the saved
      // preference stays, so it comes back with live).
      if (chatOn) { chatOn = false; applyChat(); Chat.disconnect(); }
      applyMode();
      showOsd(true);
      updateProgress();
      load(src, Math.max(0, length - rewindTarget), true);
    });
  }
  /* Rewinding and seeking all the way to the end: instead of switching to live right away (easy to
     do by accident), stop at the end and show "Press OK to go live". OK goes live; ← seeks back. */
  var liveArmed = false;
  function armLive() {
    liveArmed = true;
    clearTimeout(seekTimer); pendingSeek = null;
    if (!video.paused) video.pause();
    var badge = el('osdLive');
    badge.textContent = I18n.t('live'); badge.className = 'badge live';
    updateProgress();
    showOsd(true);
  }
  function disarmLive() {
    if (!liveArmed) return;
    liveArmed = false;
    applyMode();
    if (seekOrigin !== null) el('osdHint').textContent = I18n.t('hintSeeking');
  }
  /* Back to the live stream (fresh link: the old one may have expired while rewinding). */
  function goLive() {
    liveArmed = false;
    seekOrigin = null; savedBackBuffer = null;  // the recording's player is replaced
    if (!opts || !opts.rewind) return;
    clearTimeout(seekTimer); pendingSeek = null; frameOnly = false; startPaused = false;
    rewindLoading = false;
    opts.kind = 'live'; opts.rewind = false; rewind = null; opts.duration = 0;
    if (chatEnabled() && !chatOn) { chatOn = true; applyChat(); Chat.connect(opts.channelId, opts.chatroomId); }
    el('pauseIcon').classList.add('hidden');
    applyMode();
    toast(I18n.t('backToLive'));
    status('loadingStream', '');
    var get = opts.getLiveUrl || function (cb) { cb(opts.liveUrl); }, session = opts;
    get(function (url) {
      if (opts !== session || opts.kind !== 'live') return;
      if (!url) { status('streamEnded', '', true); return; }
      opts.url = url;
      load(url, 0);
    });
  }
  /* Playing reached the end of the recording as it was when opened. Still well behind live
     (e.g. after a long pause)? Reopen the recording where we are; otherwise rejoin live. */
  function rewindReachedEnd() {
    var behind = (Date.now() - rewind.snapAt) / 1000 + RECORD_LAG_S;
    if (behind < 40) { goLive(); return; }
    var at = video.currentTime;
    rewind.snapAt = Date.now();
    status('buffering', '');
    load(opts.url, at);
  }

  /* ---------- Aç / kapat ---------- */
  function open(o, exitCb) {
    if (!video) bindVideo();
    opts = o; onExit = exitCb; retries = 0; menuOpen = false; pendingSeek = null;
    applySpeed();
    el('qualityMenu').classList.add('hidden');
    el('pauseIcon').classList.add('hidden');
    el('osdChannel').textContent = o.channelName || '';
    el('progressFill').style.width = el('progressKnob').style.left = el('progressBuffer').style.width = '0%';  // no bar left over from the last video
    el('osdTitle').textContent = o.title || '';
    rewind = null;
    applyMode();  // badge, progress bar and hint for live / past broadcast
    startViewers();
    hideNextUp();
    updateClock();
    clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 20000);
    el('osdTime').textContent = '';
    el('osdQuality').textContent = '';
    chatOn = !isVod() && chatEnabled();
    applyChat();
    if (chatOn) Chat.connect(o.channelId, o.chatroomId);
    status('loadingStream', '');
    showOsd();
    Nav.setScope(el('player'));

    var startAt = 0;
    if (isVod()) {
      var r = Store.getResume(o.vodId);
      if (r && r.t) { startAt = r.t; toast(I18n.t('resumed', { t: fmt(r.t) })); }
      alignResume = startAt > 0;
      clearInterval(saveTimer);
      saveTimer = setInterval(function () { if (opts && !video.paused) Store.setResume(opts.vodId, video.currentTime, duration()); }, 10000);
    }
    load(o.url, startAt);
    updateProgress();  // a resumed broadcast's bar shows its resume point at once, not after it starts
  }

  function stop() {
    loadSeq++;
    if (!opts) return;
    var at = position();  // leaving mid-seek keeps the target; still opening keeps the resume point
    if (isVod() && at > 0) Store.setResume(opts.vodId, at, duration());
    pendingSeek = null;
    clearInterval(saveTimer); clearTimeout(seekTimer); clearTimeout(osdTimer); clearTimeout(retryTimer); clearTimeout(waitTimer);
    clearInterval(viewersTimer); clearInterval(liveTimer); clearInterval(clockTimer);
    hideNextUp();
    Chat.disconnect();
    saveBandwidth(true);
    destroyHls();
    try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
    rewind = null; rewindBusy = false; rewindLoading = false; startPaused = false; startTarget = null; liveArmed = false; alignResume = false;
    seekOrigin = null; savedBackBuffer = null;
    opts = null;
  }
  function exit() { stop(); if (onExit) onExit(); }

  /* App in the background (another app, TV menu, screen off): stop the video, downloads, chat and
     timers; nothing runs while you're away. On return a live stream rejoins at the live edge with
     chat; a past broadcast stays paused where it was. */
  var inBackground = false, bgWasPlaying = false;
  function pauseForBackground() {
    if (!opts || inBackground) return;
    inBackground = true;
    bgWasPlaying = !video.paused;
    commitSeek();
    if (!video.paused) video.pause();            // VOD: the pause handler also stops downloading
    if (isVod()) { stopLoading(); Store.setResume(opts.vodId, position(), duration()); }  // (also when it was already paused)
    else if (hls) { hls.stopLoad(); loadingStopped = true; }
    clearInterval(saveTimer); clearTimeout(osdTimer); clearTimeout(retryTimer); clearTimeout(waitTimer);
    Chat.disconnect();
  }
  function resumeFromBackground() {
    if (!opts || !inBackground) return;
    inBackground = false;
    if (isVod()) {
      saveTimer = setInterval(function () { if (opts && !video.paused) Store.setResume(opts.vodId, video.currentTime, duration()); }, 10000);
      showOsd(true);
      return;
    }
    if (chatOn) Chat.connect(opts.channelId, opts.chatroomId);
    if (hls) {
      loadingStopped = false;
      hls.startLoad(-1);
      if (hls.liveSyncPosition) video.currentTime = hls.liveSyncPosition;
    }
    if (bgWasPlaying) play();
    showOsd();
  }

  function togglePause() {
    if (liveArmed) { goLive(); return; }
    if (!isVod()) { if (video.paused) play(); return; }
    if (commitSeek()) { play(); return; }
    if (video.paused) play(); else video.pause();
  }

  function handleKey(code) {
    if (!opts) return false;
    if (nextUp) {
      if (code === K.ENTER || code === K.PLAY || code === K.PLAYPAUSE) playNextNow();
      else if (Nav.isBack(code) || code === K.STOP) { hideNextUp(); exit(); }
      return true;
    }
    if (menuOpen) {
      if (code === K.UP) Nav.move('up');
      else if (code === K.DOWN) Nav.move('down');
      else if (code === K.LEFT) Nav.move('left');
      else if (code === K.RIGHT) Nav.move('right');
      else if (code === K.ENTER) { var f = Nav.getFocused(); if (f) f.click(); }
      else if (Nav.isBack(code)) closeMenu();
      return true;
    }
    // Bilgi çubuğu gizliyken ↑ ← → ilk basışta sadece çubuğu açar; işlem ikinci basışta yapılır.
    // (Yanlışlıkla sarma/duraklatma ya da kalite menüsü açılmasın. ⏪ ⏩ ⏯ ve OK her zaman doğrudan çalışır.)
    var wasHidden = !osdVisible();
    showOsd();
    if (wasHidden && (code === K.UP || code === K.LEFT || code === K.RIGHT)) return true;
    if (code === K.LEFT || code === K.RW || code === K.RIGHT || code === K.FF) {
      seekRepeat = seekKey === code && Date.now() - lastSeekAt < 600;  // the same key, still held
      seekKey = code;
    } else seekKey = null;
    switch (code) {
      case K.UP: openMenu(); break;
      case K.DOWN: toggleChat(); break;
      case K.LEFT: case K.RW: if (opts.kind === 'live') enterRewind(10); else seekBy(-1); break;
      case K.RIGHT: case K.FF: seekBy(1); break;
      case K.ENTER: case K.PLAYPAUSE: case K.SPACE: togglePause(); break;
      case K.PLAY: if (liveArmed) goLive(); else { commitSeek(); play(); } break;
      case K.PAUSE: if (isVod()) video.pause(); break;
      case K.STOP: exit(); break;
      default:
        if (!Nav.isBack(code)) return false;
        if (seekOrigin !== null && isVod()) cancelSeek(); else exit();
    }
    return true;
  }

  /* "Up next": the channel's next broadcast starts after a 10 s countdown; OK now, Back cancels. */
  var nextUp = null;
  function showNextUp(nv) {
    hideNextUp();
    nextUp = { v: nv, left: 10, timer: null };
    el('nextUpTitle').textContent = nv.title || '';
    el('nextUpCount').textContent = I18n.t('nextIn', { n: 10 });
    el('nextUp').classList.remove('hidden');
    hideStatus();
    showOsd(true);
    nextUp.timer = setInterval(function () {
      if (!nextUp) return;
      nextUp.left--;
      if (nextUp.left <= 0) { playNextNow(); return; }
      el('nextUpCount').textContent = I18n.t('nextIn', { n: nextUp.left });
    }, 1000);
  }
  function hideNextUp() {
    if (nextUp) clearInterval(nextUp.timer);
    nextUp = null;
    var n = document.getElementById('nextUp');
    if (n) n.classList.add('hidden');
  }
  function playNextNow() {
    var nv = nextUp && nextUp.v, go = opts && opts.playNext;
    hideNextUp();
    if (nv && go) go(nv); else exit();
  }
  var toastTimer = null;
  function toast(msg, ms) {
    var t = el('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, ms || 3500);
  }

  return { legacyTV: legacyTV, open: open, stop: stop, preload: preload, prefetch: prefetchManifest, prefetchVod: prefetchVod, handleKey: handleKey,
    pauseForBackground: pauseForBackground, resumeFromBackground: resumeFromBackground, toast: toast, isOpen: function () { return !!opts; } };
}());
