'use strict';

import * as path from 'path';

// Locating the compiler shipped inside the extension.
//
// Kept free of the `vscode` module so it can be unit tested without a host.

export function bundledBinaryName(platform: string): string {
    switch (platform) {
        case 'darwin': return 'silq-osx';
        case 'win32': return 'silq.exe';
        default: return 'silq';
    }
}

export function bundledBinaryPath(extensionPath: string, platform: string): string {
    return path.join(extensionPath, 'bin', bundledBinaryName(platform));
}
