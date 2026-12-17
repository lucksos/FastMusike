/*
 * Shazam audio fingerprint and request, ported to TypeScript from SongRec (https://github.com/marin-m/SongRec,
 * songrec/src/core/fingerprinting/algorithm.rs, signature_format.rs, communication.rs), through FastMusike's Java
 * port (mobile/android/.../shazam). SongRec: Copyright (C) the SongRec authors, GPL-3.0-or-later; this file is
 * distributed under the same license (see NOTICE.md at the repository root).
 *
 * Used by FastMusike on Windows (the app records the microphone and posts the samples to POST /api/identify) and
 * on the iPhone (inside the app, asking Shazam through the native HTTP client). Only the signature (spectral peaks)
 * leaves the device, never the audio. No Node-only APIs: it runs in Node and in the app's web view alike.
 */

export const SAMPLE_RATE = 16000;

const HANNING = new Float32Array(2048).map((_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (n + 1)) / 2049));
const TIME_NEIGHBORS = [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249];
const FREQ_NEIGHBORS = [-10, -7, -4, -3, 1, 2, 5, 8];
const COS = new Float64Array(1024).map((_, k) => Math.cos((-2 * Math.PI * k) / 2048));
const SIN = new Float64Array(1024).map((_, k) => Math.sin((-2 * Math.PI * k) / 2048));
const f = Math.fround;

/** In-place radix-2 FFT (n = 2048). */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const cRe = COS[k * step]!;
        const cIm = SIN[k * step]!;
        const a = i + k;
        const b = a + half;
        const tRe = re[b]! * cRe - im[b]! * cIm;
        const tIm = re[b]! * cIm + im[b]! * cRe;
        re[b] = re[a]! - tRe;
        im[b] = im[a]! - tIm;
        re[a] = re[a]! + tRe;
        im[a] = im[a]! + tIm;
      }
    }
  }
}

const mag = (v: number) => f(f(Math.max(Math.log(v), 1 / 64)) * f(1477.3) + 6144);

interface Peak {
  pass: number;
  magnitude: number;
  bin: number;
}

