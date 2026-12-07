// ============================================================
// tests/test-card-rework.mjs — fase 74
// Cartas de daño por tipo, tags/combos, explosión al impactar y
// Black Hole con mods. Complementa test-cards (catálogo/elegibilidad)
// y test-towers (mecánicas de torre).
// ============================================================

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CATALOG, applyCard, isCardEligible, findTower, findDrone,
} from '../js/cards.js';
import { Fortress } from '../js/player.js';
import { Tower, TOWERS, unitMods } from '../js/towers.js';
import { effectiveExecuteThreshold } from '../js/perks.js';
import {
  applyProjectileHit, Enemy, applyPoison, applySlow, applyMark, hasMark,
} from '../js/enemies.js';
import { saveMeta, defaultMeta } from '../js/meta.js';
import { CraterFx } from '../js/towers-fx.js';

saveMeta({});

const card = (id) => CATALOG.find((c) => c.id === id);

function mkEnemy(x, y, hp = 1000) {
  return {
    x, y, r: 10, hp, hpMax: hp, dead: false, slowFactor: 1, stun: 0,
    type: 'grunt', data: { family: 'rock' },
    takeDamage(n) { this.hp -= n; if (this.hp <= 0) this.dead = true; return this.dead; },
  };
}

function mkGame(towers = [], enemies = []) {
  const game = {
    stageId: 4,
    lv: 1, xp: 0, score: 0, kills: 0,
    engine: {
      _t: 0,
      entities: [],
      effects: [],
      addEntity(e) { this.entities.push(e); },
      addEffect(fx) { this.effects.push(fx); },
      spawnParticles() {},
      floatText() {},
      shake() {},
      emit() {},
      sfxSafe() {},
    },
    audio: { sfx() {} },
  };
  game.fortress = new Fortress(game);
  for (const t of towers) game.fortress.addTower(t);
  game.fortress.enemies = enemies;
  return game;
}

// ------------------------------------------------------------
// Daño por tipo y buffs globales
// ------------------------------------------------------------

test('fase 74: las cartas de tipo aplican +20% a TODAS las unidades del tipo', () => {
  const solo = mkGame(['guardian']);
  assert.equal(isCardEligible(card('dmg_type_ballistic'), solo), false,
    'con una sola unidad del tipo no se ofrece (1.17.12)');
  const game = mkGame(['guardian', 'gauss']);
  const gw = findTower(game, 'guardian');
  const ga = findTower(game, 'gauss');
  const c = card('dmg_type_ballistic');
  assert.equal(isCardEligible(c, game), true, 'con 2 torres balísticas sí');
  assert.equal(applyCard(c, game), c);
  assert.equal(gw.dmgMul, 1.2);
  assert.equal(ga.dmgMul, 1.2, 'la segunda torre del tipo también recibe el +20%');
  assert.equal(applyCard(c, game), null, 'la 2ª aplicación se rechaza');
  assert.equal(gw.dmgMul, 1.2, 'no se apila: sigue ×1,2');
  assert.equal(isCardEligible(c, game), false, 'al tope sale del pool');
});

test('fase 74: dmg_all +10% llega a una torre desbloqueada después (sin stacks)', () => {
  const game = mkGame(['guardian']);
  assert.equal(applyCard(card('dmg_all'), game), card('dmg_all'));
  game.fortress.addTower('missile');
  const ms = findTower(game, 'missile');
  assert.equal(ms.dmgMul, 1.1, 'la torre tardía hereda el mod');
  assert.equal(applyCard(card('dmg_all'), game), null, 'la 2ª aplicación se rechaza');
  assert.ok(Math.abs(ms.dmgMul - 1.1) < 1e-9, `sin 2º stack: ${ms.dmgMul}`);
});

test('fase 74/1.17.12: las cartas de tipo piden 2+ unidades de ese tipo', () => {
  const game = mkGame(['guardian', 'missile']);
  assert.equal(isCardEligible(card('dmg_type_electric'), game), false,
    'sin unidades eléctricas no se ofrece');
  game.fortress.addTower('tesla');
  assert.equal(isCardEligible(card('dmg_type_electric'), game), false,
    'con UNA sola unidad eléctrica tampoco');
  game.fortress.addTower('thunderstroke');
  assert.equal(isCardEligible(card('dmg_type_electric'), game), true,
    'con DOS sí');
});

