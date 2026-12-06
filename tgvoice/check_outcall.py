"""AI chiquvchi qo'ng'iroq va suhbat yozuvi — tekshiruv (Asterisk'siz, Gemini'siz, Palantir'siz):
4-rejim (extensions.conf, [chiquvchi]) to'g'ri o'qiladi — «raqam» o'rnida topshiriq kodi; chiquvchi qo'ng'iroqda OutDesk ishlaydi,
egasinikida yozuv yo'q; yozuv stereo WAV (chapda suhbatdosh, o'ngda AI) va AI ovozi suhbatdosh bilan bir vaqtga to'g'rilanadi;
OutDesk topshiriqni Palantir'dan oladi, maqsad va «yozib olinadi» ko'rsatmada; natija saqlanmasa ham hisobot ketadi;
mijoz qo'ng'irog'i hisoboti qo'ng'iroq id'sini qaytaradi va yozuv shunga yuklanadi. Palantir o'rnida — httpx.MockTransport.
Ishga tushirish (tgvoice papkasidan):  .venv\\Scripts\\python.exe check_outcall.py"""
import asyncio
import io
import json
import os
import sys
import wave
from datetime import datetime

os.environ.setdefault('VOICE_AGENT_KEY', 'sinov')
os.environ.setdefault('PALANTIR_URL', 'http://127.0.0.1:9')
os.environ.setdefault('SIP_WSL_DISTRO', 'Palantir')
sys.stdout.reconfigure(encoding='utf-8')

import httpx  # noqa: E402

from call_live import UZ_TZ  # noqa: E402
import outcall  # noqa: E402
from outcall import OutDesk  # noqa: E402
from reception import Desk  # noqa: E402
from sip_live import CUSTOMER, OUTCALL, OWNER, OUTCALL_LIMIT_S, PhoneBridge, parse_call_id, stereo_wav  # noqa: E402

results: list[bool] = []


def ok(name: str, cond: bool, detail: str = ''):
    results.append(cond)
    print(f"  {'✓' if cond else '✗'} {name}" + (f' — {detail}' if detail and not cond else ''))


class Writer:
    def write(self, b: bytes):
        pass

    async def drain(self):
        pass

    def close(self):
        pass


def call_id(mode: str, number: str) -> bytes:
    """extensions.conf [ai] dagi kabi: rejim + uzunlik (2) + raqam (13, oldi nol bilan) + tasodifiy"""
    digits = f"{mode}{len(number):02d}{number.rjust(13, '0')}{'1234567812345678'}"
    return bytes.fromhex(digits)


