import type { CrewMember } from '../lib/crew';
import type { PermLevel } from '../lib/permissions';
import type { FollowKind, OwnSendingView, OwnShare } from '../lib/outreach';
import type { BrainView, Call, Camera, CameraAccuracy, CameraSummary, CameraTiming, CameraZone, ClinicDay, ClinicMoney, ZoneNow } from '../types';
import type { PriceLine } from '../lib/prices';
import type { AnketaData } from '../lib/anketa';
import type { KeyName } from '../lib/secrets';
import type { AiEngine, AnketaImport, AnketaView, FoundCamera, KeyCheck, KeyView, LiveCheck, ObunaLogin, ObunaStatus, SetupView } from '../types';
import type { AutoReply, Business, ChatEntry, DirectorView, Doc, GoalView, InboxMessage, InboxThread, Lead, LeadStage, LiveStatus, MemoryKind, MoneyEntry, Note, Outbound, ReplyDraft, Task, TaskStatus } from '../types';

import type { ClientCardView, LeadRequest, RequestKind, StaffAccess, StaffMember } from '../types';
import type { SmmView } from '../types';
import type { NotebookCard, NotebookDetail, NotebookSummary, NoteRow, StaffRole } from '../types';
import type { AdPlan, AdsView, AgentEvent, AgentOrder, HrView, BrandAnswers, ContentBrand, ContentDraft, ContentSettings, ContentSource, ContentVideo, EventMember, PlanItem, ResultsView, VideoScene, MarketingPost, OrderMember, OrderSpec, RuleDraft, RuleHistoryItem, PostView } from '../types';

export interface ContentView {
  settings: ContentSettings; sources: ContentSource[]; drafts: ContentDraft[]; running: boolean;
  brand: ContentBrand | null; plan: PlanItem[]; videos: ContentVideo[];
  /** Video diktori uchun kalit bormi va qaysi xizmat o'qiydi (Gemini; zaxira — ElevenLabs) */
  voice: boolean;
  voiceBy: 'gemini' | 'elevenlabs' | null;
  /** Brend-buk, reja yoki video yozilyapti */
  busy: boolean;
  /** Instagram posti rasmini kim chizadi (Meta AI, Gemini yoki hech kim) */
  picture: 'meta_ai' | 'gemini' | null;
  /** Instagram postlari: tasdiq kutayotgan, oxirgi 7 kunda chiqqan, rasm chizilyaptimi */
  igPosts: { waiting: number; week: number; drawing: boolean };
}
import type { DashboardView, FunnelView, PeriodKey } from '../lib/dashboard';

export type RequestView = LeadRequest & { lead: Lead | null };
/** «Sizni kutyapti» qatori (server/attention.ts) */
export interface AttentionItem {
  key: string; kind: 'message' | 'director' | 'camera' | 'request' | 'reply' | 'outbound' | 'task' | 'content' | 'ads' | 'order'; member: EventMember | 'direktor'; refId: string;
  title: string; body: string; at: string; phone: string | null; urgent: boolean; canSend?: boolean;
  /** So'rov qatorida shu bemorga javob taklifi (B8: bitta voqea — bitta qator) */
  reply?: { id: string; text: string };
}
/** Tahlilchining haftalik hisobi (server/analyst/weekly.ts): kanal bo'yicha murojaatdan pulgacha, xizmatlar bo'yicha tushum */
export interface AnalystWeekView {
  from: string; to: string; crm: boolean;
  channels: { channel: 'instagram' | 'telegram' | 'call'; inquiries: number; booked: number; paid: number | null; revenue: number | null }[];
  services: { name: string; revenue: number; count: number }[] | null; demand: string | null; createdAt: string;
}
/** Talab tahlili (server/insights/analyze.ts): sonlar bandlardan kodda sanalgan */
export interface DemandGroup { name: string; count: number; share: number; examples: string[] }
/** AI administratorga ishonch (server/inbox/autonomy.ts): so'nggi window taklifdan clean tasi o'zgarishsiz yuborilgan; ready — «o'zi javob bersin»ga tayyor */
export interface Trust { decided: number; clean: number; window: number; pass: number; ready: boolean }
export interface Insights {
  days: number; from: string; to: string; createdAt: string;
  totals: { items: number; messages: number; calls: number; requests: number };
  headline: string; themes: DemandGroup[]; unanswered: DemandGroup[]; objections: DemandGroup[];
  actions: { title: string; why: string }[]; hours: number[]; days7: number[];
}
/** Chuqur tahlil (server/insights/deep.ts): model Python'da hamma ma'lumotni tahlil qilib topgan narsalar */
export interface DeepFinding { title: string; metric: string; detail: string; evidence: string; action: string; impact: 'high' | 'medium' | 'low'; chart: string | null }
export interface DeepInsights {
  id: string; createdAt: string; from: string; to: string; data: { name: string; rows: number }[]; notes: string[];
  headline: string; findings: DeepFinding[]; quality: string[]; next: string[]; charts: string[]; cost?: number;
}
/** «Bugun jamoa nima qildi» (server/teamDay.ts) */
export interface TeamDay {
  date: string;
  members: { member: OrderMember; summary: string; facts: { label: string; value: number }[] }[];
  timeline: AgentEvent[];
  /** «Egasisiz yopilgan ishlar» (server/outreach/share.ts); yangilanishdan oldingi serverda yo'q */
  share?: OwnShare | null;
}
/** Qo'lda kiritilgan shahar raqami operatori (server/voice/line.ts LineOperator) */
export type TrunkOperator = 'uztelecom' | 'skyline' | 'other';
/** Telefon liniyasi (server/voice/line.ts LineView) */
export interface PhoneLine {
  /** auth: ip — parolsiz (operator IP bo'yicha taniydi); operator: qo'lda kiritilganda Uztelecom, SkyLine yoki boshqasi */
  trunk: { host: string; port: number; login: string; number: string; auth: 'password' | 'ip'; operator: TrunkOperator } | null;
  /** zadarma — API kalitlari bilan o'zi sozlangan; manual — qo'lda (Uztelecom, Sarkor va boshqalar) */
  provider: 'zadarma' | 'manual' | null;
  routing: { mode: 'ai' | 'ai_transfer' | 'day_admin' | 'human'; ring: number; days: number[]; from: string; to: string };
  admin: { server: string; login: string; password: string | null };
  /** Telefondagi AI Gemini orqali gapiradi — kalitsiz qo'ng'iroqqa AI javob bermaydi */
  geminiKey: boolean;
  /** Telefonda AI javobi tarifda yo'q — qo'ng'iroqlarni administrator oladi (server/voice/line.ts) */
  aiLocked?: boolean;
  /** Telefon xizmatini paneldan o'rnatsa bo'ladi (shu kompyuterda install/Telefon.cmd bor) */
  installable: boolean;
  /** Oxirgi o'rnatish holati (server/voice/phoneInstall.ts): stalled — to'xtab qolgan, rebooted — qayta yondi, davom etadi */
  install?: { phase: 'running' | 'reboot' | 'done' | 'failed' | 'stalled' | 'rebooted'; step: string; note: string; at: string } | null;
  /** AI administrator jamoada — yo'q bo'lsa qo'ng'iroqqa faqat administrator javob beradi */
  /** reason — raqam ulanmagan bo'lsa, nega (Asterisk jurnalidan, odam tilida) */
  status: { asterisk: boolean; trunk: 'none' | 'registered' | 'failed' | 'unknown'; phones: string[]; ai: boolean | null; note: string | null; reason?: string | null };
}
/** MicroSIP shu kompyuterda: topildimi, ulanganmi (shu biznesga), operator hisobi bormi, suhbatlar yozib olinadimi */
export interface PhoneStatus {
  available: boolean; exePath: string | null; connected: boolean; mine: boolean; otherBusiness: boolean; noAccount: boolean; recording: boolean; recordFormat: 'mp3' | 'wav' | null;
}
/** Kompyuter yuklamasi (server/load.ts) va IP kameralarda kadrlar ulgurilyaptimi (daqiqasiga target) */
export interface CameraLoadView {
  system: { cpuPct: number | null; cores: number; memUsedMb: number; memTotalMb: number };
  target: number;
  cameras: { id: string; name: string; framesPerMin: number | null; receivedPerMin: number | null; detectMs: number | null }[];
}
/** Qabulxonadagi boshqa kompyuter (server/phone/stations.ts) */
export interface PhoneStation { id: string; name: string; staffId: string | null; createdAt: string; seenAt: string | null; paired: boolean; online: boolean }
/** Kompyuter ulanishi mumkin bo'lgan manzillar: klinika tarmog'i va Palantir Hub */
export interface StationServers { lan: string[]; hub: string | null }
/** Qabulxona: xodimlar (ulanmaganida — Telegram havolasi), so'rovlar nusxasi egasiga keladimi, bot ulanganmi */
/** Kim kirgan (server/http.ts whoOf): egasi, Palantir jamoasi yoki klinika xodimi (huquqi bilan) */
export interface Who { kind: 'owner' | 'support' | 'staff'; name: string; access: StaffAccess | null }
/** Panel qayerdan ochiladi: klinika ichidagi kompyuterlardan (server/lan.ts) va istalgan joydan — Hub orqali */
export interface PanelWhere { lan: string[]; hub: string | null }

