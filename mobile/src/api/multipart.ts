/**
 * Builds a multipart/form-data body by hand as one Uint8Array, so raw audio and images stay in
 * memory on every platform. (React Native's FormData can only attach files by file:// URI, which
 * would mean writing media to disk; RN's fetch sends a typed-array body as-is.)
 */
import { utf8Encode } from '../util/utf8';

export type MultipartPart =
  | { name: string; value: string }
  | { name: string; filename: string; contentType: string; data: Uint8Array };

function randomBoundary(): string {
  let s = '';
  for (let i = 0; i < 24; i++) s += Math.floor(Math.random() * 36).toString(36);
  return `----VeraBoundary${s}`;
}

function quote(value: string): string {
  return value.replace(/[\r\n"]/g, '_');
}

export function buildMultipart(
  parts: MultipartPart[],
  boundary: string = randomBoundary(),
): { body: Uint8Array; contentType: string } {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    let header = `--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.name)}"`;
    if ('data' in part) {
      header += `; filename="${quote(part.filename)}"\r\nContent-Type: ${part.contentType}\r\n\r\n`;
      chunks.push(utf8Encode(header), part.data, utf8Encode('\r\n'));
    } else {
      header += '\r\n\r\n';
      chunks.push(utf8Encode(header), utf8Encode(part.value), utf8Encode('\r\n'));
    }
  }
  chunks.push(utf8Encode(`--${boundary}--\r\n`));
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const body = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.length;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}
