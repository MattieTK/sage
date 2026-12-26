import { diffArrays } from 'diff';

// Keep punctuation, Markdown syntax and whitespace intact. Both sides must round-trip exactly.
const words = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: 'word' });
const tokens = (text: string) => words
  ? Array.from(words.segment(text), (part) => part.segment)
  : text.match(/[\p{L}\p{M}\p{N}]+|\s+|./gu) ?? [];

export function wordDiff(before: string, after: string) {
  // A pasted document or a complete rewrite should still be reviewable without an expensive diff.
  const changes = before.length + after.length <= 32_000
    ? diffArrays(tokens(before), tokens(after), { maxEditLength: 160 })
    : undefined;
  if (!changes) return [
    { text: before, removed: true, added: false },
    { text: after, removed: false, added: true },
  ];

  return changes.map(({ value, added, removed }, i) => {
    const text = value.join('');
    // Only shorten unchanged context, keeping a few words next to each edit.
    if (added || removed || changes.length === 1 || text.length < 80) return { text, added, removed };
    let left = i > 0 ? 8 : 0;
    let right = i < changes.length - 1 ? 8 : 0;
    // Don't start an excerpt with a stray comma or finish it with half a Markdown delimiter.
    const word = /[\p{L}\p{N}]/u;
    while (left && left < value.length && !word.test(value[left - 1])) left++;
    while (right && right < value.length && !word.test(value[value.length - right])) right++;
    if (value.length <= left + right + 4) return { text, added, removed };
    const prefix = left ? value.slice(0, left).join('').trimEnd() + ' ' : '';
    const suffix = right ? ' ' + value.slice(-right).join('').trimStart() : '';
    return { text, added, removed, excerpt: prefix + '…' + suffix };
  });
}
