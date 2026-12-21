// Deck Helper: a mod for Yu-Gi-Oh! Rogue Duelist's "Build your deck" screen.
//
// It adds
//   - a "Deck Helper" panel: a short check-up of the deck, the cards you own that fit it best (each with the
//     reason), and cards in the deck you might cut;
//   - a "Suggested" tab that shows those cards in the game's own card grid;
//   - a "Best fit" Sort option.
//
// It judges FIT, not power: the game has no card ratings. A suggestion means "this goes with what you are
// building", from: cards of the same family (archetype), cards that name each other, support for the monster
// Type or Attribute the deck leans on, what the deck is short of (removal, monsters you can Summon without
// Tributes, Spells and Traps), and a few simple strength rules of thumb.
//
// No cheating: it reads only the cards the player owns and the deck (what the game hands a deck-builder mod), plus
// two fixed reference files of the game (family names, effect tags). It never reads the run (life points, coins,
// round), opponents, packs, the shop or anything not yet revealed.
//
// The game hands this file only `db` (see the game's mod-deck-builder.js): cards are
// {index, id, name, desc, typeName, kind, extra, level, atk, def, race, attribute, archetypes, type, inDeck}.

const TYPE = { MONSTER: 0x1, SPELL: 0x2, TRAP: 0x4, NORMAL: 0x10, EFFECT: 0x20, FUSION: 0x40, RITUAL: 0x80, TOON: 0x400000, SPSUMMON: 0x2000000 };
const RACES = ['Aqua', 'Beast-Warrior', 'Beast', 'Dinosaur', 'Divine-Beast', 'Dragon', 'Fairy', 'Fiend', 'Fish', 'Insect',
  'Machine', 'Plant', 'Pyro', 'Reptile', 'Rock', 'Sea Serpent', 'Spellcaster', 'Thunder', 'Warrior', 'Winged Beast', 'Zombie'];
