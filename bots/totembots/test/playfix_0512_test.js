// Находки игрового прогона 05.12 (test/playtest.js) на модели, без сервера: общие правила, а не заплатки.
// 1) цель «добыть себе» берёт породу дерева из рук или рядом, а не только дуб (ели вокруг - «oak_log рядом нет»);
// 2) пути нет - второй заход «прокопаться»: в яме 1x1 в камне без кирки путь есть только при дешёвом копании;
// 3) понятная причина вместо «No path to the goal!»: вокруг постройка - чужое не ломаю; 4) подбор; 5) закрыть за собой -
// только пройденное. node test/playfix_0512_test.js
const path = require('path');
const R = path.resolve(__dirname, '../node_modules');
const { Vec3 } = require(R + '/vec3');
const { Movements, goals } = require(R + '/mineflayer-pathfinder');
const AStar = require(R + '/mineflayer-pathfinder/lib/astar');
const Move = require(R + '/mineflayer-pathfinder/lib/move');
const { world } = require('./navlib');
const { install } = require('../app/nav');
const { Goals } = require('../app/goals');
const { TotemBot, GoalPickup } = require('../app/bot');

const res = []; const ok = (n, c, i) => res.push([n, !!c, i]);

// 1. порода дерева
{
  const NAMES = ['oak_log', 'oak_planks', 'spruce_log', 'spruce_planks', 'stick', 'crafting_table', 'wooden_pickaxe', 'crimson_stem', 'crimson_planks', 'cobblestone', 'cobbled_deepslate', 'blackstone', 'stone_pickaxe'];
  const reg = { itemsByName: {}, items: {}, blocksByName: { crafting_table: { id: 99 } } };
  NAMES.forEach((n, i) => { reg.itemsByName[n] = { id: i, name: n }; reg.items[i] = { id: i, name: n }; });
  const id = (n) => reg.itemsByName[n].id;
  const REC = {
    oak_planks: { result: { count: 4 }, delta: [{ id: id('oak_log'), count: -1 }] },
    spruce_planks: { result: { count: 4 }, delta: [{ id: id('spruce_log'), count: -1 }] },
    stick: { result: { count: 4 }, delta: [{ id: id('oak_planks'), count: -2 }] },
    wooden_pickaxe: { result: { count: 1 }, delta: [{ id: id('oak_planks'), count: -3 }, { id: id('stick'), count: -2 }], requiresTable: true },
    stone_pickaxe: { result: { count: 1 }, delta: [{ id: id('cobbled_deepslate'), count: -3 }, { id: id('stick'), count: -2 }], requiresTable: true },
  };
  const mk = (inv, tree) => {
    const g = Object.create(Goals.prototype);
    g.opts = { name: 'Alex' }; g.memory = { data: { chests: {} } }; g.dimName = () => 'обычный мир';
    g.bot = { registry: reg, inventory: { items: () => Object.entries(inv).map(([name, count]) => ({ name, count })) },
      recipesAll: (i) => (REC[reg.items[i].name] ? [REC[reg.items[i].name]] : []),
      findBlock: ({ matching }) => (tree && matching({ name: tree }) ? { name: tree, position: {} } : null) };
    return g;
  };
  ok('еловые брёвна в руках - порода «ель»', mk({ spruce_log: 4 }).woodKind() === 'spruce');
  ok('пусто в руках, рядом ель - ель', mk({}, 'spruce_log').woodKind() === 'spruce');
  ok('пусто и деревьев нет - дуб', mk({}).woodKind() === 'oak');
  ok('багровый стебель - «стебель», а не «_log»', mk({ crimson_stem: 2 }).woodLog(mk({ crimson_stem: 2 }).woodKind()) === 'crimson_stem');
  const g = mk({ spruce_log: 4 }); const goal = { bad: {}, prog: {} };
  const step = g.needStep(goal, 'wooden_pickaxe', 1, 0);
  ok('кирка при 4 еловых брёвнах: первый шаг - еловые доски, а не рубить дуб', step && step.acts && step.acts[0].act === 'craft' && step.acts[0].item === 'spruce_planks', JSON.stringify(step && (step.acts || step)));
  const g2 = mk({ spruce_planks: 8 }); const s2 = g2.needStep({ bad: {}, prog: {} }, 'stick', 4, 0);
  const s3 = mk({ wooden_pickaxe: 1, stick: 2 }).needStep({ bad: {}, prog: {} }, 'stone_pickaxe', 1, 0);
  ok('каменная кирка (рецепт со сланцем): копать обычный камень, а не глубинный сланец', s3 && s3.acts && s3.acts[0].act === 'gather' && s3.acts[0].block === 'stone', JSON.stringify(s3 && (s3.acts || s3)));
  const s4 = mk({ wooden_pickaxe: 1, stick: 2, cobbled_deepslate: 5 }).needStep({ bad: {}, prog: {} }, 'stone_pickaxe', 1, 0);
  ok('сланцевый булыжник в руках - камень больше не добывает (дальше верстак)', s4 && !/deepslate|"stone"|cobblestone/.test(JSON.stringify(s4)), JSON.stringify(s4 && (s4.acts || s4)));
  ok('палки при еловых досках: крафт палок, а не «добыть oak_log»', s2 && s2.acts && s2.acts[0].act === 'craft' && s2.acts[0].item === 'stick', JSON.stringify(s2 && (s2.acts || s2)));
}

