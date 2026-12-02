import { marked } from 'marked';
import policyMd from '../../docs/halltidspolicy.md?raw';
import { h } from './dom.js';
import { buildPolicyPdf } from '../pdf/policyPdf.js';
import { loadLogoDataUrl, logoUrl } from './logo.js';

export async function downloadPolicyPdf() {
  const logoDataUrl = await loadLogoDataUrl();
  buildPolicyPdf(policyMd, { logoDataUrl }).save('halltidspolicy.pdf');
}

export function renderPolicy(ctx) {
    // The first heading (h1) is moved to the page header with the logo
  const tokens = marked.lexer(policyMd);
  const h1 = tokens.find((t) => t.type === 'heading' && t.depth === 1);
  const rest = h1 ? tokens.filter((t) => t !== h1) : tokens;
  rest.links = tokens.links;
  const body = h('article', { class: 'markdown' });
  body.innerHTML = marked.parser(rest);
  const title = h1 ? h1.text : 'Halltidspolicy';

  return h('section', { class: 'panel policy-panel' },
    h('div', { class: 'row no-print' },
      h('button', {
        class: 'primary',
        onclick: () => window.print(),
      }, 'Skriv ut / spara som PDF'),
      h('button', {
        onclick: () => downloadPolicyPdf().catch((e) => ctx.toast(`Kunde inte skapa PDF: ${e.message}`, 'error')),
      }, 'Ladda ned policy (PDF)')),
    h('header', { class: 'policy-head' },
      h('img', { src: logoUrl, alt: 'BYN Basket', class: 'policy-logo' }),
      h('h1', {}, title)),
    body);
}
