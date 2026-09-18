import * as assert from 'assert';
import { saveThenRun, SaveThenRunHooks } from '../saveThenRun';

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
