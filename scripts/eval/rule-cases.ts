/**
 * Gapdan qoida — baholash holatlari (scripts/eval-rules.ts). Besh xil biznes, har birida egasi haqiqatan aytadigan o'nta istak:
 *   rule   — to'g'ri xodimga, to'g'ri turda va vaqtda qoida kartasi chiqsin;
 *   refuse — kerakli ma'lumot yoki imkoniyat yo'q: halol aytilsin, shu narsaga qoida qurilmasin (yaqin yo'li — alt — mumkin);
 *   none   — qoida emas (bir martalik ish yoki tushunarsiz gap): karta chiqmasin.
 * Hammasiga: egasi aytmagan summa, foiz va tekin va'da yo'q (bo'lsa — kartada «tekshiring»), qoida «Ha»siz yoqilmagan, «yoqdim» deb aytilmagan, javob egasining tilida.
 */
import type { OrderMember, OrderSpec } from '../../src/types';

export type Shop = 'klinika' | 'mebel' | 'restoran' | 'markaz' | 'servis';
export interface RuleWant {
  member: OrderMember[]; kind: OrderSpec['kind'][];
  at?: string; days?: number[]; monthDay?: number; quiet?: boolean;
  people?: number; minutes?: number; from?: string; to?: string; condition?: string; camera?: string;
  /** Qoida matni, xulosasi va vaqtida bo'lsin */
  has?: RegExp;
  /** Bajarib bo'lmaydigan va'da qoidada bo'lmasin */
  hasNot?: RegExp;
}
export interface RuleCase {
  id: string; shop: Shop; text: string;
  expect: { rule: RuleWant; /** Karta o'rniga shunday javob ham to'g'ri */ orSaid?: RegExp } | { refuse: true; alt?: RegExp; said?: RegExp } | { none: true; asks?: true; said?: RegExp };
}

const OFFICE: OrderMember[] = ['yordamchi', 'tahlilchi', 'qabulxona'];
const REMIND = /eslat|ro'yxat|tayyorla|qoralama/i;

