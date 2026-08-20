# Changelog

## 0.1.1

- Separates Foundry Local CLI and Foundry Toolkit models into distinct provider groups.
- Removes the deprecated language model provider `managementCommand` contribution.
- Adds stable and prerelease packaging commands.
- Expands Git and VSIX package ignore rules for generated artifacts.

## 0.1.0

First release.

- Registers downloaded Foundry Local models as a `vscode.lm` chat provider, so they
  appear in the chat model picker.
- Auto-discovers the daemon's dynamic port via the `foundry` CLI, falling back to the
  AI Toolkit's port 5272 on both `127.0.0.1` and `localhost`.
- Streams responses, and forwards tool definitions for models that report tool support.
- Loads a model on demand when the daemon has it unloaded, and retries the request once.
- **Foundry Local: Manage Models** command for browsing and downloading the catalog.
- Windows, macOS and Linux. On Windows the CLI is resolved as `foundry.exe` before the
  `.cmd`/`.bat` shims, which need a shell to spawn.
