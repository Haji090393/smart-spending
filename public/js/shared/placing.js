// Finds where a spending belongs from the words that describe it.
import { learnedLabel, suggestLabel } from './labels.js';
import { plain } from './money.js';
import { byPosition, scopeOf } from './plan.js';

// The ways to name an objective. "company" could be part of a shop's name, so
// it only counts after "for".
const NAMES = {
  personal: 'personal|ca nhan',
  family: 'family|gia dinh',
  business: 'business|kinh doanh',
};

const AFTER_FOR = { business: 'company|cong ty|cty', family: 'nha', personal: 'me|myself|minh' };

const FOR = 'for|cho';

const NOT_NAMES = /\b(family mart|business class|personal trainer)\b/g;

const flat = (text) =>
  plain(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// Finds the objective a message names, wherever it is: "business 200k ads" or
// "2tr lunch for business". One the person doesn't have is ignored.
export function takeObjective(text, objectives) {
  const words = flat(text).replace(NOT_NAMES, ' ');
  const at = (kind) => {
    const spots = [
      `\\b(?:${FOR})(?: my| the)? (?:${NAMES[kind]}|${AFTER_FOR[kind]})\\b`,
      `\\b(?:${NAMES[kind]})\\b`,
    ].map((p) => words.search(new RegExp(p)));
    // "for business" says more than the word alone.
    return spots[0] >= 0 ? spots[0] : spots[1] >= 0 ? 1000 + spots[1] : Infinity;
  };
  const [first] = objectives
    .map((o) => ({ o, at: at(o.kind) }))
    .filter((x) => x.at < Infinity)
    .sort((a, b) => a.at - b.at);
  return first?.o ?? null;
}

// Words that say a spending was a treat, or for a friend or relative. Without
// accents, "moi" is also "new" and "cho" is also "market", so a person must
// follow. "With a friend" is left out: the person may have paid only their part.
const PERSON =
  'me|mum|mom|ma|bo|bo me|ba me|ban|ban be|em|anh|chi|ong|ba ngoai|ba noi|ong ba|co|di|chu|bac|chau|nguoi yeu|dong nghiep';

const GIVEN = new RegExp(
  `\\b(treat|treated|treating)\\b|\\bfor (my |a |our )?(mom|mum|mother|dad|father|parents|friends?|sister|brother|grandma|grandpa|aunt|uncle|cousin|niece|nephew|colleagues?)\\b|\\b(moi|dai|bao|cho|tang|bieu) (${PERSON})\\b`,
);

export function saysGiven(text) {
  const accents = String(text ?? '')
    .normalize('NFC')
    .toLowerCase();
  if (/(?<!\p{L})mời(?!\p{L})|(?<!ưu )(?<!\p{L})đãi(?!\p{L})/u.test(accents)) return true;
  // With accents, "mới", "dài", "chợ" and "bán" are other words.
  return GIVEN.test(
    flat(
      accents.replace(
        /(?<!\p{L})(mới|dài|dại|chợ|chờ|báo|bào|bán|bàn|bạn hàng|cổ|cỏ|đi|chỉ)(?!\p{L})/gu,
        'x',
      ),
    ),
  );
}

// Whether a new spending with this note starts as paid for someone else.
export const givenFor = (note, scope, label_id) =>
  saysGiven(note) && scope.isGiven({ given: true, label_id, objective_id: scope.objective.id });

// Bills of the whole home start in Family, for a person who has it.
const HOME = /\b(tien nuoc|cap nuoc|water bill)\b/;

// Where a spending belongs: the objective it names, else what was chosen
// before for the same words, else the main objective, else any that fits.
// guessed: the label came from a keyword, not from the person.
export function placeFor(note, data, history = []) {
  const named = takeObjective(note, data.objectives);
  if (named) {
    const scope = scopeOf(data, named.id);
    const label_id = suggestLabel(note, scope.labels, history);
    return { scope, label_id, guessed: Boolean(label_id) && !learnedLabel(note, scope.labels, history) };
  }
  const main = scopeOf(data);
  const all = [
    main,
    ...[...data.objectives]
      .sort(byPosition)
      .slice(1)
      .map((o) => scopeOf(data, o.id)),
  ];
  const known = learnedLabel(
    note,
    all.flatMap((s) => s.labels),
    history,
  );
  if (known)
    return { scope: all.find((s) => s.labels.some((l) => l.id === known)), label_id: known, guessed: false };
  const family = HOME.test(flat(note)) && all.find((s) => s.objective.kind === 'family');
  for (const scope of family ? [family, ...all] : all) {
    const label_id = suggestLabel(note, scope.labels);
    if (label_id) return { scope, label_id, guessed: true };
  }
  return { scope: main, label_id: null, guessed: false };
}
