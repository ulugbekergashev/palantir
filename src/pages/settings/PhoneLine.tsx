/**
 * Sozlamalar → Telefon liniyasi: telefon raqami (Zadarma — API kalitlari bilan o'zi sozlanadi, yoki boshqa operator SIP qo'lda), kim javob beradi (har doim AI yoki ish vaqtida avval administrator)
 * va administrator telefoni uchun akkaunt (Zoiper). Kiritilgan ma'lumotdan Asterisk sozlamasi o'zi yoziladi (server/voice/line.ts) —
 * parol chatga yoki faylga qo'lda yozilmaydi.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff, Loader2, Phone, PhoneForwarded, PhoneOff, RefreshCw, Smartphone, Waypoints } from 'lucide-react';
import { api, type PhoneLine as Line, type TrunkOperator } from '../../data/api';
import { forwardCodes, type ForwardCode } from '../../lib/forwarding';
import type { Notify } from '../../components/Artifacts';
import { copyText } from '../../lib/clipboard';
import { installStartedText, installStateText } from '../../lib/phoneInstall';

const DAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
const RINGS = [10, 15, 20, 30];
const input = 'h-11 w-full rounded-xl border border-glass/40 bg-glass/[0.03] px-3 text-[14px] text-[#f2f0ea] outline-none placeholder:text-[#8a909c] focus:border-glass/60';

function Block({ icon, title, hint, children }: { icon: ReactNode; title: string; hint: string; children: ReactNode }) {
  return (
    <section className="rounded-[22px] border border-glass/[0.07] bg-[#0b0c10] p-5">
      <header className="mb-4 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#3fd6c3]/12 text-[#8ff0e2]">{icon}</span>
        <div><h3 className="text-[16px] font-semibold text-[#f2f0ea]">{title}</h3><p className="mt-0.5 text-[13px] leading-snug text-[#8a909c]">{hint}</p></div>
      </header>
      {children}
    </section>
  );
}

const Label = ({ text, children }: { text: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1.5 text-[12px] font-medium text-[#a3a9b5]">{text}{children}</label>
);

function Status({ line, onLine, notify }: LineProps) {
  const s = line.status;
  const [busy, setBusy] = useState(false);
  // Asterisk operatorga hozir qayta murojaat qiladi (bir necha soniya) — natija va sabab shu yerda
  const check = async () => {
    setBusy(true);
    try {
      const r = await api.checkPhoneLine();
      onLine(r.line);
      const t = r.line.status.trunk;
      notify(t === 'registered' ? 'Raqam ulangan — qo‘ng‘iroq qabul qiladi' : r.line.status.reason ?? r.line.status.note ?? 'Raqam hali ulanmadi', t !== 'registered');
    } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); }
  };
  // Raqam kerak bo'lmasa (sinovda kiritilgan, operator almashdi) — olib tashlanadi: nazorat endi «raqam ulanmadi» deb bezovta qilmaydi
  const remove = async () => {
    if (!window.confirm('Raqam liniyadan uzilsinmi? Bu raqamga qo‘ng‘iroqlar shu kompyuterga kelmaydi. Administrator telefoni va sozlamalar qoladi — raqamni keyin qayta kiritish mumkin.')) return;
    setBusy(true);
    try {
      const r = await api.removePhoneTrunk();
      onLine(r.line);
      notify(r.warning ? `Raqam uzildi, lekin telefon xizmatiga yozilmadi: ${r.warning}` : 'Raqam uzildi', !!r.warning);
    } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); }
  };
  // C1: exe telefon xizmatini o'rnatmaydi — o'rnatuvchi shu yerdan o'rnatadi (shu kompyuterda — oyna; Hub orqali — oynasiz, so'rovsiz)
  const install = async () => {
    try { const r = await api.installPhone(); notify(installStartedText(r.remote)); } catch (e) { notify((e as Error).message, true); }
  };
  const installNote = installStateText(line.install, s.asterisk);
  const trunkText = s.trunk === 'registered' ? `ulangan${line.trunk?.number ? ` · ${line.trunk.number}` : ''}`
    : s.trunk === 'failed' ? 'ulanmadi — sababi pastda' : line.trunk ? 'tekshirilmoqda' : 'kiritilmagan';
  const items = [
    { name: 'Telefon xizmati', on: s.asterisk, text: s.asterisk ? 'ishlayapti' : line.installable ? "o'rnatilmagan yoki o'chiq" : "o'chiq — o'rnatuvchiga ayting" },
    { name: 'AI administrator', on: s.ai === true, text: s.ai ? "qo'ng'iroq kutyapti" : s.ai === false ? "to'xtagan — kompyuterni qayta yoqing" : 'tekshirilmadi' },
    { name: 'Telefon raqami', on: s.trunk === 'registered', text: trunkText },
    { name: 'Egasi telefoni', on: s.phones.includes('egasi'), text: s.phones.includes('egasi') ? 'ulangan' : 'ulanmagan' },
    { name: 'Administrator telefoni', on: s.phones.includes('admin'), text: s.phones.includes('admin') ? 'ulangan' : 'ulanmagan' },
  ];
  return (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
      {items.map(i => (
        <div key={i.name} className="flex items-center gap-2.5 rounded-2xl border border-glass/[0.06] bg-glass/[0.02] px-3.5 py-3">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${i.on ? 'bg-emerald-400' : 'bg-glass/25'}`} aria-hidden="true" />
          <span className="min-w-0"><span className="block text-[13px] font-medium text-[#f2f0ea]">{i.name}</span><span className="block truncate text-[12px] text-[#8a909c]">{i.text}</span></span>
        </div>
      ))}
      {s.note && <p className="text-[12px] text-[#fde2b0] sm:col-span-2 xl:col-span-5">{s.note}</p>}
      {installNote && <p role="status" className="rounded-xl bg-amber-400/10 px-3.5 py-2.5 text-[13px] leading-snug text-amber-200 sm:col-span-2 xl:col-span-5">{installNote}</p>}
      {!s.asterisk && line.installable && (
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2 xl:col-span-5">
          <button type="button" onClick={() => { void install(); }} className="flex min-h-10 items-center gap-2 rounded-xl bg-[#3fd6c3] px-4 text-[13px] font-semibold text-[#07080b]">Telefon xizmatini o'rnatish</button>
          <p className="max-w-xl text-[12px] text-[#7d838f]">Klinika kompyuterining o'zida — o'rnatish oynasi ochiladi va administrator huquqi so'raladi. Hub orqali — ekranda hech narsa ochilmaydi (Palantir administrator huquqi bilan o'rnatilgan bo'lsa). Internet kerak, 10–20 daqiqa. Birinchi marta kompyuterni qayta yoqish kerak bo'lishi mumkin — keyin o'rnatish o'zi davom etadi.</p>
        </div>
      )}
      {line.aiLocked && <p role="alert" className="rounded-xl bg-[#f5b454]/10 px-3.5 py-2.5 text-[13px] leading-snug text-[#f3dcb4] sm:col-span-2 xl:col-span-5">Telefonda AI javobi tarifingizda yo'q — hamma qo'ng'iroqlarni administrator oladi. Yoqish uchun sotuvchiga murojaat qiling.</p>}
      {!line.aiLocked && !line.geminiKey && <p role="alert" className="rounded-xl bg-red-500/10 px-3.5 py-2.5 text-[13px] leading-snug text-red-200 sm:col-span-2 xl:col-span-5">Telefonda AI Gemini orqali gapiradi — Gemini kaliti kiritilmagan, qo'ng'iroqlarga AI javob bermaydi (administratorga o'tadi). Kalitni o'rnatuvchi kiritadi.</p>}
      {s.trunk === 'failed' && s.reason && <p role="status" className="rounded-xl bg-amber-400/10 px-3.5 py-2.5 text-[13px] leading-snug text-amber-200 sm:col-span-2 xl:col-span-5">Raqam ulanmadi: {s.reason}</p>}
      {line.trunk && (
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2 xl:col-span-5">
          <button type="button" disabled={busy} onClick={() => { void check(); }} className="flex min-h-10 items-center gap-2 rounded-xl border border-glass/10 px-4 text-[13px] text-[#d9dbe1] hover:bg-glass/5 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}Raqamni tekshirish
          </button>
          <p className="text-[12px] text-[#7d838f]">Telefon xizmati operatorga hozir qayta ulanib ko'radi (bir necha soniya).</p>
          <button type="button" disabled={busy} onClick={() => { void remove(); }} className="ml-auto flex min-h-10 items-center gap-2 rounded-xl px-4 text-[13px] text-[#a3a9b5] hover:bg-red-500/10 hover:text-red-200 disabled:opacity-50">
            <PhoneOff className="h-4 w-4" aria-hidden="true" />Raqamni uzish
          </button>
        </div>
      )}
    </div>
  );
}

type Provider = 'uztelecom' | 'skyline' | 'zadarma' | 'manual';
type LineProps = { line: Line; onLine: (l: Line) => void; notify: Notify };

function firstTab(line: Line): Provider {
  if (line.provider === 'zadarma') return 'zadarma';
  const op = line.provider === 'manual' ? line.trunk?.operator : undefined;
  // Hali ulanmagan — asosiy operator SkyLine (egasi qarori, 2026-12-06)
  return op === 'other' ? 'manual' : op === 'uztelecom' ? 'uztelecom' : 'skyline';
}

/**
 * Telefon raqami: Uztelecom (arzon, lekin Uztelecom interneti kerak), SkyLine (istalgan internet, faqat raqam va parol — firmalarga),
 * Zadarma (faqat API kalitlari — qolganini dastur o'zi sozlaydi) yoki boshqa operator
 */