class Palantir:
    """Ovozli agent darvozasi o'rnida: so'rovlarni eslab qoladi"""
    def __init__(self):
        self.seen: list[tuple[str, str, bytes]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append((request.method, request.url.path, request.content))
        path = request.url.path
        if path == '/api/voice/outcall/1234567890':
            return httpx.Response(200, json={'phone': '+998901234567', 'name': 'Sardor', 'goal': 'Ertangi qabulni tasdiqlat', 'who': 'Smile klinika'})
        if path.startswith('/api/voice/outcall/') and path.endswith('/result'):
            return httpx.Response(200, json={'call': {'id': 'q1'}})
        if path == '/api/voice/calls':
            return httpx.Response(200, json={'call': {'id': 'm1'}})
        if path.startswith('/api/voice/calls/') and path.endswith('/audio'):
            return httpx.Response(200, json={'ok': True})
        return httpx.Response(404, json={'error': 'yoq'})


def mocked(desk, fake: Palantir):
    desk.gateway.http = httpx.AsyncClient(base_url='http://palantir', transport=httpx.MockTransport(fake))


async def main():
    print('\n# Rejim')
    mode, code = parse_call_id(call_id(OUTCALL, '1234567890'))
    ok("4-rejim: «raqam» o'rnida topshiriq kodi", mode == OUTCALL and code == '1234567890', f'{mode} {code}')
    out = PhoneBridge(Writer(), OUTCALL, '1234567890', '', 1)
    ok('chiquvchi qo\'ng\'iroqda OutDesk, o\'z vaqt chegarasi', isinstance(out.desk, OutDesk) and out.call_limit_s == OUTCALL_LIMIT_S)
    ok('chiquvchi qo\'ng\'iroq jurnalda «chiquvchi»', 'chiquvchi' in out.tag)
    customer = PhoneBridge(Writer(), CUSTOMER, '998901112233', '', 2)
    ok('mijoz qo\'ng\'irog\'ida — oddiy Desk', isinstance(customer.desk, Desk))
    owner = PhoneBridge(Writer(), OWNER, '100', 'kalit', 3)
    owner.on_audio(b'\1\0' * 160)
    ok('egasining qo\'ng\'irog\'i yozib olinmaydi', owner.recording() is None)

    print('\n# Yozuv')
    left, right = b'\1\0' * 4, b'\2\0' * 2
    with wave.open(io.BytesIO(stereo_wav(left, right))) as w:
        frames = w.readframes(w.getnframes())
        ok('stereo WAV, 8 kHz, 16-bit', (w.getnchannels(), w.getframerate(), w.getsampwidth()) == (2, 8000, 2))
    samples = [int.from_bytes(frames[i:i + 2], 'little', signed=True) for i in range(0, len(frames), 2)]
    ok('chapda suhbatdosh, o\'ngda AI, qisqasi jimlik bilan to\'ldiriladi', samples == [1, 2, 1, 2, 1, 0, 1, 0], str(samples))
    rec = PhoneBridge(Writer(), CUSTOMER, '998901112233', '', 4)
    rec.on_audio(b'\5\0' * 320)            # AI ulanguncha suhbatdosh 40 ms gapirdi
    rec.record_said(b'\7\0' * 160)
    ok('AI ovozi suhbatdosh bilan bir vaqtga to\'g\'rilanadi', bytes(rec.said[:640]) == bytes(640) and rec.said[640:642] == b'\7\0')
    with wave.open(io.BytesIO(rec.recording())) as w:
        ok('yozuv uzunligi — uzunroq ovozniki', w.getnframes() == 480, str(w.getnframes()))

    print('\n# Chiquvchi qo\'ng\'iroq (OutDesk)')
    fake = Palantir()
    desk = OutDesk('1234567890')
    mocked(desk, fake)
    system, tools = await desk.prompt()
    ok('topshiriq Palantir\'dan: maqsad, ism, kimning yordamchisi', 'Ertangi qabulni tasdiqlat' in system and 'Sardor' in system and 'Smile klinika' in system)
    ok('«suhbat yozib olinadi» — ko\'rsatmada', 'yozib olinadi' in system)
    ok('pul va karta haqida va\'da yo\'q — ko\'rsatmada', 'karta raqami' in system)
    names = [f.name for t in tools for f in t.function_declarations]
    ok('asboblar: save_result va end_call', names == ['save_result', 'end_call'], str(names))
    ok('bo\'sh natija saqlanmaydi', 'error' in await desk.tool('save_result', {'summary': ' ', 'success': True}))
    ok('natija saqlanadi', (await desk.tool('save_result', {'summary': 'Ertaga 10:00 da keladi', 'success': True})).get('ok') is True)
    got = await desk.report(datetime.now(UZ_TZ), 42, [{'who': 'AI', 'text': 'Assalomu alaykum'}, {'who': 'Siz', 'text': 'Va alaykum'}, {'who': 'Amal', 'text': 'Natija'}])
    sent = json.loads(fake.seen[-1][2])
    ok('natija Palantir\'ga, qo\'ng\'iroq id\'si qaytadi', got == 'q1' and sent['success'] is True and sent['durationSec'] == 42)
    ok('natija yetgani belgilanadi (qayta yuborilmaydi)', desk.reported is True)
    ok('suhbat matni: kim gapirgani, «Amal» qatorlarisiz', sent['transcript'] == [{'who': 'ai', 'text': 'Assalomu alaykum'}, {'who': 'caller', 'text': 'Va alaykum'}])
    blank = OutDesk('1234567890')
    mocked(blank, fake)
    await blank.prompt()
    await blank.report(datetime.now(UZ_TZ), 0, [])
    sent = json.loads(fake.seen[-1][2])
    ok('natija saqlanmasa ham hisobot ketadi (muvaffaqiyatsiz deb)', sent['success'] is False and 'saqlamadi' in sent['summary'])
    stale = OutDesk('999')
    mocked(stale, fake)
    try:
        await stale.prompt()
        ok('eski yoki begona kod — xato (qo\'ng\'iroq uziladi)', False)
    except httpx.HTTPStatusError:
        ok('eski yoki begona kod — xato (qo\'ng\'iroq uziladi)', True)

    fresh = OutDesk('1234567890')
    ok('natija hali yetmagan topshiriq — belgisiz (Server.handle o\'zi yuboradi)', fresh.reported is False)
    busy_fake = Palantir()

    class MockGateway(outcall.Gateway):
        def __init__(self):
            super().__init__()
            self.http = httpx.AsyncClient(base_url='http://palantir', transport=httpx.MockTransport(busy_fake))
    real_gateway, outcall.Gateway = outcall.Gateway, MockGateway
    try:
        await outcall.outcall_busy('1234567890')
    finally:
        outcall.Gateway = real_gateway
    ok('AI band — Palantir\'ga «busy» (egasiga «ko\'tarmadi» emas)', [(m, p) for m, p, _ in busy_fake.seen] == [('POST', '/api/voice/outcall/1234567890/busy')])

    print('\n# Mijoz qo\'ng\'irog\'i yozuvi')
    fake = Palantir()
    bridge = PhoneBridge(Writer(), CUSTOMER, '998901112233', '', 5)
    mocked(bridge.desk, fake)
    bridge.started = datetime.now(UZ_TZ)
    bridge.on_audio(b'\3\0' * 160)
    bridge.record_said(b'\4\0' * 160)
    await bridge.archive()
    paths = [(m, p) for m, p, _ in fake.seen]
    ok('hisobotdan keyin yozuv shu qo\'ng\'iroqqa yuklanadi', paths == [('POST', '/api/voice/calls'), ('POST', '/api/voice/calls/m1/audio')], str(paths))
    ok('yuklangan fayl — WAV', fake.seen[-1][2][:4] == b'RIFF')
    await bridge.desk.gateway.close()

    print(f"\n{'✓ Hammasi o‘tdi' if all(results) else f'✗ {results.count(False)} ta tekshiruv o‘tmadi'}")
    sys.exit(0 if all(results) else 1)


asyncio.run(main())
