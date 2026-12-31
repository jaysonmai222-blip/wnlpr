// A plain PDF of text and pictures, one below the other, written by hand so that nothing has to be
// installed. The text is real text in Helvetica, which every reader has. That font knows only Western
// letters, so a line with any other is put in as a picture of itself.

const [WIDTH, HEIGHT, MARGIN] = [595, 842, 48]; // A4, in points
const ROOM = WIDTH - 2 * MARGIN;
const LEADING = 1.45;
const LARGEST = 1800; // px: a chart is still sharp, and the file not too large to be taken
const FACE = 'Helvetica, "Liberation Sans", Arial, sans-serif';

const BYTES = new Map(Array.from(new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i)),
  (letter, i) => [letter, i]).filter(([, i]) => i >= 32));
// Common signs have a Western spelling, which keeps their line readable as text.
const SPELT = { '−': '-', '→': '->', '←': '<-', '↑': 'up', '↓': 'down', '≥': '>=', '≤': '<=', '≈': '~', '\t': '    ' };
const plain = (text) => text.replace(/[−→←↑↓≥≤≈\t]/g, (sign) => SPELT[sign]).normalize('NFC');
const isWestern = (text) => [...text].every((letter) => BYTES.has(letter));
const quoted = (text) => `(${[...text].map((letter) => {
  const byte = BYTES.get(letter);
  if ('()\\'.includes(letter)) return `\\${letter}`;
  return byte < 127 ? letter : `\\${byte.toString(8).padStart(3, '0')}`;
}).join('')})`;

const jpeg = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('An image could not be prepared.'))), 'image/jpeg', 0.9);
});
function sheet(width, height) {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
  const brush = canvas.getContext('2d');
  brush.fillStyle = '#fff'; // a JPEG has no see-through parts
  brush.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, brush };
}

export function createPdf() {
  const pages = []; // { marks: [], pictures: Set of numbers }
  const pictures = []; // { blob, width, height }
  const { brush: ruler } = sheet(1, 1);
  let y = 0; // from the top of the page

  function turn() {
    pages.push({ marks: [], pictures: new Set() });
    y = MARGIN;
  }
  turn();
  const need = (height) => { if (y + height > HEIGHT - MARGIN && y > MARGIN) turn(); };
  const fontOf = (size, bold) => `${bold ? 'bold ' : ''}${size}px ${FACE}`;

  function wrap(text, size, bold) {
    ruler.font = fontOf(size, bold);
    // Fonts that stand in for Helvetica differ a little.
    const fits = (line) => ruler.measureText(line).width <= ROOM * 0.98;
    const lines = [];
    let line = '';
    // Each with the space after it. Not split(/(?<= )/): Safari before 16.4 cannot read the file with that in it.
    for (const word of text.match(/[^ ]* |[^ ]+$/g) ?? []) {
      if (fits(line + word.trimEnd())) {
        line += word;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const letter of word) { // a word may be longer than a line, or have no spaces at all
        if (line && !fits(line + letter)) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    }
    return [...lines, line].map((each) => each.trimEnd());
  }

  function place(blob, pixels, width, height) {
    pictures.push({ blob, ...pixels });
    const page = pages.at(-1);
    page.pictures.add(pictures.length);
    page.marks.push(`q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${MARGIN} ${(HEIGHT - y - height).toFixed(2)} cm /I${pictures.length} Do Q`);
  }

  return {
    get pages() { return pages.length; },

    /** Starts a new page unless this much is left of this one. */
    keep: need,
    space(height) { y += height; },

    async text(given, { size = 11, bold = false } = {}) {
      const height = size * LEADING;
      for (const paragraph of plain(given).split(/\r\n?|\n/)) {
        for (const line of wrap(paragraph, size, bold)) {
          need(height);
          if (line && isWestern(line)) {
            pages.at(-1).marks.push(`BT /${bold ? 'B' : 'R'} ${size} Tf ${MARGIN} ${(HEIGHT - y - size).toFixed(2)} Td ${quoted(line)} Tj ET`);
          } else if (line) {
            const scale = 3;
            ruler.font = fontOf(size, bold);
            const width = ruler.measureText(line).width + 2;
            const { canvas, brush } = sheet(width * scale, height * scale);
            brush.scale(scale, scale);
            brush.fillStyle = '#000';
            brush.font = fontOf(size, bold);
            brush.fillText(line, 0, size);
            place(await jpeg(canvas), { width: canvas.width, height: canvas.height }, width, height);
          }
          y += height;
        }
      }
    },

    async image(blob) {
      const bitmap = await createImageBitmap(blob);
      const shrink = Math.min(1, LARGEST / Math.max(bitmap.width, bitmap.height));
      const { canvas, brush } = sheet(bitmap.width * shrink, bitmap.height * shrink);
      brush.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      // Never larger than it is, nor than a page.
      const fit = Math.min(0.75, ROOM / bitmap.width, (HEIGHT - 2 * MARGIN) / bitmap.height);
      const [width, height] = [bitmap.width * fit, bitmap.height * fit];
      bitmap.close();
      need(height);
      place(await jpeg(canvas), { width: canvas.width, height: canvas.height }, width, height);
      canvas.width = canvas.height = 0;
      y += height;
    },

    finish() {
      const parts = [];
      const places = []; // where each object begins
      let at = 0;
      const write = (part) => { parts.push(part); at += part.size ?? part.length; }; // all text here is ASCII
      const object = (number, ...content) => {
        places[number] = at;
        write(`${number} 0 obj\n`);
        content.forEach(write);
        write('\nendobj\n');
      };
      const firstPicture = 5;
      const firstPage = firstPicture + pictures.length;
      const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;

      write('%PDF-1.4\n');
      object(1, '<< /Type /Catalog /Pages 2 0 R >>');
      object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstPage + 2 * i} 0 R`).join(' ')}] >>`);
      object(3, font('Helvetica'));
      object(4, font('Helvetica-Bold'));
      pictures.forEach(({ blob, width, height }, i) => object(firstPicture + i,
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>\nstream\n`,
        blob, '\nendstream'));
      pages.forEach((page, i) => {
        const number = firstPage + 2 * i;
        const used = [...page.pictures].map((each) => `/I${each} ${firstPicture + each - 1} 0 R`).join(' ');
        const marks = page.marks.join('\n');
        object(number, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /R 3 0 R /B 4 0 R >> /XObject << ${used} >> >> /Contents ${number + 1} 0 R >>`);
        object(number + 1, `<< /Length ${marks.length} >>\nstream\n${marks}\nendstream`);
      });
      const start = at;
      write(`xref\n0 ${places.length}\n0000000000 65535 f \n`);
      for (const each of places.slice(1)) write(`${String(each).padStart(10, '0')} 00000 n \n`);
      write(`trailer\n<< /Size ${places.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
      return new Blob(parts, { type: 'application/pdf' });
    },
  };
}
