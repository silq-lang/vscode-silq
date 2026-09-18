import * as assert from 'assert';
import { Readable } from 'stream';
import { collectText, guardStream, onText, trySpawn } from '../spawn';

suite('trySpawn', () => {
    test('a missing binary is reported, not thrown', async () => {
        // cp.spawn reports ENOENT by emitting 'error' asynchronously. With no
        // listener that is an uncaught exception and the extension host dies;
        // the pid check alone sees the failure but does not consume the event.
        // Receiving the error here is the proof that a listener was attached.
        let seen: NodeJS.ErrnoException | undefined;
        const child = trySpawn('/definitely/not/a/silq/binary', [], {}, (e) => { seen = e; });
        assert.strictEqual(child, undefined, 'no process should come back');
        await new Promise((r) => setTimeout(r, 200));
        assert.ok(seen, 'the spawn error must reach the callback');
        assert.strictEqual(seen!.code, 'ENOENT');
    });

    test('a working binary comes back with a pid', async () => {
        const child = trySpawn(process.execPath, ['-e', 'process.exit(0)'], {});
        assert.ok(child, 'a real binary should spawn');
        assert.ok(child!.pid, 'and carry a pid');
        await new Promise((r) => child!.on('close', r));
    });
});

suite('collectText', () => {
    // 𝔹 is four UTF-8 bytes; this writes it in two pieces, in two chunks.
    const SPLIT_ASTRAL = "const b=Buffer.from('\\u{1D539}','utf8');"
        + "process.stderr.write(b.subarray(0,2));"
        + "setTimeout(()=>process.stderr.write(b.subarray(2)),30);";

    test('a character split across chunks survives', async () => {
        const child = trySpawn(process.execPath, ['-e', SPLIT_ASTRAL], { stdio: ['ignore', 'ignore', 'pipe'] });
        assert.ok(child && child.stderr);
        const read = collectText(child!.stderr!);
        await new Promise((r) => child!.on('close', r));
        assert.strictEqual(read(), '\u{1D539}');
    });

    test('the hazard is real: decoding each chunk alone corrupts it', () => {
        // Pins why setEncoding is load-bearing rather than tidy. This is what
        // `output += data` did, and silq's messages are full of 𝔹 and 𝟙.
        const b = Buffer.from('\u{1D539}', 'utf8');
        let naive = '';
        naive += b.subarray(0, 2);
        naive += b.subarray(2);
        assert.notStrictEqual(naive, '\u{1D539}');
    });

    test('several chunks are concatenated in order', async () => {
        const script = "process.stderr.write('a');setTimeout(()=>process.stderr.write('b'),10);"
            + "setTimeout(()=>process.stderr.write('c'),20);";
        const child = trySpawn(process.execPath, ['-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
        const read = collectText(child!.stderr!);
        await new Promise((r) => child!.on('close', r));
        assert.strictEqual(read(), 'abc');
    });
});

suite('onText', () => {
    test('delivers decoded chunks without accumulating them', async () => {
        const child = trySpawn(process.execPath, ['-e', "process.stdout.write('hello')"],
            { stdio: ['ignore', 'pipe', 'ignore'] });
        const chunks: string[] = [];
        onText(child!.stdout!, (c) => chunks.push(c));
        await new Promise((r) => child!.on('close', r));
        assert.strictEqual(chunks.join(''), 'hello');
        assert.ok(chunks.every((c) => typeof c === 'string'), 'chunks must be decoded, not Buffers');
    });
});

suite('guardStream', () => {
    function reading(): Readable {
        const s = new Readable({ read() {} });
        s.setEncoding('utf8');
        s.on('data', () => {});
        return s;
    }

    test('an unguarded stream throws on error - the hazard being guarded', () => {
        // 'error' is special in Node: an emitter with no listener for it throws.
        // A stream we attached 'data' to is exactly this shape.
        assert.throws(() => reading().emit('error', new Error('stream failed')), /stream failed/);
    });

    test('a guarded stream reports instead of throwing', () => {
        const s = reading();
        let seen: Error | undefined;
        guardStream(s, (e) => { seen = e; });
        assert.doesNotThrow(() => s.emit('error', new Error('stream failed')));
        assert.match(String(seen), /stream failed/);
    });

    test('a pipe we never read still needs one', () => {
        // The check path takes stdout and never attaches a reader; an error
        // there would be just as fatal.
        const s = new Readable({ read() {} });
        let seen: Error | undefined;
        guardStream(s, (e) => { seen = e; });
        assert.doesNotThrow(() => s.emit('error', new Error('unread pipe failed')));
        assert.match(String(seen), /unread pipe failed/);
    });
});
