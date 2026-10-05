import * as assert from 'assert';
import { saveThenRun, SaveThenRunHooks, documentsToSave, saveAll } from '../saveThenRun';

function recorder() {
    const events: string[] = [];
    const failures: unknown[] = [];
    let depth = 0;
    const hooks: SaveThenRunHooks = {
        suspend: () => { depth++; events.push('suspend'); },
        resume: () => { depth--; events.push('resume'); },
        onFailed: (reason) => { failures.push(reason); events.push('failed'); },
    };
    return { hooks, events, failures, depth: () => depth };
}

suite('saveThenRun', () => {
    test('a successful save runs the file', async () => {
        const r = recorder();
        let ran = false;
        await saveThenRun(async () => true, () => { ran = true; }, r.hooks);
        assert.ok(ran);
        assert.strictEqual(r.depth(), 0);
        assert.deepStrictEqual(r.events, ['suspend', 'resume']);
    });

    test('auto-run is released even when the save rejects', async () => {
        // The regression: the release lived only on the success path, so one
        // failed save left auto-run suspended for the rest of the session.
        const r = recorder();
        let ran = false;
        await saveThenRun(() => Promise.reject(new Error('read-only')), () => { ran = true; }, r.hooks);
        assert.strictEqual(r.depth(), 0, 'suspend must be released');
        assert.strictEqual(ran, false, 'a file that did not save must not run');
        assert.strictEqual(r.failures.length, 1);
        assert.match(String(r.failures[0]), /read-only/);
    });

    test('a save that resolves false is a failure, not a success', async () => {
        // vscode reports a failed save by resolving false rather than
        // rejecting; running anyway would execute a stale file.
        const r = recorder();
        let ran = false;
        await saveThenRun(async () => false, () => { ran = true; }, r.hooks);
        assert.strictEqual(ran, false);
        assert.strictEqual(r.depth(), 0);
        assert.deepStrictEqual(r.failures, [undefined], 'no reason: it did not throw');
    });

    test('the suspend is released before the run, as it was before', async () => {
        const r = recorder();
        await saveThenRun(async () => true, () => r.events.push('run'), r.hooks);
        assert.deepStrictEqual(r.events, ['suspend', 'resume', 'run']);
    });

    test('repeated failures do not accumulate suspends', async () => {
        const r = recorder();
        for (let i = 0; i < 5; i++) {
            await saveThenRun(() => Promise.reject(new Error('nope')), () => {}, r.hooks);
        }
        assert.strictEqual(r.depth(), 0);
    });

    test('a save that is slow still suspends for its whole duration', async () => {
        const r = recorder();
        let depthDuringSave = -1;
        await saveThenRun(
            () => new Promise<boolean>((res) => setTimeout(() => { depthDuringSave = r.depth(); res(true); }, 20)),
            () => {}, r.hooks);
        assert.strictEqual(depthDuringSave, 1, 'auto-run must stay suspended across the save');
        assert.strictEqual(r.depth(), 0);
    });
});

suite('documentsToSave', () => {
    const doc = (name: string, languageId: string, isDirty: boolean, isUntitled = false) =>
        ({ name, languageId, isDirty, isUntitled });

    test('every modified silq document is saved, not just the active one', () => {
        // The language server checks an import against its unsaved buffer, so
        // running with only the active file saved would run a stale helper.
        const main = doc('05-bv.slq', 'silq', false);
        const helper = doc('helpers.slq', 'silq', true);
        assert.deepStrictEqual(documentsToSave(main, [main, helper]).map((d) => d.name), ['helpers.slq']);
    });

    test('clean documents and other languages are left alone', () => {
        const main = doc('a.slq', 'silq', true);
        const clean = doc('b.slq', 'silq', false);
        const notes = doc('notes.md', 'markdown', true);
        assert.deepStrictEqual(documentsToSave(main, [main, clean, notes]).map((d) => d.name), ['a.slq']);
    });

    test('an untitled document is saved only when it is the one being run', () => {
        // Nothing can import a file with no path, and saving one opens a dialog.
        const main = doc('Untitled-1', 'silq', true, true);
        const other = doc('Untitled-2', 'silq', true, true);
        assert.deepStrictEqual(documentsToSave(main, [main, other]).map((d) => d.name), ['Untitled-1']);
    });

    test('nothing to save when nothing is modified', () => {
        const main = doc('a.slq', 'silq', false);
        assert.strictEqual(documentsToSave(main, [main]).length, 0);
    });

    test('the active document is saved even when it is not in the open list', () => {
        const main = doc('a.slq', 'silq', true);
        assert.deepStrictEqual(documentsToSave(main, []).map((d) => d.name), ['a.slq']);
    });
});

suite('saveAll', () => {
    test('succeeds only if every save does', async () => {
        assert.strictEqual(await saveAll([{ save: async () => true }, { save: async () => true }]), true);
        assert.strictEqual(await saveAll([{ save: async () => true }, { save: async () => false }]), false);
    });

    test('a rejected save rejects, so saveThenRun reports it and does not run', async () => {
        let ran = false;
        const failures: unknown[] = [];
        await saveThenRun(
            () => saveAll([{ save: async () => true }, { save: () => Promise.reject(new Error('read-only')) }]),
            () => { ran = true; },
            { suspend: () => {}, resume: () => {}, onFailed: (r) => { failures.push(r); } });
        assert.strictEqual(ran, false);
        assert.match(String(failures[0]), /read-only/);
    });
});
