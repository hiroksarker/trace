/** Writes a WebM file around VP8 or VP9 frames, with an index so a player can jump. Enough of the format for one silent video. */

export interface Encoded {
  /** Milliseconds from the start. */
  at: number;
  key: boolean;
  data: Buffer;
}

/** What a player must know. One that isn't told about colours shows them a little off. */
export interface About {
  codec: 'V_VP8' | 'V_VP9';
  matrix?: string;
  fullRange?: boolean;
}
const MATRIX: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6 };

const size = (n: number): Buffer => {
  // Eight bytes always: the first says so, seven hold the length.
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n) | 0x0100000000000000n);
  return b;
};
const element = (id: number, ...content: Buffer[]): Buffer => {
  const hex = id.toString(16);
  const body = Buffer.concat(content);
  return Buffer.concat([Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex'), size(body.length), body]);
};
const uint = (id: number, n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(Math.round(n)));
  return element(id, b);
};
const float = (id: number, n: number) => {
  const b = Buffer.alloc(8);
  b.writeDoubleBE(n);
  return element(id, b);
};
const text = (id: number, s: string) => element(id, Buffer.from(s, 'latin1'));

const [EBML, SEGMENT, INFO, TRACKS, TRACK, VIDEO, CLUSTER, CUES, CUE, CUE_AT] = [0x1a45dfa3, 0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x1f43b675, 0x1c53bb6b, 0xbb, 0xb7];

/** The frames in order, the first one a key frame. A cluster starts at each key frame, so they may be at most 32 seconds apart. */
export function webm(frames: Encoded[], width: number, height: number, duration: number, about: About): Buffer {
  const groups: Encoded[][] = [];
  for (const f of frames) {
    if (f.key) groups.push([f]);
    else groups[groups.length - 1].push(f);
  }
  const clusters = groups.map((g) =>
    element(CLUSTER, uint(0xe7, g[0].at), ...g.map((f) => {
      const head = Buffer.from([0x81, 0, 0, f.key ? 0x80 : 0]);
      head.writeInt16BE(Math.round(f.at) - Math.round(g[0].at), 1);
      return element(0xa3, head, f.data);
    })));
  const info = element(INFO, uint(0x2ad7b1, 1_000_000), float(0x4489, duration), text(0x4d80, 'trace'), text(0x5741, 'trace'));
  const matrix = MATRIX[about.matrix ?? ''];
  // sRGB, as pages are.
  const colour = matrix ? [element(0x55b0, uint(0x55b1, matrix), uint(0x55b9, about.fullRange ? 2 : 1), uint(0x55ba, 13), uint(0x55bb, 1))] : [];
  const tracks = element(TRACKS, element(TRACK,
    uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0), text(0x86, about.codec), element(VIDEO, uint(0xb0, width), uint(0xba, height), ...colour)));
  const cues = (first: number) => {
    let at = first;
    return element(CUES, ...groups.map((g, i) => {
      const cue = element(CUE, uint(0xb3, g[0].at), element(CUE_AT, uint(0xf7, 1), uint(0xf1, at)));
      at += clusters[i].length;
      return cue;
    }));
  };
  // Every number takes eight bytes, so the index is as long with the right positions as with none.
  const index = cues(info.length + tracks.length + cues(0).length);
  return Buffer.concat([
    element(EBML, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), text(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2)),
    element(SEGMENT, info, tracks, index, ...clusters),
  ]);
}
