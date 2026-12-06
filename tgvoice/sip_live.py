"""Telefon liniyasi ↔ Gemini Live: Asterisk (WSL'da) qo'ng'iroqni AudioSocket orqali shu dasturga uzatadi.
Har qo'ng'iroq — o'z Gemini Live suhbati: bir vaqtda bir nechta qo'ng'iroq (SIP_MAX_CALLS gacha) ko'tariladi.

Kim qo'ng'iroq qilganini Asterisk aytadi (sozlamasi: asterisk/extensions.conf):
  egasi  — egasining SIP ilovasi (parol bilan): vazifalar, Palantir — xuddi Telegram qo'ng'irog'idagidek
  mijoz  — shahar raqamiga (Uztelecom) kelgan qo'ng'iroq: AI qabulxona (reception.py) — bilim, qabulga yozish, so'rov;
           faqat ovozli agent kaliti bilan, egasining vazifalari, boshqa mijozlar va ichki ma'lumot mijozga berilmaydi.
           Ish vaqtida (Sozlamalar → Telefon liniyasi, «kerak bo'lsa o'tkazadi» rejimi) AI qo'ng'iroqni administratorga o'tkaza oladi:
           Asterisk'ga «channel redirect» — [operator]; administrator ko'tarmasa, qo'ng'iroq AI'ga qaytadi (3-rejim)
  chiquvchi — AI o'zi qilgan qo'ng'iroq (4-rejim): egasi Telegram'da «📞 Qo'ng'iroq qilish»ni bosdi, Asterisk shahar raqamidan terdi,
           odam ko'tardi — outcall.py (topshiriq Palantir'dan, natija, matn va yozuv egasiga)
  Mijoz va chiquvchi qo'ng'iroqlar yozib olinadi (stereo WAV: chapda suhbatdosh, o'ngda AI) — Palantir'da tinglanadi
  ilova  — klinikaning Android telefoni (android/): SIM'ga kelgan qo'ng'iroqni o'zi ko'taradi va Wi-Fi orqali shu yerga ulanadi —
           kalit qatori (SIP_APP_KEY), keyin xuddi Asterisk'dagi kabi AudioSocket oqimi. Liniya yoki shlyuz kerak emas
Ishga tushirish:  tgvoice\\.venv\\Scripts\\python.exe tgvoice\\sip_live.py"""
import array
import asyncio
import hmac
import io
import os
import struct
import subprocess
import sys
import time
import wave
from datetime import datetime

import httpx
from google.genai import types
from websockets.asyncio.server import serve

# --stend: AI qabulxonani stend bilan sinash (npm run stend — soxta DentaCRM, haqiqiy ma'lumotga tegilmaydi). Import'dan oldin:
# Palantir manzili call_live yuklanayotganda o'qiladi
if '--stend' in sys.argv:
    from pathlib import Path
    os.environ['PALANTIR_URL'] = 'http://127.0.0.1:3220'
    os.environ['VOICE_AGENT_KEY'] = (Path(__file__).resolve().parent.parent / '.stend-data' / 'ovozli-agent-kaliti.txt').read_text().strip()

from call_live import PALANTIR, LIVE_VOICE, UZ_TZ, Bridge, log, up_24_to_48
from resample import Downsampler
from common import env
from outcall import OutDesk, outcall_busy
from reception import MISSED_AI, Desk, missed_call
from web_live import WEB_PORT, WebVoice

LINE_RATE = 8000                                   # Asterisk AudioSocket: 8 kHz, mono, 16-bit
FRAME_MS = 20
FRAME_BYTES = LINE_RATE * FRAME_MS // 1000 * 2     # 320 bayt
UPLINK_BYTES = FRAME_BYTES * 2                     # Live'ga 40 ms bo'laklarda (Telegram'dagidek)
HOST = '127.0.0.1'                                 # faqat shu kompyuter ichidan (WSL — mirrored tarmoq)
# Telefon ilovasi Wi-Fi'dan ulanadi — shuning uchun butun ichki tarmoqqa ochiq, lekin faqat kalit bilan. Kalit yo'q — o'chiq
APP_PORT = int(env('SIP_APP_PORT', '9095'))
APP_KEY = env('SIP_APP_KEY', '-')
PORT = int(env('SIP_BRIDGE_PORT', '9092'))
MAX_CALLS = int(env('SIP_MAX_CALLS', '4'))         # ortig'i ko'tarilmaydi (Gemini va kompyuter kuchiga qarab)
# Mijozlar hamma joyni egallab, egasini o'z yordamchisidan qoldirmasin: bitta joy egasiga
CUSTOMER_SLOTS = max(1, MAX_CALLS - 1)
# Mijoz qo'ng'irog'i: qabulga yozish, ko'chirish va savollar keksa bemor bilan 4–5 daqiqadan oshadi. Oxirgi daqiqada AI'ga
# yakunlash aytiladi (call_live.WRAP_UP_S) — gap o'rtasida uzilmaydi
CUSTOMER_LIMIT_S = 420
RESCUE_RING_S = 20                                 # AI ishlamay qolganda administrator telefoni shuncha jiringlaydi ([yordam])
OWNER_LIMIT_S = 900                                # egasining qo'ng'irog'i (Telegram'dagisi — call_live.CALL_LIMIT_S)
# Aks-sado: AI gapirayotganda (va undan keyin ECHO_TAIL_S) liniyadan kelgan shundan past ovoz Live'ga yuborilmaydi — telefon
# karnayidan qaytgan AI ovozi «gap» bo'lib (turkcha, hindcha bo'laklar) suhbatni buzmasin. Baland gap (odam AI'ni bo'lsa) o'tadi
ECHO_GATE = int(env('SIP_ECHO_GATE', '1500'))      # 16-bit namuna RMS (0..32767)
ECHO_TAIL_S = 0.4
def _wsl_distro() -> str:
    """Asterisk turgan WSL distributivi: SIP_WSL_DISTRO yoki «Palantir»; dastur avval Cerebro deb atalgan (eski nom) — o'sha nomlisi bo'lsa, o'sha
    (server/voice/line.ts bilan bir xil). Noto'g'ri nom bilan WSL yoqiq tutilmaydi va Asterisk har necha soniyada o'chib qoladi"""
    chosen = env('SIP_WSL_DISTRO', '-')
    if chosen != '-':
        return chosen
    if os.name != 'nt':
        return 'Palantir'
    try:
        out = subprocess.run(['wsl.exe', '-l', '-q'], capture_output=True, timeout=30).stdout
        have = {s.strip() for s in out.decode('utf-16-le', errors='ignore').replace('\0', '').splitlines()}
    except (OSError, subprocess.SubprocessError):
        return 'Palantir'
    return 'Cerebro' if 'Palantir' not in have and 'Cerebro' in have else 'Palantir'  # eski nom


