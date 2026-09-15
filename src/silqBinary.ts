'use strict';

import * as path from 'path';
import * as vscode from 'vscode';

// Resolving the silq executable is needed by both the language client and the
// run/trace commands, so it lives here rather than being duplicated: the two
// must never disagree about which compiler they are talking to.
export function getSilqBinaryPath(): string | undefined {
    let configured = vscode.workspace.getConfiguration("silq").get<string>("binaryPath");
    // get<string>() is `string | undefined`, and the setting has historically
    // been written as the literal "null" too. Anything falsy or sentinel means
    // "not configured" and must fall through to the bundled binary rather than
    // being reported as a missing compiler.
    if (configured && configured !== "null") return configured;
    let extension = vscode.extensions.getExtension("eth-sri.vscode-silq");
    if (extension === undefined) return undefined;
    let file = "silq";
    switch (process.platform) {
        case "darwin": file = "silq-osx"; break;
        case "win32": file = "silq.exe"; break;
        default: break;
    }
    return path.join(extension.extensionPath, "bin", file);
}