// 2. яма 1x1 глубиной 5 в камне, рук пустые: обычная цена копания - пути нет, «прокопаться» - есть
const pit = (mat, digCost) => {
  const b = world((set) => { for (let x = -6; x <= 12; x++) for (let z = -6; z <= 6; z++) for (let y = 58; y <= 64; y++) set(x, y, z, mat); for (let y = 60; y <= 64; y++) set(0, y, 0, 'air'); });
  b.entity.position = new Vec3(0.5, 60, 0.5); b.pathfinder = { bestHarvestTool: () => null }; b.game.gameMode = 'survival';
  const mv = new Movements(b); mv.canDig = true; mv.allow1by1towers = true; mv.scafoldingBlocks = []; mv.digCost = digCost; mv.allowParkour = false;
  install(mv, b);
  return new AStar(new Move(0, 60, 0, 0, 0), mv, new goals.GoalNear(8, 65, 0, 2), 5000, 20000, -1, 0).compute();
};
ok('яма в земле: выход ступеньками и так есть', pit('dirt', 2).status === 'success');
ok('яма в камне без кирки: обычная цена - пути нет (то, что было в игре)', pit('stone', 2).status !== 'success');
ok('яма в камне без кирки: «прокопаться» (копать дёшево) - выход есть', pit('stone', 0.3).status === 'success');

// 3. понятная причина
{
  const b = world((set) => { for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (let y = 65; y <= 67; y++) if (x || z || y === 67) set(x, y, z, 'cobblestone'); });
  const t = Object.create(TotemBot.prototype);
  const cant = new Set([b.registry.blocksByName.cobblestone.id]);
  t.bot = { ...b, entity: { position: new Vec3(0.5, 65, 0.5) }, pathfinder: { movements: { blocksCantBreak: cant } } };
  const e = t.explainStuck(new Error('No path to the goal!'));
  ok('в коробке из булыжника: «вокруг постройка, чужое не ломаю»', /постройка/.test(e.message) && /cobblestone/.test(e.message), e.message);
  t.bot.pathfinder.movements.blocksCantBreak = new Set();
  ok('в камне со всех сторон: «закрыт, нужна кирка или блоки»', /закрыт со всех сторон/.test(t.explainStuck(new Error('No path to the goal!')).message));
  ok('прочие ошибки - как есть', t.explainStuck(new Error('не вижу Vi1oR')).message === 'не вижу Vi1oR');
}