DISTRO = _wsl_distro()
TOKEN_TTL_S = 6 * 3600

# AudioSocket xabarlari: 1 bayt tur, 2 bayt uzunlik (big-endian), keyin ma'lumot
HANGUP, CALL_ID, DTMF, AUDIO, ERROR = 0x00, 0x01, 0x03, 0x10, 0xFF
OWNER, CUSTOMER, MISSED = '1', '2', '3'          # MISSED — mijoz, AI o'tkazdi, administrator ko'tarmadi (AI'ga qaytdi)
OUTCALL = '4'                                      # AI o'zi qilgan qo'ng'iroq: «raqam» o'rnida — topshiriq kodi (outcall.py)
CUSTOMERS = (CUSTOMER, MISSED)
DESKS = (*CUSTOMERS, OUTCALL)                      # ovozli agent kaliti bilan ishlaydi, mijozlar joyini egallaydi, yozib olinadi
OUTCALL_LIMIT_S = 300                              # chiquvchi qo'ng'iroq — bitta topshiriq, uzoq cho'zilmasin
HANDOFF_SPEECH_S = 10                              # «Hozir ulayman» gapi tugashini shuncha kutib, keyin o'tkaziladi

def parse_call_id(raw: bytes) -> tuple[str, str]:
    """Asterisk yuborgan id (extensions.conf): 1-raqam — kim (1 egasi, 2 mijoz, 3 qaytgan mijoz, 4 chiquvchi), keyingi 2 tasi — telefon raqami uzunligi,
    keyingi 13 tasi — raqamning o'zi (oldi nol bilan to'ldirilgan; uzunlik bor — raqamdagi o'z nollari yo'qolmaydi)"""
    digits = raw.hex()
    length = int(digits[1:3]) if digits[1:3].isdigit() else 0
    return digits[0], digits[3:16][13 - min(length, 13):] if length else ''


RECORD_MAX_S = 480                                 # yozuv shundan uzun bo'lmaydi (xotira; qo'ng'iroqlar 7 daqiqagacha)
RECORD_BYTES = LINE_RATE * 2 * RECORD_MAX_S


def stereo_wav(left: bytes, right: bytes, rate: int = LINE_RATE) -> bytes:
    """Ikki ovoz (16-bit mono) bitta stereo WAV'ga: chapda suhbatdosh, o'ngda AI (aralashtirilmaydi — ovoz buzilmaydi).
    Qisqasi oxiridan jimlik bilan to'ldiriladi"""
    n = max(len(left), len(right)) // 2
    both = array.array('h', bytes(n * 4))
    both[0::2] = array.array('h', left[:n * 2].ljust(n * 2, b'\0'))
    both[1::2] = array.array('h', right[:n * 2].ljust(n * 2, b'\0'))
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(both.tobytes())
    return buf.getvalue()


def call_uuid(raw: bytes) -> str:
    """AudioSocket id'si Asterisk'dagi ko'rinishda (8-4-4-4-12) — kanalni shu bilan topamiz"""
    h = raw.hex()
    return f'{h[:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:32]}'


# Boshqa Asterisk nusxasi (sinov: scripts/check-dialplan.ts — vaqtinchalik nusxa o'z sozlamasi bilan): asterisk -C <fayl>
ASTERISK_CONF = env('SIP_ASTERISK_CONF', '-')


