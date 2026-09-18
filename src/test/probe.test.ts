import * as assert from 'assert';
import * as cp from 'child_process';
import { classifyProbe } from '../probe';

const HELP_NEW = `Silq type checker and simulator
--error-json         print diagnostics in json format
--lsp                run as a language server (JSON-RPC over stdin/stdout)
--help               display this help and exit
`;
const HELP_OLD = `Silq type checker and simulator
--error-json         print diagnostics in json format
--help               display this help and exit
`;

const reason = (p: ReturnType<typeof classifyProbe>) => (p as { reason: string }).reason;

suite('classifyProbe', () => {
    test('a build advertising --lsp is supported', () => {
        assert.deepStrictEqual(classifyProbe('/bin/silq', HELP_NEW), { ok: true });
    });

    test('supported even though --help exits non-zero', () => {
        // silq prints help to stderr and returns 1, so an error alongside
        // usable help text must not be read as failure.
        assert.deepStrictEqual(classifyProbe('/bin/silq', HELP_NEW, { code: 'ENOENT' }), { ok: true });
    });

    test('a build without --lsp is reported as too old, not broken', () => {
        const p = classifyProbe('/bin/silq', HELP_OLD);
        assert.strictEqual(p.ok, false);
        assert.match(reason(p), /does not support --lsp/);
    });

    test('a missing binary is not blamed on the compiler version', () => {
        const p = classifyProbe('/nope/silq', '', { code: 'ENOENT' });
        assert.strictEqual(p.ok, false);
        assert.match(reason(p), /does not exist/);
    });

    test('a non-executable binary is named as such', () => {
        const p = classifyProbe('/bin/silq', '', { code: 'EACCES' });
        assert.strictEqual(p.ok, false);
        assert.match(reason(p), /not executable/);
    });

    test('only the exact flag counts as support', () => {
        // A longer flag that merely starts with --lsp is NOT support: we would
        // spawn `--lsp`, which such a build would reject. A plain \b misses the
        // hyphenated forms, because \b treats `-` as a boundary.
        for (const other of ['--lspx  other', '--lspish', '--lsp-stdio  run a server', '--lsp-port=1']) {
            assert.strictEqual(classifyProbe('/bin/silq', other).ok, false, other);
        }
        // ...but the real flag counts wherever it legitimately appears.
        for (const real of ['--lsp', '--lsp   run as a language server', 'see --lsp, the server']) {
            assert.strictEqual(classifyProbe('/bin/silq', real).ok, true, real);
        }
        // `--no-lsp` (OptParser's negated form) is not an advertisement of --lsp.
        assert.strictEqual(classifyProbe('/bin/silq', '--no-lsp').ok, false);
    });

    test('the reason always names the binary, so the log is actionable', () => {
        const errs = [{ code: 'ENOENT' }, { code: 'EACCES' }, { killed: true, signal: 'SIGTERM' }, undefined];
        for (const err of errs) {
            const p = classifyProbe('/some/path/silq', '', err);
            assert.strictEqual(p.ok, false);
            assert.ok(reason(p).includes('/some/path/silq'));
        }
    });
});

suite('classifyProbe - a hung compiler', () => {
    test('a killed probe is a timeout, not an old compiler', () => {
        const p = classifyProbe('/bin/silq', '', { code: null, killed: true, signal: 'SIGTERM' });
        assert.strictEqual(p.ok, false);
        assert.match(reason(p), /did not respond/);
    });

    test('a numeric exit code is not a spawn failure', () => {
        // The real silq exits 1 from --help, and node reports that as a NUMBER
        // in err.code. It must fall through to the version diagnosis rather
        // than matching any of the string spawn-error cases.
        const p = classifyProbe('/bin/silq', 'no flag here', { code: 1, killed: false, signal: null });
        assert.strictEqual(p.ok, false);
        assert.match(reason(p), /does not support --lsp/);
    });

    test('the legacy ETIMEDOUT code is still understood', () => {
        const p = classifyProbe('/bin/silq', '', { code: 'ETIMEDOUT' });
        assert.strictEqual(p.ok, false);
        assert.match(reason(p), /did not respond/);
    });

    test("execFile's timeout really does report a kill, not a code", async () => {
        // The reason the ETIMEDOUT branch alone was not enough: node reports a
        // timeout by signalling the process and leaves `code` null, so a hung
        // compiler used to be diagnosed as one that is merely too old.
        const err: any = await new Promise((resolve) => {
            cp.execFile(process.execPath, ['-e', 'setTimeout(()=>{},5000)'], { timeout: 200 },
                (e) => resolve(e));
        });
        assert.ok(err, 'the probe should have been killed');
        assert.strictEqual(err.code, null, 'node leaves code null on a timeout');
        assert.strictEqual(err.killed, true);
        // ...and that shape must classify as a timeout.
        assert.match(reason(classifyProbe('/bin/silq', '', err)), /did not respond/);
    });
});
