import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { bundledBinaryName, bundledBinaryPath } from '../bundledBinary';

const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));

suite('bundledBinary', () => {
    test('every name we can resolve is one the packaging script copies into bin/', () => {
        // The names here and the files `vscode:prepublish` puts in bin/ have to
        // agree. If they drift, the extension ships a compiler it cannot find -
        // on a platform neither this machine nor these tests can run. Nothing
        // else checks that, which is the whole reason this test exists.
        const prepublish: string = manifest.scripts['vscode:prepublish'];
        assert.ok(prepublish.includes('bin/'), 'expected vscode:prepublish to copy into bin/');
        for (const platform of ['darwin', 'win32', 'linux']) {
            const name = bundledBinaryName(platform);
            const copied = new RegExp(`/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
            assert.ok(copied.test(prepublish),
                `${name} (${platform}) is never copied into bin/ by vscode:prepublish`);
        }
    });

    test('resolves under the extension, whoever published it', () => {
        // This used to be found by looking up the literal id
        // "eth-sri.vscode-silq", which resolves to nothing under any other
        // publisher - so a fork shipped a binary it could never locate.
        assert.strictEqual(
            bundledBinaryPath(path.join('any', 'where'), 'linux'),
            path.join('any', 'where', 'bin', 'silq'));
    });
});
