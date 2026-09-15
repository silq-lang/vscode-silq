# Change Log

All notable changes to the "vscode-silq" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.1.0]

- Type checking now uses the silq language server (`silq --lsp`), so errors are reported as you type
  instead of only on open and save.
- Falls back to the previous open/save checking when the `silq` binary does not support `--lsp`.
- New setting `silq.useLanguageServer` to turn the language server off.
- Requires VS Code 1.82 or newer.

## [Unreleased]

- Initial release
