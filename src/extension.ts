import * as vscode from 'vscode';
import SilqRunner from './silqRunner';
import { isLanguageServerRunning, log, onServerRunning, startLanguageClient, stopLanguageClient } from './lspClient';
import { setExtensionPath } from './silqBinary';

export function activate(context: vscode.ExtensionContext) {
	// Before anything can resolve the bundled compiler: this is where the
	// extension's own location comes from, and it works under any publisher.
	setExtensionPath(context.extensionPath);

	let useLsp = vscode.workspace.getConfiguration("silq").get<boolean>("useLanguageServer", true);

	// Register the runner and its commands first, and start the language server
	// without awaiting it. Awaiting would put a process spawn and an `initialize`
	// round trip on the activation path, so a server that never answers would
	// leave the extension activating forever - silq.run/silq.trace unregistered
	// and no fallback either.
	//
	// Exactly one of the two may publish type-check diagnostics, or every error
	// shows up twice; the runner asks isLanguageServerRunning() each time rather
	// than caching it, so it resumes checking if the server goes away.
	let runner = new SilqRunner(isLanguageServerRunning);
	runner.activate(context.subscriptions, /*initialCheck=*/!useLsp);

	if (useLsp) {
		let fallBack = () => runner.checkAllNow();
		startLanguageClient().then((started) => {
			if (!started) return fallBack();
			// Drop anything the fallback published before the server took over -
			// and again after every restart, since a restarting client keeps its
			// own diagnostics while the runner is briefly back in charge.
			runner.clearDiagnostics();
			let sub = onServerRunning(() => runner.clearDiagnostics());
			if (sub) context.subscriptions.push(sub);
		}).catch((e) => {
			log("Failed to start the language server: " + String(e));
			fallBack();
		});
	}

	// These are read once, at startup; say so rather than leaving the user to
	// wonder why toggling them changed nothing.
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
		// commandLineOptions is deliberately absent: the runner re-reads it on
		// every invocation, so it already takes effect without a reload. Only
		// the two that are read once at startup are worth prompting about.
		if (!e.affectsConfiguration("silq.useLanguageServer")
			&& !e.affectsConfiguration("silq.binaryPath")) return;
		vscode.window.showInformationMessage(
			"Silq: reload the window for the new setting to take effect.", "Reload Window",
		).then((choice) => {
			if (choice) vscode.commands.executeCommand("workbench.action.reloadWindow");
		});
	}));
}

export function deactivate(): Thenable<void> {
	return stopLanguageClient();
}
