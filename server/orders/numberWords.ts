/**
 * So'z bilan aytilgan sonlar (sof): egasi ko'pincha ovozda «bir million so'mdan», «o'n besh foiz», «полтора миллиона» deydi —
 * ular ham u aytgan son. Faqat «egasi shu sonni aytganmi» savoli uchun: hisob-kitobga ishlatilmaydi.
 */
const SMALL: readonly [RegExp, number][] = [
  [/^(?:bir|bitta)$/, 1], [/^ikk(?:i|ita)$/, 2], [/^uch(?:ta)?$/, 3], [/^to'rt(?:ta)?$/, 4], [/^besh(?:ta)?$/, 5], [/^olti(?:ta)?$/, 6], [/^yetti(?:ta)?$/, 7], [/^sakkiz(?:ta)?$/, 8], [/^to'qqiz(?:ta)?$/, 9],
  [/^o'n(?:ta)?$/, 10], [/^yigirma(?:ta)?$/, 20], [/^o'ttiz(?:ta)?$/, 30], [/^qirq(?:ta)?$/, 40], [/^ellik(?:ta)?$/, 50], [/^oltmish(?:ta)?$/, 60], [/^yetmish(?:ta)?$/, 70], [/^sakson(?:ta)?$/, 80], [/^to'qson(?:ta)?$/, 90],
  [/^од(?:ин|на|но|ного|ной|ну)$/, 1], [/^дв(?:а|е|ух|ум)$/, 2], [/^тр(?:и|ех|ем)$/, 3], [/^четыр(?:е|ех|ем)$/, 4], [/^пят(?:ь|и)$/, 5], [/^шест(?:ь|и)$/, 6], [/^сем(?:ь|и)$/, 7], [/^вос(?:емь|ьми)$/, 8], [/^девят(?:ь|и)$/, 9],
  [/^десят(?:ь|и)$/, 10], [/^одиннадцат[ьи]$/, 11], [/^двенадцат[ьи]$/, 12], [/^тринадцат[ьи]$/, 13], [/^четырнадцат[ьи]$/, 14], [/^пятнадцат[ьи]$/, 15], [/^шестнадцат[ьи]$/, 16], [/^семнадцат[ьи]$/, 17], [/^восемнадцат[ьи]$/, 18], [/^девятнадцат[ьи]$/, 19],
  [/^двадцат[ьи]$/, 20], [/^тридцат[ьи]$/, 30], [/^сорока?$/, 40], [/^пят(?:ьдесят|идесяти)$/, 50], [/^шест(?:ьдесят|идесяти)$/, 60], [/^сем(?:ьдесят|идесяти)$/, 70], [/^вос(?:емьдесят|ьмидесяти)$/, 80], [/^девяност[оа]$/, 90],
  [/^ст[оа]$/, 100], [/^дв(?:ести|ухсот)$/, 200], [/^тр(?:иста|ехсот)$/, 300], [/^четыр(?:еста|ехсот)$/, 400], [/^пят(?:ьсот|исот)$/, 500], [/^шест(?:ьсот|исот)$/, 600], [/^сем(?:ьсот|исот)$/, 700], [/^вос(?:емьсот|ьмисот)$/, 800], [/^девят(?:ьсот|исот)$/, 900],
];
const SCALE: readonly [RegExp, number][] = [
  [/^(?:ming|тысяч[аиуе]?|тыс)$/, 1e3], [/^(?:million|mln|миллион(?:а|ов|у)?|млн)$/, 1e6], [/^(?:milliard|mlrd|миллиард(?:а|ов|у)?|млрд)$/, 1e9],
];
/** «milliondan», «mingga», «yuztadan»: o'zbekcha qo'shimcha sonning o'zini o'zgartirmaydi. Avval kelishik, keyin «ta» («bittadan» → «bitta») */
const CASE = /(?:dan|gacha|ga|ning|ni|lik|cha|da|дан|гача|га|нинг|ни|лик|ча|да)$/, COUNT = /(?:ta|та)$/;
const CYRILLIC: Record<string, string> = { бир: 'bir', икки: 'ikki', уч: 'uch', тўрт: "to'rt", беш: 'besh', олти: 'olti', етти: 'yetti', саккиз: 'sakkiz', тўққиз: "to'qqiz", ўн: "o'n", йигирма: 'yigirma', ўттиз: "o'ttiz", қирқ: 'qirq', эллик: 'ellik', юз: 'yuz', минг: 'ming', ярим: 'yarim' };
const lookup = (list: readonly [RegExp, number][], w: string): number | null => list.find(([re]) => re.test(w))?.[1] ?? null;

type Part = { small: number } | { hundred: true } | { half: true } | { scale: number };
function part(raw: string): Part | null {
  const digits = /^\d+(?:[.,]\d+)?$/.test(raw) ? Number(raw.replace(',', '.')) : null;
  if (digits !== null) return { small: digits };
  const bare = raw.replace(CASE, '');
  for (const form of [raw, bare, bare.replace(COUNT, '')]) {
    const w = CYRILLIC[form] ?? form;
    if (w === 'yuz') return { hundred: true };
    if (w === 'yarim') return { half: true };
    if (w === 'полтора' || w === 'полутора') return { small: 1.5 };
    const small = lookup(SMALL, w), scale = lookup(SCALE, w);
    if (small !== null) return { small };
    if (scale !== null) return { scale };
  }
  return null;
}

/** Matndagi so'z bilan aytilgan sonlar: «bir yarim million» — 1 500 000, «besh yuz ming» — 500 000, «2 million 300 ming» — 2 300 000 */
export function numberWords(text: string): Set<number> {
  const out = new Set<number>(), words = text.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/ё/g, 'е').match(/\d+(?:[.,]\d+)?|[\p{L}']+/gu) ?? [];
  let total = 0, cur = 0, seen = false;
  const flush = () => { if (seen && total + cur > 0) out.add(total + cur); total = 0; cur = 0; seen = false; };
  for (const w of words) {
    const p = part(w);
    if (!p) { flush(); continue; }
    if ('scale' in p) { total += (cur || 1) * p.scale; cur = 0; }
    else if ('hundred' in p) cur = cur % 100 > 0 && cur < 10 ? cur * 100 : cur + 100;
    else if ('half' in p) cur += 0.5;
    else {
      // «besh olti ming» — ikkita son: yangisi oldingisining bo'sh xonasiga sig'masa, alohida boshlanadi
      const room = cur === 0 || (cur % 100 === 0 && p.small < 100) || (cur % 10 === 0 && p.small < 10);
      if (!room) flush();
      cur += p.small;
    }
    seen = true;
  }
  flush();
  return out;
}
