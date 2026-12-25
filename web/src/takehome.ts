import * as api from './api.js';
import type { RunData } from './data.js';
import { escape } from './metrics.js';

/** The buttons on a card that bring an option into the person's own project. */
export async function takeHome(el: HTMLElement, run: RunData): Promise<void> {
  const button = el.closest<HTMLButtonElement>('.take button');
  const box = button?.closest<HTMLElement>('.take');
  if (!button || !box) return;
  const what = { run: run.runId, decision: run.decision, option: box.dataset.option! };
  const say = box.querySelector('p')!;
  const act = async (work: () => Promise<string>): Promise<void> => {
    for (const b of box.querySelectorAll('button')) b.disabled = true;
    say.className = '';
    try {
      say.innerHTML = await work();
    } catch (err) {
      say.className = 'error';
      say.textContent = err instanceof Error ? err.message : String(err);
    }
    for (const b of box.querySelectorAll('button')) b.disabled = false;
  };
  if ('apply' in button.dataset) {
    // files in someone's project change: that takes a second click
    if (!('sure' in button.dataset)) {
      button.dataset.sure = '';
      button.textContent = 'Yes, change my files';
      return;
    }
    await act(async () => {
      const done = await api.apply(what);
      button.remove();
      return `<b>Done.</b> ${done.files.map((f) => `<code>${escape(f)}</code>`).join(' ')}${done.install ? '<br>Now run <code>npm install</code>.' : ''}<br><small>Old versions: ${escape(done.backup)}</small>`;
    });
  } else if ('elsewhere' in button.dataset) {
    say.className = '';
    say.innerHTML = '<label>New folder<input spellcheck="false" autocomplete="off"></label><button type="button" class="big" data-save>Save</button>';
    const input = say.querySelector('input')!;
    input.value = `${run.project!.path}-${what.option}`;
    input.focus();
  } else if ('save' in button.dataset) {
    const folder = say.querySelector('input')!.value.trim();
    await act(async () => {
      await api.save(what, folder);
      return `<b>Saved.</b> <code>${escape(folder)}</code>`;
    });
  }
}