async def asterisk(command: str) -> str:
    """Asterisk buyrug'i (WSL ichida; Linux'da — to'g'ridan-to'g'ri). Fonda: oyna ochilmaydi.
    WSL'da --exec: buyruq qobiqdan qayta o'tmaydi (aks holda qo'shtirnoq va $ belgilari buziladi); --exec PATH'da /usr/sbin yo'q —
    to'liq yo'l (Ubuntu paketi shu yerga o'rnatadi)"""
    extra = ['-C', ASTERISK_CONF] if ASTERISK_CONF != '-' else []
    argv = ['wsl.exe', '-d', DISTRO, '--exec', '/usr/sbin/asterisk', *extra, '-rx', command] if os.name == 'nt' else ['asterisk', *extra, '-rx', command]
    proc = await asyncio.create_subprocess_exec(*argv, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
                                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    out, _ = await asyncio.wait_for(proc.communicate(), 10)
    return out.decode('utf-8', 'replace')


NO_CHANNEL = 'kanal topilmadi'


def orphaned_calls(channels: str, port: int) -> list[tuple[str, str]]:
    """«core show channels concise» dan AI'si yo'q qo'ng'iroqlar: shu portdagi AudioSocket'da turgan kanal va rejim (id'ning 1-raqami).
    Dastur endigina ishga tushgan bo'lsa, ular oldingi nusxadan qolgan (u yiqilgan yoki yangilanishda o'chirilgan): Asterisk 20.6
    AudioSocket ulanish go'shaksiz yopilganini sezmaydi — mijoz jimlikda qoladi, so'rov ham ochilmaydi"""
    found = []
    for line in channels.splitlines():
        # Kanal!Kontekst!Raqam!Qadam!Holat!Ilova!Ilova argumenti!…  — argument: «<id>,127.0.0.1:9092»
        parts = line.split('!')
        if len(parts) > 6 and parts[5] == 'AudioSocket' and parts[6].endswith(f':{port}'):
            found.append((parts[0], parts[6][:1]))
    return found


async def rescue_orphans() -> None:
    """Ishga tushganda (qo'ng'iroq qabul qilishdan oldin): oldingi nusxadan qolgan qo'ng'iroqlar — mijoz administratorga ([yordam]:
    jiringlaydi, ko'tarmasa uzr va «qayta qo'ng'iroq qiling» so'rovi), egasiniki — uziladi"""
    try:
        channels = await asterisk('core show channels concise')
    except (OSError, asyncio.TimeoutError) as e:
        log('—', f"oldingi qo'ng'iroqlar tekshirilmadi: {type(e).__name__}")
        return
    for chan, mode in orphaned_calls(channels, PORT):
        if mode in CUSTOMERS:
            ring = 0 if mode == MISSED else RESCUE_RING_S
            out = await asterisk(f'channel redirect {chan} yordam,{ring},1')
            done = 'redirected' in out.lower()
            log('—', f"AI'siz qolgan mijoz qo'ng'irog'i (oldingi ishga tushishdan) — administratorga: {'burildi' if done else out.strip()[:120]}")
        else:
            await asterisk(f'channel request hangup {chan}')
            log('—', "AI'siz qolgan egasi qo'ng'irog'i (oldingi ishga tushishdan) — uzildi")


async def redirect_to_operator(uuid: str, ring: int, context: str = 'operator') -> str | None:
    """Qo'ng'iroqni administratorga buradi ([operator] — AI o'tkazdi; [yordam] — AI ishlamay qoldi; ring soniya, [yordam] da 0 —
    jiringlatmasdan so'rov). Xato bo'lsa — sababi, bo'lmasa None.
    Kanal AudioSocket id'si bo'yicha topiladi (Asterisk 20 da AI ulanishni yopsa qo'ng'iroq butunlay uziladi — shuning uchun redirect)"""
    channels = await asterisk('core show channels concise')
    chan = next((line.split('!')[0] for line in channels.splitlines() if uuid in line and 'AudioSocket' in line), None)
    if not chan:
        return NO_CHANNEL
    ring = 0 if context == 'yordam' and int(ring) <= 0 else max(5, min(int(ring), 60))
    out = await asterisk(f'channel redirect {chan} {context},{ring},1')
    return None if 'redirected' in out.lower() else out.strip()[:160]


def rms(pcm: bytes) -> int:
    a = array.array('h', pcm[: len(pcm) - len(pcm) % 2])
    return int((sum(x * x for x in a) / len(a)) ** 0.5) if a else 0


def frame(kind: int, data: bytes = b'') -> bytes:
    return struct.pack('>BH', kind, len(data)) + data


class Token:
    """Palantir kaliti — bir marta olinadi va hamma qo'ng'iroqqa ishlatiladi (har qo'ng'iroqda login qilinmaydi)"""
    def __init__(self):
        self.value, self.at = '', 0.0
        self.lock = asyncio.Lock()

    async def get(self) -> str:
        async with self.lock:
            if not self.value or time.monotonic() - self.at > TOKEN_TTL_S:
                async with httpx.AsyncClient(base_url=PALANTIR, timeout=10) as http:
                    r = await http.post('/api/login', json={'login': env('PALANTIR_LOGIN'), 'password': env('PALANTIR_PASSWORD')})
                    r.raise_for_status()
                    self.value, self.at = r.json()['token'], time.monotonic()
            return self.value


class PhoneBridge(Bridge):
    """Bitta telefon qo'ng'irog'i: AudioSocket (8 kHz, 20 ms) ↔ Gemini Live"""
    channel = 'telefon'
    out_rate = LINE_RATE
    start_sensitivity = types.StartSensitivity.START_SENSITIVITY_LOW   # karnay sadosi va shovqin gap deb olinmasin

    def __init__(self, writer: asyncio.StreamWriter, mode: str, caller: str, token: str, number: int, uuid: str = '', app: bool = False):
        super().__init__(None, 0)
        self.writer, self.mode, self.caller, self.uuid = writer, mode, caller, uuid
        self.app = app                          # klinikaning Android telefoni orqali (Asterisk'siz — burib bo'lmaydi)
        self.hung_up = False                    # mijoz go'shakni qo'ydi (yoki liniya uzildi)
        self.rescued = False                    # AI ishlamay qoldi — qo'ng'iroq administratorga burildi
        # Mijoz qo'ng'irog'i — AI qabulxona (faqat ovozli agent kaliti bilan); egasiniki — Palantir kaliti bilan.
        # Administrator ko'tarmay AI'ga qaytgan qo'ng'iroqda yana o'tkazilmaydi (aylanib qolmasin)
        # AI o'zi qilgan qo'ng'iroqda «caller» — topshiriq kodi (extensions.conf, [chiquvchi])
        self.desk = (OutDesk(caller) if mode == OUTCALL else Desk(caller, missed=mode == MISSED, can_transfer=mode == CUSTOMER)) if mode in DESKS else None
        # Suhbat yozuvi (mijoz va chiquvchi qo'ng'iroq): suhbatdosh ovozi va liniyaga ketgan AI ovozi, 8 kHz 16-bit
        self.heard = bytearray() if mode in DESKS else None
        self.said = bytearray() if mode in DESKS else None
        self.live = None                        # Gemini Live seansi (o'tkazib bo'lmasa AI'ga aytish uchun)
        self.voice_at = 0.0                     # AI ovozi liniyaga oxirgi marta ketgan payt
        self.to_line = Downsampler()            # AI ovozi liniya chastotasiga: har qo'ng'iroqqa o'z filtri
        self.echo = {'cut': 0, 'cut_max': 0, 'pass': 0, 'pass_max': 0}   # aks-sado filtri hisobi (jurnalga, sozlash uchun)
        self.call_limit_s = OUTCALL_LIMIT_S if mode == OUTCALL else CUSTOMER_LIMIT_S if mode in CUSTOMERS else OWNER_LIMIT_S
        self.palantir.http.headers['Authorization'] = f'Bearer {token}'
        self.who = caller or 'raqami yashirin'
        # Jurnalda qaysi qo'ng'iroq: tartib raqami va telefonning oxirgi 4 raqami
        self.tag = f"[#{number} {'egasi' if mode == OWNER else 'chiquvchi' if mode == OUTCALL else 'mijoz'} {caller[-4:] or 'yashirin'}] "
        # Asterisk qo'ng'iroqni ko'tarib bo'lib ulanadi: ovoz kelishini kutish shart emas (jim turgan odam ham salom eshitsin)
        self.connected.set()

    async def login(self):
        """Kalit allaqachon bor (Token)"""

    def on_audio(self, pcm: bytes):
        if self.heard is not None and len(self.heard) < RECORD_BYTES:
            self.heard += pcm
        super().on_audio(pcm)

    def record_said(self, chunk: bytes):
        """Liniyaga ketgan AI ovozi yozuvga. Birinchi bo'lak — suhbatdosh ovozi bilan bir vaqtga (AI ulanguncha o'tgan vaqt — jimlik)"""
        if self.said is None or len(self.said) >= RECORD_BYTES:
            return
        if not self.said and self.heard:
            self.said += bytes(len(self.heard) - len(self.heard) % 2)
        self.said += chunk

    def recording(self) -> bytes | None:
        if self.heard is None or self.said is None or not (self.heard or self.said):
            return None
        return stereo_wav(bytes(self.heard), bytes(self.said))

    def from_live(self, pcm24: bytes) -> bytes:
        return self.to_line(pcm24)    # 24 → 8 kHz: filtr bilan, aks holda «s», «sh» xirillaydi (resample.py)

    async def uplink(self, s):
        """Liniya → Live: 8 kHz dan 16 kHz ga, 40 ms dan. Salomlashuv tugaguncha yuborilmaydi (Telegram'dagidek).
        Liniyada ovoz kelmay qolsa (ba'zi SIP ilovalar jimlikda hech narsa yubormaydi) — jimlik yuboriladi:
        Live gap tugaganini jimlikdan biladi, aks holda javob bermay kutib qoladi"""
        buf = bytearray()
        silence = b'\0' * FRAME_BYTES
        while not self.done.is_set():
            try:
                pcm = await asyncio.wait_for(self.inbox.get(), FRAME_MS * 3 / 1000)
            except asyncio.TimeoutError:
                pcm = silence * 3
            if not self.greeted.is_set():
                continue
            buf += self.echo_gate(pcm)
            if len(buf) >= UPLINK_BYTES:
                await s.send_realtime_input(audio=types.Blob(data=up_24_to_48(bytes(buf)), mime_type='audio/pcm;rate=16000'))
                buf.clear()

    def echo_gate(self, pcm: bytes) -> bytes:
        """AI gapirayotgan paytda kelgan past ovoz — aks-sado: jimlik bilan almashtiriladi"""
        if time.monotonic() - self.voice_at > ECHO_TAIL_S:
            return pcm
        level = rms(pcm)
        kind = 'cut' if level < ECHO_GATE else 'pass'
        self.echo[kind] += 1
        self.echo[f'{kind}_max'] = max(self.echo[f'{kind}_max'], level)
        return bytes(len(pcm)) if kind == 'cut' else pcm

    async def player(self):
        """Live → liniya: har 20 ms da bitta bo'lak (bufer bo'sh bo'lsa — jimlik, ovoz oqimi uzilmasin)"""
        start, i = time.monotonic(), 0
        silence = b'\0' * FRAME_BYTES
        while not self.done.is_set():
            if self.outbuf:
                chunk = bytes(self.outbuf[:FRAME_BYTES]).ljust(FRAME_BYTES, b'\0')
                del self.outbuf[:FRAME_BYTES]
                self.voice_at = time.monotonic()
            else:
                chunk = silence
            self.writer.write(frame(AUDIO, chunk))
            self.record_said(chunk)
            await self.writer.drain()
            i += 1
            delay = start + i * FRAME_MS / 1000 - time.monotonic()
            if delay > 0:
                await asyncio.sleep(delay)
            elif delay < -0.2:
                start, i = time.monotonic(), 0

    async def prompt(self) -> tuple[str, str, str, list]:
        if not self.desk:
            return await super().prompt()
        system, tools = await self.desk.prompt()
        return system, LIVE_VOICE, "(qo'ng'iroq ulandi)", tools

    async def tools(self, s, call):
        self.live = s
        await super().tools(s, call)

    async def run_tool(self, name: str, args: dict) -> dict:
        if not self.desk:
            return await super().run_tool(name, args)
        result = await self.desk.tool(name, args)
        if name == 'transfer_to_operator' and result.get('ring'):
            asyncio.ensure_future(self.hand_over(int(result['ring'])))
        return result

    async def hand_over(self, ring: int):
        """AI «hozir ulayman» degach — gapi tugashini kutib, qo'ng'iroqni administratorga buradi. Asterisk AI ulanishini o'zi yopadi.
        Bo'lmasa — AI'ga aytiladi: uzr so'rab, so'rov qoldiradi"""
        await asyncio.sleep(1.0)   # tool javobidan keyin AI gapira boshlasin
        end = time.monotonic() + HANDOFF_SPEECH_S
        while self.speaking() and not self.done.is_set() and time.monotonic() < end:
            await asyncio.sleep(0.1)
        if self.done.is_set():
            return
        try:
            problem = await redirect_to_operator(self.uuid, ring) if self.uuid else "qo'ng'iroq id'si yo'q"
        except (OSError, asyncio.TimeoutError) as e:
            problem = f'{type(e).__name__}: {str(e)[:120]}'
        if problem is None:
            self.log('—', f"administratorga o'tkazildi ({ring} s jiringlaydi)")
            self.desk.handed_over = True
            return
        self.log('—', f"administratorga o'tkazib bo'lmadi: {problem}")
        self.desk.transferred = ''
        if self.live:
            try:
                await self.live.send_client_content(turns=types.Content(role='user', parts=[types.Part(
                    text="(Administratorga ulab bo'lmadi. Mijozdan uzr so'ra, savolini va raqamini aniqlab leave_request qil.)")]), turn_complete=True)
            except Exception as e:
                self.log('—', f"AI'ga aytib bo'lmadi: {type(e).__name__}")

    def action_text(self, name: str, args: dict, result: dict) -> str | None:
        return self.desk.action_text(name, args, result) if self.desk else super().action_text(name, args, result)

    async def archive(self):
        """Mijoz qo'ng'irog'i — Palantir'ga hisobot (panel va egasining Telegram'i); egasiniki — Obsidian'ga"""
        if not self.desk:
            return await super().archive()
        if not self.started:
            return
        try:
            call_id = await self.desk.report(self.started, round((datetime.now(UZ_TZ) - self.started).total_seconds()), self.lines)
            self.log('—', f"hisobot yuborildi: {self.desk.outcome()}")
        except Exception as e:
            self.log('—', f"hisobot yuborilmadi: {type(e).__name__}: {str(e)[:160]}")
            return
        wav = self.recording()
        if not call_id or not wav:
            return
        try:
            ok = await self.desk.gateway.upload_audio(call_id, wav)
            self.log('—', f"yozuv {'yuklandi' if ok else 'yuklanmadi'} ({len(wav) // 1024} KB)")
        except Exception as e:
            self.log('—', f"yozuv yuklanmadi: {type(e).__name__}: {str(e)[:160]}")

    async def close(self):
        await super().close()
        if self.desk:
            await self.desk.gateway.close()

    async def rescue(self, why: str) -> None:
        """AI ishlamay qoldi (Gemini uzildi, xato, vaqt tugadi), mijoz esa hali liniyada — qo'ng'iroq jim uzilmaydi: administrator
        telefoni jiringlaydi, ko'tarmasa uzr va «qayta qo'ng'iroq qiling» so'rovi (extensions.conf, [yordam]). Egasining qo'ng'irog'i,
        o'zi xayrlashgan yoki allaqachon o'tkazilgan qo'ng'iroq — tegilmaydi"""
        if self.mode not in CUSTOMERS or self.hung_up or self.rescued or (self.desk and self.desk.handed_over):
            return
        self.log('—', f"AI ishlamay qoldi ({why}) — qo'ng'iroq administratorga")
        if self.app:   # Android telefon orqali: burib bo'lmaydi — faqat so'rov
            problem = 'telefon ilovasi'
        else:
            try:
                problem = await redirect_to_operator(self.uuid, 0 if self.mode == MISSED else RESCUE_RING_S, 'yordam')
            except (OSError, asyncio.TimeoutError) as e:
                problem = f'{type(e).__name__}: {str(e)[:120]}'
        if problem is None:
            self.rescued = True
            self.log('—', "administratorga burildi ([yordam])")
            return
        self.log('—', f"administratorga burib bo'lmadi: {problem}")
        if problem != NO_CHANNEL and self.caller:   # kanal yo'q — mijoz o'zi qo'ygan
            ok = await missed_call(self.caller, MISSED_AI)
            self.log('—', f"«qayta qo'ng'iroq qiling» so'rovi {'ochildi' if ok else 'ochilmadi'}")

    async def ended(self):
        """Go'shak darhol qo'yiladi (Obsidian'ga yozish kutilmaydi): mijoz jimlikda qolmasin, joy bo'shasin.
        AI ishlamay qolgan bo'lsa — qo'yilmaydi, administratorga buriladi"""
        e = self.echo
        self.log('—', f"aks-sado filtri: AI gapirganda {e['cut']} bo'lak o'chirildi (eng balandi {e['cut_max']}), "
                      f"{e['pass']} bo'lak o'tdi (eng balandi {e['pass_max']}); chegara {ECHO_GATE}")
        await asyncio.sleep(0.2)   # go'shak qo'yilgan bo'lsa — read_line buni bilib ulgursin (buzilish deb burilmasin)
        if self.failure:
            await self.rescue(self.failure)
        if self.rescued:
            return
        try:
            self.writer.write(frame(HANGUP))
            await self.writer.drain()
        except (ConnectionError, RuntimeError):
            pass


async def read_line(reader: asyncio.StreamReader, bridge: PhoneBridge):
    """Asterisk → ovoz; go'shak qo'yilsa (HANGUP yoki ulanish uzilsa) qo'ng'iroq yopiladi"""
    try:
        while not bridge.done.is_set():
            kind, size = struct.unpack('>BH', await reader.readexactly(3))
            data = await reader.readexactly(size) if size else b''
            if kind == AUDIO:
                bridge.on_audio(data)
            elif kind == HANGUP:
                bridge.log('—', "go'shak qo'yildi")
                bridge.hung_up = True
                break
            elif kind == ERROR:
                bridge.log('—', f"Asterisk xatosi: {data.hex()}")
                bridge.hung_up = True
                break
    except (asyncio.IncompleteReadError, ConnectionError):
        bridge.log('—', 'liniya uzildi')
        bridge.hung_up = True
    finally:
        bridge.done.set()


class Server:
    def __init__(self):
        self.active = 0
        self.customers = 0
        self.count = 0
        self.token = Token()
        self.pending: set[asyncio.Task] = set()

    async def missed(self, caller: str) -> None:
        ok = await missed_call(caller)
        log('—', f"{caller}: «qayta qo'ng'iroq qiling» so'rovi {'ochildi' if ok else 'ochilmadi'}")

    @property
    def reception(self) -> bool:
        """AI qabulxona ovozli agent kaliti bilan ishlaydi: .env yoki ovoz.env (klinika kompyuterida Palantir o'zi yaratadi) — har qo'ng'iroqda tekshiriladi"""
        return bool(os.environ.get('VOICE_AGENT_KEY') or _env_has('VOICE_AGENT_KEY'))

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, app: bool = False):
        try:
            kind, size = struct.unpack('>BH', await asyncio.wait_for(reader.readexactly(3), 5))
            raw = await reader.readexactly(size)
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, ConnectionError):
            writer.close()
            return
        if kind != CALL_ID or size != 16:
            writer.close()
            return
        mode, caller = parse_call_id(raw)
        if mode not in (OWNER, *DESKS):
            writer.close()
            return
        if mode in DESKS and not self.reception:
            log('—', f"mijoz qo'ng'irog'i ({caller or 'yashirin raqam'}) ko'tarilmadi: .env da VOICE_AGENT_KEY yo'q")
            writer.write(frame(HANGUP))
            writer.close()
            return
        # Administrator ko'tarmay AI'ga qaytgan mijoz (MISSED) band deb qaytarilmaydi: u allaqachon navbatda edi
        busy = self.active >= MAX_CALLS or (mode in (CUSTOMER, OUTCALL) and self.customers >= CUSTOMER_SLOTS)
        if busy:
            log('—', f"band: {self.active} ta qo'ng'iroq ketyapti, {caller or 'yashirin raqam'} ko'tarilmadi")
            writer.write(frame(HANGUP))
            writer.close()
            # Mijoz javobsiz qolmasin. Asterisk orqali — darhol qo'yilgan qo'ng'iroqni Asterisk o'zi administratorga beradi, ko'tarilmasa
            # so'rovni o'zi ochadi (extensions.conf, [yordam]). Telefon ilovasi orqali — «qayta qo'ng'iroq qiling» so'rovi shu yerdan
            if app and mode in CUSTOMERS and caller:
                task = asyncio.create_task(self.missed(caller))
                self.pending.add(task)
                task.add_done_callback(self.pending.discard)
            # AI o'zi qilgan qo'ng'iroq: odam ko'tardi, AI esa band — egasiga asl sababi (aks holda 90 s dan keyin «ko'tarmadi» bo'lardi)
            if mode == OUTCALL and caller:
                task = asyncio.create_task(outcall_busy(caller))
                self.pending.add(task)
                task.add_done_callback(self.pending.discard)
            return
        self.active += 1
        self.customers += mode in DESKS
        self.count += 1
        bridge: PhoneBridge | None = None
        reading: asyncio.Task | None = None
        try:
            bridge = PhoneBridge(writer, mode, caller, await self.token.get() if mode == OWNER else '', self.count, call_uuid(raw), app)
            reading = asyncio.create_task(read_line(reader, bridge))
            bridge.log('—', f"qo'ng'iroq ({self.active}/{MAX_CALLS})")
            await bridge.run()
        except Exception as e:
            # AI ishga tushmadi (Palantir yoki Gemini javob bermadi): mijoz jim uzilib qolmasin — administratorga
            log('—', f"qo'ng'iroq xatosi: {type(e).__name__}: {str(e)[:200]}")
            if bridge and not bridge.done.is_set():
                await bridge.rescue(f'{type(e).__name__}: {str(e)[:120]}')
            # AI o'zi qilgan qo'ng'iroq: topshiriq olingan, natija yetmadi (Gemini ulanmadi va h.k.) — egasi «gaplashyapti»da qolib ketmasin
            if bridge and mode == OUTCALL and bridge.desk.task and not bridge.desk.reported:
                try:
                    await bridge.desk.report(datetime.now(UZ_TZ), 0, [])
                except Exception as err:
                    log('—', f"chiquvchi qo'ng'iroq natijasi yuborilmadi: {type(err).__name__}")
        finally:
            self.active -= 1
            self.customers -= mode in DESKS
            if bridge:
                bridge.done.set()
            if reading:
                reading.cancel()
            # Administratorga burilgan qo'ng'iroqqa go'shak yuborilmaydi (Asterisk ulanishni o'zi yopadi)
            if not (bridge and bridge.rescued):
                try:
                    writer.write(frame(HANGUP))
                    await writer.drain()
                except (ConnectionError, RuntimeError):
                    pass
            writer.close()


    async def handle_app(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        """Telefon ilovasi: birinchi qator «PALANTIR <kalit>», keyin oddiy AudioSocket (handle). Kalit noto'g'ri — jim uziladi"""
        try:
            line = await asyncio.wait_for(reader.readline(), 5)
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, ConnectionError, ValueError):
            writer.close()
            return
        if not hmac.compare_digest(line.strip(), f'PALANTIR {APP_KEY}'.encode()):
            log('—', f"telefon ilovasi: noto'g'ri kalit ({writer.get_extra_info('peername')})")
            writer.close()
            return
        await self.handle(reader, writer, app=True)


