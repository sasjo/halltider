// PDF of the hall-time policy (markdown) in A4 portrait.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { marked } from 'marked';

const M = 20;
const FOOT = 18; // bottom margin (room for the footer)
const NAVY = [8, 33, 92];
const YELLOW = [253, 227, 33];
const INK = [34, 40, 56];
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

// Inline tokens to plain text. Escape tokens (\*) give literal characters.
function rawInline(t) {
  switch (t.type) {
    case 'br': return ' ';
    case 'escape': return t.text ?? '';
    case 'codespan': return t.text ?? '';
    case 'html': return /^<br\s*\/?>$/i.test(t.raw ?? '') ? ' ' : '';
    default:
      if (t.tokens && t.tokens.length) return t.tokens.map(rawInline).join('');
      return t.text ?? t.raw ?? '';
  }
}
function inlineText(tok) {
  if (tok.tokens && tok.tokens.length) return plain(tok.tokens.map(rawInline).join(''));
  return plain(tok.text ?? tok.raw);
}

/**
 * Builds the policy PDF. `logoDataUrl` (PNG as data URL) is optional; without it no logo is drawn.
 */
export function buildPolicyPdf(markdown, { logoDataUrl } = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const textW = W - 2 * M;
  let y = M;

  const ensure = (h) => { if (y + h > H - FOOT) { doc.addPage(); y = M; } };
  const ink = () => doc.setTextColor(...INK);

  function paragraph(text, { x = M, size = 10, style = 'normal', gap = 2.5, width = textW - (x - M), color = INK } = {}) {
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
        doc.setFontSize(10);
        ink();
        const lines = doc.splitTextToSize(t, textW - (x0 - M) - 7);
        lines.forEach((l, li) => {
          ensure(4.6);
          y += 4.6;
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
    // Keep the first column (e.g. "Förskoleklass – åk 2") on one line.
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const firstColWidth = Math.max(...tok.rows.map((r) => doc.getTextWidth(inlineText(r[0])))) + 6.5;
    autoTable(doc, {
      startY: y,
      head: [tok.header.map((c) => inlineText(c))],
      body: tok.rows.map((r) => r.map((c) => inlineText(c))),
      margin: { left: M, right: M, bottom: FOOT },
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: { top: 2.6, bottom: 2.6, left: 3, right: 3 }, textColor: INK, valign: 'middle' },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: ZEBRA },
      columnStyles: { 0: { minCellWidth: firstColWidth } },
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
        case 'code': paragraph(tok.text, { size: 9 }); break;
        case 'text': paragraph(inlineText(tok)); break;
        default: break;
      }
    }
  }

  render(marked.lexer(markdown ?? ''));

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
