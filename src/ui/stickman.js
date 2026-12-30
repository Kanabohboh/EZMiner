// 棒人間。関節の位置を毎コマ計算して、SVGの線として描く。
// 演出なので、状態の意味は必ず画面の文字でも伝える（ここだけで伝えない）。

const SVG_NS = 'http://www.w3.org/2000/svg';
const GROUND = 128;
const FRAME_MS = 1000 / 30;

const TORSO = 27;
const HEAD = 8.5;
const ARM = 12.5;
const LEG = 15.5;

// 宝石と石ころの置き場所。下に5つ、上に4つの小さな山になる
const TREASURE_SCALE = 1.2;
const PILE = [...[12, 28, 44, 60, 76].map((x) => ({ x, up: 0 })), ...[20, 36, 52, 68].map((x) => ({ x, up: 11 }))];

// 姿勢: stand dig tired rest hot measure peek wave talk point

export class Stickman {
  /**
   * svg     描き込む <svg>（viewBoxは 0 0 240 150 を想定）
   * scene   true なら岩と宝石も描く
   */
  constructor(svg, { scene = true, x = 92 } = {}) {
    this.svg = svg;
    this.scene = scene;
    this.x = x;
    this.pose = 'stand';
    this.helmet = 'worker';
    this.time = 0;
    this.phase = 0;
    this.particles = [];
    this.treasures = [];
    this.shake = 0;
    this.moving = true;
    this.#build();
    this.#draw(0);
  }

  setPose(pose) {
    if (this.pose === pose) return;
    this.pose = pose;
    this.phase = 0;
    this.#draw(0);
  }

  /** 'worker' ふだん / 'developer' 開発者のぶんを掘っている */
  setHelmet(kind) {
    if (this.helmet === kind) return;
    this.helmet = kind;
    this.parts.helmet.setAttribute('class', `sm-helmet sm-helmet-${kind}`);
  }

  /** 計算が1つ届いた。黒字なら宝石、赤字なら石ころ */
  find(kind) {
    if (this.treasures.length >= PILE.length) this.treasures.shift().node.remove();
    const node = make('path', {
      class: kind === 'gem' ? 'sm-gem' : 'sm-stone',
      d:
        kind === 'gem'
          ? 'M-7 -3 L-3.5 -7 H3.5 L7 -3 L0 7 Z M-7 -3 H7 M-3 -3 L0 7 L3 -3 L0 -7 Z'
          : 'M-6 2 L-4 -4 L2 -5 L6 -1 L5 4 L-3 5 Z',
    });
    node.setAttribute('transform', 'translate(176 104)');
    this.parts.treasures.append(node);
    const slot = PILE.findIndex((_, i) => !this.treasures.some((item) => item.slot === i));
    this.treasures.push({
      node,
      slot,
      x: 176,
      y: 104,
      vx: -1.1 - Math.random() * 1.5,
      vy: -3.4 - Math.random(),
      landed: !this.moving,
    });
    if (!this.moving) this.#draw(0);
  }

  clearTreasures() {
    for (const { node } of this.treasures) node.remove();
    this.treasures = [];
  }

  /** 動きを止める（「動きを減らす」設定のとき）。姿勢だけは状態に合わせて変わる */
  setMoving(moving) {
    this.moving = moving;
    if (moving) this.start();
    else {
      this.stop();
      this.#draw(0);
    }
  }

