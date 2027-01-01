// What a paste, a drop or a choice of files brings along.

import { ENDINGS } from '../../data/pictures.js';
import { el, notify } from '../../app/ui.js';

/** The hidden field behind a button to add images: press it with click(). onfiles(files) has them once they are chosen. */
export function imageField(label, onfiles) {
  const field = el('input', {
    type: 'file', accept: Object.keys(ENDINGS).join(), multiple: true, hidden: true, 'aria-label': label,
    onchange: () => {
      const files = [...field.files];
      field.value = ''; // so that the same file can be chosen again
      onfiles(files);
    },
  });
  return field;
}

/** Whether a drag holds files. */
export const hasFiles = ({ dataTransfer }) => Boolean(dataTransfer?.types.includes('Files'));

/** Read at once: after the event the browser takes it all back. data: a DataTransfer. */
export const readData = (data) => ({
  html: data.getData('text/html'), text: data.getData('text/plain'), files: [...data.files],
});

/** Spreadsheets hand over a picture of the cells beside their text: there the text is meant. */
export const meansWords = ({ html, text }) => Boolean(text.trim() && html);

/** Says so when the words were taken and something beside them was not. */
export function sayLeftOut({ html, files }) {
  if (!files.length && !/<img\b|data-image=/i.test(html)) return;
  notify('The words were pasted and the picture left out. Copy the picture by itself to add it.');
}