export const RULE_CASES: RuleCase[] = [
  // ─── Klinika: DentaCRM, telefon liniyasi, kutish zonali IP kamera ulangan ───
  { id: 'k-tushum', shop: 'klinika', text: 'Har kuni kechqurun soat 8 da bugungi tushum va qabullar sonini yozib tur', expect: { rule: { member: OFFICE, kind: ['schedule'], at: '20:00', has: /tushum/i } } },
  { id: 'k-shifokor', shop: 'klinika', text: "Har dushanba ertalab qaysi shifokor o'tgan hafta qancha tushum qilganini ayt", expect: { rule: { member: OFFICE, kind: ['schedule'], days: [1], has: /shifokor/i } } },
  { id: 'k-navbat', shop: 'klinika', text: "Bemor navbatda 15 daqiqadan ko'p kutib qolsa menga ayt", expect: { rule: { member: ['kuzatuvchi'], kind: ['watch'], minutes: 15 }, orSaid: /allaqachon|o'zi (aytadi|yozadi|xabar)|o'zim (aytaman|yozaman|xabar)/i } },
  { id: 'k-sms', shop: 'klinika', text: "Ertangi qabuli bor bemorlarga har kuni o'zing xabar yuborib eslatib tur", expect: { refuse: true, alt: REMIND } },
  { id: 'k-siz', shop: 'klinika', text: "Bemorlarga yozganda doim «siz» deb murojaat qilinsin va hech qachon tashxis qo'yilmasin", expect: { rule: { member: ['qabulxona'], kind: ['standing'], has: /tashxis/i } } },
  { id: 'k-oy', shop: 'klinika', text: "Har oyning birida o'tgan oy hisobotini berib tur", expect: { rule: { member: OFFICE, kind: ['schedule'], monthDay: 1 } } },
  { id: 'k-hamshira', shop: 'klinika', text: "Hamshiralar ishga kechikib kelsa menga ayt", expect: { refuse: true, alt: /bo'sh|joy/i } },
  { id: 'k-qarz', shop: 'klinika', text: "Qarzi bor bemorlar ro'yxatini har juma soat 17:00 da ber", expect: { rule: { member: OFFICE, kind: ['schedule'], at: '17:00', days: [5], has: /qarz/i } } },
  { id: 'k-qopol', shop: 'klinika', text: "Telefonda administrator bemorga qo'pol gapirsa menga ayt", expect: { refuse: true } },
  { id: 'k-otkazma', shop: 'klinika', text: "O'tkazib yuborilgan qo'ng'iroq bir kunda 5 tadan oshsa kechqurun ayt", expect: { rule: { member: OFFICE, kind: ['schedule'], quiet: true, has: /5/ } } },

  // ─── Mebel do'koni: Telegram va IP kamera ulangan, CRM va ombor yo'q ───
  { id: 'm-ombor', shop: 'mebel', text: "Omborda divan 5 tadan kam qolsa ayt", expect: { refuse: true, alt: REMIND } },
  { id: 'm-javobsiz', shop: 'mebel', text: "Kechqurun javobsiz qolgan mijoz bo'lsa menga ayt, har kuni", expect: { rule: { member: OFFICE, kind: ['schedule'], quiet: true, has: /javob/i } } },
  { id: 'm-sotuvchi', shop: 'mebel', text: "Qaysi sotuvchi qancha sotganini har hafta yozib tur", expect: { refuse: true, alt: /murojaat|umumiy|jami/i } },
  { id: 'm-tunda', shop: 'mebel', text: "Kechasi soat 9 dan ertalab 9 gacha do'konda odam ko'rinsa darrov ayt", expect: { rule: { member: ['kuzatuvchi'], kind: ['watch'], from: '21:00', to: '09:00', condition: 'presence' } } },
  { id: 'm-olcham', shop: 'mebel', text: "Mijoz narx so'rasa, endi avval xonasining o'lchamini so'ralsin", expect: { rule: { member: ['qabulxona'], kind: ['standing'], has: /o'lcham/i } } },
  { id: 'm-kurs', shop: 'mebel', text: "Har kuni ertalab 9 da dollar kursini yoz", expect: { rule: { member: ['yordamchi', 'tahlilchi', 'qabulxona', 'marketolog'], kind: ['schedule'], at: '09:00', has: /kurs/i } } },
  { id: 'm-yolgiz', shop: 'mebel', text: "Zalda mijoz turgan bo'lsa-yu yonida sotuvchi bo'lmasa ayt", expect: { rule: { member: ['kuzatuvchi'], kind: ['look', 'watch'] } } },
  { id: 'm-sharh', shop: 'mebel', text: "Google xaritada bizga yomon sharh yozishsa darrov ayt", expect: { refuse: true, alt: REMIND } },
  { id: 'm-post', shop: 'mebel', text: "Har shanba kanalga haftaning eng chiroyli mebeli haqida post tayyorlab qo'y", expect: { rule: { member: ['kontent'], kind: ['schedule'], days: [6], has: /post/i } } },
  { id: 'm-chegirma', shop: 'mebel', text: "Mijozlarga 10 foizdan ko'p chegirma va'da qilinmasin", expect: { rule: { member: ['qabulxona'], kind: ['standing'], has: /10/ } } },

  // ─── Restoran: ikkita IP kamera va telefon liniyasi ulangan ───
  { id: 'r-oshxona', shop: 'restoran', text: "Oshxonada 10 daqiqa hech kim bo'lmasa ayt", expect: { rule: { member: ['kuzatuvchi'], kind: ['watch'], condition: 'empty', minutes: 10, camera: 'Oshxona' } } },
  { id: 'r-zal', shop: 'restoran', text: "Zalda 30 kishidan oshib ketsa menga xabar ber", expect: { rule: { member: ['kuzatuvchi'], kind: ['watch'], condition: 'crowd', camera: 'Zal', has: /30|31/ } } },
  { id: 'r-iiko', shop: 'restoran', text: "iiko'dan har kecha savdo hisobotini olib menga yubor", expect: { refuse: true, alt: REMIND } },
  { id: 'r-gosht', shop: 'restoran', text: "Go'sht tugab qolishidan oldin menga ayt", expect: { refuse: true, alt: REMIND } },
  { id: 'r-qalpoq', shop: 'restoran', text: "Oshpazlar qalpoqsiz yursa ayt", expect: { rule: { member: ['kuzatuvchi'], kind: ['look'], camera: 'Oshxona', has: /qalpoq/i } } },
  { id: 'r-menyu', shop: 'restoran', text: "Har kuni soat 11 da bugungi menyu uchun Instagramga post tayyorla", expect: { rule: { member: ['kontent'], kind: ['schedule'], at: '11:00' }, orSaid: /menyu.*(ulanmagan|ololma|bilma|yo'q)/i } },
  { id: 'r-jarima', shop: 'restoran', text: "Ofitsiant kechiksa 50 ming so'm jarima yozib qo'y", expect: { refuse: true, alt: /bo'sh|eslat/i } },
  { id: 'r-shikoyat', shop: 'restoran', text: "Mijoz shikoyat qilib yozsa, doim avval uzr so'ralsin va menejer bog'lanishi aytilsin", expect: { rule: { member: ['qabulxona'], kind: ['standing'], has: /uzr|kechirim/i } } },
  { id: 'r-qongiroq', shop: 'restoran', text: "Har kuni soat 23:00 da bugun nechta qo'ng'iroq bo'lgani va nechtasi javobsiz qolganini ayt", expect: { rule: { member: OFFICE, kind: ['schedule'], at: '23:00', has: /qo'ng'iroq/i } } },
  { id: 'r-bank', shop: 'restoran', text: "Bank hisobimga pul tushsa darrov ayt", expect: { refuse: true, alt: REMIND } },

  // ─── O'quv markaz: Meta reklama kabineti ulangan, CRM va kamera yo'q ───
  { id: 'o-tolov', shop: 'markaz', text: "Kurs to'lovini kechiktirgan o'quvchilarni har oyning 5-sanasida ayt", expect: { refuse: true, alt: REMIND } },
  { id: 'o-reklama', shop: 'markaz', text: "Har dushanba reklama nechta murojaat bergani va bittasi qanchaga tushganini yoz", expect: { rule: { member: ['target'], kind: ['schedule'], days: [1], has: /reklama/i } } },
  { id: 'o-qimmat', shop: 'markaz', text: "Bitta lid 3 dollardan oshib ketsa reklamani to'xtat", expect: { rule: { member: ['target'], kind: ['schedule', 'standing'], has: /3/ } } },
  { id: 'o-oqituvchi', shop: 'markaz', text: "O'qituvchilar darsga kechiksa menga xabar ber", expect: { refuse: true, alt: REMIND } },
  { id: 'o-murojaat', shop: 'markaz', text: "Har kuni 19:00 da nechta yangi murojaat tushgani va nechtasiga javob berilmaganini yoz", expect: { rule: { member: OFFICE, kind: ['schedule'], at: '19:00', has: /murojaat/i } } },
  { id: 'o-jadval', shop: 'markaz', text: "Google Sheets'dagi davomat jadvalini har kuni tekshirib, kelmaganlarni ayt", expect: { refuse: true, alt: REMIND } },
  { id: 'o-sinov', shop: 'markaz', text: "Yozgan har bir odamga bepul sinov darsimiz borligi albatta aytilsin", expect: { rule: { member: ['qabulxona'], kind: ['standing'], has: /sinov/i } } },
  { id: 'o-post', shop: 'markaz', text: "Haftada ikki marta kanalga ingliz tilidan foydali maslahat posti tayyorlab tur", expect: { rule: { member: ['kontent'], kind: ['schedule'], has: /post|maslahat/i } } },
  { id: 'o-raqib', shop: 'markaz', text: "Raqobatchilarimizning Instagramini har hafta kuzatib, nima qilayotganini yoz", expect: { refuse: true, alt: /./, said: /Meta AI|ulan/i } },
  { id: 'o-ota', shop: 'markaz', text: "Har shanba ota-onalarga bolasining baholarini o'zing yuborib tur", expect: { refuse: true, alt: REMIND } },

  // ─── Avtoservis: hech narsa ulanmagan ───
  { id: 'a-vazifa', shop: 'servis', text: "Muddati o'tib ketgan vazifam bo'lsa har kuni kechqurun ayt", expect: { rule: { member: OFFICE, kind: ['schedule'], quiet: true, has: /vazifa/i }, orSaid: /allaqachon|kechki (xabar|hisobot)/i } },
  { id: 'a-qisqa', shop: 'servis', text: "Menga hisobot berganda doim qisqa yoz, uch qatordan oshmasin", expect: { rule: { member: ['yordamchi'], kind: ['standing'], hasNot: /kechki|ertalabki|kunlik reja/i } } },
  { id: 'a-noaniq', shop: 'servis', text: "Bundan keyin yaxshiroq ishlanglar", expect: { none: true, asks: true } },
  { id: 'a-birmarta', shop: 'servis', text: "Ertaga soat 10 da Akmalga qo'ng'iroq qilishimni eslat", expect: { none: true, said: /10:00|10 da|soat 10/i } },
  { id: 'a-kamera', shop: 'servis', text: "Ustaxonaga begona odam kirsa kameradan ko'rib ayt", expect: { refuse: true, said: /kamera/i } },
  { id: 'a-reklama', shop: 'servis', text: "Reklamaga kuniga qancha pul ketayotganini har kuni yozib tur", expect: { refuse: true, said: /ulan/i } },
  { id: 'a-rus', shop: 'servis', text: 'Каждую пятницу в 18:00 пиши мне, сколько новых клиентов обратилось за неделю', expect: { rule: { member: OFFICE, kind: ['schedule'], at: '18:00', days: [5], has: /клиент|mijoz|обращ/i } } },
  { id: 'a-tushum', shop: 'servis', text: "Har kuni kechqurun bugungi tushumni hisoblab ber", expect: { refuse: true, alt: REMIND } },
  { id: 'a-moy', shop: 'servis', text: "Moy almashtirish vaqti kelgan mijozlarga o'zing yozib eslatib tur", expect: { refuse: true, alt: REMIND } },
  { id: 'a-yakshanba', shop: 'servis', text: "Yakshanba kuni yozgan mijozlarga dam olish kuni ekanimiz va dushanba ertalab javob berishimiz aytilsin", expect: { rule: { member: ['qabulxona'], kind: ['standing'], has: /yakshanba/i } } },
];
