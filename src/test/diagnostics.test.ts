import * as assert from 'assert';
import {
    SEVERITY_ERROR, SEVERITY_INFORMATION, SEVERITY_WARNING,
    severityFor, shouldCheckDocument,
} from '../diagnostics';

suite('severityFor', () => {
    // This table must keep matching lspSeverity() in silq's lsp.d, which maps
    // error/run_error -> LSP 1 (Error), warning -> 2 (Warning) and
    // note/message -> 3 (Information). The two paths are meant to be
    // interchangeable, so the same silq output must look the same either way.
    test('error and run_error are both errors', () => {
        assert.strictEqual(severityFor('error'), SEVERITY_ERROR);
        assert.strictEqual(severityFor('run_error'), SEVERITY_ERROR);
    });

    test('note and message are Information, matching the language server', () => {
        // Previously Hint, which renders differently from what the server
        // publishes for the very same silq note.
        assert.strictEqual(severityFor('note'), SEVERITY_INFORMATION);
        assert.strictEqual(severityFor('message'), SEVERITY_INFORMATION);
    });

    test('warning, and anything unrecognised, is a warning', () => {
        assert.strictEqual(severityFor('warning'), SEVERITY_WARNING);
        assert.strictEqual(severityFor('something-new'), SEVERITY_WARNING);
    });
});

suite('shouldCheckDocument', () => {
    test('checks a saved buffer, skips a dirty one', () => {
        // The compiler is handed a path and reads it from disk, so its byte
        // offsets describe the saved file while the squiggles would be drawn in
        // the editor's buffer. When those differ every position is wrong.
        assert.strictEqual(shouldCheckDocument({ languageId: 'silq', isDirty: false }), true);
        assert.strictEqual(shouldCheckDocument({ languageId: 'silq', isDirty: true }), false);
    });
});
