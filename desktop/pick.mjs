// What a chosen file becomes: the same answers and limits as the Android host's
// (TextPicker.kt, ImagePicker.kt). No electron here: the image functions are given.
import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';

export const TEXT_MAX = 64 * 1024;
export const LONG_SIDE = 1280;
export const JPEG_MAX = 600 * 1000;
// What is read at all: larger is not a picture one wants to show.
const PICTURE_MAX = 60 * 1024 * 1024;
const QUALITIES = [85, 75, 65, 50];
export const TEXT_ENDINGS = [
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'htm',
  'html',
  'xml',
  'css',
];
export const PICTURE_ENDINGS = ['jpg', 'jpeg', 'png'];

// One byte more than allowed is enough to know that it is too big.
async function readSome(path, max) {
  const file = await open(path);
  try {
    const out = Buffer.alloc(Math.min(max + 1, (await file.stat()).size + 1));
    let at = 0;
    while (at < out.length) {
      const { bytesRead } = await file.read(out, at, out.length - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    return out.subarray(0, at);
  } finally {
    await file.close();
  }
}

/** [name, text, refusal], as ShinoPick.pickText answers. */
export async function textFile(path) {
  try {
    const name = basename(path);
    if (!TEXT_ENDINGS.includes(extname(name).slice(1).toLowerCase()))
      return [null, null, 'not-text'];
    const bytes = await readSome(path, TEXT_MAX);
    if (bytes.length > TEXT_MAX) return [null, null, 'too-big'];
    let text;
    try {
      // Takes a BOM off too.
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return [null, null, 'not-text'];
    }
    if (text.includes('\0')) return [null, null, 'not-text'];
    return [name, text, null];
  } catch {
    return [null, null, 'unreadable'];
  }
}

// The way the camera was held (EXIF 0x0112), 1 to 8; nativeImage does not turn by it.
export function orientationOf(jpeg) {
  if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8) return 1;
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1];
    const size = jpeg.readUInt16BE(at + 2);
    if (marker === 0xda || size < 2) break;
    const seg = jpeg.subarray(at + 4, at + 2 + size);
    at += 2 + size;
    if (marker !== 0xe1 || seg.length < 14) continue;
    if (seg.toString('latin1', 0, 6) !== 'Exif\0\0') continue;
    const tiff = seg.subarray(6);
    const le = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    const ifd = u32(4);
    if (ifd + 2 > tiff.length) return 1;
    for (let i = 0; i < u16(ifd); i++) {
      const entry = ifd + 2 + i * 12;
      if (entry + 12 > tiff.length) return 1;
      if (u16(entry) !== 0x0112) continue;
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
    return 1;
  }
  return 1;
}

// Four bytes a pixel, premultiplied: turned as EXIF says, and laid on white (JPEG has no
// see-through, and would make it black).
export function upright(pixels, width, height, orientation) {
  const swap = orientation >= 5;
  const w = swap ? height : width;
  const h = swap ? width : height;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sx = x;
      let sy = y;
      if (orientation === 2) sx = width - 1 - x;
      else if (orientation === 3) {
        sx = width - 1 - x;
        sy = height - 1 - y;
      } else if (orientation === 4) sy = height - 1 - y;
      else if (orientation === 5) {
        sx = y;
        sy = x;
      } else if (orientation === 6) {
        sx = y;
        sy = height - 1 - x;
      } else if (orientation === 7) {
        sx = width - 1 - y;
        sy = height - 1 - x;
      } else if (orientation === 8) {
        sx = width - 1 - y;
        sy = x;
      }
      const from = (sy * width + sx) * 4;
      const to = (y * w + x) * 4;
      const white = 255 - pixels[from + 3];
      out[to] = pixels[from] + white;
      out[to + 1] = pixels[from + 1] + white;
      out[to + 2] = pixels[from + 2] + white;
      out[to + 3] = 255;
    }
  }
  return { pixels: out, width: w, height: h };
}

// The size with the long side at most `side`.
export function within(width, height, side) {
  const long = Math.max(width, height);
  if (long <= side) return { width, height };
  const scaled = (n) => Math.max(1, Math.round((n * side) / long));
  return { width: scaled(width), height: scaled(height) };
}

/**
 * [{name, width, height, base64}, refusal], as ShinoPick.pickImage answers. Drawn anew, so
 * nothing else that was in the file (where it was taken) goes along.
 * images: electron's nativeImage ({createFromBuffer, createFromBitmap}).
 */
export async function pictureFile(path, images) {
  try {
    const bytes = await readSome(path, PICTURE_MAX);
    if (bytes.length > PICTURE_MAX) return [null, 'unreadable'];
    const source = images.createFromBuffer(bytes);
    if (source.isEmpty()) return [null, 'unreadable'];
    const first = source.getSize();
    const small = within(first.width, first.height, LONG_SIDE);
    const scaled = source.resize({ ...small, quality: 'best' });
    const size = scaled.getSize();
    const turned = upright(
      scaled.toBitmap(),
      size.width,
      size.height,
      orientationOf(bytes),
    );
    const drawn = images.createFromBitmap(turned.pixels, {
      width: turned.width,
      height: turned.height,
    });
    let side = Math.max(turned.width, turned.height);
    while (side > 0) {
      const to = within(turned.width, turned.height, side);
      const image =
        to.width === turned.width
          ? drawn
          : drawn.resize({ ...to, quality: 'best' });
      for (const quality of QUALITIES) {
        const jpeg = image.toJPEG(quality);
        if (jpeg.length <= JPEG_MAX)
          return [
            { name: basename(path), ...to, base64: jpeg.toString('base64') },
            null,
          ];
      }
      side = Math.floor((side * 3) / 4);
    }
    return [null, 'unreadable'];
  } catch {
    return [null, 'unreadable'];
  }
}