function NumberBlock({ line, onLine, notify }: LineProps) {
  const [tab, setTab] = useState<Provider>(firstTab(line));
  const tabBtn = (id: Provider, text: string) => (
    <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={`min-h-10 rounded-xl px-4 text-[13px] font-semibold transition-colors ${tab === id ? 'bg-[#3fd6c3] text-[#07080b]' : 'border border-glass/10 text-[#a3a9b5] hover:bg-glass/5'}`}>{text}</button>
  );
  return (
    <Block icon={<Phone className="h-[18px] w-[18px]" aria-hidden="true" />} title="Telefon raqami" hint="Mijoz shu raqamga qo'ng'iroq qiladi (yoki klinika telefoni shu raqamga yo'naltiradi) — AI qabulxona javob beradi.">
      <div role="tablist" aria-label="Operator" className="mb-4 flex flex-wrap gap-2">
        {tabBtn('skyline', 'SkyLine (tavsiya)')}
        {tabBtn('uztelecom', 'Uztelecom')}
        {tabBtn('zadarma', 'Zadarma')}
        {tabBtn('manual', 'Boshqa operator (SIP)')}
      </div>
      {tab === 'zadarma' ? <ZadarmaForm line={line} onLine={onLine} notify={notify} />
        : <Trunk key={tab} operator={tab === 'manual' ? 'other' : tab} line={line} onLine={onLine} notify={notify} />}
    </Block>
  );
}

