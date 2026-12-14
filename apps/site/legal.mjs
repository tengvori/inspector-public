// Legal Center (phase 2): one index of the published policies (unchanged, with version, date and history) and, only when
// TENGVORI_LEGAL_DRAFTS=1, the unpublished drafts for the owner's review (noindex, labelled "not in force"). A normal site
// build therefore never publishes a draft.
import { esc, page, sec, HELLO, SECURITY } from './lib.mjs';
import { LEGAL_EN, DRAFT_VERSION } from './legal-en.mjs';
import { LEGAL_MN } from './legal-mn.mjs';

export const DRAFTS_ON = process.env.TENGVORI_LEGAL_DRAFTS === '1';
// the published documents as they are live today (their pages are not changed by phase 2)
const PUBLISHED = [
  ['/terms/', { en: 'Terms of service', mn: 'Үйлчилгээний нөхцөл' }, '2026-12-13'], ['/privacy/', { en: 'Privacy', mn: 'Нууцлал' }, '2026-12-12'],
  ['/refund/', { en: 'Refund policy', mn: 'Буцаалтын бодлого' }, '2026-12-13'], ['/acceptable-use/', { en: 'Acceptable use', mn: 'Зөвшөөрөгдөх хэрэглээ' }, '2026-12-13'],
  ['/subprocessors/', { en: 'Subprocessors', mn: 'Туслан боловсруулагчид' }, '2026-12-13'], ['/security/', { en: 'Security', mn: 'Аюулгүй байдал' }, '2026-12-13'],
];
const HISTORY = { en: [['2026-12-12', 'Privacy notice: website and app sections; legacy product notice.'], ['2026-12-13', 'Terms, refunds, acceptable use and subprocessors published for early access.']],
  mn: [['2026-12-12', 'Нууцлалын мэдэгдэл: вэбсайт, апп хэсэг; өмнөх бүтээгдэхүүний мэдэгдэл.'], ['2026-12-13', 'Эрт хандалтад зориулж нөхцөл, буцаалт, зөвшөөрөгдөх хэрэглээ, туслан боловсруулагчдыг нийтэлсэн.']] };

function index(lang) {
  const mn = lang === 'mn', p = mn ? '/mn' : '', docs = mn ? LEGAL_MN : LEGAL_EN;
  const pub = PUBLISHED.map(([path, t, d]) => `<tr><td><a href="${p}${path}">${esc(t[lang])}</a></td><td>${mn ? 'Хүчин төгөлдөр' : 'In force'}</td><td>${d}</td></tr>`).join('');
  const drafts = DRAFTS_ON ? `<h2 id="drafts">${mn ? 'Хянагдаж буй төслүүд' : 'Drafts under review'}</h2><p class="ldraft">${mn ? 'Эдгээр нь нийтлэгдээгүй төсөл бөгөөд хүчин төгөлдөр бус. Эзэмшигч, хуульч хянасны дараа л нийтлэгдэнэ.' : 'These are unpublished drafts and are not in force. They are published only after review by the owner and counsel.'}</p>
<div class="ltbl"><table><tbody>${docs.map((d) => `<tr><td><a href="${p}/legal/drafts/${d.slug}/">${esc(d.title)}</a></td><td>${DRAFT_VERSION}</td></tr>`).join('')}</tbody></table></div>` : '';
  const body = sec(`<div class="legal"><h1>${mn ? 'Хууль эрх зүйн төв' : 'Legal center'}</h1>
<p class="lead">${mn ? 'Tengvori-ийн бодлого, нөхцөл нэг дор. Хүчин төгөлдөр хувилбар, огноо, өөрчлөлтийн түүх.' : 'Tengvori policies and terms in one place: the versions in force, their dates and their history.'}</p>
<h2 id="in-force">${mn ? 'Хүчин төгөлдөр баримтууд' : 'In force'}</h2><div class="ltbl"><table><thead><tr><th>${mn ? 'Баримт' : 'Document'}</th><th>${mn ? 'Төлөв' : 'Status'}</th><th>${mn ? 'Сүүлд өөрчилсөн' : 'Last changed'}</th></tr></thead><tbody>${pub}</tbody></table></div>
<p>${mn ? 'Одоогийн баримтууд хуульчийн хяналтад байна; өөрчлөлтийг апп дотор хүчин төгөлдөр болохоос өмнө мэдэгдэнэ.' : 'The current documents are under legal review; changes are shown in the app before they apply.'}</p>
<h2 id="history">${mn ? 'Өөрчлөлтийн түүх' : 'Change history'}</h2><ul>${HISTORY[lang].map(([d, t]) => `<li><strong>${d}</strong> ${esc(t)}</li>`).join('')}</ul>
${drafts}
<h2 id="contact">${mn ? 'Холбоо барих' : 'Contact'}</h2><p>${mn ? 'Нууцлал, хүсэлт' : 'Privacy and requests'}: <a href="mailto:${HELLO}">${HELLO}</a> · ${mn ? 'Аюулгүй байдал' : 'Security'}: <a href="mailto:${SECURITY}">${SECURITY}</a> · ${mn ? 'Апп дотор: Тохиргоо → Нууцлал ба өгөгдөл' : 'In the app: Settings → Privacy & data'}</p></div>`);
  return page(lang, { url: `${p}/legal/`, alt: mn ? '/legal/' : '/mn/legal/', title: mn ? 'Хууль эрх зүйн төв — Tengvori' : 'Legal center — Tengvori', description: mn ? 'Tengvori-ийн бодлого, нөхцөл.' : 'Tengvori policies and terms.', body });
}

