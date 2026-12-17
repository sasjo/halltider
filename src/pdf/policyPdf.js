// PDF of the hall-time policy (markdown) in A4 portrait, optionally with the appendix.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { marked } from 'marked';

const M = 20;
const FOOT = 18; // bottom margin (room for the footer)
const NAVY = [8, 33, 92];
const YELLOW = [253, 227, 33];
const INK = [34, 40, 56];
const MUTED = [75, 85, 99]; // explanatory notes under a table
const ZEBRA = [238, 242, 250];
const HEADING = { 1: [20, 9], 2: [14, 7], 3: [11.5, 4] };

/** Cleans finished text (entities, arrows, non-breaking spaces). Markdown has already been parsed into tokens. */
function plain(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/→/g, 'till').replace(/↔/g, '<->')
    .replace(/\s+/g, ' ')
    .trim();
}

// Line break from <br> in the markdown; kept as a marker until we know if the text is a table cell.
const BR = '\u0001';

// Inline tokens to plain text. Escape tokens (\*) give literal characters.
function rawInline(t) {
  switch (t.type) {
    case 'br': return BR;
    case 'escape': return t.text ?? '';
    case 'codespan': return t.text ?? '';
    case 'html': return /^<br\s*\/?>$/i.test(t.raw ?? '') ? BR : '';
    default:
      if (t.tokens && t.tokens.length) return t.tokens.map(rawInline).join('');
      return t.text ?? t.raw ?? '';
  }
}
/** Plain text of a token. `breaks`: keep <br> as a newline (table cells), otherwise a space. */
function inlineText(tok, { breaks = false } = {}) {
  const text = tok.tokens && tok.tokens.length ? plain(tok.tokens.map(rawInline).join('')) : plain(tok.text ?? tok.raw);
  return text.replace(new RegExp(` ?${BR} ?`, 'g'), breaks ? '\n' : ' ');
}

/**
 * Builds the policy PDF. `logoDataUrl` (PNG as data URL) is optional; without it no logo is drawn.
 * `appendix` (markdown) is optional and starts on a new page with its own title.
 */
export function buildPolicyPdf(markdown, { logoDataUrl, appendix } = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const textW = W - 2 * M;
  let y = M;

  // Inside <div class="table-notes">: explanatory text under a table, drawn smaller and grey.
  let note = false;
  const bodySize = () => (note ? 8.5 : 10);
  const ensure = (h) => { if (y + h > H - FOOT) { doc.addPage(); y = M; } };
  const ink = () => doc.setTextColor(...(note ? MUTED : INK));

  function paragraph(text, { x = M, size = bodySize(), style = 'normal', gap = note ? 1.8 : 2.5, width = textW - (x - M), color = note ? MUTED : INK } = {}) {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lh = size * 0.45;
    const lines = doc.splitTextToSize(text, width);
    for (const l of lines) {
      ensure(lh);
      y += lh;
      doc.text(l, x, y);
    }
    y += gap;
    ink();
  }

  function titleBlock(text) {
    const size = 24;
    const logo = 30;
    if (logoDataUrl) {
      try { doc.addImage(logoDataUrl, 'PNG', M, y, logo, logo); } catch { /* drawn without logo */ }
    }
    const tx = logoDataUrl ? M + logo + 7 : M;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(size);
    doc.setTextColor(...NAVY);
    const lines = doc.splitTextToSize(text, W - M - tx);
    const lh = size * 0.42;
    const blockH = lines.length * lh;
    let ty = y + (logo - blockH) / 2 + lh * 0.8;
    for (const l of lines) { doc.text(l, tx, ty); ty += lh; }
    y += logo + 4;
    doc.setFillColor(...YELLOW);
    doc.rect(M, y, textW, 1.2, 'F');
    y += 7;
    ink();
  }

  let first = true;
  function heading(tok) {
    const text = inlineText(tok);
    if (tok.depth === 1 && first) { titleBlock(text); return; }
    const [size, before] = HEADING[Math.min(tok.depth, 3)];
    y += before;
    ensure(size * 0.45 + 14);
    if (tok.depth === 2) {
      doc.setFillColor(...YELLOW);
      doc.rect(M, y - 0.5, 1.6, size * 0.42 + 1.5, 'F');
      paragraph(text, { x: M + 4.5, size, style: 'bold', gap: 3, color: NAVY });
    } else {
      paragraph(text, { size, style: 'bold', gap: 2.5, color: NAVY });
    }
  }

  function list(tok, depth) {
    const x0 = M + 2 + depth * 6;
    tok.items.forEach((item, i) => {
      const marker = tok.ordered ? `${(Number(tok.start) || 1) + i}.` : '•';
      let firstChild = true;
      for (const child of item.tokens) {
        if (child.type === 'list') { list(child, depth + 1); continue; }
        if (child.type === 'space') continue;
        const t = inlineText(child);
        if (!t) continue;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(bodySize());
        ink();
        const lines = doc.splitTextToSize(t, textW - (x0 - M) - 7);
        lines.forEach((l, li) => {
          const lh = bodySize() * 0.46;
          ensure(lh);
          y += lh;
          if (firstChild && li === 0) {
            if (tok.ordered) { doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY); }
            doc.text(marker, x0, y);
            doc.setFont('helvetica', 'normal'); ink();
          }
          doc.text(l, x0 + 7, y);
        });
        y += 1.3;
        firstChild = false;
      }
    });
    if (depth === 0) y += 2;
  }

  function table(tok) {
    ensure(24);
    y += 1;
    // The first two columns (age group, sessions per week) only break where the markdown has <br>.
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const body = tok.rows.map((r) => r.map((c) => inlineText(c, { breaks: true })));
    const colWidth = (i) => Math.max(...body.map((r) => Math.max(...r[i].split('\n').map((l) => doc.getTextWidth(l))))) + 6.5;
    autoTable(doc, {
      startY: y,
      head: [tok.header.map((c) => inlineText(c))],
      body,
      margin: { left: M, right: M, bottom: FOOT },
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: { top: 2.6, bottom: 2.6, left: 3, right: 3 }, textColor: INK, valign: 'middle' },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: ZEBRA },
      columnStyles: { 0: { minCellWidth: colWidth(0) }, 1: { minCellWidth: colWidth(1) } },
      rowPageBreak: 'avoid',
    });
    y = doc.lastAutoTable.finalY + 6;
  }

  function render(tokens) {
    for (const tok of tokens) {
      switch (tok.type) {
        case 'heading': heading(tok); first = false; break;
        case 'paragraph': paragraph(inlineText(tok), { gap: 3 }); break;
        case 'list': list(tok, 0); break;
        case 'table': table(tok); break;
        case 'blockquote': render(tok.tokens); break;
        case 'hr': y += 3; break;
        case 'html':
          if (/class="table-notes"/.test(tok.raw)) note = true;
          else if (note && /<\/div>/.test(tok.raw)) { note = false; ink(); y += 2; }
          break;
        case 'code': paragraph(tok.text, { size: 9 }); break;
        case 'text': paragraph(inlineText(tok)); break;
        default: break;
      }
    }
  }

  render(marked.lexer(markdown ?? ''));
  if (appendix) {
    doc.addPage();
    y = M;
    first = true;
    render(marked.lexer(appendix));
  }

  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    doc.setFillColor(...YELLOW);
    doc.rect(M, H - 14, textW, 0.5, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...NAVY);
    doc.text('BYN Basket – Sunderby SK', M, H - 9);
    doc.text(`Sida ${p} av ${n}`, W - M, H - 9, { align: 'right' });
  }
  doc.setTextColor(0, 0, 0);
  return doc;
}