export interface AccessMember { id: string; name: string; linked: boolean; login: string | null; access: StaffAccess | null; seenAt: string | null }
export interface TeamView { staff: (StaffMember & { link: string | null })[]; copyToOwner: boolean; bot: boolean }

/** Hub orqali masofadan ochilganda panel /c/<klinika>/ ostida turadi — API ham shu yo'l bilan (oddiy holatda — bo'sh) */
export const apiBase = location.pathname.match(/^\/c\/[0-9a-f]{10}(?=\/)/)?.[0] ?? '';

/** Litsenziya (server/license.ts): blocked — kalitsiz muddat tugadi, panel yopiq */
export interface LicenseView { activated: boolean; machineId: string; issuedAt: string | null; daysLeft: number; blocked: boolean }
/** Sotuvchi Hub'dan qo'ygan ishlash holati (server/hubAccess.ts) */
export interface AccessView { state: 'active' | 'warn' | 'blocked'; message: string; reason: 'hub' | 'offline' | null; offlineDays: number | null }

/** Palantir jamoasi kirishi: egasi ruxsat berganmi, hozirgi kirish jamoanikimi (mine), oxirgi kirishlar */
/** allowed — doimiy ruxsat (so'ramasdan); until — egasi Telegram'da bergan bir martalik ruxsat shu paytgacha ochiq */
/** Kompyuterda ishlash (server/computer): fixed — .env da o'rnatuvchi sozlagan (bu yerda o'zgarmaydi); owner — hozirgi kirish egasiniki */
export type ComputerMode = 'off' | 'browser' | 'chrome';
/** chrome — «Mening Chrome'im» rejimida: Chrome bormi, egasi ulanishni yoqqanmi (chrome://inspect), Palantir hozir ulanganmi */
export interface ComputerView {
  browser: boolean; desktop: boolean; fixed: boolean; owner: boolean; loginOpen: boolean; mode: ComputerMode;
  chrome: { installed: boolean; debugging: boolean; connected: boolean; extension?: boolean; extensionFolder?: string } | null;
  job: { id: string; task: string; status: string; steps: number; started: string } | null;
}
/** Ruxsatlar jadvali (server/permissions.ts): amallar darajasi, kodda qattiq qoidalar va egasining javobini kutayotgan so'rovlar */
export interface PermissionRow { id: string; member: CrewMember; title: string; hint: string | null; levels: PermLevel[]; level: PermLevel }
export interface PermissionApproval { id: string; action: string; tool: string; member: CrewMember; title: string; details: string[]; createdAt: string }
export interface PermissionsView { actions: PermissionRow[]; fixed: { title: string; level: PermLevel; why: string }[]; pending: PermissionApproval[] }
export interface SupportAccessView { allowed: boolean; until: string | null; hub: boolean; mine: boolean; visits: { at: string; ip: string | null; who: string | null }[] }
/** Palantir jamoasiga yordam so'rovi (server/help.ts): javob jamoa /admin da yozganda keladi */
export interface HelpRequestView {
  id: string; text: string; by: string | null; withDiag: boolean; createdAt: string;
  answer: string | null; answeredAt: string | null; answeredBy: string | null;
}
/** hub — so'rov yuborish mumkinmi; support — hozirgi kirish Palantir jamoasiniki (u o'ziga so'rov yubormaydi) */
export interface HelpView { hub: boolean; support: boolean; requests: HelpRequestView[] }

/**
 * Server bilan ishlash. Token — shu brauzerda; hub orqali — har klinikaniki alohida (hammasi bitta hub manzilida turadi:
 * jamoa bir nechta klinikani yonma-yon ochganda bir-birining kirishini almashtirib qo'ymasin)
 */
const TOKEN_KEY = `palantir_token${apiBase}`;
const ADMIN_KEY = 'palantir_admin_token';

const read = (key: string, store: () => Storage = () => localStorage) => { try { return store().getItem(key); } catch { return null; } };
const write = (key: string, v: string | null, store: () => Storage = () => localStorage) => {
  try { if (v) store().setItem(key, v); else store().removeItem(key); } catch { /* yopiq xotira */ }
};
const tab = () => sessionStorage;

