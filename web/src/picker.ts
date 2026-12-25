import * as api from './api.js';
import { escape } from './metrics.js';

const join = (path: string, name: string): string => (/[\\/]$/.test(path) ? path : path + (path.includes('\\') ? '\\' : '/')) + name;

/** Folders of this computer as a drawer that opens under the field it belongs to. */
export class Picker {
  private field: HTMLInputElement | undefined;
  private at: api.Folder | undefined;
  /** The project, when a part of it is being picked: the drawer stays inside. */
  private inside = '';

  listen(root: HTMLElement): void {
    root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-pick], [data-go], [data-use], [data-take]');
      if (!el) return;
      const { pick, go, take } = el.dataset;
      if (pick) void this.open(root, pick);
      if (go !== undefined) void this.show(go);
      if (take !== undefined) this.choose(take);
      if ('use' in el.dataset) this.choose(this.at?.path ?? '');
    });
  }

  private async open(root: HTMLElement, id: string): Promise<void> {
    const field = root.querySelector<HTMLInputElement>(`#${id}`)!;
    const already = this.field === field && root.querySelector('.drawer');
    root.querySelector('.drawer')?.remove();
    if (already) return;
    this.field = field;
    this.inside = id === 'target' ? root.querySelector<HTMLInputElement>('#path')!.value.trim() : '';
    if (id === 'target' && !this.inside) return root.querySelector<HTMLInputElement>('#path')!.focus();
    field.parentElement!.insertAdjacentHTML('afterend', '<div class="drawer"></div>');
    await this.show(this.inside || field.value);
  }

  private async show(path: string): Promise<void> {
    const drawer = document.querySelector<HTMLElement>('.drawer');
    if (!drawer) return;
    const place = await api.folder(path, this.inside !== '').catch((err: Error) => err);
    if (place instanceof Error) {
      drawer.innerHTML = `<p class="error">${escape(place.message)}</p>${this.inside ? '' : '<button type="button" class="plain" data-go="">Start over</button>'}`;
      return;
    }
    this.at = place;
    const top = this.inside !== '' && this.relative(place.path) === '';
    const usable = this.inside ? !top : place.project;
    const tile = (kind: string, attr: string, value: string, label: string): string => `<li><button type="button" class="${kind}" data-${attr}="${escape(value)}">${escape(label)}</button></li>`;
    drawer.innerHTML = `<header>${place.up && !top ? `<button type="button" class="up" data-go="${escape(place.up)}" aria-label="Up"></button>` : ''}
      <code>${escape(this.inside ? this.relative(place.path) || '.' : place.path)}</code>${usable ? '<button type="button" class="use" data-use>Use this</button>' : ''}</header>
      <ul>${!place.up && !this.inside ? place.drives.map((d) => tile('drive', 'go', d, d)).join('') : ''}${place.folders.map((f) => tile('dir', 'go', join(place.path, f), f)).join('')}${place.files.map((f) => tile('file', 'take', join(place.path, f), f)).join('')}</ul>`;
    drawer.querySelector<HTMLElement>('.use')?.focus();
  }

  private relative(path: string): string {
    const clean = (p: string): string => p.replace(/\\/g, '/').replace(/\/$/, '');
    const [base, full] = [clean(this.inside), clean(path)];
    return full.toLowerCase().startsWith(base.toLowerCase()) ? full.slice(base.length + 1) : full;
  }

  private choose(path: string): void {
    if (!this.field) return;
    this.field.value = this.inside ? this.relative(path) : path;
    document.querySelector('.drawer')?.remove();
    const next = this.field.id === 'path' ? '#target' : '#ask';
    if (this.field.id === 'path') document.querySelector<HTMLInputElement>('#target')!.value = '';
    document.querySelector<HTMLElement>(next)!.focus();
  }
}
