# Голос Edge TTS (нейросетевые голоса Microsoft через интернет, пакет edge-tts) и голос Google для ботов.
# Держится запущенным, как silero_tts.py. Вход (stdin): строки JSON {"text": "...", "voice": "ru-RU-DmitryNeural",
# "rate": "+0%", "pitch": "+0Hz"}; {"list": true} - список голосов (JSON в stderr не идёт: ответ тем же кадром).
# Выход (stdout): 4 байта длины (little-endian) + PCM 16 бит моно 24 кГц; для списка - JSON в utf-8; длина 0 - ошибка.
# Сервис отдаёт MP3, в PCM переводит miniaudio (без ffmpeg).
import asyncio
import json
import os
import struct
import sys

here = os.path.dirname(os.path.abspath(__file__))
base = os.environ.get('EDGE_DIR') or os.path.join(here, '..', 'local', 'edge')
sys.path.insert(0, os.path.join(base, 'py'))

import edge_tts  # noqa: E402
import miniaudio  # noqa: E402
import re  # noqa: E402
import urllib.parse  # noqa: E402
import urllib.request  # noqa: E402

out = sys.stdout.buffer


def google(req):
    # Голос Google Переводчика - тот, что читает донаты на Twitch. Бесплатно, без ключа; фраза - кусками до 200
    # символов (больше сервис не принимает), MP3 склеивается и переводится в PCM.
    text = str(req.get('text', '')).strip()[:900]
    if not text:
        raise ValueError('пустой текст')
    parts, cur = [], ''
    for w in re.split(r'(?<=[.!?,;:])\s+|\s+', text):
        if len(cur) + len(w) + 1 > 190 and cur:
            parts.append(cur); cur = w
        else:
            cur = (cur + ' ' + w).strip()
    if cur:
        parts.append(cur)
    pcm = b''
    for i, p in enumerate(parts):
        q = urllib.parse.urlencode({'ie': 'UTF-8', 'client': 'tw-ob', 'tl': req.get('lang') or 'ru', 'q': p, 'total': len(parts), 'idx': i, 'textlen': len(p)})
        r = urllib.request.Request('https://translate.google.com/translate_tts?' + q, headers={'User-Agent': 'Mozilla/5.0', 'Referer': 'https://translate.google.com/'})
        mp3 = urllib.request.urlopen(r, timeout=15).read()
        d = miniaudio.decode(mp3, output_format=miniaudio.SampleFormat.SIGNED16, nchannels=1, sample_rate=24000)
        pcm += d.samples.tobytes()
    return pcm


async def speak(req):
    text = str(req.get('text', '')).strip()[:900]
    if not text:
        raise ValueError('пустой текст')
    mp3 = b''
    com = edge_tts.Communicate(text, req.get('voice') or 'ru-RU-DmitryNeural', rate=req.get('rate') or '+0%', pitch=req.get('pitch') or '+0Hz')
    async for c in com.stream():
        if c['type'] == 'audio':
            mp3 += c['data']
    d = miniaudio.decode(mp3, output_format=miniaudio.SampleFormat.SIGNED16, nchannels=1, sample_rate=24000)
    return d.samples.tobytes()


async def main():
    sys.stderr.write('ready\n'); sys.stderr.flush()
    loop = asyncio.get_running_loop()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        try:
            req = json.loads(line)
            if req.get('google'):
                data = await loop.run_in_executor(None, google, req)
            elif req.get('list'):
                vs = await edge_tts.list_voices()
                data = json.dumps([{'id': v['ShortName'], 'gender': v['Gender'], 'locale': v['Locale']} for v in vs]).encode('utf-8')
            else:
                data = await speak(req)
            out.write(struct.pack('<I', len(data)) + data)
        except Exception as e:  # noqa: BLE001
            sys.stderr.write('edge: %s\n' % e); sys.stderr.flush()
            out.write(struct.pack('<I', 0))
        out.flush()


asyncio.run(main())
