# 落墨 Inkfall

[English](README.md) | **简体中文**

macOS 和 Windows 上的 Markdown 阅读和编辑器。能写、能画，macOS 上还能说。

界面支持 English、中文、日本語、한국어 和 Español，在“设置 → 语言”里切换，立即生效。

## 功能

- **边写边看**：编辑、分栏、阅读三种模式，支持表格、任务列表、脚注、代码高亮、数学公式和 Mermaid 图表
- **画图转 Mermaid**：手绘或拖出图形和箭头，自动转成 Mermaid 流程图插入文档，之后还能继续编辑
- **语音输入**（仅 macOS）：使用苹果自带的语音识别，自动去掉口头语并整理成 Markdown
- **字数统计**：字数统计面板和字数目标
- **文件管理**：多标签页、文件夹侧边栏、快速打开、全文搜索，重新打开时恢复上次的标签和未保存内容
- **导出**：PDF、HTML，或复制为富文本
- **专注写作**：专注模式、打字机模式、深色主题

## 截图

每张图依次是英文、日文、韩文和西班牙文界面。

**编辑、实时预览和字数统计**

![四种语言的编辑界面，带查找栏、实时预览和字数统计](docs/images/editor.png)

**画图工具**

![四种语言的画图工具，带流程图、预览和 Mermaid 代码](docs/images/drawing.png)

**设置**

![四种语言的设置窗口](docs/images/settings.png)

## 下载

到 [Releases](https://github.com/wzhang68/Inkfall/releases/latest) 下载安装包：

| 系统 | 要求 | 文件 |
| --- | --- | --- |
| macOS | 13 或更高版本，Apple 芯片 | `Inkfall-*-mac-arm64.dmg` |
| Windows | 64 位（尚未在真机上测试） | `Inkfall-*-windows-x64-setup.exe` |

### 第一次打开

安装包没有开发者签名，第一次打开会被系统拦住。安装新版本后可能需要再做一次。

**macOS** 会提示 Apple 无法验证“Inkfall”是否包含恶意软件（*Apple could not verify “Inkfall” is free of malware…*）。凡是从网上下载、没有经过苹果公证的软件都会这样提示，并不是检测到了病毒。

1. 把 Inkfall 拖进“应用程序”，然后双击打开。出现提示时点“完成”，不要点“移到废纸篓”。
2. 打开“系统设置 → 隐私与安全性”，往下滚到“安全性”。
3. 在 Inkfall 被阻止的那条说明旁边，点“仍要打开”。
4. 输入密码或用触控 ID 确认，如果再次询问，再点一次“仍要打开”。

如果没看到这个按钮，再双击一次 Inkfall，然后马上回来看；按钮只在尝试打开后的一段时间内显示。

也可以不做上面的步骤，在“终端”里去掉下载标记。请只对从本项目 [Releases](https://github.com/wzhang68/Inkfall/releases) 页面下载的 App 这样做：

```sh
xattr -dr com.apple.quarantine /Applications/Inkfall.app
```

**Windows**：出现 SmartScreen 提示时，点“更多信息”，再点“仍要运行”。

## 架构

```mermaid
flowchart TB
  subgraph renderer["界面（渲染进程，React）"]
    app["app<br/>标签、保存、会话"]
    editor["editor<br/>CodeMirror 6"]
    preview["preview<br/>markdown-it、KaTeX、Mermaid"]
    diagram["diagram<br/>画图转 Mermaid"]
    app --> editor
    app --> preview
    app --> diagram
  end
  preload["preload<br/>安全接口"]
  subgraph main["主进程（Electron）"]
    ipc["ipc<br/>请求处理和权限检查"]
    files["文件读写和监听"]
    exporter["导出 PDF、HTML"]
    voice["语音控制"]
    ipc --> files
    ipc --> exporter
    ipc --> voice
  end
  disk[("本地文件")]
  speech["Swift 语音程序<br/>仅 macOS"]
  app <--> preload
  preload <--> ipc
  files <--> disk
  exporter --> disk
  voice <--> speech
```

界面不能直接访问文件，所有读写都经过 preload 交给主进程检查和执行。

| 目录 | 内容 |
| --- | --- |
| `src/shared` | 主进程和界面之间的接口；`i18n` 里是界面文字，每种语言一个文件 |
| `src/main` | 文件、权限、监听、菜单、导出、语音进程 |
| `src/preload` | 向界面开放的接口 |
| `src/renderer/app` | 界面；`controller.ts` 负责标签、保存、冲突和会话恢复 |
| `src/renderer/editor`、`src/renderer/preview` | 编辑器和预览，互不依赖 |
| `src/renderer/diagram` | 画图工具；`recognize.ts` 识别手绘，`mermaidText.ts` 负责和 Mermaid 互转 |
| `native` | 苹果语音识别的 Swift 程序 |

## 开发

```sh
npm install && npx install-electron
npm run build:native   # 编译语音程序（需要 macOS 和 Xcode 命令行工具）
npm run dev
npm run check          # 类型检查、单元测试、端到端测试
npm run dist           # 打包 macOS 安装包
npm run dist:win       # 打包 Windows 安装包，可在 macOS 上执行
```

macOS 版只有本地（ad-hoc）签名，没有公证。每次重新打包后，系统可能会再次询问麦克风和语音识别权限。
