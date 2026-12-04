export const nicknameLimit = 20;
export const answerLimit = 500;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function countCharacters(value) {
  let count = 0;
  for (const _ of graphemes.segment(value)) count += 1;
  return count;
}
