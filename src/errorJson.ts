'use strict';

// Reading what `silq --error-json` leaves on stderr.
//
// Kept free of the `vscode` module so it can be unit tested without a host.
//
// Bare --error-json writes the JSON array to /dev/stderr (silq.d), but a
// diagnostic with no usable location is written to that same stream as plain
// text during reporting, before the array (ast/error.d). Requiring the array to
// be the first line therefore risked losing an entire batch of diagnostics to
// one unlocated error. Scanning for it costs nothing and keeps the rest of the
// output visible instead of silently dropped.

export interface ParsedErrorJson {
    // The diagnostics array, or undefined if stderr held no JSON array at all.
    diagnostics: any[] | undefined;
    // Everything else silq wrote, worth showing the user; "" when there is none.
    extra: string;
}

// Preserves the original emptiness test: a single trailing "" is just the split
// artefact of a final newline, not output.
function joinIfAny(lines: string[]): string {
    if (lines.length === 0) return '';
    if (lines.length === 1 && lines[0] === '') return '';
    return lines.join('\n');
}

export function parseErrorJson(output: string): ParsedErrorJson {
    const lines = output.split('\n');
    for (let i = 0; i < lines.length; i++) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(lines[i]);
        } catch {
            continue; // not JSON; keep looking
        }
        // Must be an array. `JSON.parse("5")` is truthy but has no .map, and
        // the caller maps over this inside a stream callback where a throw is
        // not caught by anything.
        if (!Array.isArray(parsed)) continue;
        return { diagnostics: parsed, extra: joinIfAny(lines.slice(0, i).concat(lines.slice(i + 1))) };
    }
    return { diagnostics: undefined, extra: joinIfAny(lines) };
}
