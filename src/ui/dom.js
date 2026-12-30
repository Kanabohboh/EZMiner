// 画面の部品を作るための、小さな道具。

/** h('p', { class: 'note' }, '文章') のように使う。文字は必ず文字として入る（HTMLとして解釈しない） */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2).toLowerCase(), value);
    else if (name === 'class') node.className = value;
    else if (name in node && typeof value !== 'string') node[name] = value;
    else node.setAttribute(name, value === true ? '' : value);
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

/** SVGの部品。draw('path', { class: 'line', d: 'M0 0L9 9' }) のように使う */
export function draw(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

export function svg(viewBox, className, ...children) {
  return draw('svg', { viewBox, class: className, 'aria-hidden': 'true' }, ...children);
}

/** 題名の帯がついた枠。画面はこれを並べて作る。tools は帯の右はしに置く部品 */
export function panel(title, { className = '', note = null, tools = null, ...props } = {}, ...body) {
  return h(
    'section',
    { class: `panel ${className}`, 'aria-label': title, ...props },
    h('header', { class: 'panel-head' }, h('h2', { tabindex: '-1' }, title), note, tools),
    h('div', { class: 'panel-body' }, body),
  );
}

/** いくつかから1つを選ぶボタンの並び。choices は [値, 文字] の並び */
export function segments(label, choices, onPick) {
  const buttons = choices.map(([value, words]) =>
    h('button', { type: 'button', class: 'segment', onClick: () => onPick(value) }, words),
  );
  return {
    el: h('div', { class: 'segments', role: 'group', 'aria-label': label }, buttons),
    set: (value) =>
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(choices[i][0] === value))),
  };
}

/**
 * 数字が動いたら、上がったか下がったかの色で一瞬だけ光らせる。
 * 前に光ったときからの動きが least より小さいあいだは見送る（細かいゆれで光り続けるのを防ぐ）。
 */
export function flash(node, value, least = 0) {
  const before = node.dataset.value === undefined ? null : Number(node.dataset.value);
  if (before === value) return;
  if (before !== null && Math.abs(value - before) < least) return;
  node.dataset.value = String(value);
  if (before === null || document.documentElement.dataset.motion !== 'on') return;
  node.classList.remove('flash-up', 'flash-down');
  void node.offsetWidth; // 続けて動いたときも、毎回光らせる
  node.classList.add(value > before ? 'flash-up' : 'flash-down');
}

/** 変わったときだけ書き換える（毎秒の更新で、選択や読み上げのじゃまをしない） */
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function show(node, visible) {
  if (node.hidden === visible) node.hidden = !visible;
}

export function toggle(node, className, on) {
  node.classList.toggle(className, Boolean(on));
}

/** 学ぶ・チュートリアルの文章。[[言葉|説明]] を「言葉（説明）」にする */
export function speech(text) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(/\[\[([^|\]]+)\|([^\]]+)\]\]/g)) {
    parts.push(text.slice(last, match.index));
    parts.push(h('dfn', {}, match[1]), h('span', { class: 'term-note' }, `（${match[2]}）`));
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}