/** The signature of these samples (16 kHz mono), as the data URI Shazam expects. */
export function signatureUri(samples: Int16Array): string {
  const ring = new Int16Array(2048);
  let ringIndex = 0;
  const fftOutputs = Array.from({ length: 256 }, () => new Float32Array(1025));
  let fftIndex = 0;
  const spreadOutputs = Array.from({ length: 256 }, () => new Float32Array(1025));
  let spreadIndex = 0;
  let spreadDone = 0;
  const bands: Peak[][] = [[], [], [], []];
  const re = new Float64Array(2048);
  const im = new Float64Array(2048);

  for (let offset = 0; offset + 128 <= samples.length; offset += 128) {
    // FFT of the last 2048 samples.
    ring.set(samples.subarray(offset, offset + 128), ringIndex);
    ringIndex = (ringIndex + 128) & 2047;
    for (let i = 0; i < 2048; i++) {
      re[i] = f(ring[(i + ringIndex) & 2047]! * HANNING[i]!);
      im[i] = 0;
    }
    fft(re, im);
    const out = fftOutputs[fftIndex]!;
    for (let i = 0; i < 1025; i++) {
      const r = f(re[i]!);
      const m = f(im[i]!);
      out[i] = Math.max(f(f(r * r + m * m) / (1 << 17)), f(0.0000000001));
    }
    fftIndex = (fftIndex + 1) & 255;

    // Peak spreading, in frequency then into the earlier frames.
    const spread = spreadOutputs[spreadIndex]!;
    spread.set(fftOutputs[(fftIndex - 1) & 255]!);
    for (let p = 0; p <= 1022; p++) spread[p] = Math.max(spread[p]!, spread[p + 1]!, spread[p + 2]!);
    const copy = spread.slice();
    for (let p = 0; p <= 1024; p++) {
      for (const back of [1, 3, 6]) {
        const former = spreadOutputs[(spreadIndex - back) & 255]!;
        former[p] = Math.max(former[p]!, copy[p]!);
      }
    }
    spreadIndex = (spreadIndex + 1) & 255;
    spreadDone++;
    if (spreadDone < 46) continue;

    // Peak recognition, 46 frames back.
    const fft46 = fftOutputs[(fftIndex - 46) & 255]!;
    const spread49 = spreadOutputs[(spreadIndex - 49) & 255]!;
    for (let bin = 10; bin <= 1014; bin++) {
      if (!(fft46[bin]! >= 1 / 64 && fft46[bin]! >= spread49[bin - 1]!)) continue;
      let maxNeighbor = 0;
      for (const off of FREQ_NEIGHBORS) maxNeighbor = Math.max(maxNeighbor, spread49[bin + off]!);
      if (!(fft46[bin]! > maxNeighbor)) continue;
      let maxOther = maxNeighbor;
      for (const off of TIME_NEIGHBORS) maxOther = Math.max(maxOther, spreadOutputs[(spreadIndex + off) & 255]![bin - 1]!);
      if (!(fft46[bin]! > maxOther)) continue;

      const magnitude = mag(fft46[bin]!);
      const before = mag(fft46[bin - 1]!);
      const after = mag(fft46[bin + 1]!);
      const variation1 = f(magnitude * 2 - before - after);
      const variation2 = f((f(after - before) * 32) / variation1);
      const corrected = (bin * 64 + Math.trunc(variation2)) & 0xffff;
      const hz = Math.trunc(f(corrected * f(16000 / 2 / 1024 / 64)));
      const band = hz >= 250 && hz <= 519 ? 0 : hz >= 520 && hz <= 1449 ? 1 : hz >= 1450 && hz <= 3499 ? 2 : hz >= 3500 && hz <= 5500 ? 3 : -1;
      if (band < 0) continue;
      bands[band]!.push({ pass: spreadDone - 46, magnitude: Math.trunc(Math.max(0, Math.min(65535, magnitude))), bin: corrected });
    }
  }
  return `data:audio/vnd.shazam.sig;base64,${base64(encode(bands, samples.length))}`;
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function encode(bands: Peak[][], numberSamples: number): Uint8Array {
  const parts: number[][] = [];
  bands.forEach((peaks, band) => {
    if (!peaks.length) return;
    const bytes: number[] = [];
    const int = (v: number) => bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    const short = (v: number) => bytes.push(v & 0xff, (v >>> 8) & 0xff);
    let pass = 0;
    for (const p of peaks) {
      if (p.pass - pass >= 255) {
        bytes.push(0xff);
        int(p.pass);
        pass = p.pass;
      }
      bytes.push(p.pass - pass);
      short(p.magnitude);
      short(p.bin);
      pass = p.pass;
    }
    const head: number[] = [];
    const tag = 0x60030040 + band;
    head.push(tag & 0xff, (tag >>> 8) & 0xff, (tag >>> 16) & 0xff, (tag >>> 24) & 0xff);
    head.push(bytes.length & 0xff, (bytes.length >>> 8) & 0xff, (bytes.length >>> 16) & 0xff, (bytes.length >>> 24) & 0xff);
    parts.push(head, bytes, new Array((4 - (bytes.length % 4)) % 4).fill(0));
  });
  const peaksLength = parts.reduce((n, p) => n + p.length, 0);
  const total = 48 + 8 + peaksLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const w = (v: number, at: number) => view.setUint32(at, v >>> 0, true);
  w(0xcafe2580, 0);
  w(total - 48, 8);
  w(0x94119c00, 12);
  w(3 << 27, 28); // 16000 Hz
  w(numberSamples + Math.trunc(f(SAMPLE_RATE * f(0.24))), 40);
  w((15 << 19) + 0x40000, 44);
  w(0x40000000, 48);
  w(total - 48, 52);
  let at = 56;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  w(crc32(out.subarray(8)), 4);
  return out;
}

/** A recognized song. */
export interface ShazamMatch {
  title: string;
  artist: string;
  album?: string;
  year?: string;
  cover?: string;
  key?: string;
}

export class RateLimited extends Error {}

const USER_AGENTS = [
  "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)",
  "Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)",
  "Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-J700H Build/LMY48B)",
  "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G928F Build/MMB29K)",
  "Dalvik/2.1.0 (Linux; U; Android 5.0; SM-G900F Build/LRX21T)",
];

/**
 * Asks Shazam's servers which song these samples (16 kHz mono) are. This is the endpoint Shazam's own Android app
 * uses, not a public API: it may change without notice, and too many requests get rate-limited.
 * Null when Shazam knows no match.
 */
/** Sends a request: plain fetch in Node; the app's native HTTP on the iPhone (Shazam's server doesn't allow CORS). */
export type Post = (url: string, headers: Record<string, string>, body: string) => Promise<{ status: number; json: unknown }>;

const fetchPost: Post = async (url, headers, body) => {
  const res = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(15_000) });
  return { status: res.status, json: res.ok ? await res.json() : null };
};

export async function recognize(samples: Int16Array, post: Post = fetchPost): Promise<ShazamMatch | null> {
  const now = Date.now();
  const body = JSON.stringify({
    geolocation: { altitude: 300, latitude: 45, longitude: 2 },
    signature: { samplems: Math.trunc((samples.length / SAMPLE_RATE) * 1000), timestamp: now, uri: signatureUri(samples) },
    timestamp: now,
    timezone: "America/Sao_Paulo",
  });
  const url =
    `https://amp.shazam.com/discovery/v5/en/US/android/-/tag/${crypto.randomUUID().toUpperCase()}/${crypto.randomUUID()}` +
    "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3";
  const res = await post(
    url,
    {
      "Content-Type": "application/json",
      "Content-Language": "en_US",
      "User-Agent": USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)]!,
    },
    body,
  );
  if (res.status === 429) throw new RateLimited("Rate limited");
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  const root = (typeof res.json === "string" ? JSON.parse(res.json) : res.json) as {
    track?: {
      title?: string;
      subtitle?: string;
      key?: string;
      images?: { coverarthq?: string; coverart?: string };
      sections?: { type?: string; metadata?: { title?: string; text?: string }[] }[];
    };
  };
  const track = root.track;
  if (!track?.title || !track.subtitle) return null;
  const meta = track.sections?.find((s) => s.type === "SONG")?.metadata ?? [];
  return {
    title: track.title,
    artist: track.subtitle,
    album: meta.find((m) => m.title === "Album")?.text,
    year: meta.find((m) => m.title === "Released")?.text,
    cover: track.images?.coverarthq ?? track.images?.coverart,
    key: track.key,
  };
}