  start() {
    if (this.frame || !this.moving) return;
    let last = performance.now();
    const loop = (now) => {
      this.frame = requestAnimationFrame(loop);
      if (now - last < FRAME_MS) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.time += dt;
      this.#draw(dt);
    };
    this.frame = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  // ---- 部品 ----

  #build() {
    const line = (name) => {
      const node = make('path', { class: 'sm-line' });
      this.parts[name] = node;
      return node;
    };
    this.parts = {};
    const back = make('g');
    const figure = make('g');
    this.parts.figure = figure;
    if (this.scene) {
      this.parts.rock = make('g', { class: 'sm-rock' });
      this.parts.rock.append(
        make('path', { d: `M170 ${GROUND} L174 106 L187 92 L206 88 L222 100 L229 ${GROUND} Z` }),
        make('path', { d: 'M187 92 L192 106 L183 117 M206 88 L204 102 L214 112', class: 'sm-crack' }),
      );
      this.parts.ground = make('path', { class: 'sm-ground', d: `M6 ${GROUND} H234` });
      back.append(this.parts.ground, this.parts.rock);
    }
    this.parts.treasures = make('g');
    this.parts.dust = make('g');

    this.parts.head = make('circle', { class: 'sm-head', r: HEAD });
    this.parts.face = make('path', { class: 'sm-face' });
    this.parts.helmet = make('path', { class: 'sm-helmet sm-helmet-worker' });
    this.parts.pick = make('g', { class: 'sm-pick' });
    this.parts.pick.append(
      make('path', { class: 'sm-line', d: 'M-9 0 H27' }),
      make('path', { class: 'sm-pick-head', d: 'M21 -14 Q31 0 21 14 Q25.5 0 21 -14 Z' }),
    );
    this.parts.prop = make('g', { class: 'sm-prop' });
    this.parts.watch = make('g', { class: 'sm-watch' });
    this.parts.watchHand = make('path', { class: 'sm-line sm-thin' });
    this.parts.watch.append(
      make('circle', { r: 8, class: 'sm-head' }),
      make('path', { class: 'sm-line sm-thin', d: 'M0 -8 V-11' }),
      this.parts.watchHand,
    );
    figure.append(
      line('legBack'),
      line('armBack'),
      line('torso'),
      this.parts.head,
      this.parts.face,
      this.parts.helmet,
      this.parts.pick,
      this.parts.watch,
      line('legFront'),
      line('armFront'),
    );
    this.svg.replaceChildren(back, this.parts.treasures, figure, this.parts.dust);
  }

  // ---- 毎コマの計算 ----

  #draw(dt) {
    const p = this.#skeleton(dt);
    const { parts } = this;
    const show = (node, visible) => node.setAttribute('visibility', visible ? 'visible' : 'hidden');

    parts.torso.setAttribute('d', path(p.hip, p.neck));
    parts.head.setAttribute('cx', p.head.x);
    parts.head.setAttribute('cy', p.head.y);
    parts.legBack.setAttribute('d', path(p.hip, p.kneeB, p.footB, toe(p.footB)));
    parts.legFront.setAttribute('d', path(p.hip, p.kneeF, p.footF, toe(p.footF)));
    parts.armBack.setAttribute('d', path(p.shoulder, p.elbowB, p.handB));
    parts.armFront.setAttribute('d', path(p.shoulder, p.elbowF, p.handF));

    const tilt = deg(p.lean) * 0.8;
    parts.helmet.setAttribute('transform', `translate(${p.head.x} ${p.head.y}) rotate(${tilt})`);
    parts.helmet.setAttribute('d', 'M-9.6 -2.2 A9.6 9.6 0 0 1 9.6 -2.2 H14 V-0.2 H-9.6 Z');
    parts.face.setAttribute('transform', `translate(${p.head.x} ${p.head.y}) rotate(${tilt})`);
    parts.face.setAttribute('d', FACES[p.face]);

