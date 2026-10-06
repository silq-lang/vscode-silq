'use strict';

// Resolving silq's byte offsets into editor positions.
//
// silq describes a location four ways at once: a 1-based line, a 0-based column
// measured in *display width* (tabs expanded to a tab stop the compiler chose),
// an inclusive end, and -1 as an end-of-line sentinel. Each of those is a coin
// flip for a consumer re-deriving a position, so nothing here reads `.column` -
// only `.byte`, which has none of the four hazards. Reading the column is what
// made runtime errors land on the wrong character in any file that used tabs or
// contained a 𝔹, which is most silq.
//
// Kept free of the `vscode` module so it can be unit tested without a host, and
// deliberately the same shape as PositionMap in silq's own lsp.d and in the
// WASM IDE's byte-positions.ts: one mapping, three transcriptions, one set of
// test vectors. If silq's location convention changes, all three fail on the
// same inputs instead of one drifting quietly.

import { TextEncoder, TextDecoder } from 'util';

// Both fields are 0-based UTF-16, exactly as vscode.Position counts them.
export interface Pos {
    line: number;
    character: number;
}

const decoder = new TextDecoder('utf-8');

export class PositionMap {
    private readonly bytes: Uint8Array;
    private readonly lineStart: number[] = [0];

    constructor(text: string) {
        this.bytes = new TextEncoder().encode(text);
        for (let i = 0; i < this.bytes.length; i++) {
            if (this.bytes[i] === 0x0a) { this.lineStart.push(i + 1); }
        }
    }

    // Out-of-range offsets clamp rather than throw: a diagnostic carrying a
    // bogus offset should still land somewhere sane instead of breaking the
    // whole batch.
    at(byteOffset: number): Pos {
        // Non-finite or negative offsets (a truncated record, an older silq
        // that predates the `byte` field) collapse to 0 here rather than
        // indexing the buffer with NaN further down.
        let off = Number.isFinite(byteOffset) && byteOffset > 0 ? Math.floor(byteOffset) : 0;
        if (off > this.bytes.length) { off = this.bytes.length; }
        let lo = 0, hi = this.lineStart.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (this.lineStart[mid] <= off) { lo = mid; } else { hi = mid - 1; }
        }
        const prefix = decoder.decode(this.bytes.subarray(this.lineStart[lo], off));
        return { line: lo, character: prefix.length };
    }

    // The offset one whole character past `byteOffset`. Advancing by one byte
    // would split a multi-byte character and leave the range ending inside it.
    nextCharBoundary(byteOffset: number): number {
        let i = (byteOffset < 0 ? 0 : byteOffset) + 1;
        while (i < this.bytes.length && (this.bytes[i] & 0xc0) === 0x80) { i++; }
        return i;
    }

    // The start of the character just before `byteOffset`.
    prevCharBoundary(byteOffset: number): number {
        let i = byteOffset <= 0 ? 0 : byteOffset - 1;
        while (i > 0 && (this.bytes[i] & 0xc0) === 0x80) { i--; }
        return i;
    }

    get byteLength(): number { return this.bytes.length; }

    byteAt(offset: number): number { return this.bytes[offset]; }
}

// The one range policy, shared with lsp.d and the IDE: never invert, and never
// emit a zero-width range, because an editor draws nothing useful for one.
//
// Clamp first, then widen. The end-of-file token sits in the NUL padding past
// the text, so "expected ';'" on an unfinished last line arrives with both ends
// beyond the text and clamps to one point. With nothing left to widen into
// there, the range falls back onto the last visible character. Only a document
// with no visible character at all still gets a zero-width range.
export function rangeFromBytes(
    map: PositionMap,
    startByte: number,
    endByte: number,
): { start: Pos; end: Pos } {
    const len = map.byteLength;
    const clamp = (b: number) => (Number.isFinite(b) && b > 0 ? Math.min(Math.floor(b), len) : 0);
    let s = clamp(startByte), e = clamp(endByte);
    if (e <= s) {
        e = map.nextCharBoundary(s);
        if (e > len) {
            e = s = len;
            for (let i = len; i > 0;) {
                const p = map.prevCharBoundary(i);
                const c = map.byteAt(p);
                if (c !== 0x20 && c !== 0x09 && c !== 0x0d && c !== 0x0a) { s = p; e = i; break; }
                i = p;
            }
        }
    }
    return { start: map.at(s), end: map.at(e) };
}
