/* Kick'in herkese açık uç noktaları. Hesap gerektirmez. */
var Api = (function () {
  'use strict';
  // Bilgisayarda tarayıcıyla test ederken (localhost) istekler dev/server.js proxy'si üzerinden gider.
  var DEV = /^https?:$/.test(location.protocol) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

  function proxied(url) { return DEV ? '/proxy?u=' + encodeURIComponent(url) : url; }
  // Dev only: ?simulate=offline makes Kick requests fail, ?simulate=slow delays them 12 s (to test start-up errors).
  var simulate = DEV ? ((/[?&]simulate=(offline|slow)/.exec(location.search) || [])[1] || '') : '';

  function request(method, url, body, callback, timeout) {
    var xhr = new XMLHttpRequest(), done = false;
    function finish(err, data) { if (done) return; done = true; callback(err, data); }
    if (simulate === 'offline') { setTimeout(function () { finish({ status: 'network' }); }, 300); return xhr; }
    if (simulate === 'slow') { var real = callback; callback = function (e, d) { setTimeout(function () { real(e, d); }, 12000); }; }
    try {
      xhr.open(method, proxied(url), true);
      xhr.timeout = timeout || 15000;
      xhr.setRequestHeader('Accept', 'application/json');
      if (body) xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status < 200 || xhr.status >= 300) { finish({ status: xhr.status }); return; }
        try { finish(null, JSON.parse(xhr.responseText)); } catch (e) { finish({ status: 'parse' }); }
      };
      xhr.onerror = function () { finish({ status: 'network' }); };
      xhr.ontimeout = function () { finish({ status: 'timeout' }); };
      xhr.send(body ? JSON.stringify(body) : null);
    } catch (e) { finish({ status: 'exception' }); }
    return xhr;
  }
  function get(url, cb) { return request('GET', url, null, cb); }

  /* Short-lived response cache: re-opening a channel within 2 minutes is instant and costs no
     network or parsing. `fresh` skips it (e.g. right before playing, the stream token must be new).
     A request already on its way is shared: opening a channel while its card's warm-up request is
     still loading waits for that answer instead of asking again (just asked, so fresh enough too). */
  var cache = {}, pending = {}, CACHE_MS = 120000;
  function cachedGet(url, cb, fresh) {
    var now = Date.now(), hit = cache[url];
    if (!fresh && hit && now - hit.at < CACHE_MS) { setTimeout(function () { cb(null, hit.data, hit.at); }, 0); return null; }
    if (pending[url]) { pending[url].push(cb); return null; }
    pending[url] = [cb];
    return get(url, function (err, data) {
      var at = Date.now(), waiting = pending[url] || [];
      delete pending[url];
      if (!err) {
        cache[url] = { at: at, data: data };
        var keys = Object.keys(cache);
        if (keys.length > 40) keys.forEach(function (k) { if (Date.now() - cache[k].at >= CACHE_MS) delete cache[k]; });
      }
      waiting.forEach(function (f) { f(err, data, at); });
    });
  }

  function pickImage(img, wanted) {
    if (!img) return '';
    if (typeof img === 'string') return img;
    var set = img.srcset || img.responsive;  // category banners use `responsive`
    if (set) {
      var best = '', bestDiff = 1e9, parts = set.split(',');
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i].replace(/^\s+|\s+$/g, '').split(/\s+/), w = parseInt(p[1], 10) || 0;
        var diff = Math.abs(w - (wanted || 640));
        if (p[0] && diff < bestDiff) { best = p[0]; bestDiff = diff; }
      }
      if (best) return best;
    }
    return img.src || img.url || '';
  }
  function userPic(u) { return (u && (u.profile_pic || u.profilepic)) || ''; }

  /* Live streams for a filter: { langs: ['tr','en'] (empty = all languages), sort: 'featured'|'viewers' }.
     Uses web.kick.com's list, which (unlike kick.com/stream/livestreams) honours the language when
     sorting by viewers and accepts several languages. Paged with an opaque `after` cursor. */
  function livestreams(filter, cursor, cb) {
    var url = 'https://web.kick.com/api/v1/livestreams?limit=24&sort=' + (filter.sort === 'viewers' ? 'viewer_count_desc' : 'featured');
    if (filter.category) url += '&category_id=' + encodeURIComponent(filter.category);  // one game / category
    (filter.langs || []).forEach(function (l) { url += '&language=' + encodeURIComponent(l); });
    if (cursor) url += '&after=' + encodeURIComponent(cursor);
    get(url, function (err, d) {
      if (err) { cb(err); return; }
      var data = (d && d.data) || {}, list = data.livestreams || [];
      cb(null, {
        next: (data.pagination && data.pagination.next_cursor) || null,
        items: list.map(function (x) {
          var ch = x.channel || {};
          return {
            slug: ch.slug, name: ch.username || ch.slug, pic: ch.profile_pic || '',
            title: x.title || '', viewers: x.viewer_count || 0,
            category: x.category ? x.category.name : '',
            thumb: pickImage(x.thumbnail, 480), started: x.start_time || '', isMature: !!x.is_mature
          };
        }).filter(function (x) { return !!x.slug; })
      });
    });
  }

  function channel(slug, cb, fresh) {
    cachedGet('https://kick.com/api/v2/channels/' + encodeURIComponent(slug), function (err, d, fetchedAt) {
      if (err) { cb(err); return; }
      var u = d.user || {}, ls = d.livestream || null;
      cb(null, {
        fetchedAt: fetchedAt || Date.now(),
        id: d.id, slug: d.slug || slug, name: u.username || slug, pic: userPic(u),
        followers: d.followers_count || d.followersCount || 0,
        chatroomId: d.chatroom && d.chatroom.id,
        live: !!(ls && ls.is_live !== false && d.playback_url),
        playbackUrl: d.playback_url || '',
        title: ls ? ls.session_title || '' : '',
        viewers: ls ? ls.viewer_count || 0 : 0,
        thumb: ls ? pickImage(ls.thumbnail, 480) : '',
        category: ls && ls.categories && ls.categories[0] ? ls.categories[0].name : '',
        started: ls ? ls.start_time || ls.created_at || '' : '',
        isMature: !!(ls && ls.is_mature),
        verified: !!d.verified, bio: u.bio || '',
        socials: { instagram: u.instagram, twitter: u.twitter, youtube: u.youtube, tiktok: u.tiktok, discord: u.discord, facebook: u.facebook }
      });
    }, fresh);
  }

  /* Sadece canlı yayın bilgisi (küçük yanıt). Çevrimdışıysa null döner. */
  function livestream(slug, cb) {
    get('https://kick.com/api/v2/channels/' + encodeURIComponent(slug) + '/livestream', function (err, d) {
      if (err) { cb(err); return; }
      var x = d && d.data;
      if (!x) { cb(null, null); return; }
      cb(null, {
        title: x.session_title || '', viewers: x.viewers || x.viewer_count || 0,
        category: x.category ? x.category.name : '', thumb: pickImage(x.thumbnail, 480),
        started: x.created_at || x.start_time || '',
        isMature: !!x.is_mature
      });
    });
  }

  /* Past broadcasts. Since Dec 2026 Kick lists them at web.kick.com by channel id, with new ids,
     their own preview pictures and lengths in seconds, but without the video address: that comes
     with each broadcast's own details (vodSource). The older list (kick.com/api/v2) is still read
     alongside, matched by start time, for the ids resume points and "Watched" marks were saved
     under, and the view counts; without it the new ids are used. */
  function videos(slug, cb, fresh) {
    var oldList = null, oldDone = false, newRes = null, finished = false;
    function done() {
      if (finished || !oldDone || !newRes) return;
      finished = true;
      if (newRes.err) { cb(newRes.err); return; }
      var byStart = {};
      (oldList || []).forEach(function (o) {
        var t = timeOf(o.start_time || o.created_at);
        if (t) byStart[Math.round(t / 1000)] = o;
      });
      cb(null, newRes.list.map(function (x) {
        var t = Math.round(timeOf(x.start_time) / 1000), old = byStart[t] || byStart[t - 1] || byStart[t + 1] || null;
        return {
          id: (old && old.video && old.video.uuid) || x.id, vid: x.id, channelId: newRes.cid,
          title: x.title || '', source: x.recording_url || '', duration: x.duration || 0, ongoing: !!x.is_live,
          created: x.start_time || '', views: old ? (old.video && old.video.views) || old.views || 0 : 0,
          category: x.category ? x.category.name || '' : '',
          thumb: pickImage(x.thumbnail, 480), thumbFallback: ''
        };
      }).filter(function (x) { return !!x.vid; }));
    }
    cachedGet('https://kick.com/api/v2/channels/' + encodeURIComponent(slug) + '/videos', function (err, d) {
      oldList = err ? null : (Array.isArray(d) ? d : (d && d.data) || []);
      oldDone = true;
      done();
    }, fresh);
    channel(slug, function (err, ch) {
      if (err) { newRes = { err: err }; done(); return; }
      cachedGet('https://web.kick.com/api/v1/channels/' + ch.id + '/videos', function (e2, d) {
        newRes = e2 ? { err: e2 } : { cid: ch.id, list: (d && d.data) || [] };
        done();
      }, fresh);
    });
  }
  /* A past broadcast's video address (asked once, kept in the item). */
  function vodSource(v, cb) {
    if (v.source) { setTimeout(function () { cb(v.source); }, 0); return; }
    if (!v.vid || !v.channelId) { setTimeout(function () { cb(null); }, 0); return; }
    cachedGet('https://web.kick.com/api/v1/channels/' + v.channelId + '/videos/' + encodeURIComponent(v.vid), function (err, d) {
      var url = !err && d && d.data && d.data.recording_url;
      if (url) v.source = url;
      cb(url || null);
    });
  }
  function timeOf(s) {
    if (!s) return 0;
    s = String(s);
    var t = new Date(s.replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')).getTime();
    return isNaN(t) ? 0 : t;
  }

  /* Games / categories ("subcategories" in Kick's API): id, name, viewers, portrait banner. */
  function categoryItem(c) {
    return { id: c.id, slug: c.slug, name: c.name || c.slug, viewers: c.viewers || 0, banner: pickImage(c.banner, 285), isMature: !!c.is_mature };
  }
  /* Search: channels plus games / categories. cb(err, { channels: [...], categories: [...] }) */
  function search(query, cb) {
    return get('https://kick.com/api/search?searched_word=' + encodeURIComponent(query), function (err, d) {
      if (err) { cb(err); return; }
      cb(null, {
        channels: ((d && d.channels) || []).map(function (c) {
          var u = c.user || {};
          return {
            slug: c.slug, name: u.username || c.slug, pic: userPic(u),
            followers: c.followers_count || c.followersCount || 0, live: !!(c.isLive || c.is_live)
          };
        }).filter(function (x) { return !!x.slug; }),
        categories: ((d && d.categories) || []).map(categoryItem).filter(function (x) { return !!x.id; })
      });
    });
  }

  /* All games / categories, most watched first, 24 per page. cb(err, { items, next: page or null }) */
  function categories(page, cb) {
    cachedGet('https://kick.com/api/v1/subcategories?limit=24&page=' + (page || 1), function (err, d) {
      if (err) { cb(err); return; }
      cb(null, {
        items: ((d && d.data) || []).map(categoryItem).filter(function (x) { return !!x.id; }),
        next: d && d.next_page_url ? (page || 1) + 1 : null
      });
    });
  }

  /* A channel's clips: the most viewed of the last month, or of all time if the month has none. */
  function clips(slug, cb) {
    var base = 'https://kick.com/api/v2/channels/' + encodeURIComponent(slug) + '/clips?sort=view&time=';
    function map(d) {
      return ((d && d.clips) || []).map(function (c) {
        return {
          id: c.id, title: c.title || '', source: c.video_url || c.clip_url || '', thumb: c.thumbnail_url || '',
          duration: c.duration || 0, views: c.views || c.view_count || 0, created: c.created_at || '',
          category: c.category ? c.category.name : ''
        };
      }).filter(function (x) { return !!x.source; });
    }
    cachedGet(base + 'month', function (err, d) {
      if (err) { cb(err); return; }
      var list = map(d);
      if (list.length) { cb(null, list); return; }
      cachedGet(base + 'all', function (e2, d2) { cb(e2 || null, e2 ? null : map(d2)); });
    });
  }

  /* Newest published release of this app on GitHub (checked at most once a day). cb(tag or null) */
  function latestRelease(cb) {
    get('https://api.github.com/repos/mahmutisik/light-kick-tv/releases/latest', function (err, d) {
      cb(!err && d && typeof d.tag_name === 'string' ? d.tag_name : null);
    });
  }

  /* Recent chat messages of a live channel (Kick returns the last ~25, newest first). */
  function chatHistory(channelId, cb) {
    get('https://kick.com/api/v2/channels/' + encodeURIComponent(channelId) + '/messages', function (err, d) {
      if (err) { cb(err); return; }
      var list = (d && d.data && d.data.messages) || [];
      cb(null, list.map(function (m) {
        var s = m.sender || {};
        return { id: m.id, user: s.username || '?', color: (s.identity || {}).color, content: m.content || '' };
      }).filter(function (m) { return !!m.content; }));
    });
  }

  /* Sohbet için Pusher ayarlarını Kick'ten öğren; olmazsa bilinen değeri kullan. */
  /* The chat server settings rarely change: the last ones are used right away (chat connects one
     round trip sooner) and refreshed in the background at most once a day. */
  function chatConfig(channelId, cb) {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('kickizle.pusher')); } catch (e) {}
    if (saved && saved.key && saved.cluster) {
      cb({ key: saved.key, cluster: saved.cluster });
      if (Date.now() - (saved.at || 0) > 86400000) fetchChatConfig(channelId, function () {});
      return;
    }
    fetchChatConfig(channelId, cb);
  }
  function fetchChatConfig(channelId, cb) {
    var fallback = { key: '34bf7a0ff419a2a775b9', cluster: 'us2' };
    var id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
    request('POST', 'https://web.kick.com/api/v1/realtime/channels/' + encodeURIComponent(channelId) + '/chat/connection',
      { client: { id: id, type: 'web' }, capabilities: { accepted_providers: [{ provider: 'pusher' }] } },
      function (err, d) {
        var items = (!err && d && d.data && d.data.connections) || [];
        for (var i = 0; i < items.length; i++) {
          var c = items[i].credentials || {};
          if (items[i].provider === 'pusher' && /^[a-zA-Z0-9]{8,64}$/.test(c.app_key || '') && /^[a-z0-9-]{1,24}$/.test(c.cluster || '')) {
            try { localStorage.setItem('kickizle.pusher', JSON.stringify({ key: c.app_key, cluster: c.cluster, at: Date.now() })); } catch (e) {}
            cb({ key: c.app_key, cluster: c.cluster }); return;
          }
        }
        cb(fallback);
      }, 6000);
  }

  return {
    DEV: DEV, proxied: proxied,
    setSimulate: function (mode) { if (DEV) simulate = mode || ''; },
    livestreams: livestreams, categories: categories, clips: clips, latestRelease: latestRelease, channel: channel, livestream: livestream, videos: videos, vodSource: vodSource, chatHistory: chatHistory, search: search, chatConfig: chatConfig
  };
}());
