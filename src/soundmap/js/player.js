/* ==========================================================================
   WLSA Sound Art Club — Shanghai Sound Map: the ONE global player.
   Every Play button on the site (map popup, list card, detail page, admin
   queue) feeds this single bottom bar, so audio never overlaps and
   screen-reader users have exactly one predictable control point.
   ========================================================================== */
(function () {
  'use strict';

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./audio-worker.js').catch(function () {
      // The native media URL also works without a worker.
    });
  }

  var bar = document.getElementById('player-bar');
  var audio = document.getElementById('player-audio');
  var toggleBtn = document.getElementById('player-toggle');
  var titleEl = document.getElementById('player-title');
  var subEl = document.getElementById('player-sub');
  var storyLink = document.getElementById('player-story');
  var closeBtn = document.getElementById('player-close');
  var iconPlay = toggleBtn.querySelector('.icon-play');
  var iconPause = toggleBtn.querySelector('.icon-pause');

  var current = null;              // { sound, url }
  var urlCache = {};               // audio_path -> { promise, expiresAt }
  var selection = 0;
  var retried = false;
  var errored = false;             // the 'error' event already reported this load

  var SB = function () { return window.SoundMap.sb; };

  /* Signed URLs: the audio bucket is PRIVATE. Approved audio is served to the
     public via 4-hour signed URLs, cached per session and refreshed on 403. */
  function signedUrl(sound) {
    var path = sound.audio_path;
    var hit = urlCache[path];
    if (hit && hit.expiresAt > Date.now() + 60000) return hit.promise;

    // Share an in-flight signing request with Play if the visitor clicks early.
    var entry = { expiresAt: Date.now() + 14400 * 1000 };
    entry.promise = SB().storage.from('audio').createSignedUrl(path, 14400).then(function (res) {
      if (res.error) throw res.error;
      return res.data.signedUrl;
    }).catch(function (err) {
      if (urlCache[path] === entry) delete urlCache[path];
      throw err;
    });
    urlCache[path] = entry;
    return entry.promise;
  }

  function prepare(sound) {
    if (sound.audio_path && SB()) {
      signedUrl(sound).catch(function () { /* Play will retry and report a persistent error. */ });
    }
  }

  function setBarState(state) {
    toggleBtn.classList.toggle('is-loading', state === 'loading');
    iconPlay.hidden = state === 'playing';
    iconPause.hidden = state !== 'playing';
    toggleBtn.setAttribute('aria-label', state === 'playing' ? 'Pause 暂停' : 'Play 播放');
  }

  function showTrack(sound) {
    titleEl.textContent = sound.title_en + ' · ' + sound.title_cn;
    subEl.textContent = [sound.trackLabel, window.SoundMap.label('category', sound.category).cn,
      window.SoundMap.label('time', sound.time_of_day).cn, sound.place_cn].filter(Boolean).join(' · ');
    storyLink.href = '#/sound/' + sound.id;
    storyLink.hidden = false;
    bar.hidden = false;
    document.body.classList.add('player-open');
  }

  /* play() rejects without firing an error event in some failure modes;
     report that unless the error event already said something specific. */
  function playCurrent() {
    setBarState('loading');
    var track = current;
    return audio.play().then(function () {
      if (current !== track) return false;
      setBarState('playing');
      return true;
    }).catch(function (err) {
      if (current !== track) return false;
      setBarState('paused');
      if (err && err.name === 'NotAllowedError') {
        subEl.textContent = 'Tap Play to start · 请点击播放';
        return false;
      }
      if (!errored && (!err || err.name !== 'AbortError')) {
        window.SoundMap.showBanner('Playback failed. 播放失败，请重试。', 'error');
      }
      return false;
    });
  }

  function start() {
    playCurrent().then(function (ok) {
      if (ok && current) {
        window.SoundMap.announce('Now playing: ' + current.sound.title_en + ' · 正在播放：' + current.sound.title_cn);
      }
    });
  }

  async function toggle(sound) {
    if (!window.SoundMap.sb) {
      window.SoundMap.showBanner('The site is not configured yet — fill in config.js first. 网站尚未配置，请先填写 config.js。', 'error');
      return;
    }
    var request = ++selection;
    if (current && current.sound.audio_path === sound.audio_path && !audio.error) {
      if (audio.paused) playCurrent();
      else { audio.pause(); setBarState('paused'); }
      return;
    }
    if (audio.error && current) delete urlCache[current.sound.audio_path];
    stopTrack();
    retried = false;
    errored = false;
    showTrack(sound);
    subEl.textContent = 'Loading audio… 正在加载音频…';
    toggleBtn.disabled = true;
    setBarState('loading');
    try {
      var url = await signedUrl(sound);
      if (selection !== request) return;
      current = { sound: sound, url: url };
      toggleBtn.disabled = false;
      audio.src = url;
      start();
    } catch (err) {
      if (selection !== request) return;
      stop();
      window.SoundMap.showBanner('Could not load the audio for this sound. ' + err.message + ' · 无法加载这段声音的音频。', 'error');
    }
  }

  function stopTrack() {
    current = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  function stop() {
    selection++;
    stopTrack();
    toggleBtn.disabled = false;
    bar.hidden = true;
    document.body.classList.remove('player-open');
    setBarState('paused');
  }

  toggleBtn.addEventListener('click', function () {
    if (!current) return;
    if (audio.error) toggle(current.sound);
    else if (audio.paused) playCurrent();
    else { audio.pause(); setBarState('paused'); }
  });

  closeBtn.addEventListener('click', stop);

  audio.addEventListener('playing', function () {
    if (current) showTrack(current.sound);
    setBarState('playing');
  });
  audio.addEventListener('pause', function () { if (current) setBarState('paused'); });
  audio.addEventListener('ended', function () { setBarState('paused'); });
  audio.addEventListener('error', function () {
    if (!current || !audio.error) return;
    var code = audio.error && audio.error.code;
    errored = true;
    subEl.textContent = 'Playback interrupted · 点击重试';
    // Some browsers also report an expired or interrupted URL as code 4.
    if (code === 3 || (code === 4 && retried)) {
      setBarState('paused');
      window.SoundMap.showBanner('Could not play this recording. Tap Play to retry. 音频无法播放，请点击播放重试。', 'error');
      return;
    }
    /* 1 = MEDIA_ERR_ABORTED: the user or the app interrupted; no banner. */
    if (code === 1) { setBarState('paused'); return; }
    /* 2 = MEDIA_ERR_NETWORK (or unknown): the signed URL may have expired
       mid-session — refresh once and retry. */
    if (!retried) {
      retried = true;
      var sound = current.sound;
      var request = selection;
      delete urlCache[sound.audio_path];
      signedUrl(sound).then(function (url) {
        if (selection !== request) return;
        audio.src = url;
        audio.play().catch(function () { setBarState('paused'); });
      }).catch(function () {
        if (selection !== request) return;
        setBarState('paused');
        window.SoundMap.showBanner('Audio failed to load. 音频加载失败，请稍后再试。', 'error');
      });
    } else {
      setBarState('paused');
      window.SoundMap.showBanner('Audio failed to load. 音频加载失败，请稍后再试。', 'error');
    }
  });

  window.SoundMap = window.SoundMap || {};
  window.SoundMap.Player = {
    prepare: prepare,
    toggle: toggle,
    stop: stop,
    isPlaying: function (id) { return !!(current && current.sound.id === id && !audio.paused); }
  };
})();
