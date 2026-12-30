// 数字と日時を、読みやすい日本語にする。

const MINUS = '\u2212';

/** 1234.5 → '1,235円'。小さい額は小数も見せる */
export function yen(value, { sign = false } = {}) {
  if (!Number.isFinite(value)) return '---';
  const size = Math.abs(value);
  const digits = size === 0 || size >= 100 ? 0 : size >= 1 ? 1 : size >= 0.1 ? 2 : 3;
  const text = trimZeros(
    size.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  );
  const zero = Number(text.replaceAll(',', '')) === 0;
  const prefix = value < 0 && !zero ? MINUS : sign && !zero ? '+' : '';
  return `${prefix}${text}円`;
}

function trimZeros(text) {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

export function number(value, digits = 0) {
  if (!Number.isFinite(value)) return '---';
  return value.toLocaleString('ja-JP', { maximumFractionDigits: digits });
}

/** 0.007 → '0.7%' */
export function percent(rate, digits = 1) {
  return `${trimZeros((rate * 100).toFixed(digits))}%`;
}

export function hashrate(value) {
  if (!(value > 0)) return '---';
  return value >= 1000 ? `${number(value / 1000, 2)} kH/s` : `${number(value)} H/s`;
}

/** 秒 → '1時間20分' '3分12秒' */
export function duration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${number(h)}時間${m}分` : `${number(h)}時間`;
  if (m > 0) return s > 0 ? `${m}分${s}秒` : `${m}分`;
  return `${s}秒`;
}

export function days(value) {
  if (!Number.isFinite(value)) return '---';
  if (value < 1) return '1日以内';
  if (value < 60) return `約${Math.round(value)}日`;
  if (value < 730) return `約${Math.round(value / 30)}ヶ月`;
  return `約${Math.round(value / 365)}年`;
}

/** 年をまたぐときだけ年をつける */
export function date(ms, now = Date.now()) {
  const d = new Date(ms);
  const day = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${d.getFullYear()}年${day}`;
}

export function dateTime(ms, now = Date.now()) {
  return `${date(ms, now)} ${time(ms)}`;
}

export function time(ms) {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function fileSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}
