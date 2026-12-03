/* tasteroll — seeded PRNG engine with lock/reroll support (xoshiro128++)
   Zero-dependency, deterministic, ESM-compatible. Same seed -> same roll, always.
   Inspired by Chance (kyanitelabs/chance) — multi-source randomness engine.

   Three interaction modes:
   1. One-shot: roll once, take it or leave it
   2. Iterative: roll -> lock dimensions -> re-roll unlocked -> converge
   3. Shotgun: roll N seeds at once, compare, pick one to develop

   Usage:
     import { tasteroll } from './tasteroll-engine.js';
     const t = tasteroll(42);
     t.roll(dimensions);                        // roll all dimensions
     t.lock('personality');                     // lock a dimension at its current rolled value
     t.lock('personality', 'warm');             // ...or to an explicit value
     t.reroll(dimensions);                      // re-roll unlocked only, excluding shown values
     t.shotgun(dimensions, 5);                  // 5 rolls at once
     t.seed;                                    // current seed
     t.locked;                                  // { personality: 'warm', ... }
*/

export function tasteroll(seed) {
  const currentSeed = (seed >>> 0) || 1;

  function makeRng(s) {
    let x = (s >>> 0) || 1;
    const st = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      x = (x + 0x9E3779B9) >>> 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x85EBCA6B) >>> 0;
      z = Math.imul(z ^ (z >>> 13), 0xC2B2AE35) >>> 0;
      st[i] = (z ^ (z >>> 16)) >>> 0;
    }
    function rotl(v, k) { return ((v << k) | (v >>> (32 - k))) >>> 0; }
    return function next() {
      const result = (rotl((st[0] + st[3]) >>> 0, 7) + st[0]) >>> 0;
      const t = (st[1] << 9) >>> 0;
      st[2] = (st[2] ^ st[0]) >>> 0;
      st[3] = (st[3] ^ st[1]) >>> 0;
      st[1] = (st[1] ^ st[2]) >>> 0;
      st[0] = (st[0] ^ st[3]) >>> 0;
      st[2] = (st[2] ^ t) >>> 0;
      st[3] = rotl(st[3], 21);
      return result / 0x100000000;
    };
  }

  const state = {
    seed: currentSeed,
    locked: Object.create(null),
    rollHistory: [],
    excludedDirections: [],
    shownByDim: Object.create(null),
    helperSeed: currentSeed,
    helperRng: makeRng(currentSeed)
  };

  function helperNext() {
    if (state.helperSeed !== state.seed) {
      state.helperSeed = state.seed;
      state.helperRng = makeRng(state.seed);
    }
    return state.helperRng();
  }

  function hasLock(dim) {
    return Object.prototype.hasOwnProperty.call(state.locked, dim);
  }

  function rollDimension(rng, dim, candidates, avoidShown) {
    const shown = avoidShown && state.shownByDim[dim] ? state.shownByDim[dim] : [];
    let filtered = candidates.filter((c) => {
      if (state.excludedDirections.indexOf(c) !== -1) return false;
      if (avoidShown && shown.indexOf(c) !== -1) return false;
      return true;
    });
    if (!filtered.length) {
      filtered = candidates.filter((c) => state.excludedDirections.indexOf(c) === -1);
    }
    if (!filtered.length) filtered = candidates;
    const picked = filtered[Math.floor(rng() * filtered.length)];
    if (!state.shownByDim[dim]) state.shownByDim[dim] = [];
    if (state.shownByDim[dim].indexOf(picked) === -1) state.shownByDim[dim].push(picked);
    return picked;
  }

  function rollAll(dimensions, opts) {
    const avoidShown = Boolean(opts && opts.avoidShown);
    const rng = makeRng(state.seed);
    const result = {};
    for (const dim of Object.keys(dimensions)) {
      if (hasLock(dim)) {
        result[dim] = state.locked[dim];
      } else {
        result[dim] = rollDimension(rng, dim, dimensions[dim], avoidShown);
      }
    }
    state.rollHistory.push({ seed: state.seed, result: Object.assign({}, result) });
    return result;
  }

  function lock(dimension, value) {
    if (value === undefined) {
      const last = state.rollHistory[state.rollHistory.length - 1];
      if (!last || !Object.prototype.hasOwnProperty.call(last.result, dimension)) {
        throw new Error('tasteroll: cannot lock "' + dimension + '" — no current roll for that dimension; roll first or pass an explicit value');
      }
      value = last.result[dimension];
    }
    state.locked[dimension] = value;
    return Object.assign({}, state.locked);
  }

  function unlock(dimension) {
    delete state.locked[dimension];
    return Object.assign({}, state.locked);
  }

  function reroll(dimensions) {
    state.seed = (state.seed + 1) >>> 0 || 1;
    return rollAll(dimensions, { avoidShown: true });
  }

  function shotgun(dimensions, count) {
    const results = [];
    const baseSeed = state.seed;
    for (let i = 0; i < count; i++) {
      state.seed = (baseSeed + i) >>> 0 || 1;
      results.push(rollAll(dimensions, { avoidShown: false }));
    }
    state.seed = baseSeed;
    return results;
  }

  function exclude(direction) {
    if (state.excludedDirections.indexOf(direction) === -1) {
      state.excludedDirections.push(direction);
    }
  }

  return {
    get seed() { return state.seed; },
    get locked() { return Object.assign({}, state.locked); },
    get history() { return state.rollHistory.slice(); },
    roll: (dimensions) => rollAll(dimensions, { avoidShown: false }),
    reroll,
    lock,
    unlock,
    shotgun,
    exclude,
    /* Stateful deterministic RNG helpers (independent consecutive draws per seed) */
    range(min, max) { return min + Math.floor(helperNext() * (max - min + 1)); },
    float(min, max) { return min + helperNext() * (max - min); },
    pick(items) { return items[Math.floor(helperNext() * items.length)]; },
    chance(p) { return helperNext() < p; }
  };
}

export default tasteroll;
