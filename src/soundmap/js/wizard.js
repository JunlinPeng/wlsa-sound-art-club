/* ==========================================================================
   WLSA Sound Art Club — Shanghai Sound Map: submit wizard + my submissions.
   #/submit           3-step wizard (member AND admin — admins get "Save &
                     Publish"): sound → location → bilingual descriptions.
   #/submissions      Own rows with status badges, review notes, edit &
                     resubmit (RLS resets to pending), two-step withdraw.
   ========================================================================== */
(function () {
  'use strict';

  var S = window.SoundMap;
  var MAX_BYTES = 20 * 1024 * 1024;
  var BBOX = { lngMin: 120.0, lngMax: 122.5, latMin: 30.5, latMax: 32.0 };

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function extOf(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }

  function validateFile(file) {
    if (!file) return 'Choose an audio file. 请选择音频文件。';
    var ext = extOf(file.name);
    if (ext === 'amr') {
      return 'WeChat voice messages (.amr) cannot be uploaded — re-record with your phone\'s voice-memo app. '
        + '微信语音无法直接上传，请用手机自带录音应用重新录制。';
    }
    if (ext !== 'mp3' && ext !== 'm4a') {
      return 'Only .mp3 and .m4a files are supported. 仅支持 mp3 和 m4a 格式。';
    }
    if (file.size > MAX_BYTES) {
      return 'The file is larger than 20 MB. 文件超过 20 MB。';
    }
    return null;
  }

  /* The filename alone can lie: some phone voice recorders write legacy
     MPEG Layer II audio into a file named .mp3, which browsers cannot
     decode. Sniff the magic bytes and refuse anything unplayable. */
  async function sniffAudio(file) {
    var ext = extOf(file.name);
    var head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    var ok;
    if (ext === 'mp3') {
      // An "ID3" tag, or an MPEG frame header whose layer bits are 01
      // (Layer III). Layer II (10), Layer I (11) and reserved (00) all fail.
      ok = (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33)
        || (head[0] === 0xFF && (head[1] & 0x06) === 0x02);
    } else {
      // ISO-BMFF/MP4 container: "ftyp" at offset 4 (every iPhone voice memo).
      ok = head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70;
    }
    if (ok) return null;
    return ext === 'mp3'
      ? 'This recording is in a legacy format (MPEG Layer II) your browser can\'t play — re-export it as MP3 or M4A/AAC from your recorder app. '
        + '这段录音是旧的 MPEG Layer II 格式，浏览器无法播放——请在录音应用里重新导出为 MP3 或 M4A/AAC。'
      : 'This .m4a file does not contain AAC audio your browser can play — re-export it from your recorder app. '
        + '这个 m4a 文件不含浏览器可播放的 AAC 音频——请在录音应用里重新导出。';
  }

  /* Storage content type by real container; browsers check it when playing. */
  function audioType(file) {
    return extOf(file.name) === 'm4a' ? 'audio/mp4' : 'audio/mpeg';
  }

  function bboxOk(lng, lat) {
    return lng >= BBOX.lngMin && lng <= BBOX.lngMax && lat >= BBOX.latMin && lat <= BBOX.latMax;
  }

  /* --------------------------------------------------------------- draft --- */
  /* Every field of the wizard lives in the render closure, so ANY re-render —
     a re-route, a sign-out, the tab coming back, the student clicking Map and
     returning — used to throw the whole submission away. A 20 MB recording plus
     a story and a Chinese audio description is a lot of work to lose to a
     re-render the student never asked for.

     Text is kept in localStorage, keyed per user so a shared school laptop
     never shows one student another's draft. The chosen files are deliberately
     not kept. A restored draft asks for the recordings to be picked again. */
  var DRAFT_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

  function draftKey() {
    return (S.state.user && S.state.user.id) ? 'soundmap:draft:' + S.state.user.id : null;
  }

  /* Fields worth restoring — an untouched form must not look like a draft. */
  var DRAFT_FIELDS = ['title_en', 'title_cn', 'place_cn', 'audio_description_cn',
    'audio_description_en', 'description_author'];

  function draftHasContent(d) {
    return DRAFT_FIELDS.some(function (k) { return d && d[k] && String(d[k]).trim(); });
  }

  function saveDraft(w) {
    var key = draftKey();
    if (!key || w.mode !== 'create' || w.saving) return;
    try {
      localStorage.setItem(key, JSON.stringify({
        step: w.step, hadFile: Object.keys(w.files).length > 0, data: w.data, savedAt: Date.now()
      }));
    } catch (e) { /* private mode or quota — a missing safety copy is not fatal */ }
  }

  function loadDraft() {
    var key = draftKey();
    if (!key) return null;
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !d.data || typeof d.data !== 'object') return null;
      if (Date.now() - (d.savedAt || 0) > DRAFT_MAX_AGE) { localStorage.removeItem(key); return null; }
      return d;
    } catch (e) { return null; }
  }

  function clearDraft() {
    var key = draftKey();
    if (!key) return;
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------ step HTML -- */

  function fileField(w, key, label) {
    var selected = w.files[key] ? w.files[key].name : '';
    if (!selected && w.row && w.row[key]) selected = 'Current recording saved · 已有录音，可选择新文件替换';
    return '<div class="field"><label for="' + key + '">' + label + ' *</label>'
      + '<input id="' + key + '" type="file" aria-describedby="note-' + key + '" accept=".mp3,.m4a,audio/mpeg,audio/mp4">'
      + '<p class="hint" id="note-' + key + '" data-file-note="' + key + '">'
      + (selected ? S.esc(selected) : 'MP3 / M4A · Up to 20 MB 每个文件最多 20 MB')
      + '</p></div>';
  }

  function step1Html(w) {
    return '<div class="wizard-step is-active"><h2>Step 1 · The sound 声音</h2>'
      + fileField(w, 'audio_path', 'Original sound · 声音原始录音')
      + '<div class="field"><label for="w-title-en">Title (English) · 英文标题 <span class="required">*</span></label>'
      + '<input id="w-title-en" type="text" required maxlength="120" value="' + S.esc(w.data.title_en) + '" placeholder="e.g. The ferry horn at dawn 渡轮的汽笛">'
      + '<p class="hint">A short, vivid name for the sound. 给这段声音起一个简短生动的名字。</p></div>'
      + '<div class="field"><label for="w-title-cn">Title (中文) <span class="required">*</span></label>'
      + '<input id="w-title-cn" type="text" required maxlength="120" value="' + S.esc(w.data.title_cn) + '"></div>'
      + '</div>';
  }

  function step2Html(w) {
    var selected = (w.data.lng != null)
      ? 'Selected 已选：' + Number(w.data.lng).toFixed(6) + ', ' + Number(w.data.lat).toFixed(6) + ' — ' + S.esc(w.data.place_cn || '(no name yet 尚未命名)')
      : 'No location yet 尚未选择位置';
    return '<div class="wizard-step is-active">'
      + '<h2>Step 2 · Where was it recorded? <span class="nav-cn">地点</span></h2>'
      + '<p class="hint">Search a place, then click the map or drag the pin to fine-tune. Coordinates stay GCJ-02 (AMap) — never type phone-GPS values. '
        + '搜索地点，然后点击地图或拖动图钉微调。坐标使用高德 GCJ-02 坐标系——请勿输入手机 GPS 坐标。</p>'
      + '<div id="w-search-row"><input id="w-search" type="text" placeholder="Search Shanghai 搜索上海地点，如：外滩、田子坊、豫园">'
      + '<button id="w-search-btn" class="btn btn-sm" type="button">Search 搜索</button></div>'
      + '<div id="wizard-picker"></div>'
      + '<p id="w-selected" class="map-count">' + selected + '</p>'
      + '<div class="field"><label for="w-place-cn">Exact place · 具体地点 *</label>'
      + '<input id="w-place-cn" type="text" required value="' + S.esc(w.data.place_cn) + '" placeholder="e.g. School courtyard, east gate · 学校庭院东门"></div>'
      + '<button id="w-manual-toggle" class="btn btn-sm" type="button" aria-expanded="false">Enter coordinates manually 手动输入坐标</button>'
      + '<div id="w-manual" class="card" hidden>'
      + '<div class="field-row">'
      + '<div class="field"><label for="w-lng">Longitude · 经度 <span class="required">*</span></label>'
      + '<input id="w-lng" type="number" step="0.000001" min="120.0" max="122.5" value="' + (w.data.lng == null ? '' : Number(w.data.lng).toFixed(6)) + '"></div>'
      + '<div class="field"><label for="w-lat">Latitude · 纬度 <span class="required">*</span></label>'
      + '<input id="w-lat" type="number" step="0.000001" min="30.5" max="32.0" value="' + (w.data.lat == null ? '' : Number(w.data.lat).toFixed(6)) + '"></div>'
      + '</div>'
      + '<p class="hint">Must be inside the Shanghai area (lng 120.0–122.5, lat 30.5–32.0). 必须位于上海市范围（经度 120.0–122.5，纬度 30.5–32.0）。</p>'
      + '</div>'
      + '</div>';
  }

  function step3Html(w) {
    return '<div class="wizard-step is-active"><h2>Step 3 · Descriptions 声音描述</h2>'
      + ['cn', 'en'].map(function (lang) {
        var label = lang === 'cn' ? 'Chinese 中文' : 'English 英文';
        return '<div class="field"><label for="w-ad-' + lang + '">' + label + ' · Written description 文字描述 *</label>'
          + '<textarea required id="w-ad-' + lang + '" rows="3">' + S.esc(w.data['audio_description_' + lang]) + '</textarea></div>'
          + fileField(w, 'narration_' + lang + '_path', label + ' · Recorded description 描述录音');
      }).join('')
      + '<div class="field"><label for="w-author">Description by · 描述作者 *</label>'
      + '<input id="w-author" type="text" required value="' + S.esc(w.data.description_author) + '"></div></div>';
  }

  /* ------------------------------------------------------------ the wizard -- */

  function render(el, params) {
    var destroyed = false;
    var w = {
      mode: params.id ? 'edit' : 'create',
      isAdmin: S.isAdmin(),
      id: params.id || null,
      row: null,
      step: 0,
      files: {},
      saving: false,
      _cleanupStep2: null,
      data: {
        title_en: '', title_cn: '',
        place_cn: '', lng: null, lat: null,
        audio_description_cn: '', audio_description_en: '', description_author: ''
      }
    };

    /* Restore before the first renderStep(), so the fields paint with the
       student's text already in them. Edit mode has a real row to work from
       and never touches the draft. */
    var restored = null;
    if (w.mode === 'create') {
      var d = loadDraft();
      if (d && draftHasContent(d.data)) {
        Object.keys(w.data).forEach(function (k) { if (d.data[k] != null) w.data[k] = d.data[k]; });
        /* The recording cannot be carried across, so a draft from mid-flow goes
           back to step 1 for the file and walks forward again — every answer is
           still filled in. */
        w.step = 0;
        restored = d;
      }
    }

    el.innerHTML =
      '<div class="view-content">'
      + '<h1 class="view-title" id="w-title">' + (w.mode === 'edit' ? 'Edit sound · 编辑声音' : 'Add a sound · 添加声音') + '</h1>'
      + '<ol class="steps-indicator">'
      + '<li class="step-pill" data-pill="0">1 · Recording 录音</li>'
      + '<li class="step-pill" data-pill="1">2 · Location 地点</li>'
      + '<li class="step-pill" data-pill="2">3 · Descriptions 描述</li>'
      + '</ol>'
      + '<div id="w-step"></div>'
      + '<div class="wizard-nav">'
      + '<button id="w-back" class="btn" type="button" hidden>Back 上一步</button>'
      + '<span class="flex-spacer"></span>'
      + '<button id="w-next" class="btn btn-primary" type="button"></button>'
      + '</div>'
      + '<p id="w-saving" class="map-count" hidden>Saving… 正在保存…</p>'
      + '</div>';

    el.querySelector('#w-back').addEventListener('click', function () {
      if (w.saving) return;
      w.step -= 1;
      renderStep();
      window.scrollTo(0, 0);
    });
    el.querySelector('#w-next').addEventListener('click', next);

    /* Autosave on every edit, not just on Next — a field the student typed but
       never advanced past is exactly the work worth keeping. #main is reused by
       every view, so these must be removed in destroy() or they would pile up
       and keep saving a stale `w` from a wizard that is long gone. */
    function onEdit() { captureFields(); saveDraft(w); }
    el.addEventListener('input', onEdit);
    el.addEventListener('change', onEdit);

    /* A tab switch is both when this matters most and when supabase-js re-reads
       the session, so capture on the way out as well. */
    function captureNow() { captureFields(); saveDraft(w); }
    function onVisibility() { if (document.hidden) captureNow(); }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', captureNow);
    window.addEventListener('beforeunload', captureNow);

    /* ------------------------------ edit mode: load the row and pre-fill ---- */

    function prefill(row) {
      w.row = row;
      Object.keys(w.data).forEach(function (k) {
        if (row[k] != null) w.data[k] = row[k];
      });
    }

    /* ------------------------------ step machinery ------------------------ */

    function renderStep() {
      if (w._cleanupStep2) { w._cleanupStep2(); w._cleanupStep2 = null; }
      var stepEl = el.querySelector('#w-step');
      if (w.step === 0) { stepEl.innerHTML = step1Html(w); }
      else if (w.step === 1) { stepEl.innerHTML = step2Html(w); setupStep2(w, stepEl); }
      else { stepEl.innerHTML = step3Html(w); }

      bindFiles(stepEl);
      el.querySelectorAll('.step-pill').forEach(function (p) {
        var n = Number(p.getAttribute('data-pill'));
        p.classList.toggle('is-current', n === w.step);
        p.classList.toggle('is-done', n < w.step);
      });

      el.querySelector('#w-back').hidden = w.step === 0;
      var nextBtn = el.querySelector('#w-next');
      nextBtn.textContent = w.step === 2
        ? (w.isAdmin ? 'Save & Publish · 保存并发布' : 'Submit · 提交')
        : 'Next · 下一步';
    }

    function bindFiles(stepEl) {
      stepEl.querySelectorAll('input[type=file]').forEach(function (input) {
        input.addEventListener('change', function () {
          var file = input.files[0];
          if (!file) return;
          var err = validateFile(file);
          if (err) {
            input.value = '';
            S.showBanner(err, 'error');
            return;
          }
          w.files[input.id] = file;
          stepEl.querySelector('[data-file-note="' + input.id + '"]').textContent = file.name;
        });
      });
    }

    function setupStep2(w, stepEl) {
      var pickerEl = stepEl.querySelector('#wizard-picker');
      var selectedEl = stepEl.querySelector('#w-selected');
      var manualEl = stepEl.querySelector('#w-manual');
      var toggleBtn = stepEl.querySelector('#w-manual-toggle');
      var map = null;
      var marker = null;

      function showSelected() {
        var d = w.data;
        selectedEl.textContent = (d.lng != null && !isNaN(d.lng))
          ? 'Selected 已选：' + Number(d.lng).toFixed(6) + ', ' + Number(d.lat).toFixed(6) + ' — ' + (d.place_cn || '(no name yet 尚未命名)')
          : 'No location yet 尚未选择位置';
      }

      function setCoords(lng, lat, place) {
        w.data.lng = lng; w.data.lat = lat;
        if (place !== null) w.data.place_cn = place;
        stepEl.querySelector('#w-place-cn').value = w.data.place_cn;
        stepEl.querySelector('#w-lng').value = Number(lng).toFixed(6);
        stepEl.querySelector('#w-lat').value = Number(lat).toFixed(6);
        showSelected();
        saveDraft(w);
      }

      toggleBtn.addEventListener('click', function () {
        manualEl.hidden = !manualEl.hidden;
        toggleBtn.setAttribute('aria-expanded', String(!manualEl.hidden));
      });

      stepEl.querySelector('#w-place-cn').addEventListener('input', function (e) {
        w.data.place_cn = e.target.value.trim(); showSelected();
      });
      stepEl.querySelector('#w-lng').addEventListener('input', function (e) {
        w.data.lng = parseFloat(e.target.value); showSelected();
      });
      stepEl.querySelector('#w-lat').addEventListener('input', function (e) {
        w.data.lat = parseFloat(e.target.value); showSelected();
      });

      w._cleanupStep2 = function () {
        if (map) { try { map.destroy(); } catch (e) { /* noop */ } map = null; }
        marker = null;
      };

      if (!S.Map || !S.configured()) {
        pickerEl.innerHTML = '<p style="color:var(--muted)">The map is unavailable — use manual entry below. 地图不可用，请使用下方的手动输入。</p>';
        stepEl.querySelector('#w-search-row').hidden = true;
        manualEl.hidden = false;
        toggleBtn.hidden = true;
        return;
      }

      S.Map.load().then(function (AMap) {
        if (!pickerEl.isConnected || destroyed) return;
        map = new AMap.Map(pickerEl, {
          center: [w.data.lng != null ? w.data.lng : 121.4737, w.data.lat != null ? w.data.lat : 31.2304],
          zoom: w.data.lng != null ? 15 : 12,
          mapStyle: 'amap://styles/normal'
        });
        var geocoder = new AMap.Geocoder();
        var placeSearch = new AMap.PlaceSearch({ city: '上海', pageSize: 1 });

        function reverseGeocode(lng, lat) {
          var initialName = w.data.place_cn;
          geocoder.getAddress([lng, lat], function (status, result) {
            if (w.data.place_cn === initialName && Number(w.data.lng) === lng && Number(w.data.lat) === lat && status === 'complete' && result.regeocode && pickerEl.isConnected && !destroyed) {
              setCoords(lng, lat, result.regeocode.formattedAddress);
            }
          });
        }

        function placeMarker(lng, lat, place) {
          if (marker) { marker.setPosition([lng, lat]); }
          else {
            marker = new AMap.Marker({ position: [lng, lat], draggable: true });
            map.add(marker);
            marker.on('dragend', function (e) {
              var p = e.target.getPosition();
              setCoords(p.getLng(), p.getLat(), '');
              reverseGeocode(p.getLng(), p.getLat());
            });
          }
          setCoords(lng, lat, place || '');
          if (!place) reverseGeocode(lng, lat);
          map.setCenter([lng, lat]);
        }

        if (w.data.lng != null) placeMarker(w.data.lng, w.data.lat, w.data.place_cn || null);

        map.on('click', function (e) {
          placeMarker(e.lnglat.getLng(), e.lnglat.getLat(), null);
        });

        stepEl.querySelector('#w-search-btn').addEventListener('click', function () {
          var kw = stepEl.querySelector('#w-search').value.trim();
          if (!kw) return;
          placeSearch.search(kw, function (status, result) {
            if (status === 'complete' && result.poiList && result.poiList.pois.length) {
              var poi = result.poiList.pois[0];
              placeMarker(poi.location.getLng(), poi.location.getLat(),
                poi.name + (poi.address ? ' ' + poi.address : ''));
            } else {
              S.showBanner('No place found — try another name. 没有找到该地点，换个名字试试。', 'info');
            }
          });
        });
        stepEl.querySelector('#w-search').addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); stepEl.querySelector('#w-search-btn').click(); }
        });
      }).catch(function () {
        if (!pickerEl.isConnected || destroyed) return;
        pickerEl.innerHTML = '<p style="color:var(--muted)">The map could not load — use manual entry below. 地图加载失败，请使用下方的手动输入。</p>';
        stepEl.querySelector('#w-search-row').hidden = true;
        manualEl.hidden = false;
        toggleBtn.hidden = true;
      });
    }

    /* ------------------------------ validation ---------------------------- */

    /* Reads whichever step is on screen into w.data. Shared by Next and by the
       draft autosave, so the two can never disagree about what was captured.
       Step 2 needs no reading here: setupStep2's own listeners keep w.data live
       whether the student picks on the map, drags the pin, or types coords. */
    function captureFields() {
      var stepEl = el.querySelector('#w-step');
      if (!stepEl) return;
      var d = w.data;
      var e;
      if (w.step === 0) {
        if ((e = stepEl.querySelector('#w-title-en'))) d.title_en = e.value.trim();
        if ((e = stepEl.querySelector('#w-title-cn'))) d.title_cn = e.value.trim();
      } else if (w.step === 2) {
        if ((e = stepEl.querySelector('#w-ad-cn'))) d.audio_description_cn = e.value.trim();
        if ((e = stepEl.querySelector('#w-ad-en'))) d.audio_description_en = e.value.trim();
        if ((e = stepEl.querySelector('#w-author'))) d.description_author = e.value.trim();
      }
    }

    function next() {
      if (w.saving) return;
      var err = null;
      captureFields();
      if (w.step === 0) {
        if (!w.files.audio_path && !(w.row && w.row.audio_path)) err = 'Choose an audio file. 请选择音频文件。';
        else if (!w.data.title_en || !w.data.title_cn) err = 'Both titles are required. 请填写中英文标题。';
      } else if (w.step === 1) {
        if (w.data.lng == null || isNaN(w.data.lng) || w.data.lat == null || isNaN(w.data.lat)) {
          err = 'Pick a location on the map or enter coordinates. 请在地图上选择位置或手动输入坐标。';
        } else if (!bboxOk(w.data.lng, w.data.lat)) {
          err = 'Coordinates are outside the Shanghai area (lng 120.0–122.5, lat 30.5–32.0). 坐标不在上海市范围内。';
        } else if (!w.data.place_cn.trim()) {
          err = 'The place name is required. 请填写地点名称。';
        }
      } else {
        if (!w.data.audio_description_cn || !w.data.audio_description_en) err = 'A written audio description is required in both languages. 请填写中英文声音描述。';
        else if (!w.data.description_author) err = 'Enter the description author. 请填写描述作者。';
        else if (['narration_cn_path', 'narration_en_path'].some(function (k) { return !w.files[k] && !(w.row && w.row[k]); })) {
          err = 'Choose both recorded descriptions. 请选择中英文描述录音。';
        }
      }
      if (err) { S.showBanner(err, 'error'); return; }
      if (w.step < 2) { w.step += 1; renderStep(); saveDraft(w); window.scrollTo(0, 0); }
      else save();
    }

    /* ------------------------------ save ---------------------------------- */

    async function save() {
      if (w.saving) return;
      w.saving = true;
      el.querySelector('#w-step').inert = true;
      var savingEl = el.querySelector('#w-saving');
      var nextBtn = el.querySelector('#w-next');
      savingEl.hidden = false;
      nextBtn.disabled = true;
      var storage = S.sb.storage.from('audio');
      var done = function (msg) {
        /* The work is safely in Supabase now — a restored copy would only offer
           to submit it a second time. */
        if (w.mode === 'create') clearDraft();
        S.announce(msg);
        S.showBanner(msg, 'success');
        S.navigate(w.isAdmin ? '#/admin' : '#/submissions');
      };

      try {
        var id = w.id || uuid();
        var creating = !w.row;
        var payload = Object.assign({}, w.data);
        var keys = Object.keys(w.files);
        var files = Object.assign({}, w.files);
        var folder = w.row && w.row.status === 'approved' ? 'approved/' : 'pending/';
        for (var key of keys) {
          var invalid = await sniffAudio(files[key]);
          if (invalid) throw new Error(files[key].name + ' · ' + invalid);
          if (extOf(files[key].name) === 'm4a') files[key] = await S.prepareM4a(files[key]);
          payload[key] = folder + id + '.' + key.replace('_path', '') + '.' + uuid() + '.' + extOf(files[key].name);
        }
        var row = w.row;
        if (creating) {
          payload.id = id;
          payload.submitted_by = S.state.user.id;
          var ins = await S.sb.from('sounds').insert(payload).select().single();
          if (ins.error) throw ins.error;
          row = ins.data;
        }
        var uploaded = [];
        try {
          for (var k of keys) {
            var up = await storage.upload(payload[k], files[k], { contentType: audioType(files[k]) });
            if (up.error) throw up.error;
            uploaded.push(payload[k]);
          }
        } catch (failure) {
          if (uploaded.length) await storage.remove(uploaded);
          if (creating) await S.sb.from('sounds').delete().eq('id', id).eq('updated_at', row.updated_at);
          throw failure;
        }
        if (!creating) {
          payload.status = folder === 'approved/' ? 'approved' : 'pending';
          var upd = await S.sb.from('sounds').update(payload).eq('id', id)
            .eq('updated_at', row.updated_at).select().single();
          if (upd.error) {
            if (uploaded.length && upd.status >= 400 && upd.status < 500) await storage.remove(uploaded);
            throw upd.error;
          }
          var replaced = keys.map(function (k) { return row[k]; }).filter(Boolean);
          if (replaced.length) await storage.remove(replaced);
          row = upd.data;
        }
        if (w.isAdmin && row.status !== 'approved') {
          try { await S.publishSound(row); }
          catch (error) {
            done('Saved for review · 已保存为待审核');
            S.showBanner('Could not publish · 发布失败：' + error.message, 'error');
            return;
          }
        }
        done(w.isAdmin ? 'Published 已发布' : 'Submitted for review 已提交审核');
      } catch (err) {
        var msg = err.message || 'Save failed. 保存失败。';
        if (msg.indexOf('TOO_MANY_PENDING') !== -1) {
          msg = 'You already have 5 submissions waiting for review — please wait. 你已有 5 条待审核投稿，请等待审核完成后再提交。';
        } else if (msg.indexOf('AUDIO_FOLDER_MISMATCH') !== -1) {
          msg = 'The audio file is missing or in the wrong folder. 音频文件缺失或位置错误，请重试。';
        }
        S.showBanner(msg, 'error');
      } finally {
        w.saving = false;
        if (savingEl.isConnected) el.querySelector('#w-step').inert = false;
        savingEl.hidden = true;
        nextBtn.disabled = false;
      }
    }

    /* ------------------------------ boot ----------------------------------- */

    function start() {
      if (w.mode === 'edit') {
        if (!S.sb) {
          el.innerHTML = '<div class="view-content"><div class="card"><p>The site is not configured yet. 网站尚未配置。</p></div></div>';
          return;
        }
        S.sb.from('sounds').select('*').eq('id', w.id).maybeSingle().then(function (res) {
          if (destroyed) return;
          var row = res.data;
          var allowed = row && (w.isAdmin || (row.submitted_by === S.state.user.id && row.status !== 'approved'));
          if (!row || !allowed) {
            el.innerHTML = '<div class="view-content"><div class="card" style="text-align:center">'
              + '<h1 class="view-title">Not found 未找到</h1>'
              + '<p style="margin:10px 0 14px">You can only edit your own pending or rejected submissions. 你只能编辑自己待审核或被退回的投稿。</p>'
              + '<a class="btn btn-primary" href="#/submissions">My submissions · 我的投稿</a></div></div>';
            return;
          }
          prefill(row);
          renderStep();
        });
      } else {
        renderStep();
      }
    }
    start();

    if (restored) {
      S.showBanner(restored.hadFile
        ? 'We kept your draft — please choose the three recordings again. 已保留你的草稿，请重新选择录音文件。'
        : 'We kept your draft. 已保留你的草稿。', 'info');
    }

    return function destroy() {
      destroyed = true;
      el.removeEventListener('input', onEdit);
      el.removeEventListener('change', onEdit);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', captureNow);
      window.removeEventListener('beforeunload', captureNow);
      if (w._cleanupStep2) { w._cleanupStep2(); w._cleanupStep2 = null; }
    };
  }

  /* -------------------------------------------------- my submissions view -- */

  function renderSubmissions(el) {
    var destroyed = false;
    var rowsCache = [];

    el.innerHTML =
      '<div class="view-content">'
      + '<h1 class="view-title">My submissions <span class="nav-cn">我的投稿</span></h1>'
      + '<p class="view-subtitle">Your sounds, their review status, and any notes from the admin. 查看你的声音、审核状态和管理员的意见。</p>'
      + '<div id="subs-list"></div>'
      + '</div>';
    var listEl = el.querySelector('#subs-list');

    function cardHtml(row) {
      var t = S.label('time', row.time_of_day);
      var c = S.label('category', row.category);
      var canWithdraw = row.status !== 'approved';
      return '<article class="card submission-card">'
        + '<div class="submission-head">'
        + '<h3>' + S.esc(row.title_en) + ' <span class="list-cn">' + S.esc(row.title_cn) + '</span></h3>'
        + S.statusBadge(row.status)
        + '</div>'
        + '<div class="list-meta">' + S.esc([c.cn, t.cn, row.place_cn].filter(Boolean).join(' · '))
        + ' · submitted ' + S.esc(String(row.created_at).slice(0, 10)) + '</div>'
        + (row.review_note
          ? '<div class="review-note-box"><strong>Note from the admin · 管理员意见</strong><p>' + S.esc(row.review_note) + '</p></div>'
          : '')
        + '<div class="list-actions">'
        + '<button type="button" class="btn btn-sm btn-primary" data-sub-play="' + S.esc(row.id) + '">Play 播放</button>'
        + '<a class="btn btn-sm" href="#/sound/' + S.esc(row.id) + '">View 查看</a>'
        + (canWithdraw
          ? '<a class="btn btn-sm" href="#/submit?id=' + S.esc(row.id) + '">Edit &amp; resubmit 修改并重新提交</a>'
            + '<button type="button" class="btn btn-sm btn-danger" data-withdraw="' + S.esc(row.id) + '">Withdraw 撤回</button>'
          : '')
        + '</div></article>';
    }

    async function refresh() {
      var res = await S.sb.from('sounds').select('*')
        .eq('submitted_by', S.state.user.id)
        .order('created_at', { ascending: false });
      if (destroyed) return;
      if (res.error) {
        S.showBanner('Could not load your submissions. ' + res.error.message + ' · 无法加载你的投稿。', 'error');
        return;
      }
      rowsCache = res.data || [];
      if (!rowsCache.length) {
        listEl.innerHTML = '<div class="card" style="text-align:center">'
          + '<h2 style="font-family:var(--font-display)">Nothing yet 还没有投稿</h2>'
          + '<p style="margin:8px 0 14px">Your submitted sounds will appear here. 你提交的声音会显示在这里。</p>'
          + '<a class="btn btn-primary" href="#/submit">Add a sound · 添加声音</a></div>';
        return;
      }
      listEl.innerHTML = rowsCache.map(cardHtml).join('');
      listEl.querySelectorAll('[data-sub-play]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var row = rowsCache.find(function (r) { return r.id === btn.getAttribute('data-sub-play'); });
          if (row) S.Player.toggle(row);
        });
      });
      listEl.querySelectorAll('[data-withdraw]').forEach(function (btn) {
        btn.addEventListener('click', function () { withdraw(btn); });
      });
    }

    function withdraw(btn) {
      var id = btn.getAttribute('data-withdraw');
      var row = rowsCache.find(function (r) { return r.id === id; });
      if (!row) return;
      if (!btn.getAttribute('data-armed')) {
        btn.setAttribute('data-armed', '1');
        btn.textContent = 'Confirm withdraw? 确认撤回？';
        setTimeout(function () {
          if (btn.isConnected) { btn.removeAttribute('data-armed'); btn.textContent = 'Withdraw 撤回'; }
        }, 4000);
        return;
      }
      btn.disabled = true;
      (async function () {

        var del = await S.sb.from('sounds').delete().eq('id', id).eq('updated_at', row.updated_at).select('id').single();
        if (del.error) {
          S.showBanner('Could not withdraw: ' + del.error.message + ' · 撤回失败。', 'error');
          btn.disabled = false;
          return;
        }
        await S.sb.storage.from('audio').remove(S.recordingPaths(row));
        S.announce('Withdrawn 已撤回');
        refresh();
      })();
    }

    refresh();

    return function destroy() { destroyed = true; };
  }

  S.registerView('submit', { render: render });
  S.registerView('submissions', { render: renderSubmissions });
})();
