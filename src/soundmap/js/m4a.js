/* Move a trailing M4A index ahead of the media so playback can start
   without fetching the end of the file. Leave unfamiliar layouts intact. */
(function () {
  'use strict';

  function boxes(view, start, end) {
    var result = [];
    for (var pos = start; pos < end;) {
      if (end - pos < 8) return [];
      var size = view.getUint32(pos);
      var type = String.fromCharCode(view.getUint8(pos + 4), view.getUint8(pos + 5),
        view.getUint8(pos + 6), view.getUint8(pos + 7));
      var header = size === 1 ? 16 : 8;
      if (header === 16) {
        if (end - pos < header || view.getUint32(pos + 8) !== 0) return [];
        size = view.getUint32(pos + 12);
      }
      if (size < header || size > end - pos) return [];
      result.push({ type: type, start: pos, body: pos + header, end: pos + size });
      pos += size;
    }
    return result;
  }

  window.SoundMap.prepareM4a = async function (file) {
    var buffer = await file.arrayBuffer();
    var view = new DataView(buffer);
    var top = boxes(view, 0, buffer.byteLength);
    var index = top.pop();
    var media = top.pop();
    if (!index || index.type !== 'moov' || !media || media.type !== 'mdat') return file;
    if (top.some(function (box) { return !['ftyp', 'free', 'skip', 'wide'].includes(box.type); })) return file;

    // Audio chunk offsets are absolute byte positions in the original file.
    var shift = index.end - index.start;
    var tracks = boxes(view, index.body, index.end).filter(function (box) { return box.type === 'trak'; });
    if (!tracks.length) return file;
    for (var track of tracks) {
      var parent = track;
      for (var type of ['mdia', 'minf', 'stbl']) {
        parent = boxes(view, parent.body, parent.end).find(function (box) { return box.type === type; });
        if (!parent) return file;
      }
      var table = boxes(view, parent.body, parent.end).find(function (box) {
        return box.type === 'stco' || box.type === 'co64';
      });
      if (!table || table.end - table.body < 8) return file;
      var width = table.type === 'co64' ? 8 : 4;
      var count = view.getUint32(table.body + 4);
      if (!count || table.body + 8 + count * width !== table.end) return file;
      for (var pos = table.body + 8; pos < table.end; pos += width) {
        if (width === 8 && view.getUint32(pos) !== 0) return file;
        var low = pos + width - 4;
        var offset = view.getUint32(low);
        if (offset < media.body || offset >= media.end) return file;
        view.setUint32(low, offset + shift);
      }
    }
    return new File([file.slice(0, media.start), new Uint8Array(buffer, index.start, shift),
      file.slice(media.start, media.end)], file.name, { type: 'audio/mp4' });
  };
})();
