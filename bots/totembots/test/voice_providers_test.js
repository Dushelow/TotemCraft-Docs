// Проверка каждого голоса по отдельности (voice.js), без программы: фраза -> звук, длина в секундах или ошибка.
// Голоса, которые не скачаны или не установлены, - «нет» (это не поломка). Qwen не проверяется: ему нужен сайт.
// Запуск: node test/voice_providers_test.js [userData] - по умолчанию local/userdata (программа из исходников).
const path = require('path');
const root = path.join(__dirname, '..');
process.env.TOTEMBOTS_LOCAL = process.env.TOTEMBOTS_LOCAL || path.join(root, 'local');
const { Voice, PIPER_VOICES, SILERO_VOICES, EDGE_VOICES, RH_VOICES, CLOUD } = require('../app/voice');
const dir = process.argv[2] || path.join(root, 'local', 'userdata');
const cfg = { voice: {} };
const v = new Voice({ cfg: () => cfg, bridge: {}, dir, toPanel: () => {}, log: () => {} });
const TEXT = 'Привет! Это проверка голоса бота.';
const sec = (a) => (a.pcm.length / 2 / a.rate).toFixed(1) + ' с';
let bad = 0;
async function one(name, fn, missing) {
  if (missing) { console.log(`нет   ${name}: ${missing}`); return; }
  const t = Date.now();
  try { const a = await fn(); const ok = a.pcm.length / 2 / a.rate > 0.5; if (!ok) bad++; console.log(`${ok ? 'OK  ' : 'ПЛОХО'} ${name}: ${sec(a)}, за ${((Date.now() - t) / 1000).toFixed(1)} с`); }
  catch (e) { bad++; console.log(`ПЛОХО ${name}: ${e.message.slice(0, 160)}`); }
}
(async () => {
  const sil = v.sileroState();
  for (const k of Object.keys(SILERO_VOICES)) await one('Silero ' + k, () => v.silero(TEXT, k), sil.program && sil.voice ? '' : 'не установлен');
  const ed = v.edgeState().program ? '' : 'не установлен';
  for (const k of Object.keys(EDGE_VOICES)) await one('Edge ' + k, () => v.edge(TEXT, { edgeVoice: k }), ed);
  await one('Google', () => v.google(TEXT), ed);
  const pip = v.piperState();
  for (const k of Object.keys(PIPER_VOICES)) await one('Piper ' + k, () => v.piper(TEXT, k), !pip.program ? 'не скачан' : !require('fs').existsSync(v.voiceFile(k)) ? 'голос не скачан' : '');
  const list = await v.sapiVoices();
  for (const k of Object.keys(RH_VOICES)) { const x = v.rhFind(list, k); await one('RHVoice ' + k, () => v.sapi(TEXT, x.name), x ? '' : 'не установлен'); }
  for (const x of list) await one(`Windows «${x.name}» (${x.lang})`, () => v.sapi(TEXT, x.name), /^ru/i.test(x.lang) ? '' : 'не русский голос - русский текст не читает');
  for (const [k, c] of Object.entries(CLOUD || {})) await one(c.name, () => v.cloud(k, TEXT), (cfg.voice.keys || {})[k] || process.env['TB_KEY_' + k.toUpperCase()] ? '' : 'нет ключа');
  for (const p of [v.sp, v.ew && v.ew.p]) try { p && p.kill(); } catch {}
  console.log(bad ? `ПЛОХО: ${bad}` : 'всё OK');
  process.exit(bad ? 1 : 0);
})();
