// A picture for every type of spending, drawn as lines on a 24 by 24 grid.
import { plain } from '../shared/money.js';

const round = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
export const PICTURES = {
  cart: `M3 5h3l2 10h10l2-7H7${round(9.5, 19, 1.3)}${round(16.5, 19, 1.3)}`,
  fork: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7M17 14c-2.500 0-3-2-3-5s1.200-6 3-6z',
  cup: 'M5 9h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5zM17 11h1.500a2.500 2.500 0 0 1 0 5H17M9 3v3M13 3v3',
  care: 'M12 20c-5 0-8-3-9-8 3 0 5 1 6.500 2.500C9.500 10 10.500 7 12 4c1.500 3 2.500 6 2.500 10.500C16 13 18 12 21 12c-1 5-4 8-9 8z',
  cross: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
  gym: 'M3 10v4M6 7v10M18 7v10M21 10v4M6 12h12',
  bag: 'M5 8h14l1 13H4zM9 11V6a3 3 0 0 1 6 0v5',
  ticket: 'M3 7h18v4a1.500 1.500 0 0 0 0 3v4H3v-4a1.500 1.500 0 0 0 0-3zM14 7v11',
  plane: 'M3 11l18-7-6 17-4-7z',
  car: 'M4 12l2-6h12l2 6v6H4zM4 12h16M7 18v2M17 18v2M7.500 15h1M15.500 15h1',
  gift: 'M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-5 0-5-4-2.500-4S12 7 12 7zM12 7c5 0 5-4 2.500-4S12 7 12 7z',
  heart: 'M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z',
  home: 'M4 11l8-7 8 7v10H4zM10 21v-6h4v6',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  phone: 'M7 3h10v18H7zM11 18h2',
  repeat: 'M4 11a7 7 0 0 1 13-3l2 2M19 5v5h-5M20 13a7 7 0 0 1-13 3l-2-2M5 19v-5h5',
  bottle: 'M10 3h4v4l3 3v11H7V10l3-3zM7 14h10',
  tool: 'M14 7a4 4 0 0 1 5-4l-2.500 2.500 2 2L21 5a4 4 0 0 1-5 5l-8.500 8.500a2 2 0 0 1-3-3L13 7',
  book: 'M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14',
  shield: 'M12 3l8 3v6c0 5-3 8-8 9-5-1-8-4-8-9V6z',
  up: 'M3 18l6-6 4 4 8-9M15 7h6v6',
  coin: `${round(12, 12, 9)}M12 7v10M15 9c-1-1-5-1-5 1s5 1 5 3-4 2-6 1`,
  toy: `${round(12, 14, 6)}${round(6.5, 7.5, 2.5)}${round(17.5, 7.5, 2.5)}M10 13v.5M14 13v.5`,
  case: 'M3 8h18v12H3zM9 8V4h6v4M3 13h18',
  box: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9',
  horn: 'M4 10v5h4l9 4V6l-9 4zM20 10v5M8 15v5h3',
  people: `${round(9, 8, 3.5)}M2.500 20c0-4 2.500-6 6.500-6s6.500 2 6.500 6M15.500 5a3.500 3.500 0 0 1 0 6.500M18 14.500c2.300.700 3.500 2.500 3.500 5.500`,
  laptop: 'M5 5h14v10H5zM2 19h20',
  paper: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  down: 'M12 4v14M6 12l6 6 6-6',
  tag: `M4 4h8l9 9-8 8-9-9z${round(8.5, 8.5, 1)}`,
  camera: `M3 7h5l2-3h4l2 3h5v13H3z${round(12, 13, 4)}`,
};

const NAMES = {
  cart: 'groceries',
  fork: 'food, eating out, meals, food & drink',
  cup: 'cafés & bars',
  care: 'self-care, wellbeing',
  cross: 'medical, medicine, health, check-ups',
  gym: 'fitness, gym',
  bag: 'shopping',
  ticket: 'joy, entertainment, fun, outings, events',
  plane: 'travel',
  car: 'transport, shipping',
  gift: 'giving, gifts',
  heart: 'parents, charity',
  home: 'essentials, home, rent',
  bolt: 'home bills, bills',
  phone: 'phone',
  repeat: 'subscriptions',
  bottle: 'home supplies, laundry & home',
  tool: 'repairs',
  book: 'growth, courses, books, school fees, education fund',
  shield: 'safety, emergency fund, insurance, reserve, reserve fund',
  up: 'future, investment, retirement',
  coin: 'saving',
  toy: 'children, childcare, toys & clothes',
  case: 'operations',
  box: 'stock, goods, packaging',
  horn: 'marketing, ads, content',
  people: 'people, salaries, freelancers',
  laptop: 'tools, software, equipment',
  paper: 'tax',
};
const BY_NAME = new Map(
  Object.entries(NAMES).flatMap(([picture, names]) => names.split(', ').map((n) => [plain(n), picture])),
);

// The first of these names that has a picture. A label the person made takes
// the picture of its wallet.
export const pictureOf = (...names) => names.map((n) => n && BY_NAME.get(plain(n))).find(Boolean) ?? 'tag';
