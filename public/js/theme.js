// Runs before the page is drawn, so that a dark choice never flashes white.
// The choice is 'light', 'dark' or 'phone', and is kept on this device.
(() => {
  const phone = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try {
      return localStorage.getItem('theme') ?? 'light';
    } catch {
      return 'light';
    }
  };
  let choice = read();
  const show = () => {
    const dark = choice === 'dark' || (choice === 'phone' && phone.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]').content = dark ? '#1c1418' : '#ffffff';
  };
  phone.addEventListener('change', show);
  window.theme = {
    get: () => choice,
    set: (next) => {
      choice = next;
      try {
        localStorage.setItem('theme', next);
      } catch {
        /* private window */
      }
      show();
    },
  };
  show();
})();
