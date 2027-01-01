// The objectives there are, and the wallets and labels suggested for each.

export const KINDS = {
  personal: { name: 'Personal', hint: 'Your own income and spending' },
  family: { name: 'Family', hint: 'Home, food and children' },
  business: { name: 'Business', hint: 'Stock, marketing and costs' },
};

// name, kind, share of the month in percent, labels. After a label's name:
// "!" is a fixed cost, "?" starts unticked, "*" is the first savings target.
const wallets = (...list) =>
  list.map(([name, kind, share, labels]) => ({
    name,
    kind,
    share,
    giving: name === 'Giving',
    labels: labels.split(', ').map((l) => ({
      name: l.replace(/[!?*]$/, ''),
      fixed: l.endsWith('!'),
      on: !l.endsWith('?'),
      goal: l.endsWith('*'),
    })),
  }));

export const TEMPLATES = {
  personal: wallets(
    ['Essentials', 'spend', 30, 'Rent!, Home bills!, Phone!, Subscriptions!, Home supplies, Transport'],
    ['Food', 'spend', 20, 'Groceries, Eating out, Cafés & bars'],
    ['Wellbeing', 'spend', 5, 'Self-care, Medical, Fitness'],
    ['Joy', 'spend', 10, 'Entertainment, Shopping, Fashion, Travel'],
    ['Growth', 'spend', 10, 'Courses, Books, Events?'],
    ['Giving', 'spend', 5, 'Gifts, Parents, Charity'],
    ['Safety', 'save', 10, 'Emergency fund*, Insurance'],
    ['Future', 'save', 10, 'Saving, Investment, Retirement?'],
  ),
  family: wallets(
    ['Home', 'spend', 30, 'Rent!, Home bills!, Phone!, Subscriptions!, Transport, Home supplies, Repairs'],
    ['Food', 'spend', 25, 'Groceries, Eating out, Cafés & bars'],
    ['Children', 'spend', 15, 'Childcare, Toys & clothes'],
    ['Wellbeing', 'spend', 5, 'Self-care, Medical, Fitness'],
    ['Joy', 'spend', 5, 'Entertainment, Outings, Fashion, Travel, Gifts'],
    ['Safety', 'save', 10, 'Emergency fund*, Insurance'],
    ['Future', 'save', 10, 'Saving, Education fund, Investment'],
  ),
  // Businesses differ too much for a useful split.
  business: wallets(
    ['Operations', 'spend', null, 'Rent!, Bills!, Meals, Transport, Repairs'],
    ['Stock', 'spend', null, 'Goods, Packaging, Shipping'],
    ['Marketing', 'spend', null, 'Ads, Content, Events?'],
    ['People', 'spend', null, 'Salaries!, Freelancers'],
    ['Tools', 'spend', null, 'Software, Equipment'],
    ['Tax', 'save', null, 'Tax'],
    ['Reserve', 'save', null, 'Reserve fund*'],
  ),
};
