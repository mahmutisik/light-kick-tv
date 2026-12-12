/* Ekranlar: ana sayfa, arama, kanal (canlı + geçmiş yayınlar), oynatıcı. */
(function () {
  'use strict';
  var K = Nav.KEY;
  var stack = [], current = null, lastBackAt = 0;
  function now() { return window.performance && performance.now ? performance.now() : 0; }
  function toast(msg, ms) { if (window.Player) Player.toast(msg, ms); }
  // Stream languages offered in the filter (Kick language codes, shown in their own language).
  var LANGS = I18n.languages();
  // Profiles: the lists kept so far become the first profile's; the last used one is loaded.
  Store.initProfiles();  // none yet: the first one is created after the splash
  function loadFilter() {
    var f = Store.pget('filter', null);
    if (!f || !f.langs) {
      var old = Store.get('kickizle.lang', null);  // from the old Turkish/English tabs
      f = { langs: [old || I18n.getLang()], sort: 'featured' };
    }
    var known = LANGS.map(function (l) { return l.c; });
    f.langs = f.langs.filter(function (c) { return known.indexOf(c) >= 0; });
    if (f.sort !== 'viewers') f.sort = 'featured';
    f.hideMature = !!f.hideMature;  // off unless the profile turned it on
    return f;
  }
  var home = { filter: loadFilter(), cursor: null, items: [], hasMore: false, loading: false, seq: 0 };
  var draft = null, filterOpen = false, newsOpen = false, newsReturn = null;
  var chan = { slug: null, data: null, vods: [], seq: 0, watching: 0 };
  var cats = { page: 1, items: [], hasMore: false, loading: false, seq: 0 };  // games & categories list
  var cat = { data: null, cursor: null, items: [], hasMore: false, loading: false, seq: 0 };  // one category's streams
  var MAX_CARDS = 96;  // more cards than this fill up the TV's memory
  var searchSeq = 0, searchTimer = null, searchXhr = null;
  var followCache = { at: 0, key: '', items: [] }, followSeq = 0;

  function el(id) { return document.getElementById(id); }
  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  /* Lazy images: cards only remember their image URL (data-bg) and load it once they come near the
     visible part of their scroll area: up to ~1 screen below and a little above. Checked after each
     list update and each focus move, so it needs no IntersectionObserver and works on any engine. */
  function bg(node, url, fallback) {
    if (url) node.setAttribute('data-bg', String(url));
    if (url && fallback && fallback !== url) node.setAttribute('data-bg2', String(fallback));
  }
  function cssUrl(u) { return 'url("' + String(u).replace(/"/g, '%22') + '")'; }
  function loadBg(node) {
    var u = node.getAttribute('data-bg');
    if (!u) return;
    var f = node.getAttribute('data-bg2');
    // With a fallback, both are layers: the first on top; if it fails to load, the second shows.
    node.style.backgroundImage = cssUrl(u) + (f ? ', ' + cssUrl(f) : '');
    node.removeAttribute('data-bg');
    node.removeAttribute('data-bg2');
  }
  function scrollerOf(node) {
    while (node && node !== document && !(node.classList && node.classList.contains('scroller'))) node = node.parentNode;
    return node && node !== document ? node : null;
  }
  /* Far-off images are let go again: a decoded 640x360 thumbnail takes about 0.9 MB, so a list
     scrolled down to 96 cards would otherwise keep ~90 MB of pictures. Only images more than ~2
     screens away are released, and only after the list has moved ~1 screen since the last pass. */
  var FAR_PX = 2000, RECHECK_PX = 900;
  function checkLazy(sc) {
    if (!sc || splashOpen) return;  // image decoding waits until the splash is gone (TV CPU is busy then)
    var sr = sc.getBoundingClientRect();
    if (!sr.height) return;  // screen not visible yet; checked again when it is shown
    var nodes = sc.querySelectorAll('[data-bg]'), i, r;
    for (i = 0; i < nodes.length; i++) {
      r = nodes[i].getBoundingClientRect();
      if (r.height && r.bottom >= sr.top - 300 && r.top <= sr.bottom + 950) loadBg(nodes[i]);
    }
    var at = sc.scrollTop, last = sc.getAttribute('data-unload-at');
    if (last !== null && Math.abs(at - Number(last)) < RECHECK_PX) return;
    sc.setAttribute('data-unload-at', String(at));
    var shown = sc.querySelectorAll('[style*="background-image"]');
    for (i = 0; i < shown.length; i++) {
      r = shown[i].getBoundingClientRect();
      if (r.height && (r.bottom < sr.top - FAR_PX || r.top > sr.bottom + FAR_PX)) unloadBg(shown[i]);
    }
  }
  function observeImages(container) {
    var sc = scrollerOf(container);
    if (sc) checkLazy(sc);
    else { var nodes = container.querySelectorAll('[data-bg]'); for (var i = 0; i < nodes.length; i++) loadBg(nodes[i]); }
  }
  function avatar(pic, name) {
    var av = make('span', 'avatar');
    if (pic) bg(av, pic); else { av.textContent = String(name || '?').charAt(0).toUpperCase(); av.className += ' initial'; }
    return av;
  }

  /* ---------- Ekran yığını ---------- */
  function showScreen(id, preferred) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) screens[i].classList.toggle('hidden', screens[i].id !== id);
    current = id;
    el('topbar').classList.toggle('hidden', id === 'player' || id === 'profiles' || id === 'profileEdit');
    el('btnFollowed').classList.toggle('active', id === 'followed');
    el('btnSearch').classList.toggle('active', id === 'search');
    updateBarClock();
    el('btnCategories').classList.toggle('active', id === 'categories' || id === 'category');
    el('btnSettings').classList.toggle('active', id === 'settings');
    Nav.setScope(el(id), preferred);
    var scs = el(id).querySelectorAll('.scroller');
    for (var j = 0; j < scs.length; j++) checkLazy(scs[j]);
  }
  function go(id) {
    // Each screen is one page that gets refilled (one channel page, one category page...), so it can
    // only be in the history once: opening it again drops its earlier entry and what came after.
    for (var i = 0; i < stack.length; i++) if (stack[i].id === id) { stack.length = i; break; }
    if (current) stack.push({ id: current, focus: Nav.getFocused() });
    showScreen(id);
    var f = Nav.getFocused(), own = firstFocusable(el(id));
    wantContent = own ? null : id;  // still loading: arrows wait, and focus moves in once there is something
    if (own && (!f || !el(id).contains(f))) Nav.focus(own);
  }
  var wantContent = null;
  /* Clock in the top bar (local time, the interface language's format), refreshed every 20 s. */
  function updateBarClock() {
    var d = new Date(), t;
    try { t = d.toLocaleTimeString(I18n.locale(), { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { t = (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
    el('barClock').textContent = t;
  }
  function firstFocusable(box) {
    var all = box.querySelectorAll('.focusable');
    for (var i = 0; i < all.length; i++) if (all[i].offsetWidth) return all[i];
    return null;
  }
  /* The bar: the logo goes home (closing the screens on the way), the others open their screen
     (or, if it is already open, stay). */
  function goHome() { var guard = 10; while (current !== 'home' && current !== 'player' && stack.length && guard--) back(); }
  function back() {
    if (!stack.length) { tryExit(); return; }
    if (current === 'player') clearTimeout(releaseTimer);
    if (current === 'channel') { stopWatch(); chan.seq++; }  // late answers for the closed page are ignored
    // The screen being closed lets go of its images (they reload lazily if it is opened again).
    if (current !== 'player') { var scs = el(current).querySelectorAll('.scroller'); for (var i = 0; i < scs.length; i++) unloadImages(scs[i]); }
    var prev = stack.pop(), preferred = prev.focus;
    if (prev.id === 'home') {
      if (homeStale) {
        // Watched for a while: the old list was released; load a fresh one and start at the top.
        homeStale = false;
        renderRecent();
        renderContinue();
        showScreen('home', el('btnFilter'));
        loadLive(true);
        return;
      }
      // Son izlenenler / takip listesi değişmiş olabilir: yeniden çiz, odağı aynı yerde tut.
      var path = focusPath(prev.focus);
      renderRecent();
      renderContinue();
      if (!preferred || !document.body.contains(preferred)) preferred = fromPath(path);
    }
    wantContent = null;
    showScreen(prev.id, preferred);
    if (prev.id === 'channel') { refreshVodProgress(); updateFollowBtn(); }
    else if (prev.id === 'settings') renderSettings();
    else if (prev.id === 'profiles') renderProfiles(prev.focus);
    else if (prev.id === 'followed') loadFollowed(false);
    else if (prev.id === 'home') { setTimeout(maybeShowNews, 300); checkRecentLive(); refreshFollowCount(); }
  }

  /* Memory while watching: after RELEASE_MS in the player, the screens behind it give up their
     images (the home list is dropped and reloaded fresh on return, since its thumbnails, viewer
     counts and live streams are outdated by then anyway). A short look into a stream keeps
     everything as it was. */
  var RELEASE_MS = 120000, releaseTimer = null, homeStale = false;
  function enteredPlayer() {
    clearTimeout(releaseTimer);
    // Release browsing thumbnails before the legacy TV allocates its video buffers.
    if (window.Player && Player.legacyTV) releaseBackground();
    else releaseTimer = setTimeout(releaseBackground, RELEASE_MS);
  }
  function releaseBackground() {
    if (current !== 'player') return;
    home.seq++;  // cancel a page that may still be loading
    home.items = []; home.cursor = null; home.hasMore = false; home.loading = false;
    el('liveGrid').innerHTML = '';
    homeStale = true;
    // Other screens keep their cards (and the focus position); only their images are let go and
    // reload lazily from the browser cache when the screen is shown again.
    ['channelScroll', 'searchScroll', 'homeScroll', 'settingsScroll', 'categoriesScroll', 'categoryScroll', 'followedScroll'].forEach(function (id) { unloadImages(el(id)); });
  }
  function unloadImages(container) {
    var nodes = container.querySelectorAll('[style*="background-image"]');
    for (var i = 0; i < nodes.length; i++) unloadBg(nodes[i]);
    container.removeAttribute('data-unload-at');
  }
  /* Give an image back: its URL returns to data-bg, so it loads again when it comes near. */
  function unloadBg(node) {
    var re = /url\(["']?([^"')]+)["']?\)/g, m1 = re.exec(node.style.backgroundImage), m2 = m1 && re.exec(node.style.backgroundImage);
    if (!m1) return;
    node.setAttribute('data-bg', m1[1]);
    if (m2) node.setAttribute('data-bg2', m2[1]);
    node.style.backgroundImage = '';
  }
  function focusPath(node) {
    if (!node || !node.parentNode || !node.parentNode.id) return null;
    return { parent: node.parentNode.id, idx: Array.prototype.indexOf.call(node.parentNode.children, node) };
  }
  function fromPath(p) {
    var c = p && el(p.parent);
    if (!c || !c.children.length) return null;
    return c.children[Math.min(p.idx, c.children.length - 1)];
  }
  /* Bir kapsayıcıyı yeniden çizerken içindeki odağı koru. */
  function redrawKeepFocus(container, draw) {
    var f = Nav.getFocused(), inside = f && container.contains(f), path = inside ? focusPath(f) : null;
    draw();
    if (inside) {
      var target = fromPath(path);
      if (target) Nav.focus(target); else if (current) Nav.setScope(el(current));
    }
  }
  function tryExit() {
    var now = Date.now();
    if (now - lastBackAt < 2500) {
      try { tizen.application.getCurrentApplication().exit(); } catch (e) {}
      return;
    }
    lastBackAt = now;
    toast(I18n.t('exitHint'));
  }

  /* Kick's times: "2026-11-28 16:34:52" (UTC) or ISO with a zone. -> ms, or NaN */
  function parseTime(s) {
    if (!s) return NaN;
    s = String(s);
    return new Date(s.replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')).getTime();
  }
  /* How long a live stream has been on: "2 h 15 m" style, in the interface language. */
  function liveFor(started) {
    var mins = Math.floor((Date.now() - parseTime(started)) / 60000);
    if (!(mins >= 1)) return '';
    var h = Math.floor(mins / 60);
    return h ? I18n.t('durHM', { h: h, m: mins % 60 }) : I18n.t('durM', { m: mins });
  }

  /* ---------- Kartlar ---------- */
  function liveCard(x) {
    var c = make('div', 'card focusable'), th = make('div', 'thumb');
    bg(th, x.thumb);
    th.appendChild(make('span', 'badge live', I18n.t('live')));
    if (x.isMature) th.appendChild(make('span', 'badge mature', I18n.t('matureBadge')));
    th.appendChild(make('span', 'corner', '● ' + I18n.t('viewers', { n: I18n.number(x.viewers) })));
    var on = liveFor(x.started);
    if (on) th.appendChild(make('span', 'corner left', on));
    c.appendChild(th);
    var body = make('div', 'card-body');
    body.appendChild(make('div', 'card-title', x.title));
    var sub = make('div', 'card-sub');
    sub.appendChild(make('b', '', x.name));
    if (x.category) sub.appendChild(document.createTextNode(' · ' + x.category));
    body.appendChild(sub);
    c.appendChild(body);
    c.setAttribute('data-slug', x.slug);
    c.onclick = function () { openChannel(x.slug, true); };
    warmOnDwell(c, x.slug, true);
    return c;
  }
  /* Focused for a moment (0.6 s): fetch the channel and its past broadcasts (kept 2 min, so its page
     opens complete at once) and, for a live card, its stream's playlists (so "Watch live" starts
     fast). Two small requests, only after a pause on the card. */
  function warmOnDwell(c, slug, live) {
    c.onfocusnav = function () {
      clearTimeout(liveWarmTimer);
      liveWarmTimer = setTimeout(function () {
        if (Nav.getFocused() !== c) return;
        Api.channel(slug, function (err, ch) {
          if (live && !err && ch.live && Date.now() - ch.fetchedAt < 90000) Player.prefetch(ch.playbackUrl);
        });
        Api.videos(slug, function () {});
      }, 600);
    };
  }
  function channelCard(x) {
    var c = make('div', 'card focusable');
    c.appendChild(avatar(x.pic, x.name));
    var body = make('div', 'card-body');
    var title = make('div', 'card-title', x.name);
    if (x.live) { title.appendChild(document.createTextNode(' ')); title.appendChild(make('span', 'badge live', I18n.t('live'))); }
    body.appendChild(title);
    body.appendChild(make('div', 'card-sub', I18n.t('followers', { n: I18n.number(x.followers) })));
    c.appendChild(body);
    c.onclick = function () { openChannel(x.slug, x.live); };
    warmOnDwell(c, x.slug, false);
    return c;
  }
  function vodDate(s) {
    var d = new Date(String(s).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'));
    if (isNaN(d.getTime())) return '';
    var days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d.getTime()).setHours(0, 0, 0, 0)) / 86400000);
    if (days <= 0) return I18n.t('today');
    if (days === 1) return I18n.t('yesterday');
    if (days < 7) return I18n.t('daysAgo', { n: days });
    try { return d.toLocaleDateString(I18n.locale(), { day: 'numeric', month: 'short', year: 'numeric' }); }
    catch (e) { return d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear(); }
  }
  function fmtDur(s) {
    s = Math.floor(s || 0);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') + m : m) + ':' + (x < 10 ? '0' : '') + x;
  }
  function vodCard(v, onHome) {
    var c = make('div', 'card focusable'), th = make('div', 'thumb');
    bg(th, v.thumb, v.thumbFallback);
    if (v.ongoing) th.appendChild(make('span', 'badge ongoing', I18n.t('ongoing')));
    else if (v.duration) th.appendChild(make('span', 'corner', fmtDur(v.duration)));
    // Came out since your last visit to this channel (and not started yet): NEW.
    if (!onHome && !v.ongoing && chan.since && parseTime(v.created) > chan.since && !Store.getResume(v.id) && !Store.isWatched(v.id))
      th.appendChild(make('span', 'badge new', I18n.t('newBadge')));
    showProgress(th, v);
    c.appendChild(th);
    var body = make('div', 'card-body');
    body.appendChild(make('div', 'card-title', v.title));
    var sub = make('div', 'card-sub'), parts = [vodDate(v.created)];
    if (onHome) { sub.appendChild(make('b', '', v.channel)); parts.unshift(''); }
    else {
      if (v.views) parts.push(I18n.t('views', { n: I18n.number(v.views) }));
      if (v.category) parts.push(v.category);
    }
    sub.appendChild(document.createTextNode(parts.join(' · ')));
    body.appendChild(sub);
    c.appendChild(body);
    c.onclick = function () { playVod(v); };
    // Focused for a moment: get its video address and playlists ready (not the playlists of a
    // running stream: its list still grows).
    c.onfocusnav = function () {
      clearTimeout(vodWarmTimer);
      vodWarmTimer = setTimeout(function () {
        if (Nav.getFocused() !== c) return;
        Api.vodSource(v, function (src) { if (src && !v.ongoing && Nav.getFocused() === c) Player.prefetchVod(src); });
      }, 350);
    };
    return c;
  }
  var vodWarmTimer = null;
  function categoryCard(x) {
    var c = make('div', 'card focusable'), th = make('div', 'cat-thumb');
    bg(th, x.banner);
    c.appendChild(th);
    var body = make('div', 'card-body');
    body.appendChild(make('div', 'card-title', x.name));
    body.appendChild(make('div', 'card-sub', x.viewers ? I18n.t('viewers', { n: I18n.number(x.viewers) }) : '\u00a0'));
    c.appendChild(body);
    c.onclick = function () { openCategory(x); };
    return c;
  }
  function clipCard(v) {
    var c = make('div', 'card focusable'), th = make('div', 'thumb');
    bg(th, v.thumb);
    if (v.duration) th.appendChild(make('span', 'corner', fmtDur(v.duration)));
    c.appendChild(th);
    var body = make('div', 'card-body');
    body.appendChild(make('div', 'card-title', v.title));
    var parts = [vodDate(v.created)];
    if (v.views) parts.push(I18n.t('views', { n: I18n.number(v.views) }));
    if (v.category) parts.push(v.category);
    body.appendChild(make('div', 'card-sub', parts.join(' · ')));
    c.appendChild(body);
    c.onclick = function () { playClip(v); };
    return c;
  }
  /* Load the next page when the focus gets near the end of a growing grid. */
  var liveWarmTimer = null;
  function pagedCard(card, grid, state, loadMore) {
    var warm = card.onfocusnav;
    card.onfocusnav = function () {
      if (warm) warm();
      var cards = grid.children, idx = Array.prototype.indexOf.call(cards, card);
      if (state.hasMore && !state.loading && idx >= cards.length - 6) loadMore();
    };
    return card;
  }
  /* Where you are in a past broadcast (green bar); watched to the end: a full bar and a label. */
  function showProgress(th, v) {
    var bar = th.querySelector('.resume'), tag = th.querySelector('.badge.watched');
    var r = Store.getResume(v.id), d = r && (r.d || v.duration), watched = !v.ongoing && Store.isWatched(v.id);
    var pct = r && r.t && d ? Math.min(100, r.t / d * 100) : watched ? 100 : 0;
    if (pct) {
      if (!bar) { bar = make('div', 'resume'); th.appendChild(bar); }
      bar.style.width = pct + '%';
    } else if (bar) th.removeChild(bar);
    if (watched && !tag) th.appendChild(make('span', 'badge watched', I18n.t('watched')));
    else if (!watched && tag) th.removeChild(tag);
    var fresh = th.querySelector('.badge.new');
    if (fresh && (pct || watched)) th.removeChild(fresh);
  }
  function retryButton(fn) {
    var b = make('button', 'btn focusable', I18n.t('loadFailed'));
    b.onclick = fn;
    return b;
  }

  /* ---------- Ana sayfa ---------- */
  function renderRecent() {
    var list = Store.recent(), wrap = el('recentWrap'), box = el('recentList');
    box.innerHTML = '';
    wrap.classList.toggle('hidden', !list.length);
    list.forEach(function (x) {
      var chip = make('div', 'chip focusable' + (recentLive.on[x.slug] ? ' is-live' : ''));
      chip.setAttribute('data-slug', x.slug);
      chip.appendChild(avatar(x.pic, x.name));
      chip.appendChild(make('span', '', x.name));
      chip.onclick = function () { openChannel(x.slug, false); };
      warmOnDwell(chip, x.slug, false);
      box.appendChild(chip);
    });
    observeImages(box);
  }
  /* Recently watched channels that are live now get a red dot. At most one small request per
     channel, at most once a minute, and only on the home screen after start-up. */
  var recentLive = { on: {}, at: 0, seq: 0 };
  function checkRecentLive() {
    var list = Store.recent();
    if (splashOpen || current !== 'home' || !list.length || Date.now() - recentLive.at < 60000) return;
    var my = ++recentLive.seq, res = {}, idx = 0, active = 0, finished = 0, ask = [];
    recentLive.at = Date.now();
    // Already known without asking: channels in the home stream list are live; followed channels
    // were just checked for the "followed live" row (live ones listed, the others offline).
    var inHome = {}, followFresh = Date.now() - followCache.at < 60000, followed = {}, followLive = {};
    if (Date.now() - (home.at || 0) < 120000) home.items.forEach(function (x) { inHome[x.slug] = true; });
    if (followFresh) {
      followCache.key.split(',').forEach(function (sl) { if (sl && !(followCache.failed || {})[sl]) followed[sl] = true; });
      followCache.items.forEach(function (x) { followLive[x.slug] = true; });
    }
    list.forEach(function (x) {
      if (inHome[x.slug] || followLive[x.slug]) res[x.slug] = true;
      else if (followed[x.slug]) res[x.slug] = false;
      else ask.push(x.slug);
    });
    function show() {
      recentLive.on = res;
      var chips = el('recentList').children;
      for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('is-live', !!res[chips[i].getAttribute('data-slug')]);
    }
    if (!ask.length) { show(); return; }
    function next() {
      while (active < 10 && idx < ask.length) {
        active++;
        (function (slug) {
          Api.livestream(slug, function (err, ls) {
            active--; finished++;
            if (my !== recentLive.seq) return;
            res[slug] = !err && !!ls;
            if (finished < ask.length) { next(); return; }
            show();
          });
        }(ask[idx++]));
      }
    }
    next();
  }
  /* "Continue watching": the last 4 half-watched past broadcasts, one row. */
  function renderContinue() {
    var list = Store.continueList(4), grid = el('continueGrid');
    el('continueWrap').classList.toggle('hidden', !list.length);
    redrawKeepFocus(grid, function () {
      grid.innerHTML = '';
      list.forEach(function (v) { grid.appendChild(vodCard(v, true)); });
    });
    observeImages(grid);
  }
  function langName(c) { for (var i = 0; i < LANGS.length; i++) if (LANGS[i].c === c) return LANGS[i].n; return c; }
  function langsSummary(f) {
    return !f.langs.length ? I18n.t('allLangsShort')
      : f.langs.length <= 2 ? f.langs.map(langName).join(', ')
      : langName(f.langs[0]) + ', ' + langName(f.langs[1]) + ' +' + (f.langs.length - 2);
  }
  function filterSummary(f) {
    return langsSummary(f) + '  ·  ' + I18n.t(f.sort === 'viewers' ? 'sortViewers' : 'sortFeatured') +
      (f.hideMature ? '  ·  ' + I18n.t('matureHiddenShort') : '');
  }
  function renderHomeHeader() {
    el('filterSummary').textContent = filterSummary(home.filter);
    el('liveTitle').textContent = I18n.t('liveStreams') + '  ·  ' + filterSummary(home.filter);
  }

  /* ---------- Stream filter ----------
     The panel edits a copy (draft). Nothing is fetched while choosing; "Apply" reloads the list
     once, and only if something actually changed. Back / "Cancel" throws the draft away. */
  function openFilter() {
    draft = { langs: home.filter.langs.slice(), sort: home.filter.sort, hideMature: home.filter.hideMature };
    filterOpen = true;
    renderFilter();
    el('filterLayer').classList.remove('hidden');
    Nav.setScope(el('filterLayer'), el('filterLangs').querySelector('.active') || null);
  }
  function renderFilter() {
    var langsBox = el('filterLangs'), sortBox = el('filterSort');
    function chip(label, active, onClick) {
      var b = make('button', 'pill focusable' + (active ? ' active' : ''), (active ? '\u2713  ' : '') + label);
      b.onclick = function () { onClick(); renderFilter(); };
      return b;
    }
    redrawKeepFocus(langsBox, function () {
      langsBox.innerHTML = '';
      langsBox.appendChild(chip(I18n.t('allLanguages'), !draft.langs.length, function () { draft.langs = []; }));
      LANGS.forEach(function (l) {
        langsBox.appendChild(chip(l.n, draft.langs.indexOf(l.c) >= 0, function () {
          var i = draft.langs.indexOf(l.c);
          if (i >= 0) draft.langs.splice(i, 1); else draft.langs.push(l.c);
        }));
      });
    });
    redrawKeepFocus(sortBox, function () {
      sortBox.innerHTML = '';
      sortBox.appendChild(chip(I18n.t('sortFeatured'), draft.sort === 'featured', function () { draft.sort = 'featured'; }));
      sortBox.appendChild(chip(I18n.t('sortViewers'), draft.sort === 'viewers', function () { draft.sort = 'viewers'; }));
    });
    var contentBox = el('filterContent');
    redrawKeepFocus(contentBox, function () {
      contentBox.innerHTML = '';
      contentBox.appendChild(chip(I18n.t('hideMature'), draft.hideMature, function () { draft.hideMature = !draft.hideMature; }));
    });
    el('filterHint').textContent = !draft.langs.length && draft.sort === 'featured' ? I18n.t('featuredAllNote') : I18n.t('filterHint');
  }
  function closeFilter(apply) {
    filterOpen = false;
    el('filterLayer').classList.add('hidden');
    var cur = home.filter, next = draft;
    draft = null;
    var changed = apply && (next.sort !== cur.sort || next.hideMature !== cur.hideMature || next.langs.slice().sort().join() !== cur.langs.slice().sort().join());
    if (changed) {
      home.filter = next;
      Store.pset('filter', next);
      renderHomeHeader();
      loadLive(true);
      if (current === 'category' && cat.data) { el('catSub').textContent = langsSummary(home.filter); loadCategoryLive(true); }
    }
    Nav.setScope(el(current), el('btnFilter'));
    maybeShowNews();
  }

  /* ---------- Followed channels ----------
     Every followed channel: the live ones first (most watched first), then the others with when
     they were last live (most recent first). Live checks: one small request per channel, 4 at a
     time, reused for a minute. "Last live" comes from the latest past broadcast and is remembered
     per profile (asked again after 6 hours; a channel seen live counts as live now). */
  var followedEdit = false;
  function openFollowed() {
    if (current === 'followed') return;
    followedEdit = false;
    go('followed');
    loadFollowed(false);
  }
  /* How long ago: minutes / hours within a day, then "Yesterday", "3 days ago", a date. */
  function agoText(ts) {
    var m = Math.floor((Date.now() - ts) / 60000);
    if (m < 60) return I18n.t('minutesAgo', { n: Math.max(1, m) });
    if (m < 1440) return I18n.t('hoursAgo', { n: Math.floor(m / 60) });
    return vodDate(new Date(ts).toISOString());
  }
  function lastLiveText(ts) {
    return ts ? I18n.t('lastLive', { t: agoText(ts) }) : I18n.t('offline');
  }
  function followOffCard(f, ts) {
    var c = make('div', 'card focusable');
    c.setAttribute('data-slug', f.slug);
    c.appendChild(avatar(f.pic, f.name));
    var body = make('div', 'card-body');
    body.appendChild(make('div', 'card-title', f.name));
    body.appendChild(make('div', 'card-sub', lastLiveText(ts)));
    c.appendChild(body);
    c.onclick = function () { openChannel(f.slug, false); };
    warmOnDwell(c, f.slug, false);
    return c;
  }
  function drawFollowedScreen(live, off) {
    var last = Store.pget('lastlive', {}) || {}, liveBox = el('followedLive'), offBox = el('followedOff');
    off = off.slice().sort(function (a, b) { return (last[b.slug] || 0) - (last[a.slug] || 0); });
    redrawKeepFocus(liveBox, function () {
      liveBox.innerHTML = '';
      live.forEach(function (x) { liveBox.appendChild(liveCard(x)); });
    });
    redrawKeepFocus(offBox, function () {
      offBox.innerHTML = '';
      off.forEach(function (f) { offBox.appendChild(followOffCard(f, last[f.slug])); });
    });
    // Edit mode: every card says "Unfollow" and OK does it.
    if (followedEdit) {
      [liveBox, offBox].forEach(function (box) {
        for (var i = 0; i < box.children.length; i++) (function (card) {
          var slug = card.getAttribute('data-slug'), name = (card.querySelector('.card-title') || card).textContent;
          if (live.some(function (x) { return x.slug === slug; })) name = (card.querySelector('.card-sub b') || card).textContent;
          card.appendChild(make('div', 'unfollow-mark', '\u2715  ' + I18n.t('unfollowShort')));
          card.onclick = function () { unfollowFromList(slug, name, card); };
        }(box.children[i]));
      });
    }
    var any = live.length || off.length;
    el('btnFollowedEdit').classList.toggle('hidden', !any);
    el('btnFollowedEdit').textContent = I18n.t(followedEdit ? 'done' : 'editFollows');
    if (!any && followedEdit) followedEdit = false;
    el('followedLiveWrap').classList.toggle('hidden', !live.length);
    el('followedOffWrap').classList.toggle('hidden', !off.length);
    el('followedNote').textContent = live.length || off.length ? '' : I18n.t('noFollows');
    updateFollowCount();
    observeImages(el('followedScroll'));
    focusInto('followed', liveBox.children[0] || offBox.children[0]);
  }
  function unfollowFromList(slug, name, card) {
    var box = card.parentNode, idx = Array.prototype.indexOf.call(box.children, card);
    Store.unfollow(slug);
    toast(I18n.t('unfollowedToast', { name: name }));
    var keep = function (x) { return x.slug !== slug; };
    followCache.items = (followCache.items || []).filter(keep);
    followCache.off = (followCache.off || []).filter(keep);
    followCache.key = Store.follows().map(function (x) { return x.slug; }).join(',');
    drawFollowedScreen(followCache.items, followCache.off);
    // Stay where you were: the next card in the same list, else the one before, else the Edit button.
    var next = box.children[idx] || box.children[idx - 1] || el('followedLive').children[0] || el('followedOff').children[0];
    Nav.focus(next || el('btnHome'));  // nothing left to show: the top bar
  }
  function loadFollowed(force, quiet) {
    var list = Store.follows(), key = list.map(function (x) { return x.slug; }).join(',');
    if (!list.length) {
      followCache = { at: Date.now(), key: '', items: [], failed: {}, off: [] };
      drawFollowedScreen([], []);
      return;
    }
    if (!force && followCache.key === key && followCache.off && Date.now() - followCache.at < 60000) {
      drawFollowedScreen(followCache.items, followCache.off);
      fetchLastLive(followSeq, followCache.off);  // the home screen's quiet check doesn't look these up
      return;
    }
    var my = ++followSeq, live = [], off = [], failed = {}, idx = 0, active = 0, finished = 0;
    if (!quiet && !el('followedLive').children.length && !el('followedOff').children.length) el('followedNote').textContent = I18n.t('loading');
    function next() {
      while (active < 10 && idx < list.length) {
        active++;
        (function (f) {
          Api.livestream(f.slug, function (err, ls) {
            active--; finished++;
            if (my !== followSeq) return;
            if (err) failed[f.slug] = true;
            if (!err && ls) live.push({ slug: f.slug, name: f.name, pic: f.pic, title: ls.title, viewers: ls.viewers, category: ls.category, thumb: ls.thumb, started: ls.started, isMature: ls.isMature });
            else off.push(f);
            if (finished < list.length) { next(); return; }
            live.sort(function (a, b) { return b.viewers - a.viewers; });
            var last = Store.pget('lastlive', {}) || {};
            live.forEach(function (x) { last[x.slug] = Date.now(); });  // live now
            Store.pset('lastlive', last);
            // Offline at the last check (in this profile, same list) and live now: say so.
            var was = {}, prev = followCache;
            if (prev.off && prev.key === key) prev.off.forEach(function (x) { if (!(prev.failed || {})[x.slug]) was[x.slug] = true; });
            var started = live.filter(function (x) { return was[x.slug]; });
            followCache = { at: Date.now(), key: key, items: live, failed: failed, off: off };
            updateFollowCount();
            if (started.length) showLiveNotice(started);
            if (current === 'followed') drawFollowedScreen(live, off);
            if (!quiet) fetchLastLive(my, off);
          });
        }(list[idx++]));
      }
    }
    next();
  }
  function fetchLastLive(my, off) {
    var last = Store.pget('lastlive', {}) || {}, now = Date.now();
    var ask = off.filter(function (f) { return !last[f.slug] || now - last[f.slug] > 6 * 3600000; });
    var idx = 0, active = 0, done = 0, changed = false;
    function step() {
      while (active < 6 && idx < ask.length) {
        active++;
        (function (f) {
          Api.videos(f.slug, function (err, vods) {
            active--; done++;
            if (my !== followSeq) return;
            var v = !err && vods && vods[0];
            if (v) {
              var end = parseTime(v.created) + (v.duration || 0) * 1000;
              if (end > 0 && end !== last[f.slug]) { last[f.slug] = end; changed = true; }
            }
            if (done < ask.length) { step(); return; }
            if (changed) { Store.pset('lastlive', last); if (current === 'followed') drawFollowedScreen(followCache.items, followCache.off || off); }
          });
        }(ask[idx++]));
      }
    }
    if (ask.length) step();
  }

  /* ---------- Profiles ---------- */
  var profilesManage = false, loadedProfile = Store.profileId(), editId = null, editAvatar = 1;
  function avatarSrc(n) { return 'img/avatars/a' + (n >= 1 && n <= 10 ? n : 1) + '.svg'; }
  function profileById(id) { var l = Store.profiles(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function updateBarAvatar() {
    var p = Store.profile(), src = avatarSrc(p ? p.avatar : 1);
    el('barAvatar').src = src;
    el('setAvatar').src = src;
    el('setName').textContent = p ? p.name : '';
  }
  /* Who's watching: after the splash (the first screen; Back exits) or from Settings (Back returns). */
  function showProfiles(fromApp) {
    profilesManage = false;
    if (fromApp) go('profiles'); else { stack = []; showScreen('profiles'); }
    var hint = document.createElement('div');  // start on the current profile
    hint.setAttribute('data-id', String(Store.profileId()));
    renderProfiles(hint);
  }
  function renderProfiles(focus) {
    var box = el('profileList'), list = Store.profiles(), cur = Store.profileId(), want = null;
    var f = focus || Nav.getFocused(), keepId = f && f.getAttribute ? f.getAttribute('data-id') : null;
    box.innerHTML = '';
    list.forEach(function (p) {
      var t = make('div', 'profile-tile focusable' + (p.id === cur ? ' current' : ''));
      t.setAttribute('data-id', String(p.id));
      var img = make('img'); img.src = avatarSrc(p.avatar); img.alt = '';
      t.appendChild(img);
      if (profilesManage) {
        var mark = make('div', 'edit-mark');
        mark.innerHTML = '<svg viewBox="0 0 24 24" width="72" height="72"><path fill="#fff" d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25Zm17.7-10.2a1 1 0 0 0 0-1.42l-2.33-2.33a1 1 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.83-1.83Z"/></svg>';
        t.appendChild(mark);
      }
      t.appendChild(make('div', 'profile-name', p.name));
      t.onclick = function () { if (profilesManage) openProfileEdit(p.id); else selectProfile(p.id); };
      box.appendChild(t);
      if (keepId ? keepId === String(p.id) : p.id === cur) want = t;
    });
    if (list.length < Store.MAX_PROFILES) {
      var add = make('div', 'profile-tile profile-add focusable');
      add.setAttribute('data-id', 'add');
      add.appendChild(make('div', 'add-box', '+'));
      add.appendChild(make('div', 'profile-name', I18n.t('addProfile')));
      add.onclick = function () { openProfileEdit(null); };
      box.appendChild(add);
      if (keepId === 'add') want = add;
    }
    el('btnManageProfiles').textContent = I18n.t(profilesManage ? 'done' : 'manageProfiles');
    if (current === 'profiles') Nav.setScope(el('profiles'), f === el('btnManageProfiles') ? f : want || box.children[0]);
  }
  function selectProfile(id) {
    var p = profileById(id);
    if (p && p.pin) askProfilePin(p, function () { enterProfile(id); });
    else enterProfile(id);
  }
  function enterProfile(id) {
    var changed = id !== loadedProfile;
    Store.useProfile(id);
    loadedProfile = id;
    stack = [];
    // First the language (a profile without a saved filter takes its streams' language from it).
    // Each profile keeps its interface language (a new one starts with the current one).
    var lang = Store.pget('lang', null), langChanged = false;
    if (!lang) Store.pset('lang', I18n.getLang());
    else if (lang !== I18n.getLang()) { I18n.setLang(lang); langChanged = true; cats.items = []; }
    var sameList = false;
    if (changed) {
      var nf = loadFilter();
      sameList = !langChanged && home.items.length > 0 && Date.now() - (home.at || 0) < 120000 && JSON.stringify(nf) === JSON.stringify(home.filter);
      home.filter = nf;
      followCache = { at: 0, key: '', items: [] };
      recentLive.on = {};
      el('searchInput').value = ''; el('searchGrid').innerHTML = ''; el('searchCats').innerHTML = '';
      el('searchCatWrap').classList.add('hidden'); el('searchChanTitle').classList.add('hidden');
      el('followedLive').innerHTML = ''; el('followedOff').innerHTML = '';
      cats.items = [];  // drawn again with this profile's 18+ setting (from the copy kept on the TV)
    }
    recentLive.at = 0;
    updateBarAvatar();
    renderHomeHeader();
    renderRecent();
    renderContinue();
    showScreen('home', el('btnSearch'));
    if (((changed && !sameList) || langChanged || homeStale)) { homeStale = false; loadLive(true); }
    setTimeout(maybeShowNews, 400);
    checkRecentLive();
    if (Store.continueList(1).length) setTimeout(Player.preload, 3000);
    refreshFollowCount();
  }
  /* "Profile N" with the smallest N no other profile is called. */
  function freeProfileName() {
    var names = {};
    Store.profiles().forEach(function (p) { names[p.name] = true; });
    for (var n = 1; n <= 9; n++) if (!names[I18n.t('profileN', { n: n })]) return I18n.t('profileN', { n: n });
    return I18n.t('profileN', { n: Store.profiles().length + 1 });
  }
  function nextFreeAvatar() {
    var used = {};
    Store.profiles().forEach(function (p) { used[p.avatar] = true; });
    for (var n = 1; n <= 10; n++) if (!used[n]) return n;
    return 1;
  }
  function openProfileEdit(id) {
    var p = id ? profileById(id) : null;
    if (p && p.pin) askProfilePin(p, function () { openProfileEditNow(id); });
    else openProfileEditNow(id);
  }
  var editPin = null;
  function renderPinRow() {
    el('pinState').textContent = I18n.t(editPin ? 'pinOn' : 'pinNone');
    el('btnPinSet').textContent = I18n.t(editPin ? 'pinChange' : 'pinAdd');
    el('btnPinRemove').classList.toggle('hidden', !editPin);
  }
  /* New PIN: entered twice; the profile keeps it once saved. */
  function setPin() {
    askPin(I18n.t('pinNew'), null, function (first) {
      askPin(I18n.t('pinConfirm'), null, function (again) {
        if (again !== first) { setPin(); el('pinMsg').textContent = I18n.t('pinMismatch'); return; }  // both entries again
        editPin = first; renderPinRow(); Nav.focus(el('btnPinSet'));
      });
    });
  }
  /* First start (no profile yet): the editor asks for a name and a picture; an update from before
     profiles says its lists move into this profile. */
  var setupMode = false;
  function openSetup() {
    setupMode = true;
    openProfileEditNow(null);
  }
  function openProfileEditNow(id) {
    var p = id ? profileById(id) : null, count = Store.profiles().length;
    if (!p && count >= Store.MAX_PROFILES) { toast(I18n.t('profileLimit', { n: Store.MAX_PROFILES })); return; }
    editId = p ? p.id : null;
    editAvatar = p ? p.avatar : nextFreeAvatar();
    el('profileEditTitle').textContent = I18n.t(setupMode ? 'setupTitle' : p ? 'editProfile' : 'newProfile');
    var note = el('profileEditNote');
    note.textContent = setupMode ? I18n.t(Store.hasLegacy() ? 'setupUpgrade' : 'setupNew') : '';
    note.classList.toggle('hidden', !setupMode);
    el('btnProfileSave').textContent = I18n.t(setupMode ? 'setupStart' : 'save');
    el('btnProfileCancel').classList.toggle('hidden', setupMode);
    el('profileName').value = setupMode ? '' : p ? p.name : freeProfileName();
    el('profileName').placeholder = freeProfileName();
    el('btnProfileDelete').classList.toggle('hidden', !p || count <= 1);
    editPin = p ? p.pin || null : null;
    renderPinRow();
    var grid = el('avatarGrid');
    grid.innerHTML = '';
    for (var n = 1; n <= 10; n++) {
      (function (n) {
        var b = make('div', 'avatar-pick focusable' + (n === editAvatar ? ' active' : ''));
        var img = make('img'); img.src = avatarSrc(n); img.alt = '';
        b.appendChild(img);
        b.onclick = function () {
          editAvatar = n;
          var all = grid.children;
          for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === b);
        };
        grid.appendChild(b);
      }(n));
    }
    if (setupMode) { stack = []; showScreen('profileEdit'); }  // the first screen: Back exits
    else go('profileEdit');
    Nav.focus(el('profileName'));
  }
  function saveProfile() {
    var name = el('profileName').value.replace(/^\s+|\s+$/g, '').slice(0, 20);
    if (!name) name = editId ? (profileById(editId) || {}).name || freeProfileName() : freeProfileName();
    if (setupMode) {
      var first = Store.createProfile(name, editAvatar, editPin);
      if (Store.hasLegacy()) Store.adoptLegacy(first);  // the lists from before profiles
      pinPassed(first);
      setupMode = false;
      enterProfile(first);
      return;
    }
    var id = editId;
    if (id) {
      if (((profileById(id) || {}).pin || null) !== editPin) pinPassed(id);  // a new PIN starts with all its tries
      Store.updateProfile(id, name, editAvatar, editPin);
    } else {
      id = Store.createProfile(name, editAvatar, editPin);
      if (id === null) { toast(I18n.t('profileLimit', { n: Store.MAX_PROFILES })); return; }
      pinPassed(id);
    }
    var tile = document.createElement('div'); tile.setAttribute('data-id', String(id));
    back();
    renderProfiles(tile);
    updateBarAvatar();
  }
  function deleteProfile() {
    var p = profileById(editId);
    if (!p) return;
    confirmAsk(I18n.t('deleteProfileConfirm', { name: p.name }), I18n.t('del'), function () {
      var wasCurrent = p.id === Store.profileId();
      if (!Store.deleteProfile(p.id)) return;
      pinPassed(p.id);  // its failed PIN tries go too (the id may be given to a new profile)
      if (wasCurrent) {
        // That profile's screens can't be gone back to: the chooser becomes the first screen.
        Store.useProfile(Store.profiles()[0].id);
        loadedProfile = null;
        stack = [{ id: 'profiles', focus: null }];
      }
      back();
      renderProfiles();
      updateBarAvatar();
    });
  }

  /* ---------- PIN pad ----------
     4 digits from the remote's number keys or the on-screen pad (smart remotes have no digits).
     It completes by itself at the 4th digit; a wrong one says so and starts over. Back cancels.
     (A light lock for a shared TV: the PIN is kept on this TV only.) */
  var pinOpen = false, pin = null, pinTimer = null;
  /* Guessing is slowed down: after 5 wrong PINs for a profile it waits 1 minute, then 5, then 15
     for every further 5 (kept on the TV, so restarting the app doesn't reset it; the right PIN does). */
  var PIN_TRIES = 5, PIN_WAITS = [60000, 300000, 900000];
  function pinFails() { return Store.get('kickizle.pinFails', {}) || {}; }
  function pinLockedFor(id) {
    var f = pinFails()[id], left = f ? f.until - Date.now() : 0;
    return left > 0 && left <= (f.wait || PIN_WAITS[0]) ? left : 0;  // more than the wait = the TV's clock went back
  }
  function pinTriesLeft(id) { var f = pinFails()[id]; return PIN_TRIES - ((f && f.n) || 0); }
  function pinFailed(id) {
    var all = pinFails(), f = all[id] || { n: 0, until: 0, locks: 0 };
    f.n = (f.n || 0) + 1;
    if (f.n >= PIN_TRIES) {
      f.n = 0;
      f.wait = PIN_WAITS[Math.min(f.locks || 0, PIN_WAITS.length - 1)];
      f.locks = (f.locks || 0) + 1;
      f.until = Date.now() + f.wait;
    }
    all[id] = f;
    Store.set('kickizle.pinFails', all);
  }
  function pinPassed(id) { var all = pinFails(); if (all[id]) { delete all[id]; Store.set('kickizle.pinFails', all); } }
  function askProfilePin(p, done) {
    askPin(I18n.t('pinTitleEnter', { name: p.name }), function (x) { return x === p.pin; }, done, null, null, p.id);
  }
  /* While locked: the wait counts down and digits are ignored. */
  function showPinLock() {
    clearInterval(pinTimer);
    if (!pin || !pin.lockId) return false;
    function tick() {
      var ms = pin ? pinLockedFor(pin.lockId) : 0;
      if (!ms) { clearInterval(pinTimer); if (pin) el('pinMsg').textContent = ''; return; }
      el('pinMsg').textContent = ms > 60000 ? I18n.t('pinLockedMin', { m: Math.ceil(ms / 60000) }) : I18n.t('pinLocked', { s: Math.ceil(ms / 1000) });
    }
    if (!pinLockedFor(pin.lockId)) return false;
    tick();
    pinTimer = setInterval(tick, 1000);
    return true;
  }
  function askPin(title, check, done, cancel, wrongKey, lockId) {
    pin = { entered: '', check: check, done: done, cancel: cancel, wrongKey: wrongKey || 'pinWrong', lockId: lockId || null, ret: pin ? pin.ret : Nav.getFocused() };
    el('pinTitle').textContent = title;
    el('pinMsg').textContent = '';
    var pad = el('pinPad');
    if (!pad.children.length) {
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'x'].forEach(function (k) {
        var b = make('button', 'btn focusable', k === 'del' ? '\u232b' : k === 'x' ? '\u2715' : k);
        b.onclick = function () { if (k === 'x') closePin(true); else pinKey(k); };
        pad.appendChild(b);
      });
    }
    drawPinDots();
    pinOpen = true;
    el('pinLayer').classList.remove('hidden');
    Nav.setScope(el('pinLayer'), pad.children[0]);
    showPinLock();
  }
  function drawPinDots() {
    var dots = el('pinDots').children, n = pin ? pin.entered.length : 0;
    for (var i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < n);
  }
  function pinKey(k) {
    if (!pin) return;
    if (pin.lockId && pinLockedFor(pin.lockId)) return;  // still waiting
    if (k === 'del') pin.entered = pin.entered.slice(0, -1);
    else if (pin.entered.length < 4) pin.entered += k;
    el('pinMsg').textContent = '';
    drawPinDots();
    if (pin.entered.length < 4) return;
    var code = pin.entered;
    if (pin.check && !pin.check(code)) {
      el('pinMsg').textContent = I18n.t(pin.wrongKey);
      pin.entered = '';
      setTimeout(drawPinDots, 300);
      if (pin.lockId) {
        pinFailed(pin.lockId);
        if (!showPinLock()) el('pinMsg').textContent = I18n.t('pinWrongLeft', { n: pinTriesLeft(pin.lockId) });
      }
      return;
    }
    if (pin.lockId) pinPassed(pin.lockId);
    var done = pin.done;
    closePin(false);
    if (done) done(code);
  }
  function closePin(cancelled) {
    var st = pin;
    pinOpen = false;
    pin = null;
    clearInterval(pinTimer);
    el('pinLayer').classList.add('hidden');
    Nav.setScope(el(current), st && st.ret);
    if (cancelled && st && st.cancel) st.cancel();
  }

  /* ---------- A PIN profile locks again ----------
     Turning a Samsung TV off usually only suspends the app. Back after 5+ minutes on a profile with a
     PIN: playback stops (its place is kept) and "Who's watching?" asks the PIN again. */
  var hiddenAt = 0;
  function lockIfAway() {
    var away = hiddenAt ? Date.now() - hiddenAt : 0, p = Store.profile();
    hiddenAt = 0;
    if (away < 300000 || !p || !p.pin || splashOpen) return false;
    // Nothing entered yet ("Who's watching?" is the first screen): nothing to lock.
    if ((current === 'profiles' && !stack.length) || (stack.length && stack[0].id === 'profiles')) return false;
    // Whatever was open goes (a PIN pad too: cancelling it must not lead back into the profile).
    if (pinOpen) { pin.cancel = null; closePin(false); }
    if (filterOpen) closeFilter(false);
    if (newsOpen) closeNews();
    if (confirmOpen) closeConfirm(false);
    if (Player.isOpen()) Player.stop();
    clearTimeout(releaseTimer);
    homeStale = true;  // the list is old by now; fresh one after the PIN
    showProfiles(false);
    selectProfile(p.id);
    return true;
  }

  /* ---------- Preferences (Settings) ----------
     "Ask for a profile at start" belongs to the TV; "Play the next broadcast" to the profile. */
  function renderPrefs() {
    var box = el('prefChips');
    redrawKeepFocus(box, function () {
      box.innerHTML = '';
      [['askProfileAtStart', Store.get('kickizle.askProfile', true) !== false, function (on) { Store.set('kickizle.askProfile', on); }],
       ['autoplayNext', Store.pget('autoplay', true) !== false, function (on) { Store.pset('autoplay', on); }]].forEach(function (o) {
        var b = make('button', 'pill focusable' + (o[1] ? ' active' : ''), (o[1] ? '\u2713  ' : '') + I18n.t(o[0]));
        b.onclick = function () { o[2](!o[1]); renderPrefs(); };
        box.appendChild(b);
      });
    });
  }

  /* ---------- How many followed channels are live (on the Following button) ----------
     Checked when the home screen is shown, at most every 5 minutes (one small request per channel);
     the Following screen's own checks update it too. */
  function updateFollowCount() {
    var n = Store.follows().length ? (followCache.items || []).length : 0;
    el('followCount').textContent = n ? String(n) : '';
  }
  function refreshFollowCount() {
    if (!Store.follows().length) { el('followCount').textContent = ''; return; }
    var key = Store.follows().map(function (x) { return x.slug; }).join(',');
    if (followCache.off && followCache.key === key && Date.now() - followCache.at < 300000) { updateFollowCount(); return; }
    loadFollowed(true, true);
  }

  /* ---------- "X went live" ----------
     The live count's own checks (on the home screen, at most every 5 minutes) notice a followed
     channel that was offline last time and is live now: a notice for 8 s. OK watches it (several:
     opens Following), Back closes it, an arrow key closes it and moves as usual. No extra requests. */
  var liveNotice = null;
  function showLiveNotice(list) {
    if (current !== 'home' || filterOpen || newsOpen || confirmOpen || pinOpen) return;
    hideLiveNotice();
    var first = list[0], pic = el('liveNoticePic');
    pic.innerHTML = '';
    pic.appendChild(avatar(first.pic, first.name));
    el('liveNoticeTitle').textContent = list.length === 1 ? I18n.t('noticeLive', { name: first.name })
      : I18n.t('noticeLiveMore', { name: first.name, n: list.length - 1 });
    el('liveNoticeHint').textContent = I18n.t(list.length === 1 ? 'noticeWatch' : 'noticeOpenFollowed');
    liveNotice = { list: list, timer: setTimeout(hideLiveNotice, 8000) };
    el('liveNotice').classList.remove('hidden');
  }
  function hideLiveNotice() {
    if (!liveNotice) return;
    clearTimeout(liveNotice.timer);
    liveNotice = null;
    el('liveNotice').classList.add('hidden');
  }
  function actOnLiveNotice() {
    var list = liveNotice ? liveNotice.list : [];
    hideLiveNotice();
    if (list.length > 1) { openFollowed(); return; }
    var slug = list[0] && list[0].slug;
    if (!slug) return;
    Api.channel(slug, function (err, ch) {
      if (current !== 'home') return;
      if (!err && ch.live) startLive(ch); else openChannel(slug, false);
    }, true);
  }

  /* ---------- A small yes/no dialog ---------- */
  var confirmOpen = false, confirmYesFn = null, confirmReturn = null;
  function confirmAsk(text, yesLabel, onYes) {
    el('confirmText').textContent = text;
    el('confirmYes').textContent = yesLabel;
    confirmYesFn = onYes;
    confirmReturn = Nav.getFocused();
    confirmOpen = true;
    el('confirmLayer').classList.remove('hidden');
    Nav.setScope(el('confirmLayer'), el('confirmNo'));
  }
  function closeConfirm(yes) {
    confirmOpen = false;
    el('confirmLayer').classList.add('hidden');
    Nav.setScope(el(current), confirmReturn);
    if (yes && confirmYesFn) confirmYesFn();
  }

  /* ---------- Ayarlar ---------- */
  function openSettings() {
    if (current === 'settings') return;
    go('settings');
    renderSettings();
    Nav.setScope(el('settings'), el('btnEditProfile'));  // start at the top (the profile)
  }
  function renderSettings() {
    updateBarAvatar();
    renderPrefs();
    var langBox = el('uiLangs');
    redrawKeepFocus(langBox, function () {
      langBox.innerHTML = '';
      I18n.languages().forEach(function (l) {
        var on = l.c === I18n.getLang(), b = make('button', 'pill focusable' + (on ? ' active' : ''), (on ? '\u2713  ' : '') + l.n);
        b.onclick = function () { setUiLang(l.c); };
        langBox.appendChild(b);
      });
    });
    renderAbout();
  }
  function setUiLang(lang) {
    if (lang === I18n.getLang()) return;
    I18n.setLang(lang);
    Store.pset('lang', lang);  // the language belongs to this profile
    renderSettings();
    renderHomeHeader();
    loadLive(true);
    followCache.at = 0;
    cats.items = [];  // categories screen redraws with the new texts next time
  }
  function homeCard(x) {
    var grid = el('liveGrid'), card = liveCard(x), warm = card.onfocusnav;
    card.onfocusnav = function () {
      if (warm) warm();
      var cards = grid.children, idx = Array.prototype.indexOf.call(cards, card);
      if (home.hasMore && !home.loading && idx >= cards.length - 4) loadLive(false);
    };
    return card;
  }
  function loadLive(reset) {
    if (home.loading && !reset) return;
    var my = ++home.seq, grid = el('liveGrid'), note = el('liveNote');
    if (reset) { home.cursor = null; home.items = []; grid.innerHTML = ''; el('homeScroll').scrollTop = 0; }
    home.loading = true;
    note.innerHTML = ''; note.textContent = I18n.t('loading');
    Api.livestreams(home.filter, home.cursor, function (err, res) {
      if (my !== home.seq) return;
      home.loading = false;
      if (err && splashOpen) { showSplashError(); return; }
      if (!err && splashOpen) warmImages(res.items.slice(0, 12));
      if (!err) homeReady();
      note.textContent = '';
      if (err) { note.appendChild(retryButton(function () { loadLive(false); })); focusInto('home', note.firstChild); return; }
      var seen = {};
      home.items.forEach(function (x) { seen[x.slug] = true; });
      var fresh = res.items.filter(function (x) { return !seen[x.slug] && !(home.filter.hideMature && x.isMature); });
      home.items = home.items.concat(fresh);
      home.cursor = res.next;
      home.at = Date.now();
      home.hasMore = !!res.next && fresh.length > 0 && home.items.length < MAX_CARDS;
      fresh.forEach(function (x) { grid.appendChild(homeCard(x)); });
      observeImages(grid);
      if (!home.items.length) note.textContent = I18n.t('nothingLive');
      focusInto('home', grid.children[home.items.length - fresh.length]);
    });
  }

  /* The first screen's thumbnails are downloaded during the splash (the network is idle then), but
     not shown or decoded: they come from the cache, ready, when the splash fades. */
  var warm = [];
  function warmImages(items) {
    items.forEach(function (x) { if (x.thumb) { var im = new Image(); im.src = x.thumb; warm.push(im); } });
  }

  /* ---------- Start-up splash ---------- */
  var splashOpen = !!document.getElementById('splash');
  var splashError = false, splashWatch = null, START_TIMEOUT_MS = 25000;  // some TVs take ~10 s to reach Kick the first time (slow DNS)
  function watchStart() {
    clearTimeout(splashWatch);
    splashWatch = setTimeout(function () { if (splashOpen && home.loading) showSplashError(); }, START_TIMEOUT_MS);
  }
  function showSplashError() {
    if (!splashOpen) return;
    clearTimeout(splashWatch);
    splashError = true;
    el('splashErr').textContent = I18n.t('startError');
    el('splashHint').textContent = I18n.t('startRetry');
    el('splashBar').classList.add('hidden');
    el('splashMsg').classList.remove('hidden');
  }
  function retryStart() {
    splashError = false;
    el('splashMsg').classList.add('hidden');
    el('splashBar').classList.remove('hidden');
    watchStart();
    loadLive(true);
  }
  function hideSplash() {
    var s = el('splash');
    if (!splashOpen || !s || s.classList.contains('out')) return;  // already fading or gone
    clearTimeout(splashWatch);
    s.classList.add('out');
    var lastP = Store.profile();
    var straight = Store.get('kickizle.askProfile', true) === false || Store.profiles().length === 1;  // one profile: nothing to choose
    if (!lastP) openSetup();  // no profile yet: create the first one
    else if (straight && !lastP.pin) enterProfile(lastP.id);
    else {
      showProfiles(false);  // the splash fades into "Who's watching?"
      if (straight) selectProfile(lastP.id);  // its PIN right away
    }
    setTimeout(function () {
      splashOpen = false;
      warm = [];  // the cards use the cached files now
      if (s.parentNode) s.parentNode.removeChild(s);
      var scs = current ? el(current).querySelectorAll('.scroller') : [];
      for (var i = 0; i < scs.length; i++) checkLazy(scs[i]);  // now load the thumbnails
      setTimeout(function () { checkUpdate(false); }, 4000);  // well after start-up
      setTimeout(refreshCatsCopy, 6000);  // games & categories: a fresh copy for later
      // A profile opened straight away reached home while the splash was still fading: these waited.
      maybeShowNews();
      checkRecentLive();
    }, 300);
  }
  // Called when the first live list request finishes: keep the splash up at least 0.6 s overall
  // (the logo has faded in by then), and until the player's files have loaded.
  function homeReady() {
    whenLate(function () { setTimeout(hideSplash, Math.max(0, 600 - now())); });
  }
  /* Not needed for the first screen: the player (with chat) and the "What's new" texts. They load
     right after the live list has been asked for, so the TV reads them while Kick answers. */
  var lateReady = false, lateWaiting = [];
  function loadLateScripts() {
    var files = ['js/chat.js', 'js/player.js', 'js/whatsnew.js'], left = files.length;
    files.forEach(function (src) {
      var sc = document.createElement('script');
      sc.src = src;
      sc.async = false;  // in this order (player.js uses chat.js)
      sc.onload = sc.onerror = function () {
        if (--left) return;
        lateReady = true;
        var w = lateWaiting; lateWaiting = [];
        w.forEach(function (f) { f(); });
        maybeShowNews();
      };
      document.body.appendChild(sc);
    });
  }
  function whenLate(fn) { if (lateReady) fn(); else lateWaiting.push(fn); }

  /* ---------- Games & categories ---------- */
  function openCategories() {
    if (current === 'categories') return;
    if (current === 'category' && stack.length && stack[stack.length - 1].id === 'categories') { back(); return; }
    go('categories');
    if (cats.items.length) { Nav.setScope(el('categories')); return; }
    var copy = Store.get(CATS_KEY, null);
    if (copy && copy.items && copy.items.length) { showCatsFirstPage(copy); focusInto('categories'); return; }
    loadCategories(true);
  }
  /* The first page of games & categories is kept on the TV (they change slowly), so the screen fills
     at once even right after start; a fresh copy is fetched quietly a few seconds after start. */
  var CATS_KEY = 'kickizle.cats';
  function keepCatsCopy(res) { Store.set(CATS_KEY, { at: Date.now(), items: res.items, next: res.next }); }
  function showCatsFirstPage(res) {
    cats.seq++; cats.loading = false; cats.page = 1; cats.items = [];
    el('catGrid').innerHTML = ''; el('catNote').textContent = ''; el('categoriesScroll').scrollTop = 0;
    addCatsPage(res);
  }
  function refreshCatsCopy() {
    Api.categories(1, function (err, res) {
      if (err || !res || !res.items.length) return;
      keepCatsCopy(res);
      // Not while its screens are open or can be gone back to (their cards would change under the focus).
      var inUse = current === 'categories' || current === 'category' || stack.some(function (s) { return s.id === 'categories'; });
      if (!inUse && !cats.loading) showCatsFirstPage(res);
    });
  }
  function addCatsPage(res) {
    var grid = el('catGrid'), seen = {};
    cats.items.forEach(function (x) { seen[x.id] = true; });
    var fresh = res.items.filter(function (x) { return !seen[x.id] && !(home.filter.hideMature && x.isMature); });
    cats.items = cats.items.concat(fresh);
    cats.page = res.next || cats.page;
    cats.hasMore = !!res.next && fresh.length > 0 && cats.items.length < MAX_CARDS;
    fresh.forEach(function (x) { grid.appendChild(pagedCard(categoryCard(x), grid, cats, function () { loadCategories(false); })); });
    observeImages(grid);
    if (!cats.items.length) el('catNote').textContent = I18n.t('noResults');
  }
  function loadCategories(reset) {
    if (cats.loading && !reset) return;
    var my = ++cats.seq, grid = el('catGrid'), note = el('catNote');
    if (reset) { cats.page = 1; cats.items = []; grid.innerHTML = ''; el('categoriesScroll').scrollTop = 0; }
    cats.loading = true;
    note.innerHTML = ''; note.textContent = I18n.t('loading');
    var page = cats.page;
    Api.categories(page, function (err, res) {
      if (my !== cats.seq) return;
      cats.loading = false;
      note.textContent = '';
      if (err) { note.appendChild(retryButton(function () { loadCategories(false); })); focusInto('categories'); return; }
      if (page === 1) keepCatsCopy(res);
      addCatsPage(res);
      focusInto('categories');
    });
  }
  /* A screen that had nothing to focus yet (still loading): focus its first card once there is one. */
  function focusInto(id, preferred) {
    if (current !== id) return;
    var f = Nav.getFocused(), waiting = wantContent === id;
    wantContent = null;  // the screen has its content now (or its message): arrows work again
    var ok = f && f.offsetWidth && (el(id).contains(f) || (el('topbar').contains(f) && !waiting));
    if (ok) return;
    var target = preferred || firstFocusable(el(id));
    if (target) Nav.setScope(el(id), target); else if (waiting) Nav.setScope(el(id), el('btnHome'));
  }
  /* One game / category: its live streams, most watched first, in the home filter's languages. */
  function openCategory(c) {
    if (current === 'search') Store.addSearch(searchQuery());
    go('category');
    cat.data = c;
    el('catTitle').textContent = c.name;
    el('catSub').textContent = langsSummary(home.filter);
    loadCategoryLive(true);
  }
  function loadCategoryLive(reset) {
    if (cat.loading && !reset) return;
    var my = ++cat.seq, grid = el('catLiveGrid'), note = el('catLiveNote');
    if (reset) { cat.cursor = null; cat.items = []; grid.innerHTML = ''; el('categoryScroll').scrollTop = 0; }
    cat.loading = true;
    note.innerHTML = ''; note.textContent = I18n.t('loading');
    Api.livestreams({ langs: home.filter.langs, sort: 'viewers', category: cat.data.id }, cat.cursor, function (err, res) {
      if (my !== cat.seq) return;
      cat.loading = false;
      note.textContent = '';
      if (err) { note.appendChild(retryButton(function () { loadCategoryLive(false); })); focusInto('category'); return; }
      var seen = {};
      cat.items.forEach(function (x) { seen[x.slug] = true; });
      var fresh = res.items.filter(function (x) { return !seen[x.slug] && !(home.filter.hideMature && x.isMature); });
      cat.items = cat.items.concat(fresh);
      cat.cursor = res.next;
      cat.hasMore = !!res.next && fresh.length > 0 && cat.items.length < MAX_CARDS;
      fresh.forEach(function (x) { grid.appendChild(pagedCard(liveCard(x), grid, cat, function () { loadCategoryLive(false); })); });
      observeImages(grid);
      if (!cat.items.length) note.textContent = I18n.t('noCategoryStreams');
      focusInto('category');
    });
  }

  /* ---------- Arama ---------- */
  function searchQuery() { return el('searchInput').value.replace(/^\s+|\s+$/g, ''); }
  /* Son aramalar: kutu boşken (ya da sonuç yokken) arama kutusunun altında gösterilir. */
  function renderHistory() {
    var list = Store.searches(), wrap = el('historyWrap'), box = el('historyList');
    var show = list.length > 0 && searchQuery().length < 2;
    wrap.classList.toggle('hidden', !show);
    if (!show) return;
    redrawKeepFocus(box, function () {
      box.innerHTML = '';
      list.forEach(function (q) {
        var b = make('button', 'pill focusable', q);
        b.onclick = function () {
          el('searchInput').value = q;
          Store.addSearch(q);
          renderHistory();
          runSearch();
        };
        box.appendChild(b);
      });
      var clear = make('button', 'pill muted-pill focusable', I18n.t('clearHistory'));
      clear.onclick = function () {
        Store.clearSearches();
        renderHistory();
        Nav.focus(el('searchInput'));
      };
      box.appendChild(clear);
    });
  }
  function runSearch() {
    var q = searchQuery(), grid = el('searchGrid'), note = el('searchNote');
    var my = ++searchSeq;
    if (searchXhr) { try { searchXhr.abort(); } catch (e) {} }
    renderHistory();
    var catBox = el('searchCats');
    function clear() {
      grid.innerHTML = ''; catBox.innerHTML = '';
      el('searchCatWrap').classList.add('hidden'); el('searchChanTitle').classList.add('hidden');
    }
    if (q.length < 2) { clear(); note.textContent = Store.searches().length ? '' : I18n.t('searchHint'); return; }
    note.textContent = I18n.t('loading');
    searchXhr = Api.search(q, function (err, res) {
      if (my !== searchSeq) return;
      clear();
      note.textContent = '';
      if (err) { note.appendChild(retryButton(runSearch)); focusInto('search', note.firstChild); return; }
      var list = res.channels, games = res.categories;
      if (!list.length && !games.length) { note.textContent = I18n.t('noResults'); focusInto('search', el('searchInput')); return; }
      // Games first (most watched first, one row), then channels.
      games.sort(function (a, b) { return b.viewers - a.viewers; });
      if (home.filter.hideMature) games = games.filter(function (x) { return !x.isMature; });
      games.slice(0, 6).forEach(function (x) { catBox.appendChild(categoryCard(x)); });
      el('searchCatWrap').classList.toggle('hidden', !games.length);
      el('searchChanTitle').classList.toggle('hidden', !games.length || !list.length);
      list.sort(function (a, b) { return (b.live - a.live) || (b.followers - a.followers); });
      list.forEach(function (x) { grid.appendChild(channelCard(x)); });
      observeImages(el('searchScroll'));
      if (current === 'search' && document.activeElement !== el('searchInput')) Nav.focus(catBox.children[0] || grid.children[0]);
      else focusInto('search', el('searchInput'));
    });
  }
  function openSearch() {
    if (current === 'search') { Nav.focus(el('searchInput')); return; }
    go('search');
    var input = el('searchInput');
    input.placeholder = I18n.t('searchPlaceholder');
    renderHistory();
    if (!el('searchGrid').children.length && !el('searchCats').children.length) el('searchNote').textContent = Store.searches().length ? '' : I18n.t('searchHint');
    // Klavyeyi kendiliğinden açma: Samsung klavyesi geç açılıyor ve son aramalardan birini seçerken
    // önce kapatmak gerekiyordu. Kutu odakta bekler; OK ile klavye açılır, ↓ ile son aramalara inilir.
    Nav.focus(input);
  }

  /* ---------- Kanal ---------- */
  function openChannel(slug, focusLive) {
    if (current === 'search') Store.addSearch(searchQuery());  // aramadan bir kanala girildiyse aramayı kaydet
    var my = ++chan.seq;
    chan.slug = slug; chan.data = null; chan.vods = []; chan.clips = null;
    // Last visit (for NEW labels), then remember this one; the 60 most recent channels.
    var visits = Store.pget('visits', {}) || {};
    chan.since = visits[slug] || 0;
    visits[slug] = Date.now();
    var vs = Object.keys(visits).sort(function (a, b) { return visits[b] - visits[a]; });
    for (var vi = 60; vi < vs.length; vi++) delete visits[vs[vi]];
    Store.pset('visits', visits);
    el('channelScroll').scrollTop = 0;
    el('chAvatar').style.backgroundImage = '';
    el('chAvatar').removeAttribute('src');
    el('chName').textContent = slug;
    el('chMeta').textContent = I18n.t('loading');
    el('chTitle').textContent = '';
    el('chLive').classList.add('hidden');
    el('chMature').classList.add('hidden');
    el('chVerified').classList.add('hidden');
    el('chAbout').classList.add('hidden');
    el('btnWatchLive').classList.add('hidden');
    el('btnFollow').classList.add('hidden');
    el('vodGrid').innerHTML = '';
    el('vodNote').textContent = I18n.t('loading');
    el('clipGrid').innerHTML = '';
    el('clipNote').textContent = I18n.t('loading');
    showTab('vods');
    stopWatch();
    go('channel');
    var pending = 2, openFocus = Nav.getFocused();
    function done() {
      if (--pending !== 0 || my !== chan.seq) return;
      var f = Nav.getFocused();
      if (current === 'channel' && (f === openFocus || !f || !f.offsetWidth))
        Nav.setScope(el('channel'), !chan.data ? (el('chMeta').querySelector('.btn') || el('vodNote').querySelector('.btn'))  // failed: the retry
          : chan.data.live && focusLive !== false ? el('btnWatchLive') : el('btnFollow'));
      // A stream is likely next: parse the player library (~380 KB) now that the page is drawn,
      // instead of while the channel's info and broadcasts are being put on screen.
      setTimeout(Player.preload, 150);
    }

    Api.channel(slug, function (err, ch) {
      if (my !== chan.seq) return;
      if (err) { el('chMeta').textContent = ''; el('chMeta').appendChild(retryButton(function () { back(); openChannel(slug, focusLive); })); done(); return; }
      chan.data = ch;
      showChannelInfo(ch);
      el('btnFollow').classList.remove('hidden');
      updateFollowBtn();
      Store.addRecent({ slug: ch.slug, name: ch.name, pic: ch.pic });
      if (!ch.live) startWatch(slug, my);
      done();
    });
    Api.videos(slug, function (err, vods) {
      if (my !== chan.seq) return;
      el('vodNote').textContent = '';
      if (err) { el('vodNote').appendChild(retryButton(function () { back(); openChannel(slug, focusLive); })); done(); return; }
      chan.vods = vods;
      vods.forEach(function (v) { el('vodGrid').appendChild(vodCard(v)); });
      observeImages(el('vodGrid'));
      if (!vods.length) el('vodNote').textContent = I18n.t('noVods');
      done();
    });
  }
  /* Past broadcasts or clips: only one list is on the page, so clips don't sit below 20+ broadcasts. */
  function showTab(which) {
    var clips = which === 'clips';
    el('tabVods').classList.toggle('active', !clips);
    el('tabClips').classList.toggle('active', clips);
    el('vodSection').classList.toggle('hidden', clips);
    el('clipSection').classList.toggle('hidden', !clips);
    if (clips && !chan.clips) loadClips();
    checkLazy(el('channelScroll'));  // the list just shown may have images still to load
  }
  /* Clips are fetched the first time their tab is opened, not with every channel page. */
  function loadClips() {
    var my = chan.seq, slug = chan.slug, grid = el('clipGrid'), note = el('clipNote');
    chan.clips = 'loading';
    note.innerHTML = ''; note.textContent = I18n.t('loading');
    Api.clips(slug, function (err, list) {
      if (my !== chan.seq) return;
      note.textContent = '';
      if (err) { chan.clips = null; note.appendChild(retryButton(loadClips)); focusInto('channel', note.firstChild); return; }
      chan.clips = list;
      list.forEach(function (v) { grid.appendChild(clipCard(v)); });
      observeImages(grid);
      if (!list.length) note.textContent = I18n.t('noClips');
      focusInto('channel', grid.children[0] || el('tabClips'));
    });
  }
  function showChannelInfo(ch) {
    if (ch.pic) el('chAvatar').src = ch.pic;
    el('chName').textContent = ch.name;
    el('chLive').textContent = I18n.t('live');
    el('chLive').classList.toggle('hidden', !ch.live);
    el('chMature').classList.toggle('hidden', !(ch.live && ch.isMature));
    el('chMeta').textContent = I18n.t('followers', { n: I18n.number(ch.followers) }) +
      (ch.live ? ' · ' + I18n.t('viewers', { n: I18n.number(ch.viewers) }) + (ch.category ? ' · ' + ch.category : '') : ' · ' + I18n.t('offline'));
    el('chTitle').textContent = ch.title;
    el('chVerified').classList.toggle('hidden', !ch.verified);
    var soc = socialsText(ch.socials || {});
    el('chBio').textContent = ch.bio || '';
    el('chSocials').textContent = soc;
    el('chAbout').classList.toggle('hidden', !ch.bio && !soc);
    el('btnWatchLive').classList.toggle('hidden', !ch.live);
    if (ch.live && Date.now() - ch.fetchedAt < 90000) Player.prefetch(ch.playbackUrl);
  }

  /* The channel's accounts elsewhere, as text (a TV can't open them): "Instagram @x  ·  X @y ...". */
  function socialsText(s) {
    var out = [];
    [['instagram', 'Instagram'], ['twitter', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['discord', 'Discord'], ['facebook', 'Facebook']].forEach(function (p) {
      var v = String(s[p[0]] || '').replace(/^https?:\/\/[^\/]+\//, '').replace(/\/+$/, '').replace(/^@/, '');
      if (!v) return;
      if (/^(channel|c|user)\//.test(v) || v.length > 40) { out.push(p[1]); return; }  // an id, not a name
      out.push(p[1] + ' ' + (p[0] === 'discord' ? v : '@' + v));
    });
    return out.join('  \u00b7  ');
  }

  /* Offline channel: while its page is open (and the app is in front), ask every 15 s whether the
     stream has started; one small request each time. When it has, the page switches to live and a
     message says so. Nothing starts playing by itself. */
  var WATCH_MS = 15000, watchTimer = null;
  function startWatch(slug, my) {
    chan.watching = my;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(function () { watchTick(slug, my); }, WATCH_MS);
  }
  function stopWatch() { chan.watching = 0; clearTimeout(watchTimer); }
  function watchTick(slug, my) {
    if (chan.watching !== my || chan.seq !== my) return;
    if (current !== 'channel' || document.hidden) { startWatch(slug, my); return; }  // e.g. watching a past broadcast
    Api.livestream(slug, function (err, ls) {
      if (chan.watching !== my || chan.seq !== my) return;
      if (err || !ls) { startWatch(slug, my); return; }
      Api.channel(slug, function (e2, ch) {
        if (chan.watching !== my || chan.seq !== my) return;
        if (e2 || !ch.live) { startWatch(slug, my); return; }  // stream link not ready yet: next round
        stopWatch();
        chan.data = ch;
        showChannelInfo(ch);
        var f = Nav.getFocused();
        if (current === 'channel' && (!f || f === el('btnFollow'))) Nav.focus(el('btnWatchLive'));
        toast(I18n.t('wentLive', { name: ch.name }), 6000);
      }, true);
    });
  }
  function updateFollowBtn() {
    var b = el('btnFollow'), on = !!(chan.data && Store.isFollowed(chan.data.slug));
    b.textContent = I18n.t(on ? 'following' : 'follow');
    b.classList.toggle('followed', on);
  }
  function toggleFollow() {
    var ch = chan.data;
    if (!ch) return;
    if (Store.isFollowed(ch.slug)) { Store.unfollow(ch.slug); toast(I18n.t('unfollowedToast', { name: ch.name })); }
    else { Store.follow({ slug: ch.slug, name: ch.name, pic: ch.pic }); toast(I18n.t('followedToast', { name: ch.name })); }
    followCache.at = 0;
    updateFollowBtn();
  }
  /* Back from the player: update the resume bars in place (the cards and their images stay). */
  function refreshVodProgress() {
    var cards = el('vodGrid').children;
    chan.vods.forEach(function (v, i) {
      var th = cards[i] && cards[i].firstChild;
      if (th) showProgress(th, v);
    });
  }

  /* ---------- Oynatma ---------- */
  function watchLive() {
    var slug = chan.slug, d = chan.data;
    // A link fetched less than 90 s ago is still valid (Kick's links last ~10 min): start right away.
    if (d && d.live && d.playbackUrl && Date.now() - d.fetchedAt < 90000) { startLive(d); return; }
    toast(I18n.t('loadingStream'));
    // Yayın linkindeki anahtar kısa ömürlü; izlemeden hemen önce tazele.
    Api.channel(slug, function (err, ch) {
      if (current !== 'channel' || chan.slug !== slug) return;
      if (err || !ch.live) { toast(err ? I18n.t('loadFailed') : I18n.t('offline')); return; }
      chan.data = ch;
      startLive(ch);
    }, true);
  }
  function startLive(ch) {
    go('player');
    enteredPlayer();
    var slug = ch.slug;
    Player.open({
      kind: 'live', url: ch.playbackUrl, channelName: ch.name, title: ch.title, started: ch.started,
      channelId: ch.id, chatroomId: ch.chatroomId, viewers: ch.viewers,
      getViewers: function (cb) { Api.livestream(slug, function (err, ls) { cb(!err && ls ? ls.viewers : 0); }); },
      // Rewind: the running stream's recording (the "ongoing" past broadcast), fetched fresh if the
      // cached list doesn't have it yet.
      getRecording: function (cb) {
        function pick(vods) { for (var i = 0; vods && i < vods.length; i++) if (vods[i].ongoing) return vods[i]; return null; }
        Api.videos(slug, function (err, vods) {
          var v = !err && pick(vods);
          function give(x) { if (!x) { cb(null, null); return; } Api.vodSource(x, function (src) { cb(src, x.created); }); }
          if (v) { give(v); return; }
          Api.videos(slug, function (e2, v2) { give(!e2 && pick(v2)); }, true);
        });
      },
      // Back to live: always a fresh link.
      getLiveUrl: function (cb) { Api.channel(slug, function (err, c) { cb(!err && c.live ? c.playbackUrl : null); }, true); }
    }, back);
  }
  function playVod(v, replace) {
    // Kick's list no longer carries the video address: ask for it first (usually already there,
    // fetched while the card was focused).
    if (!v.source) {
      var from = current;
      Api.vodSource(v, function (src) {
        if (current !== from) return;  // moved on meanwhile
        if (src) playVod(v, replace); else toast(I18n.t('loadFailed'));
      });
      return;
    }
    var name = v.channel || (chan.data ? chan.data.name : chan.slug), slug = v.slug || chan.slug;
    Store.saveContinue({ id: v.id, source: v.source, title: v.title, thumb: v.thumb, thumbFallback: v.thumbFallback, ongoing: !!v.ongoing,
      duration: v.duration, created: v.created, channel: name, slug: slug });
    if (replace) Player.stop(); else go('player');
    enteredPlayer();
    Player.open({
      kind: 'vod', url: v.source, vodId: v.id, duration: v.duration,
      channelName: name, title: v.title,
      // At the end: the channel's next broadcast (the one that started after this one), if any.
      getNext: function (cb) {
        if (Store.pget('autoplay', true) === false) { cb(null); return; }  // turned off in Settings
        Api.videos(slug, function (err, vods) {
          var i = -1;
          for (var k = 0; !err && vods && k < vods.length; k++) if (vods[k].id === v.id) i = k;
          var nv = i > 0 ? vods[i - 1] : null;  // newest first: the newer one is just before it
          cb(nv && !nv.ongoing ? nv : null);  // (a running stream is watched live instead)
        });
      },
      playNext: function (nv) { nv.channel = name; nv.slug = slug; playVod(nv, true); }
    }, back);
  }

  function playClip(v) {
    go('player');
    enteredPlayer();
    Player.open({
      kind: 'vod', url: v.source, vodId: null, duration: v.duration,  // short: no resume point
      channelName: chan.data ? chan.data.name : chan.slug, title: v.title
    }, back);
  }

  /* ---------- Version & update notice ----------
     At most once a day, after start-up, the newest release on GitHub is compared with this app's
     version. A newer one is announced once (a message on screen); Settings > About shows it too. */
  var appVersion = '', UPDATE_MS = 86400000;
  function readVersion(cb) {
    try { var v = tizen.application.getAppInfo().version; if (v) { cb(v); return; } } catch (e) {}
    try {
      var x = new XMLHttpRequest();
      x.open('GET', 'config.xml', true);
      x.onreadystatechange = function () {
        if (x.readyState !== 4) return;
        var m = /<widget[^>]*\sversion="([^"]+)"/.exec(x.responseText || '');
        cb(m ? m[1] : '');
      };
      x.send();
    } catch (e) { cb(''); }
  }
  function isNewer(a, b) {
    if (!a || !b) return false;
    var x = String(a).replace(/^v/i, '').split('.'), y = String(b).replace(/^v/i, '').split('.');
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var p = parseInt(x[i], 10) || 0, q = parseInt(y[i], 10) || 0;
      if (p !== q) return p > q;
    }
    return false;
  }
  function updateInfo() { return Store.get('kickizle.update', null) || {}; }
  function renderAbout() {
    var u = updateInfo(), st = el('aboutStatus'), fresh = isNewer(u.latest, appVersion);
    el('aboutVersion').textContent = appVersion ? I18n.t('versionLabel', { v: appVersion }) : '';
    st.textContent = fresh ? I18n.t('updateAvailable', { v: u.latest }) : (u.latest && appVersion ? I18n.t('upToDate') : '');
    st.classList.toggle('new', fresh);
    el('btnSettings').classList.toggle('has-update', fresh);  // green dot on the home screen's ⚙
  }
  function checkUpdate(force) {
    if (!appVersion) return;
    var u = updateInfo();
    function decide() {
      renderAbout();
      if (isNewer(u.latest, appVersion) && u.notified !== u.latest) {
        u.notified = u.latest;
        Store.set('kickizle.update', u);
        toast(I18n.t('updateAvailable', { v: u.latest }), 8000);
      }
    }
    if (!force && u.at && Date.now() - u.at < UPDATE_MS) { decide(); return; }
    Api.latestRelease(function (tag) {
      if (!tag) { renderAbout(); return; }  // offline / rate-limited: try again next start
      u.at = Date.now();
      u.latest = tag.replace(/^v/i, '');
      Store.set('kickizle.update', u);
      decide();
    });
  }

  /* ---------- What's new ----------
     After an update the app shows, once, what the new version brings (lists in whatsnew.js, in the
     interface language). A first install shows nothing. Settings > About opens it again. */
  var newsChecked = false;
  function newsSince(seen) {
    var list = (window.WhatsNew || []).filter(function (e) {
      return (!seen || isNewer(e.v, seen)) && !isNewer(e.v, appVersion);
    }).slice(0, 2);  // at most the last two versions (openNews drops the older one if they don't fit)
    return list;
  }
  function openNews(entries) {
    if (!entries.length) return;
    var box = el('newsList'), lang = I18n.getLang();
    box.innerHTML = '';
    entries.forEach(function (e) {
      if (entries.length > 1 || e.v !== appVersion) box.appendChild(make('div', 'panel-label', I18n.t('versionLabel', { v: e.v })));
      var ul = make('ul', 'news');
      (e.items[lang] || e.items.en || []).forEach(function (t) { ul.appendChild(make('li', '', t)); });
      box.appendChild(ul);
    });
    newsReturn = Nav.getFocused();
    newsOpen = true;
    el('newsLayer').classList.remove('hidden');
    // Two versions too tall for the screen: only the newest one.
    var panel = el('newsOk').parentNode;
    while (panel && panel.parentNode !== el('newsLayer')) panel = panel.parentNode;
    if (entries.length > 1 && panel && panel.getBoundingClientRect().height > 1000) { newsOpen = false; openNews(entries.slice(0, 1)); return; }
    Nav.setScope(el('newsLayer'), el('newsOk'));
  }
  function closeNews() {
    newsOpen = false;
    el('newsLayer').classList.add('hidden');
    Nav.setScope(el(current), newsReturn);
  }
  function maybeShowNews() {
    if (newsChecked || !appVersion || splashOpen || !window.WhatsNew) return;
    if (current !== 'home' || filterOpen || newsOpen) return;  // tried again when back on home
    newsChecked = true;
    var seen = Store.get('kickizle.seenVersion', null);
    Store.set('kickizle.seenVersion', appVersion);
    if (seen === null) {
      // No record yet: a first install (nothing stored) shows nothing; an update from a version
      // before this feature (1.0.6 or older) shows the recent lists.
      var ui = null;
      try { ui = localStorage.getItem('kickizle.ui'); } catch (e) {}
      var used = Store.recent().length || Store.follows().length || Store.pget('filter', null) || ui;
      if (!used) return;
      seen = '1.0.5';
    }
    if (!isNewer(appVersion, seen)) return;
    openNews(newsSince(seen));
  }

  /* ---------- Tuşlar ---------- */
  function onKey(e) {
    var code = e.keyCode;
    if (splashOpen) {
      if (code === K.ENTER && splashError) retryStart();
      else if (Nav.isBack(code)) tryExit();
      e.preventDefault();
      return;
    }
    if (current === 'player') { if (Player.handleKey(code)) e.preventDefault(); return; }
    if (liveNotice) {
      if (code === K.ENTER) { actOnLiveNotice(); e.preventDefault(); return; }
      if (Nav.isBack(code)) { hideLiveNotice(); e.preventDefault(); return; }
      hideLiveNotice();  // anything else: the notice goes, the key does what it always does
    }
    if (newsOpen) {
      if (code === K.ENTER) closeNews();
      else if (Nav.isBack(code)) closeNews();
      e.preventDefault();
      return;
    }
    if (pinOpen) {
      if (code >= 48 && code <= 57) pinKey(String(code - 48));
      else if (code === K.LEFT) Nav.move('left');
      else if (code === K.RIGHT) Nav.move('right');
      else if (code === K.UP) Nav.move('up');
      else if (code === K.DOWN) Nav.move('down');
      else if (code === K.ENTER) { var pf = Nav.getFocused(); if (pf) pf.click(); }
      else if (Nav.isBack(code)) closePin(true);
      e.preventDefault();
      return;
    }
    if (confirmOpen) {
      if (code === K.LEFT) Nav.move('left');
      else if (code === K.RIGHT) Nav.move('right');
      else if (code === K.ENTER) { var cf = Nav.getFocused(); if (cf) cf.click(); }
      else if (Nav.isBack(code)) closeConfirm(false);
      e.preventDefault();
      return;
    }
    if (filterOpen) {
      if (code === K.LEFT) Nav.move('left');
      else if (code === K.RIGHT) Nav.move('right');
      else if (code === K.UP) Nav.move('up');
      else if (code === K.DOWN) Nav.move('down');
      else if (code === K.ENTER) { var ff = Nav.getFocused(); if (ff) ff.click(); }
      else if (Nav.isBack(code)) closeFilter(false);
      else return;
      e.preventDefault();
      return;
    }

    var input = el('searchInput');
    if (current === 'search' && document.activeElement === input) {
      if (code === K.ENTER || code === K.IME_DONE) { input.blur(); clearTimeout(searchTimer); Store.addSearch(searchQuery()); runSearch(); Nav.move('down'); e.preventDefault(); }
      else if (code === K.DOWN) { input.blur(); Nav.move('down'); e.preventDefault(); }
      else if (code === K.IME_CANCEL || code === K.ESC || code === K.BACK) { input.blur(); e.preventDefault(); }
      return;
    }
    var nameBox = el('profileName');
    if (document.activeElement === nameBox) {  // typing a profile name
      if (code === K.ENTER || code === K.IME_DONE || code === K.DOWN) { nameBox.blur(); Nav.move('down'); e.preventDefault(); }
      else if (code === K.IME_CANCEL || code === K.ESC || code === K.BACK) { nameBox.blur(); e.preventDefault(); }
      return;
    }

    if ((code === K.LEFT || code === K.RIGHT || code === K.UP || code === K.DOWN) && wantContent === current) { e.preventDefault(); return; }
    if (code === K.LEFT) Nav.move('left');
    else if (code === K.RIGHT) Nav.move('right');
    else if (code === K.UP) Nav.move('up');
    else if (code === K.DOWN) Nav.move('down');
    else if (code === K.ENTER) {
      var f = Nav.getFocused();
      if (f === input || f === nameBox) f.focus(); else if (f) f.click();
    } else if (Nav.isBack(code)) back();
    else return;
    e.preventDefault();
  }

  /* ---------- Başlangıç ---------- */
  function init() {
    // First of all, ask Kick for the live list: on the TV the answer takes seconds, and everything
    // below (drawing the home screen, registering the remote's keys...) is done while it comes.
    askFirst();
    // The remote's media and number keys: the TV's key service is slow to start the first time,
    // so it's asked only now (Back and OK work without it; the PIN pad needs the numbers later).
    Nav.registerKeys();
    Nav.onFocus(function (node) { checkLazy(scrollerOf(node)); });
    I18n.apply();
    renderHomeHeader();
    renderRecent();
    renderContinue();
    try { localStorage.removeItem('kickizle.homeCache'); localStorage.removeItem('kickizle.followLive'); } catch (e) {}  // from a dev build
    updateBarAvatar();

    Nav.setShared(el('topbar'));
    updateBarClock();
    setInterval(function () { if (current !== 'player' && !document.hidden) updateBarClock(); }, 20000);
    // Sitting on the home screen: the live count stays fresh (refreshFollowCount waits 5 minutes between checks).
    setInterval(function () { if (current === 'home' && !document.hidden && !splashOpen) refreshFollowCount(); }, 60000);
    el('btnHome').onclick = goHome;
    el('btnSearch').onclick = openSearch;
    el('btnCategories').onclick = openCategories;
    el('btnFollowed').onclick = openFollowed;
    el('btnFollowedEdit').onclick = function () { followedEdit = !followedEdit; drawFollowedScreen(followCache.items || [], followCache.off || []); Nav.focus(el('btnFollowedEdit')); };
    el('btnEditProfile').onclick = function () { openProfileEdit(Store.profileId()); };
    el('btnSwitchProfile').onclick = function () { showProfiles(true); };
    el('btnManageProfiles').onclick = function () { profilesManage = !profilesManage; renderProfiles(el('btnManageProfiles')); };
    el('btnProfileSave').onclick = saveProfile;
    el('btnProfileCancel').onclick = back;
    el('btnProfileDelete').onclick = deleteProfile;
    el('btnPinSet').onclick = setPin;
    el('btnPinRemove').onclick = function () { editPin = null; renderPinRow(); Nav.focus(el('btnPinSet')); };
    el('confirmYes').onclick = function () { closeConfirm(true); };
    el('confirmNo').onclick = function () { closeConfirm(false); };
    el('aboutRow').onclick = function () { el('aboutStatus').textContent = I18n.t('loading'); checkUpdate(true); };
    readVersion(function (v) { appVersion = v; renderAbout(); maybeShowNews(); });
    el('newsOk').onclick = closeNews;
    el('btnWhatsNew').onclick = function () { openNews(newsSince(null)); };
    el('btnFilter').onclick = openFilter;
    el('filterApply').onclick = function () { closeFilter(true); };
    el('filterCancel').onclick = function () { closeFilter(false); };
    el('btnSettings').onclick = openSettings;
    el('btnWatchLive').onclick = watchLive;
    el('btnFollow').onclick = toggleFollow;
    el('tabVods').onclick = function () { showTab('vods'); };
    el('tabClips').onclick = function () { showTab('clips'); };
    el('searchInput').addEventListener('input', function () { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 600); });

    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', function () {
      if (!window.Player) return;
      if (document.hidden) { hiddenAt = Date.now(); Player.pauseForBackground(); }
      else if (!lockIfAway()) Player.resumeFromBackground();
    });
    // Fareyle test için: fare gerçekten hareket edince üzerindeki öğeye odaklan.
    // (Sayfa imlecin altında kayınca tarayıcı da olay üretir; onları ve tuş basımından hemen sonrasını yok say.)
    var lastMouse = { x: -1, y: -1 }, lastKeyAt = 0;
    document.addEventListener('keydown', function () { lastKeyAt = Date.now(); }, true);
    document.addEventListener('mousemove', function (e) {
      if (e.clientX === lastMouse.x && e.clientY === lastMouse.y) return;
      lastMouse = { x: e.clientX, y: e.clientY };
      if (Date.now() - lastKeyAt < 800) return;
      var t = e.target;
      while (t && t !== document && !(t.classList && t.classList.contains('focusable'))) t = t.parentNode;
      if (t && t !== document && current !== 'player') Nav.focus(t);
    });

    showScreen('home', el('btnSearch'));
    loadLateScripts();
  }

  /* Start after the splash's first frame has been painted, so it appears without a hitch; the work
     itself doesn't take longer. (The timeout covers engines that don't paint while hidden.) */
  /* The first request: sent as soon as this file has run (even before the splash's first frame;
     sending it is quick), and only once. */
  var asked = false;
  function askFirst() {
    if (asked) return;
    asked = true;
    loadLive(true);
    watchStart();  // no list after 25 s: show the error on the splash
  }
  var started = false;
  function start() {
    if (started) return;
    started = true;
    init();
  }
  function startAfterPaint() {
    askFirst();
    if (window.requestAnimationFrame) requestAnimationFrame(function () { requestAnimationFrame(start); });
    setTimeout(start, 120);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAfterPaint); else startAfterPaint();
}());