def _env_has(name: str) -> bool:
    try:
        return bool(env(name))
    except SystemExit:
        return False


def keep_wsl_alive() -> subprocess.Popen | None:
    """WSL hech kim ishlatmasa o'zi o'chadi (Asterisk ham) — shu dastur ishlab turguncha yoqiq tursin. Asterisk ishlamayotgan bo'lsa —
    yoqiladi: WSL1 da (Windows 10) systemd yo'q, uni hech kim yoqmaydi; systemd'li WSL2 da u allaqachon ishlaydi (pgrep topadi).
    None — wsl.exe topilmadi; boshqa xato (fayl band va h.k.) — OSError"""
    # Joriy papka — dastur papkasi EMAS (cd /, wsl.exe ham Windows papkasidan): WSL jarayonining joriy papkasi /mnt/c/Palantir/tgvoice
    # bo'lsa, Windows o'sha papkani ko'chira olmaydi — yangilovchi (scripts/update.mjs) yarim yo'lda yiqilardi (EBUSY)
    keep = 'cd / && { pgrep -x asterisk >/dev/null || /usr/sbin/asterisk; }; exec sleep infinity'
    try:
        return subprocess.Popen(['wsl.exe', '-d', DISTRO, '-u', 'root', '--exec', 'sh', '-c', keep], stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, cwd=os.environ.get('SystemRoot') or None,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))   # fonda — oynasiz
    except FileNotFoundError:
        return None


