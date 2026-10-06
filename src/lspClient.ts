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
import { classifyProbe, Probe } from './probe';
import { parseCommandLineOptions } from './options';

let client: LanguageClient | undefined = undefined;
let channel: vscode.OutputChannel | undefined = undefined;
// Set while a start is in flight, so a deactivate that lands mid-start can tell
// the starter to throw the client away instead of leaving it running.
let cancelled = false;
// Set when the server goes away on its own. The client's state can still read
// Running inside its `closed` handler, so this, not the state, is what tells
// the runner to take over at once.
let stoppedUnexpectedly = false;
// Set once start() has succeeded. A server that dies while starting makes
// start() fail, and the caller falls back for that; running the fallback from
// `closed` as well would compile every open file twice.
let started = false;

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
async function supportsLsp(command: string): Promise<Probe> {
    return new Promise((resolve) => {
        cp.execFile(command, ['--help'], { timeout: 5000 }, (err, stdout, stderr) => {
            // The whole error, not just its code: a `timeout` kill leaves the
            // code null and reports itself through `killed`/`signal`.
            let e = err as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null;
            resolve(classifyProbe(command, String(stdout) + String(stderr), e ?? undefined));
        });
    });
}

// Returns true if the server started. False means the caller should leave the
// compile-on-save fallback in charge, so the user is never left with no
// diagnostics at all.
//
// `onStopped` runs if the server later dies. The client clears every diagnostic
// it published when that happens, so the caller must put the fallback's back
// straight away: waiting for the next open or save leaves broken files looking
// clean in the meantime.
export async function startLanguageClient(onStopped: () => void = () => {}): Promise<boolean> {
    // Clear the latch a previous stopLanguageClient() set. Left true, every
    // later start would stop the client it had just started and report failure,
    // silently disabling the server for the rest of the host's life.
    cancelled = false;
    stoppedUnexpectedly = false;
    started = false;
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
    parseCommandLineOptions(extra).forEach((a) => args.push(a));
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
        // Without this the client generates a name too, so both sides show up in
        // the Problems panel as "_generated_diagnostic_collection_name_#N".
        diagnosticCollectionName: 'silq',
        errorHandler: {
            error: (err, _msg, count) => {
                log(`language server error: ${String(err)}`);
                return { action: (count ?? 0) < 3 ? ErrorAction.Continue : ErrorAction.Shutdown, handled: true };
            },
            closed: () => {
                // The default handler pops "crashed 5 times" at the user; keep
                // it in the channel and let the compile-on-save fallback resume.
                log("language server stopped; falling back to checking on open/save.");
                if (!cancelled && started) {
                    stoppedUnexpectedly = true;
                    onStopped();
                }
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
    started = true;
    return true;
}

// Live check rather than a start-time snapshot: if the server dies mid-session
// the compile-on-save fallback has to take over again, otherwise diagnostics
// just stop appearing with no indication why.
export function isLanguageServerRunning(): boolean {
    return client !== undefined && !stoppedUnexpectedly && client.state === State.Running;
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
