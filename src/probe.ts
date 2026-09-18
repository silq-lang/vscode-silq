'use strict';

// Deciding whether a silq binary can act as a language server, kept free of the
// `vscode` module so it can be unit tested without a VS Code host.
//
// The distinction matters to the user: "your compiler is too old" and "I could
// not run that file at all" send them looking in completely different places,
// and the extension falls back silently either way, so the log line is the only
// explanation they get.

export type Probe = { ok: true } | { ok: false; reason: string };

// The parts of child_process's error we classify on.
export interface ProbeError {
    // A number for an ordinary non-zero exit (silq --help exits 1), a string for
    // a spawn-level failure, null when the process was signalled.
    code?: string | number | null;
    killed?: boolean;
    signal?: NodeJS.Signals | string | null;
}

// `text` is the combined stdout+stderr of `<command> --help`; `err` is the
// error child_process reported, if any.
//
// Note the order: a binary that advertises --lsp is supported *even though*
// `--help` exits non-zero, because silq prints help to stderr and returns 1.
// Checking the error first would reject every working compiler.
export function classifyProbe(command: string, text: string, err?: ProbeError): Probe {
    // `--lsp` as a whole flag. A plain \b is not enough: it treats `-` as a
    // boundary, so `--lsp-stdio` would count as support and we would spawn a
    // `--lsp` the compiler does not have. Reject a following word character or
    // hyphen, and require the flag to start at whitespace or line start.
    if (/(?:^|\s)--lsp(?![\w-])/.test(text)) return { ok: true };
    // A timeout is reported as a kill, not as a code: execFile's `timeout`
    // sends a signal and leaves `err.code` null. Classifying on ETIMEDOUT never
    // matches, and the binary gets blamed for being old when it is hung.
    if (err?.killed || (err?.signal !== undefined && err?.signal !== null)) {
        return { ok: false, reason: `${command} did not respond to --help` };
    }
    switch (err?.code) {
        case 'ENOENT': return { ok: false, reason: `${command} does not exist` };
        case 'EACCES': return { ok: false, reason: `${command} is not executable` };
        case 'ETIMEDOUT': return { ok: false, reason: `${command} did not respond to --help` };
        default: return {
            ok: false,
            reason: `${command} does not support --lsp `
                + `(update silq, or point silq.binaryPath at a newer build)`,
        };
    }
}
