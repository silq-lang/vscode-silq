'use strict';

import * as vscode from 'vscode';
import { bundledBinaryPath } from './bundledBinary';

// Resolving the silq executable is needed by both the language client and the
// run/trace commands, so it lives here rather than being duplicated: the two
// must never disagree about which compiler they are talking to.

// Set once from activate(). Previously this module looked itself up by the
// literal id "eth-sri.vscode-silq", which resolves to nothing under any other
// publisher - so a fork would find no bundled binary and report a missing
// compiler to every user who had not set silq.binaryPath.
let extensionPath: string | undefined = undefined;

export function setExtensionPath(p: string) {
    extensionPath = p;
}

export function getSilqBinaryPath(): string | undefined {
    let configured = vscode.workspace.getConfiguration("silq").get<string>("binaryPath");
    // get<string>() is `string | undefined`, and the setting has historically
    // been written as the literal "null" too. Anything falsy or sentinel means
    // "not configured" and must fall through to the bundled binary rather than
    // being reported as a missing compiler.
    if (configured && configured !== "null") return configured;
    if (extensionPath === undefined) return undefined;
    return bundledBinaryPath(extensionPath, process.platform);
}
