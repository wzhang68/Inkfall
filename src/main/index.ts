import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, nativeTheme, protocol, session } from 'electron'
import { setLanguage, t } from '@shared/i18n'
import { ASSET_SCHEME, type AppCommand } from '@shared/types'
import { AccessControl } from './access'
import { serveAsset } from './asset'
import { registerIpc } from './ipc'
import { isDirectory, pathsFromArgv } from './launch'
import { installMenu } from './menu'
import { adoptOldData, isFromBeforeLanguages } from './migrate'
import { RecentFiles } from './recent'
import { initialSettings, JsonStore, pathList, validateSettings, validateStoredSession } from './store'
import { MainWindow } from './window'

app.setName('Inkfall')
// Same id as the installer's shortcut, so that Windows groups windows under the pinned icon.
if (process.platform === 'win32') app.setAppUserModelId('io.github.wzhang68.inkfall')
let isOldUser = false
if (process.env.MDV_USER_DATA) {
  mkdirSync(process.env.MDV_USER_DATA, { recursive: true })
  app.setPath('userData', process.env.MDV_USER_DATA)
} else {
  isOldUser = adoptOldData(join(app.getPath('appData'), 'MD Viewer'), app.getPath('userData'))
}
isOldUser ||= isFromBeforeLanguages(app.getPath('userData'))

if (app.requestSingleInstanceLock()) run()
else app.quit()

function run(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ASSET_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
    }
  ])

  const dataFile = (name: string): string => join(app.getPath('userData'), name)
  const appPath = app.isPackaged ? null : app.getAppPath()
  const access = new AccessControl()
  const window: MainWindow = new MainWindow({
    flush: () => ipc?.flush() ?? Promise.resolve(),
    rendererGone: () => ipc?.reset(),
    focused: () => ipc?.refresh()
  })
  let ipc: ReturnType<typeof registerIpc> | null = null

  async function openPath(path: string): Promise<void> {
    const directory = isDirectory(path)
    await (directory ? access.grantFolder(path) : access.grantFile(path))
    window.sendWhenReady('open-path', { path, isDirectory: directory })
  }

  async function openPaths(paths: string[]): Promise<void> {
    for (const path of paths) await openPath(path)
  }

  function command(cmd: AppCommand): void {
    // Without a window only commands that lead somewhere are worth opening one for.
    const opensWindow: AppCommand[] = ['file.new', 'file.open', 'file.openFolder', 'nav.quickOpen', 'app.settings']
    if (window.browserWindow || opensWindow.includes(cmd)) window.sendWhenReady('command', cmd)
  }

  let recentPaths: string[] = []
  function translate(): void {
    installMenu(recentPaths, { command, openRecent: (path) => void openPath(path), clearRecent: () => recent.clear() })
    app.setAboutPanelOptions({ applicationName: t('app.name'), applicationVersion: app.getVersion() })
  }
  const recent = new RecentFiles(new JsonStore(dataFile('recent.json'), pathList), (paths) => {
    recentPaths = paths
    translate()
  })

  // Finder sends open-file before ready when it launches the app, so this is attached right away.
  app.on('open-file', (event, path) => {
    event.preventDefault()
    void openPath(path)
  })
  app.on('second-instance', (_event, argv, workingDirectory) => {
    void openPaths(pathsFromArgv(argv, workingDirectory, appPath))
    window.show()
  })
  app.on('activate', () => window.show())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  void app.whenReady().then(async () => {
    const { defaultSession } = session
    defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'clipboard-sanitized-write')
    })
    defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write')
    protocol.handle(ASSET_SCHEME, serveAsset)

    let isFirstStart = false
    const settingsStore = new JsonStore(dataFile('settings.json'), (raw) => {
      isFirstStart = raw === undefined
      // Settings without a language are from before there was a choice.
      return validateSettings(raw, initialSettings(isOldUser || !isFirstStart, app.getPreferredSystemLanguages()))
    })
    const settings = await settingsStore.load()
    // The language picked now stays, even if that of the system changes.
    if (isFirstStart) settingsStore.save(settings).catch((error) => console.error('Cannot save settings', error))
    setLanguage(settings.language)
    const [openable] = await Promise.all([recent.load(), window.load()])
    nativeTheme.themeSource = settings.theme
    for (const path of openable) await access.grantFile(path)

    ipc = registerIpc({
      window,
      access,
      recent,
      settingsStore,
      settings,
      translate,
      sessionStore: new JsonStore(dataFile('session.json'), validateStoredSession)
    })
    await openPaths(pathsFromArgv(process.argv, process.cwd(), appPath))
    window.start()
  })
}