test('v2: una unidad bloqueada en el meta no entra al pool ni se aplica', () => {
  const game = mkGame(['guardian']);
  game.meta = defaultMeta();            // cuenta nueva: sólo el Guardian
  const unlock = card('unlock_missile');
  assert.equal(isCardEligible(unlock, game), false);
  assert.equal(applyCard(unlock, game), null, 'applyCard debe ser no-op');
  assert.equal(findTower(game, 'missile'), null);
  game.meta.unlocked.missile = true;    // comprada con oro
  assert.equal(isCardEligible(unlock, game), true);
  assert.ok(applyCard(unlock, game));
  assert.ok(findTower(game, 'missile'));
});

// ------------------------------------------------------------
// Técnicas: llegan al combate, no sólo a unitMods
// ------------------------------------------------------------

test('fase 74: Salva de Misiles lanza 2 misiles con 2 enemigos', () => {
  const game = mkGame(['missile'], [mkEnemy(200, 500), mkEnemy(300, 500)]);
  const t = findTower(game, 'missile');
  t.fire(game.fortress.enemies, game, 1 / 60);
  assert.equal(game.engine.entities.filter((e) => e.constructor?.name === 'HomingMissile').length, 1);
  applyCard(card('tech_missile_salvo'), game);
  t.fire(game.fortress.enemies, game, 1 / 60);
  assert.equal(game.engine.entities.filter((e) => e.constructor?.name === 'HomingMissile').length, 3,
    '1 de la primera salva + 2 de la segunda');
});

test('fase 74: Salto de Cadena alarga la Tesla un nodo', () => {
  const enemies = Array.from({ length: 6 }, (_, i) => mkEnemy(230 + i * 16, 700));
  const game = mkGame(['tesla'], enemies);
  const t = findTower(game, 'tesla');
  t.fire(enemies, game, 1 / 60);
  const base = game.engine.effects[0].points.length;
  applyCard(card('tech_tesla_jump'), game);
  game.engine.effects.length = 0;
  t.fire(enemies, game, 1 / 60);
  assert.equal(game.engine.effects[0].points.length, base + 1);
});

test('fase 74: Láser Dividido dispara 2 rayos con 2 enemigos', () => {
  const game = mkGame(['laser'], [mkEnemy(200, 500), mkEnemy(340, 500)]);
  const t = findTower(game, 'laser');
  t.fire(game.fortress.enemies, game, 1 / 60);
  assert.equal(game.engine.entities.filter((e) => e.constructor?.name === 'LaserStaticFx').length, 1);
  applyCard(card('tech_laser_split'), game);
  t.fire(game.fortress.enemies, game, 1 / 60);
  assert.equal(game.engine.entities.filter((e) => e.constructor?.name === 'LaserStaticFx').length, 3,
    '1 de la primera andanada + 2 de la segunda');
});

test('fase 74: Ojiva Expandida sube el radio del obús', () => {
  const game = mkGame(['mortar'], [mkEnemy(270, 500)]);
  const t = findTower(game, 'mortar');
  t.fire(game.fortress.enemies, game, 1 / 60);
  const base = game.engine.entities.find((e) => e.constructor?.name === 'MortarShell');
  assert.equal(base.blastR, TOWERS.mortar.blastR);
  applyCard(card('tech_mortar_radius'), game);
  t.fire(game.fortress.enemies, game, 1 / 60);
  const boosted = game.engine.entities.filter((e) => e.constructor?.name === 'MortarShell')[1];
  assert.ok(boosted.blastR > base.blastR, `radio ${boosted.blastR} > ${base.blastR}`);
});

test('fase 74: Munición de Tungsteno pasa el crítico al perdigón del Gauss', () => {
  const game = mkGame(['gauss'], [mkEnemy(270, 500)]);
  const t = findTower(game, 'gauss');
  applyCard(card('tech_gauss_crit'), game);
  t.fire(game.fortress.enemies, game, 1 / 60);
  const shot = game.engine.entities.find((e) => e.constructor?.name === 'Bullet');
  assert.equal(shot.critChance, 0.2);
});

// ------------------------------------------------------------
// Explosión al impactar
// ------------------------------------------------------------