function ZadarmaForm({ line, onLine, notify }: LineProps) {
  const [form, setForm] = useState({ key: '', secret: '', number: '' });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ number: string; balance: number; currency: string; channels: number | null } | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));
  const connected = line.provider === 'zadarma' && line.trunk;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.connectZadarma({ key: form.key.trim(), secret: form.secret.trim(), ...(form.number.trim() ? { number: form.number.trim() } : {}) });
      onLine(r.line);
      setResult(r.zadarma);
      setForm({ key: '', secret: '', number: '' });
      notify(r.warning ? `Zadarma sozlandi, lekin telefon xizmatiga o'rnatilmadi: ${r.warning}` : `Ulandi: +${r.zadarma.number} — bir daqiqada qo'ng'iroq qabul qiladi`, !!r.warning);
    } catch (err) { notify((err as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="grid gap-3">
      {connected && (
        <p className="rounded-xl border border-[#3fd6c3]/25 bg-[#3fd6c3]/[0.06] px-3.5 py-2.5 text-[13px] text-[#cdeee9]">
          {line.trunk!.number ? <>Ulangan raqam: <b className="tabular-nums">+{line.trunk!.number}</b></> : <>Ulangan: Zadarma SIP <b className="tabular-nums">{line.trunk!.login}</b></>}
          {result && <> · balans {result.balance.toFixed(2)} {result.currency}{result.channels ? ` · ${result.channels} ta liniya` : ''}</>}
        </p>
      )}
      <p className="text-[12.5px] leading-snug text-[#8a909c]">
        Zadarma kabineti → <b>Настройки → API</b> → «Key» va «Secret» ni shu yerga qo'ying. Raqam, Palantir uchun alohida SIP va
        qo'ng'iroqlarni yo'naltirishni dastur o'zi sozlaydi.
      </p>
      <Label text="Key"><input className={input} value={form.key} onChange={set('key')} autoComplete="off" spellCheck={false} required /></Label>
      <Label text="Secret"><input className={input} type="password" value={form.secret} onChange={set('secret')} autoComplete="new-password" required /></Label>
      <Label text="Raqam (bir nechta bo'lsa)"><input className={input} value={form.number} onChange={set('number')} placeholder="Bo'sh — O'zbekiston raqami o'zi tanlanadi" inputMode="tel" /></Label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className="flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#3fd6c3] px-5 text-[14px] font-semibold text-[#07080b] disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{connected ? 'Qayta ulash' : 'Ulash'}
        </button>
        <p className="text-[12px] text-[#7d838f]">Kalitlar shifrlangan holda faqat shu kompyuterda saqlanadi.</p>
      </div>
    </form>
  );
}

/** Server o'zi ham shu manzilni qo'yadi (server/voice/trunk.ts SKYLINE_HOST) — bu yerda faqat so'rov shakli to'liq bo'lsin */
const SKYLINE_HOST = 'pbx.skyline.uz';

/**
 * Qo'lda kiritiladigan operator. Uztelecom: ro'yxatdan o'tish «raqam:parol@softswitch» — login alohida so'ralmaydi (raqamning o'zi).
 * SkyLine: server va port ma'lum — faqat raqam va parol. Parolsiz — operator klinikaning ajratilgan IP manzilini biladi va qo'ng'iroqni
 * o'zi yuboradi
 */
function Trunk({ line, onLine, notify, operator }: LineProps & { operator: TrunkOperator }) {
  // Saqlangan liniya Zadarma yoki boshqa yorliqniki bo'lsa — bu shakl bo'sh ochiladi
  const t = line.provider === 'manual' && line.trunk?.operator === operator ? line.trunk : null;
  const replacing = !!line.trunk && !t;
  const uz = operator === 'uztelecom';
  const sky = operator === 'skyline';
  // SkyLine: login raqamning o'zi bo'lsa — maydon bo'sh ko'rinadi (ixtiyoriy, faqat SkyLine alohida login berganda to'ldiriladi)
  const login = sky && t?.login === t?.number ? '' : t?.login ?? '';
  const [form, setForm] = useState({ host: t?.host ?? '', port: String(t?.port ?? 5060), login, number: t?.number ?? '', password: '' });
  const [ipOnly, setIpOnly] = useState(!sky && t?.auth === 'ip');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));
  const hadPassword = t?.auth === 'password';
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      // SkyLine: «+998 78 113-12-34» ham bo'ladi — faqat raqamlar yuboriladi, qolganini server o'zi qo'yadi
      const number = sky ? form.number.replace(/\D/g, '') : form.number.trim();
      const r = await api.savePhoneTrunk({
        host: sky ? SKYLINE_HOST : form.host.trim(), port: sky ? 5060 : Number(form.port) || 5060,
        login: uz ? number : sky ? form.login.trim() || number : form.login.trim(), number,
        auth: ipOnly ? 'ip' : 'password', operator, ...(!ipOnly && form.password ? { password: form.password } : {}),
      });
      onLine(r.line);
      setForm(f => ({ ...f, password: '' }));
      notify(r.warning ? `Saqlandi, lekin telefon xizmatiga o'rnatilmadi: ${r.warning}` : 'Saqlandi — raqam bir daqiqada ulanadi', !!r.warning);
    } catch (err) { notify((err as Error).message, true); } finally { setBusy(false); }
  };
  const replaced = line.provider === 'zadarma' ? 'Zadarma' : line.trunk?.operator === 'uztelecom' ? 'Uztelecom' : line.trunk?.operator === 'skyline' ? 'SkyLine' : 'boshqa operator';
  return (
    <>
      <p className="mb-3 text-[12.5px] leading-snug text-[#8a909c]">
        {uz ? <>Uztelecom shartnomasidagi SIP ma'lumotlari: <b>softswitch manzili</b> (server), <b>raqam</b> va <b>parol</b>. Uztelecom raqami faqat
          Uztelecom internetida ishlaydi — klinika interneti boshqa provayderdan bo'lsa, raqam ulanmaydi.</>
          : sky ? <>SkyLine to'lovdan keyin bergan <b>raqam</b>, <b>login</b> va <b>parol</b> — server va portni dastur o'zi qo'yadi. O'zbekistondagi istalgan
            internetda ishlaydi. Kompyuterda VPN yoqiq bo'lsa, o'chiring: SkyLine faqat O'zbekiston IP manzilidan ulaydi.</>
          : <>Operator (Sarkor yoki boshqasi) bergan SIP ma'lumotlari: server manzili, login, parol va raqam.</>}
      </p>
      {replacing && <p className="mb-3 rounded-xl bg-amber-400/10 px-3.5 py-2.5 text-[12.5px] leading-snug text-amber-200">Hozir {replaced} ulangan. Shu yerda saqlasangiz, uning o'rniga shu raqam ulanadi.</p>}
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-[1fr_110px]">
        {!sky && <Label text={uz ? 'Softswitch manzili (server)' : 'Server manzili'}><input className={input} value={form.host} onChange={set('host')} placeholder="Operator bergan manzil yoki IP" required /></Label>}
        {!sky && <Label text="Port"><input className={input} value={form.port} onChange={set('port')} inputMode="numeric" /></Label>}
        {!uz && !sky && <Label text="Login"><input className={input} value={form.login} onChange={set('login')} autoComplete="off" required /></Label>}
        <div className={sky ? 'sm:col-span-2' : undefined}>
          <Label text="Raqam"><input className={input} value={form.number} onChange={set('number')} placeholder={sky ? '781131234' : '712000000'} inputMode="tel" required={uz || sky} /></Label>
        </div>
        {sky && (
          <div className="sm:col-span-2">
            <Label text="Login (raqamdan boshqa bo'lsa)"><input className={input} value={form.login} onChange={set('login')} placeholder="Login raqamning o'zi bo'lsa — bo'sh qoldiring" autoComplete="off" /></Label>
          </div>
        )}
        {!sky && (
          <label className="flex items-start gap-2.5 text-[13px] text-[#d9dbe1] sm:col-span-2">
            <input type="checkbox" checked={ipOnly} onChange={e => setIpOnly(e.target.checked)} className="mt-0.5 accent-[#3fd6c3]" />
            <span>Parolsiz — operator klinikaning IP manzili bo'yicha ulaydi
              <span className="block text-[12px] leading-snug text-[#7d838f]">Operator «ajratilgan IP» bergan va parol bermagan bo'lsa. Bunda routerda 5060 porti shu kompyuterga ochiladi — buni o'rnatuvchi qiladi.</span>
            </span>
          </label>
        )}
        {!ipOnly && (
          <div className="sm:col-span-2">
            <Label text="Parol"><input className={input} type="password" value={form.password} onChange={set('password')} autoComplete="new-password" placeholder={hadPassword ? "Saqlangan — o'zgarmasa bo'sh qoldiring" : ''} required={!hadPassword} /></Label>
            {hadPassword && <p className="mt-1.5 text-[12px] leading-snug text-[#7d838f]">Parol saqlangan va ekranga qayta chiqarilmaydi. Qayta yozish faqat operatorda parol almashganda yoki «Telefon raqami» holatida «ulanmadi» chiqsa kerak.</p>}
          </div>
        )}
        <div className="flex items-center gap-3 sm:col-span-2">
          <button type="submit" disabled={busy} className="flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#3fd6c3] px-5 text-[14px] font-semibold text-[#07080b] disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Saqlash va ulash
          </button>
          <p className="text-[12px] text-[#7d838f]">Parol shifrlangan holda saqlanadi, faqat shu kompyuterdagi telefon xizmatiga beriladi.</p>
        </div>
      </form>
    </>
  );
}

function Routing({ line, onLine, notify }: { line: Line; onLine: (l: Line) => void; notify: Notify }) {
  const [r, setR] = useState(line.routing);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(r) !== JSON.stringify(line.routing);
  const save = async () => {
    setBusy(true);
    try { onLine((await api.savePhoneRouting(r)).line); notify('Saqlandi — keyingi qo‘ng‘iroqdan kuchga kiradi'); } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); }
  };
  const option = (mode: Line['routing']['mode'], title: string, hint: string) => (
    <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 transition-colors ${r.mode === mode ? 'border-[#3fd6c3]/40 bg-[#3fd6c3]/[0.06]' : 'border-glass/[0.06] hover:bg-glass/[0.03]'}`}>
      <input type="radio" name="line-mode" checked={r.mode === mode} onChange={() => setR(x => ({ ...x, mode }))} className="mt-1 accent-[#3fd6c3]" />
      <span><span className="block text-[14px] font-medium text-[#f2f0ea]">{title}</span><span className="block text-[12.5px] leading-snug text-[#8a909c]">{hint}</span></span>
    </label>
  );
  return (
    <Block icon={<Waypoints className="h-[18px] w-[18px]" aria-hidden="true" />} title="Kim javob beradi" hint="Raqamga kelgan qo'ng'iroq kimga boradi. AI rejimlarida kechasi va administrator ko'tarmasa — AI, mijoz javobsiz qolmaydi.">
      <div className="flex flex-col gap-2">
        {option('ai', 'Har doim AI administrator', 'Kunu tun AI javob beradi, qabulga yozadi, bilmaganini sizga so‘rov qilib qoldiradi.')}
        {option('ai_transfer', 'AI javob beradi, ish vaqtida kerak bo‘lsa — administratorga o‘tkazadi', 'AI javob bera olmasa yoki mijoz odam bilan gaplashmoqchi bo‘lsa, ish vaqtida qo‘ng‘iroqni administrator telefoniga o‘tkazadi; u ko‘tarmasa — AI so‘rov qoldiradi. Kechasi — faqat AI.')}
        {option('day_admin', 'Ish vaqtida — administrator, qolgan paytda — AI', 'Ish vaqtida avval administrator telefoni jiringlaydi; ko‘tarmasa yoki band bo‘lsa — AI javob beradi.')}
        {option('human', 'Faqat administrator — AI javob bermaydi', 'Kechasi ham har qo‘ng‘iroqda faqat administrator telefoni jiringlaydi (kamida 45 soniya); ko‘tarilmasa — mijozga uzr aytiladi va «qayta qo‘ng‘iroq qiling» so‘rovi ochiladi.')}
      </div>
      {(r.mode === 'ai_transfer' || r.mode === 'day_admin') && (
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-glass/[0.06] p-4">
          <fieldset className="flex flex-wrap items-center gap-1.5">
            <legend className="mb-2 text-[12px] font-medium text-[#a3a9b5]">Ish kunlari</legend>
            {DAYS.map((d, i) => {
              const on = r.days.includes(i + 1);
              return <button key={d} type="button" aria-pressed={on} onClick={() => setR(x => ({ ...x, days: on ? x.days.filter(n => n !== i + 1) : [...x.days, i + 1].sort() }))}
                className={`h-10 w-11 rounded-xl text-[13px] font-semibold transition-colors ${on ? 'bg-[#3fd6c3] text-[#07080b]' : 'border border-glass/10 text-[#a3a9b5] hover:bg-glass/5'}`}>{d}</button>;
            })}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-3">
            <Label text="Boshlanadi"><input type="time" className={input} value={r.from} onChange={e => setR(x => ({ ...x, from: e.target.value }))} /></Label>
            <Label text="Tugaydi"><input type="time" className={input} value={r.to} onChange={e => setR(x => ({ ...x, to: e.target.value }))} /></Label>
            <Label text={r.mode === 'ai_transfer' ? "Administrator ko'tarmasa, AI ga qaytadi" : "Administrator ko'tarmasa, AI ga"}>
              <select className={input} value={r.ring} onChange={e => setR(x => ({ ...x, ring: Number(e.target.value) }))}>
                {RINGS.map(s => <option key={s} value={s}>{s} soniyadan keyin</option>)}
              </select>
            </Label>
          </div>
        </div>
      )}
      <button type="button" disabled={!dirty || busy} onClick={() => { void save(); }} className="mt-4 flex min-h-11 items-center gap-2 rounded-xl bg-[#3fd6c3] px-5 text-[14px] font-semibold text-[#07080b] disabled:opacity-40">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Saqlash
      </button>
    </Block>
  );
}

function AdminPhone({ line, onLine, notify }: { line: Line; onLine: (l: Line) => void; notify: Notify }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const a = line.admin;
  const make = async () => {
    setBusy(true);
    try {
      const r = await api.newAdminPhone();
      onLine(r.line);
      setShow(true);
      notify(r.warning ? `Parol yaratildi, lekin telefon xizmatiga o'rnatilmadi: ${r.warning}` : 'Akkaunt tayyor', !!r.warning);
    } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); }
  };
  const row = (k: string, v: ReactNode) => <div className="flex items-center justify-between gap-3 border-b border-glass/[0.05] py-2.5 text-[14px] last:border-0"><span className="text-[#8a909c]">{k}</span><span className="tabular-nums font-medium text-[#f2f0ea]">{v}</span></div>;
  return (
    <Block icon={<Smartphone className="h-[18px] w-[18px]" aria-hidden="true" />} title="Administrator telefoni" hint="Qabulxonadagi telefonga Zoiper o'rnating va shu akkauntni qo'shing. Telefon klinika Wi-Fi'siga ulangan bo'lsin.">
      {a.password ? (
        <>
          <div className="rounded-2xl border border-glass/[0.06] px-4">
            {row('Server', a.server)}
            {row('Login', a.login)}
            {row('Parol', <span className="flex items-center gap-2">{show ? a.password : '••••••••••••'}
              <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Parolni yashirish' : "Parolni ko'rsatish"} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#a3a9b5] hover:bg-glass/5">
                {show ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button></span>)}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy} onClick={() => { void make(); }} className="flex min-h-10 items-center gap-2 rounded-xl border border-glass/10 px-4 text-[13px] text-[#d9dbe1] hover:bg-glass/5 disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}Yangi parol
            </button>
            <p className="text-[12px] text-[#7d838f]">Sinash: shu telefondan «2» ni tering — AI administrator mijozdek javob beradi.</p>
          </div>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={() => { void make(); }} className="flex min-h-11 items-center gap-2 rounded-xl bg-[#3fd6c3] px-5 text-[14px] font-semibold text-[#07080b] disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Akkaunt yaratish
        </button>
      )}
    </Block>
  );
}

