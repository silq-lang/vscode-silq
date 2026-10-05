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

// The documents to save before running `active`: every modified Silq document,
// not just the one being run. The language server checks an import against its
// open buffer, so an unsaved helper would otherwise be squiggled one way and run
// another - from the stale copy on disk.
//
// An untitled document has no path, so nothing can import it: only the active
// one is saved (which asks for a name, as running it always has).
export interface SaveCandidate {
    languageId: string;
    isDirty: boolean;
    isUntitled: boolean;
}

export function documentsToSave<D extends SaveCandidate>(active: D, open: readonly D[]): D[] {
    const result = open.filter((d) => d.languageId === 'silq' && d.isDirty && (!d.isUntitled || d === active));
    if (active.isDirty && !result.includes(active)) result.push(active);
    return result;
}

// Save them all, succeeding only if every save does. Rejections propagate, so
// saveThenRun reports them the same way as a single failed save.
export async function saveAll(docs: readonly { save(): PromiseLike<boolean> }[]): Promise<boolean> {
    const saved = await Promise.all(docs.map((d) => d.save()));
    return saved.every((ok) => ok);
}
