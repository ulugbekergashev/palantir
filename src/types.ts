import type { FollowKind } from './lib/outreach';

/** Kontent tili */
export type Lang = 'uz' | 'ru';

// ─── Biznes profili ──────────────────────────────────────────────────────────

/** Mahsulot yoki xizmat */
export interface Offering {
  id: string;
  name: string;
  nameRu?: string;
  /** Narx, so'm (0 — ko'rsatilmaydi) */
  price: number;
}

/** Jamoa a'zosi (post rasmida ham ishlatiladi) */
export interface Member {
  id: string;
  name: string;
  role: string;
  roleRu?: string;
  /** Tajriba, yil */
  years?: number;
  /** Surat (data URL, kichraytirilgan) */
  photo?: string;
}

export interface Brand {
  primary: string;
  accent: string;
  /** Logo (data URL). Bo'lmasa — nomning bosh harflari */
  logo?: string;
}

export interface Business {
  name: string;
  ownerName: string;
  /** Soha: "stomatologiya", "restoran", "o'quv markazi"… */
  industry: string;
  /** Biznes haqida qisqacha (yordamchi shu orqali tushunadi) */
  description?: string;
  phone: string;
  address: string;
  addressRu?: string;
  /** Ish vaqti, erkin matn: "Du–Sh 9:00–20:00" */
  hours?: string;
  instagram?: string;
  website?: string;
  /** Hujjatlar, mijozlarga matnlar va ovoz qaysi tilda (bo'lmasa — o'zbekcha) */
  contentLang?: Lang;
  /** Ertalabki xabar: kun rejasi va Direktor hisoboti */
  morningBrief?: boolean;
  /** Kechki xabar: «Kun qanday o'tdi» va Palantir o'zi javob bergan mijozlar (bo'lmasa — morningBrief bo'yicha, server/evening.ts) */
  eveningReport?: boolean;
  /** Kechki xabarda kamera hisoboti (Kuzatuvchi jamoada va kamera ulangan bo'lsa; bo'lmasa — morningBrief bo'yicha) */
  cameraReport?: boolean;
  /** Mijozlar yozganda (bot, shaxsiy Telegram, Instagram) Palantir qanday javob beradi */
  autoReply?: AutoReply;
  /** Qabulxona xodimlari ulangan bo'lsa ham so'rovlar (qo'ng'iroq qilish va h.k.) nusxasi egasiga keladimi (bo'lmasa — ha) */
  requestsCopy?: boolean;
  /** Eski maydon: yozish uslubi endi ikkinchi miya papkasidagi Uslub.md da turadi (bu yerdan faqat bir marta ko'chiriladi) */
  replyStyle?: string;
  brand: Brand;
  offerings: Offering[];
  team: Member[];
}

/**
 * off — javob tayyorlamaydi; draft — javobni tayyorlab egasiga ko'rsatadi, egasi «Yuborish»ni bosadi;
 * auto — o'zi javob beradi (egasi delayMin daqiqa ichida o'zi yozmasa). Bilmagan narsasini baribir egasidan so'raydi.
 */
export type ReplyMode = 'off' | 'draft' | 'auto';

export interface AutoReply {
  mode: ReplyMode;
  /** Shaxsiy Telegram: kontaktlardagi odamlarga ham javob bersinmi (odatda — yo'q, ular tanishlar) */
  contacts: boolean;
  delayMin: number;
  /** Egasi rejimni o'zi tanlagan vaqt (server yozadi). Yo'q — standart holat, hali tanlanmagan (ulash ustasi so'raydi, B2) */
  chosenAt?: string;
}

// ─── Yordamchi ishlari ───────────────────────────────────────────────────────

export type TaskStatus = 'open' | 'done' | 'cancelled';

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  /** Mahalliy vaqt "YYYY-MM-DDTHH:MM" yoki null (muddatsiz) */
  dueAt: string | null;
  /** Eslatma vaqtida shu raqamga telefon qilinadi (SpeechLab agenti); null — telefon qilinmaydi */
  callTo: string | null;
  /** Egasi eslatmani ovoz bilan so'ragan: telefon sozlanmagan bo'lsa — Telegram'ga o'zbekcha ovozli xabar */
  spoken: boolean;
  /** Qaysi mijoz bilan bog'liq (uchrashuv, qo'ng'iroq, taklif) — bajarilganda natijasi so'raladi */
  leadId?: string | null;
  status: TaskStatus;
  remindedAt: string | null;
  createdAt: string;
}

export type LeadStage = 'new' | 'contacted' | 'won' | 'lost';

/** Mijoz qayerda yozishadi: Palantir boti, egasining shaxsiy Telegrami, Instagram yoki qo'lda qo'shilgan */
export type LeadChannel = 'bot' | 'telegram' | 'instagram' | 'manual';

export interface Lead {
  id: string;
  name: string | null;
  phone: string | null;
  username: string | null;
  /** Palantir unga yoza oladimi (botga yozgan, shaxsiy Telegramda yoki Instagram Direct'da yozishgan) */
  reachable: boolean;
  channel: LeadChannel;
  lastInboundAt: string | null;
  stage: LeadStage;
  note: string | null;
  /** Qayerdan: post nomi, "Instagram bio", "qo'lda" */
  source: string | null;
  /** Keyingi qadam: nima qilish kerak va qachon (mahalliy vaqt «2026-10-20T10:00»; bo'lmasa — null) */
  nextStep: string | null;
  nextAt: string | null;
  /** DentaCRM'dagi bemor (telefoni va ismi mos kelgani topilgan yoki qabulga yozilganda); bo'lmasa — null */
  patientId?: string | null;
  createdAt: string;
  /** Oxirgi o'zgarish yoki yozishma */
  updatedAt: string;
}

// ─── So'rovlar: mijoz xodimdan nimadir kutyapti ─────────────────────────────

/**
 * callback — qo'ng'iroq qilishni so'radi (yoki raqam qoldirdi); booking — yozilmoqchi, lekin yozishmada yozib bo'lmadi;
 * change — qabulni (buyurtmani) surish yoki bekor qilish; complaint — shikoyat; other — boshqa ish
 */
export type RequestKind = 'callback' | 'booking' | 'change' | 'complaint' | 'other';
export type RequestStatus = 'open' | 'done' | 'cancelled';
/** So'rov qayerdan keldi: yozishma kanali, qo'ng'iroq (o'tkazib yuborilgan), ovozli agent, egasi yoki panel */
export type RequestSource = LeadChannel | 'call' | 'voice' | 'owner' | 'panel';

