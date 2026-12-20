/**
 * Allaqachon bilimda bor matn (profil, faktlar, faol sahifalar): undagi raqam va havola qayta yozilsa, egasi uni qayta aytishi shart
 * emas (toolkit.ts assertOwnNumbers). Bilimga yozuvchi asboblar ham, gapdan tuzilgan qoida ham shundan foydalanadi
 */
import { businesses, type BusinessRow } from '../db';
import { facts as notes, vault as knowledge } from './vault';

const profileOf = (biz: BusinessRow) => (businesses.byId(biz.id) ?? biz).profile;
const written = (biz: BusinessRow): string[] => [...notes.all(biz.id).map(n => n.text),
  ...knowledge.list(biz.id, 'page').filter(p => p.status === 'active').map(p => `${p.question}\n${p.answer}`)];

export const knownText = (biz: BusinessRow): string => [JSON.stringify(profileOf(biz)), ...written(biz)].join('\n');
/** Faqat egasi aytgani: profil xizmat maydonlarisiz (brend rangi, id va sozlamadagi sonlar «egasi aytgan summa» bo'lib ko'rinmasin) */
export const toldText = (biz: BusinessRow): string => [...profileOf(biz).offerings.map(o => `${o.name}: ${o.price}`), ...written(biz)].join('\n');
