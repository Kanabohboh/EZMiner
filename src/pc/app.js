// PC版の土台。ウィンドウ、トレイ、通知、スリープなど、PCならではの部分をまとめる。
// 採掘・手数料・安全の判断は core/ にあり、ここからは呼び出すだけ。

import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import { testMessage } from '../core/alerts.js';
import { CONSENT_VERSION, MinerController } from '../core/controller.js';
import { DEVELOPER } from '../core/developer.js';
import { POOLS } from '../core/pools.js';
import { openedAtLogin, setAutostart } from './autostart.js';
import { XmrigEngine } from './engine.js';
import { EngineInstaller } from './engine-install.js';
import { Market } from './market.js';
import { needsMini } from './mini-window.js';
import { detectLaptop, Sensors } from './sensors.js';
import { Store } from './store.js';

const SRC = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const APP_ID = 'app.ezminer.desktop'; // package.json の build.appId と同じにする
const UI_ORIGIN = 'app://ezminer';
const TICK_MS = 1000;
const PUSH_MS = 200;
const AUTO_RESUME_WAIT_MS = 30_000;
const MINI_SIZE = { width: 372, height: 96 };

/** 画面から開いてよいリンク。ここにないURLは開かない */
const LINKS = {
  xmrig: 'https://github.com/xmrig/xmrig',
  'hardware-monitor': 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor',
  coingecko: 'https://www.coingecko.com/',
  tax: 'https://www.nta.go.jp/',
};

const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
  "connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** overrides はテスト用。ふだんは何も渡さない */
export function startApp(overrides = {}) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);
  app.enableSandbox();
  // Windowsの通知に必要。インストーラーで入れる前（npm start）は、実行ファイルのパスを名乗る決まり
  app.setAppUserModelId(app.isPackaged ? APP_ID : process.execPath);
  app.whenReady().then(() => new DesktopApp(overrides).run());
}

class DesktopApp {
  constructor(overrides) {
    const dataDir = app.getPath('userData');
    const fetch = overrides.fetch ?? ((url, options) => net.fetch(url, options));
    this.developer = overrides.developer ?? DEVELOPER;
    this.store = new Store(dataDir);
    this.installer =
      overrides.createInstaller?.(dataDir) ?? new EngineInstaller({ dir: path.join(dataDir, 'engine'), fetch });
    this.engine = new XmrigEngine({
      runDir: path.join(dataDir, 'run'),
      guardPath: path.join(SRC, 'pc', 'guard.cjs').replace('app.asar', 'app.asar.unpacked'),
      nodePath: process.execPath,
      nodeEnv: { ELECTRON_RUN_AS_NODE: '1' },
    });
    this.sensors = new Sensors({
      powerMonitor: overrides.powerMonitor ?? powerMonitor,
      isAppFocused: () => BrowserWindow.getFocusedWindow() !== null,
      engineLoad: () => this.#engineLoad(),
      temperature: overrides.temperature,
    });
    this.market = new Market({
      dir: dataDir,
      fetch,
      onUpdate: () => {
        this.controller.checkAlert();
        this.#push();
      },
    });
    this.controller = new MinerController({
      engine: this.engine,
      sensors: this.sensors,
      market: this.market,
      store: this.store,
      developer: this.developer,
      device: { logicalCores: overrides.logicalCores ?? os.cpus().length, isLaptop: detectLaptop() },
      getEnginePath: () => this.installer.locate(),
      notify: (message) => this.#notify(message),
      measureSeconds: overrides.measureSeconds,
    });
    this.engineInstalled = false;
    this.download = { active: false, progress: 0, error: null };
    this.quitting = false;
    this.pushTimer = null;
    this.sleepBlocker = null;

    this.launchedAtLogin = openedAtLogin(app);
    // 「途中で終わった」印は1回だけ使う。古い印で、あとから勝手に再開しないように
    this.interruptedAt = this.store.state.interruptedAt;
    this.store.state.interruptedAt = null;
    this.controller.save();
    const { startup } = this.store.settings;
    this.resumeAt =
      this.launchedAtLogin && startup.openAtLogin && startup.resumeAfterRestart && this.interruptedAt
        ? Date.now() + AUTO_RESUME_WAIT_MS
        : null;
  }

