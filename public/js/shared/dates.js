// Dates are local calendar days written as YYYY-MM-DD.
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toDate = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const today = () => iso(new Date());
export const addDays = (day, n) => {
  const d = toDate(day);
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
export const weekStart = (day) => addDays(day, -((toDate(day).getDay() + 6) % 7));
export const monthStart = (day) => `${day.slice(0, 7)}-01`;
export const addMonths = (day, n) => {
  const d = toDate(monthStart(day));
  d.setMonth(d.getMonth() + n);
  return iso(d);
};
export const daysInMonth = (day) => daysBetween(monthStart(day), addMonths(day, 1));
export const formatDay = (day, options = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  toDate(day).toLocaleDateString('en-GB', options);
