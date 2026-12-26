// "Pictures per second" in the Settings dialog: how often the view is drawn while something moves.
import { PICTURE_RATES, pictureRate, setPictureRate } from '../app/pictures.ts';
import { h } from './dom.ts';

const text = (rate: number): string => (rate ? String(rate) : 'As fast as the screen');

/** The row for the dialog; save() keeps what is picked (the dialog calls it on OK). */
export function pictureRateRow(): { el: HTMLElement; save(): void } {
  const now = pictureRate();
  const select = h('select.vg-select', {
    title: 'About so many pictures a second are drawn while a demo plays or the camera moves, in even steps of your screen: 60 means 72 on a 144 Hz screen. Fewer are less work for the graphics card. Videos you export have their own frame rate.',
  }, ...PICTURE_RATES.map((r) => h('option', { value: String(r), selected: r === now }, text(r))));
  return {
    el: h('div.settings-files', null,
      h('label.settings-rate', null, 'Pictures per second', select),
      h('div.vg-label-dim', null, 'in the view, not in videos')),
    save: () => setPictureRate(Number(select.value)),
  };
}