function draft(lang, d) {
  const mn = lang === 'mn', p = mn ? '/mn' : '';
  const toc = d.sections.map(([id, h]) => `<li><a href="#${id}">${esc(h)}</a></li>`).join('');
  const body = sec(`<article class="legal"><p class="ldraft"><strong>${mn ? 'ТӨСӨЛ — хүчин төгөлдөр бус.' : 'DRAFT — not in force.'}</strong> ${mn ? `Хувилбар ${DRAFT_VERSION}. Хүчин төгөлдөр баримт:` : `Version ${DRAFT_VERSION}. The document in force:`} <a href="${p}/legal/">${mn ? 'Хууль эрх зүйн төв' : 'Legal center'}</a>. <button class="btn small ghost lprint" type="button" data-print>${mn ? 'Хэвлэх' : 'Print'}</button></p>
<h1>${esc(d.title)}</h1><div class="lsum"><h2>${mn ? 'Товчоор' : 'In short'}</h2><ul>${d.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
<nav class="ltoc" aria-label="${mn ? 'Агуулга' : 'Contents'}"><ol>${toc}</ol></nav>
${d.sections.map(([id, h, html]) => `<section id="${id}"><h2><a class="lanchor" href="#${id}" aria-label="${mn ? 'Энэ хэсгийн холбоос' : 'Link to this section'}">#</a> ${esc(h)}</h2><div>${html}</div></section>`).join('')}
<p class="muted small">${mn ? 'Энэ төслийн [Эзэмшигчийн шийдвэр], [Хуульч] гэсэн тэмдэглэгээ нь хараахан шийдэгдээгүй асуудлууд.' : 'Marks [Owner decision] and [Counsel] are open questions in this draft.'}</p></article>`);
  return page(lang, { url: `${p}/legal/drafts/${d.slug}/`, alt: mn ? `/legal/drafts/${d.slug}/` : `/mn/legal/drafts/${d.slug}/`, title: `${d.title} (${mn ? 'төсөл' : 'draft'}) — Tengvori`, description: mn ? 'Нийтлэгдээгүй төсөл.' : 'Unpublished draft.', body, noindex: true });
}

/** Pages for the build: the index always; drafts only on request. */
export function legalPages(lang) {
  const p = lang === 'mn' ? '/mn' : ''; const out = [[`${p}/legal/`, index(lang)]];
  if (DRAFTS_ON) for (const d of lang === 'mn' ? LEGAL_MN : LEGAL_EN) out.push([`${p}/legal/drafts/${d.slug}/`, draft(lang, d)]);
  return out;
}
