/* Limit outstanding downloads when a listener switches tracks. Some network
   proxies continue transferring an open-ended media request after cancellation,
   leaving subsequent tracks queued behind the entire recording. */
'use strict';
importScripts('config.js');

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  if (request.destination !== 'audio' && request.destination !== '') return;
  if (!request.url.startsWith(self.SOUNDMAP_CONFIG.SUPABASE_URL + '/storage/v1/object/sign/audio/')) return;
  var range = /^bytes=(\d+)-$/.exec(request.headers.get('Range') || '');
  if (!range) return;
  event.respondWith(streamAudio(request, Number(range[1])).catch(function () {
    return fetch(request);
  }));
});

async function streamAudio(request, offset) {
  var controller = new AbortController();
  var signal = controller.signal;
  request.signal.addEventListener('abort', function () { controller.abort(); }, { once: true });
  function getRange(start, end) {
    return fetch(request.url, {
      headers: { Range: 'bytes=' + start + '-' + end },
      signal: signal
    });
  }

  // The storage endpoint exposes Content-Length on HEAD but does not
  // expose Content-Range to cross-origin scripts. Fetch both in parallel.
  var firstEnd = offset + 65535;
  var responses = await Promise.all([
    fetch(request.url, { method: 'HEAD', signal: signal }),
    getRange(offset, firstEnd)
  ]);
  var head = responses[0];
  var first = responses[1];
  var size = Number(head.headers.get('Content-Length'));
  if (!head.ok || !Number.isSafeInteger(size) || size <= offset || first.status !== 206) {
    controller.abort();
    return fetch(request);
  }

  var next = offset;
  var stream = new ReadableStream({
    async pull(output) {
      var end = Math.min(next === offset ? firstEnd : next + 131071, size - 1);
      var part = next === offset ? first : await getRange(next, end);
      if (part.status !== 206) throw new Error('Audio range unavailable');
      var reader = part.body.getReader();
      while (true) {
        var chunk = await reader.read();
        if (chunk.done) break;
        next += chunk.value.byteLength;
        if (next > end + 1) throw new Error('Unexpected audio range');
        output.enqueue(chunk.value);
      }
      if (next !== end + 1) throw new Error('Incomplete audio range');
      if (next === size) output.close();
    },
    cancel() { controller.abort(); }
  });
  return new Response(stream, {
    status: 206,
    headers: {
      'Content-Type': head.headers.get('Content-Type'),
      'Accept-Ranges': 'bytes',
      'Content-Length': String(size - offset),
      'Content-Range': 'bytes ' + offset + '-' + (size - 1) + '/' + size
    }
  });
}
