import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { withoutMetadata } from '../server/images.mjs';

const media = name => readFile(new URL('../demo/media/' + name,import.meta.url));
const secret = 'GPS 52.5200 N 13.4050 E owner Real Person';
const segment = (marker,body) => Buffer.concat([Buffer.from([0xff,marker,(body.length + 2) >> 8,(body.length + 2) & 255]),body]);
function chunk(type,body) {
  const data = Buffer.concat([Buffer.from(type),body]), out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length,0); data.copy(out,4); out.writeUInt32BE(crc32(data),body.length + 8);
  return out;
}
function riff(...chunks) {
  const body = Buffer.concat([Buffer.from('WEBP'),...chunks.map(([type,data]) => {
    const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length,4);
    return Buffer.concat([head,data,Buffer.alloc(data.length % 2)]);
  })]), head = Buffer.alloc(8);
  head.write('RIFF'); head.writeUInt32LE(body.length,4);
  return Buffer.concat([head,body]);
}

test('a photo loses its location and author but keeps its picture and direction',async () => {
  const clean = withoutMetadata('image/jpeg',await media('window-light.jpg'));
  const exif = Buffer.concat([Buffer.from('Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0','latin1'),Buffer.from(secret)]);
  const dirty = Buffer.concat([clean.subarray(0,2),segment(0xe1,exif),segment(0xe1,Buffer.from('http://ns.adobe.com/xap/1.0/\0' + secret)),
    segment(0xfe,Buffer.from(secret)),clean.subarray(2),Buffer.from(secret)]);
  const result = withoutMetadata('image/jpeg',dirty);
  assert.ok(!result.includes('GPS') && !result.includes('xap'));
  assert.equal(result.length,clean.length + 36);
  assert.deepEqual(result.subarray(38),clean.subarray(2));
  assert.equal(result[2 + 4 + 6 + 8 + 2 + 9],6); // Still turned the same way.
  assert.deepEqual(withoutMetadata('image/jpeg',result),result);
});

test('PNG and WebP keep only what is needed to draw them',async () => {
  const source = await media('signs.png'), clean = withoutMetadata('image/png',source);
  const dirty = Buffer.concat([clean.subarray(0,33),chunk('tEXt',Buffer.from(secret)),chunk('eXIf',Buffer.from(secret)),clean.subarray(33),Buffer.from(secret)]);
  assert.deepEqual(withoutMetadata('image/png',dirty),clean);
  const picture = Buffer.from([1,2,3]), flags = Buffer.from([0x1c,0,0,0,9,0,0,9,0,0]);
  const result = withoutMetadata('image/webp',riff(['VP8X',flags],['VP8 ',picture],['EXIF',Buffer.from(secret)],['XMP ',Buffer.from(secret)]));
  assert.deepEqual(result,riff(['VP8X',Buffer.from([0x10,...flags.subarray(1)])],['VP8 ',picture]));
});

test('a cut-off image is refused',async () => {
  for (const [type,name] of [['image/jpeg','window-light.jpg'],['image/png','signs.png']]) {
    const bytes = await media(name);
    assert.equal(withoutMetadata(type,bytes.subarray(0,bytes.length / 2 | 0)),null);
  }
});