/**
 * Klinika mobil telefonidan AI raqamiga yo'naltirish: administrator kodlarni bir marta teradi — ko'tarmasa, band yoki o'chiq bo'lsa AI oladi.
 * Raqam o'zgarmaydi, mijozlar eski raqamga qo'ng'iroq qilaveradi
 */
function Forwarding({ number, notify }: { number: string; notify: Notify }) {
  const [ring, setRing] = useState(15);
  const codes = forwardCodes(number, ring);
  if (!codes) return null;
  const copy = (code: string) => {
    copyText(code).then(() => notify('Nusxalandi'), () => notify(code));
  };
  const row = (c: ForwardCode, muted = false) => (
    <li key={c.code} className="flex items-center justify-between gap-3 border-b border-glass/[0.05] py-3 last:border-0">
      <span className="min-w-0">
        <span className={`block text-[14px] font-medium ${muted ? 'text-[#a3a9b5]' : 'text-[#f2f0ea]'}`}>{c.title}</span>
        <span className="block text-[12.5px] text-[#8a909c]">{c.hint}</span>
      </span>
      <button type="button" onClick={() => copy(c.code)} aria-label={`${c.title}: ${c.code} — nusxalash`}
        className="shrink-0 rounded-xl border border-glass/10 px-3 py-2 font-mono text-[13px] tabular-nums text-[#cdeee9] hover:bg-glass/5">{c.code}</button>
    </li>
  );
  return (
    <Block icon={<PhoneForwarded className="h-[18px] w-[18px]" aria-hidden="true" />} title="Klinika telefonidan yo'naltirish"
      hint="Klinikaning mobil telefonida shu kodlarni bir marta tering va qo'ng'iroq tugmasini bosing. Mijozlar eski raqamga qo'ng'iroq qilaveradi: administrator ulgurmasa — AI javob beradi.">
      <Label text="Administrator necha soniya ichida ko'tarmasa">
        <select className={input} value={ring} onChange={e => setRing(Number(e.target.value))}>
          {[10, 15, 20, 25, 30].map(s => <option key={s} value={s}>{s} soniya</option>)}
        </select>
      </Label>
      <ul className="mt-2">{codes.on.map(c => row(c))}{row(codes.off, true)}</ul>
      <p className="mt-2 text-[12px] leading-snug text-[#7d838f]">Yo'naltirilganda «Kim javob beradi» bo'limida «Har doim AI» ni qoldiring — administrator telefoni allaqachon jiringlagan bo'ladi.</p>
    </Block>
  );
}

export function PhoneLineSettings({ notify }: { notify: Notify }) {
  const [line, setLine] = useState<Line | null>(null);
  useEffect(() => {
    let stale = false;
    api.phoneLine().then(r => { if (!stale) setLine(r.line); }).catch(e => notify((e as Error).message, true));
    return () => { stale = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!line) return <Loader2 className="h-6 w-6 animate-spin text-[#7d838f]" aria-label="Yuklanmoqda" />;
  return (
    <div className="flex flex-col gap-5">
      <Status line={line} onLine={setLine} notify={notify} />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <div className="flex flex-col gap-5">
          <NumberBlock line={line} onLine={setLine} notify={notify} />
          {line.trunk?.number && <Forwarding number={line.trunk.number} notify={notify} />}
        </div>
        <div className="flex flex-col gap-5">
          <Routing key={JSON.stringify(line.routing)} line={line} onLine={setLine} notify={notify} />
          <AdminPhone line={line} onLine={setLine} notify={notify} />
        </div>
      </div>
    </div>
  );
}