test('fase 74: Balas Detonantes daña alrededor del impacto y no duplica al principal', () => {
  const target = mkEnemy(100, 500);
  const near = mkEnemy(100, 470);
  const far = mkEnemy(100, 300);
  const p = {
    x: 100, y: 500, vx: 0, vy: -100, damage: 100, dead: false,
    impactExplodeChance: 1, impactExplodeFrac: 0.4, impactExplodeRadius: 70,
  };
  applyProjectileHit(p, [target, near, far]);
  assert.equal(target.hp, 900, 'el principal come el daño directo una sola vez');
  assert.equal(near.hp, 960, 'el vecino come el 40% del daño');
  assert.equal(far.hp, 1000, 'fuera del radio no hay daño');
});

test('fase 74: Balas Detonantes exige una torre explosiva', () => {
  const game = mkGame(['guardian']);
  assert.equal(isCardEligible(card('tech_explode'), game), false);
  game.fortress.addTower('mortar');
  assert.equal(isCardEligible(card('tech_explode'), game), true);
});

// ------------------------------------------------------------
// Combos
// ------------------------------------------------------------

test('fase 76: Sobrecarga exige Thunderstroke y Tesla, y activa el combo', () => {
  const game = mkGame(['thunderstroke', 'tesla']);
  const c = card('combo_overload');
  assert.equal(isCardEligible(c, game), true);
  applyCard(c, game);
  assert.equal(game.fortress.comboMods.overload, 1);
  const sinPar = mkGame(['tesla']);
  assert.equal(isCardEligible(c, sinPar), false, 'sin Thunderstroke no se ofrece');
});

test('fase 76: Bucle de Prisma exige Beam y Láser, y activa el combo', () => {
  const game = mkGame(['beam']);
  const c = card('combo_prism_loop');
  assert.equal(isCardEligible(c, game), false);
  game.fortress.addTower('laser');
  assert.equal(isCardEligible(c, game), true);
  applyCard(c, game);
  assert.equal(game.fortress.comboMods.prismLoop, 1);
});

// ------------------------------------------------------------
// Black Hole
// ------------------------------------------------------------

function bhGame() {
  const game = mkGame(['guardian']);
  game.fortress.blackHoleUnlocked = true;
  game.fortress.blackHoleCharge = 1;
  game.fortress.bhReady = true;
  return game;
}

test('fase 74: Horizonte de Sucesos alarga y agranda el Black Hole', () => {
  const game = bhGame();
  applyCard(card('bh_horizon'), game);
  assert.equal(game.fortress.blackHoleMods.durationAdd, 1.5);
  assert.equal(game.fortress.blackHoleMods.radiusMul, 1.2);
  assert.equal(game.fortress.fireBlackHole(game), true);
  const bh = game.engine.entities.find((e) => e.constructor?.name === 'BlackHoleFx');
  assert.ok(bh, 'el vórtice se crea');
  assert.equal(bh.life, 5.5);
  assert.equal(bh.radius, 204);
});

test('1.12.0: fireBlackHole aparece cerca del racimo más denso', () => {
  const game = bhGame();
  const enemies = [
    mkEnemy(420, 310), mkEnemy(430, 320), mkEnemy(410, 300),
    mkEnemy(80, 700),
  ];
  game.fortress.enemies = enemies;
  assert.equal(game.fortress.fireBlackHole(game), true);
  const bh = game.engine.entities.find((e) => e.constructor?.name === 'BlackHoleFx');
  assert.ok(bh.x > 380 && bh.x < 460, `x del BH (${bh.x})`);
  assert.ok(bh.y > 270 && bh.y < 360, `y del BH (${bh.y})`);
});

test('fase 74: Colapso explota al terminar el Black Hole', () => {
  const game = bhGame();
  applyCard(card('bh_collapse'), game);
  game.fortress.fireBlackHole(game);
  const bh = game.engine.entities.find((e) => e.constructor?.name === 'BlackHoleFx');
  const victim = mkEnemy(bh.x, bh.y, 1000);
  game.fortress.enemies = [victim];
  bh.update(10);
  assert.equal(victim.hp, 850, '150 de daño en el radio');
});

test('fase 74: Singularidad exige Black Hole + explosivo y crea un mini BH', () => {
  const sinBh = mkGame(['missile']);
  assert.equal(isCardEligible(card('combo_singularity'), sinBh), false);
  const game = bhGame();
  assert.equal(isCardEligible(card('combo_singularity'), game), false,
    'sin una torre explosiva tampoco');
  game.fortress.addTower('mortar');
  assert.equal(isCardEligible(card('combo_singularity'), game), true);
  applyCard(card('combo_singularity'), game);
  assert.equal(game.fortress.blackHoleMods.singularity, 1);
  const mini = game.fortress.spawnMiniBlackHole(120, 240, game);
  assert.ok(mini, 'se crea el mini agujero negro');
  assert.equal(mini.mini, true);
  assert.equal(mini.radius, 80);
});

