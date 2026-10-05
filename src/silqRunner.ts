'use strict';

import * as path from 'path';
import * as cp from 'child_process';
import ChildProcess = cp.ChildProcess;

import * as vscode from 'vscode';
import { getSilqBinaryPath } from './silqBinary';
import { PositionMap, rangeFromBytes } from './bytePositions';
import { collectText, guardStream, onText, trySpawn } from './spawn';
import { parseErrorJson } from './errorJson';
import { saveThenRun, documentsToSave, saveAll } from './saveThenRun';
import { parseCommandLineOptions } from './options';
import { severityFor, shouldCheckDocument } from './diagnostics';

const outputChannel = vscode.window.createOutputChannel("Silq");

// Bridges the vscode-free resolver to vscode's own Range. Every diagnostic
// position in this file goes through here, so silq's location convention is
// interpreted in exactly one place.
function rangeFrom(map: PositionMap, startByte: number, endByte: number): vscode.Range {
    let r = rangeFromBytes(map, startByte, endByte);
    return new vscode.Range(r.start.line, r.start.character, r.end.line, r.end.character);
}

export default class SilqRunner{
    // Asked (not cached) before each check: when `silq --lsp` is running it owns
    // type-check diagnostics and this class limits itself to run/trace. If the
    // server later dies, checking resumes here instead of stopping silently.
    constructor(private serverOwnsDiagnostics: () => boolean = () => false){}

