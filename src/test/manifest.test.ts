import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

// package.json is the one part of an extension nothing typechecks, so a command
// can be registered in code, bound to a key, and still be invisible in the
// Command Palette - or an activation event can name a command that no longer
// exists. These check the manifest against itself.

const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
const contributed: string[] = (manifest.contributes?.commands ?? []).map((c: any) => c.command);

suite('package.json', () => {
    test('every keybinding names a contributed command', () => {
        // silq.trace was bound to F6 while absent from contributes.commands, so
        // it never appeared in the Command Palette and showed as an unknown
        // command in the Keyboard Shortcuts UI.
        for (const kb of manifest.contributes?.keybindings ?? []) {
            assert.ok(contributed.includes(kb.command),
                `keybinding ${kb.key} runs ${kb.command}, which is not in contributes.commands`);
        }
    });

    test('every onCommand activation event names a contributed command', () => {
        for (const event of manifest.activationEvents ?? []) {
            if (!event.startsWith('onCommand:')) continue;
            const command = event.slice('onCommand:'.length);
            assert.ok(contributed.includes(command),
                `activationEvent ${event} names a command that does not exist`);
        }
    });

    test('the commands the extension registers are the ones it contributes', () => {
        // Read from the source rather than trusting a second hand-kept list.
        const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'silqRunner.ts'), 'utf8');
        const registered = [...src.matchAll(/registerCommand\("([^"]+)"/g)].map((m) => m[1]);
        assert.ok(registered.length > 0, 'expected to find registerCommand calls');
        for (const command of registered) {
            assert.ok(contributed.includes(command),
                `${command} is registered in silqRunner.ts but not contributed`);
        }
    });
});