// 3а. копать - только замурованному (06.12: у секретной комнаты копал камень под базой владельца, когда путь просто не нашёлся)
{
  const tr = (fill, at) => { const b = world(fill); const t = Object.create(TotemBot.prototype); t.bot = { ...b, entity: { position: at } }; return t.trapped(); };
  ok('яма 1x1 в камне - замурован, копать можно', tr((set) => { for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = 58; y <= 64; y++) set(x, y, z, 'stone'); for (let y = 60; y <= 64; y++) set(0, y, 0, 'air'); }, new Vec3(0.5, 60, 0.5)));
  ok('яма 1x1, а на стенке лестница (чей-то лаз) - не копать', !tr((set) => { for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = 58; y <= 64; y++) set(x, y, z, 'stone'); for (let y = 60; y <= 64; y++) set(0, y, 0, 'air'); set(0, 61, 0, 'ladder'); }, new Vec3(0.5, 60, 0.5)));
  ok('ровное поле - не замурован (пути нет - значит проход закрыт, не копать)', !tr(() => {}, new Vec3(0.5, 65, 0.5)));
  ok('комната 3x3 за закрытой дверью - не замурован', !tr((set) => { for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = 65; y <= 67; y++) if (Math.abs(x) === 2 || Math.abs(z) === 2) set(x, y, z, 'cobblestone'); }, new Vec3(0.5, 65, 0.5)));
}

// 4. подбор вещи: зона подбора тела, а не клетка с вещью (вещь на листве, у ствола)
{
  const g = new GoalPickup(new Vec3(5.5, 67.2, 0.5));   // вещь на листве (лист - 66), бот внизу у дерева
  ok('подбор: соседняя клетка на той же высоте - достаёт', g.isEnd(new Vec3(4, 67, 0)) && g.isEnd(new Vec3(6, 67, 1)));
  ok('подбор: стоя на блок ниже - достаёт (тело 1,8 + 0,5)', g.isEnd(new Vec3(4, 66, 0)));
  ok('подбор: через блок или на 3 ниже - нет', !g.isEnd(new Vec3(3, 67, 0)) && !g.isEnd(new Vec3(5, 64, 0)));
  ok('подбор: копать ради вещи не будет', g.noDigEscape === true);
}

// 5. «закрыть за собой» - только пройденное (испытание с помехами 06.12: открыл люк над головой и тут же закрыл)
{
  const { Chores } = require('../app/chores');
  const run = (name, pos, openAt, now) => {
    const c = Object.create(Chores.prototype); let closed = false;
    const bl = { name, position: pos, getProperties: () => ({ open: true }) };
    c.bot = { entity: { position: now }, entities: {}, blockAt: () => bl, lookAt: async () => {}, activateBlock: async () => { closed = true; } };
    c.log = () => {}; c._opened = new Map([['k', { pos, at: Date.now(), side: c.openSide(name, pos, openAt) }]]);
    c.closeBehindTick(); return closed || c._opened.size === 0;   // решил закрыть (само нажатие - после поворота головы)
  };
  const H = new Vec3(0, 70, 0);
  ok('люк над головой открыл, стою под ним - не закрывает', !run('spruce_trapdoor', H, new Vec3(0.5, 68, 0.5), new Vec3(0.5, 68, 0.5)));
  ok('пролез через люк вверх и отошёл - закрывает', run('spruce_trapdoor', H, new Vec3(0.5, 68, 0.5), new Vec3(1.8, 71, 0.5)));
  const D = new Vec3(0, 64, 0);
  ok('дверь открыл и отошёл назад, не проходя - не закрывает', !run('oak_door', D, new Vec3(-1.5, 64, 0.5), new Vec3(-2.5, 64, 0.5)));
  ok('прошёл дверь - закрывает', run('oak_door', D, new Vec3(-1.5, 64, 0.5), new Vec3(2.2, 64, 0.5)));
}

let bad = 0; for (const [n, c, i] of res) { console.log(`${c ? 'да ' : 'НЕТ'} ${n}${!c && i !== undefined ? ' - ' + i : ''}`); if (!c) bad++; }
console.log(`--- находки прогона 05.12: ${res.length - bad} из ${res.length}`);
process.exitCode = bad ? 1 : 0;
