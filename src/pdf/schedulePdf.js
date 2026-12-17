// PDF export of the schedule: a weekly grid per hall, a policy table and a list of swaps.
import { listExtras, changesSinceBase } from '../core/history.js';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DAYS, DAY_NAMES, parseTime, formatTime, compareTeams } from '../core/model.js';
import { teamColor, textColorOn } from '../core/colors.js';

const MARGIN = 10;
const TIME_COL_W = 13;
const HEAD_H = 6;
const UNAVAILABLE = '#d9d9d9';
const LOCKED = '#6b6b6b';
const OPEN = '#1e3a8a';
const GRID = '#b0b0b0';

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const fill = (doc, hex) => doc.setFillColor(...hexToRgb(hex));
const textCol = (doc, hex) => doc.setTextColor(...hexToRgb(hex));

function dateText(state) {
  const raw = state.meta?.updatedAt;
  const d = raw ? String(raw).slice(0, 10) : new Date().toISOString().slice(0, 10);
  const version = state.meta?.version;
  return `${d}${version != null ? `  |  Version ${version}` : ''}`;
}

function pageHeader(doc, title, state, logo) {
  if (logo) {
    try { doc.addImage(logo, 'PNG', doc.internal.pageSize.getWidth() - MARGIN - 14, 5, 14, 14); } catch { /* without logo */ }
  }
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(title, MARGIN, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 90, 90);
  doc.text(dateText(state), MARGIN, 19.5);
  doc.setTextColor(0, 0, 0);
}

function drawHall(doc, state, hall, logo) {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  pageHeader(doc, `Fördelning av träningstider i ${hall.name} – Sunderby SK Basket ${state.season ?? ''}`.trim(), state, logo);

  const slot = hall.slotMinutes || 30;
  const halves = hall.halves === 2;
  const avail = (hall.availability ?? []).map((a) => ({ day: a.day, from: parseTime(a.from), to: parseTime(a.to) }));
  const inHall = (x) => x.hall === hall.id;
  const locked = (state.lockedBookings ?? []).filter(inHall);
  const opens = (state.openActivities ?? []).filter(inHall);
  const entries = (state.schedule ?? []).filter(inHall);

    // All days of the week are shown; days without availability turn grey.
  const days = [...DAYS];
  if (avail.length === 0 && locked.length + opens.length + entries.length === 0) {
    doc.setFontSize(11);
    doc.text('Hallen har inga tillgängliga tider.', MARGIN, 30);
    return;
  }
  const all = [...avail, ...[...locked, ...opens, ...entries].map((x) => ({ from: parseTime(x.from), to: parseTime(x.to) }))];
  const start = Math.floor(Math.min(...all.map((a) => a.from)) / 60) * 60;
  const end = Math.max(...all.map((a) => a.to));
  const rows = Math.ceil((end - start) / slot);

  const top = 24;
  const gridTop = top + HEAD_H;
  const rowH = (pageH - MARGIN - 8 - gridTop) / rows;
  const dayW = (pageW - 2 * MARGIN - TIME_COL_W) / days.length;
  const left = MARGIN + TIME_COL_W;
  const yOf = (min) => gridTop + ((min - start) / slot) * rowH;
  const dayX = (d) => left + days.indexOf(d) * dayW;

    // Day headings
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  days.forEach((d) => {
    fill(doc, '#374151');
    doc.rect(dayX(d), top, dayW, HEAD_H, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(DAY_NAMES[d], dayX(d) + dayW / 2, top + 4.2, { align: 'center' });
  });

    // Background: unavailable time grey, available white
  for (const d of days) {
    for (let r = 0; r < rows; r++) {
      const s = start + r * slot;
      const ok = avail.some((a) => a.day === d && s >= a.from && s + 1 <= a.to);
      fill(doc, ok ? '#ffffff' : UNAVAILABLE);
      doc.rect(dayX(d), gridTop + r * rowH, dayW, rowH + 0.01, 'F');
    }
  }

  const box = (x, hexColor, label, sub, manual, textHex) => {
    const bx = dayX(x.day) + (halves ? (x.half === 'B' ? dayW / 2 : 0) : 0);
    const bw = halves && x.half !== 'full' ? dayW / 2 : dayW;
    const by = yOf(parseTime(x.from));
    const bh = yOf(parseTime(x.to)) - by;
    fill(doc, hexColor);
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.3);
    doc.rect(bx, by, bw, bh, 'FD');
    textCol(doc, textHex ?? textColorOn(hexColor));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const lines = doc.splitTextToSize(label + (manual ? ' *' : ''), bw - 2);
    const maxLines = Math.max(1, Math.floor((bh - 1) / 3.2));
    const shown = lines.slice(0, maxLines);
    doc.text(shown, bx + 1, by + 3.2);
    if (sub && shown.length < maxLines) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.text(sub, bx + 1, by + 3.2 + shown.length * 3.2);
    }
  };
  const timeRange = (x) => `${x.from}–${x.to}`;

  for (const b of locked) {
    const isOpen = b.kind === 'open';
    box(b, isOpen ? OPEN : LOCKED, b.label || 'Låst', timeRange(b), false, '#ffffff');
  }
  for (const o of opens) box(o, OPEN, o.label || 'Öppen verksamhet', timeRange(o), false, '#ffffff');
  for (const e of entries) {
    if (e.kind === 'open' || !e.teamId) {
      box(e, OPEN, e.label || 'Öppen verksamhet', timeRange(e), e.manual, '#ffffff');
    } else {
      const team = state.teams.find((t) => t.id === e.teamId);
      box(e, teamColor(state, e.teamId), `${e.kind === 'extra' ? '+ ' : ''}${team?.name ?? e.teamId}`, timeRange(e), e.manual);
    }
  }

    // Grid and time labels
  doc.setLineWidth(0.1);
  for (let r = 0; r <= rows; r++) {
    const min = start + r * slot;
    const y = gridTop + r * rowH;
    doc.setDrawColor(...hexToRgb(min % 60 === 0 ? '#808080' : '#d0d0d0'));
    doc.line(left, y, left + days.length * dayW, y);
    if (min % 60 === 0 && r < rows) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(0, 0, 0);
      doc.text(formatTime(min), left - 1.5, y + 2.6, { align: 'right' });
    }
  }
  doc.setDrawColor(...hexToRgb(GRID));
  doc.setLineWidth(0.3);
  days.forEach((d) => {
    doc.line(dayX(d), top, dayX(d), gridTop + rows * rowH);
    if (halves) {
      doc.setLineWidth(0.1);
      doc.setLineDashPattern([0.6, 0.8], 0);
      doc.line(dayX(d) + dayW / 2, gridTop, dayX(d) + dayW / 2, gridTop + rows * rowH);
      doc.setLineDashPattern([], 0);
      doc.setLineWidth(0.3);
    }
  });
  doc.line(left + days.length * dayW, top, left + days.length * dayW, gridTop + rows * rowH);
  doc.line(left, gridTop + rows * rowH, left + days.length * dayW, gridTop + rows * rowH);

    // Legend
  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(60, 60, 60);
  const legend = `Grå = ej tillgänglig tid. Mörkgrå = matchtid/låst. Mörkblå = öppen verksamhet. * = manuellt ändrat pass. + = extratid, övriga lagpass är policytider.${halves ? ' Vänster halva = plan A, höger = plan B.' : ''}`;
  doc.text(legend, MARGIN, pageH - 5);
  doc.setTextColor(0, 0, 0);
}