// ------------------------------------------------------------
// fase 74.2 — slow con duración, marcas y combos nuevos
// ------------------------------------------------------------

test('fase 74.2: el slow dura varios frames y expira', () => {
  const game = mkGame([]);
  const e = new Enemy('spore', 270, { game, y: 500 });
  const control = new Enemy('spore', 270, { game, y: 500 });
  const y0 = e.y;
  const c0 = control.y;
  applySlow(e, 0.5, 1.5);
  e.update(0.1);
  control.update(0.1);
  assert.ok(e.slowTimer > 0, 'el slow sigue activo');
  assert.equal(e.slowFactor, 0.5);
  assert.ok(e.y - y0 < (control.y - c0) * 0.75, 'avanza más lento que el control');
  e.update(2);
  assert.equal(e.slowTimer, 0);
  assert.equal(e.slowFactor, 1, 'al expirar vuelve a 1');
});

test('fase 75: el veneno letal corta el update (no se mueve ni dispara fases)', () => {
  const game = mkGame([]);
  const boss = new Enemy('boss', 270, { game, y: 500 });
  boss.hp = 1;
  applyPoison(boss, 100, 1);
  const y0 = boss.y;
  boss.update(0.02);
  assert.equal(boss.dead, true, 'el veneno debe matar al jefe');
  assert.equal(boss.y, y0, 'un muerto por veneno no sigue cayendo');
  assert.equal(boss._phaseIdx, 0, 'un jefe muerto no dispara fases');
});

test('fase 75: el DPS del veneno no se hereda después de expirar', () => {
  const game = mkGame([]);
  const e = new Enemy('spore', 270, { game, y: 500 });
  applyPoison(e, 100, 0.01);
  e.update(0.02);
  assert.equal(e.poisonDps, 0, 'al expirar el DPS debe volver a 0');
  applyPoison(e, 1, 2);
  assert.equal(e.poisonDps, 1, 'el veneno nuevo usa SU DPS, no el viejo');
});

test('fase 75: un slow fuerte y corto no se hereda al débil y largo', () => {
  const game = mkGame([]);
  const e = new Enemy('spore', 270, { game, y: 500 });
  applySlow(e, 0.75, 0.01, 'strong');
  applySlow(e, 0.2, 2, 'weak');
  assert.ok(Math.abs(e.slowFrac - 0.25) < 1e-9, 'mientras vive el fuerte manda el fuerte');
  e.update(0.02);
  assert.ok(Math.abs(e.slowFrac - 0.8) < 1e-9,
    `al expirar el fuerte queda el débil (quedó ${e.slowFrac})`);
  assert.equal(e.slowFactor, 0.8);
});

test('fase 74.2: las marcas duran y expiran', () => {
  const game = mkGame([]);
  const e = new Enemy('spore', 270, { game, y: 500 });
  assert.equal(applyMark(e, 'rail', 1), true);
  assert.equal(hasMark(e, 'rail'), true);
  e.update(1.1);
  assert.equal(hasMark(e, 'rail'), false);
});

test('fase 74.2: Cero Absoluto da +20% de luz a un enemigo ralentizado', () => {
  const game = mkGame(['guardian', 'beam']);
  applyCard(card('tech_slow'), game);
  applyCard(card('combo_absolute_zero'), game);
  const e = new Enemy('spore', 270, { game, y: 500 });
  applySlow(e, 0.2, 2);
  const hp = e.hp;
  e.takeDamage(2, 'beam', 'light');
  assert.ok(Math.abs(e.hp - (hp - 2.4)) < 1e-9,
    `el daño de luz debe ser 2,4 (hp ${hp} → ${e.hp})`);
});

test('fase 74.2: Fractura Criogénica suma crítico contra ralentizados', () => {
  const game = mkGame(['guardian', 'beam']);
  applyCard(card('tech_slow'), game);
  applyCard(card('tech_crit'), game);
  applyCard(card('combo_fracture'), game);
  const e = mkEnemy(100, 500, 1000);
  e.slowTimer = 1;
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'guardian', dead: false,
  };
  const orig = Math.random;
  Math.random = () => 0; // fuerza el crítico
  try {
    applyProjectileHit(p, [e]);
  } finally {
    Math.random = orig;
  }
  assert.equal(e.hp, 977, '10 × (2 + 0,3) = 23 de daño');
});

