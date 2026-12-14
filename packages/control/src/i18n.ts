// Interface language (founder directive §12): English and professional Mongolian, written side by side at each string
// (c.l('English', 'Монгол')). Choice: the signed-in user's setting, else the "tl" cookie, else the browser's language.
// Text the buyer wrote (project names, requirements) is never translated.
import type { IncomingMessage } from 'node:http';

export type Lang = 'en' | 'mn';
export const LANG_COOKIE = 'tl';
export function pickLang(userLocale: string | null | undefined, cookieVal: string | undefined, req: IncomingMessage): Lang {
  if (userLocale === 'mn' || userLocale === 'en') return userLocale;
  if (cookieVal === 'mn' || cookieVal === 'en') return cookieVal;
  return /^mn\b/i.test(String(req.headers['accept-language'] ?? '')) ? 'mn' : 'en';
}

/** Mongolian for errors shown to buyers (thrown in English; translated when the page is rendered in Mongolian). */
const ERRORS: Record<string, string> = {
  'There is no such page.': 'Ийм хуудас байхгүй.',
  'Sign in first.': 'Эхлээд нэвтэрнэ үү.',
  'Method not allowed.': 'Энэ үйлдлийг зөвшөөрөхгүй.',
  'This form was sent from another site.': 'Энэ форм өөр сайтаас илгээгдсэн байна.',
  'The form expired. Reload the page and try again.': 'Формын хугацаа дууссан. Хуудсаа дахин ачаалаад оролдоно уу.',
  'An unexpected error happened. It has been logged.': 'Гэнэтийн алдаа гарлаа. Бид бүртгэж авсан.',
  'You are not a member of a workspace.': 'Та ямар ч ажлын орчны гишүүн биш байна.',
  'There is no such project, or you are not a member of its workspace.': 'Ийм төсөл байхгүй, эсвэл та түүний ажлын орчны гишүүн биш байна.',
  'Too many new accounts from this network. Try again later.': 'Энэ сүлжээнээс хэт олон бүртгэл үүсгэсэн байна. Дараа дахин оролдоно уу.',
  'Fill in every field and accept the terms.': 'Бүх талбарыг бөглөж, нөхцөлийг зөвшөөрнө үү.',
  'An account with this email already exists. Sign in instead.': 'Энэ имэйлээр бүртгэл аль хэдийн байна. Нэвтэрнэ үү.',
  'Too many attempts. Wait 15 minutes and try again.': 'Хэт олон оролдлого хийсэн байна. 15 минут хүлээгээд дахин оролдоно уу.',
  "We couldn't sign you in with those details.": 'Эдгээр мэдээллээр нэвтрүүлж чадсангүй.',
  'This link is no longer valid. Sign in and request a new one.': 'Энэ холбоос хүчингүй болсон. Нэвтэрч ороод шинийг хүснэ үү.',
  'Viewers cannot add software.': 'Үзэгчийн эрхтэй хэрэглэгч програм нэмэх боломжгүй.',
  'A workspace can hold 20 projects during early access.': 'Эрт хандалтын үед нэг ажлын орчинд 20 хүртэл төсөл байна.',
  'Viewers cannot grant permission.': 'Үзэгчийн эрхтэй хэрэглэгч зөвшөөрөл өгөх боломжгүй.',
  'Confirm both statements.': 'Хоёр мэдэгдлийг хоёуланг нь баталгаажуулна уу.',
  'Confirm your email address first.': 'Эхлээд имэйл хаягаа баталгаажуулна уу.',
  'Your role cannot start inspections.': 'Таны эрх шалгалт эхлүүлэх боломжгүй.',
  'Confirm permission first.': 'Эхлээд зөвшөөрлөө баталгаажуулна уу.',
  'The report is not ready.': 'Тайлан хараахан бэлэн болоогүй байна.',
  'No such evidence.': 'Ийм нотолгоо байхгүй.',
  'Evidence was removed.': 'Нотолгоог устгасан байна.',
  'Your role cannot stop inspections.': 'Таны эрх шалгалт зогсоох боломжгүй.',
  'Permission expired. Confirm it again.': 'Зөвшөөрлийн хугацаа дууссан. Дахин баталгаажуулна уу.',
  'There is no such inspection.': 'Ийм шалгалт байхгүй.',
  'Two inspections are already running in this workspace. Wait for one to finish.': 'Энэ ажлын орчинд хоёр шалгалт ажиллаж байна. Нэг нь дуустал хүлээнэ үү.',
  'This workspace started 20 inspections in the last 24 hours, the early-access limit. Try again tomorrow.': 'Энэ ажлын орчин сүүлийн 24 цагт 20 шалгалт эхлүүлсэн нь эрт хандалтын хязгаар. Маргааш дахин оролдоно уу.',
  'This website is waiting for approval. You will get an email when it is approved.': 'Энэ вэбсайт баталгаажуулалт хүлээж байна. Баталгаажмагц имэйлээр мэдэгдэнэ.',
  'Inspections are paused for maintenance. Try again later.': 'Засвар үйлчилгээний улмаас шалгалтыг түр зогсоосон. Дараа дахин оролдоно уу.',
  'Enter a web address such as https://your-software.com': 'https://your-software.com гэх мэт вэб хаяг оруулна уу',
  'Only http:// and https:// addresses without a username or password are supported.': 'Зөвхөн хэрэглэгчийн нэр, нууц үггүй http:// болон https:// хаяг дэмжигдэнэ.',
  'Addresses on a private network cannot be checked from the cloud.': 'Хувийн сүлжээн дэх хаягийг шалгах боломжгүй.',
  'This address points to a private network and cannot be checked.': 'Энэ хаяг хувийн сүлжээ рүү заадаг тул шалгах боломжгүй.',
  'We could not find this address. Check the spelling.': 'Энэ хаягийг олсонгүй. Бичлэгээ шалгана уу.',
  'Upload a PDF, Word (.docx) or plain-text file.': 'PDF, Word (.docx) эсвэл текст файл оруулна уу.',
  'The file is larger than 10 MB.': 'Файл 10 MB-аас том байна.',
  'Choose a file.': 'Файл сонгоно уу.',
  'There is no such document.': 'Ийм баримт байхгүй.',
  'Add at least one test account.': 'Дор хаяж нэг тест бүртгэл нэмнэ үү.',
  'Each test account needs a different role name.': 'Тест бүртгэл бүр өөр эрхийн нэртэй байх ёстой.',
  'Tell us whether this is a test environment or the live system.': 'Энэ нь тест орчин уу, ажиллаж буй систем үү гэдгийг сонгоно уу.',
  'Confirm all three statements.': 'Гурван мэдэгдлийг бүгдийг нь баталгаажуулна уу.',
  'This link is no longer valid. Ask the buyer for a new one.': 'Энэ холбоос хүчингүй болсон. Худалдан авагчаас шинийг хүснэ үү.',
  'Add test accounts first.': 'Эхлээд тест бүртгэл нэмнэ үү.',
  'Confirm the website permission first.': 'Эхлээд вэбсайтын зөвшөөрлөө баталгаажуулна уу.',
  'Signed-in and API checks are part of the Delivery Inspection. During early access they are open to pilot customers: write to hello@tengvori.com.': 'Нэвтэрсэн хэсэг болон API-ийн шалгалт нь Хүлээн авах шалгалтын нэг хэсэг. Эрт хандалтын үед pilot хэрэглэгчдэд нээлттэй: hello@tengvori.com хаягаар бичнэ үү.',
};
export const errorMn = (msg: string) => ERRORS[msg] ?? msg;
export const PURPOSE_TEXT: Record<string, { en: string; mn: string }> = { accept: { en: 'Accept a new delivery', mn: 'Шинэ ажил хүлээн авах' }, fix: { en: 'Check a recent fix', mn: 'Саяын засварыг шалгах' }, monitor: { en: 'Monitor my software', mn: 'Програмаа тогтмол хянах' } };
export const STATE_TEXT: Record<string, { en: string; mn: string }> = { queued: { en: 'Waiting to start', mn: 'Эхлэхийг хүлээж байна' }, running: { en: 'Running', mn: 'Явагдаж байна' }, completed: { en: 'Completed', mn: 'Дууссан' }, partial: { en: 'Stopped early', mn: 'Эрт зогссон' }, failed: { en: 'Could not run', mn: 'Ажиллуулж чадсангүй' }, cancelled: { en: 'Stopped', mn: 'Зогсоосон' }, expired: { en: 'Expired', mn: 'Хугацаа дууссан' } };