    show(parts.pick, Boolean(p.pick));
    if (p.pick) parts.pick.setAttribute('transform', `translate(${p.pick.x} ${p.pick.y}) rotate(${deg(p.pick.angle)})`);
    show(parts.watch, Boolean(p.watch));
    if (p.watch) {
      parts.watch.setAttribute('transform', `translate(${p.watch.x} ${p.watch.y})`);
      const a = this.time * 5;
      parts.watchHand.setAttribute('d', `M0 0 L${Math.sin(a) * 5} ${-Math.cos(a) * 5}`);
    }
    this.#updateParticles(dt, p);
  }

  #skeleton(dt) {
    const x = this.x;
    const breathe = Math.sin(this.time * 2) * 0.6;
    switch (this.pose) {
      case 'dig':
        return this.#dig(dt, x, 1.05, false);
      case 'tired':
        return this.#dig(dt, x, 0.5, true);
      case 'rest':
      case 'hot':
        return this.#sit(x, breathe);
      case 'measure': {
        const base = this.#stand(x, breathe);
        const hand = { x: base.shoulder.x + 17, y: base.shoulder.y - 5 };
        return {
          ...base,
          ...arm('F', base.shoulder, hand, 1),
          pick: null,
          watch: { x: hand.x + 5, y: hand.y - 9 },
          face: 'look',
        };
      }
      case 'wave': {
        const base = this.#stand(x, breathe);
        const swing = Math.sin(this.time * 9) * 5;
        const hand = { x: base.shoulder.x + 19 + swing, y: base.shoulder.y - 15 };
        return { ...base, ...arm('F', base.shoulder, hand, 1), pick: null, face: 'smile' };
      }
      case 'talk': {
        const base = this.#stand(x, breathe);
        const beat = Math.sin(this.time * 4) * 2.5;
        const hand = { x: base.shoulder.x + 19, y: base.shoulder.y + 5 + beat };
        return {
          ...base,
          ...arm('F', base.shoulder, hand, 1),
          pick: null,
          face: Math.sin(this.time * 11) > 0 ? 'open' : 'smile',
        };
      }
      case 'point': {
        const base = this.#stand(x, breathe);
        const hand = { x: base.shoulder.x + 23, y: base.shoulder.y - 7 };
        return { ...base, ...arm('F', base.shoulder, hand, 1), pick: null, face: 'smile' };
      }
      case 'peek': {
        // 地面のふちに手をかけて、顔だけ出す
        const base = this.#stand(x, breathe);
        const sink = 40;
        for (const key of ['hip', 'neck', 'shoulder', 'head', 'kneeF', 'kneeB', 'footF', 'footB']) base[key].y += sink;
        return {
          ...base,
          ...arm('F', base.shoulder, { x: x + 17, y: GROUND - 25 }, 1),
          ...arm('B', base.shoulder, { x: x - 17, y: GROUND - 25 }, -1),
          pick: null,
          face: 'look',
        };
      }
      default:
        return this.#stand(x, breathe);
    }
  }

  /** ピッケルを杖がわりに立っている */
  #stand(x, breathe) {
    const hip = { x, y: GROUND - 29 };
    const lean = 0.03;
    const body = trunk(hip, lean, breathe * 0.5);
    const grip = { x: x + 19, y: GROUND - 32 + breathe * 0.4 };
    return {
      ...body,
      ...leg('F', hip, { x: x + 7, y: GROUND }, 1),
      ...leg('B', hip, { x: x - 7, y: GROUND }, 1),
      ...arm('F', body.shoulder, grip, 1),
      ...arm('B', body.shoulder, { x: x - 9, y: hip.y - 1 }, -1),
      pick: { x: grip.x, y: grip.y + 4, angle: Math.PI / 2 },
      face: 'smile',
    };
  }

  /** 振り上げて、振り下ろす */
  #dig(dt, x, speed, tired) {
    const before = this.phase;
    this.phase = (this.phase + dt * speed) % 1;
    const t = this.phase;
    // 0→1: 振り上げきった状態から振り下ろした状態まで
    const down =
      t < 0.52
        ? 1 - ease(t / 0.52)
        : t < 0.64
          ? ((t - 0.52) / 0.12) ** 2
          : 1 - 0.06 * Math.sin(((t - 0.64) / 0.36) * Math.PI);
    if (before < 0.64 && t >= 0.64 && dt > 0) this.#hit(tired);

    const hip = { x: x + 30 + down * 3, y: GROUND - 28 + down * 3 };
    const lean = mix(-0.12, tired ? 0.62 : 0.45, down) + (tired ? 0.1 : 0);
    const body = trunk(hip, lean, 0);
    const grip = {
      x: mix(body.shoulder.x - 5, body.shoulder.x + 19, down),
      y: mix(body.shoulder.y - 14, body.shoulder.y + 15, down),
    };
    const angle = mix(-2.35, 0.36, down);
    const second = { x: grip.x + Math.cos(angle) * 9, y: grip.y + Math.sin(angle) * 9 };
    return {
      ...body,
      ...leg('F', hip, { x: x + 42, y: GROUND }, 1),
      ...leg('B', hip, { x: x + 17, y: GROUND }, 1),
      ...arm('F', body.shoulder, second, 1),
      ...arm('B', body.shoulder, grip, 1),
      pick: { x: grip.x, y: grip.y, angle },
      face: tired ? 'tired' : down > 0.5 ? 'effort' : 'smile',
    };
  }

  /** 座って休む */
  #sit(x, breathe) {
    const hip = { x: x - 6, y: GROUND - 4 };
    const body = trunk(hip, -0.2, breathe);
    const hot = this.pose === 'hot';
    const fan = hot ? Math.sin(this.time * 8) * 4 : 0;
    return {
      ...body,
      ...leg('F', hip, { x: x + 21, y: GROUND }, 1),
      ...leg('B', hip, { x: x + 15, y: GROUND }, 1),
      ...arm(
        'F',
        body.shoulder,
        hot ? { x: body.head.x + 13, y: body.head.y + 8 + fan } : { x: x + 13, y: GROUND - 16 },
        1,
      ),
      ...arm('B', body.shoulder, { x: x - 19, y: GROUND - 1 }, -1),
      pick: { x: x + 46, y: GROUND - 3, angle: 0 },
      face: hot ? 'tired' : 'sleep',
    };
  }

  // ---- 粒（破片・汗・寝息）と宝石 ----

  #hit(tired) {
    this.shake = 1;
    if (!this.scene) return;
    for (let i = 0; i < (tired ? 3 : 5); i += 1) {
      this.#spawn(
        'sm-chip',
        174,
        106,
        -0.6 - Math.random() * 2.2,
        -1.2 - Math.random() * 2,
        0.6,
        'M-1.6 0 L0 -1.8 L1.8 0.6 Z',
      );
    }
  }

  #spawn(className, x, y, vx, vy, life, d, gravity = 9) {
    const node = make('path', { class: className, d });
    this.parts.dust.append(node);
    this.particles.push({ node, x, y, vx, vy, life, age: 0, gravity });
  }

  #updateParticles(dt, p) {
    const sweaty = this.pose === 'tired' || this.pose === 'hot';
    if (dt > 0 && sweaty && Math.random() < dt * 2.2) {
      this.#spawn(
        'sm-sweat',
        p.head.x - 8,
        p.head.y - 5,
        -0.7 - Math.random() * 0.5,
        -0.7,
        0.8,
        'M0 -2.6 Q2.6 1 0 2.2 Q-2.6 1 0 -2.6 Z',
        5,
      );
    }
    if (dt > 0 && this.pose === 'rest' && Math.random() < dt * 0.7) {
      this.#spawn('sm-snore', p.head.x + 11, p.head.y - 9, 0.25, -0.42, 2.4, 'M-3 -3 H3 L-3 3 H3', 0);
    }
    this.particles = this.particles.filter((particle) => {
      particle.age += dt;
      if (particle.age >= particle.life) {
        particle.node.remove();
        return false;
      }
      particle.vy += particle.gravity * dt;
      particle.x += particle.vx * dt * 30;
      particle.y += particle.vy * dt * 30;
      particle.node.setAttribute('transform', `translate(${particle.x} ${particle.y})`);
      particle.node.setAttribute('opacity', String(1 - particle.age / particle.life));
      return true;
    });

    for (const item of this.treasures) {
      const place = PILE[item.slot];
      const floor = GROUND - 7 * TREASURE_SCALE - place.up;
      if (!item.landed) {
        item.vy += 9 * dt;
        item.x += item.vx * dt * 30;
        item.y += item.vy * dt * 30;
        if (item.y >= floor) {
          item.y = floor;
          item.vy *= -0.35;
          item.vx = (place.x - item.x) * 0.045;
          if (Math.abs(item.x - place.x) < 1.5) item.landed = true;
        }
      } else {
        item.x = place.x;
        item.y = floor;
      }
      item.node.setAttribute(
        'transform',
        `translate(${item.x.toFixed(1)} ${item.y.toFixed(1)}) scale(${TREASURE_SCALE})`,
      );
    }
    if (this.parts.rock) {
      this.shake = Math.max(0, this.shake - dt * 5);
      const offset = this.shake * Math.sin(this.time * 70) * 1.4;
      this.parts.rock.setAttribute('transform', `translate(${offset.toFixed(2)} 0)`);
    }
  }
}

