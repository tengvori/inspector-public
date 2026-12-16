// Guided check templates (phase 1.5 §3): the fallback when AI is unavailable, and a way for developers and reviewers to
// prepare additional checks. A template is a small form in plain words; it compiles to an ordinary TestCase in the
// closed vocabulary, which then passes the same policy, executor, write authorisation and verifier as every other check.
// No script, selector or network operation can be written through a template. Templates are generic (no domain logic).
import type { Assertion, Locator, RecordWatch, TestCase } from './types.js';

export type TemplateId = 'page_available' | 'navigation' | 'visible_content' | 'required_field' | 'input_boundary' | 'role_access' | 'access_refused'
  | 'expected_value' | 'confirmation' | 'persisted_state' | 'status_transition' | 'record_check' | 'duplicate_prevention' | 'duplicate_warning';

export interface TemplateField { name: string; label: { en: string; mn: string }; kind: 'path' | 'text' | 'button' | 'link' | 'field' | 'synthetic' | 'role' | 'words'; optional?: boolean }
export interface Template { id: TemplateId; title: { en: string; mn: string }; explain: { en: string; mn: string }; changesData: boolean; fields: TemplateField[] }

const f = (name: string, kind: TemplateField['kind'], en: string, mn: string, optional = false): TemplateField => ({ name, kind, label: { en, mn }, ...(optional ? { optional } : {}) });
const PAGE = f('path', 'path', 'Page address (for example /pricing)', 'Хуудасны хаяг (жишээ нь /pricing)');
const ROLE = f('role', 'role', 'Signed in as (test role; empty = visitor)', 'Нэвтрэх эрх (тест эрх; хоосон = зочин)', true);