    // Drop diagnostics this class published before the server took over, so the
    // same errors are not reported by both.
    public clearDiagnostics(){
        this.diagnosticCollection.clear();
    }
    private diagnosticCollection!: vscode.DiagnosticCollection;
    private outputChannel!: vscode.OutputChannel;
    private historyEnabled=false;
    private historyChannel:vscode.OutputChannel|undefined=undefined;
    private disableAutoRun=0;
    activate(subscriptions: { dispose(): any; }[], initialCheck: boolean = true) {
        subscriptions.push(this);
        // Named, so the Problems panel shows "silq run" rather than
        // "_generated_diagnostic_collection_name_#0". Deliberately not the
        // same name as the language server's, which owns a separate
        // collection: same name would merge them under one filter entry and
        // make it impossible to tell which side reported what.
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection("silq run");
        vscode.workspace.onDidOpenTextDocument(this.checkAll, this, subscriptions);
        vscode.workspace.onDidSaveTextDocument(this.checkAll, this, subscriptions);
        // vscode.workspace.onDidChangeTextDocument(this.checkEvent, this, subscriptions); // TODO
        vscode.workspace.onDidCloseTextDocument((textDocument) => {
                this.diagnosticCollection.delete(textDocument.uri);
        }, null, subscriptions);
        // register run command
        let self=this;
        let getRunCommand=function(doTrace:boolean){
            return ()=>{
                let editorOrUndefined=vscode.window.activeTextEditor;
                if(editorOrUndefined!==undefined){
                    let editor=editorOrUndefined;
                    let toSave=documentsToSave(editor.document, vscode.workspace.textDocuments);
                    if(toSave.length){
                        saveThenRun(
                            () => saveAll(toSave),
                            () => self.perform(editor.document, true, doTrace),
                            {
                                suspend: () => { self.disableAutoRun+=1; },
                                resume: () => { self.disableAutoRun-=1; },
                                onFailed: (reason) => self.error(
                                    "Error: could not save "+toSave.map((d) => d.fileName).join(", ")+" before running."
                                    + (reason ? " "+String(reason) : "")),
                            });
                    }else{
                        self.perform(editor.document, true, doTrace);
                    }
                }
            }
        };
        // Pushed, not just registered: a second activate() in the same host
        // otherwise fails with "command already exists".
        subscriptions.push(vscode.commands.registerCommand("silq.run",getRunCommand(false)));
        subscriptions.push(vscode.commands.registerCommand("silq.trace",getRunCommand(true)));
        // type check all open documents, unless the caller is about to find out
        // whether the language server will take that over - checking here would
        // spawn a compiler per open file only to discard the results (and pop an
        // error per file when the binary cannot run).
        if(initialCheck) this.checkAll();
    }
    // Run the check the constructor deferred, once we know the server is not
    // going to do it.
    public checkAllNow(){
        this.checkAll();
    }
    private checkAll(changed?: vscode.TextDocument|undefined){
        if(changed && changed.languageId !== 'silq') return;
        let autoRun=this.disableAutoRun==0&&vscode.workspace.getConfiguration("silq").get<boolean>("autoRun");
        let historyEnabled=vscode.workspace.getConfiguration("silq").get<boolean>("historyChannel")||false;
        if(historyEnabled){
            if(this.historyChannel===undefined){
                this.historyChannel=vscode.window.createOutputChannel("Silq History");
            }
        }else if(this.historyChannel){
            this.historyChannel.clear();
            this.historyChannel.dispose();
            this.historyChannel=undefined;
        }
        vscode.workspace.textDocuments.forEach((textDocument: vscode.TextDocument)=>{
            if(changed && autoRun && textDocument.uri.toString() == changed.uri.toString()) return this.run(textDocument);
            else if(!this.serverOwnsDiagnostics() && shouldCheckDocument(textDocument)) return this.check(textDocument);
        }, this);
    }
    private check(textDocument: vscode.TextDocument){
        this.perform(textDocument, false, false);
    }
    private run(textDocument: vscode.TextDocument){
        this.perform(textDocument, true, false);
    }
    private trace(textDocument: vscode.TextDocument){
        this.perform(textDocument, true, true);
    }
    private log(msg: string){
        vscode.window.showInformationMessage(msg);
        console.log(msg);
    }
    private error(msg: string){
        vscode.window.showErrorMessage(msg);
        console.error(msg);
    }
    private getBinaryPath():string|undefined{
        return getSilqBinaryPath();
    }
    childProcess: cp.ChildProcess|undefined = undefined;
    // The spawn failure is reported to the channel rather than as a popup:
    // the caller already shows one when no process comes back, and ENOENT
    // arrives asynchronously, after that message.
    private trySpawn(command: string, args: string[], options: cp.SpawnOptions):cp.ChildProcess|undefined{
        return trySpawn(command, args, options, (err) => {
            outputChannel.appendLine(`silq could not be started: ${err.message}`);
            console.error(err);
        });
    }
    private tryParse(output: string): any[]|undefined{
        let parsed = parseErrorJson(output);
        if (parsed.extra) {
            outputChannel.appendLine("ERROR:");
            outputChannel.appendLine(parsed.extra);
            outputChannel.show(true);
        }
        return parsed.diagnostics;
    }
    private perform(textDocument: vscode.TextDocument, doRun: boolean, doTrace: boolean){
        if(textDocument.languageId !== 'silq') return;
        let executable = this.getBinaryPath();
        if(executable===undefined){
            this.error("Error: can't run silq. You may need to set silq.binaryPath.");
            return;
        }
        let args = ['--error-json', textDocument.fileName];
        if(doRun) args.push('--run');
        if(doTrace) args.push('--trace');
        let moreArgs=vscode.workspace.getConfiguration("silq").get<string>("commandLineOptions");
        parseCommandLineOptions(moreArgs).forEach((arg) => { args.push(arg); });
        let options = { cwd: path.dirname(textDocument.fileName) };
        if(doRun&&this.childProcess){
            this.childProcess.kill();
            this.log("Previous silq process killed.");
        }
        let childProcessOrUndef = this.trySpawn(executable, args, options);
        if(doRun){
            this.childProcess = childProcessOrUndef;
            outputChannel.clear();
            outputChannel.appendLine("running "+textDocument.fileName+"...");
            //outputChannel.show(true);
        }
        let diagnostics: vscode.Diagnostic[] = [];
        if(childProcessOrUndef){
            let childProcess=childProcessOrUndef;
            // spawn() only wires up pipes when stdio is configured for them;
            // the types reflect that, so handle the absence instead of asserting.
            let cpStdout = childProcess.stdout, cpStderr = childProcess.stderr;
            if(cpStdout === null || cpStderr === null){
                this.error("Error: silq process provided no stdio pipes.");
                childProcess.kill(); // otherwise it runs on with its output discarded
                if(doRun) this.childProcess=undefined;
                return;
            }
            // Both pipes, not just the one we read: an unhandled 'error' on
            // either is an uncaught exception in the extension host.
            let pipeError = (which: string) => (err: NodeJS.ErrnoException) =>
                outputChannel.appendLine(`silq ${which} stream error: ${err.message}`);
            guardStream(cpStdout, pipeError('stdout'));
            guardStream(cpStderr, pipeError('stderr'));
            let readStderr = collectText(cpStderr);
            let first = true;
            if(doRun){
                onText(cpStdout, (chunk) => {
                    if(first){
                        outputChannel.clear();
                        first=false;
                    }
                    outputChannel.append(chunk);
                    if(this.historyChannel){
                        this.historyChannel.append(chunk);
                    }
                    outputChannel.show(true);
                });
            }
            cpStderr.on('end', () => {
                let json=this.tryParse(readStderr());
                if(!json){
                    if(doRun){
                        this.childProcess=undefined;
                    }
                    return;
                }
                let serverOwns = this.serverOwnsDiagnostics();
                let sawAny = false; // silq reported something for this file, kept or not
                // Positions come from silq's byte offsets, never its columns: the
                // column is display width with tabs already expanded, so reading it
                // put runtime errors on the wrong character in any file with a tab
                // or a multi-byte character. Built once for the whole batch.
                let positions = new PositionMap(textDocument.getText());
                json.map((item:any):vscode.Diagnostic|null => {
                    let source = item.source as string;
                    let uri=vscode.Uri.file(source);
                    if(uri.toString()!==textDocument.uri.toString()) return null; // TODO: ok?
                    sawAny = true;
                    // The server publishes type errors; it never runs the program,
                    // so run_error is the one kind it cannot produce and we must.
                    if(serverOwns && item.severity !== "run_error") return null;
                    let range = rangeFrom(positions, item.start.byte, item.end.byte);
                    let message = item.message as string;
                    // Annotated, not cast: the annotation is what makes TypeScript
                    // check our severity constants against vscode's enum.
                    let severity: vscode.DiagnosticSeverity = severityFor(item.severity);
                    let diagnostic = new vscode.Diagnostic(range,message,severity);
                    diagnostic.relatedInformation = item.relatedInformation.map((ritem:any)=>{
                        let range = rangeFrom(positions, ritem.start.byte, ritem.end.byte);
                        let message = ritem.message as string;
                        return new vscode.DiagnosticRelatedInformation(new vscode.Location(textDocument.uri, range), message);
                    });
                    return diagnostic;
                }).forEach((diagnostic: vscode.Diagnostic|null) => {
                    if(diagnostic === null) return;
                    diagnostics.push(diagnostic);
                });
                if(doRun){
                    let handleStdoutEnd=()=>{
                        if(first){
                            outputChannel.clear();
                        }else{
                            outputChannel.appendLine("\n");
                        }
                        if(!sawAny){
                            if(!first){
                                outputChannel.appendLine("Result for "+textDocument.fileName);
                            }
                        }else{
                            outputChannel.appendLine("Errors in "+textDocument.fileName+" (see \"problems\" window)");
                        }
                        first=false;
                        this.diagnosticCollection.set(textDocument.uri, diagnostics);
                        this.childProcess=undefined;
                    };
                    if(cpStdout.readable) cpStdout.on('end',handleStdoutEnd);
                    else handleStdoutEnd();
                }else{
                    this.diagnosticCollection.set(textDocument.uri, diagnostics);
                }
            });
        }else{
            this.error("Error: can't run silq. You may need to set silq.binaryPath.");
            if(doRun) this.childProcess=undefined;
        }
    }
    public dispose(): void {
        this.diagnosticCollection.clear();
        this.diagnosticCollection.dispose();
    }
}
