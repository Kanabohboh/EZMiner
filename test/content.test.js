// 利用者への約束に関わる文章が、うっかり消えたり変わったりしていないかを確かめる。

import assert from 'node:assert/strict';
import test from 'node:test';
import { learnTopics } from '../src/ui/content/learn.js';
import { tutorialSteps } from '../src/ui/content/tutorial.js';
import { feeNow, feeSummary, feeSwitchNotice, feeTurn, longRunNotice, statusDetail } from '../src/ui/messages.js';
import { createWorld } from './helpers.js';

const steps = tutorialSteps({ waiveFeeWhileLoss: false, loadPercent: 25 });
const textOf = (items) => items.flatMap(({ title, lines }) => [title, ...lines]).join('\n');

test('最初のセリフは、決めたとおり', () => {
  assert.equal(
    steps[0].lines.join(''),
    'やあ開発者だよ。お小遣い稼ぎに来たのかな？使い方を教えてあげよう！その前に注意点がある。電気代がかかるから赤字になることがあると思うよ。あと僕もお小遣い稼ぎしたいから利益が出たら、最初の1ヶ月は0.7%、その後は1%だけ開発費としてもらうね。最初の1ヶ月は元取るつもりでやってみて。ソフト開発に使わせてもらうよ。',
  );
});

test('チュートリアルは、必要なことをごまかさずに全部話す', () => {
  const text = textOf(steps);
  for (const words of [
    '「はじめる」',
    '「とめる」',
    '利益の目安',
    '電気代の目安',
    '損益の目安',
    '0.7%',
    '1%',
    '自動で力を抜いたり休んだり',
    '再起動しても、勝手に再開しない',
    '保証はない',
    '赤字',
  ]) {
    assert.ok(text.includes(words), words);
  }
});

test('「学ぶ」には、決めた項目がそろっている', () => {
  const topics = learnTopics({ waiveFeeWhileLoss: false });
  assert.deepEqual(
    topics.map(({ id }) => id),
    ['mining', 'why-compute', 'pool', 'power-cost', 'loss', 'fee', 'wallet', 'heat', 'rules'],
  );
  for (const { title, lines } of topics) assert.ok(lines.join('').length <= 420, `${title}は短く`);
  // 専門用語には、その項目で最初に出たところで説明がつく
  for (const [id, term] of [
    ['mining', 'マイニング'],
    ['why-compute', 'ハッシュ'],
    ['pool', 'プール'],
    ['power-cost', 'kWh'],
    ['loss', '採掘難易度'],
    ['wallet', '秘密鍵'],
  ]) {
    const text = topics.find((topic) => topic.id === id).lines.join('');
    assert.equal(text.indexOf(`[[${term}|`), text.indexOf(term) - 2, `${id}の「${term}」`);
  }
});

test('利益を約束する言い方は、どこにもない', () => {
  const all =
    textOf(steps) +
    textOf(learnTopics({ waiveFeeWhileLoss: false })) +
    textOf(learnTopics({ waiveFeeWhileLoss: true }));
  for (const banned of [
    /必ず(もうか|儲か|稼げ)る(?!」とは言えない)/,
    /絶対に?(もうか|儲か|稼げ)/,
    /確実に(もうか|儲か|稼げ)/,
    /元が?取れます/,
  ]) {
    assert.doesNotMatch(all, banned);
  }
});

test('手数料の説明は、設定（赤字のあいだ取るか）と食い違わない', () => {
  assert.match(textOf(steps), /赤字の日も発生する/);
  assert.match(
    textOf(tutorialSteps({ waiveFeeWhileLoss: true, loadPercent: 25 })),
    /赤字になりそうなあいだは、手数料は取らない/,
  );
});

test('いま誰のぶんを掘っているか、いつ1%になるかが言葉で出る', async () => {
  const world = createWorld();
  const date = () => '1月30日';
  assert.match(feeSummary(world.controller.snapshot().fee, date).note, /そのあとは1%/);
  await world.controller.start();
  await world.advance(10);
  const mining = world.controller.snapshot();
  assert.deepEqual(feeSummary(mining.fee, date), { rate: '0.7%', note: '1月30日から1%' });
  assert.match(feeNow(mining), /いまはあなたのぶんを掘っています。次の開発者のぶん（1分）まで、あと約2時間2\d分/);
  assert.match(feeTurn(mining), /次の開発者のぶん（1分）まで約2時間2\d分/);
  assert.match(statusDetail(mining), /マイニングしています/);
});

test('1%に変わる3日前から知らせ、変わったあともしばらく出す', () => {
  const DAY = 24 * 3600_000;
  const now = Date.UTC(2026, 11, 30);
  const world = createWorld({ state: { firstMinedAt: now } });
  const at = (days) => {
    world.now = now + days * DAY;
    return feeSwitchNotice(world.controller.snapshot(), () => '1月30日');
  };
  assert.equal(at(27), null);
  assert.match(at(28), /1月30日から、開発者手数料が0\.7%から1%に変わります/);
  assert.match(at(31), /1月30日から開発者手数料が1%になりました/);
  assert.equal(at(38), null);
});

test('長く動かしていたら、画面の文字でも注意が出る', async () => {
  const world = createWorld({ settings: { safety: { restEveryMinutes: 0 } } });
  await world.controller.start();
  await world.advance(10);
  assert.equal(longRunNotice(world.controller.snapshot()), null);
  await world.advance(6 * 3600);
  assert.match(longRunNotice(world.controller.snapshot()), /はじめてから6時間/);
});
