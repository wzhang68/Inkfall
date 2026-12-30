# Inkfall 落墨

**English** | [简体中文](README.zh-CN.md)

A Markdown viewer and editor for macOS and Windows. Write it, draw it or, on macOS, say it.

The interface is available in English, 中文, 日本語, 한국어 and Español. Choose one under Settings → Language; it applies at once.

## Features

- **Live preview**: edit, split and reading modes, with tables, task lists, footnotes, syntax highlighting, math and Mermaid diagrams
- **Drawing to Mermaid**: sketch or drag shapes and arrows, insert them as a Mermaid flowchart, and edit the drawing again later
- **Voice input** (macOS only): uses Apple's built-in speech recognition, removes filler words and tidies the result into Markdown
- **Word count**: a statistics panel and a word goal
- **Files**: tabs, folder sidebar, quick open and folder search; tabs and unsaved text come back when you reopen the app
- **Export**: PDF, HTML, or copy as rich text
- **Focused writing**: focus mode, typewriter mode and a dark theme

## Screenshots

Each picture shows the app in English, Japanese, Korean and Spanish.

**Editor, live preview and word count**

![Editor with search panel, live preview and word count in four languages](docs/images/editor.png)

**Drawing tool**

![Drawing tool with a flowchart, its preview and its Mermaid code in four languages](docs/images/drawing.png)

**Settings**

![Settings dialog in four languages](docs/images/settings.png)

## Download

Get the installer from [Releases](https://github.com/wzhang68/Inkfall/releases/latest):

| System | Requirements | File |
| --- | --- | --- |
| macOS | 13 or later, Apple silicon | `Inkfall-*-mac-arm64.dmg` |
| Windows | 64-bit (not yet tested on a real PC) | `Inkfall-*-windows-x64-setup.exe` |

### First launch

The installers are not signed with a developer certificate, so the system blocks the first launch. You may have to repeat these steps after installing a new version.

**macOS** says: *Apple could not verify “Inkfall” is free of malware that may harm your Mac or compromise your privacy.* This appears for every downloaded app that Apple has not notarized; it does not mean that malware was found.

1. Drag Inkfall into Applications and double-click it. When the message appears, click **Done**, not **Move to Trash**.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**.
3. Next to the note that Inkfall was blocked, click **Open Anyway**.
4. Confirm with your password or Touch ID, and click **Open Anyway** again if asked.

If the button is missing, double-click Inkfall once more and look again right away; it is only shown for a while after an attempt.

Instead of these steps, you can remove the download mark in Terminal. Do this only for a copy that you got from the [Releases](https://github.com/wzhang68/Inkfall/releases) page of this project:

```sh
xattr -dr com.apple.quarantine /Applications/Inkfall.app
```

**Windows**: when SmartScreen appears, click **More info**, then **Run anyway**.

## Architecture

```mermaid
flowchart TB
  subgraph renderer["Interface (renderer process, React)"]
    app["app<br/>tabs, saving, session"]
    editor["editor<br/>CodeMirror 6"]
    preview["preview<br/>markdown-it, KaTeX, Mermaid"]
    diagram["diagram<br/>drawing to Mermaid"]
    app --> editor
    app --> preview
    app --> diagram
  end
  preload["preload<br/>safe API"]
  subgraph main["Main process (Electron)"]
    ipc["ipc<br/>requests and access checks"]
    files["file access and watching"]
    exporter["PDF and HTML export"]
    voice["voice control"]
    ipc --> files
    ipc --> exporter
    ipc --> voice
  end
  disk[("Local files")]
  speech["Swift speech helper<br/>macOS only"]
  app <--> preload
  preload <--> ipc
  files <--> disk
  exporter --> disk
  voice <--> speech
```

The interface cannot touch files directly. Every read and write goes through preload to the main process, which checks and performs it.

| Folder | Contents |
| --- | --- |
| `src/shared` | The contract between the main process and the interface; `i18n` holds the texts, one file per language |
| `src/main` | Files, access control, watching, menus, export, speech process |
| `src/preload` | The API exposed to the interface |
| `src/renderer/app` | The interface; `controller.ts` handles tabs, saving, conflicts and session restore |
| `src/renderer/editor`, `src/renderer/preview` | Editor and preview, independent of each other |
| `src/renderer/diagram` | Drawing tool; `recognize.ts` recognises sketches, `mermaidText.ts` converts to and from Mermaid |
| `native` | Swift helper for Apple's speech recognition |

## Development

```sh
npm install && npx install-electron
npm run build:native   # build the speech helper (needs macOS and the Xcode command line tools)
npm run dev
npm run check          # type check, unit tests, end-to-end tests
npm run dist           # build the macOS installer
npm run dist:win       # build the Windows installer; works on macOS
```

The macOS app is only signed locally (ad hoc) and is not notarized. After each rebuild macOS may ask for microphone and speech recognition permission again.
