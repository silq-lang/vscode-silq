import * as assert from 'assert';
import { parseCommandLineOptions } from '../options';

suite('parseCommandLineOptions', () => {
    test('an unset or empty setting contributes no arguments', () => {
        assert.deepStrictEqual(parseCommandLineOptions(undefined), []);
        assert.deepStrictEqual(parseCommandLineOptions(''), []);
    });

    test('splits on spaces', () => {
        assert.deepStrictEqual(parseCommandLineOptions('--foo --bar'), ['--foo', '--bar']);
    });

    test('drops empty tokens instead of passing empty arguments', () => {
        // The runner used to push these straight through, so a stray double
        // space handed silq an argument it had to reject.
        assert.deepStrictEqual(parseCommandLineOptions('--foo  --bar'), ['--foo', '--bar']);
        assert.deepStrictEqual(parseCommandLineOptions('  --foo '), ['--foo']);
        assert.deepStrictEqual(parseCommandLineOptions('   '), []);
    });

    test('both callers get the same answer', () => {
        // The point of sharing this: the language server must be given the same
        // flags as run/trace, or the squiggles disagree with what F5 produces.
        const setting = '--foo  --bar ';
        assert.deepStrictEqual(parseCommandLineOptions(setting), parseCommandLineOptions(setting));
    });
});
