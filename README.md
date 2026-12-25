<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org> -->
# Tersy for Visual Studio Code

Write, check, run, and debug [Tersy](https://tersy.org/) programs in VS Code. Get completions as you type, jump to definitions, and inspect local variables at breakpoints. The extension downloads the compiler on first use and caches it for offline work.

[Language guide](https://tersy.org/docs/) · [Examples](https://tersy.org/docs/examples.html) · [Compiler](https://github.com/tersy-org/tersy)

## Get started

1. In **Extensions**, search for `@id:Tersy.tersy` and select **Install**. Alternatively, download the VSIX from [GitHub Releases](https://github.com/tersy-org/vscode-extension/releases) and choose **Install from VSIX…**. Open a folder containing a Tersy program.
2. In a trusted workspace, save a Tersy file or start **Run File**. The first check, run, or debug session downloads the compiler. No separate Tersy installation is needed.
3. If you previously set **Tersy › Compiler Path**, clear it to enable automatic downloads.

### Compiler updates

The extension looks up the most recently published [compiler release or prerelease](https://github.com/tersy-org/tersy/releases) that contains checksums and a package for this platform. It downloads the package for Linux x86-64, macOS Apple Silicon, or Windows x86-64. The platform is determined by the extension host, including when you use a remote workspace.

The extension checks the archive against the workflow’s SHA256SUMS, extracts the native compiler with the system tar utility and checks a small program before switching versions. It checks for newer builds on use every 15 minutes. A previously verified compiler remains available offline. Run **Tersy: Update Compiler** to force a refresh.

If the public package is missing, the extension tries the tested-packages artifact from the latest successful manual native test run on main using an installed, signed-in GitHub CLI. If neither source is available, set `tersy.compilerPath` to an existing compiler or launcher. For example, use `./tersy` when working at the root of a built Linux compiler checkout. This overrides automatic downloads. Each element in `tersy.args` is one literal argument.

### First program

Save this program as `hello.ty`. Select the play button or press **Ctrl+F5** to run it. The Debug Console displays `Hello, Tersy`.

```tersy
fn main()
    fixed language = "Tersy"
    print("Hello, {language}")
end
```

## Editor tools

| Command or shortcut | Action |
| --- | --- |
| Tersy: Run File | Compile to a temporary directory, run the program and show output. |
| Tersy: Debug File · F5 | Start a source debugging session. |
| Tersy: Check File | Send the saved file to `tersy check` and show errors in Problems. |
| Tersy: Open Documentation | Open the language guide. |
| Ctrl+Space | Complete keywords, built-ins, library members, fields and visible names. |
| F12 | Jump to a declaration, including named public imports in the workspace. |
| Ctrl+Shift+O | Find functions, records and top-level bindings. |

Hover over a name for its declaration. Type `(` or `,` inside a call for parameter hints. Try snippets such as `main`, `fn`, `type`, `for`, `ife`, `handle` and `parallel`. IntelliSense uses the open document and direct imports. It infers common types locally and leaves full type checking to the compiler on save. Complex generic or dynamic expressions may have incomplete suggestions.

## Syntax highlighting and icons

Tersy applies the website’s light or dark syntax colors automatically. Additional colors distinguish types, namespaces, fields, parameters, operators, punctuation and escapes. Expressions inside strings use normal code highlighting. Your editor background, interface, other languages and file icon settings stay unchanged. High contrast modes use the editor’s own token colors.

The extension uses the Tersy logo. The Explorer and tabs can also display it for .ty files when your current icon theme supports language icons.

## Debugging

Set a breakpoint on the `print` line in the example and press **F5**. Inspect `language` in Locals or enter its name in the Debug Console. Use **F10** to step over, **F11** to step in, **Shift+F11** to step out, and **F5** to continue.

For a fixed entry point, add this configuration to the `configurations` array in `.vscode/launch.json`.

```json
{
  "name": "Debug Tersy",
  "type": "tersy",
  "request": "launch",
  "program": "${workspaceFolder}/hello.ty",
  "cwd": "${workspaceFolder}",
  "args": [],
  "stopOnEntry": true
}
```

The debugger compiles a temporary sibling of the saved entry file with pause points, then deletes the copy. The original source stays unchanged. The source directory must be writable. Linux and macOS use `mkfifo`. Debugging requires a trusted workspace and runs your program with normal file and network access. Stopping a session cannot undo program side effects.

- Debugging covers sequential statements in the entry file. Use **Run File** for parallel programs. Imported code runs normally without breakpoints.
- The debugger shows recognized scalar locals and parameters. Record and collection contents, arbitrary expression evaluation, and conditional breakpoints are unavailable. If a probe cannot compile with variable inspection enabled, the debugger retries without locals.
- Probes change timing and add overhead to loops. Stack frames are reconstructed from function entry and exit events. A call in a return expression can appear as a tail call. Use an ordinary build for profiling.
- Linux x86-64 is the tested debug host. Windows and macOS debug support is experimental.

## Development

Open the extension source folder and press F5 to launch an Extension Development Host. Run `npm test` with Node.js 22 or later. For Linux download tests set TERSY_NATIVE to a native Linux AMD64 compiler binary. Set `TERSY` to the absolute path of a compiler if it is outside PATH. Run `npm run package` with Python 3 to create the VSIX. Packaging requires no npm downloads.


## License

This extension is distributed under the [Apache License 2.0](https://github.com/tersy-org/vscode-extension/blob/main/LICENSE). The compiler is a separate download.
