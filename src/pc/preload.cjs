// 画面（ui/）から使える操作の一覧。
// 画面側はここに書いてあることしかできない。ファイルやネットワークには直接触れない。

const { contextBridge, ipcRenderer } = require('electron');

const call = (action) => (payload) => ipcRenderer.invoke('ez:action', action, payload);

contextBridge.exposeInMainWorld('ez', {
  getState: call('getState'),
  onState: (listener) => {
    ipcRenderer.on('ez:state', (_event, state) => listener(state));
  },

  start: call('start'),
  stop: call('stop'),
  resumeNow: call('resumeNow'),
  measure: call('measure'),
  cancelAutoResume: call('cancelAutoResume'),

  saveSettings: call('saveSettings'),
  acceptConsent: call('acceptConsent'),
  finishTutorial: call('finishTutorial'),
  confirmPower: call('confirmPower'),
  dismissInterrupted: call('dismissInterrupted'),

  installEngine: call('installEngine'),
  cancelInstall: call('cancelInstall'),
  testNotification: call('testNotification'),
  refreshMarket: call('refreshMarket'),
  priceHistory: call('priceHistory'),

  feeLog: call('feeLog'),
  engineLog: call('engineLog'),

  openLink: call('openLink'),
  openPoolPage: call('openPoolPage'),
  openDataFolder: call('openDataFolder'),
  showMain: call('showMain'),
});
