'use strict';

// Save the document, then run it.
//
// Kept free of the `vscode` module so it can be unit tested without a host.
//
// Auto-run is suspended across the save, because saving fires the same
// did-save event that would otherwise run the file a second time. The subtle
// part is releasing it: the suspend used to be released only on the success
// path, so a save that failed left auto-run suspended for the rest of the
// session - silently, with nothing to point at.

export interface SaveThenRunHooks {
    suspend(): void;
    resume(): void;
    // Called when the file was not saved, so it is not run. `reason` is present
    // only when the save rejected rather than reporting failure.
    onFailed(reason?: unknown): void;
}

export async function saveThenRun(
    save: () => PromiseLike<boolean>,
    run: () => void,
    hooks: SaveThenRunHooks,
): Promise<void> {
    hooks.suspend();
    let saved: boolean;
    try {
        saved = await save();
    } catch (e) {
        hooks.resume();
        hooks.onFailed(e);
        return;
    }
    // Released before running, as it was before: the did-save event has already
    // been and gone by now.
    hooks.resume();
    // save() reports failure by resolving false, not only by rejecting. Running
    // anyway would execute the file as it is on disk, not as it is on screen.
    if (!saved) {
        hooks.onFailed();
        return;
    }
    run();
}