# WSL'ni yoqiq tutuvchi jarayon tekshiriladigan oraliq; o'lsa — shuncha kutib qayta ochiladi (har safar ikki baravar, eng ko'pi bilan
# MAX); shuncha vaqt ishlab turgan bo'lsa — kutish yana eng qisqasidan boshlanadi
WSL_CHECK_S = 2
WSL_RETRY_MIN_S = 3
WSL_RETRY_MAX_S = 60
WSL_HEALTHY_S = 120


class WslKeeper:
    """WSL'ni yoqiq tutuvchi jarayon (keep_wsl_alive) o'lsa — qayta ochiladi. Avval faqat boshida bir marta ochilardi: WSL VM qayta
    yonganda (Windows yangilanishi, wsl --shutdown, xotira) u o'lib qolar, WSL har ~25 s o'chib-yonar, Asterisk qayta-qayta yonib,
    qo'ng'iroqlar o'rtada uzilardi (2026-11-17, 4 soat)"""

    def __init__(self, spawn=keep_wsl_alive, sleep=asyncio.sleep, clock=time.monotonic):
        self.spawn, self.sleep, self.clock = spawn, sleep, clock
        self.proc: subprocess.Popen | None = None
        self.started = 0.0
        self.restarts = 0
        self.stopped = False

    def start(self) -> bool:
        """False — wsl.exe topilmadi. Boshida shunday bo'lsa, bu kompyuterda WSL yo'q (Asterisk boshqa joyda) — kuzatilmaydi"""
        self.proc = None
        self.proc, self.started = self.spawn(), self.clock()
        return self.proc is not None

    def _reopen(self) -> str:
        """Qayta ochish. '' — ochildi; aks holda — nega ochilmadi"""
        try:
            return '' if self.start() else 'wsl.exe topilmadi'
        except Exception as e:   # har qanday xato: kuzatuv jim o'lib qolmasin — sababi jurnalga, keyin yana urinish
            return f'{type(e).__name__}: {e}'

    async def watch(self) -> None:
        """start() bir marta ochgandan keyin chaqiriladi. Qayta ochish o'xshamasa ham to'xtamaydi: WSL yangilanayotganda wsl.exe
        bir muddat topilmaydi yoki band bo'ladi — o'shanda taslim bo'lsa, WSL yana o'chib-yonib qolardi"""
        if self.proc is None:
            return
        wait = WSL_RETRY_MIN_S
        while not self.stopped:
            await self.sleep(WSL_CHECK_S)
            if self.stopped or (self.proc is not None and self.proc.poll() is None):
                continue
            if self.proc is not None:   # hozirgina to'xtadi (None — o'tgan urinishda ochilmagan, sababi jurnalda bor)
                if self.clock() - self.started >= WSL_HEALTHY_S:
                    wait = WSL_RETRY_MIN_S
                log('—', f"WSL (Asterisk) yoqiq tutuvchi jarayon to'xtadi (kod {self.proc.returncode}) — {wait} s dan keyin qayta ochiladi")
            await self.sleep(wait)
            if self.stopped:
                return
            self.restarts += 1
            problem = self._reopen()
            wait = min(wait * 2, WSL_RETRY_MAX_S)
            if problem:
                log('—', f"WSL'ni yoqiq tutuvchi jarayon ochilmadi ({problem}) — {wait} s dan keyin yana urinaman")

    def stop(self) -> None:
        self.stopped = True
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()


