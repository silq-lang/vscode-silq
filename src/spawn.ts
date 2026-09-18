'use strict';

// Spawning the silq compiler.
//
// Kept free of the `vscode` module so it can be unit tested without a host.

import * as cp from 'child_process';
import { Readable } from 'stream';

// Spawn, or return undefined if the process could not be started.
//
// The `'error'` listener is not optional. cp.spawn reports ENOENT and EACCES
// asynchronously by emitting `'error'`, not by throwing, so a try/catch plus a
// `pid` check sees the failure but does not consume the event - and an 'error'
// event with no listener is an uncaught exception that takes the extension host
// with it. The listener must therefore be attached even on the path where we
// give the process straight back up.
export function trySpawn(
    command: string,
    args: string[],
    options: cp.SpawnOptions,
    onError?: (err: NodeJS.ErrnoException) => void,
): cp.ChildProcess | undefined {
    let child: cp.ChildProcess;
    try {
        child = cp.spawn(command, args, options);
    } catch (e) {
        onError?.(e as NodeJS.ErrnoException);
        return undefined;
    }
    child.on('error', (err) => onError?.(err as NodeJS.ErrnoException));
    return child.pid ? child : undefined;
}

// Attach an 'error' listener to a pipe.
//
// Not optional, and not only for pipes we read: 'error' is special in Node, and
// an EventEmitter that emits it with no listener throws. That is the same shape
// as the spawn failure above, one level down - a stream we attached 'data' to,
// or one we took and never read, can still fail and take the host with it.
export function guardStream(stream: Readable, onError: (err: NodeJS.ErrnoException) => void): void {
    stream.on('error', (err) => onError(err as NodeJS.ErrnoException));
}

// Read a stream as text, one decoded chunk at a time.
//
// setEncoding is what makes this correct: without it each Buffer chunk is
// decoded on its own, so a character straddling a chunk boundary becomes
// replacement characters. silq's messages are full of 𝔹 and 𝟙, and its
// --error-json output is the thing we then JSON.parse, so one split character
// silently costs every diagnostic in the batch.
export function onText(stream: Readable, onChunk: (chunk: string) => void): void {
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => onChunk(chunk));
}

// As onText, but also keeps everything that arrived. Only for output we have to
// parse; process output that merely goes to a channel is not worth holding.
export function collectText(stream: Readable): () => string {
    let text = '';
    onText(stream, (chunk) => { text += chunk; });
    return () => text;
}
