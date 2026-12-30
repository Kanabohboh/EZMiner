// 「PCにログインしたらEZMinerを開く」の登録と解除。初期状態では何も登録しない。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const AT_LOGIN_FLAG = '--at-login';

export function setAutostart(app, enabled) {
  if (process.platform === 'linux') {
    const file = linuxEntryPath();
    if (!enabled) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, linuxEntry(command(app)));
    return;
  }
  const { path: exe, args } = command(app);
  app.setLoginItemSettings({ openAtLogin: enabled, path: exe, args });
}

/** ログイン時の自動起動で開かれたか */
export function openedAtLogin(app, argv = process.argv) {
  if (argv.includes(AT_LOGIN_FLAG)) return true;
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true;
}

function command(app) {
  const args = app.isPackaged ? [AT_LOGIN_FLAG] : [app.getAppPath(), AT_LOGIN_FLAG];
  return { path: process.env.APPIMAGE || process.execPath, args };
}

function linuxEntryPath() {
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(config, 'autostart', 'ezminer.desktop');
}

export function linuxEntry({ path: exe, args }) {
  const quote = (part) => `"${part.replace(/(["\\`$])/g, '\\$1')}"`;
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=EZMiner',
    `Exec=${[exe, ...args].map(quote).join(' ')}`,
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}