test('fase 76: Sincronía de Asedio exige Misil y Mortar y activa el flag', () => {
  const game = mkGame(['missile', 'mortar']);
  applyCard(card('combo_siege_sync'), game);
  assert.equal(game.fortress.comboMods.siegeSync, 1);
  const sinPar = mkGame(['missile']);
  assert.equal(isCardEligible(card('combo_siege_sync'), sinPar), false);
});

test('fase 74.2: Pacto de Sangre hace que el Black Hole cure', () => {
  const game = bhGame();
  applyCard(card('tech_lifesteal'), game);
  applyCard(card('combo_blood_pact'), game);
  assert.equal(game.fortress.blackHoleMods.drain, 0.1);
  assert.equal(game.fortress.fireBlackHole(game), true);
  const bh = game.engine.entities.find((e) => e.constructor?.name === 'BlackHoleFx');
  const e = new Enemy('blob', bh.x, { game, y: bh.y });
  game.fortress.enemies = [e];
  game.fortress.hp = 500;
  bh.update(0.1);
  assert.ok(game.fortress.hp > 500, `el vórtice debe curar (hp ${game.fortress.hp})`);
  // fase 75: el drenaje no puede resucitar una base ya destruida.
  game.fortress.hp = 0;
  bh.update(0.1);
  assert.equal(game.fortress.hp, 0, 'el Black Hole no revive una base en 0');
});

test('fase 74.2: Transfusión regenera por enemigos envenenados', () => {
  const game = mkGame(['guardian']);
  game.fortress.addDrone('wasps');
  applyCard(card('tech_lifesteal'), game);
  applyCard(card('combo_transfusion'), game);
  const e = mkEnemy(270, 500);
  e.poisonT = 2;
  e.poisonDps = 1;
  game.fortress.enemies = [e];
  game.fortress.hp = 500;
  game.fortress.update(1, [e]);
  assert.ok(game.fortress.hp > 500, `debe regenerar (hp ${game.fortress.hp})`);
  game.fortress.hp = 0;
  game.fortress.update(1, [e]);
  assert.equal(game.fortress.hp, 0, 'Transfusión no revive una base en 0');
});

test('fase 74.2: Marca de Riel da +25% del Guardian a marcados', () => {
  const game = mkGame(['guardian', 'gauss']);
  applyCard(card('combo_rail_mark'), game);
  const e = mkEnemy(100, 500, 1000);
  applyMark(e, 'rail', 2);
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'guardian', dead: false,
  };
  applyProjectileHit(p, [e]);
  assert.equal(e.hp, 987, '10 × 1,25 = 12,5 → 13 de daño');
});

test('fase 76: Ignición Compartida detona el burn sobre los vecinos', () => {
  const game = mkGame(['guardian']);
  game.fortress.addDrone('firewheel');
  applyCard(card('combo_ignition'), game);
  const e = mkEnemy(100, 500, 1000);
  e.poisonKind = 'burn'; e.poisonT = 2; e.poisonDps = 5;
  const near = mkEnemy(130, 500, 1000);
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'guardian', dead: false,
  };
  applyProjectileHit(p, [e, near]);
  assert.ok(near.hp < 1000, 'el vecino recibe el estallido de fuego');
  assert.equal(near.poisonKind, 'burn', 'y queda prendido');
});

test('1.17.12: Marca de Enjambre da +15% del Guardian a los marcados por Mosquitos', () => {
  const game = mkGame(['guardian']);
  game.fortress.addDrone('wasps');
  applyCard(card('combo_swarm_mark'), game);
  const e = mkEnemy(100, 500, 1000);
  applyMark(e, 'swarm', 2);
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'guardian', dead: false,
  };
  applyProjectileHit(p, [e]);
  assert.equal(e.hp, 988, '10 × 1,15 = 11,5 → 12 de daño');
});

