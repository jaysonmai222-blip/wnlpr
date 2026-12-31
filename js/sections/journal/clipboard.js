// What a paste or a drop brings along.

import { notify } from '../../ui.js';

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