export const session = {
  token: () => read(TOKEN_KEY, tab) ?? read(TOKEN_KEY),
  set: (t: string | null) => { write(TOKEN_KEY, null, tab); write(TOKEN_KEY, t); },
  /** Palantir jamoasi kirishi (hubdagi «Panelni ochish»): faqat shu oynada — hub manzilidagi boshqa klinika sahifasi uni o'qiy olmaydi */
  setTab: (t: string) => write(TOKEN_KEY, t, tab),
  adminToken: () => read(ADMIN_KEY),
  setAdmin: (t: string | null) => write(ADMIN_KEY, t),
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function send(path: string, init: RequestInit, admin = false): Promise<Response> {
  const token = admin ? session.adminToken() : session.token();
  const res = await fetch(`${apiBase}/api${path}`, {
    ...init,
    headers: { ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  }).catch(() => { throw new ApiError("Server bilan aloqa yo'q", 0); });
  if (!res.ok) {
    const json = await res.json().catch(() => ({})) as { error?: string; details?: string[] };
    // Sessiya tugagan — qayta kirish sahifasiga
    if (res.status === 401 && !admin && token && path !== '/login') {
      session.set(null);
      window.location.reload();
    }
    const detail = Array.isArray(json.details) && json.details[0] ? ` (${json.details[0]})` : '';
    throw new ApiError(`${json.error || `Xato (${res.status})`}${detail}`, res.status);
  }
  return res;
}

async function call<T>(path: string, opts: { method?: string; body?: unknown; admin?: boolean } = {}): Promise<T> {
  const res = await send(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json' },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }, opts.admin);
  return await res.json() as T;
}

export const api = {
  login: (login: string, password: string) => call<{ token: string }>('/login', { body: { login, password } }),
  /** Parolni unutdi: yangi parol egasining Telegram'iga (server/passwordReset.ts) */
  forgotPassword: (login: string) => call<{ message: string }>('/login/forgot', { body: { login } }),
  /** crew — AI jamoa (src/lib/crew.ts): ishga olingan xodimlar, asosiylari bilan */
  /** locked — tarifda yo'q xodimlar (sotuvchi Hub'da o'chirgan): «AI xodimlar» sahifasida qulf bilan */
  me: () => call<{ business: Business; status: LiveStatus; offeringsRev: string; who: Who; crew: CrewMember[]; locked?: CrewMember[] }>('/me'),
  /** Xodimni ishga olish (on) yoki jamoadan olib tashlash */
  setCrew: (member: CrewMember, on: boolean) => call<{ crew: CrewMember[]; locked?: CrewMember[] }>('/crew', { body: { member, on } }),
  /** offeringsRev — xizmatlar ro'yxatining panel yuklagan nusxasi: shu orada boshqa joyda o'zgargan bo'lsa server rad etadi */
  saveBusiness: (b: Business, offeringsRev?: string) => call<{ business: Business; offeringsRev: string }>('/business', { method: 'PUT', body: { ...b, offeringsRev } }),

  /** interview — birinchi kun suhbati ochiq: keyingi xabar yordamchiga emas, savolga javob bo'lib ketadi */
  chat: () => call<{ entries: ChatEntry[]; interview: boolean }>('/chat'),
  say: (text: string) => call<{ entries: ChatEntry[]; interview: boolean }>('/chat', { body: { text } }),
  sayVoice: async (wav: Blob) => (await send('/chat/voice', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav })).json() as Promise<{ entries: ChatEntry[]; interview: boolean }>,
  interview: (action: 'start' | 'skip' | 'stop') => call<{ entries: ChatEntry[]; open: boolean }>('/brain/interview', { body: { action } }),
  /** Fayl (PDF, Word, Excel, matn) → o'qiladi va «Ikkinchi miya»da tasdiq kutadi */
  sayFile: async (file: File) => (await send(`/chat/file?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file })).json() as Promise<{ entries: ChatEntry[]; suggestion: string }>,
  resetChat: () => call<{ ok: true }>('/chat/reset', { body: {} }),

  tasks: (status: TaskStatus | 'all' = 'all') => call<{ tasks: Task[] }>(`/tasks?status=${status}`),
  addTask: (t: { title: string; dueAt: string | null; notes?: string | null }) => call<{ task: Task }>('/tasks', { body: t }),
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'dueAt' | 'notes' | 'status'>>) => call<{ task: Task }>(`/tasks/${id}`, { method: 'PATCH', body: patch }),

  updateLead: (id: string, patch: { stage?: LeadStage; note?: string | null; phone?: string | null; name?: string | null; nextStep?: string | null; nextAt?: string | null }) =>
    call<{ lead: Lead }>(`/leads/${id}`, { method: 'PATCH', body: patch }),
  followups: () => call<{ followups: Outbound[] }>('/followups'),
  sendFollowup: (id: string) => call<{ sent: number; failed: number; followup: Outbound }>(`/followups/${id}/send`, { body: {} }),
  /** DentaCRM pul yozuvi: confirm — yozish, cancel — bekor, undo — shu kuni ortga qaytarish */
  cameras: () => call<{ cameras: Camera[]; timing: CameraTiming }>('/cameras'),
  observe: (id: string, people: { x: number; y: number; w: number; h: number }[]) => call<{ zones: Record<string, ZoneNow> }>(`/cameras/${id}/observe`, { body: { people } }),
  addCamera: (name: string) => call<{ camera: Camera }>('/cameras', { body: { name } }),
  saveZones: (id: string, zones: (Omit<CameraZone, 'id'> & { id?: string })[]) => call<{ camera: Camera }>(`/cameras/${id}/zones`, { method: 'PUT', body: { zones } }),
  removeCamera: (id: string) => call<{ ok: true }>(`/cameras/${id}`, { method: 'DELETE' }),
  cameraSummary: () => call<{ summary: CameraSummary }>('/cameras/summary'),
  cameraLoad: () => call<CameraLoadView>('/cameras/load'),
  cameraAccuracy: (days = 7) => call<{ accuracy: CameraAccuracy | null }>(`/cameras/accuracy?days=${days}`),
  /** IP kamerani ulash (rtsp://…) yoki uzish (bo'sh satr). Server avval kadr olib ko'radi — manzil xato bo'lsa shu yerda aytadi */
  setCameraStream: (id: string, url: string) => call<{ camera: Camera }>(`/cameras/${id}/stream`, { method: 'PUT', body: { url } }),
  /** IP kameraning hozirgi kadri (zonalarni uning ustida chizish uchun) */
  cameraSnapshot: async (id: string) => (await send(`/cameras/${id}/snapshot`, { method: 'GET' })).blob(),
  /** AI zonalarni taklif qiladi; brauzer kamerasida — shu kadr (JPEG) bilan */
  suggestZones: async (id: string, frame?: Blob) => (await send(`/cameras/${id}/suggest-zones`, { method: 'POST', ...(frame ? { headers: { 'content-type': 'image/jpeg' }, body: frame } : {}) })).json() as Promise<{ zones: Omit<CameraZone, 'id' | 'doctorId'>[] }>,
  /** Har kameraning oxirgi kadrida nechta odam (kadr kelmayotgan kamera — ro'yxatda yo'q) */
  cameraLive: () => call<{ live: Record<string, { at: string; people: number }> }>('/cameras/live'),
  askCamera: (question: string, cameraId?: string, image?: string) => call<{ answers: { cameraId: string; name: string; answer: string }[] }>('/cameras/ask', { body: { question, cameraId, image } }),
  setCameraProfile: (id: string, profile: string) => call<{ camera: Camera }>(`/cameras/${id}/profile`, { method: 'PUT', body: { profile } }),
  // ─── «Sizni kutyapti»: hamma xodimdan egasining qarorini kutayotganlar (server/attention.ts) ───
  attention: () => call<{ items: AttentionItem[] }>('/attention'),
  /** «Javob kerak emas»: javob kutayotgan bemor ro'yxatdan olinadi (server/attention.ts) */
  dismissWaiting: (leadId: string) => call<{ ok: true }>(`/attention/waiting/${leadId}/dismiss`, { body: {} }),
  teamDay: () => call<TeamDay>('/team/day'),
  insights: (days: number) => call<{ insights: Insights | null; running: boolean }>(`/insights?days=${days}`),
  /** Tahlilchining haftalik hisobi (server/analyst/weekly.ts, B4) */
  analystWeek: () => call<{ week: AnalystWeekView | null; verdict: string[] }>('/analyst/week'),
  runInsights: (days: number) => call<{ insights: Insights }>('/insights', { body: { days } }),
  deepInsights: () => call<{ result: DeepInsights | null; running: string | null; error: string | null; notice: string | null }>('/insights/deep'),
  runDeepInsights: (force = false) => call<{ running: string }>('/insights/deep', { body: { force } }),
  deepChart: async (run: string, file: string) => (await send(`/insights/deep/chart/${encodeURIComponent(run)}/${encodeURIComponent(file)}`, { method: 'GET' })).blob(),
  seeEvent: (id: string) => call<{ ok: true }>(`/agents/events/${id}/seen`, { body: {} }),
  // ─── Telefon liniyasi (Asterisk): shahar raqami, kim javob beradi, administrator telefoni ───
  phoneLine: () => call<{ line: PhoneLine }>('/phone/line'),
  savePhoneTrunk: (t: { host: string; port: number; login: string; number: string; password?: string; auth: 'password' | 'ip'; operator: TrunkOperator }) => call<{ line: PhoneLine; warning: string | null }>('/phone/line/trunk', { method: 'PUT', body: t }),
  /** remote — Hub orqali ochilgan panel: oynasiz, administrator so'rovisiz (Windows vazifasi) */
  installPhone: () => call<{ started: boolean; remote?: boolean }>('/phone/install', { method: 'POST', body: {} }),
  checkPhoneLine: () => call<{ line: PhoneLine }>('/phone/line/check', { body: {} }),
  removePhoneTrunk: () => call<{ line: PhoneLine; warning: string | null }>('/phone/line/trunk', { method: 'DELETE' }),
  connectZadarma: (z: { key: string; secret: string; number?: string }) => call<{ line: PhoneLine; warning: string | null; zadarma: { number: string; balance: number; currency: string; channels: number | null } }>('/phone/line/zadarma', { body: z }),
  savePhoneRouting: (r: PhoneLine['routing']) => call<{ line: PhoneLine }>('/phone/line/routing', { method: 'PUT', body: r }),
  newAdminPhone: () => call<{ line: PhoneLine; warning: string | null }>('/phone/line/admin', { body: {} }),
  // ─── Xodimlarga topshiriqlar va jurnal ───
  orders: (member: OrderMember) => call<{ orders: AgentOrder[] }>(`/orders?member=${member}`),
  parseOrder: (member: OrderMember, text: string) => call<{ parsed: { ok: true; spec: OrderSpec; summary: string } | { ok: false; question: string } }>('/orders/parse', { body: { member, text } }),
  createOrder: (o: { member: OrderMember; text: string; spec: OrderSpec; summary: string }) => call<{ order: AgentOrder }>('/orders', { body: o }),
  setOrderActive: (id: string, active: boolean) => call<{ order: AgentOrder }>(`/orders/${id}`, { method: 'PATCH', body: { active } }),
  /** Qoidalar tarixi va oldingi holatga qaytarish */
  orderHistory: (member: OrderMember) => call<{ items: RuleHistoryItem[] }>(`/orders/history?member=${member}`),
  restoreOrder: (historyId: string) => call<{ order: AgentOrder }>(`/orders/history/${historyId}/restore`, { body: {} }),
  deleteOrder: (id: string) => call<{ ok: true }>(`/orders/${id}`, { method: 'DELETE' }),
  /** Suhbatda tuzilgan qoida: yoqilsinmi. ok: false — yoqilmadi, text — sababi (karta hozirgi holatda qaytadi) */
  decideRule: (id: string, yes: boolean) => call<{ ok: boolean; text: string; rule: RuleDraft }>(`/orders/drafts/${id}`, { body: { yes } }),
  // ─── Daftarlar ───
  notebooks: () => call<{ notebooks: NotebookSummary[]; drafts: NotebookCard[] }>('/notebooks'),
  notebook: (id: string, q: { from: string; to: string; person?: string; search?: string }) => call<NotebookDetail>(`/notebooks/${id}?${new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]))}`),
  /** Daftar kartasi: ochilsinmi (yoki o'zgarsinmi). ok: false — ochilmadi, text — sababi */
  decideNotebook: (id: string, yes: boolean) => call<{ ok: boolean; text: string; card: NotebookCard }>(`/notebooks/drafts/${id}`, { body: { yes } }),
  switchNotebook: (id: string, active: boolean) => call<{ notebook: NotebookSummary }>(`/notebooks/${id}`, { method: 'PATCH', body: { active } }),
  deleteNotebook: (id: string) => call<{ ok: true }>(`/notebooks/${id}`, { method: 'DELETE' }),
  addNoteRow: (id: string, row: { day: string; personId: string; values: Record<string, string | null> }) => call<{ row: NoteRow }>(`/notebooks/${id}/rows`, { body: row }),
  editNoteRow: (id: string, rowId: string, p: { day?: string; values: Record<string, string | null> }) => call<{ row: NoteRow }>(`/notebooks/${id}/rows/${rowId}`, { method: 'PATCH', body: p }),
  deleteNoteRow: (id: string, rowId: string) => call<{ ok: true }>(`/notebooks/${id}/rows/${rowId}`, { method: 'DELETE' }),
  runOrder: (id: string) => call<{ result: string }>(`/orders/${id}/run`, { body: {} }),
  agentEvents: (member: OrderMember, cameraId?: string) => call<{ events: AgentEvent[] }>(`/agents/${member}/events${cameraId ? `?camera=${cameraId}` : ''}`),
  results: () => call<ResultsView>('/results'),
  resultsRefresh: () => call<ResultsView & { measured: { telegram: number | string; instagram: number | string } }>('/results/refresh', { body: {} }),
  eventImage: async (id: string) => (await send(`/agents/events/${id}/image`, { method: 'GET' })).blob(),
  /** So'rovlar: ochiq (eng eskisi birinchi) yoki yopilganlar */
  requests: (which: 'open' | 'closed' = 'open') => call<{ requests: RequestView[]; open: number }>(`/requests?which=${which}`),
  openRequest: (r: { kind: RequestKind; leadId?: string; phone?: string; name?: string; summary: string; whenText?: string; dueAt?: string }) => call<{ request: RequestView }>('/requests', { body: r }),
  requestAction: (id: string, verb: 'done' | 'cancel' | 'no-answer' | 'note', text?: string) => call<{ request: RequestView }>(`/requests/${id}/${verb}`, { body: { text } }),
  staff: () => call<TeamView>('/staff'),
  addStaff: (name: string, role: StaffRole = 'reception') => call<TeamView>('/staff', { body: { name, role } }),
  setStaffRole: (id: string, role: StaffRole) => call<TeamView>(`/staff/${id}/role`, { method: 'PUT', body: { role } }),
  removeStaff: (id: string) => call<TeamView>(`/staff/${id}`, { method: 'DELETE' }),
  /** Xodimlarning panelga kirishi (faqat egasi): login va parol bir marta qaytadi; where — panel qayerdan ochiladi (klinika ichidan, Hub) */
  teamAccess: () => call<{ members: AccessMember[]; where: PanelWhere }>('/team-access'),
  grantAccess: (id: string, access: StaffAccess, login?: string) => call<{ member: AccessMember; password?: string }>(`/team-access/${id}`, { body: { access, login } }),
  resetAccess: (id: string) => call<{ member: AccessMember; password: string }>(`/team-access/${id}/reset`, { body: {} }),
  revokeAccess: (id: string) => call<{ member: AccessMember }>(`/team-access/${id}`, { method: 'DELETE' }),
  staffCopy: (copyToOwner: boolean) => call<TeamView>('/staff/copy', { method: 'PUT', body: { copyToOwner } }),
  phone: () => call<{ phone: PhoneStatus }>('/phone'),
  connectPhone: (overwrite = false) => call<{ phone: PhoneStatus }>('/phone/connect', { body: { overwrite } }),
  disconnectPhone: () => call<{ phone: PhoneStatus }>('/phone/disconnect', { body: {} }),
  dial: (phone: string, requestId?: string, stationId?: string) => call<{ noAccount: boolean; station: string | null }>('/phone/dial', { body: { phone, requestId, stationId } }),
  stations: () => call<{ stations: PhoneStation[]; servers: StationServers }>('/phone/stations'),
  addStation: (name: string, staffId: string | null) => call<{ station: PhoneStation; code: string; until: string; servers: StationServers }>('/phone/stations', { body: { name, staffId } }),
  setStationStaff: (id: string, staffId: string | null) => call<{ station: PhoneStation }>(`/phone/stations/${id}`, { method: 'PATCH', body: { staffId } }),
  removeStation: (id: string) => call<{ ok: true }>(`/phone/stations/${id}`, { method: 'DELETE' }),
  /** Qo'ng'iroq yozuvi (tinglash uchun) */
  callAudio: async (id: string) => (await send(`/calls/${id}/audio`, { method: 'GET' })).blob(),
  calls: () => call<{ calls: Call[] }>('/calls'),
  dashboard: (period: PeriodKey, range?: { from: string; to: string }) =>
    call<{ dashboard: DashboardView }>(`/dashboard?period=${period}${range ? `&from=${range.from}&to=${range.to}` : ''}`),
  funnel: (period: PeriodKey, range?: { from: string; to: string }) =>
    call<{ funnel: FunnelView }>(`/dashboard/funnel?period=${period}${range ? `&from=${range.from}&to=${range.to}` : ''}`),
  igOfficialUrl: () => call<{ url: string }>('/instagram/official', { body: {} }),
  igOfficialDisconnect: () => call<{ status: LiveStatus }>('/instagram/official', { method: 'DELETE' }),
  voiceKey: () => call<{ exists: boolean }>('/voice/key'),
  newVoiceKey: () => call<{ key: string }>('/voice/key', { body: {} }),
  money: (id: string, verb: 'confirm' | 'cancel' | 'undo') => call<{ entry: MoneyEntry }>(`/crm/money/${id}/${verb}`, { body: {} }),
  cancelFollowup: (id: string) => call<{ followup: Outbound }>(`/followups/${id}/cancel`, { body: {} }),

  documents: () => call<{ documents: Doc[] }>('/documents'),
  documentFile: async (id: string) => (await send(`/documents/${id}/docx`, { method: 'GET' })).blob(),

  deletePost: (id: string) => call<{ ok: true }>(`/posts/${id}`, { method: 'DELETE' }),

  brain: () => call<{ brain: BrainView }>('/brain'),
  answer: (body: { question?: string; answer: string; packId?: string }) => call<{ brain: BrainView }>('/brain/qa', { body }),
  editKnowledge: (id: string, patch: { question?: string; answer?: string; remember?: true }) => call<{ brain: BrainView }>(`/brain/${id}`, { method: 'PATCH', body: patch }),
  removeKnowledge: (id: string) => call<{ brain: BrainView }>(`/brain/${id}`, { method: 'DELETE' }),
  addSample: (title: string, text: string) => call<{ brain: BrainView }>('/brain/samples', { body: { title, text } }),
  setStyle: (style: string) => call<{ brain: BrainView }>('/brain/style', { method: 'PUT', body: { style } }),
  removePrice: (id: string) => call<{ brain: BrainView }>(`/brain/prices/${id}`, { method: 'DELETE' }),
  pricesFromFile: (id: string) => call<{ brain: BrainView; added: number; updated: number; dropped: number; free: number }>(`/brain/${id}/prices`, { body: {} }),
  sampleFromFile: (id: string) => call<{ brain: BrainView }>(`/brain/${id}/sample`, { body: {} }),
  importPrices: (items: PriceLine[]) => call<{ brain: BrainView; added: number; updated: number; dropped: number; free: number }>('/brain/prices', { body: { items } }),

  addNote: (text: string, meta: { kind?: MemoryKind; tags?: string[] } = {}) => call<{ note: Note }>('/notes', { body: { text, ...meta } }),
  /** AI Direktor: oxirgi tahlil, takliflar va qarorlar jurnali */
  director: () => call<DirectorView>('/director'),
  directorRun: () => call<DirectorView>('/director/run', { body: {} }),
  directorDecide: (id: string, decision: 'approve' | 'decline') => call<DirectorView & { message: string }>(`/director/moves/${id}`, { body: { decision } }),
  /** Maqsadlar: Direktor ko'rsatkichlariga (joriy — oxirgi 7 kun) */
  goals: () => call<{ goals: GoalView[] }>('/goals'),
  setGoal: (metric: string, target: number) => call<{ goals: GoalView[] }>('/goals', { body: { metric, target } }),
  deleteGoal: (id: string) => call<{ ok: true }>(`/goals/${id}`, { method: 'DELETE' }),
  /** Xotira: eskirganlari bilan (sahifa uchun) */
  memory: () => call<{ notes: Note[] }>('/notes?all=1'),
  updateNote: (id: string, patch: { text?: string; kind?: MemoryKind; tags?: string[]; stale?: boolean }) => call<{ note: Note }>(`/notes/${id}`, { method: 'PATCH', body: patch }),
  deleteNote: (id: string) => call<{ ok: true }>(`/notes/${id}`, { method: 'DELETE' }),

  inbox: () => call<{ threads: InboxThread[]; settings: AutoReply }>('/inbox'),
  clientCard: (leadId: string) => call<{ card: ClientCardView }>(`/leads/${leadId}/card`),
  /** Telegram Mini App: Telegram imzolagan ishga tushirish ma'lumoti bilan parolsiz kirish */
  telegramLogin: (initData: string) => call<{ token: string }>('/login/telegram', { body: { initData } }),
  /** Bitta kompyuter — bitta profil (server/profile.ts): egasiga topshirilganmi */
  profilePhase: () => call<ProfilePhase>('/profile/phase'),
  /** Sozlash bosqichida shu kompyuterdan parolsiz kirish */
  setupLogin: () => call<{ token: string }>('/login/setup', { body: {} }),
  /** Egasiga topshirish: login va yangi parol bir marta keladi, shu kirish tugaydi */
  handover: (login: string) => call<{ login: string; password: string }>('/handover', { body: { login } }),
  /** Klinika kalitlari (bitta-profil serverida) */
  keys: () => call<{ keys: KeyView[] }>('/keys'),
  removeKey: (name: KeyName) => call<{ key: KeyView }>(`/keys/${name}`, { method: 'DELETE' }),
  /** Claude obunasi (server/subscription/login.ts): holat, kirish, boshqa qurilmadagi kod, AI qayerdan ishlaydi */
  obuna: (fresh = false) => call<ObunaStatus>(`/keys/obuna${fresh ? '?fresh=1' : ''}`),
  obunaLogin: () => call<{ login: ObunaLogin }>('/keys/obuna/kirish', { body: {} }),
  obunaCancel: () => call<{ login: ObunaLogin | null }>('/keys/obuna/kirish', { method: 'DELETE' }),
  obunaCode: (code: string) => call<{ login: ObunaLogin }>('/keys/obuna/kod', { body: { code } }),
  setAiEngine: (engine: AiEngine) => call<ObunaStatus>('/keys/obuna/engine', { body: { engine } }),
  /** Parolni almashtirish: boshqa qurilmalardagi kirish bekor, shu qurilma uchun yangi kalit qaytadi */
  changePassword: (current: string, next: string) => call<{ token: string }>('/account/password', { body: { current, next } }),
  signOutOthers: () => call<{ token: string }>('/account/sign-out-others', { body: {} }),
  /** Litsenziya: holat (kirishsiz) va kalitni kiritish */
  license: () => call<{ license: LicenseView; access?: AccessView; support?: boolean }>('/license'),
  activateLicense: (key: string) => call<{ license: LicenseView }>('/license', { body: { key } }),
  permissions: () => call<PermissionsView>('/permissions'),
  setPermission: (action: string, level: PermLevel) => call<PermissionsView>('/permissions', { method: 'PUT', body: { action, level } }),
  /** «So'rasin» turgan ishga javob: yes — Palantir o'zi bajaradi */
  decidePermission: (id: string, yes: boolean) => call<PermissionsView & { ok: boolean; text: string }>(`/permissions/approvals/${encodeURIComponent(id)}`, { body: { yes } }),
  /** Palantir tugmasiz o'zi yozadigan xabar turlari (server/outreach/) */
  ownSending: () => call<OwnSendingView>('/own-sending'),
  setOwnSending: (body: { kind: FollowKind; on: boolean } | { perDay: number }) => call<OwnSendingView>('/own-sending', { method: 'PUT', body }),
  computer: () => call<ComputerView>('/account/computer'),
  setComputer: (mode: ComputerMode) => call<ComputerView>('/account/computer', { method: 'PUT', body: { mode } }),
  /** «Mening Chrome'im»: Chrome'da ulanish sozlamasi sahifasini (chrome://inspect) ochadi */
  chromeSetup: () => call<{ ok: true }>('/account/computer/chrome-setup', { body: {} }),
  /** «Mening Chrome'im»: Palantir kengaytmasini o'rnatish — Chrome'da kengaytmalar sahifasi va kengaytma papkasi ochiladi */
  extensionSetup: () => call<{ folder: string }>('/account/computer/extension-setup', { body: {} }),
  /** Saytga kirish oynasi Palantir o'rnatilgan kompyuterda ochiladi (parolni egasi o'zi kiritadi) */
  computerLogin: (url?: string) => call<{ text: string }>('/account/computer/login', { body: url ? { url } : {} }),
  closeComputerLogin: () => call<{ closed: boolean }>('/account/computer/login', { method: 'DELETE' }),
  supportAccess: () => call<SupportAccessView>('/account/support'),
  setSupportAccess: (allowed: boolean) => call<{ allowed: boolean }>('/account/support', { method: 'PUT', body: { allowed } }),
  help: () => call<HelpView>('/help'),
  /** diag — so'rov bilan kompyuter holati va texnik jurnallar (parol va kalitlarsiz) ham boradi */
  askHelp: (text: string, diag: boolean) => call<{ request: HelpRequestView }>('/help', { body: { text, diag } }),
  /** Mijoz so'rasa: karta, yozishmalar, so'rovlar, qo'ng'iroqlar va yozuvlari — butunlay */
  forgetLead: (leadId: string) => call<{ ok: true }>(`/leads/${leadId}`, { method: 'DELETE' }),
  thread: (leadId: string) => call<{ lead: Lead; messages: InboxMessage[]; replies: ReplyDraft[] }>(`/inbox/${leadId}`),
  /** replyId — shu tayyor javob tahrirlab yuborilyapti (Palantir farqidan o'rganadi) */
  writeTo: (leadId: string, text: string, replyId?: string | null) => call<{ messages: InboxMessage[]; replies: ReplyDraft[] }>(`/inbox/${leadId}/send`, { body: { text, ...(replyId ? { replyId } : {}) } }),
  sendReply: (id: string) => call<{ ok: true }>(`/replies/${id}/send`, { body: {} }),
  dismissReply: (id: string) => call<{ ok: true }>(`/replies/${id}/dismiss`, { body: {} }),
  setAutoReply: (v: AutoReply) => call<{ business: Business; missing: string[] }>('/business/auto-reply', { method: 'PUT', body: v }),
  /** Palantir hali bilmaydigan asosiy narsalar (narxlar, manzil, ish vaqti) — «O'zi javob bersin» yonida ogohlantirish */
  knowledgeGaps: () => call<{ missing: string[] }>('/business/knowledge-gaps'),
  autonomy: () => call<{ trust: Trust }>('/business/autonomy'),

  tgStart: (phone: string) => call<{ ok: true }>('/telegram-user/start', { body: { phone } }),
  tgCode: (code: string) => call<{ account?: string; password?: true }>('/telegram-user/code', { body: { code } }),
  tgPassword: (password: string) => call<{ account: string }>('/telegram-user/password', { body: { password } }),
  tgDisconnect: () => call<{ status: LiveStatus }>('/telegram-user', { method: 'DELETE' }),
  crmConnect: (v: { url: string; username: string; password: string }) => call<{ status: LiveStatus }>('/crm', { body: v }),
  crmDisconnect: () => call<{ status: LiveStatus }>('/crm', { method: 'DELETE' }),
  /** Shu kompyuterdagi DentaCRM (lokal nashr) manzili — topilmasa null */
  crmFind: () => call<{ url: string | null }>('/crm/find'),
  /** Klinikaning kuni (bosh sahifa). 409 — DentaCRM ulanmagan, 502 — javob bermayapti */
  crmDay: (date?: string) => call<{ day: ClinicDay }>(`/crm/day${date ? `?date=${date}` : ''}`),
  /** Bosh ekrandagi «Bugun klinikada»: tushum, to'lovlar, kelganlar, qarz; DentaCRM ulanmagan — 409 */
  clinicMoney: () => call<{ money: ClinicMoney }>('/crm/money'),
  igLogin: () => call<{ status: LiveStatus }>('/instagram/login', { body: {} }),
  igCancel: () => call<{ ok: true }>('/instagram/cancel', { body: {} }),
  igDisconnect: () => call<{ status: LiveStatus }>('/instagram', { method: 'DELETE' }),
  /** Jonli tekshiruv: har ulangan kanal haqiqiy xizmatda (deep — Meta AI'ga savol bilan; bir-ikki daqiqa) */
  liveCheck: (deep = false) => call<{ checks: LiveCheck[] }>('/live-check', { body: { deep } }),
  metaAiLogin: () => call<{ status: LiveStatus }>('/meta-ai/login', { body: {} }),
  metaAiCancel: () => call<{ ok: true }>('/meta-ai/cancel', { body: {} }),
  metaAiDisconnect: () => call<{ status: LiveStatus }>('/meta-ai', { method: 'DELETE' }),
  /** picture — kim rasm chiza oladi (Meta AI, Gemini yoki hech kim) */
  posts: () => call<{ posts: PostView[]; picture: 'meta_ai' | 'gemini' | null }>('/posts'),
  postImage: async (id: string) => (await send(`/posts/${id}/image`, { method: 'GET' })).blob(),
  postPhoto: (caption: string, image: string) => call<{ post: MarketingPost }>('/posts', { body: { caption, image } }),
  postDraw: (caption: string, description: string) => call<{ post: MarketingPost }>('/posts/draw', { body: { caption, description } }),
  postCaption: (topic: string) => call<{ caption: string }>('/posts/caption', { body: { topic } }),
  postEdit: (id: string, caption: string) => call<{ posts: PostView[] }>(`/posts/${id}`, { method: 'PATCH', body: { caption } }),
  postPublish: (id: string, confirm = false) => call<{ posts: PostView[] }>(`/posts/${id}/publish`, { body: { confirm } }),
  postCancel: (id: string) => call<{ posts: PostView[] }>(`/posts/${id}`, { method: 'DELETE' }),
  // Kontent-meyker (kontent-zavod)
  content: () => call<ContentView>('/content'),
  contentSettings: (s: Partial<Pick<ContentSettings, 'style' | 'lang' | 'perRun' | 'auto'>>) => call<ContentView>('/content/settings', { method: 'PUT', body: s }),
  contentChannel: (channel: string) => call<ContentView>('/content/channel', { body: { channel } }),
  contentChannelOff: () => call<ContentView>('/content/channel', { method: 'DELETE' }),
  contentSourceAdd: (handle: string) => call<ContentView>('/content/sources', { body: { handle } }),
  contentSourceRemove: (id: string) => call<ContentView>(`/content/sources/${id}`, { method: 'DELETE' }),
  contentRun: () => call<ContentView & { note: string }>('/content/run', { body: {} }),
  contentTopic: (topic: string) => call<ContentView>('/content/topic', { body: { topic } }),
  contentEdit: (id: string, text: string) => call<ContentView>(`/content/drafts/${id}`, { method: 'PATCH', body: { text } }),
  contentPublish: (id: string) => call<ContentView>(`/content/drafts/${id}/publish`, { body: {} }),
  contentCancel: (id: string) => call<ContentView>(`/content/drafts/${id}`, { method: 'DELETE' }),
  contentBrand: (answers: Partial<BrandAnswers>) => call<ContentView>('/content/brand', { method: 'PUT', body: { answers } }),
  contentNarrator: (narrator: string) => call<ContentView>('/content/brand/narrator', { method: 'PUT', body: { narrator } }),
  contentPlan: (count: number, wish: string) => call<ContentView>('/content/plan', { body: { count, wish } }),
  contentPlanDraft: (id: string) => call<ContentView>(`/content/plan/${id}/draft`, { body: {} }),
  contentPlanInstagram: (id: string) => call<ContentView>(`/content/plan/${id}/instagram`, { body: {} }),
  contentPlanVideo: (id: string) => call<ContentView>(`/content/plan/${id}/video`, { body: {} }),
  contentPlanRemove: (id: string) => call<ContentView>(`/content/plan/${id}`, { method: 'DELETE' }),
  contentVideo: (topic: string) => call<ContentView>('/content/videos', { body: { topic } }),
  contentVideoEdit: (id: string, scenes: VideoScene[]) => call<ContentView>(`/content/videos/${id}`, { method: 'PATCH', body: { scenes } }),
  contentVideoVoice: (id: string) => call<ContentView>(`/content/videos/${id}/voice`, { body: {} }),
  contentVideoRemove: (id: string) => call<ContentView>(`/content/videos/${id}`, { method: 'DELETE' }),
  contentVideoAudio: async (id: string) => (await send(`/content/videos/${id}/audio`, {})).arrayBuffer(),
  /** mp4 serverda yig'ilishi (HyperFrames) */
  contentVideoRender: (id: string) => call<ContentView>(`/content/videos/${id}/render`, { body: {} }),
  contentVideoChannel: (id: string, caption: string) => call<ContentView>(`/content/videos/${id}/channel`, { body: { caption } }),
  contentVideoMp4: async (id: string) => (await send(`/content/videos/${id}/mp4`, {})).blob(),
  contentVideoPoster: async (id: string) => (await send(`/content/videos/${id}/mp4?poster=1`, {})).blob(),
  // Targetolog (Meta reklama)
  ads: () => call<AdsView>('/ads'),
  adsConnect: (v: { token: string; adAccountId: string; pageId: string; igActorId: string | null }) => call<AdsView>('/ads/connect', { body: v }),
  adsDisconnect: () => call<AdsView>('/ads/connect', { method: 'DELETE' }),
  adsHubUrl: () => call<{ url: string }>('/ads/hub-url', { body: {} }),
  adsConnectHub: (v: { adAccountId: string; pageId: string; igActorId: string | null }) => call<AdsView>('/ads/connect-hub', { body: v }),
  adsDropHub: () => call<AdsView>('/ads/connect-hub', { method: 'DELETE' }),
  adsConnectPipeboard: (token: string) => call<AdsView>('/ads/connect-pipeboard', { body: { token } }),
  adsConnectClaude: () => call<AdsView>('/ads/connect-claude', { body: {} }),
  adsLimits: (l: { perCampaign: number; daily: number; monthly: number }, accountId?: string) => call<AdsView>('/ads/limits', { method: 'PUT', body: accountId ? { ...l, accountId } : l }),
  adsPlan: (task: string) => call<AdsView>('/ads/plan', { body: { task } }),
  adsEdit: (id: string, patch: Partial<AdPlan>) => call<AdsView>(`/ads/campaigns/${id}`, { method: 'PATCH', body: patch }),
  adsLaunch: (id: string) => call<AdsView>(`/ads/campaigns/${id}/launch`, { body: {} }),
  adsPause: (id: string) => call<AdsView>(`/ads/campaigns/${id}/pause`, { body: {} }),
  adsResume: (id: string) => call<AdsView>(`/ads/campaigns/${id}/resume`, { body: {} }),
  adsCancel: (id: string) => call<AdsView>(`/ads/campaigns/${id}`, { method: 'DELETE' }),
  adsUpload: (image: string) => call<AdsView & { ref: string }>('/ads/images', { body: { image } }),
  adsImage: async (ref: string) => (await send(`/ads/image?ref=${encodeURIComponent(ref)}`, { method: 'GET' })).blob(),
  // SMM-menejer kalendari
  smm: () => call<SmmView>('/smm'),
  smmCalendar: (days: number, perWeek: number, wish: string) => call<SmmView>('/smm/calendar', { body: { days, perWeek, wish } }),
  smmPrepare: (days: number) => call<SmmView & { queued: number }>('/smm/prepare', { body: { days } }),
  smmPreparePost: (id: string) => call<SmmView>(`/smm/${id}/prepare`, { body: {} }),
  smmApprove: (id: string) => call<SmmView>(`/smm/${id}/approve`, { body: {} }),
  smmApproveRange: (from: string, to: string, ids: string[]) => call<SmmView & { approved: number }>('/smm/approve', { body: { from, to, ids } }),
  smmReopen: (id: string) => call<SmmView>(`/smm/${id}/reopen`, { body: {} }),
  smmReject: (id: string) => call<SmmView>(`/smm/${id}/reject`, { body: {} }),
  smmEdit: (id: string, patch: { day?: string; time?: string; caption?: string }) => call<SmmView>(`/smm/${id}`, { method: 'PATCH', body: patch }),
  smmImage: async (name: string) => (await send(`/smm/image/${encodeURIComponent(name)}`, { method: 'GET' })).blob(),
  // HR → Rekruter: vakansiyalar va nomzodlar (ko'rish — egasi va boshqaruvchi xodim; qolgani — faqat egasi)
  hr: () => call<HrView>('/hr'),
  /** Egasining so'zidan vakansiya matni va nomzodga savollar (AI, bir daqiqagacha) */
  hrVacancy: (task: string) => call<HrView>('/hr/vacancies', { body: { task } }),
  /** Kanalga joylash (kanal ulanmagan bo'lsa — 409 va tushuntirish) */
  hrPost: (id: string) => call<HrView>(`/hr/vacancies/${id}/post`, { body: {} }),
  hrClose: (id: string) => call<HrView>(`/hr/vacancies/${id}/close`, { body: {} }),
  /** Egasining qarori: nomzodga xabar shu paytda ketadi; said — egasiga qisqa javob */
  hrDecide: (id: string, invite: boolean) => call<HrView & { said: string }>(`/hr/candidates/${id}/decision`, { body: { invite } }),
  // HR → Murabbiy: xodimga Miya bilimidan kurs (AI, bir daqiqagacha; xodim Telegram'ga ulanmagan yoki bilim kam bo'lsa — 409)
  hrTrain: (staffId: string, focus?: string) => call<HrView>('/hr/trainings', { body: { staffId, ...(focus ? { focus } : {}) } }),
  hrTrainCancel: (id: string) => call<HrView>(`/hr/trainings/${id}/cancel`, { body: {} }),

  /** Ulash ustasi: o'rnatish holati, anketani yuklash (kod yoki fayl), egasidan Telegram'da so'rash */
  setup: () => call<{ setup: SetupView }>('/setup'),
  importAnketa: (body: { code: string; source: string } | { data: unknown }) => call<{ result: AnketaImport; setup: SetupView }>('/setup/anketa', { body }),
  askOwner: () => call<{ setup: SetupView }>('/setup/ask', { body: {} }),
  discoverCameras: () => call<{ found: FoundCamera[]; ffmpeg: boolean }>('/cameras/discover', { body: {} }),
  connectCamera: (v: { ip: string; port: number; brand: string; onvif: string | null; login: string; password: string; name: string }) => call<{ camera: Camera }>('/cameras/connect', { body: v }),
  /** Registratorning boshqa kanallari (kadri bilan) va tanlanganini ulash */
  cameraChannels: (id: string) => call<{ channels: { channel: number; preview: string }[] }>(`/cameras/${id}/channels`, { body: {} }),
  connectChannel: (id: string, channel: number, name: string) => call<{ camera: Camera }>(`/cameras/${id}/channels/${channel}`, { body: { name } }),

};

export interface AdminBusiness {
  id: string;
  login: string;
  name: string;
  industry: string;
  active: boolean;
  createdAt: string;
  ownerLinked: boolean;
}

/** Bir biznesning bir kunlik AI xarajati (taxminiy dollar — server narxlar jadvalidan hisoblaydi) */
/** usd — jami (Claude taxminiy + Gemini); geminiUsd — Gemini zaxirasi (obuna limitida; bu pul haqiqatan Google hisobidan ketadi) */
export interface AdminUsage { day: string; businessId: string; business: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number; geminiUsd: number }

export const adminApi = {
  login: (password: string) => call<{ token: string }>('/admin/login', { body: { password }, admin: true }),
  businesses: () => call<{ businesses: AdminBusiness[] }>('/admin/businesses', { admin: true }),
  create: (b: { name: string; industry: string; login: string; password: string }) => call<{ id: string }>('/admin/businesses', { body: b, admin: true }),
  usage: () => call<{ model: string; subscription?: boolean; usage: AdminUsage[] }>('/admin/usage', { admin: true }),
  diagnostics: () => call<{ sent: true; file: string } | { sent: false; name: string; text: string }>('/admin/diag', { body: {}, admin: true }),
  update: (id: string, patch: { active?: boolean; password?: string }) => call<{ ok: true }>(`/admin/businesses/${id}`, { method: 'PATCH', body: patch, admin: true }),
  keys: () => call<{ keys: KeyView[] }>('/admin/keys', { admin: true }),
  removeKey: (name: KeyName) => call<{ key: KeyView }>(`/admin/keys/${name}`, { method: 'DELETE', admin: true }),
  /** Ulash ustasi biznes kabineti nomidan ishlashi uchun qisqa muddatli token */
  enter: (id: string) => call<{ token: string }>(`/admin/businesses/${id}/session`, { body: {}, admin: true }),
  anketas: () => call<{ anketas: AnketaView[] }>('/admin/anketa', { admin: true }),
  newAnketa: (label: string, industry: string) => call<{ anketa: AnketaView }>('/admin/anketa', { body: { label, industry }, admin: true }),
  removeAnketa: (code: string) => call<{ ok: true }>(`/admin/anketa/${code}`, { method: 'DELETE', admin: true }),
};

/** hub: code — sotuvchi bergan kod bilan ulangan; self — o'zi ro'yxatdan o'tgan (kod hali qo'yilmagan); null — Hub yo'q */
export interface ProfilePhase { setup: boolean; oneProfile: boolean; name: string | null; hub: 'code' | 'self' | null }

export type KeySave = { ok: true; key: KeyView; check: KeyCheck } | { ok: false; error: string; canForce: boolean };
/** Kalitni tekshirib saqlaydi. Rad etilsa — sababi va «baribir saqlash» mumkinmi (internet yo'q, hisobda mablag' yo'q) */
export async function putKey(name: KeyName, value: string, force = false, admin = true): Promise<KeySave> {
  // admin — bir nechta biznesli server (umumiy kalitlar); aks holda — klinika profili (hub orqali ham: apiBase)
  const token = admin ? session.adminToken() : session.token();
  const res = await fetch(admin ? `/api/admin/keys/${name}` : `${apiBase}/api/keys/${name}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ value, force }),
  }).catch(() => { throw new ApiError("Server bilan aloqa yo'q", 0); });
  const json = await res.json().catch(() => ({})) as { key?: KeyView; check?: KeyCheck; error?: string; canForce?: boolean };
  if (res.status === 401) throw new ApiError(admin ? 'Admin sifatida qayta kiring' : 'Qayta kiring', 401);
  if (res.ok && json.key && json.check) return { ok: true, key: json.key, check: json.check };
  return { ok: false, error: json.error ?? `Xato (${res.status})`, canForce: !!json.canForce };
}

/** Ochiq anketa formasi (kod — kalit): kirishsiz */
export const anketaApi = {
  get: (code: string) => call<{ anketa: AnketaView & { data: AnketaData } }>(`/anketa/${encodeURIComponent(code)}`),
  save: (code: string, data: AnketaData, submit = false) => call<{ anketa: AnketaView }>(`/anketa/${encodeURIComponent(code)}`, { method: 'PUT', body: { data, submit } }),
};
