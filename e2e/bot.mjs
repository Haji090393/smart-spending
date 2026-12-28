// Runs the bot with a clock that a test can move. CLOCK is a file holding how
// many milliseconds the bot's clock is ahead.
const Real = Date;
const ahead = () => { try { return Number(Deno.readTextFileSync(Deno.env.get('CLOCK'))); } catch { return 0; } };
globalThis.Date = class extends Real {
  constructor(...args) { if (args.length) super(...args); else super(Real.now() + ahead()); }
  static now() { return Real.now() + ahead(); }
};
await import('../supabase/functions/telegram/index.ts');