const ATTRIBUTES = ['EARTH', 'WATER', 'FIRE', 'WIND', 'LIGHT', 'DARK', 'DIVINE'];
const QUOTED = /["\u201c\u201d]([^"\u201c\u201d]{2,60})["\u201c\u201d]/g;
const COPY_LIMIT = 3;

const key = s => String(s || '').trim().toLowerCase();
const isMonster = c => c.kind === 'Monster';
const isMain = c => !c.extra;
const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How a main-deck monster gets onto the field: 'special' (cannot be Normal Summoned), 'ritual', or 0, 1, 2 Tributes. */
function summon(card) {
  if (!isMonster(card) || !isMain(card)) return null;
  if (card.type & TYPE.RITUAL) return 'ritual';
  if (card.type & TYPE.SPSUMMON) return 'special';
  if (/Normal Summon(ed)?[^.]*without Tribut/i.test(String(card.desc || ''))) return 0;
  return card.level >= 7 ? 2 : card.level >= 5 ? 1 : 0;
}

/** The names a card's text puts in quotes, lower case. Cached by card id. */
function quotedNames(card, cache) {
  if (cache.has(card.id)) return cache.get(card.id);
  const names = new Set();
  for (const [, quoted] of String(card.desc || '').matchAll(QUOTED)) names.add(key(quoted));
  names.delete(key(card.name));
  cache.set(card.id, names);
  return names;
}

/**
 * The families (archetypes) a card belongs to, as base set codes: by its set codes, or by its name for the
 * families EDOPro lets a card join by name alone ("Harpie", "Dark Magician", ...).
 */
function familiesOf(card, data, cache) {
  const cached = cache.get(card.id);
  if (cached && cached.version === data.version) return cached.set;
  const set = new Set();
  for (const code of card.archetypes || []) set.add(Number(code) & 0xfff);
  const name = String(card.name || '');
  for (const entry of data.byName) {
    if (entry.pattern.test(name)) set.add(entry.set & 0xfff);
  }
  cache.set(card.id, { version: data.version, set });
  return set;
}

let dataVersion = 0;

/** Game data the helper can use when the game lets it load them; every part is optional. */
export function prepareData({ archetypes = [], cardGenres = {} } = {}) {
  const names = new Map();
  const byName = [];
  for (const [set, name, joinsByName] of archetypes) {
    const base = Number(set) & 0xfff;
    const text = String(name || '');
    // The broadest family of a base code gives it its name ("Dark Magician" rather than "Dark Magician Girl").
    if (!names.has(base) || Number(set) === base) names.set(base, text);
    // Short or symbol-heavy names ("A.I.", "Abyss-") match far too much inside ordinary card names.
    if (joinsByName && /^[A-Za-z][A-Za-z' ]{3,}$/.test(text)) {
      byName.push({ set: Number(set), pattern: new RegExp(`(^|[^A-Za-z])${escapeRegExp(text)}($|[^A-Za-z])`, 'i') });
    }
  }
  return { names, byName, cardGenres: cardGenres || {}, version: ++dataVersion };
}

const genresOf = (card, data) => data.cardGenres[String(card.id)] || [];

// The game's "destroy" tags are loose: they also sit on revival, equip and self-destruction cards. Removal here
// means a card whose point is destroying the opponent's cards.
const NOT_REMOVAL = ['special-summon', 'equip', 'recover-cards-from-graveyard'];
const isRemoval = (card, data, tag) => {
  const genres = genresOf(card, data);
  return genres.includes(tag) && !NOT_REMOVAL.some(g => genres.includes(g));
};

/** Counts and shape of the main deck. */
export function deckProfile(deck, data, caches) {
  const main = deck.filter(isMain);
  const monsters = main.filter(isMonster);
  const count = (list, pick) => {
    const tally = new Map();
    for (const item of list) for (const value of [].concat(pick(item))) if (value !== '' && value != null) tally.set(value, (tally.get(value) || 0) + 1);
    return tally;
  };
  const how = monsters.map(summon);
  return {
    size: main.length,
    monsters: monsters.length,
    spells: main.filter(c => c.kind === 'Spell').length,
    traps: main.filter(c => c.kind === 'Trap').length,
    lowLevel: how.filter(h => h === 0).length,
    oneTribute: how.filter(h => h === 1).length,
    twoTribute: how.filter(h => h === 2).length,
    families: count(deck, c => [...familiesOf(c, data, caches.families)]),
    races: count(monsters, c => c.race),
    attributes: count(monsters, c => c.attribute),
    names: count(deck, c => key(c.name)),
    removal: main.filter(c => isRemoval(c, data, 'destroy-monster')).length,
    backrowRemoval: main.filter(c => isRemoval(c, data, 'destroy-spell-trap')).length,
    hasGenres: Object.keys(data.cardGenres).length > 0,
  };
}

/** Plain-language remarks about the deck's balance, most important first. `need` flags feed the scoring. */
export function deckAdvice(profile) {
  const notes = [];
  const need = { lowLevel: false, spellsTraps: false, monsters: false, removal: false, backrow: false, fewerTributes: false };
  if (profile.size === 0) return { notes: ['Add a few cards and suggestions will appear here.'], need };
  // A two-Tribute monster asks for twice as much, so it counts double.
  const demand = profile.oneTribute + profile.twoTribute * 2;
  const tributeMonsters = profile.oneTribute + profile.twoTribute;
  if (tributeMonsters > 0 && profile.lowLevel < demand * 2) {
    need.lowLevel = true;
    need.fewerTributes = true;
    notes.push(`${tributeMonsters} of your monsters need Tributes, but only ${profile.lowLevel} can be Summoned without one. Each Tribute costs a monster already on your field, so you want several small monsters for every big one.`);
  }
  if (profile.size >= 8 && profile.monsters < profile.size * 0.4) {
    need.monsters = true;
    notes.push('Few monsters: about half the deck is a good starting point.');
  }
  if (profile.size >= 8 && profile.spells + profile.traps < profile.size * 0.25) {
    need.spellsTraps = true;
    notes.push('Few Spells and Traps: they are how you deal with monsters stronger than yours.');
  }
  if (profile.hasGenres && profile.size >= 12 && profile.removal < 2) {
    need.removal = true;
    notes.push('Almost nothing here destroys an opponent\u2019s monster.');
  }
  if (profile.hasGenres && profile.size >= 16 && profile.backrowRemoval < 1) {
    need.backrow = true;
    notes.push('Nothing here destroys Spells or Traps.');
  }
  return { notes, need };
}

/**
 * True when `text` supports monsters of the given Type (a RACES entry) or Attribute (an ATTRIBUTES entry).
 * The sentence must speak of "<word> monster(s)" or "<word>-Type" outside quoted card names, say something that
 * helps (gain, increase, Special Summon, add, protect, you control...), and must not use them as a cost or a
 * target ("Tribute 1 Dragon monster", "remove 1 LIGHT and 1 DARK monster", "destroy all Insect monsters").
 */
function supports(text, word) {
  const isRace = RACES.includes(word);
  if (!isRace && !ATTRIBUTES.includes(word)) return false;
  let plain = String(text || '').replace(QUOTED, ' ');
  // "Beast" must not be found inside the three Types that contain the word.
  if (word === 'Beast') plain = plain.replace(/Beast-Warrior|Winged Beast|Divine-Beast/g, ' ');
  const mention = new RegExp(`(^|[^\\w-])(non-)?${escapeRegExp(word)}(-Type)?( and [A-Za-z-]+)?( Effect| Normal| Fusion)? monsters?\\b|(^|[^\\w-])(non-)?${escapeRegExp(word)}-Type\\b`);
  for (const sentence of plain.split(/[.;\n]+/)) {
    const match = mention.exec(sentence);
    if (!match || /non-/i.test(match[0])) continue;
    const before = sentence.slice(0, match.index);
    const clause = before.slice(before.lastIndexOf(':') + 1);
    if (/\b(tribut\w*|remov\w*|banish\w*|discard\w*|send\w*|offer\w*|except)\b/i.test(clause)) continue;
    const gains = /\b(gains?|increases?)\b/i.test(sentence);
    const helps = gains || /\b(special summon\w*|add\w*|equip\w*|you control|your side|cannot be destroyed|unaffected|draw|search)\b/i.test(sentence);
    const harms = /\b(destroy\w*|loses?|opponent|battles?|negate\w*)\b/i.test(sentence);
    if (helps && (gains || !harms)) return true;
  }
  return false;
}

/** A Type or Attribute counts as the deck's theme from 3 monsters and at least 30% of them. */
const isTheme = (n, profile) => n >= 3 && n >= profile.monsters * 0.3;

function listNames(cards) {
  const names = [...new Set(cards.map(c => c.name))];
  if (names.length <= 2) return names.join(' and ');
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/**
 * Scores one card against the deck. `others` is the deck without the card itself (so a card in the deck is
 * scored against the rest). Returns {score, reasons}, reasons strongest first.
 */
function scoreCard(card, others, profile, advice, data, caches) {
  const reasons = [];
  const add = (points, text) => { if (points) reasons.push({ points, text }); };
  const cardName = key(card.name);
  const has = name => others.some(c => key(c.name) === name);
  const how = summon(card);

  // 1. Family (archetype).
  for (const family of familiesOf(card, data, caches.families)) {
    const members = others.filter(c => familiesOf(c, data, caches.families).has(family)).length;
    if (members >= 2) {
      const name = data.names.get(family);
      add(3 + Math.min(2, members / 3), name ? `One of your ${name} cards (${members} in the deck)` : `Same family as ${members} cards in the deck`);
    }
  }

  // 2. Cards that name each other.
  const mine = quotedNames(card, caches.quoted);
  const named = others.filter(c => mine.has(key(c.name)));
  if (card.extra && card.type & TYPE.FUSION) {
    // A Fusion Monster's quoted names are its materials: it is only worth a place when all of them and
    // Polymerization are in the deck.
    const materials = [...mine];
    const missing = materials.filter(name => !has(name));
    if (materials.length && !missing.length) {
      if (has('polymerization')) add(5, 'All its Fusion Materials and Polymerization are in your deck');
      else add(1, 'Its Fusion Materials are in your deck, but there is no Polymerization to fuse them');
    } else if (named.length) {
      add(-0.5, `Needs Fusion Materials your deck does not have all of (it has ${listNames(named)})`);
    }
  } else if (named.length) {
    add(4 + Math.min(1.5, (named.length - 1) * 0.75), `Its text names ${listNames(named)}, in your deck`);
  }
  const namers = others.filter(c => quotedNames(c, caches.quoted).has(cardName));
  if (namers.length) add(4 + Math.min(1.5, (namers.length - 1) * 0.75), `${listNames(namers)} in your deck ${new Set(namers.map(c => c.name)).size > 1 ? 'name' : 'names'} this card`);

  // 3. Support for the Type or Attribute the deck leans on.
  const text = String(card.desc || '');
  if (!isMonster(card) || card.type & TYPE.EFFECT) {
    for (const [race, n] of profile.races) {
      if (isTheme(n, profile) && supports(text, race)) add(2.5, race === card.race ? `Works with your other ${race} monsters (${n})` : `Supports your ${race} monsters (${n})`);
    }
    for (const [attribute, n] of profile.attributes) {
      if (isTheme(n, profile) && supports(text, attribute)) add(2.5, `Supports your ${attribute} monsters (${n})`);
    }
  }
  if (isMonster(card) && isMain(card)) {
    // A support card only counts when the deck really plays that Type or Attribute.
    const raceCount = profile.races.get(card.race) || 0, attributeCount = profile.attributes.get(card.attribute) || 0;
    const supporters = others.filter(c => (!isMonster(c) || c.type & TYPE.EFFECT)
      && ((raceCount >= 2 && supports(c.desc, card.race)) || (attributeCount >= 2 && supports(c.desc, card.attribute))));
    if (supporters.length) {
      const many = new Set(supporters.map(c => c.name)).size > 1;
      add(1.5 + Math.min(1, (supporters.length - 1) * 0.5), `${listNames(supporters)} ${many ? 'help' : 'helps'} monsters like this one`);
    }
    const share = profile.monsters ? Math.max(raceCount, attributeCount) / profile.monsters : 0;
    if (profile.monsters >= 5 && share >= 0.4) add(1, 'Matches the Type or Attribute most of your monsters share');
  }

  // 4. What the deck is short of.
  if (advice.need.removal && isRemoval(card, data, 'destroy-monster')) add(2, 'Destroys monsters, which your deck can barely do');
  if (advice.need.backrow && isRemoval(card, data, 'destroy-spell-trap')) add(1.5, 'Destroys Spells or Traps, which your deck cannot do');
  if (how === 0) {
    if (advice.need.lowLevel) add(1.5, 'Needs no Tribute, and your deck is short of those');
    if (advice.need.monsters) add(1, 'Your deck is short of monsters');
  } else if (how === 1 || how === 2) {
    if (advice.need.fewerTributes) add(-2, 'Needs a Tribute, and your deck already has many that do');
  } else if (!isMonster(card) && isMain(card) && advice.need.spellsTraps) {
    add(1, 'Your deck is short of Spells and Traps');
  }

  // 5. Cards that need another card to work at all.
  if (how === 'ritual') {
    const hasSpell = others.some(c => c.kind === 'Spell' && (quotedNames(c, caches.quoted).has(cardName) || /\bany\b[^.]*Ritual Monster/i.test(String(c.desc || ''))));
    if (!hasSpell) add(-3, 'A Ritual Monster: it cannot be Summoned without its Ritual Spell in the deck');
  } else if (how === 'special') {
    const needs = [...mine];
    if (!needs.length) add(-1, 'Cannot be Normal Summoned: read how its text says to Summon it');
    else if (!needs.some(has)) add(-3, 'Cannot be Normal Summoned, and the cards its text asks for are not in your deck');
  }
  if (isMonster(card) && card.type & TYPE.TOON && cardName !== 'toon world' && !has('toon world')) {
    add(-2, 'A Toon monster: it needs Toon World, which is not in your deck');
  }

  // 6. Simple strength rules of thumb, for monsters that are Summoned the ordinary way. ATK "?" comes as a negative.
  if (how === 0 && card.atk >= 0) {
    if (card.atk >= 1800) add(1.5, `${card.atk} ATK with no Tribute is strong`);
    else if (card.atk >= 1600) add(0.5, `${card.atk} ATK with no Tribute is solid`);
    else if (card.type & TYPE.NORMAL && card.atk < 1200 && card.def < 1800) add(-1, 'A weak monster with no effect');
    if (card.def >= 2000) add(0.5, `${card.def} DEF makes a good wall`);
  } else if (how === 1 && card.atk >= 0) {
    if (card.atk >= 2300) add(0.5, `${card.atk} ATK for one Tribute is good`);
    else if (!(card.type & TYPE.EFFECT) && card.atk < 2000) add(-1, 'Weak for a monster that costs a Tribute');
  } else if (how === 2 && card.atk >= 0) {
    if (card.atk >= 2800) add(0.5, `${card.atk} ATK`);
    else if (!(card.type & TYPE.EFFECT) && card.atk < 2500) add(-1, 'Weak for a monster that costs two Tributes');
  }

  reasons.sort((a, b) => b.points - a.points);
  return { score: reasons.reduce((sum, r) => sum + r.points, 0), reasons };
}

/**
 * The whole analysis: a deck check-up, the owned cards that fit best, and deck cards you might cut.
 * `cards` is every card of the collection; cards with inDeck make up the deck.
 */
export function analyse(cards, data = prepareData(), caches = newCaches()) {
  const deck = cards.filter(c => c.inDeck);
  const profile = deckProfile(deck, data, caches);
  const advice = deckAdvice(profile);
  const scores = new Map();

  // One entry per card name among the cards not in the deck: the first spare copy stands for the rest.
  const seen = new Set();
  const suggestions = [];
  for (const card of cards) {
    if (card.inDeck) continue;
    const copies = profile.names.get(key(card.name)) || 0;
    if (copies >= COPY_LIMIT) { scores.set(card.index, -Infinity); continue; }   // the deck may not hold another
    const result = scoreCard(card, deck, profile, advice, data, caches);
    if (copies && result.score > 2) {
      result.reasons.push({ points: 0.3, text: `You already play ${copies}: another copy makes the deck more consistent` });
      result.score += 0.3;
    }
    scores.set(card.index, result.score);
    if (seen.has(key(card.name))) continue;
    seen.add(key(card.name));
    suggestions.push({ card, ...result });
  }
  suggestions.sort((a, b) => b.score - a.score || a.card.name.localeCompare(b.card.name));

  // A card is listed as one to cut only when something specific speaks against it. A Spell or Trap with no
  // tie to the deck's theme is NOT listed: the strongest cards in the game are like that.
  const cuts = [];
  const seenDeck = new Set();
  for (const card of deck) {
    const result = scoreCard(card, deck.filter(c => c !== card), profile, advice, data, caches);
    scores.set(card.index, result.score);
    if (seenDeck.has(key(card.name))) continue;
    seenDeck.add(key(card.name));
    if (result.score < 0 && result.reasons.some(r => r.points < 0)) cuts.push({ card, ...result });
  }
  cuts.sort((a, b) => a.score - b.score || a.card.name.localeCompare(b.card.name));

  return { profile, advice, scores, suggestions: suggestions.filter(s => s.score >= SUGGEST_AT), cuts };
}

/** A card is suggested from this score up: one clear reason, or two small ones. */
export const SUGGEST_AT = 1.5;

export const newCaches = () => ({ quoted: new Map(), families: new Map() });

// ---------------------------------------------------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------------------------------------------------

// Every size is relative to the panel's own text size, which follows --dh-scale (the "Text" button), so the panel
// can be read from a sofa on a 4K TV as well as on a phone.
const STYLE = `
.dh{display:flex;flex-direction:column;gap:.4em;color:#e8f0f4;font-size:calc(13px * var(--dh-scale,1));line-height:1.35}
.dh-top{display:flex;gap:.7em;align-items:baseline;flex-wrap:wrap}
.dh-count{color:#bcdff6}
.dh-buttons{margin-left:auto;display:flex;gap:.5em}
.dh-buttons button{min-height:0;padding:.15em .8em;font-size:1em}
.dh-note{margin:0;color:#f4cf57}
.dh h4{margin:.25em 0 0;font-size:1em;color:#bcdff6;font-weight:600}
.dh-list{display:flex;flex-direction:column;gap:.25em;margin:0;padding:0;list-style:none}
.dh-row{display:flex;gap:.7em;align-items:center}
.dh-row button{flex:none;min-width:2.8em;min-height:2.1em;padding:0 .6em;font-size:1.15em;font-weight:700}
.dh-name{font-weight:600;color:#fff}
.dh-why{color:#c9d6dc}
.dh-kind{color:#8fb3c2;font-size:.92em}
.dh-muted{margin:0;color:#9fb4be}
`;

// Text sizes of the panel. With no choice made yet, a wide screen (a TV or monitor) starts one step larger.
// On the 4K TV the game's own buttons are about 1.6 times this panel's base size, so a wide screen starts there.
const SIZES = [['A', 1], ['A+', 1.55], ['A++', 2], ['A+++', 2.5]];
function textSize(doc) {
  const saved = Number(remember('deck-helper-size'));
  if (Number.isInteger(saved) && saved >= 0 && saved < SIZES.length && remember('deck-helper-size') !== null) return saved;
  const width = doc.documentElement?.clientWidth || globalThis.innerWidth || 0;
  return width >= 1100 ? 1 : 0;
}

function ensureStyle(doc) {
  if (doc.getElementById('deck-helper-style')) return;
  const style = doc.createElement('style');
  style.id = 'deck-helper-style';
  style.textContent = STYLE;
  (doc.head || doc.documentElement).append(style);
}

const el = (doc, tag, className, text) => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

function remember(name, value) {
  try {
    if (value === undefined) return globalThis.localStorage?.getItem(name);
    globalThis.localStorage?.setItem(name, value);
  } catch { /* storage can be unavailable; the panel then just starts open */ }
  return null;
}

/** Loads a file of the game itself (same origin). Null when the game does not allow it or it takes too long. */
async function gameModule(name) {
  try {
    const url = new URL(name, globalThis.document?.baseURI || globalThis.location?.href).href;
    return await Promise.race([import(url), new Promise(resolve => setTimeout(() => resolve(null), 8000))]);
  } catch {
    return null;
  }
}

/**
 * The mod's entry point. It registers its parts at once and returns nothing, so the game's start never waits
 * for it; `deckHelper.ready` resolves when the game's family names and effect tags have been added.
 */
export default function deckHelper(db) {
  let data = prepareData();
  let caches = newCaches();
  let last = { signature: null, result: null };
  const perCall = new WeakMap();   // the game makes one ctx per filter pass, sort pass or draw

  deckHelper.ready = Promise.all([gameModule('archetype-names.js'), gameModule('card-genres.js')]).then(([archetypes, genres]) => {
    if (!archetypes && !genres) return;
    data = prepareData({ archetypes: archetypes?.ARCHETYPES || [], cardGenres: genres?.CARD_GENRES || {} });
    caches = newCaches();
    last = { signature: null, result: null };
  });

  // ctx.cards() rebuilds every card of the collection, so it is asked once per pass, and the analysis itself
  // is redone only when the collection or the deck has changed.
  const current = ctx => {
    let result = perCall.get(ctx);
    if (result) return result;
    const cards = ctx.cards();
    const signature = `${data.version}|${cards.map(c => `${c.id}${c.inDeck ? '+' : '-'}`).join(',')}`;
    if (last.signature !== signature) last = { signature, result: analyse(cards, data, caches) };
    result = last.result;
    perCall.set(ctx, result);
    return result;
  };

  db.addTab({
    id: 'suggested',
    label: 'Suggested',
    title: 'Cards you own that fit this deck',
    filter: (card, ctx) => !card.inDeck && (current(ctx).scores.get(card.index) ?? -Infinity) >= SUGGEST_AT,
  });

  db.addSort({
    id: 'fit',
    label: 'Best fit',
    compare: (a, b, ctx) => {
      const scores = current(ctx).scores;
      const x = scores.get(a.index) ?? 0, y = scores.get(b.index) ?? 0;
      return x === y ? 0 : y > x ? 1 : -1;
    },
  });

  db.addSection({
    id: 'panel',
    title: 'Deck Helper',
    where: 'top',
    render(root, ctx) { draw(root, ctx, current); },
  });
}

/** Fills the panel. Hide and More redraw only the panel, so the card grid keeps its place. */
function draw(root, ctx, current) {
  const doc = root.ownerDocument;
  ensureStyle(doc);
  root.textContent = '';
  const { profile, advice, suggestions, cuts } = current(ctx);
  const open = remember('deck-helper-open') !== '0';
  const more = remember('deck-helper-more') === '1';
  const again = () => draw(root, ctx, current);
  const size = textSize(doc);
  const box = el(doc, 'div', 'dh');
  box.style?.setProperty?.('--dh-scale', String(SIZES[size][1]));

  const top = el(doc, 'div', 'dh-top');
  top.append(el(doc, 'span', 'dh-count',
    `Main deck ${profile.size}: ${profile.monsters} monsters (${profile.oneTribute + profile.twoTribute} need Tributes), ${profile.spells} Spells, ${profile.traps} Traps`));
  const buttons = el(doc, 'span', 'dh-buttons');
  const button = (label, title, onClick) => {
    const b = el(doc, 'button', '', label);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', onClick);
    buttons.append(b);
  };
  if (open && !ctx.readOnly) button(more ? 'Less' : 'More', more ? 'Show the short list' : 'Show every note, more suggestions and cards you might cut', () => { remember('deck-helper-more', more ? '0' : '1'); again(); });
  if (open) button(`Text ${SIZES[size][0]}`, 'Change the size of the Deck Helper text', () => { remember('deck-helper-size', String((size + 1) % SIZES.length)); again(); });
  button(open ? 'Hide' : `Show (${suggestions.length} suggested)`, open ? 'Fold the Deck Helper away' : 'Open the Deck Helper', () => { remember('deck-helper-open', open ? '0' : '1'); again(); });
  top.append(buttons);
  box.append(top);

  if (open) {
    for (const note of advice.notes.slice(0, more ? 5 : 2)) box.append(el(doc, 'p', 'dh-note', note));
    if (ctx.readOnly) {
      box.append(el(doc, 'p', 'dh-muted', 'This duelist plays a fixed deck, so there is nothing to change.'));
    } else {
      box.append(el(doc, 'h4', '', 'Cards you own that fit this deck'));
      if (suggestions.length) box.append(list(doc, ctx, suggestions.slice(0, more ? 8 : 3), '+', 'Add to the deck', c => ctx.add(c.index)));
      else box.append(el(doc, 'p', 'dh-muted', profile.size ? 'Nothing else you own stands out for this deck.' : 'Put a few cards in the deck first.'));
      if (more && cuts.length && profile.size >= 12) {
        box.append(el(doc, 'h4', '', 'Cards you might cut'));
        box.append(list(doc, ctx, cuts.slice(0, 4), '\u2212', 'Take out of the deck', c => ctx.remove(c.index)));
      }
    }
  }
  root.append(box);
}

function list(doc, ctx, items, sign, title, act) {
  const ul = el(doc, 'ul', 'dh-list');
  for (const item of items) {
    const row = el(doc, 'li', 'dh-row');
    const button = el(doc, 'button', '', sign);
    button.type = 'button';
    button.title = `${title}: ${item.card.name}`;
    button.setAttribute('aria-label', `${title}: ${item.card.name}`);
    button.addEventListener('click', async () => {
      // The game redraws this panel itself after the deck changes; when the game refuses the change
      // (a copy limit, a fixed deck) nothing is redrawn, so the button comes back.
      button.disabled = true;
      try { await act(item.card); } catch (error) { ctx.toast(`Deck Helper: ${error?.message || error}`); }
      button.disabled = false;
    });
    const words = el(doc, 'span');
    words.append(el(doc, 'span', 'dh-name', item.card.name), ' ');
    words.append(el(doc, 'span', 'dh-kind', describe(item.card)), ' ');
    const why = item.reasons.filter(r => (sign === '+' ? r.points > 0 : r.points < 0)).slice(0, 2).map(r => r.text);
    words.append(el(doc, 'span', 'dh-why', why.length ? `\u2014 ${why.join('. ')}.` : ''));
    row.append(button, words);
    ul.append(row);
  }
  return ul;
}

function describe(card) {
  if (!isMonster(card)) return `(${card.kind})`;
  const stat = n => (n < 0 ? '?' : n);
  return `(Level ${card.level}, ${stat(card.atk)}/${stat(card.def)})`;
}
