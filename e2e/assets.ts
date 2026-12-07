import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const SIZE = 4;
const pixels = (rgb: [number, number, number]) => {
  const row = [0, ...Array.from({ length: SIZE }, () => [...rgb, 255]).flat()];
  return deflateSync(Buffer.from(Array.from({ length: SIZE }, () => row).flat()));
};

function header() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)];
}

/** A tiny solid-color PNG. */
export function png(rgb: [number, number, number] = [200, 200, 200]) {
  return Buffer.concat([...header(), chunk("IDAT", pixels(rgb)), chunk("IEND", new Uint8Array())]);
}

/** An APNG with one frame per delay (ms), so its length is known exactly. */
export function apng(delaysMs: number[]) {
  const parts = header();
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(delaysMs.length, 0);
  parts.push(chunk("acTL", actl));
  let seq = 0;
  delaysMs.forEach((ms, i) => {
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(SIZE, 4);
    fctl.writeUInt32BE(SIZE, 8);
    fctl.writeUInt16BE(ms, 20);
    fctl.writeUInt16BE(1000, 22);
    parts.push(chunk("fcTL", fctl));
    const data = pixels([i * 40, 100, 200]);
    if (i === 0) parts.push(chunk("IDAT", data));
    else {
      const seqBuf = Buffer.alloc(4);
      seqBuf.writeUInt32BE(seq++, 0);
      parts.push(chunk("fdAT", Buffer.concat([seqBuf, data])));
    }
  });
  parts.push(chunk("IEND", new Uint8Array()));
  return Buffer.concat(parts);
}

/** A short sine tone as 16-bit mono WAV (browsers decode it whatever the extension says). */
export function wav(ms: number, hz = 880) {
  const rate = 22050;
  const samples = Math.round((rate * ms) / 1000);
  const out = Buffer.alloc(44 + samples * 2);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + samples * 2, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) out.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000), 44 + i * 2);
  return out;
}

/**
 * A minimal spine 3.8 skeleton: one 100x100 region named `body` and the
 * `wait`/`talk` animations the courtroom maps an emote and speech onto.
 */
export function spineSkeleton() {
  return JSON.stringify({
    skeleton: { hash: "lemmyao-test", spine: "3.8.99", x: 0, y: 0, width: 100, height: 100, images: "", audio: "" },
    bones: [{ name: "root" }],
    slots: [{ name: "body", bone: "root", attachment: "body" }],
    skins: { default: { body: { body: { x: 0, y: 0, width: 100, height: 100 } } } },
    events: { loop_start: {} },
    animations: {
      wait: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 1, angle: 2 }] } } },
      talk: { bones: { root: { rotate: [{ time: 0, angle: -2 }, { time: 0.5, angle: 2 }] } } },
      lip_wait: { bones: { root: { rotate: [{ time: 0, angle: -1 }, { time: 0.4, angle: 1 }] } } },
      face_smile: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 0.5, angle: 1 }] } } },
      // A gesture clip with the ShinyColors-style loop marker at 0.5s.
      dance: {
        events: [{ time: 0.5, name: "loop_start" }],
        bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 1.6, angle: 4 }] } },
      },
      // A skill gesture: no loop_start, so it should freeze on its last frame.
      skill1: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 0.6, angle: -3 }] } } },
    },
  });
}

/**
 * A minimal spine 4.0 skeleton shaped like a Nikke costume (idle/angry bodies).
 * Nikke hosts ship binary `.skel` files; the e2e serves this JSON under the
 * `.skel` name, which the loader accepts too.
 */
export function nikkeSkeleton() {
  return JSON.stringify({
    skeleton: { hash: "lemmyao-nikke", spine: "4.0.47", x: 0, y: 0, width: 100, height: 100, images: "", audio: "" },
    bones: [{ name: "root" }],
    slots: [{ name: "body", bone: "root", attachment: "body" }],
    skins: { default: { body: { body: { x: 0, y: 0, width: 100, height: 100 } } } },
    animations: {
      idle: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 1, angle: 2 }] } } },
      angry: { bones: { root: { rotate: [{ time: 0, angle: -2 }, { time: 0.5, angle: 2 }] } } },
      talk_start: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 0.5, angle: 1 }] } } },
    },
  });
}

/**
 * A minimal spine 3.8 skeleton shaped like an Arknights model: a `Default`
 * idle plus `Interact`/`Move`. The Ark-Models `.skel` files are 3.8 binaries;
 * the e2e serves this JSON under the `.skel` name, which the loader accepts.
 */
export function arkSkeleton() {
  return JSON.stringify({
    skeleton: { hash: "lemmyao-ark", spine: "3.8.99", x: 0, y: 0, width: 100, height: 100, images: "", audio: "" },
    bones: [{ name: "root" }],
    slots: [{ name: "body", bone: "root", attachment: "body" }],
    skins: { default: { body: { body: { x: 0, y: 0, width: 100, height: 100 } } } },
    animations: {
      Default: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 1, angle: 2 }] } } },
      Interact: { bones: { root: { rotate: [{ time: 0, angle: -2 }, { time: 0.5, angle: 2 }] } } },
      Move: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 0.6, angle: 3 }] } } },
    },
  });
}

/**
 * A minimal spine 3.7 skeleton shaped like a Counter:Side unit: the ASTAND
 * idle plus ATTACK1/RUN. The archive ships 3.7 JSON skeletons.
 */
export function counterSkeleton() {
  return JSON.stringify({
    skeleton: { hash: "lemmyao-counter", spine: "3.7.93", x: 0, y: 0, width: 100, height: 100, images: "", audio: "" },
    bones: [{ name: "root" }],
    slots: [{ name: "body", bone: "root", attachment: "body" }],
    skins: { default: { body: { body: { x: 0, y: 0, width: 100, height: 100 } } } },
    animations: {
      ASTAND: {
        bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 1, angle: 2 }] } },
        // A zero frame without `time`, as some Counter:Side exports have: the
        // loader must default it (3.7 otherwise rejects the whole skeleton).
        drawOrder: [{ offsets: [{ slot: "body", offset: 0 }] }],
      },
      ATTACK1: { bones: { root: { rotate: [{ time: 0, angle: 0 }, { time: 0.6, angle: 3 }] } } },
      RUN: { bones: { root: { rotate: [{ time: 0, angle: -1 }, { time: 0.3, angle: 1 }] } } },
    },
  });
}

/** The atlas matching spineSkeleton (one 4x4 page, region `body`). */
export const SPINE_ATLAS = `data.png
 size: 4,4
 format: RGBA8888
 filter: Linear,Linear
 repeat: none
body
  rotate: false
  xy: 0, 0
  size: 4, 4
  orig: 4, 4
  offset: 0, 0
  index: -1
`;
