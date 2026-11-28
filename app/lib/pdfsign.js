// The signature page added to the end of a signed health guarantee (migrations/0105).
//
// When a family signs a breeder's guarantee and it is a PDF, the signed copy is the breeder's file as
// it was sent with one more page after it, which names the puppy, the breeder, who signed, the email
// the link went to, when it was sent and signed, and the file's SHA-256. The page is added in an
// incremental update (lib/pdfrotate.js), so the breeder's own pages are never rewritten and every
// byte of the original stays at the start of the copy. Staff print it to give the breeder a paper
// copy (the client, 2026-11-28), and the family and breeder can save or print the same file.
//
// An encrypted file is refused, because the page's text would have to be encrypted with the file's
// key. The caller then shows the same details as a printable page beside the original instead.

import { openPdf, appendUpdate, nextNum, PdfError } from './pdfrotate.js';

const PAGE_W = 612, PAGE_H = 792, MARGIN = 64;

// WinAnsiEncoding for the characters a name or a business name may carry beyond Latin-1.
const WIN = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

/** Text as a PDF literal string in WinAnsiEncoding. A character it cannot show becomes "?". */
export function pdfString(text) {
  let out = '(';
  for (const ch of String(text).normalize('NFC')) {
    let code = WIN[ch] ?? ch.codePointAt(0);
    if (code > 0xff || (code < 0x20) || (code >= 0x7f && code < 0xa0 && !Object.values(WIN).includes(code))) code = 0x3f;
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code > 0x7e) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(code);
  }
  return `${out})`;
}

/** Break text into lines that fit width points at size, by an average Helvetica width. */
function wrap(text, size, width) {
  const max = Math.max(10, Math.floor(width / (size * 0.52)));
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if ((line + ' ' + word).length <= max) line += ' ' + word;
      else { lines.push(line); line = word; }
      while (line.length > max) { lines.push(line.slice(0, max)); line = line.slice(max); }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * The page's drawing operators. blocks is a list of { heading } or { label, value } or { text },
 * drawn top to bottom.
 */
export function pageContent(title, blocks) {
  const ops = ['BT'];
  let y = PAGE_H - MARGIN - 22;
  const line = (font, size, x, text) => { ops.push(`/${font} ${size} Tf 1 0 0 1 ${x} ${y.toFixed(1)} Tm ${pdfString(text)} Tj`); };
  line('F2', 20, MARGIN, title);
  y -= 34;
  const width = PAGE_W - MARGIN * 2;
  for (const b of blocks) {
    if (b.label) {
      line('F2', 9, MARGIN, b.label.toUpperCase());
      y -= 15;
      for (const l of wrap(b.value, 12, width)) { line('F1', 12, MARGIN, l); y -= 16; }
      y -= 8;
    } else if (b.text) {
      for (const l of wrap(b.text, 10, width)) { line('F1', 10, MARGIN, l); y -= 14; }
      y -= 8;
    }
  }
  ops.push('ET');
  return ops.join('\n');
}

/**
 * The breeder's PDF with the signature page added at the end. Throws PdfError for a file the page
 * cannot be added to, such as an encrypted one.
 */
export async function addSignaturePage(bytes, title, blocks) {
  const pdf = await openPdf(bytes);
  if (pdf.trailer.Encrypt) throw new PdfError('encrypted');
  const pagesRef = pdf.root.Pages;
  if (!pagesRef || pagesRef.ref == null) throw new PdfError('page tree is not an object');
  const pages = await pdf.get(pagesRef);
  if (!pages || !pages.value || !pages.value.__dict) throw new PdfError('no page tree');
  const n = nextNum(pdf);
  const [regular, bold, content, page] = [n, n + 1, n + 2, n + 3];
  const objects = [];
  const draw = pageContent(title, blocks);
  objects.push({ num: regular, gen: 0, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' });
  objects.push({ num: bold, gen: 0, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>' });
  objects.push({ num: content, gen: 0, body: `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream` });
  // Its own size and no turn, whatever the breeder's pages inherit from the tree.
  objects.push({
    num: page, gen: 0,
    body: `<< /Type /Page /Parent ${pagesRef.ref} ${pagesRef.gen} R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Rotate 0 /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`,
  });
  // The tree's root gets the page at the end of its Kids and one more in its Count. Its other keys
  // are written back exactly as they were.
  let text = pages.text;
  const count = Number(pages.value.Count) || pdf.pages.length;
  if (Array.isArray(pages.value.Kids)) {
    if (!/\/Kids\s*\[/.test(text)) throw new PdfError('page tree Kids not found');
    text = text.replace(/\/Kids\s*\[([^\]]*)\]/, (m, inner) => `/Kids [${inner.trim()} ${page} 0 R]`);
  } else if (pages.value.Kids && pages.value.Kids.ref != null) {
    const kids = await pdf.get(pages.value.Kids);
    if (!kids || !Array.isArray(kids.value)) throw new PdfError('page tree Kids not an array');
    objects.push({ num: kids.num, gen: kids.gen, body: `[${kids.text.replace(/^\[|\]$/g, '').trim()} ${page} 0 R]` });
  } else {
    throw new PdfError('page tree has no Kids');
  }
  if (/\/Count\s+\d+/.test(text)) text = text.replace(/\/Count\s+\d+/, `/Count ${count + 1}`);
  else throw new PdfError('page tree Count not found');
  objects.push({ num: pages.num, gen: pages.gen, body: text });
  return appendUpdate(pdf, objects);
}

/** How many pages a PDF has, for the tests and the signing page. */
export async function pageCount(bytes) {
  return (await openPdf(bytes)).pages.length;
}