  run() {
    this.#secureSession();
    protocol.handle('app', (request) => serveFile(request.url));
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    nativeTheme.themeSource = themeSource(this.store.settings.display.theme);

    this.#registerActions();
    this.controller.onChange(() => this.#onControllerChange());
    this.#createMainWindow();
    this.#updateTray();
    this.#refreshEngineInstalled();
    this.market.start();

    this.ticker = setInterval(() => this.#tick(), TICK_MS);

    // PCがスリープに入るときは止める。起きても勝手に再開しない
    powerMonitor.on('suspend', () => this.#stopFor('sleep'));
    powerMonitor.on('shutdown', () => this.#stopFor('shutdown'));
    app.on('second-instance', () => this.#showMain());
    app.on('activate', () => this.#showMain());
    app.on('window-all-closed', () => app.quit());
    app.on('before-quit', () => {
      this.quitting = true;
      this.#stopFor('app-closed');
      this.market.stop();
      this.sensors.watchTemperature(false);
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.quit());
  }

  // ---- 毎秒 ----

  #tick() {
    if (this.resumeAt && Date.now() >= this.resumeAt) {
      this.resumeAt = null;
      this.controller.start();
    }
    this.sensors.watchTemperature(this.controller.active);
    this.controller.tick();
  }

  #onControllerChange() {
    this.#updateSleepBlocker();
    this.#updateMini();
    this.#push();
  }

  #stopFor(reason) {
    this.resumeAt = null;
    this.controller.stop(reason);
  }

  /** 採掘エンジン自身のCPU使用率。準備中（計算の下ごしらえで一時的に重い）は「分からない」 */
  #engineLoad() {
    if (!this.engine.running) return 0;
    const { status } = this.engine;
    if (status.paused) return 0;
    if (!(status.hashrate10s > 0)) return null;
    return (100 * this.engine.threads) / os.cpus().length;
  }

  // ---- 画面への反映 ----

  #push() {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      const state = this.#state();
      for (const window of [this.mainWindow, this.miniWindow]) {
        if (window && !window.isDestroyed()) window.webContents.send('ez:state', state);
      }
      this.#updateTray();
    }, PUSH_MS);
  }

