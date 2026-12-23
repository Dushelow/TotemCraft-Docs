// Команда: боты одного приложения знают друг о друге (все тела - в одном процессе) и не мешают друг другу.
// 20.12, владелец: «за работу в команде»: двое шли за хозяином в одну точку и рубили одно дерево.
// Правила, а не режимы: место в строю - по списку имён; блок, моб, вещь на земле, за которую взялся один, другой не берёт;
// одну и ту же просьбу («добудьте 16 дерева») двое делят, а дело, которое вдвоём не делают (разбор сундуков), второй не начинает.
const bots = new Set();
const claims = new Map();   // что занято -> { who, until }
const pools = new Map();    // общая просьба -> { at, got: Map(бот -> сколько), live: Set(боты) }
const SOLO = /^(sortChests|buildConfirm|portalFix|portalBuild|portalBreak|takeBoat|takeFrame|breed|brew|trades)$/;   // вдвоём только мешают

const dim = (tb) => String(tb.bot && tb.bot.game && tb.bot.game.dimension || '');
const name = (tb) => String(tb.opts && tb.opts.name || '');
const online = (tb) => !!(tb.bot && tb.bot.entity && tb.status === 'online');

class Team {
  teamJoin() { bots.add(this); }
  teamLeave() { bots.delete(this); for (const [k, c] of claims) if (c.who === this) claims.delete(k); }

  /** Свои боты на этом же сервере и в этом же мире (без себя). */
  mates() {
    const o = this.opts || {};
    return [...bots].filter((t) => t !== this && online(t) && dim(t) === dim(this) && t.opts.host === o.host && +t.opts.port === +o.port);
  }

  /** Место в строю за этим хозяином: 0 - первый. Порядок по имени, чтобы все считали одинаково; ушёл один - остальные подтянулись. */
  formationRank() {
    if (!this.followName) return 0;
    const me = name(this);
    return this.mates().filter((t) => t.mode === 'follow' && t.followName === this.followName && name(t) < me).length;
  }
  /** Сколько своих идёт за тем же хозяином, вместе с этим ботом. */
  formationSize() { return 1 + this.mates().filter((t) => t.mode === 'follow' && t.followName && t.followName === this.followName).length; }

  claimKey(x) { return `${dim(this)}|${this.opts && this.opts.host}:${this.opts && this.opts.port}|${x && x.x !== undefined ? `${x.x},${x.y},${x.z}` : x}`; }
  /** Взяться за блок (точка) или существо (id): вернёт false, если за него уже взялся другой бот. */
  claimThing(x, ms = 30000) {
    const k = this.claimKey(x), c = claims.get(k), now = Date.now();
    if (c && c.who !== this && c.until > now && online(c.who)) return false;
    if (claims.size > 500) for (const [q, v] of claims) if (v.until <= now) claims.delete(q);
    claims.set(k, { who: this, until: now + ms });
    return true;
  }
  freeThing(x) { const k = this.claimKey(x), c = claims.get(k); if (c && c.who === this) claims.delete(k); }
  takenThing(x) { const c = claims.get(this.claimKey(x)); return !!(c && c.who !== this && c.until > Date.now() && online(c.who)); }

  /**
   * Общая просьба: двое получили одно и то же дело в одно время (до 20 с) - считать добытое вместе. Возвращает
   * { add(n) - столько теперь у меня, left(мне) - сколько ещё нужно всем, end() }.
   */
  sharedJob(key, want) {
    const k = this.claimKey('job:' + key), now = Date.now();
    let P = pools.get(k);
    if (!P || !P.live.size || now - P.at > 20000) { P = { at: now, got: new Map(), live: new Set() }; pools.set(k, P); }
    P.live.add(this);
    // Счёт по факту на этот миг: у каждого в руках + лежит на земле + ломается сейчас. Раньше каждый сообщал своё число в начале
    // своего круга: сосед подобрал чужое, а в счёте этого ещё нет - и копали лишнее (стенд 23.12: 16 из 12)
    P.now = P.now || new Map();
    const num = (f) => { try { return Math.max(0, f()) || 0; } catch { return 0; } };
    const sum = () => { for (const [t, w] of P.now) if (P.live.has(t)) P.got.set(t, num(w.gain)); return [...P.got.values()].reduce((s, n) => s + n, 0); };
    const flying = () => [...P.now].filter(([t]) => P.live.has(t)).reduce((s, [, w]) => ({ dig: s.dig + (w.dig ? 1 : 0), ground: Math.max(s.ground, w.lost ? 0 : num(w.ground)) }), { dig: 0, ground: 0 });
    return {
      watch: (gain, ground) => P.now.set(this, { gain, ground, dig: false, lost: false }),
      digging: (on) => { const w = P.now.get(this); if (w) w.dig = on; },
      lost: () => { for (const w of P.now.values()) w.lost = true; },   // лежит, но не достать - больше не считать
      add: (n) => { P.got.set(this, n); }, left: () => want - sum(), soon: () => { const f = flying(); return want - sum() - f.dig - f.ground; },
      mates: () => P.got.size > 1 || P.live.size > 1, total: sum,
      end: () => { sum(); P.live.delete(this); if (!P.live.size) pools.delete(k); },
    };
  }

  /** Дело, которое вдвоём не делают, уже делает другой бот: вернёт его имя. */
  soloBusy(acts) {
    const one = acts.filter((a) => SOLO.test(a.act)); if (!one.length) return '';
    const m = this.mates().find((t) => t.mode === 'task' && (t.runActs || []).some((s) => one.some((a) => { try { return JSON.parse(s).some(([k, v]) => k === 'act' && v === a.act); } catch { return false; } })));
    return m ? name(m) : '';
  }
}

module.exports = { Team };
