// Integrated evidence viewer: each screenshot opens on its own page inside the app (never a raw image tab), with
// Back to report and a close button, previous/next through the inspection's evidence, fit or actual size, download
// for members, the finding it supports, and a clear message when the evidence expired. Keyboard: Escape closes,
// arrow keys move (app.js). Access is the project membership check used everywhere else.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ReportModel } from '@tengvori/core';
import { HttpError, html } from './web.js';
import { h, head } from './views.js';
import { projectOf, jobOf, type Route } from './app.js';

export const EVIDENCE_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/ev\/(\d{1,4})$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    const ev = j.evidence_json ? JSON.parse(j.evidence_json) as { id: string; file: string; omitted?: boolean; gap?: 'omitted' | 'write_failed' | 'previous' | 'missing' }[] : [];
    const n = Number(c.params[2]); const e = ev[n - 1]; if (!e) throw new HttpError(404, c.l('There is no such evidence.', 'Ийм нотолгоо алга.'));
    const report = j.report_json ? JSON.parse(j.report_json) as ReportModel : null;
    const finding = report?.findings.find((f) => f.evidence.includes(e.id));
    const mn = c.lang === 'mn'; const t = finding ? (mn && finding.mn ? finding.mn.title : finding.title) : '';
    const base = `/p/${p.id}/i/${j.id}`; const back = `${base}/report${finding ? `#${encodeURIComponent(finding.id)}` : ''}`;
    const exists = existsSync(join(c.cfg.dataDir, 'evidence', j.id, e.file));
    const label = e.file.replace(/^E\d+--?/, '').replace(/\.png$/, '').replace(/-/g, ' ').trim() || c.l('home page', 'нүүр хуудас');
    const prev = n > 1 ? `${base}/ev/${n - 1}` : '', next = n < ev.length ? `${base}/ev/${n + 1}` : '';
    return html(`${head(`${c.l('Evidence', 'Нотолгоо')} ${n} · ${p.name}`, c.lang)}<body class="viewer" data-viewer data-back="${h(back)}"${prev ? ` data-prev="${h(prev)}"` : ''}${next ? ` data-next="${h(next)}"` : ''}>
<header class="vbar"><a class="vback" href="${h(back)}">← ${c.l('Back to report', 'Тайлан руу буцах')}</a><span class="vcount">${c.l(`Evidence ${n} of ${ev.length}`, `Нотолгоо ${n} / ${ev.length}`)}</span>
<span class="vtools">${exists ? `<button type="button" class="vbtn" data-zoom aria-pressed="false" data-actual="${c.l('Actual size', 'Бодит хэмжээ')}" data-fit="${c.l('Fit to screen', 'Дэлгэцэнд тааруулах')}">${c.l('Actual size', 'Бодит хэмжээ')}</button><a class="vbtn" href="${base}/e/${encodeURIComponent(e.file)}?download=1" download>${c.l('Download', 'Татах')}</a>` : ''}<a class="vclose" href="${h(back)}" aria-label="${c.l('Close and go back to the report', 'Хаагаад тайлан руу буцах')}">✕</a></span></header>
<main class="vmain">${exists ? `<figure class="vfig"><img id="vimg" class="fit" src="${base}/e/${encodeURIComponent(e.file)}" alt="${h(c.l(`Screenshot of ${label}`, `${label} хуудасны дэлгэцийн зураг`))}">${e.gap === 'previous' ? `<p class="vnote" role="note">${c.l('This is an earlier upload of this screenshot: storing the latest one failed, so it may not show the final state of the page.', 'Энэ бол энэ дэлгэцийн зургийн өмнөх хуулбар: сүүлийн хуулбарыг хадгалж чадаагүй тул хуудасны эцсийн байдлыг харуулахгүй байж болно.')}</p>` : ''}<figcaption>${h(label)}${t ? ` · ${c.l('supports the finding', 'олдвор')}: <a href="${h(back)}">${h(t)}</a>` : ''}</figcaption></figure>`
      : e.gap === 'write_failed' || e.gap === 'missing' ? `<div class="vmissing"><p>${e.gap === 'write_failed' ? c.l('This screenshot could not be stored when it was taken (a storage error on our side). The check it belongs to ran and is reported.', 'Энэ дэлгэцийн зургийг авах үед хадгалж чадаагүй (манай талын хадгалалтын алдаа). Холбогдох шалгалт ажилласан, тайланд орсон.') : c.l('This screenshot’s file is missing. It was not removed by the retention period; the check it belongs to ran and is reported.', 'Энэ дэлгэцийн зургийн файл алга. Хадгалах хугацаагаар устгагдаагүй; холбогдох шалгалт ажилласан, тайланд орсон.')}</p><p><a href="${h(back)}">${c.l('Back to report', 'Тайлан руу буцах')}</a></p></div>`
      : e.omitted ? `<div class="vmissing"><p>${c.l('This screenshot was not kept: the inspection had reached its plan’s evidence storage allowance when it was taken. The check it belongs to ran and is reported.', 'Энэ дэлгэцийн зургийг хадгалаагүй: зураг авах үед шалгалтын багцын нотолгоо хадгалах багтаамж дүүрсэн байсан. Холбогдох шалгалт ажилласан, тайланд орсон.')}</p><p><a href="${h(back)}">${c.l('Back to report', 'Тайлан руу буцах')}</a></p></div>`
      : `<div class="vmissing"><p>${c.l('This screenshot is no longer kept. Evidence is deleted when the plan’s retention period ends; the report and its findings remain.', 'Энэ дэлгэцийн зургийг хадгалах хугацаа дууссан тул устгасан. Тайлан болон олдворууд хэвээр байна.')}</p><p><a href="${h(back)}">${c.l('Back to report', 'Тайлан руу буцах')}</a></p></div>`}</main>
<nav class="vnav" aria-label="${c.l('Evidence', 'Нотолгоо')}">${prev ? `<a class="vbtn" href="${prev}" rel="prev">← ${c.l('Previous', 'Өмнөх')}</a>` : '<span></span>'}${next ? `<a class="vbtn" href="${next}" rel="next">${c.l('Next', 'Дараах')} →</a>` : '<span></span>'}</nav>
</body></html>`);
  } },
];