test('1.17.12: Riel Incendiario detona el fuego de la Rueda sobre los vecinos', () => {
  const game = mkGame(['gauss']);
  game.fortress.addDrone('firewheel');
  applyCard(card('combo_burn_rail'), game);
  const e = mkEnemy(100, 500, 1000);
  e.poisonKind = 'burn'; e.poisonT = 2; e.poisonDps = 5;
  const near = mkEnemy(130, 500, 1000);
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'gauss', dead: false,
  };
  applyProjectileHit(p, [e, near]);
  assert.ok(near.hp < 1000, 'el vecino recibe el estallido');
  assert.equal(near.poisonKind, 'burn', 'y queda prendido');
});

test('1.17.12: Cráter Cortante propaga el corte del Láser', () => {
  const game = mkGame(['laser', 'mortar']);
  applyCard(card('combo_cut_crater'), game);
  const e = mkEnemy(330, 440, 1000);
  game.fortress.enemies = [e];
  const crater = new CraterFx(game, 330, 440, { radius: 90, dps: 0 });
  crater.update(0.3);
  assert.equal(hasMark(e, 'cut'), true, 'el cráter deja la marca de corte');
});

test('fase 76 + 1.9.0: Golpe de Gracia pide 30%, pero el tope global lo deja en 15% sin carta', () => {
  const game = mkGame(['missile', 'thunderstroke']);
  applyCard(card('combo_coup'), game);
  const e = mkEnemy(270, 500, 1000);
  applyMark(e, 'judgment', 2);
  const t = findTower(game, 'missile');
  t.fire([e], game, 1 / 60);
  const misil = game.engine.entities.find((x) => x.constructor?.name === 'HomingMissile');
  assert.ok(misil, 'el misil se lanzó');
  assert.equal(misil.executeThreshold, 0.30, 'el combo pide el piso de 30%');
  assert.equal(effectiveExecuteThreshold(misil, 0), 0.15,
    'sin Cabeza Nuclear el tope global es 15%');
});

test('fase 76: Arco del Guardian consume `charged` y descarga a 2 vecinos', () => {
  const game = mkGame(['guardian', 'tesla']);
  applyCard(card('combo_arc_guard'), game);
  const e = mkEnemy(100, 500, 1000);
  applyMark(e, 'charged', 2);
  const near = mkEnemy(130, 500, 1000);
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'guardian', dead: false,
  };
  applyProjectileHit(p, [e, near]);
  assert.ok(near.hp < 1000, 'el vecino recibe 40% eléctrico');
  assert.equal(near.stun, 0.2, 'y queda aturdido 0,2 s');
  assert.equal(hasMark(e, 'charged'), false, 'la marca se consume');
});

test('fase 76: Tormenta de Riel consume la marca y alarga el stun', () => {
  const game = mkGame(['gauss', 'thunderstroke']);
  applyCard(card('combo_railstorm'), game);
  const e = mkEnemy(270, 500, 5000);
  applyMark(e, 'rail', 2);
  const vecinos = [1, 2, 3, 4, 5].map((i) => mkEnemy(270 + i * 8, 500, 5000));
  const t = findTower(game, 'thunderstroke');
  t.fire([e, ...vecinos], game, 1 / 60);
  assert.equal(hasMark(e, 'rail'), false, 'el rayo consume el riel');
  assert.ok(e.stun >= 0.5, `el stun base 0,2 + 0,35 del combo (dio ${e.stun})`);
});

test('fase 76: Fusión del Riel propaga `rail` desde un blanco fundido', () => {
  const game = mkGame(['beam', 'gauss']);
  applyCard(card('combo_melt_rail'), game);
  const e = mkEnemy(100, 500, 1000);
  applyMark(e, 'melt', 2);
  const near = mkEnemy(140, 500, 1000);
  const p = {
    x: 100, y: 500, damage: 10, critChance: 0, game, source: 'gauss', dead: false,
  };
  applyProjectileHit(p, [e, near]);
  assert.equal(hasMark(near, 'rail'), true);
});

test('fase 74.2: Perforación Compartida aplica sangrado al atravesar', () => {
  const game = mkGame(['guardian', 'gauss']);
  applyCard(card('pierce_up'), game);
  applyCard(card('combo_shared_pierce'), game);
  const e = mkEnemy(100, 500, 1000);
  const p = {
    x: 100, y: 500, damage: 10, source: 'guardian', pierce: 1,
    game, dead: false,
  };
  applyProjectileHit(p, [e]);
  assert.equal(e.poisonT, 2);
  assert.equal(e.poisonDps, 5, '0,5% de 1000 HP = 5 DPS');
});
