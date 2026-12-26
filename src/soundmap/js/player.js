/* ==========================================================================
   WLSA Sound Art Club — Shanghai Sound Map: the ONE global player.
   Every Play button on the site (map popup, list card, detail page, admin
   queue) feeds this single bottom bar, so audio never overlaps and
   screen-reader users have exactly one predictable control point.
   ========================================================================== */
(function () {
  'use strict';

  // On a first visit the worker can still be installing when Play is tapped.
  // Bound that wait so browsers without worker support use native streaming.
  var streamingReady = Promise.resolve();
  if ('serviceWorker' in navigator) {
    streamingReady = new Promise(function (resolve) {
      function ready() {
        navigator.serviceWorker.removeEventListener('controllerchange', ready);
        resolve();
      }
      navigator.serviceWorker.addEventListener('controllerchange', ready);
      navigator.serviceWorker.register('./audio-worker.js').then(function () {
        if (navigator.serviceWorker.controller) ready();
      }).catch(ready);
      setTimeout(ready, 12000);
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

  // Some browsers wait for the tail of an MP3 before decoding its first
  // frame. Append complete buffers as they arrive on browsers with MP3 MSE.
  function attachAudio(track) {
    if (!/\.mp3$/i.test(track.sound.audio_path) || !window.MediaSource ||
        !MediaSource.isTypeSupported('audio/mpeg')) {
      audio.src = track.url;
      return;
    }
    var source = new MediaSource();
    track.controller = new AbortController();
    track.objectUrl = URL.createObjectURL(source);
    source.addEventListener('sourceopen', async function () {
      if (track !== current) return;
      try {
        var buffer = source.addSourceBuffer('audio/mpeg');
        var response = await fetch(track.url, {
          headers: { Range: 'bytes=0-' }, signal: track.controller.signal
        });
        if (!response.ok) throw new Error('Audio unavailable');
        var reader = response.body.getReader();
        while (current === track && source.readyState === 'open') {
          var chunk = await reader.read();
          if (current !== track) return;
          if (chunk.done) {
            source.endOfStream();
            break;
          }
          await new Promise(function (resolve) {
            buffer.addEventListener('updateend', resolve, { once: true });
            buffer.appendBuffer(chunk.value);
          });
        }
      } catch (err) {
        if (current !== track) return;
        track.controller.abort();
        audio.src = track.url;
        playCurrent();
      }
    }, { once: true });
    audio.src = track.objectUrl;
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
      await streamingReady;
      if (selection !== request) return;
      current = { sound: sound, url: url };
      toggleBtn.disabled = false;
      attachAudio(current);
      start();
    } catch (err) {
      if (selection !== request) return;
      stop();
      window.SoundMap.showBanner('Could not load the audio for this sound. ' + err.message + ' · 无法加载这段声音的音频。', 'error');
    }
  }

  function stopTrack() {
    if (current && current.controller) current.controller.abort();
    if (current && current.objectUrl) URL.revokeObjectURL(current.objectUrl);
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
    if (!current) return;
    showTrack(current.sound);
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
        stopTrack();
        current = { sound: sound, url: url };
        errored = false;
        attachAudio(current);
        start();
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
