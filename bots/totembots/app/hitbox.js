// Рост тела по позе, как у игрока (08.12, склад-секретка 242 -576: щель под ступенькой в 1 блок над водой, игрок
// проходит её «плывя лёжа» со спринтом). mineflayer и prismarine-physics считают тело всегда 1,8 в высоту - бот
// упирался в ступеньку и прищемлялся поршнем. Правила игры (Player.updatePlayerPose, 1.21-26.x):
//   - плывёт (спринт в воде, начать - с глазами под водой; держится, пока спринт и вода) - 0,6;
//   - присел (shift) - 1,5;
//   - иначе стоит - 1,8; но если в желаемую позу не влезает - присел (1,5), не влезает и так - ползёт (0,6).
// Сервер считает позу сам по тем же правилам (спринт мы ему шлём), клиент обязан совпадать, иначе тело упрётся там,
// где сервер пропустил бы. Здесь же присед в воде - нырять вниз, как игрок.
const AABB = require('prismarine-physics/lib/aabb');
const { Vec3 } = require('vec3');

const H = { stand: 1.8, crouch: 1.5, swim: 0.6 };
const EYE = { stand: 1.62, crouch: 1.27, swim: 0.4 };

// prismarine-physics ищет воду в коробке тела, сжатой на 0,401 сверху и снизу: при росте 0,6 коробка выворачивается
// наизнанку, и вода «пропадает». Вывернутую коробку сжимаем только до середины - вода у пояса видна, как в игре.
if (!AABB.prototype._tbContract) {
  AABB.prototype._tbContract = AABB.prototype.contract;
  AABB.prototype.contract = function (x, y, z) {
    const h = this.maxY - this.minY;
    return this._tbContract(x, h > 2 * y ? y : Math.max(0, h / 2 - 0.001), z);
  };
}

const WATER = /^(water|bubble_column)$/;
function wet(b) { return !!b && (WATER.test(b.name) || (b.getProperties && b.getProperties().waterlogged === true)); }

/** Тело с ростом h в точке pos ни во что не упирается. */
function fits(bot, pos, h) {
  // ширина игрока 0,3, как считает сервер, а не наша 0,3005 (bot.js): у края ступеньки бот на волосок «не влезал стоя»,
  // ложился ползком, а сервер считал его стоящим и возвращал назад - прищемило в люке (серия 08.12)
  const w = 0.3, e = 1e-7;
  const x0 = pos.x - w + e, x1 = pos.x + w - e, y0 = pos.y + e, y1 = pos.y + h - e, z0 = pos.z - w + e, z1 = pos.z + w - e;
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) {
    for (let y = Math.floor(y0) - 1; y <= Math.floor(y1); y++) {   // -1: забор и стена выше 1 блока
      for (let z = Math.floor(z0); z <= Math.floor(z1); z++) {
        const b = bot.blockAt(new Vec3(x, y, z));
        if (!b) continue;
        for (const s of b.shapes || []) {
          if (x + s[0] < x1 && x + s[3] > x0 && y + s[1] < y1 && y + s[4] > y0 && z + s[2] < z1 && z + s[5] > z0) return false;
        }
      }
    }
  }
  return true;
}

/** Поставить слежение за позой на тело. Возвращает функцию «поза сейчас». */
function install(bot) {
  let swimming = false, pose = 'stand';
  const eyeWet = (p, k) => { const y = p.y + EYE[k]; const b = bot.blockAt(new Vec3(p.x, y, p.z)); return wet(b); };
  bot.on('physicsTick', () => {
    const en = bot.entity;
    if (!en || !en.position) return;
    const p = en.position, c = bot.controlState;
    const ride = !!bot.vehicle;
    swimming = !ride && !!c.sprint && !!en.isInWater && (swimming || eyeWet(p, pose));
    const want = swimming ? 'swim' : (c.sneak ? 'crouch' : 'stand');
    let next = want;
    if (!ride && !fits(bot, p, H[want])) next = fits(bot, p, H.crouch) ? 'crouch' : 'swim';
    if (ride) next = 'stand';
    if (next !== pose) { pose = next; bot.emit('tbPose', pose); }
    bot.physics.playerHeight = H[pose];
    en.height = H[pose];
    // присед в воде - вниз, как у игрока (LocalPlayer.goDownInWater: -0,04 за такт); своя физика mineflayer этого не
    // знает, и нырнуть в щель под водой бот не мог (склад-секретка, 08.12)
    if (c.sneak && en.isInWater && !ride) en.velocity.y -= 0.04;
  });
  return () => pose;
}

module.exports = { install, fits, H, EYE };
