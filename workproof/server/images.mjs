// Removes everything from a still image that is not needed to show it, such as
// location, camera, author and editing history. The picture data is not touched.
// Returns null when the file cannot be read to its end.

const ascii = (bytes,from,to) => bytes.toString('latin1',from,to);

// Dropping EXIF would turn phone photos on their side, so the direction stays.
function orientation(exif) {
  const tiff = exif.subarray(6);
  if (ascii(exif,0,6) !== 'Exif\0\0' || tiff.length < 8) return 1;
  const little = ascii(tiff,0,2) === 'II';
  const u16 = at => at + 2 <= tiff.length ? little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at) : 0;
  const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < u16(start); i++) {
    const at = start + 2 + i * 12;
    if (u16(at) === 0x0112) { const value = u16(at + 8); return value >= 1 && value <= 8 ? value : 1; }
  }
  return 1;
}
const onlyOrientation = value => Buffer.from([0xff,0xe1,0,34, ...Buffer.from('Exif\0\0MM','latin1'),0,42,0,0,0,8,
  0,1, 0x01,0x12, 0,3, 0,0,0,1, 0,value,0,0, 0,0,0,0]);

function jpeg(bytes) {
  const parts = [bytes.subarray(0,2)];
  let at = 2, turned = 1;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd9) break;
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end > bytes.length || end < at + 4) return null;
    const body = bytes.subarray(at + 4,end);
    const color = (marker === 0xe2 && ascii(body,0,12) === 'ICC_PROFILE\0') || (marker === 0xee && ascii(body,0,5) === 'Adobe');
    if (marker === 0xe1) turned = Math.max(turned,orientation(body));
    const extra = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!extra || color) parts.push(bytes.subarray(at,end));
    at = end;
    if (marker === 0xda) {
      // Compressed data runs to the next real marker.
      const from = at;
      while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at++;
      parts.push(bytes.subarray(from,at));
    }
  }
  if (bytes[at] !== 0xff || bytes[at + 1] !== 0xd9) return null;
  if (turned > 1) parts.splice(1,0,onlyOrientation(turned));
  return Buffer.concat([...parts,Buffer.from([0xff,0xd9])]); // Anything appended after the end is dropped.
}

const pngKeep = new Set(['IHDR','PLTE','IDAT','IEND','tRNS','gAMA','cHRM','sRGB','iCCP','cICP','sBIT','bKGD','pHYs','acTL','fcTL','fdAT']);
function png(bytes) {
  const parts = [bytes.subarray(0,8)];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + bytes.readUInt32BE(at), type = ascii(bytes,at + 4,at + 8);
    if (end > bytes.length) return null;
    if (pngKeep.has(type)) parts.push(bytes.subarray(at,end));
    if (type === 'IEND') return Buffer.concat(parts);
    at = end;
  }
  return null;
}

const webpKeep = new Set(['VP8 ','VP8L','VP8X','ALPH','ANIM','ANMF','ICCP']);
function webp(bytes) {
  const total = Math.min(bytes.length,8 + bytes.readUInt32LE(4)), parts = [];
  let at = 12;
  while (at + 8 <= total) {
    const end = at + 8 + bytes.readUInt32LE(at + 4), type = ascii(bytes,at,at + 4);
    if (end > total) return null;
    if (webpKeep.has(type)) {
      const chunk = Buffer.concat([bytes.subarray(at,end),Buffer.alloc(end % 2)]);
      if (type === 'VP8X') chunk[8] &= ~0x0c; // No longer announces EXIF or XMP.
      parts.push(chunk);
    }
    at = end + end % 2;
  }
  if (!parts.length) return null;
  const body = Buffer.concat([Buffer.from('WEBP'),...parts]), head = Buffer.from('RIFF\0\0\0\0','latin1');
  head.writeUInt32LE(body.length,4);
  return Buffer.concat([head,body]);
}

export function withoutMetadata(type, bytes) {
  try { return {'image/jpeg':jpeg,'image/png':png,'image/webp':webp}[type](bytes); }
  catch { return null; }
}