function entryDesc(state, id) {
  const e = (state.schedule ?? []).find((x) => x.id === id);
  if (!e) return `pass ${id}`;
  const team = state.teams.find((t) => t.id === e.teamId);
  const hall = state.halls.find((h) => h.id === e.hall);
  return `${team?.name ?? e.label ?? e.teamId ?? 'Okänt'} (${DAY_NAMES[e.day]} ${e.from}–${e.to}, ${hall?.name ?? e.hall})`;
}

const STATUS_TEXT = { ok: 'OK', missing: 'Saknas', extra: 'Extra' };

function drawReport(doc, state, report, logo) {
  doc.addPage();
  pageHeader(doc, `Policyuppfyllelse – Sunderby SK Basket ${state.season ?? ''}`.trim(), state, logo);
  const groupName = (id) => state.policy?.groups?.find((g) => g.id === id)?.name ?? id ?? '';
  const cmp = compareTeams(state);
  const byId = (r) => state.teams.find((t) => t.id === r.teamId);
  const sortedReport = [...report].sort((a, b) => {
    const ta = byId(a); const tb = byId(b);
    if (!ta || !tb) return ta ? -1 : tb ? 1 : 0;
    return cmp(ta, tb);
  });
  const body = sortedReport.map((r) => {
    const team = state.teams.find((t) => t.id === r.teamId);
    return [
      team?.name ?? r.teamId,
      groupName(r.groupId),
      String(r.required),
      String(r.policySessions),
      String(r.extraSessions),
      r.fullCourt ? 'Ja' : 'Nej',
      `${STATUS_TEXT[r.status] ?? r.status}${r.message && r.message !== STATUS_TEXT[r.status] ? ` – ${r.message}` : ''}`,
      r.status,
    ];
  });
  autoTable(doc, {
    startY: 24,
    head: [['Lag', 'Åldersgrupp', 'Policykrav', 'Policytider', 'Extratider', 'Helplan', 'Status']],
    body: body.map((r) => r.slice(0, 7)),
    margin: { left: MARGIN, right: MARGIN },
    styles: { font: 'helvetica', fontSize: 9 },
    headStyles: { fillColor: [55, 65, 81] },
    columnStyles: { 2: { halign: 'center' }, 3: { halign: 'center' }, 4: { halign: 'center' }, 5: { halign: 'center' } },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 6 && body[data.row.index][7] === 'missing') {
        data.cell.styles.textColor = [200, 0, 0];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  let y = doc.lastAutoTable.finalY + 10;
  const pageH = doc.internal.pageSize.getHeight();
  const need = () => { if (y > pageH - 15) { doc.addPage(); y = 15; } };
  const section = (title, items) => {
    if (!items.length) return;
    need();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(title, MARGIN, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    for (const item of items) {
      const lines = doc.splitTextToSize(`- ${item.replaceAll('→', 'till')}`, doc.internal.pageSize.getWidth() - 2 * MARGIN);
      for (const l of lines) { need(); doc.text(l, MARGIN, y); y += 4.5; }
      y += 1;
    }
    y += 4;
  };
  section('Extratider', listExtras(state).map((x) => (x.turn ? `Nr ${x.turn}. ${x.text}` : x.text)));
  if (state.base) section(`Ändringar i grundschemat efter låsningen ${String(state.base.lockedAt).slice(0, 10)}`, changesSinceBase(state));
  section('Byten', (state.swaps ?? []).map((s) => `${entryDesc(state, s.a)} byter med ${entryDesc(state, s.b)}${s.note ? `. ${s.note}` : ''}${s.at ? ` (${String(s.at).slice(0, 10)})` : ''}`));
}

export function buildSchedulePdf(state, { report, logoDataUrl } = {}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const halls = state.halls ?? [];
  halls.forEach((hall, i) => {
    if (i > 0) doc.addPage();
    drawHall(doc, state, hall, logoDataUrl);
  });
  if (report) drawReport(doc, state, report, logoDataUrl);
  return doc;
}
