// Значки нейросетей внутрь программы (29.11, «не у всех сайтов есть логотипы»): раньше значок сайта скачивался с
// самого сайта только после его первого открытия, а у нейросетей только по ключу (Claude, Groq, OpenRouter) его не было
// вовсе. Перед сборкой установщика (npm run dist -> predist) значки сайтов кладутся в app/assets/logos/<id>.png|jpg (64x64,
// сервис значков Google по адресу сайта). В git папка не попадает (.gitignore): это знаки самих сервисов.
// Программа берёт свежий значок со страницы сайта, а пока его нет - отсюда. Запуск вручную: node scripts/bundle-logos.js
const fs = require('fs');
const path = require('path');

// id стартового списка (main.js START_LIST) -> адрес сайта
const DOMAINS = { qwen: 'chat.qwen.ai', deepseek: 'deepseek.com', chatgpt: 'chatgpt.com', gemini: 'gemini.google.com', grok: 'grok.com', claude: 'claude.ai',
  kimi: 'kimi.com', glm: 'z.ai', mistral: 'mistral.ai', copilot: 'copilot.microsoft.com', perplexity: 'perplexity.ai', groq: 'groq.com', openrouter: 'openrouter.ai',
  arena: 'lmarena.ai', hugging: 'huggingface.co', poe: 'poe.com', characterai: 'character.ai' };
const out = path.join(__dirname, '..', 'app', 'assets', 'logos');

(async () => {
  fs.mkdirSync(out, { recursive: true });
  let ok = 0, bad = [];
  for (const [id, dom] of Object.entries(DOMAINS)) {
    if (['.png', '.jpg'].some((x) => fs.existsSync(path.join(out, id + x)))) { ok++; continue; }
    try {
      const r = await fetch(`https://www.google.com/s2/favicons?domain=${dom}&sz=64`, { signal: AbortSignal.timeout(20000) });
      const buf = Buffer.from(await r.arrayBuffer());
      const ext = buf[0] === 0x89 ? '.png' : buf[0] === 0xff && buf[1] === 0xd8 ? '.jpg' : '';   // Kimi отдаётся в JPEG
      if (!r.ok || !ext || buf.length < 200) throw new Error('не картинка');
      fs.writeFileSync(path.join(out, id + ext), buf); ok++;
    } catch (e) { bad.push(`${id} (${e.message})`); }
  }
  console.log(`значки в программе: ${ok} из ${Object.keys(DOMAINS).length}` + (bad.length ? '; нет: ' + bad.join(', ') : ''));
})().catch((e) => { console.error('значки не собраны: ' + e.message); process.exit(1); });
