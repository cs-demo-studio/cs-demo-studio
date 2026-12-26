// "Pictures per second" in the Settings dialog: how often the view is drawn while something moves.
import { PICTURE_RATES, pictureRate, setPictureRate } from '../app/pictures.ts';
import { h } from './dom.ts';

const text = (rate: number): string => (rate ? String(rate) : 'As fast as the screen');

/** The row for the dialog; save() keeps what is picked (the dialog calls it on OK). */
export function pictureRateRow(): { el: HTMLElement; save(): void } {
  const now = pictureRate();
  const select = h('select.vg-select', {
    title: 'The view draws at most this many pictures a second while a demo plays or the camera moves. Fewer are less work for the graphics card. Videos you export have their own frame rate.',
  }, ...PICTURE_RATES.map((r) => h('option', { value: String(r), selected: r === now }, text(r))));
  return {
    el: h('div.settings-files', null,
      h('label.settings-rate', null, 'Pictures per second', select),
      h('div.vg-label-dim', null, 'in the view, not in videos')),
    save: () => setPictureRate(Number(select.value)),
  };
}
