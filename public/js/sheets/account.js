// The account, the colours, and logging out.
import { auth } from '../data/db.js';
import { scope, state } from '../data/state.js';
import { beginSetup } from '../screens/setup-draft.js';
import { busy, closeSheet, h, segments, sheet } from '../ui/ui.js';

export function accountSheet() {
  sheet(
    'Account',
    h('p', { class: 'field' }, 'Signed in as ', h('b', {}, state.user.email)),
    h(
      'div',
      { class: 'block' },
      segments(
        'Colours',
        [
          ['light', 'Light'],
          ['dark', 'Dark'],
          ['phone', 'Same as phone'],
        ],
        window.theme.get(),
        window.theme.set,
      ),
    ),
    h(
      'p',
      { class: 'hint' },
      'Images are read on this device and are not uploaded or kept. Only the details you confirm are saved.',
    ),
    h(
      'div',
      { class: 'actions' },
      !state.setup &&
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              closeSheet();
              beginSetup('full', scope().objective.kind);
            },
          },
          'Run setup again',
        ),
      h(
        'button',
        {
          type: 'button',
          onclick: (e) =>
            busy(e.currentTarget, async () => {
              const { error } = await auth.signOut({ scope: 'local' });
              if (error) throw error;
              closeSheet();
            }),
        },
        'Log out',
      ),
    ),
  );
}