async def main():
    sys.stdout.reconfigure(encoding='utf-8')
    keeper = WslKeeper() if os.name == 'nt' else None
    wsl = keeper.start() if keeper else False
    if keeper and not wsl:
        log('—', "WSL topilmadi — Asterisk boshqa joyda bo'lsa, shunchaki ulanishni kutaman")
    watcher = asyncio.create_task(keeper.watch()) if wsl else None
    server = Server()
    # Qabul qilishdan oldin: yangi qo'ng'iroq bilan adashtirilmaydi (port hali yopiq — yangisi [yordam] ga o'zi boradi)
    if os.name != 'nt' or wsl:
        await rescue_orphans()
    srv = await asyncio.start_server(server.handle, HOST, PORT)
    log('—', f"telefon liniyasi tayyor: {HOST}:{PORT}, bir vaqtda {MAX_CALLS} tagacha qo'ng'iroq; "
             f"AI qabulxona: {'yoqiq' if server.reception else 'o‘chiq (VOICE_AGENT_KEY yo‘q)'}")
    # Panel ovozi (AI bosh ekran): egasi brauzerda Palantir bilan jonli gaplashadi
    web = await serve(WebVoice().handle, HOST, WEB_PORT, max_size=1 << 20)
    log('—', f"panel ovozi tayyor: ws://{HOST}:{WEB_PORT}")
    app = None
    if APP_KEY != '-':
        app = await asyncio.start_server(server.handle_app, '0.0.0.0', APP_PORT)
        log('—', f"telefon ilovasi kutilyapti: Wi-Fi, port {APP_PORT}")
    try:
        async with srv:
            await srv.serve_forever()
    finally:
        web.close()
        if app:
            app.close()
        if watcher:
            watcher.cancel()
        if keeper:
            keeper.stop()


if __name__ == '__main__':
    # --rescue: faqat AI'siz qolgan qo'ng'iroqlarni administratorga burib chiqadi (nazoratchi telefon xizmatini to'xtatgandan keyin —
    # scripts/supervise.mjs: aks holda o'sha paytdagi mijozlar jimlikda qoladi, Asterisk 20.6 uzilishni sezmaydi)
    asyncio.run(rescue_orphans() if '--rescue' in sys.argv else main())
