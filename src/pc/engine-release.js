// EZMinerが使う採掘エンジン(XMRig)の版と、配布ファイルの指紋(SHA-256)。
// 公式のリリースページで配られているファイルだけを使い、指紋が1文字でも違えば使わない。
// 指紋は、公式の署名つきSHA256SUMSと照合してある。
//
// 版を上げるときの手順は docs/RELEASE.md を参照。

export const ENGINE = {
  name: 'XMRig',
  version: '6.27.0',
  license: 'GPL-3.0',
  homepage: 'https://github.com/xmrig/xmrig',
  baseUrl: 'https://github.com/xmrig/xmrig/releases/download/v6.27.0/',
};

const ASSETS = {
  'win32-x64': {
    file: 'xmrig-6.27.0-windows-x64.zip',
    size: 2836833,
    sha256: '9511d0a00da3e7474e81bd7fb12ad58a8c95853cbd51fdc198fd2a05b6b74f34',
    exe: 'xmrig.exe',
    exeSha256: 'b4cb89df0aaa03aea57a4d91359c6a2ce6034b9ecc0c8d36f381e79d9b2b435c',
  },
  'win32-arm64': {
    file: 'xmrig-6.27.0-windows-arm64.zip',
    size: 2900194,
    sha256: '6eca8ec53e0fb1df591ab7c84b4ec6f34ffaad6d4115b40f04c3adf132b9cd54',
    exe: 'xmrig.exe',
    exeSha256: '2e5ac25104fcc94e861da9e854f7eddeddc18edc302e99fb53d60dc89442f28e',
  },
  'darwin-arm64': {
    file: 'xmrig-6.27.0-macos-arm64.tar.gz',
    size: 2749948,
    sha256: '6afd4500344fbf1c69040223ebd084a2c35f72e4a9ce62a640bb8a56d07b8425',
    exe: 'xmrig',
    exeSha256: '241975a4f46bc6d4b7cf66c646142fcf5774eab0bb1a90f541cccc09d0bbc0ba',
  },
  'darwin-x64': {
    file: 'xmrig-6.27.0-macos-x64.tar.gz',
    size: 3246948,
    sha256: 'fc1bc58d9dbf45132e074c4be5d6ed6ddc4e2db640fa3641778961b3c660cfe7',
    exe: 'xmrig',
    exeSha256: 'e6b11ba9880b65746e308a3d5e55e22a6b05859be04de5794c4539ea62e54ee2',
  },
  'linux-x64': {
    file: 'xmrig-6.27.0-linux-static-x64.tar.gz',
    size: 3931027,
    sha256: '1357440946eff0ee02042473c2da96b0543f88ba4e45d9abde62ec7eb428ccdb',
    exe: 'xmrig',
    exeSha256: 'd4eeeea12d4c0f2e9e5c1e5421c7993f2627af00521465c9ad942457e519888c',
  },
};

/** このPC向けの配布ファイル。公式の配布がない組み合わせなら null */
export function engineAsset(platform = process.platform, arch = process.arch) {
  return ASSETS[`${platform}-${arch}`] ?? null;
}

export const ALL_ASSETS = ASSETS;
