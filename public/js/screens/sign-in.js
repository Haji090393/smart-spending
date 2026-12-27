// Logging in, creating an account and choosing a new password.
import { auth } from '../data/db.js';
import { app } from '../data/state.js';
import { field, form, h } from '../ui/ui.js';

export function authView(mode = 'login', message = '') {
  const view = document.querySelector('#view');
  document.querySelector('#tabs').hidden = true;
  document.body.classList.remove('welcoming', 'setting');
  const text = {
    login: ['Log in', 'See what you spend, and keep more of it.'],
    signup: ['Create account', 'Your spending is visible only to you.'],
    forgot: ['Send reset link', 'Enter your email to choose a new password.'],
    recover: ['Save password', 'Choose a new password.'],
  }[mode];
  const check = ({ data, error }) => {
    if (error) throw error;
    return data;
  };
  const redirect = window.location.origin;
  const swap = (to, name) =>
    h('button', { type: 'button', class: 'link', onclick: () => authView(to) }, name);
  view.replaceChildren(
    h(
      'div',
      { class: 'auth' },
      h('img', { src: '/icon.svg', alt: '' }),
      h('h1', {}, 'Smart Spending'),
      h('p', { class: 'soft' }, text[1]),
      message && h('p', { class: 'notice card', role: 'status' }, message),
      form(
        {},
        async (f) => {
          const email = f.email?.value.trim();
          const password = f.password?.value;
          if (mode === 'login') check(await auth.signInWithPassword({ email, password }));
          if (mode === 'signup') {
            const { session } = check(
              await auth.signUp({ email, password, options: { emailRedirectTo: redirect } }),
            );
            if (!session)
              authView('login', `Check ${email} for a link to confirm your account, then log in.`);
          }
          if (mode === 'forgot') {
            check(await auth.resetPasswordForEmail(email, { redirectTo: redirect }));
            authView('login', `If ${email} has an account, a reset link is on its way.`);
          }
          if (mode === 'recover') {
            const { user } = check(await auth.updateUser({ password }));
            await app.signedIn(user);
          }
        },
        mode !== 'recover' &&
          field('Email', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email' })),
        mode !== 'forgot' &&
          field(
            'Password',
            h('input', {
              name: 'password',
              type: 'password',
              required: true,
              minLength: mode === 'login' ? undefined : 8,
              autocomplete: mode === 'login' ? 'current-password' : 'new-password',
            }),
            mode !== 'login' && h('span', { class: 'hint' }, 'At least 8 characters'),
          ),
        h('button', { type: 'submit', class: 'main wide' }, text[0]),
      ),
      h(
        'div',
        { class: 'between' },
        mode === 'login'
          ? [swap('signup', 'Create an account'), swap('forgot', 'Forgot password?')]
          : swap('login', 'Back to log in'),
      ),
    ),
  );
}
