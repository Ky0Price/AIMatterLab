import assert from 'node:assert/strict';

const defaultSeed = 0xdec03260;
const defaultCases = 64;

export async function checkGenerated(property) {
  const seed = Number(process.env.STUDIO_PROPERTY_SEED ?? defaultSeed);
  const replay = process.env.STUDIO_PROPERTY_CASE;
  const selected = replay === undefined ? null : Number(replay);
  assert(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'Invalid property seed');
  assert(selected === null || Number.isInteger(selected) && selected >= 0 && selected < defaultCases, 'Invalid property case');

  // Give each case its own PRNG state so replay takes the same path without
  // running earlier cases or depending on how many values they consumed.
  for (const index of selected === null ? Array.from({length:defaultCases}, (_, i) => i) : [selected]) {
    let state = (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0;
    const integer = (minimum, maximum) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return minimum + Math.floor(state / 0x100000000 * (maximum - minimum + 1));
    };
    const pick = choices => choices[integer(0, choices.length - 1)];
    const string = (alphabet, min = 1, max = 20) => {
      const characters = [...alphabet];
      return Array.from({length:integer(min, max)}, () => pick(characters)).join('');
    };
    try {
      await property({integer, pick, string, index});
    } catch (cause) {
      throw new Error(`Property failed with STUDIO_PROPERTY_SEED=${seed} STUDIO_PROPERTY_CASE=${index}: ${cause.message}`, {cause});
    }
  }
}