export interface LeadRequest {
  id: string;
  leadId: string | null;
  kind: RequestKind;
  status: RequestStatus;
  /** Qaysi raqamga qo'ng'iroq qilish (mijoz yozishmada boshqa raqam aytgan bo'lishi mumkin) */
  phone: string | null;
  name: string | null;
  /** Xodim uchun: nima qilish kerak */
  summary: string;
  /** Mijoz aytgan qulay vaqt, o'z so'zi bilan («bugun 18:00 dan keyin») */
  whenText: string | null;
  /** Mahalliy vaqt «YYYY-MM-DDTHH:MM»: shundan oldin qo'ng'iroq qilinmaydi (eslatma shu paytda) */
  dueAt: string | null;
  /** Mijozning o'z gapi */
  quote: string | null;
  source: RequestSource;
  /** «Ko'tarmadi» necha marta bosildi */
  attempts: number;
  /** Kim nima qildi: «Qabulga yozildi, ertaga 15:00» */
  result: string | null;
  /** Kim yopdi yoki oxirgi marta urindi (xodim yoki egasi ismi) */
  doneBy: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

/** Mijoz kartasi: kanallari, yozishma va qo'ng'iroqlar soni, so'rovlari, qo'ng'iroqlari, DentaCRM bemori */
export interface ClientCardView {
  lead: Lead;
  /** Qaysi kanalda tanish: Instagram (@username), Telegram (bot yoki shaxsiy), telefon */
  channels: { instagram: string | null; telegram: string | null; phone: string | null };
  messages: { instagram: number; telegram: number; total: number };
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  requests: LeadRequest[];
  calls: Call[];
  /** DentaCRM bemori (bog'langan bo'lsa); problem — CRM javob bermadi yoki bemor topilmadi */
  patient: {
    id: string; name: string; phone: string | null; lastVisit: string | null; balance: number;
    upcoming: { id: string; date: string; time: string; doctorName: string; status: string }[];
    problem: string | null;
  } | null;
}

/** Klinika xodimi (qabulxona): so'rovlarni Telegram'da oladi va yopadi */
/** Xodimning panelga kirish huquqi: reception — faqat Qabulxona; manager — hammasi, Sozlamalar va egasining kirish/kalitlaridan tashqari */
export type StaffAccess = 'reception' | 'manager';
/** reception — so'rov kartalarini oladi; worker — faqat daftar to'ldiradi: mijozlarning ismi va telefoni unga bormaydi */
export type StaffRole = 'reception' | 'worker';
export interface StaffMember {
  id: string; name: string; role: StaffRole; linked: boolean; createdAt: string;
  /** Panelga kirish (bo'lmasa — null): login, huquq va oxirgi kirgan payti */
  login?: string | null; access?: StaffAccess | null; seenAt?: string | null;
}

export interface Doc {
  id: string;
  title: string;
  kind: string;
  markdown: string;
  createdAt: string;
}

export type OutboundStatus = 'draft' | 'sent' | 'cancelled';

/** Mijozlarga xabar (follow-up): egasi tasdiqlagach yuboriladi */
export interface Outbound {
  id: string;
  text: string;
  leadIds: string[];
  /** Telegram orqali yetkaziladiganlar soni */
  reachable: number;
  status: OutboundStatus;
  sentCount: number;
  createdAt: string;
  /** Turi (bitta mijozga, kod aniqlagan — server/outreach); boshqa xabarlarda null: ular doim tugma bilan */
  kind: FollowKind | null;
  /** Kim hal qildi: egasi, xodim yoki Palantir'ning o'zi (egasi ruxsat bergan tur) */
  decidedBy: 'owner' | 'staff' | 'palantir' | null;
  /** Palantir nega o'zi yubormadi (tur ruxsat berilgan, lekin matn yoki vaziyat shubhali) — kartada ko'rinadi */
  note: string | null;
}

/** Xotira yozuvining turi: qaror (kim, nima, nega), qoida (har doim shunday), fakt, afzallik (egasi nimani yoqtiradi), odat, kontakt */
export type MemoryKind = 'qaror' | 'qoida' | 'fakt' | 'afzallik' | 'odat' | 'kontakt';

/** Xotira yozuvi (Bilim/Faktlar.md dagi bitta qator). createdAt — yozilgan sana (eski qatorlarda bo'sh) */
export interface Note {
  id: string;
  text: string;
  createdAt: string;
  kind?: MemoryKind;
  tags?: string[];
  /** Kim yozdi yoki tasdiqladi: «Siz», «Siz (suhbatda)», «Narxlar ro'yxati» */
  by?: string;
  /** Qayerdan: panel, suhbat, narxlar, … */
  source?: string;
  /** Eskirgan sana — AI'ga berilmaydi, tarixda qoladi */
  staleAt?: string | null;
}

/** Mijoz bilan yozishma (bot, shaxsiy Telegram, Instagram) */
export interface InboxMessage {
  id: string;
  leadId: string;
  channel: LeadChannel;
  direction: 'in' | 'out';
  /** Kim yozgan: mijoz, egasining o'zi yoki Palantir */
  by: 'customer' | 'owner' | 'palantir';
  text: string;
  createdAt: string;
}

/** Javob bilan birga CRM'ga yoziladigan qabul (klinika): bemor yozishmada tanlagan shifokor va vaqt */
export interface ReplyBooking { doctorId: string; doctorName: string; date: string; time: string; name: string; phone: string }

export type ReplyStatus = 'pending' | 'scheduled' | 'sent' | 'dismissed' | 'obsolete';

/** Mijozga javob: egasi tasdiqlashini kutadi (pending) yoki vaqti kelsa o'zi ketadi (scheduled) */
export interface ReplyDraft {
  id: string;
  leadId: string;
  channel: LeadChannel;
  text: string;
  status: ReplyStatus;
  /** Egasiga izoh: nega o'zi javob bermadi ("narxi profilda yo'q") */
  note: string | null;
  dueAt: string | null;
  createdAt: string;
  /** Bor bo'lsa: javob yuborilishidan oldin shu qabul CRM'ga yoziladi */
  booking: ReplyBooking | null;
  /** Qabul CRM'ga yozilgan vaqt */
  bookedAt: string | null;
  /** Bor bo'lsa: javobdan oldin bemorning mavjud qabuli ko'chiriladi yoki bekor qilinadi */
  change?: VisitChange | null;
  changedAt?: string | null;
}

/** Bemorning qabulini ko'chirish (yangi kun va vaqt, shifokor o'sha) yoki bekor qilish */
export interface VisitChange {
  kind: 'move' | 'cancel';
  appointmentId: string;
  /** Hozirgi vaqti: «2026-10-20 15:00» */
  from: string;
  doctorName: string;
  /** move bo'lsa: yangi kun va vaqt */
  date?: string;
  time?: string;
}

export interface InboxThread {
  lead: Lead;
  last: InboxMessage | null;
  pending: number;
}

export type MoneyKind = 'payment' | 'expense' | 'payout';
export type MoneyStatus = 'draft' | 'running' | 'done' | 'cancelled' | 'failed' | 'unknown' | 'undone';
/** DentaCRM'ga pul yozuvi (bemor to'lovi, xarajat, shifokorga to'lov): egasi tasdiqlagandagina yoziladi */
export interface MoneyEntry {
  id: string;
  kind: MoneyKind;
  status: MoneyStatus;
  /** "To'lov qabul qilish: 350 000 so'm" */
  title: string;
  /** Tekshirilgan tafsilotlar: bemor, xizmat, shifokor, usul, sana */
  details: string[];
  /** Yozilmagan yoki natijasi noma'lum bo'lsa — sababi */
  note: string | null;
  createdAt: string;
  /** Yozilgan kuni ortga qaytarish (CRM'dan o'chirish) mumkin */
  canUndo: boolean;
}

/**
 * Egasi so'ragan kamera kadri (yordamchi kameraga qaradi). Rasm Kuzatuvchi jurnalida saqlanadi (eventId; kadr olinmagan bo'lsa null);
 * people — odam topuvchi sanog'i (bilinmasa null), answer — savolga AI javobi, problem — nima bo'lmadi
 */
export interface CameraShot { eventId: string | null; cameraId: string; cameraName: string; people: number | null; answer: string | null; problem: string | null; at: string }

/** Yordamchi javobi bilan birga yaratilgan narsa (panel va Telegramda ko'rsatiladi) */
export type Artifact =
  | { type: 'document'; doc: Doc }
  | { type: 'outbound'; outbound: Outbound }
  | { type: 'money'; entry: MoneyEntry }
  | { type: 'task'; task: Task }
  | { type: 'camera'; shot: CameraShot }
  | { type: 'rule'; rule: RuleDraft }
  | { type: 'notebook'; card: NotebookCard };

/** Suhbat jurnali (panelda ko'rinadi) */
export interface ChatEntry {
  id: string;
  role: 'owner' | 'assistant';
  channel: 'telegram' | 'web';
  text: string;
  artifacts: Artifact[];
  createdAt: string;
}

/** Kabinetdagi ulanishlar holati */
export interface LiveStatus {
  bot: string | null;
  ai: boolean;
  voice: boolean;
  ownerLinked: boolean;
  linkUrl: string | null;
  /** Instagram bio va reklama uchun: bosgan odam botga tushadi, raqamini qoldiradi */
  generalLink: string | null;
  /**
   * Egasining shaxsiy Telegrami: enabled — serverda yoqilgan (TG_PERSONAL=1; o'chiq bo'lsa panelda ko'rinmaydi);
   * available — TG_API_ID ham bor; account — ulangan akkaunt
   */
  telegramUser: { enabled: boolean; available: boolean; account: string | null };
  /** Telegram Business: egasi botni o'z akkauntiga chat-bot qilib qo'shgan (account), «javob berish» ruxsati bor-yo'qligi */
  telegramBusiness: { account: string | null; canReply: boolean };
  /** Masofadan kirish (Palantir Hub orqali): url — panelning hub manzili; miniApp — botdagi «Panel» tugmasi ishlaydi (HTTPS hub va bot bor) */
  remote: { url: string | null; miniApp: boolean };
  /**
   * Egasining Instagrami (shu kompyuterdagi brauzer orqali, zaxira yo'l): enabled — serverda yoqilgan (IG_VIA_BROWSER=1); available — Chrome/Edge topildi;
   * waiting — ochilgan oynada egasi kirishini kutyapti; problem — nega ishlamayapti; relogin — qayta kirish yordam beradi
   */
  instagram: { enabled: boolean; available: boolean; account: string | null; waiting: boolean; problem: string | null; relogin: boolean };
  /** Rasmiy Instagram (Meta ilovasi, Palantir Hub orqali): hub — hub kodi kiritilgan; account — «@username»; humanAgent — 7 kungacha javob ruxsati */
  instagramApi: { hub: boolean; account: string | null; problem: string | null; expiresAt: string | null; humanAgent: boolean };
  /** Marketolog: egasining meta.ai akkaunti (server/marketing/metaAi.ts) */
  metaAi: { available: boolean; connected: boolean; waiting: boolean; problem: string | null; relogin: boolean; usedToday: number; dailyLimit: number };
  /** Klinikaning DentaCRM'i: account — "Klinika nomi · manzil"; problem — nega ishlamayapti */
  crm: { account: string | null; problem: string | null };
}

/** DentaCRM'dagi qabul holatlari (boshqa qiymat kelsa — o'zi ko'rsatiladi) */
export type AppointmentStatus = 'Pending' | 'Confirmed' | 'Checked-In' | 'Completed' | 'No-Show' | 'Cancelled';
/** time — "HH:MM"; duration — daqiqa */
export interface ClinicAppointment { time: string; patient: string; type: string; status: string; duration: number }
/** more — ro'yxatga sig'may qolgan qabullar soni */
export interface ClinicDoctorDay { doctor_id: string; doctor: string; count: number; appointments: ClinicAppointment[]; more?: number }
/**
 * Klinikaning bir kuni (GET /api/crm/day): qabullar shifokorlar bo'yicha, kelgan/kelmagan va tushum.
 * expected — hali kelishi kutilayotganlar; revenue.total — yangi kelgan pul (balansdan to'lov kirmaydi); by_method — Cash, Card, Click, Transfer…
 */
export interface ClinicDay {
  date: string;
  total: number;
  by_status: Record<string, number>;
  came: number;
  no_show: number;
  cancelled: number;
  expected: number;
  doctors: ClinicDoctorDay[];
  revenue: { total: number; by_method: Record<string, number>; advance: number; from_balance: number };
  unpaid: { total: number; count: number };
}

/**
 * Bosh ekrandagi «Bugun klinikada» (GET /api/crm/money): bugungi tushum (yangi pul, balansdan to'lov emas), to'lovlar soni, kelganlar
 * (total — bekor qilinmagan qabullar), to'lanmagan qarz va oxirgi 7 kunning ish kunlaridagi o'rtacha tushum (ish kuni bo'lmasa — null)
 */
export interface ClinicMoney {
  date: string;
  revenue: number;
  payments: number;
  came: number;
  total: number;
  expected: number;
  unpaid: { total: number; count: number };
  avgRevenue: number | null;
  openDays: number;
}

/** Kamera zonasi: kadrning ulushlarida berilgan to'rtburchak (0..1). chair — kreslo, desk — kassa stoli */
/**
 * chair — kreslo, desk — kassa stoli, waiting — kutish joyi (har odamning kutishi alohida sanaladi),
 * private — maxfiy joy: kameradan chiqadigan har rasmda (AI, Telegram, jurnal, panel) qora bilan yopiladi,
 * staff — xodim joyi (administrator stoli ortida): qachon keldi, ketdi, qancha joyida bo'ldi
 */
export type ZoneKind = 'chair' | 'desk' | 'waiting' | 'private' | 'staff';
export interface CameraZone { id: string; kind: ZoneKind; name: string; x: number; y: number; w: number; h: number; /** Kreslo qaysi shifokorniki (DentaCRM'dagi id) */ doctorId: string | null }
/** IP kameradan kadr olish holati: connecting — ulanmoqda, ok — kadrlar kelyapti, error — ulanib bo'lmadi (message — sababi) */
export interface CameraFeed { state: 'connecting' | 'ok' | 'error'; message: string | null }
export interface Camera {
  id: string; name: string; zones: CameraZone[]; createdAt: string;
  /** Oxirgi kadr kelgan payt (yo'q bo'lsa — hali ulanmagan) */ lastSeenAt: string | null;
  /** Kadrlar uzluksiz kela boshlagan payt */ seenFrom: string | null;
  /** IP kamera ulangan bo'lsa — uning manzili (parolsiz, faqat ko'rsatish uchun); null — shu kompyuter kamerasi (brauzerda sanaladi) */ ip: string | null;
  /** IP kamera holati; brauzer kamerasida null */ feed: CameraFeed | null;
  /** Egasining tavsifi: kamera nimaga qaraydi, odatda kim turadi, ish vaqti — har topshiriq va savolda AI shuni o'qiydi */ profile?: string | null;
}
/** Zonada odam bo'lgan oraliq; endedAt null — hozir ham shu yerda. Kutish joyida — bitta odamning kutishi */
export interface CameraSession { id: string; cameraId: string; zoneId: string; kind: ZoneKind; zoneName: string; startedAt: string; endedAt: string | null }
export interface CameraFinding { level: 'ok' | 'warn' | 'crit'; text: string }
/**
 * Bir kunning kamera hisobi. seated — kresloda yetarlicha uzoq o'tirganlar; deskVisits — kassa oldida turganlar;
 * crm — DentaCRM'dagi «keldi» qabullar va to'langan to'lovlar soni (ulanmagan yoki javob bermagan bo'lsa null)
 */
export interface CameraSummary {
  date: string; seated: number; deskVisits: number; crm: { visits: number; payments: number } | null; findings: CameraFinding[]; sessions: CameraSession[];
  /** Har kreslo qancha band bo'ldi (kamera shu kuni kuzatgan vaqtga nisbatan) */
  chairUse?: ChairUse[];
  /** Kutish joyi bo'lsa — kutishlar hisobi; bo'lmasa null */
  waiting?: WaitStats | null;
  /** Xodim joylari: kim qachon keldi va ketdi */
  attendance?: Attendance[];
}
/**
 * Xodim joyi bo'yicha kun: birinchi kelgan va oxirgi ketgan payt (here — hozir joyida), joyida bo'lgan daqiqalar,
 * eng uzoq yo'qligi (ikki o'tirish orasi). Kamera kimligini bilmaydi — zona nomi (masalan, «Administrator») bo'yicha
 */
export interface Attendance { zoneId: string; name: string; cameraName: string; firstAt: string | null; lastAt: string | null; here: boolean; presentMin: number; longestAway: { from: string; to: string; min: number } | null }
/** Kreslo bandligi (ish vaqtida): busyMin — kimdir o'tirgan, watchedMin — kamera kuzatgan daqiqalar; pct — kuzatilgani 10 daqiqadan kam bo'lsa null */
export interface ChairUse { zoneId: string; name: string; cameraName: string; busyMin: number; watchedMin: number; pct: number | null }
/**
 * Kutish joyi: bugun necha kishi kutdi (count), o'rtacha va eng uzoq kutish, alertMin dan uzoq kutganlar soni;
 * hozir kutayotganlar va ularning eng uzog'i
 */
export interface WaitStats { count: number; avgMin: number; maxMin: number; longCount: number; alertMin: number; nowWaiting: number; nowLongestMin: number }

// ─── AI xodimlarga topshiriqlar va ularning jurnali ──────────────────────────
/** Topshiriq oladigan xodim (Direktor — bermaydi, taklif qiladi) */
export type OrderMember = 'qabulxona' | 'yordamchi' | 'kuzatuvchi' | 'tahlilchi' | 'marketolog' | 'kontent' | 'target';
/**
 * Kamera qoidasi sharti (odam topuvchi sanagan odamlar bo'yicha): crowd — kamida `people` kishi; linger — kimdir turibdi
 * (uzoq turish); empty — hech kim yo'q; presence — odam ko'rindi (masalan, ish vaqtidan tashqari)
 */
export type WatchCondition = 'crowd' | 'linger' | 'empty' | 'presence';
/**
 * Topshiriq turi. standing — doimiy ko'rsatma (xodim har doim amal qiladi); schedule — belgilangan vaqtda bajaradi
 * (days: 1 — dushanba … 7 — yakshanba, bo'sh — har kuni); watch — kamera qoidasi (odam topuvchi, bepul, darhol);
 * look — AI ko'zi: kadrga qarab savolni tekshiradi (kadr AI'ga yuboriladi) — at bo'lsa o'sha vaqtda, bo'lmasa har everyMin daqiqada.
 * Vaqtlar «HH:MM»; from/to — faqat shu oraliqda (kechasi ham bo'ladi: 21:00–07:00). cameraId null — hamma kamera
 */
export type OrderSpec =
  | { kind: 'standing' }
  /** monthDay — har oyning shu kuni (31 — oxirgi kuni), unda days bo'sh; quiet — aytadigan gap bo'lmasa xabar yubormaydi */
  | { kind: 'schedule'; at: string; days: number[]; monthDay?: number; quiet?: boolean }
  | { kind: 'watch'; cameraId: string | null; zoneId: string | null; condition: WatchCondition; people: number; minutes: number; from: string | null; to: string | null }
  | { kind: 'look'; cameraId: string | null; at: string | null; days: number[]; everyMin: number; from: string | null; to: string | null; question: string }
  | EventSpec | LimitSpec | SilenceSpec;

/**
 * Signal qoidalari (server/orders/signals) — shartni AI emas, kod tekshiradi (har yarim daqiqada, bepul):
 *   event — hodisa bo'lgan zahoti; limit — ko'rsatkich chegaradan oshdi yoki kam qoldi; silence — kutilgan narsa shuncha vaqt bo'lmadi.
 * act — true: xodim topshiriqni bajaradi (AI); false: kod yozgan qisqa xabar. from/to null — kecha-yu kunduz; oraliqdan tashqarida
 * bo'lgani yo'qolmaydi — oraliq ochilganda bitta xabarda keladi
 */
export type SignalEvent = 'new_customer' | 'message' | 'missed_call' | 'request' | 'booking' | 'payment';
export type SignalMetric = 'inquiries' | 'new_customers' | 'missed_calls' | 'bookings' | 'requests' | 'waiting' | 'open_requests' | 'overdue_tasks' | 'revenue' | 'appointments' | 'no_shows';
export type SilenceOf = 'reply' | 'inquiries' | 'request' | 'task' | 'customer';
interface SignalWindow { from: string | null; to: string | null; act: boolean }
export interface EventSpec extends SignalWindow {
  kind: 'event'; on: SignalEvent;
  /** message: faqat shu so'zlardan biri bo'lsa (bo'sh — har xabar) */ words: string[];
  /** request: faqat shu turdagi so'rov (null — hammasi) */ requestKind: RequestKind | null;
  /** payment: kamida shuncha so'm (0 — har to'lov) */ minAmount: number;
}
export interface LimitSpec extends SignalWindow {
  kind: 'limit'; metric: SignalMetric; op: 'above' | 'below';
  /** compare 'number' — sonning o'zi; 'usual' — odatdagi kundan necha foiz ko'p yoki kam */ value: number; compare: 'number' | 'usual';
  /** now — ayni damdagi son (kutayotgan mijoz, ochiq so'rov, kechikkan vazifa) */ period: 'now' | 'today' | 'week' | 'month';
  /** Shu soatda bir marta tekshiriladi; null — doim (faqat «oshsa») */ at: string | null; days: number[]; monthDay?: number;
}
export interface SilenceSpec extends SignalWindow { kind: 'silence'; of: SilenceOf; minutes: number }
export type SignalSpec = EventSpec | LimitSpec | SilenceSpec;

/** Qoida tarixi: kim, qachon, nima qildi va oldin nima edi */
export type RuleAction = 'created' | 'changed' | 'stopped' | 'started' | 'deleted';
export type RuleVia = 'telegram' | 'panel' | 'chat' | 'palantir';
export interface RuleState { member: OrderMember; text: string; summary: string; spec: OrderSpec; active: boolean }
export interface RuleHistoryItem {
  id: string; orderId: string; action: RuleAction; by: string; via: RuleVia; at: string;
  /** O'zgarishdan oldingi va keyingi holat (yaratilganda oldingisi, o'chirilganda keyingisi yo'q) */ before: RuleState | null; after: RuleState | null;
  /** Nega (Palantir o'zi to'xtatgan bo'lsa) */ note: string | null;
}
export interface AgentOrder {
  id: string; member: OrderMember;
  /** Egasining o'z so'zi */ text: string;
  spec: OrderSpec;
  /** AI qanday tushungani — bir gap («Har kuni 20:00 da …») */ summary: string;
  active: boolean; createdAt: string; lastRunAt: string | null; lastResult: string | null;
  /** Necha marta ishlagan (qoida bo'lsa — necha marta xabar bergan) */ hits: number;
}
/**
 * Egasi suhbatda aytgan istakdan tuzilgan qoida qoralamasi: egasi «Ha» demaguncha (tugma yoki aniq og'zaki rozilik) ishlamaydi.
 * superseded — egasi tuzatdi, o'rniga yangi karta chiqqan; expired — javobsiz qolib eskirgan
 */
export type RuleDraftStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'superseded';
export interface RuleDraft {
  id: string; member: OrderMember;
  /** Xodimga aynan shu matn beriladi */ text: string;
  summary: string;
  /** Turi va vaqti, tayyor satr («Jadval · 18:00 · har kuni») */ when: string;
  /** Maslahat, ogohlantirish va «shu raqamni tekshiring» */ note: string | null;
  /** Shu qoida o'rnini bosadi (eskisining bir gapi) */ replaces: string | null;
  status: RuleDraftStatus; createdAt: string;
}
/**
 * Palantir daftari: egasi gap bilan ochgan o'z jadvali (savdo, qoldiq, davomat, kassa…). Kun va kim yozgani — har yozuvda o'zi bor.
 * daily — bir odam bir kunda bitta yozuv (kechki hisob); log — har voqea alohida yozuv (har bir sotuv)
 */
export type NoteType = 'number' | 'money' | 'text' | 'choice' | 'yesno';
/** Davr uchun nima hisoblanadi: yig'indi, oxirgi holat (qoldiq), o'rtacha; none — hisoblanmaydi (matn, tanlov) */
export type NoteTotal = 'sum' | 'last' | 'avg' | 'none';
export interface NoteColumn { id: string; name: string; type: NoteType; unit: string | null; total: NoteTotal; /** choice: variantlar */ options: string[] }
/** Qachon so'raladi; yesterday — ertalab kechagi kun so'raladi. monthDay bo'lsa — oyda bir marta */
export interface NoteAsk { at: string; days: number[]; monthDay?: number; yesterday: boolean }
export type NoteMode = 'daily' | 'log';
export interface NotebookSpec {
  name: string; purpose: string | null; mode: NoteMode; columns: NoteColumn[];
  /** Kim to'ldiradi: xodim id'si yoki «owner» */ people: string[];
  ask: NoteAsk | null;
}
export interface Notebook extends NotebookSpec { id: string; active: boolean; createdAt: string; updatedAt: string }
export type NoteValue = number | string | null;
export type NoteVia = 'telegram' | 'chat' | 'panel' | 'import';
export interface NoteRow {
  id: string; notebookId: string; /** Qaysi kun haqida: YYYY-MM-DD */ day: string; values: Record<string, NoteValue>;
  personId: string; by: string; via: NoteVia; createdAt: string; updatedAt: string; /** Keyin o'zgartirilgan */ edited: boolean;
}
/** Yozuv tuzatildi yoki o'chirildi: kim, qachon, oldin nima edi */
export interface NoteChange { rowId: string; day: string; action: 'edit' | 'delete'; by: string; via: NoteVia; at: string; before: NoteRow['values'] | null; after: NoteRow['values'] | null }
/** Shu kuni shu odam yozishi kerak edi */
export interface NoteGap { day: string; personId: string; name: string }
/** Bitta ustunning davr ko'rsatkichi. prev — oldingi xuddi shunday davr (solishtirib bo'lmasa — null); series — nuqtalar bo'yicha, bo'sh — yozuv yo'q */
export interface NoteKpi {
  column: NoteColumn; value: number | null; prev: number | null; /** total: last — qaysi kunning holati */ day: string | null; filled: number; series: (number | null)[];
  /** Qoldiqni bir nechta odam yozsa — har birining oxirgisi */ by: { name: string; value: number | null; day: string | null }[];
}
/** Panel: daftarlar ro'yxatidagi karta (ko'rsatkich — oxirgi 30 kun) */
export interface NotebookSummary extends Pick<Notebook, 'id' | 'name' | 'purpose' | 'mode' | 'active' | 'columns'> {
  people: { id: string; name: string; linked: boolean }[]; /** Tayyor matn: qachon so'raladi */ when: string; entries: number; lastDay: string | null;
  /** Bugun so'raladigan bo'lsa: nechta odamdan nechtasi yozdi */ today: { done: number; expected: number } | null;
  kpis: NoteKpi[]; missing: number; links: { name: string; url: string }[];
}
export interface NoteGroupView { key: string; entries: number; values: Record<string, number | null> }
/** Panel: bitta daftar, tanlangan davr */
export interface NotebookDetail {
  notebook: NotebookSummary; from: string; to: string; today: string;
  previous: { from: string; to: string; /** Daftar shu kundan boshlangan — oldingi davr to'liq emas, solishtirilmaydi */ since: string | null } | null;
  bucket: 'day' | 'week' | 'month'; points: { key: string; /** Shu kuni kimdir yozmagan */ gap: boolean }[]; kpis: NoteKpi[];
  /** Kesimlar: odam, tanlov va takrorlanadigan matn ustunlari bo'yicha */ groups: { by: string; name: string; rows: NoteGroupView[] }[];
  /** Panelda yozuv kimniki bo'lishi mumkin: to'ldiruvchilar va egasi */ writers: { id: string; name: string }[];
  rows: NoteRow[]; total: number; missing: NoteGap[]; skipped: NoteGap[]; changes: NoteChange[];
}
/** Ochilmagan daftar kartasi: egasi «Ha» demaguncha hech kimdan hech narsa so'ralmaydi */
export interface NotebookCard {
  id: string; name: string; purpose: string | null;
  /** Tayyor satrlar: ustunlar, kim va qachon to'ldiradi */ columns: string[]; who: string[]; when: string;
  note: string | null; /** Shu daftar o'zgaradi (hozirgi nomi) */ replaces: string | null;
  status: RuleDraftStatus; createdAt: string;
  /** Yoqilgach: Telegram'ga ulanmagan xodimlarning havolasi — egasi o'zi yuboradi */ links?: { name: string; url: string }[];
}
/** Jurnalga yozadigan xodim — topshiriq oladiganlar bilan bir xil */
export type EventMember = OrderMember;
/** Xodim jurnalidagi yozuv: nima ko'rdi yoki nima qildi. hasImage — kadr saqlangan (kamera hodisasi) */
export interface AgentEvent {
  id: string; member: EventMember; orderId: string | null; level: 'info' | 'warn' | 'crit'; title: string; body: string;
  cameraId: string | null; hasImage: boolean; at: string;
}

/**
 * Instagram posti (SMM-menejer): drawing — AI rasm chizyapti (Meta AI yoki Gemini); draft — egasi tasdiqini kutyapti; failed — joylanmadi (qayta urinsa bo'ladi);
 * unknown — Instagram post yaratishni boshlagan, natijasi noma'lum (egasi Instagram'da tekshirib, tasdiq bilan qayta joylaydi)
 */
export interface MarketingPost {
  id: string; caption: string; source: 'photo' | 'meta_ai' | 'gemini'; prompt: string | null;
  status: 'drawing' | 'draft' | 'publishing' | 'published' | 'failed' | 'unknown' | 'cancelled'; url: string | null; error: string | null;
  createdAt: string; publishedAt: string | null;
}
/** Panelda: post, reklama filtri ogohlantirishlari (klinika) va rasmi bormi */
export interface PostView extends MarketingPost { warnings: string[]; hasImage: boolean }

/**
 * SMM-menejer (kontent-zavod): egasining Telegram kanali uchun qoralama. Manbadagi post asosida AI yozadi, egasi tasdiqlasa —
 * kanalga chiqadi. failed — Telegram rad etdi (qayta joylash mumkin)
 */
export interface ContentDraft {
  id: string; text: string; sourceUrl: string | null; topic: string | null;
  status: 'draft' | 'publishing' | 'published' | 'failed' | 'cancelled'; messageId: number | null; error: string | null;
  createdAt: string; publishedAt: string | null;
}
/**
 * Targetolog kampaniyasi: proposed — reja (egasi tasdiqlashi kerak); launching — Meta'da yaratilmoqda; active — ishlayapti;
 * paused — to'xtatilgan (egasi yoki limit); finished — muddati yoki byudjeti tugadi; failed — yaratilmadi; cancelled — bekor
 */
export interface AdCampaign {
  id: string; task: string; plan: AdPlan; status: 'proposed' | 'launching' | 'active' | 'paused' | 'finished' | 'failed' | 'cancelled';
  currency: string; spent: number; results: number; clicks: number; impressions: number;
  metaCampaignId: string | null; error: string | null; stopReason: string | null;
  createdAt: string; launchedAt: string | null; endsAt: string | null; checkedAt: string | null;
}
export interface AdPlan {
  name: string; destination: 'instagram' | 'whatsapp' | 'messenger' | 'website'; link?: string | null; budget: number | null; days: number;
  countries: string[]; cities: { name: string; key?: string | null; radiusKm?: number }[]; ageMin: number; ageMax: number; genders: (1 | 2)[];
  autoAudience: boolean; welcome?: string | null; ads: { text: string; headline?: string | null; image: string }[]; notes: string[];
}
/** SMM-menejer kalendari (server/smm/store.ts): har post — sana, vaqt, kanal, format, matn, slaydlar rasmi */
export type SmmStatus = 'idea' | 'drawing' | 'ready' | 'approved' | 'publishing' | 'published' | 'failed' | 'handed' | 'cancelled';
export interface SmmPostView {
  id: string; day: string; time: string; channel: 'telegram' | 'instagram'; format: 'post' | 'carousel' | 'story'; pillar: string; title: string; angle: string;
  caption: string; images: string[]; status: SmmStatus; error: string | null; url: string | null;
}
export interface SmmView { posts: SmmPostView[]; preparing: boolean; picture: boolean }

/** Ulangan kabinet (claude.ai ulagichida — hammasi): main — asosiysi; supported — valyutasi limit bilan tekshiriladi; har birining o'z limiti */
export interface AdsAccountView { id: string; name: string; currency: string; main: boolean; supported: boolean; limits: { perCampaign: number; daily: number; monthly: number } }

export interface AdsView {
  /** mcp — token reklama MCP serverini ochadi (Targetolog o'zi tahlil qiladi va yaratadi; yoqish — egasi tugmasi); via — Meta tokeni yoki Pipeboard */
  account: { adAccountId: string; accountName: string; pageId: string; pageName: string; igActorId: string | null; currency: string; tokenSet: boolean; mcp: boolean; expiresAt: string | null; via: 'meta' | 'pipeboard' | 'claudeai'; accounts: AdsAccountView[] } | null;
  /** hub — «Facebook orqali ulash» mumkin (Palantir Hub kodi bor); pending — Facebook ruxsati keldi, kabinet va sahifani egasi tanlaydi */
  hub: boolean;
  pending: { accounts: { id: string; name: string; currency: string; active: boolean }[]; pages: { id: string; name: string; igId: string | null; igName: string | null }[]; via: 'meta' | 'pipeboard' | 'claudeai' } | null;
  limits: { perCampaign: number; daily: number; monthly: number };
  spend: { today: number; month: number; committed: number } | null;
  campaigns: (AdCampaign & { problems: string[]; summary: string[] })[];
  /** Reklamaga tanlasa bo'ladigan rasmlar: Marketolog postlari va yuklanganlar */
  images: { ref: string; label: string }[];
}

/**
 * HR → Rekruter nomzodi (server/hr/routes.ts): faqat savollarga javob berib bo'lganlari. scoring — AI baholayapti; new — baholandi,
 * egasining qarorini kutyapti; invited — suhbatga chaqirildi; rejected — rad etildi (ikkalasida nomzodga xabar egasining tugmasi bilan ketgan)
 */
export interface HrCandidate {
  id: string; name: string | null; username: string | null; phone: string | null; answers: string[];
  status: 'scoring' | 'new' | 'invited' | 'rejected'; score: number | null; summary: string | null; createdAt: string;
}
/** Vakansiya: link — botdagi havola (bot ulanmagan bo'lsa null); inProgress — hozir savollarga javob berayotganlar soni */
export interface HrVacancy {
  id: string; title: string; text: string; questions: string[]; status: 'open' | 'closed'; link: string | null;
  createdAt: string; closedAt: string | null; inProgress: number; candidates: HrCandidate[];
}
/**
 * HR → Murabbiy kursi (server/hr/train.ts): lesson — hozirgi dars (0 dan; tugaganda — oxirgisi); right / total — to'g'ri javoblar va
 * kursdagi jami savol; answered — xodim nechta savolga javob berdi; weak — xato qilgan darslar nomi
 */
export interface HrTraining {
  id: string; title: string; staffId: string; staffName: string | null; status: 'active' | 'done' | 'cancelled'; lesson: number;
  lessons: { title: string; questions: number }[]; right: number; answered: number; total: number; weak: string[];
  createdAt: string; updatedAt: string;
}
/** Klinika xodimi (Qabulxona xodimlari ro'yxati): linked — Telegram'da ulangan (kurs faqat ulangan xodimga) */
export interface HrStaff { id: string; name: string; linked: boolean }
/** GET /api/hr: Rekruter (vacancies) va Murabbiy (trainings, staff) — HR bo'limi bitta ko'rinishda */
export interface HrView { vacancies: HrVacancy[]; trainings: HrTraining[]; staff: HrStaff[] }

/** Kuzatiladigan ochiq Telegram kanali (t.me/s/<handle>): lastPost — oxirgi olingan post raqami */
export interface ContentSource { id: string; handle: string; title: string | null; lastPost: number; createdAt: string }
export interface ContentSettings {
  channelId: string | null; channelTitle: string | null;
  /** Kanalning ochiq nomi (@siz) — ko'rishlar shu sahifadan o'qiladi; yopiq kanalda null */
  channelHandle?: string | null;
  /** Egasining uslubi va talablari (AI har safar o'qiydi) */
  style: string; lang: 'uz' | 'ru';
  /** Bir ishga tushishda nechta qoralama */
  perRun: number;
  /** Har kuni ertalab o'zi tayyorlasin */
  auto: boolean; lastRun: string | null;
}

/** Brend-buk anketasi: egasi o'z so'zi bilan (bo'sh qolsa — AI biznes profilidan oladi) */
export interface BrandAnswers {
  /** Kim haqida brend: kompaniya yoki egasining shaxsiy brendi */
  whose: 'company' | 'personal';
  /** Nima qiladi — bir-ikki gap */
  what: string;
  /** Kimga gapiradi */
  audience: string;
  /** Qadriyatlar, nimaga ishonadi */
  values: string;
  /** Qanday ovozda gapiradi (qisqa, hazilli, jiddiy…) */
  tone: string;
  /** Nima qilmaslik kerak, yoqmaydigan uslublar */
  avoid: string;
  /** Rang yoki uslub istagi (ixtiyoriy) */
  look: string;
}
/** Brend-buk ranglari: video va postlar shu tokenlardan chiziladi */
export interface BrandColors { bg: string; deep: string; surface: string; ink: string; accent: string; muted: string }
export interface BrandPillar { name: string; share: number; about: string }
/** Auditoriya portreti: og'riqlar — mijozning o'z so'zi bilan, e'tirozlar — sotib olishga nima to'sqinlik qiladi */
export interface BrandPersona { name: string; who: string; pains: string[]; wants: string[]; objections: string[] }
/** Asosiy xabar va uni nima bilan ko'rsatish mumkin (faqat haqiqiy dalil) */
export interface BrandMessage { message: string; proof: string }
/** Ovoz xususiyati: «biz — X, lekin Y emas» */
export interface BrandTrait { trait: string; is: string; isNot: string }
/** Oddiy gap → brend ovozida qayta yozilgani */
export interface BrandExample { bad: string; good: string }
/** Takrorlanadigan kontent formati */
export interface BrandFormat { name: string; how: string }
/**
 * AI yaratgan brend-buk (egasi qayta yaratadi). Ikki qatlam: asos (pozitsiya, ovoz qoidalari, ranglar, ustunlar) va to'liq
 * brend-tizim (auditoriya, xabarlar, ovoz namunalari, ilgaklar, formatlar, vizual qoidalar). Eski kitoblarda ikkinchi qatlam
 * bo'sh keladi (o'qishda to'ldiriladi) — panel «qayta yarating» deydi.
 */
export interface BrandBook {
  name: string;
  /** Bir gapli pozitsiya: «… uchun … qilaman» */
  positioning: string;
  /** Videoning imzosidagi qisqa satr */
  tagline: string;
  values: string[];
  voice: string[];
  /** Ishlatilmaydigan so'zlar */
  banned: string[];
  colors: BrandColors;
  /** Ko'rinish g'oyasi (motiv): nima, nega shu */
  motif: string;
  /** Sarlavha shrifti: panel bilan birga keladiganlardan */
  font: 'Unbounded' | 'Manrope';
  pillars: BrandPillar[];
  dont: string[];
  /** Brend g'oyasi 2–5 so'zda */
  essence: string;
  /** Mijozga asosiy va'da */
  promise: string;
  /** Brend arxetipi (12 klassik arxetipdan) va nega shu */
  archetype: { name: string; why: string };
  /** Kelib chiqishi va nega — 3–4 gap */
  story: string;
  personas: BrandPersona[];
  /** Nimasi bilan boshqacha: «X o'rniga — Y» */
  difference: string[];
  messages: BrandMessage[];
  traits: BrandTrait[];
  examples: BrandExample[];
  /** Ataylab ishlatiladigan so'zlar (lug'at) */
  words: string[];
  /** Video va post uchun tayyor ilgaklar */
  hooks: string[];
  /** Harakatga chaqiriqlar */
  ctas: string[];
  formats: BrandFormat[];
  /** Profil bio (≤150 belgi) */
  bio: string;
  /** Kompozitsiya qoidalari (dizayner/video uchun) */
  visualRules: string[];
  /** Videodagi harakat uslubi */
  motion: string;
  /** Video diktori — Gemini ovozi (src/lib/narrators.ts) */
  narrator: string;
}
export interface ContentBrand { answers: BrandAnswers; book: BrandBook | null; updatedAt: string }

/** Kontent rejasidagi mavzu: post yozilgach draftId, video tayyorlangach videoId */
/** Reja mavzusi: draftId — Telegram kanal posti, postId — Instagram posti, videoId — video */
export interface PlanItem { id: string; n: number; pillar: string; title: string; angle: string; draftId: string | null; postId: string | null; videoId: string | null; createdAt: string }

/** Video sahnasi: ekrandagi qisqa yozuv va diktor gapi. kind — sahna turi (andoza shunga qarab chizadi) */
export interface VideoScene {
  kind: 'hook' | 'point' | 'claim' | 'sign'; text: string; voice: string;
  /** Sahna rasmi tavsifi (inglizcha, AI yozadi; rasm Gemini'da chiziladi) — ilgak va fikrlarda */
  visual?: string;
}
/**
 * Video: AI ssenariy yozadi → diktor (Gemini, zaxira — ElevenLabs) sahnama-sahna o'qiydi → video panelda (brauzerda) chiziladi va yozib olinadi.
 * starts — har sahna ovozda boshlanadigan soniya; duration — ovoz uzunligi
 */
export interface ContentVideo {
  id: string; topic: string; scenes: VideoScene[]; status: 'script' | 'voiced' | 'failed'; error: string | null;
  starts: number[]; duration: number; createdAt: string;
  /** Fon musiqasi kayfiyati (inglizcha, AI yozadi; musiqa Gemini Lyria'da) */
  music?: string | null;
  /** Server renderi (HyperFrames): panel ro'yxatida keladi */
  render?: VideoRender;
  /** Telegram kanaliga chiqqan vaqti (chiqmagan — null) */
  channelAt?: string | null;
}
/**
 * mp4 serverda yig'ilishi: none — hali yo'q, queued/rendering — navbatda/yig'ilmoqda (progress 0–100), done — tayyor,
 * stale — ssenariy, ovoz yoki brend o'zgargan (qayta yasash kerak), failed — xato. available — shu kompyuterda server render bormi
 */
export interface VideoRender { phase: 'none' | 'queued' | 'rendering' | 'done' | 'stale' | 'failed'; progress: number; error: string | null; available: boolean; step?: string | null }

export interface CallLine { who: 'ai' | 'caller'; text: string }
/**
 * Qo'ng'iroq: ovozli agent qabul qilgani (source 'voice') yoki MicroSIP orqali bo'lgan haqiqiy qo'ng'iroq (source 'microsip').
 * booked — qabulga yozilgan bo'lsa "sana vaqt, shifokor"
 */
export interface Call {
  id: string; phone: string; name: string | null; startedAt: string; durationSec: number; outcome: string; transcript: CallLine[]; booked: string | null;
  source?: 'voice' | 'microsip';
  direction?: 'in' | 'out' | null;
  /** ringing, dialing, talking — hali davom etyapti; ended — gaplashildi; missed — ko'tarilmadi (kiruvchi); no_answer — ko'tarmadi (chiquvchi) */
  status?: 'ringing' | 'dialing' | 'talking' | 'ended' | 'missed' | 'no_answer' | null;
  leadId?: string | null;
  /** Suhbat yozib olingan (panelda tinglash mumkin) */
  hasRecording?: boolean;
  /** pending — matn va tahlil tayyorlanmoqda */
  review?: 'none' | 'pending' | 'done' | 'failed';
  analysis?: CallAnalysis | null;
}

/** Yozib olingan qo'ng'iroqning tahlili (matn — avtomatik, gapiruvchilar «1-ovoz», «2-ovoz») */
export interface CallAnalysis {
  transcript: string;
  speakers: boolean;
  /** Bir-ikki gap: kim, nima uchun, nima bilan tugadi */
  summary: string;
  customerName: string;
  /** Mijoz nima xohladi */
  wants: string;
  /** booked — qabulga yozildi / kelishildi; callback — qayta qo'ng'iroq kerak; info — faqat ma'lumot oldi; lost — qiziqmadi; complaint; other */
  outcome: 'booked' | 'callback' | 'info' | 'lost' | 'complaint' | 'other';
  /** Nima kelishildi (sana, vaqt, narx) */
  agreed: string;
  nextStep: string;
  /** Xodim qanday gaplashdi: 1–10 va bir gap */
  score: number;
  staffNote: string;
}

/** Sanash qoidasi: zonada shuncha soniya tursa — seans; shuncha ko'rinmasa — tugaydi; bundan qisqa o'tirish bemor deb sanalmaydi */
export interface CameraTiming { enterSec: number; leaveSec: number; minSessionSec: number }
export type ZoneNow = 'empty' | 'entering' | 'open';

// ─── Ikkinchi miya ───────────────────────────────────────────────────────────

/** qa — savol-javob; fix — egasi tuzatgan javob; sample — hujjat namunasi; page — egasi papkada o'zi yozgan sahifa */
export type KnowledgeKind = 'qa' | 'fix' | 'sample' | 'page';

export interface Knowledge {
  id: string;
  kind: KnowledgeKind;
  /** qa — mijoz savoli; fix — Palantir yozgan javob; sample — hujjat nomi */
  question: string;
  /** qa — javob; fix — egasi yuborgan matn; sample — hujjat matni */
  answer: string;
  /** suggested — egasi «eslab qol» deyishini kutyapti: mijozlarga javobda ishlatilmaydi */
  status: 'active' | 'suggested';
  /** owner — egasi o'zi yozgan; relay — mijozga bergan javobidan; edit — tuzatishidan; pack:<id> — tayyor savolga javob */
  source: string;
  createdAt: string;
  /** Faqat ko'rsatish uchun: javobda reklama filtri ushlaydigan so'z bor — u o'zi yuborilmaydi, har safar egasiga tasdiqqa keladi */
  warning?: string;
  /** Faqat ko'rsatish uchun: fayldan kelgan taklif matnida topilgan narxlar soni */
  prices?: number;
}

/** «Ikkinchi miya» sahifasi: Palantir biznes haqida bilgan hamma narsa */
export interface BrainView {
  facts: Note[];
  qa: Knowledge[];
  suggested: Knowledge[];
  fixes: Knowledge[];
  samples: Knowledge[];
  /** Egasi papkada (Obsidian'da) o'zi yozgan sahifalar */
  pages: Knowledge[];
  /** Shulardan nechtasi hajmga sig'may, mijozlarga javobda ishlatilmayapti */
  pagesLeftOut: number;
  /** Bilim turgan papka, DATA_DIR ga nisbatan: Obsidian shu papkani ochadi */
  vault: string;
  /** Mijozlarga qanday yozish kerakligi haqida egasining ko'rsatmasi */
  style: string;
  /** Tayyor savollar va (bo'lsa) javobi */
  pack: { id: string; question: string; hint: string; answer: Knowledge | null }[];
  /** Xizmatlar va narxlar (aniq jadval; sahifa emas) */
  prices: Pick<Offering, 'id' | 'name' | 'price'>[];
  /** Narxi yozilgan xizmatlar soni */
  priced: number;
  offerings: number;
}

// ─── Ulash ustasi ─────────────────────────────────────────────────────────────

/** Server kaliti (panelda ko'rinishi): qiymatning o'zi emas, yashirilgan boshi-oxiri */
export interface KeyView {
  name: import('./lib/secrets').KeyName;
  label: string;
  where: string;
  required: boolean;
  /** panel — ulash ustasida kiritilgan; env — .env faylidan; null — berilmagan */
  source: 'panel' | 'env' | null;
  masked: string | null;
  updatedAt: string | null;
}
export type KeyCheck = { ok: true; info: string; warn?: string } | { ok: false; error: string; canForce: boolean };

/** AI qayerdan ishlaydi: API kalit yoki shu kompyuterdagi Claude obunasi (server/subscription/login.ts) */
export type AiEngine = 'api' | 'subscription';
/** Obunaga kirish jarayoni: url — boshqa qurilmada ochiladigan havola (sahifa kod ko'rsatadi) */
export interface ObunaLogin { running: boolean; url: string | null; ok: boolean; error: string | null }
/**
 * Claude obunasi holati. available — Palantir bilan kelgan Claude dasturi bor; plan — pro, max, team…;
 * engine — AI hozir qayerdan ishlayapti; apiKey — API kalit ham kiritilgan (kalitga qaytsa bo'ladi)
 */
export interface ObunaStatus { available: boolean; loggedIn: boolean; plan: string | null; email: string | null; engine: AiEngine; apiKey: boolean; login: ObunaLogin | null }

/** Bo'shliq: Palantir'ga yetishmagan yoki zid narsa — egasidan so'raladi */
export interface Gap {
  /** gap:… — suhbatdagi savol id'si shu bilan boshlanadi */
  id: string;
  question: string;
  hint: string;
  /** Tayyor javoblar (Telegram'da tugma bo'lib chiqadi); egasi o'zi yozsa ham bo'ladi */
  options?: string[];
}

/** Jonli tekshiruv: bitta kanal haqiqiy xizmatda sinaldi. off — ulanmagan (sinalmadi) */
export interface LiveCheck {
  key: string;
  label: string;
  level: 'ok' | 'warn' | 'fail' | 'off';
  detail: string;
  ms: number;
}

/** Tarmoqda topilgan kamera */
export interface FoundCamera {
  ip: string;
  /** Hikvision, Dahua… — bilinmasa bo'sh */
  brand: string;
  model: string;
  /** ONVIF boshqaruv manzili (bo'lmasa — faqat 554-port topilgan) */
  onvif: string | null;
  rtspPort: number;
  /** Shu biznesga allaqachon ulangan */
  connected?: boolean;
}

export interface AnketaView { code: string; label: string; industry: string; status: import('./lib/anketa').AnketaStatus; updatedAt: string; expiresAt: string }
export interface AnketaImport {
  prices: { added: number; updated: number; conflicts: number; unclear: number };
  answers: number;
  about: boolean;
}

/** O'rnatish holati (GET /api/setup) */
export interface SetupView {
  has: { instagram: string; telegramPhone: string; crm: import('./lib/anketa').CrmKind; cameras: number; cameraBrand: string };
  anketa: { code: string | null; importedAt: string } | null;
  gaps: Gap[];
  pack: { answered: number; total: number };
  prices: number;
  status: LiveStatus;
}

/** Kamera aniqligi (server/camera/accuracy.ts): oxirgi kunlarda DentaCRM qabullarini qanchalik topdi */
export interface AccuracyDay { date: string; found: number; missed: number; extra: number; unbilled: number }
export interface CameraAccuracy {
  days: AccuracyDay[];
  /** Topildi / (topildi + topilmadi); o'lchab bo'lmasa — null */
  recall: number | null;
  extraPerDay: number;
  unbilledPerDay: number;
  targets: { recall: number; unbilledPerDay: number };
  /** Kamera ko'rgan, lekin DentaCRM javob bermagan kunlar */
  skipped: string[];
}

/** AI Direktor (server/director): taklif va qarorlar jurnali yozuvi */
export type DirectorMoveStatus = 'taklif' | 'topshirildi' | 'rad' | 'tekshirildi';
export interface DirectorMoveView {
  id: string; runId: string; member: 'qabulxona' | 'yordamchi' | 'tahlilchi' | 'marketolog' | 'kontent' | 'target' | 'kuzatuvchi' | 'egasi'; task: string; why: string;
  metric: string; baseline: number; checkDays: number; status: DirectorMoveStatus; createdAt: string; decidedAt: string | null; checkAt: string | null;
  after: number | null; verdict: 'yaxshi' | 'yomon' | 'ozgarmadi' | null; checkedAt: string | null;
}
export interface DirectorNumber { key: string; label: string; good: 'up' | 'down'; unit: string; now: number; prev: number }
export interface DirectorView {
  run: { day: string; summary: string; problem: string | null; evidence: string | null; createdAt: string } | null;
  numbers: DirectorNumber[];
  waiting: DirectorMoveView[];
  journal: DirectorMoveView[];
}
/** Maqsad (server/director/goals.ts): Direktor ko'rsatkichiga egasi qo'ygan maqsad va joriy bajarilishi (oxirgi 7 kun) */
export interface GoalView {
  id: string; metric: string; target: number; createdAt: string; label: string; unit: string; good: 'up' | 'down';
  now: number | null; pct: number | null; reached: boolean;
}

/** Marketolog natijalari: chiqqan kontent (Telegram kanal posti va videosi, Instagram posti) — o'lchangan sonlari bilan */
export interface ResultItem {
  kind: 'telegram' | 'video' | 'instagram'; id: string; title: string; at: string; url: string | null;
  views: number | null; likes: number | null; comments: number | null;
  /** Oxirgi o'lchangan vaqt (hali o'lchanmagan — null) */
  checkedAt: string | null;
}
export interface ResultsView {
  items: ResultItem[];
  ads: { id: string; name: string; status: string; at: string; spent: number; results: number; clicks: number; impressions: number; currency: string }[];
  checkedAt: string | null;
  /** Telegram kanal: ulanmagan — null; ochiq (ko'rishlar o'lchanadi) — true; yopiq — false */
  channelOpen: boolean | null;
}
