'use strict';

// Language client for `silq --lsp`.
//
// The server is the silq compiler itself in language-server mode, so diagnostics
// come from the same type checker the compiler uses, in-process: one check per
// keystroke rather than a process spawn per save. That is what makes on-change
// diagnostics affordable (this extension previously checked only on open/save).
//
// It also moves position translation into the server. silq reports diagnostics
// in its own coordinates; LSP wants 0-based lines and UTF-16 code units. Doing
// that conversion once in the server fixes it for every client instead of each
// one re-deriving it.

import * as cp from 'child_process';
import * as vscode from 'vscode';
import {
    CloseAction,
    ErrorAction,
    LanguageClient,
    LanguageClientOptions,
    ServerOptions,
    State,
    TransportKind,
} from 'vscode-languageclient/node';
import { getSilqBinaryPath } from './silqBinary';

let client: LanguageClient | undefined = undefined;
let channel: vscode.OutputChannel | undefined = undefined;
// Set while a start is in flight, so a deactivate that lands mid-start can tell
// the starter to throw the client away instead of leaving it running.
let cancelled = false;

// One channel for our own messages and the client's own logging: giving the
// client `outputChannelName` too would create a second channel with the same
// name, indistinguishable in the Output picker.
function getChannel(): vscode.OutputChannel {
    if (!channel) channel = vscode.window.createOutputChannel("Silq Language Server");
    return channel;
}

export function log(message: string) {
    getChannel().appendLine(message);
}

export function disposeChannel() {
    channel?.dispose();
    channel = undefined;
}

// Does this silq build know about --lsp?
//
// The binaries shipped with released versions of this extension predate the
// flag, and so do user-built compilers (README tells non-x86 users to build
// their own). Starting a client against those produces `unknown option --lsp`,
// an error popup on every window open, and a restart loop. Asking --help first
// costs one short-lived process and lets us fall back silently instead.
type Probe = { ok: true } | { ok: false; reason: string };

async function supportsLsp(command: string): Promise<Probe> {
    return new Promise((resolve) => {
        cp.execFile(command, ['--help'], { timeout: 5000 }, (err, stdout, stderr) => {
            let text = String(stdout) + String(stderr);
            if (/--lsp\b/.test(text)) return resolve({ ok: true });
            // silq prints help to stderr and exits non-zero, so a plain exit
            // code is expected. A spawn-level failure is not, and blaming the
            // compiler's age for a missing file or a lost +x bit sends the user
            // looking in the wrong place.
            let code = (err as NodeJS.ErrnoException | null)?.code;
            if (code === 'ENOENT') return resolve({ ok: false, reason: `${command} does not exist` });
            if (code === 'EACCES') return resolve({ ok: false, reason: `${command} is not executable` });
            if (code === 'ETIMEDOUT') return resolve({ ok: false, reason: `${command} did not respond to --help` });
            resolve({ ok: false, reason: `${command} does not support --lsp (update silq, or point silq.binaryPath at a newer build)` });
        });
    });
}

// Returns true if the server started. False means the caller should leave the
// compile-on-save fallback in charge, so the user is never left with no
// diagnostics at all.
export async function startLanguageClient(): Promise<boolean> {
    let command = getSilqBinaryPath();
    if (command === undefined) {
        log("Cannot locate the silq binary; set silq.binaryPath. Falling back to checking on open/save.");
        return false;
    }
    let probe = await supportsLsp(command);
    if (!probe.ok) {
        log(`${probe.reason}; falling back to checking on open/save.`);
        return false;
    }
    // The run/trace commands append these, so the server must too - otherwise
    // the squiggles you get while typing disagree with the ones F5 produces.
    let args = ['--lsp'];
    let extra = vscode.workspace.getConfiguration("silq").get<string>("commandLineOptions");
    if (extra) extra.split(" ").filter((a) => a.length).forEach((a) => args.push(a));
    let serverOptions: ServerOptions = {
        run: { command, args, transport: TransportKind.stdio },
        debug: { command, args, transport: TransportKind.stdio },
    };
    let clientOptions: LanguageClientOptions = {
        // `untitled` too: a new unsaved buffer set to silq would otherwise be
        // served by neither side - the selector excludes it and the runner
        // stands down whenever the server is running.
        documentSelector: [{ scheme: 'file', language: 'silq' }, { scheme: 'untitled', language: 'silq' }],
        outputChannel: getChannel(),
        errorHandler: {
            error: (err, _msg, count) => {
                log(`language server error: ${String(err)}`);
                return { action: (count ?? 0) < 3 ? ErrorAction.Continue : ErrorAction.Shutdown, handled: true };
            },
            closed: () => {
                // The default handler pops "crashed 5 times" at the user; keep
                // it in the channel and let the compile-on-save fallback resume.
                log("language server stopped; falling back to checking on open/save.");
                return { action: CloseAction.DoNotRestart, handled: true };
            },
        },
    };
    let c = new LanguageClient('silq', 'Silq Language Server', serverOptions, clientOptions);
    try {
        await c.start();
    } catch (e) {
        // Dispose the failed client. Abandoning it would leave its error handler
        // restarting the server behind our back, which both respawns silq
        // repeatedly and - if a restart ever succeeded - would publish
        // diagnostics alongside the fallback, double-reporting every error.
        try { await c.dispose(); } catch { /* already dead */ }
        log("The language server failed to start; falling back to checking on open/save. " + String(e));
        return false;
    }
    if (cancelled) {
        // deactivate() ran while we were starting: nothing will ever stop this
        // one, so stop it here instead of orphaning the silq process.
        try { await c.stop(); } catch { /* ignore */ }
        return false;
    }
    client = c;
    return true;
}

// Live check rather than a start-time snapshot: if the server dies mid-session
// the compile-on-save fallback has to take over again, otherwise diagnostics
// just stop appearing with no indication why.
export function isLanguageServerRunning(): boolean {
    return client !== undefined && client.state === State.Running;
}

export async function stopLanguageClient(): Promise<void> {
    cancelled = true;
    let c = client;
    client = undefined;
    // stop() throws unless the client is Running (it is also called while
    // starting, or after a failed restart), and a rejection here surfaces as a
    // deactivation failure while leaving the silq process alive.
    if (c) { try { await c.stop(); } catch { try { await c.dispose(); } catch { /* ignore */ } } }
    disposeChannel();
}

// Notifies when the server becomes Running, so the caller can drop diagnostics
// published by the fallback - including after a crash and restart, not just at
// startup.
export function onServerRunning(listener: () => void): vscode.Disposable | undefined {
    return client?.onDidChangeState((e) => { if (e.newState === State.Running) listener(); });
}
