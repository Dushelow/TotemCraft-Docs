// Стартовый экран (start.html): main.js присылает список сайтов с логотипами, выбор уходит обратно (start-preload.js).
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// короткая подсказка под названием - чем сайт отличается (факты, не реклама)
const TAG = { qwen: 'Alibaba', deepseek: 'DeepSeek', chatgpt: 'OpenAI', gemini: 'Google', grok: 'xAI', kimi: 'Moonshot', glm: 'Zhipu', mistral: 'Mistral AI', copilot: 'Microsoft', arena: 'разные модели', hugging: 'открытые модели', perplexity: 'с поиском', poe: 'разные модели', characterai: 'персонажи' };
window.start.onShow((d) => {
  $('grid').innerHTML = (d.sites || []).map((s) => `<button class="tile" data-site="${esc(s.id)}"><span class="lg">${s.icon ? `<img src="${esc(s.icon)}" alt="">` : esc(s.name[0])}</span><span class="nm">${esc(s.name)}<span class="tag">${esc(TAG[s.id] || '')}</span></span></button>`).join('');
});
$('grid').addEventListener('click', (e) => { const b = e.target.closest('[data-site]'); if (b) window.start.pick(b.dataset.site); });
$('keys').onclick = () => window.start.go('brains');
$('accs').onclick = () => window.start.go('accounts');
$('skip').onclick = () => window.start.skip();