const FACES = {
  smile: 'M3 -0.6 V0.6 M7 -0.6 V0.6 M2.6 3.6 Q5 5.4 7 3.4',
  open: 'M3 -0.6 V0.6 M7 -0.6 V0.6 M3.4 3.2 Q5.2 6.6 6.8 3.2 Z',
  effort: 'M2 -0.8 L4 0.2 L2 1.2 M8 -0.8 L6 0.2 L8 1.2 M3.4 4.4 H6.6',
  tired: 'M2.2 0.6 L4 0 M6 0 L7.8 0.6 M3.4 5 Q5 3.2 6.6 5',
  sleep: 'M1.8 0 Q3 1.2 4.2 0 M5.8 0 Q7 1.2 8 0 M4.4 4 H6',
  look: 'M3 -1.4 V0.4 M7 -1.4 V0.4 M4 4 Q5.2 4.8 6.2 4',
};

function make(tag, attributes = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

/** 腰から上。lean は前かがみの角度 */
function trunk(hip, lean, lift) {
  const neck = { x: hip.x + Math.sin(lean) * TORSO, y: hip.y - Math.cos(lean) * TORSO - lift };
  const shoulder = { x: hip.x + Math.sin(lean) * (TORSO - 5), y: hip.y - Math.cos(lean) * (TORSO - 5) - lift };
  const head = { x: neck.x + Math.sin(lean) * HEAD, y: neck.y - Math.cos(lean) * HEAD };
  return { hip: { ...hip }, neck, shoulder, head, lean };
}

function leg(side, hip, foot, bend) {
  return { [`knee${side}`]: joint(hip, foot, LEG, LEG, bend), [`foot${side}`]: { ...foot } };
}

function arm(side, shoulder, target, bend) {
  const hand = reach(shoulder, target, ARM * 2 - 0.5);
  return { [`elbow${side}`]: joint(shoulder, hand, ARM, ARM, -bend), [`hand${side}`]: hand };
}

/** 届かない距離なら、届くところまで */
function reach(from, to, max) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= max) return { ...to };
  return { x: from.x + (dx / distance) * max, y: from.y + (dy / distance) * max };
}

/** 2本の骨でつながる関節（ひざ・ひじ）の位置 */
function joint(a, b, first, second, bend) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.min(Math.hypot(dx, dy), first + second - 0.01) || 0.01;
  const along = (first ** 2 - second ** 2 + distance ** 2) / (2 * distance);
  const side = Math.sqrt(Math.max(0, first ** 2 - along ** 2)) * bend;
  const ux = dx / distance;
  const uy = dy / distance;
  return { x: a.x + ux * along + uy * side, y: a.y + uy * along - ux * side };
}

function toe(foot) {
  return { x: foot.x + 4.5, y: foot.y };
}

function path(...points) {
  return points.map(({ x, y }, i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function ease(t) {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

function deg(radians) {
  return (radians * 180) / Math.PI;
}