export const TEMPLATES: Template[] = [
  { id: 'page_available', changesData: false, title: { en: 'Page opens', mn: 'Хуудас нээгдэнэ' }, explain: { en: 'The page loads without an error.', mn: 'Хуудас алдаагүй ачаалагдана.' }, fields: [PAGE, ROLE] },
  { id: 'navigation', changesData: false, title: { en: 'Link leads to a page', mn: 'Холбоос хуудас руу хөтөлнө' }, explain: { en: 'Following a link lands on the expected page.', mn: 'Холбоосоор ороход хүлээгдэж буй хуудас нээгдэнэ.' },
    fields: [PAGE, f('link', 'link', 'Link text', 'Холбоосын текст'), f('to', 'path', 'Expected address after the click', 'Дарсны дараах хаяг'), ROLE] },
  { id: 'visible_content', changesData: false, title: { en: 'Content is shown', mn: 'Агуулга харагдана' }, explain: { en: 'The page shows the promised text.', mn: 'Хуудсанд амласан текст харагдана.' },
    fields: [PAGE, f('text', 'text', 'Text that must be shown (the requirement\'s words)', 'Харагдах ёстой текст (шаардлагын үг)'), ROLE] },
  { id: 'required_field', changesData: true, title: { en: 'Required field is enforced', mn: 'Заавал бөглөх талбар' }, explain: { en: 'Sending the form with the field empty is refused with a message.', mn: 'Талбарыг хоосон илгээхэд татгалзаж, мессеж гарна.' },
    fields: [PAGE, f('field', 'field', 'Field label', 'Талбарын нэр'), f('button', 'button', 'Send button text', 'Илгээх товчны текст'), f('text', 'text', 'Refusal message (if known)', 'Татгалзах мессеж (мэдэгдэж байвал)', true), ROLE] },
  { id: 'input_boundary', changesData: true, title: { en: 'Input limit is enforced', mn: 'Оролтын хязгаар' }, explain: { en: 'A value outside the allowed range is refused.', mn: 'Зөвшөөрөгдөөгүй утгыг хүлээж авахгүй.' },
    fields: [PAGE, f('field', 'field', 'Field label', 'Талбарын нэр'), f('value', 'synthetic', 'Approved test value to type', 'Оруулах тест утга'), f('button', 'button', 'Send button text', 'Илгээх товч'), f('text', 'text', 'Refusal message', 'Татгалзах мессеж'), ROLE] },
  { id: 'role_access', changesData: false, title: { en: 'Role can open a page', mn: 'Эрх хуудас нээж чадна' }, explain: { en: 'A signed-in role opens a page meant for it.', mn: 'Нэвтэрсэн эрх өөрт зориулсан хуудсыг нээнэ.' },
    fields: [PAGE, f('role', 'role', 'Test role', 'Тест эрх'), f('text', 'text', 'Text the page shows for this role', 'Энэ эрхэд харагдах текст')] },
  { id: 'access_refused', changesData: false, title: { en: 'Role is refused', mn: 'Эрхэд хориглоно' }, explain: { en: 'A role that must not see something does not see it (the content only allowed users see is absent).', mn: 'Харах ёсгүй эрх тухайн зүйлийг харахгүй (зөвхөн зөвшөөрөгдсөн хэрэглэгчийн агуулга байхгүй).' },
    fields: [PAGE, f('role', 'role', 'Test role that must be refused (empty = a visitor who is not signed in)', 'Хориглогдох тест эрх (хоосон = нэвтрээгүй зочин)', true), f('text', 'text', 'Text only allowed users would see', 'Зөвхөн зөвшөөрөгдсөн хэрэглэгчид харагдах текст'), f('refusal', 'text', 'Refusal message (if known)', 'Татгалзах мессеж (мэдэгдэж байвал)', true)] },
  { id: 'expected_value', changesData: false, title: { en: 'Value is correct', mn: 'Утга зөв' }, explain: { en: 'The page shows the value the requirement states.', mn: 'Хуудсанд шаардлагад заасан утга харагдана.' },
    fields: [PAGE, f('text', 'text', 'Expected value as written in the requirement (for example $32.40)', 'Шаардлагад бичигдсэн утга (жишээ нь $32.40)'), f('row', 'text', 'Record it belongs to (optional)', 'Хамаарах бичлэг (сонголтоор)', true), ROLE] },
  { id: 'confirmation', changesData: true, title: { en: 'Action is confirmed', mn: 'Үйлдэл баталгаажна' }, explain: { en: 'After the action the application confirms it (any wording).', mn: 'Үйлдлийн дараа программ баталгаажуулна (ямар ч үгээр).' },
    fields: [PAGE, f('field', 'field', 'Field to fill first (optional)', 'Эхлээд бөглөх талбар (сонголтоор)', true), f('value', 'synthetic', 'Approved test value for it', 'Түүний тест утга', true), f('button', 'button', 'Action button text', 'Үйлдлийн товч'), ROLE] },
  { id: 'persisted_state', changesData: true, title: { en: 'Change is kept', mn: 'Өөрчлөлт хадгалагдана' }, explain: { en: 'After the action and reopening the page, the record shows its new state.', mn: 'Үйлдлийн дараа хуудсыг дахин нээхэд бичлэг шинэ төлөвөө харуулна.' },
    fields: [PAGE, f('button', 'button', 'Action button text', 'Үйлдлийн товч'), f('row', 'text', 'Record (for example 10:00)', 'Бичлэг (жишээ нь 10:00)'), f('state', 'words', 'Requirement\'s word(s) for the new state', 'Шинэ төлөвийн үг(с)'), ROLE] },
  { id: 'status_transition', changesData: true, title: { en: 'Status changes as approved', mn: 'Төлөв зөв шилжинэ' }, explain: { en: 'The action moves the record to the approved next state.', mn: 'Үйлдэл бичлэгийг батлагдсан дараагийн төлөвт шилжүүлнэ.' },
    fields: [PAGE, f('button', 'button', 'Action button text', 'Үйлдлийн товч'), f('row', 'text', 'Record', 'Бичлэг'), f('state', 'words', 'Requirement\'s word(s) for the new state', 'Шинэ төлөвийн үг(с)'), ROLE] },
  { id: 'record_check', changesData: false, title: { en: 'Record shows a detail', mn: 'Бичлэгт мэдээлэл харагдана' }, explain: { en: 'The row or card of one record shows the promised detail.', mn: 'Нэг бичлэгийн мөрөнд амласан мэдээлэл харагдана.' },
    fields: [PAGE, f('row', 'text', 'Record', 'Бичлэг'), f('text', 'text', 'Detail it shows', 'Харагдах мэдээлэл'), ROLE] },
  { id: 'duplicate_prevention', changesData: true, title: { en: 'Duplicates are refused', mn: 'Давхардлыг хориглоно' }, explain: { en: 'Doing the same action twice does not create a second record. Decided only by counting the records in an approved read-only list; without the list the result stays undecided, because a warning on the page does not prove it (approved test environments only).', mn: 'Ижил үйлдлийг хоёр удаа хийхэд хоёр дахь бүртгэл үүсэхгүй. Зөвхөн батлагдсан, зөвхөн унших бүртгэлийн жагсаалтыг тоолж шийднэ; жагсаалтгүй бол хуудсан дээрх анхааруулга үүнийг батлахгүй тул шийдэгдээгүй хэвээр үлдэнэ (зөвхөн батлагдсан тест орчинд).' },
    fields: [PAGE, f('button', 'button', 'Action button text', 'Үйлдлийн товч'), f('text', 'text', 'Refusal message (optional: without it the second attempt must simply not go through)', 'Татгалзах мессеж (сонголтоор: байхгүй бол хоёр дахь оролдлого зүгээр л амжилтгүй байх ёстой)', true), ROLE,
      // run 4 P0: the strongest evidence is the records themselves, read through an approved read-only JSON view
      f('recordsPath', 'path', 'Record list to count (needed for a result): a read-only JSON address of the test environment, for example /api/bookings', 'Тоолох бүртгэлийн жагсаалт (үр дүнд хэрэгтэй): тест орчны зөвхөн унших JSON хаяг, жишээ нь /api/bookings', true),
      f('recordsMatch', 'words', 'Which record (with the list): field = value pairs that identify it, separated by ; (for example slot = 09:00; room = B)', 'Аль бүртгэл (жагсаалттай хамт): түүнийг тодорхойлох талбар = утга, ;-ээр тусгаарлана (жишээ нь slot = 09:00; room = B)', true)] },
  { id: 'duplicate_warning', changesData: true, title: { en: 'A duplicate warning is shown', mn: 'Давхардлын анхааруулга харагдана' }, explain: { en: 'Doing the same action twice shows a message that it is already taken. This checks the message only, not that a second record was prevented (approved test environments only).', mn: 'Ижил үйлдлийг хоёр удаа хийхэд аль хэдийн байгаа гэсэн мэдэгдэл харагдана. Зөвхөн мэдэгдлийг шалгана, хоёр дахь бүртгэл үүсээгүйг батлахгүй (зөвхөн батлагдсан тест орчинд).' },
    fields: [PAGE, f('button', 'button', 'Action button text', 'Үйлдлийн товч'), f('text', 'text', 'Warning message (optional: without it any new message saying it is already taken counts)', 'Анхааруулах мессеж (сонголтоор: байхгүй бол аль хэдийн байгаа гэсэн дурын шинэ мессеж тооцогдоно)', true), ROLE] },
];
// a real form has more than one field (phase 4.2): the action templates take every field to fill before the button,
// as "Label = value" pairs; a value that names an approved test value is typed, any other value is an option to choose
const FILLS = f('fills', 'words', 'Fields to fill before the button (optional): Label = approved test value or option to choose, separated by ;', 'Товчноос өмнө бөглөх талбар (сонголтоор): Шошго = батлагдсан тест утга эсвэл сонголт, ;-ээр тусгаарлана', true);
for (const t of TEMPLATES) if (['confirmation', 'duplicate_prevention', 'duplicate_warning', 'persisted_state', 'status_transition'].includes(t.id)) t.fields.splice(1, 0, FILLS);
export const template = (id: string) => TEMPLATES.find((t) => t.id === id);
/** "Full name = patientName; Time = 09:00" → fill and select steps. Malformed pairs are refused with a plain reason. */
function fillSteps(spec: string, syntheticValues: Record<string, string>): TestCase['steps'] {
  const out: TestCase['steps'] = [];
  for (const part of spec.split(';').map((x) => x.trim()).filter(Boolean).slice(0, 12)) {
    const i = part.indexOf('='); const label = i > 0 ? part.slice(0, i).trim() : ''; const value = i > 0 ? part.slice(i + 1).trim() : '';
    if (!label || !value || label.length > 80 || value.length > 80) throw new Error(`"${part.slice(0, 40)}" must be written as Label = value`);
    out.push(value in syntheticValues ? { op: 'fill', target: { label }, value: { synthetic: value } } : { op: 'select', target: { label }, option: value });
  }
  return out;
}

