// Несколько «мозгов» по очереди: Qwen через сайт и нейросети по бесплатному ключу (Gemini, Groq, OpenRouter -
// у всех один формат запросов, как у OpenAI). Лимит, капча, сбой - сразу следующий. Разговор хранит программа:
// новый мозг получает вводную и последние события, поэтому бот не «теряет память» при переключении.
// Для мозга (brain.js) это тот же bridge: ask(chatId, text, opt) -> { answer, chatId }.
const crypto = require('crypto');

// Готовые бесплатные варианты (модель можно поменять в настройках: названия у сервисов иногда меняются)
const PRESETS = {
  // Claude (Anthropic): официальный SDK; Haiku 5.5 - быстро и дёшево, Sonnet 5.5 - умнее (вписать моделью claude-sonnet-5-5)
  claude: { name: 'Claude', claude: true, model: 'claude-haiku-5-5', keyUrl: 'https://platform.claude.com/settings/keys' },
  gemini: { name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  // Grok (xAI, 29.11): платный ключ, бесплатных кредитов нет; grok-4.3 - самая дешёвая текстовая ($1,25 / $2,50 за 1 млн токенов)
  xai: { name: 'Grok', url: 'https://api.x.ai/v1/chat/completions', model: 'grok-4.3', keyUrl: 'https://console.x.ai/team/default/api-keys' },
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys' },
  // 28.11: deepseek-chat-v3-0324:free у OpenRouter больше нет; openrouter/free - их же выбор из бесплатных моделей
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', model: 'openrouter/free', keyUrl: 'https://openrouter.ai/keys' },
  deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  // 29.11 («не все ключи»): ключи тех нейросетей, что были только сайтом. Все - вызов как у OpenAI; список моделей
  // программа берёт у сервиса, когда ключ вставлен (адреса /models проверены: отвечают 401 без ключа)
  openai: { name: 'ChatGPT', url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-5-mini', keyUrl: 'https://platform.openai.com/api-keys' },
  mistral: { name: 'Mistral', url: 'https://api.mistral.ai/v1/chat/completions', model: 'mistral-small-latest', keyUrl: 'https://console.mistral.ai/api-keys' },
  dashscope: { name: 'Qwen', url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus', keyUrl: 'https://modelstudio.console.alibabacloud.com/' },
  moonshot: { name: 'Kimi', url: 'https://api.moonshot.ai/v1/chat/completions', model: 'moonshot-v1-8k', keyUrl: 'https://platform.moonshot.ai/console/api-keys' },
  zai: { name: 'Z.ai GLM', url: 'https://api.z.ai/api/paas/v4/chat/completions', model: 'glm-4.5-flash', keyUrl: 'https://z.ai/manage-apikey/apikey-list' },
};
const LIMITED = /\blimit\b|quota|\b429\b|exceeded|лимит|captcha|не робот/i;
// признаки того, что сам чат на сайте сломан или пропал (а не временный сбой) - тогда новый чат с пересказом
const BROKEN_CHAT = /not.?found|\b404\b|не найден|удал|deleted|too long|слишком длин|context|контекст|чат пропал|чат сломан/i;

class Router {
  constructor({ qwen, cfg, log, webs = {}, save = () => {} }) {
    this.save = save;
    this.qwen = qwen; this.cfg = cfg; this.log = log || (() => {}); this.webs = webs;   // webs: { deepseekweb: WebChat }
    this.chats = new Map();      // логический чат -> { warm, turns: [{q, a}], qwenId }
    this.rest = {};              // мозг -> до какого времени не трогать
    this.lastPick = null;
    this.onAttention = () => {};
  }

  // то, что brain/main берут у моста напрямую
  get resting() { return this.order().every((b) => this.isResting(b.id)); }
  get restUntil() { return Math.min(...this.order().map((b) => this.rest[b.id] || 0)); }
  get busy() { return this.qwen.busy; }
  get captcha() { return this.qwen.captcha; }
  transcribe(pcm) { return this.qwen.transcribe(pcm); }

  /** Мозги по порядку из настроек; Qwen-сайт - всегда есть, ключевые - только если ключ вставлен. */
  /**
   * Сайт с несколькими аккаунтами (accounts.js) - несколько мозгов: deepseekweb (аккаунт «Основной»),
   * deepseekweb~<аккаунт> (остальные). policy 'account' - при лимите следующий аккаунт этого сайта, потом следующий
   * сайт; 'site' - сначала все сайты своим основным аккаунтом, запасные аккаунты - в самом конце.
   */
  order(policy = '') {
    const c = this.cfg().brains || {};
    policy = policy || (this.limitPolicy ? this.limitPolicy() : 'account');
    const tail = [];
    const list = (c.order || ['deepseekweb', 'geminiweb', 'arenaweb', 'qwen', 'kimiweb', 'glmweb', 'mistralweb', 'grokweb', 'chatgptweb', 'geminiweb', 'copilotweb', 'gemini', 'groq', 'openrouter', 'deepseek']).flatMap((id) => {
      if (id === 'qwen') {
        if (c.qwen === false) return [];
        // Qwen несколькими аккаунтами: qwen (открытый аккаунт) и qwen~<аккаунт>; правило лимита - как у сайтов
        const accs = this.qwenAccounts ? this.qwenAccounts() : [{ id: 'main', label: '' }];
        const out = accs.map((a) => ({ id: a.id === 'main' ? 'qwen' : `qwen~${a.id}`, acc: a.id, name: 'Qwen (сайт)' + (accs.length > 1 ? ` · ${a.label}` : ''), qwen: this.qwenFor ? this.qwenFor(a.id) : this.qwen }));
        if (policy === 'site') { tail.push(...out.slice(1)); return out.slice(0, 1); }
        return out;
      }
      if (/web$/.test(id)) {
        const site = id.replace(/web$/, ''), accs = this.accountsFor ? this.accountsFor(site) : [{ id: 'main', label: '' }];
        const out = [];
        for (const a of accs) {
          const w = this.webFor ? this.webFor(site, a.id) : this.webs[id];
          if (w) out.push({ id: a.id === 'main' ? id : `${id}~${a.id}`, site, acc: a.id, name: w.site.name + (accs.length > 1 ? ` · ${a.label}` : ''), web: w });
        }
        if (policy === 'site') { tail.push(...out.slice(1)); return out.slice(0, 1); }
        return out;
      }
      const p = PRESETS[id], k = (c.keys || {})[id];
      return p && k ? [{ id, name: p.name, url: p.url, key: k, model: (c.models || {})[id] || p.model, claude: !!p.claude }] : [];
    });
    list.push(...tail);
    // выбран вручную (панель, «Мозг») - он первый, остальные запасные только если включено «запасные»
    if (c.pin) {
      // выбранный мозг - вперёд со всеми своими аккаунтами; «только он» - только его аккаунты
      const mine = list.filter((x) => x.id === c.pin || x.id.startsWith(c.pin + '~'));
      if (mine.length) { const rest = list.filter((x) => !mine.includes(x)); list.length = 0; list.push(...mine, ...(c.pinOnly && mine.some((x) => !this.isResting(x.id)) ? [] : rest)); }
    }   // выбранный упёрся в лимит - запасные всё равно (22.11: бот молчал час при живых DeepSeek и ChatGPT)
    return list.length ? list : [{ id: 'qwen', acc: 'main', name: 'Qwen (сайт)', qwen: this.qwen }];
  }

  isResting(id) {
    // мост аккаунта - по самому id (не через order(): order() сам спрашивает isResting - было бы по кругу)
    if (id === 'qwen' || String(id).startsWith('qwen~')) { const acc = id === 'qwen' ? 'main' : String(id).slice(5), q = (this.qwenFor && this.qwenFor(acc)) || this.qwen; if (q.resting || q.captcha) return true; }
    return (this.rest[id] || 0) > Date.now();
  }

  /** Настоящий чат Qwen для логического (для озвучки); пусто - последний ответ дал не Qwen. */
  qwenIdOf(chatId) { const ch = this.chats.get(chatId); return ch && this.lastBrain === 'qwen' ? ch.qwenId : (ch ? '' : chatId); }

  /** Вводная для чата, который пришёл с прошлого запуска (нужна ключевым мозгам при переключении). */
  ensureWarm(chatId, warm) { this.restore(chatId); (this.warms = this.warms || {})[chatId] = warm; const ch = this.chats.get(chatId); if (ch && !ch.warm) ch.warm = warm; }

  /**
   * Логический чат с прошлого запуска: чаты сайтов и последние реплики - из настроек. Раньше реплики жили только в
   * памяти программы: после перезапуска новый мозг (другой сайт) получал одну вводную, и бот «начинал жизнь с нуля»
   * (16.11: вчера поселились в домике, сегодня он о нём не вспомнил).
   */
  restore(chatId) {
    if (!chatId || !chatId.startsWith('L-') || this.chats.has(chatId)) return;
    const saved = (this.cfg().routerChats || {})[chatId];
    if (!saved) return;
    this.chats.set(chatId, { warm: '', turns: saved.turns || [], qwenId: saved.qwenId || '', qwenIds: saved.qwenIds || {}, webIds: saved.webIds || {}, resumed: true });
  }

  async ask(chatId, text, opt = {}) {
    // логический чат с прошлого запуска: чат Qwen (и сайтов) помнится в настройках - продолжаем там же
    if (chatId && chatId.startsWith('L-') && !this.chats.has(chatId)) {
      this.restore(chatId);
      if (!this.chats.has(chatId)) throw new Error('PARENT_NOT_FOUND: чат с прошлого запуска');
    }
    let id = chatId;
    if (!id) id = 'L-' + crypto.randomUUID();
    let ch = this.chats.get(id);
    if (!ch) {   // новый чат (или старый Qwen-чат с прошлого запуска - его история у Qwen)
      // вводная из ensureWarm: без неё сайт (DeepSeek) получал голое сообщение без команд и памяти (16.11)
      ch = { warm: chatId ? ((this.warms || {})[chatId] || '') : text, turns: [], qwenId: chatId && !chatId.startsWith('L-') ? chatId : '' };
      this.chats.set(id, ch);
    }
    let last;
    for (const b of this.order(opt.limitPolicy)) {
      if (this.isResting(b.id)) continue;
      // не частить: сайты режут за сообщения подряд («Messages too frequent», DeepSeek 23.11 - бот слал каждые 8 с);
      // между запросами к одному мозгу - не меньше 12 с для сайтов, 3 с для Qwen
      { const gap = b.qwen ? 3000 : 12000, w = (this.lastAskAt = this.lastAskAt || {})[b.id] || 0, need = w + gap - Date.now();
        if (need > 0) await new Promise((r) => setTimeout(r, need));
        this.lastAskAt[b.id] = Date.now(); }
      try {
        const answer = b.qwen ? await this.askQwen(b, ch, text, opt) : b.web ? await this.askWeb(b, ch, text) : b.claude ? await this.askClaude(b, ch, text) : await this.askApi(b, ch, text);
        if (!answer || !String(answer).trim()) throw new Error('пустой ответ');
        ch.turns.push({ q: text, a: answer }); ch.turns = ch.turns.slice(-24);
        // чаты сайтов и последние 12 реплик - в настройки: переживут перезапуск программы и смену мозга
        { const c = this.cfg(); c.routerChats = c.routerChats || {};
          c.routerChats[id] = { qwenId: ch.qwenId, qwenIds: ch.qwenIds || {}, webIds: ch.webIds || {}, at: Date.now(),
            turns: ch.turns.slice(-12).map((x) => ({ q: String(x.q).slice(0, 700), a: String(x.a).slice(0, 500) })) };
          const keys = Object.keys(c.routerChats); if (keys.length > 40) delete c.routerChats[keys[0]];
          this.save(); }
        if (this.lastBrain !== b.id) { this.lastBrain = b.id; this.onAttention('мозг сейчас: ' + b.name); }
        this.lastPick = { model: b.qwen ? (b.qwen.lastPick || {}).model || 'Qwen' : `${b.name} ${b.model}`, mode: b.qwen ? (b.qwen.lastPick || {}).mode || '' : 'api' };
        return { answer, chatId: id };
      } catch (e) {
        last = e;
        // Чат сайта бросать только когда он правда сломан (22.11: после любой ошибки - лимит, капча, вход, задержка -
        // открывался новый чат, и в Qwen и на сайтах копились десятки чатов бота). Qwen: PARENT_NOT_FOUND сразу,
        // «чат занят» (CHAT_IN_PROGRESS) - только второй раз подряд.
        if (b.qwen) {
          ch.qwenBusy = /CHAT_IN_PROGRESS/i.test(e.message) ? (ch.qwenBusy || 0) + 1 : 0;
          if (/PARENT_NOT_FOUND/i.test(e.message) || ch.qwenBusy >= 2) { this.setQid(ch, b, ''); ch.qwenBusy = 0; }
        }
        // отдых: настоящий лимит - 10 мин; нужен вход - 30 мин (вход в панели снимает отдых сразу, main.js; 05.12 у друга
        // DeepSeek без входа каждые 3 мин отнимал по 17 с у ответа хозяину); обычный сбой - 20 с
        if (!b.qwen) this.rest[b.id] = Date.now() + (/слишком частые/.test(e.message) ? 60000 : LIMITED.test(e.message) ? 10 * 60000 : /нужен вход/.test(e.message) ? 30 * 60000 : /нет поля/.test(e.message) ? 3 * 60000 : 20000);
        if (b.web && /вход|не робот|нет поля/.test(e.message)) this.onAttention(e.message);
        if (b.web && ch.webIds && BROKEN_CHAT.test(e.message)) delete ch.webIds[b.id];
        this.log(`мозг ${b.name}: ${e.message.slice(0, 120)} - пробую следующий`);
      }
    }
    const why = this.order().map((b) => `${b.name}: ${b.qwen ? (b.qwen.captcha ? 'проверка «не робот»' : b.qwen.resting ? 'лимит на всех моделях' : 'сбой') : this.isResting(b.id) ? 'отдыхает после ошибки' : 'сбой'}`).join('; ');
    if (this.order().every((b) => this.isResting(b.id))) throw new Error('лимит Qwen на всех моделях / мозги недоступны - ' + why + (last ? ' (' + last.message.slice(0, 80) + ')' : ''));
    throw last || new Error('нет доступных мозгов');
  }

  /** Чат Qwen этого аккаунта: у основного - ch.qwenId (как раньше), у остальных - ch.qwenIds[мозг]. */
  qid(ch, b) { return b.acc && b.acc !== 'main' ? (ch.qwenIds || {})[b.id] || '' : ch.qwenId; }
  setQid(ch, b, v) { if (b.acc && b.acc !== 'main') (ch.qwenIds = ch.qwenIds || {})[b.id] = v; else ch.qwenId = v; }

  /** Qwen-сайт: свой чат; если его нет (переключились с другого мозга) - новый чат с вводной и последними событиями. */
  async askQwen(b, ch, text, opt) {
    const q = b.qwen || this.qwen;
    // новый чат без вводной - мозг не знал, что управляет телом, и писал планы как ассистент (19.11)
    if (!this.qid(ch, b) && !ch.warm) ch.warm = Object.values(this.warms || {}).pop() || '';
    // сменился аккаунт Qwen в этом окне (вышли и вошли другим) - старые чаты окна не наши: начать заново с вводной
    try { const acc = q.accountId ? await q.accountId() : '', seen = (this.qwenAccSeen = this.qwenAccSeen || {});
      if (acc && seen[b.id] && acc !== seen[b.id]) { for (const c of this.chats.values()) this.setQid(c, b, ''); this.log(`${b.name}: другой аккаунт - чаты начинаются заново, с вводной`); }
      if (acc) seen[b.id] = acc; } catch {}
    const build = () => (!this.qid(ch, b) && ch.turns.length ? this.recap(ch) + '\n\n' + text : !this.qid(ch, b) && ch.warm && ch.warm !== text ? ch.warm + '\n\n' + text : text);
    let r;
    try { r = await q.ask(this.qid(ch, b), build(), opt); }
    catch (e) {
      if (!/CHAT_GONE/.test(e.message) || !this.qid(ch, b)) throw e;
      this.setQid(ch, b, '');   // чата нет на этом аккаунте - новый, с вводной и кратким пересказом
      r = await q.ask('', build(), opt);
    }
    this.setQid(ch, b, r.chatId || this.qid(ch, b));
    return r.answer;
  }

  /** Сайт без ключа: свой чат; нет его - новый с вводной и последними событиями. */
  async askWeb(b, ch, text) {
    ch.webIds = ch.webIds || {};
    let send = text;
    if (!ch.webIds[b.id] && !ch.warm) ch.warm = Object.values(this.warms || {}).pop() || '';
    if (!ch.webIds[b.id]) send = ch.turns.length ? this.recap(ch) + '\n\n' + text : (ch.warm && ch.warm !== text ? ch.warm + '\n\n' + text : text);
    const old = ch.webIds[b.id] || '';
    let r = await b.web.ask(old, send);
    ch.webIds[b.id] = r.chatId || ch.webIds[b.id];
    // просили продолжить старый чат, а сайт открыл новый (чат удалён, другой аккаунт): он ничего не знает - вводная
    if (old && r.chatId && r.chatId !== old) {
      if (!ch.warm) ch.warm = Object.values(this.warms || {}).pop() || '';
      const intro = ch.turns.length ? this.recap(ch) : ch.warm;
      if (intro) { this.log(`${b.name}: старого чата нет, открылся новый - отправляю вводную`); r = await b.web.ask(r.chatId, intro + '\n\n' + text); }
    }
    return r.answer;
  }

  recap(ch) {
    const t = ch.turns.slice(-8).map((x) => `[было] ${String(x.q).slice(0, 400)}\n[ты ответил] ${String(x.a).slice(0, 300)}`).join('\n');
    return `${ch.warm}\n\n(продолжение твоей жизни: разговор шёл в другом чате или до перезапуска программы; последние события:)\n${t}`;
  }

  /**
   * Claude через официальный SDK Anthropic. Вводная - system (кэшируется: одна и та же каждый раз), история - по
   * очереди. Мозгу бота нужны короткие быстрые ответы: effort low, max_tokens 1500.
   */
  async askClaude(b, ch, text) {
    const Anthropic = require('@anthropic-ai/sdk').default;
    if (!this.claudeClient || this.claudeKey !== b.key) { this.claudeClient = new Anthropic({ apiKey: b.key, timeout: 60000, maxRetries: 1 }); this.claudeKey = b.key; }
    const messages = [];
    for (const x of ch.turns.slice(-16)) { messages.push({ role: 'user', content: String(x.q) }); messages.push({ role: 'assistant', content: String(x.a) }); }
    messages.push({ role: 'user', content: text !== ch.warm ? text : 'Начинаем. Ответь: ок' });
    try {
      const r = await this.claudeClient.messages.create({
        model: b.model, max_tokens: 1500,
        system: ch.warm ? [{ type: 'text', text: ch.warm, cache_control: { type: 'ephemeral' } }] : undefined,
        output_config: { effort: 'low' },
        messages,
      });
      if (r.stop_reason === 'refusal') throw new Error('Claude отказался ответить' + (r.stop_details && r.stop_details.category ? ` (${r.stop_details.category})` : ''));
      return r.content.filter((x) => x.type === 'text').map((x) => x.text).join(' ');
    } catch (e) {
      const A = require('@anthropic-ai/sdk').default;
      if (e instanceof A.AuthenticationError) throw new Error('Claude: ключ не подходит (нужен вход - вставьте ключ заново)');
      if (e instanceof A.RateLimitError) throw new Error('Claude: лимит (429)');
      if (e instanceof A.APIError) throw new Error(`Claude: ошибка ${e.status} ${String(e.message).slice(0, 120)}`);
      throw e;
    }
  }

  /** Ключевой мозг (формат OpenAI): вводная - system, история - по очереди, ответ - текст. */
  async askApi(b, ch, text) {
    const messages = [];
    if (ch.warm) messages.push({ role: 'system', content: ch.warm });
    for (const x of ch.turns.slice(-16)) { messages.push({ role: 'user', content: String(x.q) }); messages.push({ role: 'assistant', content: String(x.a) }); }
    if (text !== ch.warm) messages.push({ role: 'user', content: text });
    else messages.push({ role: 'user', content: 'Начинаем. Ответь: ок' });
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 40000);
    try {
      const res = await fetch(b.url, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + b.key, 'X-Title': 'TotemBots' },
        body: JSON.stringify({ model: b.model, messages, temperature: 0.8, max_tokens: 600 }),
      });
      const body = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 160)}`);
      const j = JSON.parse(body);
      return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    } catch (e) { if (e.name === 'AbortError') throw new Error('timeout 40 с'); throw e; } finally { clearTimeout(timer); }
  }
}

module.exports = { Router, PRESETS };