  #state() {
    const { state, settings } = this.store;
    return {
      ...this.controller.snapshot(),
      settings,
      engine: { installed: this.engineInstalled, info: this.installer.info(), download: { ...this.download } },
      app: {
        version: app.getVersion(),
        platform: process.platform,
        interruptedAt: this.interruptedAt,
        resumeAt: this.resumeAt,
        recovered: this.store.recovered,
        tutorial: state.tutorial,
        consent: state.consent?.version === CONSENT_VERSION ? state.consent : null,
        powerCheckedAt: state.powerCheckedAt,
        notificationsSupported: Notification.isSupported(),
        repositoryUrl: isHttps(this.developer.repositoryUrl) ? this.developer.repositoryUrl : null,
      },
    };
  }

  // ---- 画面からの操作 ----

  #registerActions() {
    const { controller, store } = this;
    const actions = {
      getState: () => this.#state(),

      start: async () => {
        this.resumeAt = null;
        this.interruptedAt = null;
        const result = await controller.start();
        await this.#refreshEngineInstalled();
        return result;
      },
      stop: () => {
        this.resumeAt = null;
        controller.stop('user');
      },
      resumeNow: () => controller.resumeNow(),
      measure: () => controller.startMeasure(),
      cancelAutoResume: () => {
        this.resumeAt = null;
        this.#push();
      },

      saveSettings: (patch) => this.#saveSettings(patch),
      acceptConsent: () => {
        store.state.consent = { version: CONSENT_VERSION, at: Date.now() };
        controller.save();
        this.#push();
      },
      finishTutorial: () => {
        store.state.tutorial = {
          doneAt: store.state.tutorial.doneAt ?? Date.now(),
          runs: store.state.tutorial.runs + 1,
        };
        controller.save();
        this.#push();
      },
      confirmPower: () => {
        store.state.powerCheckedAt = Date.now();
        controller.save();
        this.#push();
      },
      dismissInterrupted: () => {
        this.interruptedAt = null;
        this.#push();
      },

      installEngine: () => this.#installEngine(),
      cancelInstall: () => this.installer.cancel(),
      testNotification: () => this.#notify(testMessage()),
      refreshMarket: () => this.market.refresh(),
      priceHistory: (range) => this.market.history(range),

      feeLog: () => store.readFeeLog(),
      engineLog: () => this.engine.log.slice(),

      openLink: (name) => {
        const url = name === 'repository' ? this.developer.repositoryUrl : LINKS[name];
        if (isHttps(url)) return shell.openExternal(url);
        return undefined;
      },
      openPoolPage: () => {
        const { payout } = store.settings;
        const url = POOLS[payout.pool]?.page(payout.coin);
        if (!isHttps(url)) return { copied: false };
        if (payout.address) clipboard.writeText(payout.address);
        shell.openExternal(url);
        return { copied: Boolean(payout.address) };
      },
      openDataFolder: () => shell.openPath(store.dir),
      showMain: () => this.#showMain(),
    };

    ipcMain.handle('ez:action', (event, name, payload) => {
      if (!event.senderFrame?.url.startsWith(`${UI_ORIGIN}/`)) throw new Error('unknown sender');
      if (!Object.hasOwn(actions, name)) throw new Error('unknown action');
      return actions[name](payload);
    });
  }

  #saveSettings(patch) {
    const previous = this.store.settings;
    const next = this.store.updateSettings(patch);
    if (next.startup.openAtLogin !== previous.startup.openAtLogin) {
      try {
        setAutostart(app, next.startup.openAtLogin);
      } catch {
        this.store.updateSettings({ startup: { openAtLogin: previous.startup.openAtLogin } });
      }
    }
    nativeTheme.themeSource = themeSource(next.display.theme);
    this.#updateSleepBlocker();
    this.#updateTray();
    this.controller.onSettingsChanged(previous);
    this.#push();
    return this.store.settings;
  }

  async #installEngine() {
    if (this.download.active) return;
    this.download = { active: true, progress: 0, error: null };
    this.#push();
    try {
      await this.installer.install((progress) => {
        this.download.progress = progress;
        this.#push();
      });
      this.download = { active: false, progress: 1, error: null };
    } catch (error) {
      this.download = { active: false, progress: 0, error: error.installCode ?? 'network' };
    }
    await this.#refreshEngineInstalled();
  }

  async #refreshEngineInstalled() {
    this.engineInstalled = (await this.installer.locate()) !== null;
    this.#push();
  }

  // ---- ウィンドウ ----

  #createMainWindow() {
    const { workAreaSize } = screen.getPrimaryDisplay();
    const window = new BrowserWindow({
      width: Math.min(1080, workAreaSize.width),
      height: Math.min(800, workAreaSize.height),
      minWidth: 940,
      minHeight: 640,
      title: 'EZMiner',
      show: false,
      backgroundColor: backgroundColor(),
      icon: path.join(SRC, 'ui', 'img', 'icon.png'),
      webPreferences: webPreferences(),
    });
    this.mainWindow = window;
    window.once('ready-to-show', () => window.show());
    window.loadURL(`${UI_ORIGIN}/ui/index.html`);
    for (const event of ['minimize', 'restore', 'hide', 'show', 'focus', 'blur'])
      window.on(event, () => this.#updateMini());

    window.on('close', (event) => {
      if (this.quitting) return;
      if (this.store.settings.startup.keepInTray) {
        event.preventDefault();
        window.hide();
        return;
      }
      app.quit(); // ×で閉じたら、採掘も止めて終了する
    });
    window.on('session-end', () => this.#stopFor('shutdown')); // Windowsの再起動・シャットダウン
  }

  #showMain() {
    const window = this.mainWindow;
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  /** 採掘中にメイン画面が見えない（かもしれない）ときは、小さい画面を必ず出す */
  #updateMini() {
    const main = this.mainWindow;
    const { mode, pausedSince } = this.controller;
    const needed =
      !this.quitting &&
      main &&
      !main.isDestroyed() &&
      needsMini({
        mode,
        pausedFor: pausedSince === null ? 0 : Date.now() - pausedSince,
        hidden: main.isMinimized() || !main.isVisible(),
        focused: main.isFocused(),
      });
    if (!needed) {
      if (this.miniWindow && !this.miniWindow.isDestroyed()) this.miniWindow.destroy();
      this.miniWindow = null;
      return;
    }
    if (this.miniWindow) return;
    const { workArea } = screen.getPrimaryDisplay();
    const mini = new BrowserWindow({
      ...MINI_SIZE,
      x: workArea.x + workArea.width - MINI_SIZE.width - 16,
      y: workArea.y + workArea.height - MINI_SIZE.height - 16,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      title: 'EZMiner',
      backgroundColor: backgroundColor(),
      webPreferences: webPreferences(),
    });
    this.miniWindow = mini;
    // 別の仮想デスクトップに移っても見えるように（MacとLinux）。MacでDockがちらつく処理は飛ばす
    mini.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true });
    mini.once('ready-to-show', () => mini.showInactive());
    mini.loadURL(`${UI_ORIGIN}/ui/mini.html`);
    // 小さい画面だけを閉じて、隠れたまま掘り続けることはできない。閉じたらメイン画面を出す
    mini.on('close', (event) => {
      if (this.quitting) return;
      event.preventDefault();
      this.#showMain();
    });
  }

  // ---- トレイ・通知・スリープ ----

  #updateTray() {
    const wanted = this.store.settings.startup.keepInTray && !this.quitting;
    if (!wanted) {
      this.tray?.destroy();
      this.tray = null;
      return;
    }
    const { active, mode } = this.controller;
    const label = active ? (mode === 'paused' ? '休憩中' : mode === 'measuring' ? '測定中' : '採掘中') : '停止中';
    if (this.tray && this.trayLabel === label) return;
    this.trayLabel = label;
    const icon = nativeImage.createFromPath(path.join(SRC, 'ui', 'img', active ? 'tray-on.png' : 'tray-off.png'));
    try {
      if (this.tray) this.tray.setImage(icon);
      else {
        this.tray = new Tray(icon);
        this.tray.on('click', () => this.#showMain());
      }
    } catch {
      return; // トレイが使えない環境
    }
    this.tray.setToolTip(`EZMiner ${label}`);
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: `EZMiner ${label}`, enabled: false },
        { type: 'separator' },
        { label: '画面を開く', click: () => this.#showMain() },
        { label: 'とめる', enabled: active, click: () => this.#stopFor('user') },
        { type: 'separator' },
        { label: '終了する（採掘も止まる）', click: () => app.quit() },
      ]),
    );
  }

  #notify({ title, body }) {
    if (!Notification.isSupported()) return false;
    const notification = new Notification({ title, body, icon: path.join(SRC, 'ui', 'img', 'icon.png') });
    notification.on('click', () => this.#showMain());
    notification.show();
    return true;
  }

  #updateSleepBlocker() {
    const wanted = this.store.settings.startup.preventSleep && this.controller.active;
    if (wanted && this.sleepBlocker === null) {
      this.sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
    } else if (!wanted && this.sleepBlocker !== null) {
      powerSaveBlocker.stop(this.sleepBlocker);
      this.sleepBlocker = null;
    }
  }

  #secureSession() {
    // 使わない機能が、知らないうちに外（Googleの辞書サーバー）へつながないように切っておく。
    // 言語を空にしておかないと、起動の直後に英語の辞書を取りにいくことがある
    session.defaultSession.setSpellCheckerLanguages([]);
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    app.on('web-contents-created', (_event, contents) => {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', (event) => event.preventDefault());
      contents.on('will-attach-webview', (event) => event.preventDefault());
    });
  }
}

function webPreferences() {
  return {
    preload: path.join(SRC, 'pc', 'preload.cjs'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    spellcheck: false,
  };
}

/** 画面のファイルを返す。ui/ と core/ 以外は見せない */
async function serveFile(requestUrl) {
  const { host, pathname } = new URL(requestUrl);
  const file = path.normalize(path.join(SRC, decodeURIComponent(pathname)));
  const allowed = ['ui', 'core'].some((dir) => file.startsWith(path.join(SRC, dir) + path.sep));
  if (host !== 'ezminer' || !allowed) return new Response('not found', { status: 404 });
  try {
    const contents = await fs.promises.readFile(file);
    return new Response(contents, {
      headers: {
        'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'Content-Security-Policy': CONTENT_SECURITY_POLICY,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

function themeSource(theme) {
  return { dark: 'dark', light: 'light', auto: 'system' }[theme];
}

/** 画面が描かれる前に一瞬見える色。styles.css の --bg と同じ */
function backgroundColor() {
  return nativeTheme.shouldUseDarkColors ? '#0a1520' : '#d5dee6';
}

function isHttps(url) {
  return typeof url === 'string' && url.startsWith('https://');
}