/** "slot = 09:00; room = B" with a record list address → the record view to count (run 4 P0). Both or neither. */
function recordWatch(path: string, match: string): RecordWatch | undefined {
  if (!path && !match) return undefined;
  if (!path || !match) throw new Error('the record list and which record go together: give both or neither');
  const pairs = match.split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('='); if (i < 1) throw new Error(`"${x}" is not field = value`); return [x.slice(0, i).trim(), x.slice(i + 1).trim()] as const; });
  if (!pairs.length || pairs.length > 8 || pairs.some(([k, v]) => !/^[\w.-]{1,40}$/.test(k) || !v)) throw new Error('which record: 1 to 8 pairs of a field name and a value');
  return { path, match: Object.fromEntries(pairs) };
}

/** Compile a filled template to a test case. Throws with a plain reason for a missing or malformed value. The case
 *  still has to pass validatePlan for the grant (paths, roles, synthetic values, destructive controls, writes). */
export function compileTemplate(id: string, v: Record<string, string>, caseId: string, requirementId: string, syntheticValues: Record<string, string>): TestCase {
  const t = template(id); if (!t) throw new Error('unknown template');
  for (const fl of t.fields) {
    const x = (v[fl.name] ?? '').trim();
    if (!x && !fl.optional) throw new Error(`"${fl.label.en}" is required`);
    if (x && fl.kind === 'path' && !/^\/[^\s]{0,200}$/.test(x)) throw new Error(`"${fl.label.en}" must be an address on the site, starting with /`);
    if (x && fl.kind === 'synthetic' && !(x in syntheticValues)) throw new Error(`"${fl.label.en}" must be one of the approved test values: ${Object.keys(syntheticValues).join(', ') || 'none'}`);
    if (x.length > (fl.name === 'fills' ? 600 : 200)) throw new Error(`"${fl.label.en}" is too long`);
  }
  const g = (k: string) => (v[k] ?? '').trim();
  const nav = { op: 'navigate' as const, path: g('path') };
  const btn = (name: string): Locator => ({ role: 'button', name });
  const words = g('state').split(/[,;]/).map((w) => w.trim()).filter(Boolean).slice(0, 8);
  const press = { op: 'click' as const, target: btn(g('button')) };
  const fills = fillSteps(g('fills'), syntheticValues);
  let steps: TestCase['steps'] = [nav]; let assertions: Assertion[] = [];
  switch (t.id) {
    case 'page_available': assertions = [{ kind: 'httpOk' }, { kind: 'urlPath', equals: g('path').split('?')[0]! }]; break;
    case 'navigation': steps = [nav, { op: 'click', target: { role: 'link', name: g('link') } }]; assertions = [{ kind: 'urlPath', equals: g('to') }, { kind: 'httpOk' }]; break;
    case 'visible_content': case 'role_access': assertions = [{ kind: 'httpOk' }, { kind: 'textPresent', text: g('text') }]; break;
    case 'required_field': steps = [nav, press]; assertions = g('text') ? [{ kind: 'textPresent', text: g('text') }] : [{ kind: 'urlPath', equals: g('path').split('?')[0]! }]; break;
    case 'input_boundary': steps = [nav, { op: 'fill', target: { label: g('field') }, value: { synthetic: g('value') } }, press]; assertions = [{ kind: 'textPresent', text: g('text') }]; break;
    case 'access_refused': assertions = [{ kind: 'textAbsent', text: g('text') }, ...(g('refusal') ? [{ kind: 'textPresent' as const, text: g('refusal') }] : [])]; break;
    case 'expected_value': assertions = g('row') ? [{ kind: 'textInRow', row: g('row'), text: g('text') }] : [{ kind: 'textPresent', text: g('text') }]; break;
    case 'confirmation': steps = [nav, ...(g('field') && g('value') ? [{ op: 'fill' as const, target: { label: g('field') }, value: { synthetic: g('value') } }] : []), ...fills, press]; assertions = [{ kind: 'confirmationShown' }]; break;
    case 'persisted_state': steps = [nav, ...fills, press, nav]; assertions = [{ kind: 'rowChanged', row: g('row'), toState: words }]; break;
    case 'status_transition': steps = [nav, ...fills, press]; assertions = [{ kind: 'rowChanged', row: g('row'), toState: words }]; break;
    case 'record_check': assertions = [{ kind: 'textInRow', row: g('row'), text: g('text') }]; break;
    case 'duplicate_prevention': {
      // a refusal message alone never decides it (run 4 P0): the duplicate check always runs, with the records when given
      steps = [nav, ...fills, press, nav, ...fills, press];
      const records = recordWatch(g('recordsPath'), g('recordsMatch'));
      assertions = [...(g('text') ? [{ kind: 'textPresent' as const, text: g('text') }] : []), records ? { kind: 'duplicateRefused', records } : { kind: 'duplicateRefused' }];
      break;
    }
    case 'duplicate_warning': steps = [nav, ...fills, press, nav, ...fills, press]; assertions = [{ kind: 'duplicateWarningShown' }, ...(g('text') ? [{ kind: 'textPresent' as const, text: g('text') }] : [])]; break;
  }
  if ((t.id === 'persisted_state' || t.id === 'status_transition') && !words.length) throw new Error('"the new state" needs at least one word from the requirement');
  return { id: caseId, requirementIds: [requirementId], title: `${t.title.en}: ${Object.values(v).filter(Boolean).join(' · ').slice(0, 100)}`, ...(g('role') ? { role: g('role') } : {}), steps, assertions,
    ...(t.changesData ? { resources: [{ name: `${t.id} ${g('row') || g('button') || g('path')}`.slice(0, 80), access: 'change' as const }] } : {}) };
}
