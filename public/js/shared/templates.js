// The objectives there are, and the wallets and labels suggested for each.

export const KINDS = {
  personal: { name: 'Personal', hint: 'Your own income and spending' },
  family: { name: 'Family', hint: 'Home, food and children' },
  business: { name: 'Business', hint: 'Stock, marketing and costs' },
};

// name, kind, share of the month in percent, labels. After a label's name:
// "!" is a fixed cost, "?" starts unticked, "*" is the first savings target.
// The number is its share of the month in percent, for suggest.js.
const wallets = (...list) =>
  list.map(([name, kind, share, labels]) => ({
    name,
    kind,
    share,
    giving: name === 'Giving',
    labels: labels.split(', ').map((l) => {
      const [, name, mark, part] = l.match(/^(.+?)([!?*]?)(?: (\d+))?$/);
      return {
        name,
        fixed: mark === '!',
        on: mark !== '?',
        goal: mark === '*',
        share: Number(part ?? 0),
      };
    }),
  }));

export const TEMPLATES = {
  personal: wallets(
    [
      'Essentials',
      'spend',
      30,
      'Rent! 10, Home bills! 6, Phone! 2, Subscriptions! 2, Home supplies 3, Transport 7',
    ],
    ['Food', 'spend', 20, 'Groceries 8, Eating out 9, Cafés & bars 3'],
    ['Wellbeing', 'spend', 5, 'Self-care 2, Medical 2, Fitness 1'],
    ['Joy', 'spend', 10, 'Entertainment 2, Shopping 3, Fashion 3, Travel 2'],
    ['Growth', 'spend', 10, 'Courses 6, Books 2, Events? 2'],
    ['Giving', 'spend', 5, 'Gifts 1, Parents 3, Charity 1'],
    ['Safety', 'save', 10, 'Emergency fund* 10, Insurance'],
    ['Future', 'save', 10, 'Saving 5, Investment 5, Retirement?'],
  ),
  family: wallets(
    [
      'Home',
      'spend',
      30,
      'Rent! 10, Home bills! 8, Phone! 2, Subscriptions! 1, Transport 4, Home supplies 3, Repairs 2',
    ],
    ['Food', 'spend', 25, 'Groceries 18, Eating out 5, Cafés & bars 2'],
    ['Children', 'spend', 15, 'Childcare 12, Toys & clothes 3'],
    ['Wellbeing', 'spend', 5, 'Self-care 1, Medical 3, Fitness 1'],
    ['Joy', 'spend', 5, 'Entertainment 1, Outings 1, Fashion 1, Travel 1, Gifts 1'],
    ['Safety', 'save', 10, 'Emergency fund* 10, Insurance'],
    ['Future', 'save', 10, 'Saving 3, Education fund 4, Investment 3'],
  ),
  // Businesses differ too much for a useful split.
  business: wallets(
    ['Operations', 'spend', null, 'Rent!, Bills!, Meals, Transport, Repairs'],
    ['Stock', 'spend', null, 'Goods, Packaging, Shipping'],
    ['Marketing', 'spend', null, 'Ads, Content, Events?'],
    ['People', 'spend', null, 'Salaries!, Freelancers'],
    ['Tools', 'spend', null, 'Software, Equipment'],
    ['Tax', 'save', null, 'Tax'],
    ['Reserve', 'save', null, 'Reserve fund* 10'],
  ),
};
