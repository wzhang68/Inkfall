# MD Viewer

macOS 上的 Markdown 阅读和编辑器。Electron + TypeScript + React，编辑器用 CodeMirror 6，预览用 markdown-it。

## 开发

```sh
npm install && npx install-electron
npm run build:native   # 编译语音识别辅助程序（需要 Xcode 命令行工具）
npm run dev
npm run check          # 类型检查、单元测试、真实应用的端到端测试
npm run dist           # 生成 dist/*.dmg
```

## 结构

- `src/shared/types.ts`：主进程和界面之间的全部接口
- `src/main`：文件读写、权限、监听、菜单、导出、语音进程
- `src/renderer/editor`、`src/renderer/preview`：编辑器和预览，互不依赖
- `npm run dist:win`：打包 Windows 安装包（x64，可在 macOS 上执行）；Windows 版没有语音输入
- `src/renderer/diagram`：画图工具；`mermaidText.ts` 负责图形和 Mermaid 流程图互转，`recognize.ts` 识别手绘
- `src/renderer/app`：界面；`controller.ts` 是标签、保存、冲突和会话恢复的逻辑
- `native/dictation.swift`：苹果语音识别；`src/renderer/app/polish.ts` 负责整理口语

## 说明

- 应用只做了本地（ad-hoc）签名，没有公证。拷到别的 Mac 上会被 Gatekeeper 拦截。
- 每次重新打包后签名会变，macOS 可能会再次询问麦克风和语音识别权限。
