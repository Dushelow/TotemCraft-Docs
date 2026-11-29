// Модель поверхностей (29.11, владелец: «на сено как минимум желательно не вставать, в последнюю очередь; нужна общая
// модель, а не исключения под блок»). Одна таблица для поиска пути: на что тело встаёт и через что идёт, и сколько это
// «стоит». Запрет - только опасное для жизни; всё остальное - цена: есть путь получше - тело идёт им, нет - идёт и так
// (раньше спуск на грядку был запрещён совсем, и с копны сена посреди поля не было выхода - 29.11 07:30 МСК).
//
// Классы (под ногами - блок, на котором стоит; в ногах - что в клетке тела):
//   пол        - обычный пол, 0;
//   мебель     - сундуки, кровати, верстаки, печи: не пол, +6;
//   мягкое     - сено, слизь, мёд, кусты: для прыжков сверху, стоять незачем, +8 (сено), +6/+8 (слизь, мёд);
//   посадки    - грядка под ногами +3, растение в ногах +2; прыжок или падение на грядку её вытаптывает - крайний случай +40;
//   листва     - живые изгороди и деревья, +3;
//   стекло     - крыши и витрины, ходить по ним незачем, +4;
//   хрупкое    - черепашьи и нюхачьи яйца (давятся) +40, капельный лист (уходит из-под ног) +10, скалк (поднимет шум) +8;
//   спуск      - нажимная плита, растяжка: спусковой крючок механизмов и ловушек, +8;
//   опасное    - магма (жжёт) +30, лава, огонь, кактус - запрет (их и так не пропускает проверка клетки nav.js).
const UNDER = [
  [/^(chest|trapped_chest|barrel|shulker_box|.*_shulker_box|.*_bed|crafting_table|furnace|blast_furnace|smoker|anvil|chipped_anvil|damaged_anvil|lectern|composter|cauldron|water_cauldron|lava_cauldron|brewing_stand|enchanting_table|bookshelf|chiseled_bookshelf|loom|stonecutter|grindstone|smithing_table|cartography_table|fletching_table|beehive|bee_nest|decorated_pot|jukebox|note_block)$/, 6, 'мебель'],
  [/^hay_block$/, 8, 'сено'],
  [/^honey_block$/, 8, 'мёд'],
  [/^slime_block$/, 6, 'слизь'],
  [/^farmland$/, 3, 'грядка'],
  [/_leaves$/, 3, 'листва'],
  [/glass/, 4, 'стекло'],
  [/^(turtle_egg|sniffer_egg|frogspawn)$/, 40, 'яйца'],
  [/^big_dripleaf$/, 10, 'капельный лист'],
  [/^(sculk_sensor|calibrated_sculk_sensor|sculk_shrieker)$/, 8, 'скалк'],
  [/^magma_block$/, 30, 'магма'],
];
const AT = [
  [/^(wheat|carrots|potatoes|beetroots|melon_stem|pumpkin_stem|attached_melon_stem|attached_pumpkin_stem|torchflower_crop|pitcher_crop|nether_wart|sweet_berry_bush|cocoa)$/, 2, 'посадки'],
  [/pressure_plate$|^tripwire$/, 8, 'плита'],
  [/^(turtle_egg|sniffer_egg)$/, 40, 'яйца'],
];
const FORBID = /^(lava|fire|soul_fire|cactus|campfire|soul_campfire|wither_rose|powder_snow)$/;
const memo = new Map();
function find(T, name) { for (const [re, c, why] of T) if (re.test(name)) return [c, why]; return null; }

/**
 * Цена шага на клетку: under - имя блока под ногами в конце шага, at - что в клетке ног, rough - шаг с прыжком или
 * падением (больше 0,25 бл. вниз). Возвращает { cost, why } или null - нельзя (опасно).
 */
function surfaceCost(under, at, rough) {
  const key = `${under}|${at}|${rough ? 1 : 0}`;
  if (memo.has(key)) return memo.get(key);
  let r;
  if (FORBID.test(under || '') || FORBID.test(at || '')) r = null;
  else {
    let cost = 0; const why = [];
    const u = under ? find(UNDER, under) : null, a = at ? find(AT, at) : null;
    if (u) { cost += u[0]; why.push(u[1]); }
    if (a) { cost += a[0]; why.push(a[1]); }
    // прыжок или падение на грядку - вытопчет (в игре грядка становится землёй): крайний случай
    if (rough && under === 'farmland') { cost += 37; why.push('вытопчет грядку'); }
    r = { cost, why: why.join(', ') };
  }
  if (memo.size > 4000) memo.clear();
  memo.set(key, r);
  return r;
}

module.exports = { surfaceCost, SURFACE_UNDER: UNDER, SURFACE_AT: AT };
