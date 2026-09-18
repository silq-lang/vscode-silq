'use strict';

// The `silq.commandLineOptions` setting.
//
// Shared by the runner and the language client: the server must be given the
// same flags as run/trace, or the squiggles you get while typing disagree with
// the ones F5 produces. Splitting it in two places is how they drifted apart.
//
// Splitting on spaces cannot express an argument that contains one; that is a
// pre-existing limitation of the setting, preserved deliberately rather than
// changed under people's feet. What this does fix is the empty tokens that a
// double space used to turn into empty arguments.
export function parseCommandLineOptions(value: string | undefined): string[] {
    if (!value) return [];
    return value.split(' ').filter((arg) => arg.length > 0);
}
