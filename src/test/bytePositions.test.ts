import * as assert from 'assert';
import { PositionMap, rangeFromBytes } from '../bytePositions';

// The four cases in the first suite are duplicated verbatim in silq's lsp.d (D
// unittest blocks) and in the WASM IDE's tests/byte-positions.test.ts. They are
// the contract for silq's location convention: a change to it must break all
// three at once rather than let one client drift. Keep them in sync.

suite('PositionMap - shared conformance vectors', () => {
    test('counts a tab as ONE unit, not a tab stop', () => {
        // silq's own column would expand this tab to the next tab stop and put
        // the squiggle several characters to the right of `undefinedName`.
        const map = new PositionMap('def main(){\n\ty := undefinedName;\n}\n');
        assert.deepStrictEqual(map.at(18), { line: 1, character: 6 }); // the 'u'
    });

    test('counts an astral char as TWO UTF-16 units', () => {
        // 𝔹 is one code point but two UTF-16 code units, so everything after it
        // on the line shifts by one relative to a code-point count.
        const map = new PositionMap('  x := 0:\u{1D539}; y := z;\n');
        assert.deepStrictEqual(map.at(20), { line: 0, character: 18 }); // the 'z'
        assert.deepStrictEqual(map.at(21), { line: 0, character: 19 }); // just past it
    });

    test('clamps degenerate offsets instead of throwing', () => {
        const map = new PositionMap('ab\ncd\n');
        assert.deepStrictEqual(map.at(0), { line: 0, character: 0 });
        assert.deepStrictEqual(map.at(3), { line: 1, character: 0 });
        assert.deepStrictEqual(map.at(-5), { line: 0, character: 0 });
        // The trailing newline opens a third, empty line, so clamping past the
        // end lands on line 2 - which is where an editor puts the caret.
        assert.deepStrictEqual(map.at(9999), { line: 2, character: 0 });
    });

    test('handles an empty document', () => {
        assert.deepStrictEqual(new PositionMap('').at(0), { line: 0, character: 0 });
    });
});

suite('PositionMap - malformed input', () => {
    test('a missing or non-numeric byte offset does not index with NaN', () => {
        // An older silq, or a truncated record, can leave `byte` undefined.
        // That must degrade to the top of the file, not to a garbage position.
        const map = new PositionMap('abc\ndef\n');
        for (const bad of [undefined, null, NaN, 'x']) {
            assert.deepStrictEqual(map.at(bad as unknown as number), { line: 0, character: 0 });
        }
    });
});

suite('PositionMap.nextCharBoundary', () => {
    test('steps over a whole multi-byte character, not one byte', () => {
        // "  x := H(0:𝔹)": 𝔹 starts at byte 11 and occupies 11..14.
        const map = new PositionMap('  x := H(0:\u{1D539})');
        assert.strictEqual(map.nextCharBoundary(11), 15);
    });

    test('steps by one for a single-byte character', () => {
        assert.strictEqual(new PositionMap('abc').nextCharBoundary(0), 1);
    });
});

suite('rangeFromBytes', () => {
    test('passes an ordinary range through', () => {
        const map = new PositionMap('def main(){ return; }');
        assert.deepStrictEqual(rangeFromBytes(map, 12, 18), {
            start: { line: 0, character: 12 },
            end: { line: 0, character: 18 },
        });
    });

    test('widens a zero-width range to one character', () => {
        // vscode draws nothing useful for an empty range.
        const map = new PositionMap('def main(){ return; }');
        assert.deepStrictEqual(rangeFromBytes(map, 4, 4), {
            start: { line: 0, character: 4 },
            end: { line: 0, character: 5 },
        });
    });

    test('widens by a whole astral character, covering both surrogates', () => {
        const map = new PositionMap('  x := H(0:\u{1D539})');
        assert.deepStrictEqual(rangeFromBytes(map, 11, 11), {
            start: { line: 0, character: 11 },
            end: { line: 0, character: 13 },
        });
    });

    test('never inverts: an end before the start collapses and then widens', () => {
        // A guard, not a case silq is known to emit: endByte is startByte plus
        // the slice length. See the note above rangeFromBytes.
        const map = new PositionMap('abcdef\n');
        assert.deepStrictEqual(rangeFromBytes(map, 4, 2), {
            start: { line: 0, character: 4 },
            end: { line: 0, character: 5 },
        });
    });

    test('a tab-indented line no longer shifts the range right', () => {
        // The regression this whole file exists for: silq reports a display
        // width column here (tab expanded to a tab stop), which the old code
        // fed straight to vscode.Range.
        const map = new PositionMap('def main(){\n\ty := undefinedName;\n}\n');
        assert.deepStrictEqual(rangeFromBytes(map, 18, 31), {
            start: { line: 1, character: 6 },
            end: { line: 1, character: 19 },
        });
    });

    test('an end-of-file location falls back onto the last visible character', () => {
        // The EOF token sits in the padding past the text: "expected ';'" on an
        // unfinished last line. Widening after clamping would leave it zero-width.
        const map = new PositionMap('def main(){\n  x := 1');
        assert.deepStrictEqual(rangeFromBytes(map, 21, 22), {
            start: { line: 1, character: 7 },
            end: { line: 1, character: 8 },
        });
    });

    test('trailing whitespace is stepped over to the last visible character', () => {
        const map = new PositionMap('x := 1\n  \n');
        assert.deepStrictEqual(rangeFromBytes(map, 99, 99), {
            start: { line: 0, character: 5 },
            end: { line: 0, character: 6 },
        });
    });

    test('a last character that is astral is covered whole', () => {
        const map = new PositionMap('x := 0:\u{1D539}');
        assert.deepStrictEqual(rangeFromBytes(map, 11, 11), {
            start: { line: 0, character: 7 },
            end: { line: 0, character: 9 },
        });
    });

    test('an empty document is the one case left zero-width', () => {
        assert.deepStrictEqual(rangeFromBytes(new PositionMap(''), 0, 0), {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 },
        });
    });
});
