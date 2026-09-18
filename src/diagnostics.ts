'use strict';

// Diagnostic policy shared by the runner and, by intent, the language server.
//
// Kept free of the `vscode` module so it can be unit tested without a host.

// vscode.DiagnosticSeverity's numeric values, restated here rather than
// imported. They must keep matching lspSeverity() in silq's lsp.d, or the same
// silq output looks different depending on which of the two paths produced it.
export const SEVERITY_ERROR = 0;       // vscode.DiagnosticSeverity.Error
export const SEVERITY_WARNING = 1;     // vscode.DiagnosticSeverity.Warning
export const SEVERITY_INFORMATION = 2; // vscode.DiagnosticSeverity.Information

// A union of those literals rather than plain `number`. The runner assigns the
// result straight to a vscode.DiagnosticSeverity, and TypeScript rejects a
// literal that is not a member of that enum - so if one of the constants above
// ever stops matching vscode, the build fails instead of the squiggle quietly
// changing colour. That only works without a cast at the call site.
export type Severity =
    typeof SEVERITY_ERROR | typeof SEVERITY_WARNING | typeof SEVERITY_INFORMATION;

// silq's severity names -> vscode severities. `run_error` is a runtime failure,
// which silq prefixes "error:" in the CLI and which is the one kind the
// language server cannot produce, so it must read as an error here too.
export function severityFor(silqSeverity: string): Severity {
    switch (silqSeverity) {
        case 'error':
        case 'run_error':
            return SEVERITY_ERROR;
        case 'note':
        case 'message':
            return SEVERITY_INFORMATION;
        default:
            return SEVERITY_WARNING;
    }
}

// Whether to type-check a document by handing its path to the compiler.
//
// A dirty buffer must be skipped: the compiler is given a filename and reads it
// from disk, so its byte offsets describe the saved file while the squiggles
// would be drawn in the editor's buffer. When the two differ every position is
// wrong, and a wrong squiggle is worse than none - the file is checked again on
// save anyway, and the language server handles unsaved buffers properly.
export function shouldCheckDocument(doc: { languageId: string; isDirty: boolean }): boolean {
    return doc.languageId === 'silq' && !doc.isDirty;
}
