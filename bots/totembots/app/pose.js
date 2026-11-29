// Поза тела (29.11, владелец: «пусть он знает, когда он спит, и если надо - выйдет с кровати»; akirei лежал в кровати и
// писал «я уже стою, не сплю»). Одно место, где тело знает, в каком оно положении: спит, сидит, едет (за рулём или
// пассажиром), держит открытым сундук или окно, плывёт, висит на лестнице, ест. Отсюда:
//   - poseText()   - первой строкой в [я] для нейросети (и через неё - в чат: мозг не скажет «стою», лёжа);
//   - poseReady(a) - перед каждым делом в run(): несовместимое с делом тело снимает само - встать с кровати или
//                    сиденья, закрыть сундук, слезть с лодки/лошади (или плыть вместо «идти», если за рулём).
// Раньше это было тремя кусками в run() (сиденье, лодка) и нигде - для кровати и открытого сундука.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RIDE = /boat|raft|horse|donkey|mule|camel|pig|strider|llama|minecart|ghast/;
// дела, которые делаются в любом положении (не двигают тело)
const STILL = /^(sit|dismount|drive|mount|quiet|combat|followDist|signs|where|errand|errandStop|errandGo|eat|equip|cmd|say|remember\w*|forget\w*|forbidArea|allowArea|zone|lesson|plan|craftable|look|wait|hold)$/;
// во сне - и этого нельзя: смотреть, есть, надевать (в кровати - только думать и запоминать)
const SLEEP_OK = /^(sleep|remember\w*|forget\w*|quiet|where|signs|lesson|plan|forbidArea|allowArea|zone|wait)$/;
// дела с открытым сундуком
const WINDOW_OK = /^(take|put|stash|undoPut|look|remember\w*|wait)$/;
// дела, для которых сидеть в транспорте мешает
const WALK = /^(goto|come|goto_place|wander|gather|mine|harvest|take|put|use|trades|trade)$/;

class Pose {
  /** Положение тела сейчас. */
  bodyPose() {
    const b = this.bot, v = b && b.vehicle;
    if (!b || !b.entity) return { kind: 'нет' };
    const feet = b.blockAt(b.entity.position);
    const ride = v && RIDE.test(v.name || '');
    const drv = ride && (v.passengers || [])[0];
    return {
      sleeping: !!b.isSleeping,
      seat: !!v && !ride,                      // GSit: ступенька, полублок, земля
      ride: ride ? v.name : '', driver: ride ? (!drv || drv === b.entity) : false, driverName: drv && drv !== b.entity ? (drv.username || drv.name) : '',
      window: b.currentWindow ? String(b.currentWindow.title || b.currentWindow.type || 'окно').replace(/[{}"]/g, '').slice(0, 30) : '',
      swim: !!(feet && /water/.test(feet.name)),
      climb: !!(feet && /^(ladder|vine|scaffolding)$/.test(feet.name)),
      eating: !!(this._eating && Date.now() - this._eating < 3500),
    };
  }

  /** Для нейросети: поза словами, первым делом (пусто - стоит или идёт). */
  poseText() {
    const P = this.bodyPose(), out = [];
    if (P.sleeping) out.push('ЛЕЖИШЬ В КРОВАТИ, спишь (встать - !stand или любое дело; во сне вслух не говоришь, хозяину ответишь, встав)');
    if (P.seat) out.push('СИДИШЬ на ступеньке/полублоке (чтобы идти - встать: !stand; тело встанет само перед делом)');
    if (P.ride) out.push(P.driver ? `СИДИШЬ в ${P.ride}: ЗА РУЛЁМ (!drive(x, z) - плыть/ехать); пешком - !dismount` : `СИДИШЬ в ${P.ride}: ПАССАЖИР, рулит ${P.driverName} (править не можешь); слезть - !dismount`);
    if (P.window) out.push(`открыт ${P.window} (закроется сам перед другим делом)`);
    if (P.climb) out.push('висишь на лестнице');
    else if (P.swim) out.push('в воде');
    if (P.eating) out.push('ешь');
    return out.join('; ');
  }

  /** Перед делом: снять несовместимое положение. Возвращает дело (лодка за рулём: «иди» -> «плыви»). */
  async poseReady(a) {
    const b = this.bot, P = this.bodyPose();
    if (P.sleeping && !SLEEP_OK.test(a.act)) { await this.standUp(); await sleep(300); }
    if (P.window && !WINDOW_OK.test(a.act)) { try { b.closeWindow(b.currentWindow); } catch {} await sleep(150); }
    if (P.seat && !STILL.test(a.act) && a.act !== 'stand') { await this.standUp(); await sleep(300); }
    if (P.ride && WALK.test(a.act)) {
      if (/boat|raft/.test(P.ride) && a.act === 'goto' && a.x !== undefined) {
        if (!P.driver) throw new Error(`я в лодке пассажиром, рулит ${P.driverName}`);
        this.log('в лодке за рулём: идти -> плыть');
        return { act: 'drive', x: a.x, z: a.z };
      }
      if (a.act !== 'come') { try { await this.dismount(); } catch {} await sleep(400); }
    }
    return a;
  }
}

module.exports = { Pose };
