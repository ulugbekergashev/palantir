/**
 * Egasining og'zaki roziligi («ha, yoqaver») — sof qoida. Qoida modelning taxminiga emas, egasining o'z gapiga qarab yoqiladi:
 *   - gapdagi HAMMA so'z rozilik lug'atidan bo'lsa — ha («ha, lekin soat 9 da» — o'zgartirish, rozilik emas);
 *   - rad so'zi bo'lsa — yo'q;
 *   - yolg'iz «yoq» — noaniq: ovozdan o'girilgan «yo'q» ham, «(chiroqni) yoq» ham shunday yoziladi. Tugma so'raladi.
 */
const AGREE = new Set([
  'ha', 'haa', 'xa', 'hop', 'xop', "xo'p", "ho'p", 'mayli', 'maylida', 'roziman', 'rozi', 'albatta', "bo'ladi", 'boladi', "bo'pti", 'bopti', 'ok', 'okey', 'okay', "to'g'ri", "tog'ri", 'yoqilsin', 'ochilsin', 'tasdiqlayman',
  'да', 'ага', 'давай', 'давайте', 'хорошо', 'ладно', 'согласен', 'согласна', 'подтверждаю', 'включай', 'включи', 'включайте', 'открывай', 'открой', 'открывайте', 'ок', 'окей', 'конечно', 'верно', 'правильно',
  'ха', 'ҳа', 'хоп', 'хўп', 'майли', 'розиман', 'бўлади', 'албатта', 'ёқилсин', 'очилсин', 'тўғри',
]);
/** Rozilik yonida keladigan, ma'noni o'zgartirmaydigan so'zlar */
const FILLER = new Set([
  'yoq', 'yoqing', 'yoqaver', 'yoqavering', 'yoqib', "qo'y", "qo'ying", "qo'yaver", "qo'yavering", 'yoqsin', 'qoida', 'qoidani', 'qoidalarni', 'och', 'oching', 'ochaver', 'ochavering', 'ochib', 'daftar', 'daftarni', 'daftarlarni', 'shu', 'shuni', 'shunday', 'shundayligicha', 'uni', 'buni', 'ham', 'ikkalasini', 'ikkisini', 'uchalasini',
  'hammasini', 'barchasini', 'qil', 'qiling', 'qilaver', 'qilavering', 'iltimos', 'rahmat', 'endi', 'hozir', 'juda', 'yaxshi', 'zo\'r', 'boshla', 'boshlang', 'boshlayver', 'ishlasin', 'ishlayversin', 'saqla', 'saqlang', 'kerak',
  'это', 'его', 'их', 'оба', 'обе', 'все', 'всё', 'правило', 'правила', 'тетрадь', 'журнал', 'таблицу', 'пожалуйста', 'спасибо', 'так', 'пусть', 'работает', 'будет', 'сохрани', 'сделай', 'запускай', 'отлично', 'супер',
  'ёқ', 'ёқинг', 'ёқавер', 'оч', 'очинг', 'очавер', 'дафтарни', 'қоидани', 'шуни', 'ҳам', 'раҳмат', 'илтимос', 'яхши', 'қилинг', 'қил',
]);
const REFUSE = new Set([
  "yo'q", "yo'qe", 'emas', 'kerakmas', 'bekor', 'keyin', 'keyinroq', 'kerakemas', "to'xtat", "to'xta", 'yoqma', 'yoqmang', 'ochma', 'ochmang',
  'нет', 'не', 'неа', 'потом', 'позже', 'отмена', 'отмени', 'стоп', 'йўқ', 'эмас', 'кейин', 'бекор',
]);
/** Uzun gap — rozilikdan ko'ra ko'proq narsa: shart, savol, yangi istak */
const MAX_WORDS = 8;

export type Consent = 'yes' | 'no' | 'unclear';

/** ownerNow — egasining shu xabari; birinchi qatori — vaqt va kanal yorlig'i (agent.ts nowLabel) */
export function saidYes(ownerNow: string | undefined): Consent {
  const said = (ownerNow ?? '').replace(/^\[[^\]\n]*\][^\n]*(\n|$)/, '').toLowerCase().replace(/[ʻʼ’‘`´ʹ]/g, "'");
  const words = said.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  if (!words.length) return 'unclear';
  if (words.some(w => REFUSE.has(w))) return 'no';
  if (said.includes('?') || words.length > MAX_WORDS) return 'unclear';
  return words.some(w => AGREE.has(w)) && words.every(w => AGREE.has(w) || FILLER.has(w)) ? 'yes' : 'unclear';
}
