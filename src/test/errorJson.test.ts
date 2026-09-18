import * as assert from 'assert';
import { parseErrorJson } from '../errorJson';

suite('parseErrorJson', () => {
    test('the ordinary case: the array alone, with a trailing newline', () => {
        const r = parseErrorJson('[{"message":"x"}]\n');
        assert.deepStrictEqual(r.diagnostics, [{ message: 'x' }]);
        assert.strictEqual(r.extra, '');
    });

    test('a clean file reports an empty array, not "no output"', () => {
        const r = parseErrorJson('[]\n');
        assert.deepStrictEqual(r.diagnostics, []);
        assert.strictEqual(r.extra, '');
    });

    test('no output at all yields no diagnostics and nothing to show', () => {
        assert.deepStrictEqual(parseErrorJson(''), { diagnostics: undefined, extra: '' });
    });

    test('valid JSON that is not an array is never returned as diagnostics', () => {
        // JSON.parse("5") is truthy and has no .map, and the caller maps over
        // this inside a stream callback where a throw is caught by nothing.
        for (const body of ['5', '"text"', '{"a":1}', 'true']) {
            const r = parseErrorJson(body + '\n');
            assert.strictEqual(r.diagnostics, undefined, body);
            assert.ok(r.extra.includes(body), `${body} should be shown, not swallowed`);
        }
    });

    test('null is not mistaken for absent output', () => {
        const r = parseErrorJson('null\n');
        assert.strictEqual(r.diagnostics, undefined);
        assert.ok(r.extra.includes('null'));
    });

    test('a plain-text line before the array does not cost the whole batch', () => {
        // silq writes an unlocated diagnostic to stderr as text during
        // reporting, before the JSON array is emitted to the same stream.
        const out = '(location missing): error: something went wrong\n[{"message":"real"}]\n';
        const r = parseErrorJson(out);
        assert.deepStrictEqual(r.diagnostics, [{ message: 'real' }]);
        assert.ok(r.extra.includes('(location missing)'), 'the text is still surfaced');
    });

    test('several noise lines around the array are all kept', () => {
        const r = parseErrorJson('before\n[1,2]\nafter\n');
        assert.deepStrictEqual(r.diagnostics, [1, 2]);
        assert.ok(r.extra.includes('before') && r.extra.includes('after'));
    });

    test('unparseable output is surfaced whole', () => {
        const r = parseErrorJson('silq: segmentation fault\n');
        assert.strictEqual(r.diagnostics, undefined);
        assert.strictEqual(r.extra, 'silq: segmentation fault\n');
    });
});
