/* TV üzerinde kalıcı küçük veriler: profiller ve her profilin kendi listeleri (takip, son izlenen,
   kaldığın yer...), cihaz geneli tercihler (kalite, sohbet, arayüz dili...). */
var Store = (function () {
  'use strict';
  function read(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; } catch (e) { return fallback; }
  }
  function write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
  function remove(key) { try { localStorage.removeItem(key); } catch (e) {} }

  /* ---------- Profiles ----------
     Up to 5. Each profile's lists live under "kickizle.p<id>.<name>"; the rest (quality, chat,
     UI language, measured speed...) belongs to the TV. */
  var MAX_PROFILES = 5;
  var PROFILE_DATA = ['recent', 'follows', 'searches', 'resume', 'continue', 'watched', 'visits', 'filter', 'lastlive', 'lang', 'autoplay'];
  var pid = null;
  function pkey(name) { return 'kickizle.p' + pid + '.' + name; }
  function pget(name, fallback) { return pid === null ? fallback : read(pkey(name), fallback); }
  function pset(name, value) { if (pid !== null) write(pkey(name), value); }

  function profiles() { return read('kickizle.profiles', []); }
  function saveProfiles(list) { write('kickizle.profiles', list); }
  function findProfile(id) { var l = profiles(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  /* No profile yet (a new install, or an update from before profiles): the app asks for the first
     one; until then nothing is kept per profile. */
  function initProfiles() {
    var list = profiles();
    if (!list.length) { pid = null; return null; }
    var last = read('kickizle.lastProfile', null);
    pid = findProfile(last) ? last : list[0].id;
    return pid;
  }
  /* Lists kept by a version before profiles ("kickizle.<name>"). */
  function legacyKeys() {
    return PROFILE_DATA.filter(function (n) { try { return localStorage.getItem('kickizle.' + n) !== null; } catch (e) { return false; } });
  }
  function hasLegacy() { return legacyKeys().length > 0; }
  /* ...become this profile's. */
  function adoptLegacy(id) {
    legacyKeys().forEach(function (n) {
      try { localStorage.setItem('kickizle.p' + id + '.' + n, localStorage.getItem('kickizle.' + n)); } catch (e) {}
      remove('kickizle.' + n);
    });
  }
  function useProfile(id) {
    if (!findProfile(id)) return false;
    pid = id;
    write('kickizle.lastProfile', id);
    return true;
  }
  function createProfile(name, avatar, pin) {
    var list = profiles();
    if (list.length >= MAX_PROFILES) return null;
    var id = 1;
    list.forEach(function (p) { if (p.id >= id) id = p.id + 1; });
    list.push({ id: id, name: name, avatar: avatar || 1, pin: pin || null });
    saveProfiles(list);
    return id;
  }
  function updateProfile(id, name, avatar, pin) {
    var list = profiles();
    list.forEach(function (p) { if (p.id === id) { p.name = name; p.avatar = avatar; p.pin = pin || null; } });
    saveProfiles(list);
  }
  /* Removes the profile and all its lists. The last profile can't be removed. */
  function deleteProfile(id) {
    var list = profiles();
    if (list.length <= 1) return false;
    saveProfiles(list.filter(function (p) { return p.id !== id; }));
    PROFILE_DATA.forEach(function (n) { remove('kickizle.p' + id + '.' + n); });
    if (pid === id) pid = null;
    return true;
  }

  /* ---------- The current profile's lists ---------- */
  function recent() { return pget('recent', []); }
  function addRecent(ch) {
    if (!ch || !ch.slug) return;
    var list = recent().filter(function (x) { return x.slug !== ch.slug; });
    list.unshift({ slug: ch.slug, name: ch.name || ch.slug, pic: ch.pic || '' });
    pset('recent', list.slice(0, 8));
  }

  /* Takip edilen kanallar: sadece bu TV'de, profil başına tutulur; Kick hesabı gerekmez. */
  function follows() { return pget('follows', []); }
  function isFollowed(slug) { return follows().some(function (x) { return x.slug === slug; }); }
  function follow(ch) {
    if (!ch || !ch.slug || isFollowed(ch.slug)) return;
    var list = follows();
    list.unshift({ slug: ch.slug, name: ch.name || ch.slug, pic: ch.pic || '' });
    pset('follows', list.slice(0, 50));
  }
  function unfollow(slug) { pset('follows', follows().filter(function (x) { return x.slug !== slug; })); }

  /* Arama geçmişi: en yeni başta, en fazla 10, büyük/küçük harf farkı yok sayılır. */
  function searches() { return pget('searches', []); }
  function addSearch(q) {
    q = String(q || '').replace(/^\s+|\s+$/g, '');
    if (q.length < 2) return;
    var low = q.toLowerCase();
    var list = searches().filter(function (x) { return x.toLowerCase() !== low; });
    list.unshift(q);
    pset('searches', list.slice(0, 10));
  }
  function clearSearches() { pset('searches', []); }

  function resumeAll() { return pget('resume', {}); }
  function getResume(id) { var r = resumeAll()[id]; return r || null; }
  function setResume(id, time, duration) {
    if (!id) return;
    var all = resumeAll();
    // Within the last minute counts as watched to the end: no resume point (it starts from the
    // beginning next time), but it is remembered as watched.
    if (time >= 30 && duration && duration - time < 60) setWatched(id);
    if (!time || time < 30 || (duration && duration - time < 60)) delete all[id];
    else all[id] = { t: Math.floor(time), d: Math.floor(duration || 0), at: Date.now() };
    var ids = Object.keys(all).sort(function (a, b) { return all[b].at - all[a].at; });
    for (var i = 60; i < ids.length; i++) delete all[ids[i]];
    pset('resume', all);
  }

  /* What "Continue watching" needs to show and play a broadcast without opening its channel
     (title, picture, video address...), kept for the 20 most recently played. */
  function saveContinue(v) {
    if (!v || !v.id || !v.source) return;
    var all = pget('continue', {});
    all[v.id] = { id: v.id, source: v.source, title: v.title || '', thumb: v.thumb || '', thumbFallback: v.thumbFallback || '',
      duration: v.duration || 0, created: v.created || '', channel: v.channel || '', slug: v.slug || '', ongoing: !!v.ongoing, at: Date.now() };
    var ids = Object.keys(all).sort(function (a, b) { return all[b].at - all[a].at; });
    for (var i = 20; i < ids.length; i++) delete all[ids[i]];
    pset('continue', all);
  }
  /* Half-watched broadcasts (a resume point exists), most recently watched first. */
  function continueList(max) {
    var all = pget('continue', {}), res = resumeAll();
    return Object.keys(all).filter(function (id) { return res[id] && res[id].t; })
      .sort(function (a, b) { return res[b].at - res[a].at; })
      .slice(0, max).map(function (id) { return all[id]; });
  }

  /* Past broadcasts watched to the end (id -> when), the newest 200. */
  function watchedAll() { return pget('watched', {}); }
  function isWatched(id) { return !!(id && watchedAll()[id]); }
  function setWatched(id) {
    if (!id) return;
    var all = watchedAll();
    all[id] = Date.now();
    var ids = Object.keys(all).sort(function (a, b) { return all[b] - all[a]; });
    for (var i = 200; i < ids.length; i++) delete all[ids[i]];
    pset('watched', all);
  }

  return {
    get: read, set: write, pget: pget, pset: pset,
    MAX_PROFILES: MAX_PROFILES, profiles: profiles, profile: function () { return findProfile(pid); }, profileId: function () { return pid; },
    initProfiles: initProfiles, hasLegacy: hasLegacy, adoptLegacy: adoptLegacy, useProfile: useProfile, createProfile: createProfile, updateProfile: updateProfile, deleteProfile: deleteProfile,
    recent: recent, addRecent: addRecent,
    follows: follows, isFollowed: isFollowed, follow: follow, unfollow: unfollow,
    searches: searches, addSearch: addSearch, clearSearches: clearSearches,
    getResume: getResume, setResume: setResume, isWatched: isWatched, setWatched: setWatched,
    saveContinue: saveContinue, continueList: continueList
  };
}());
