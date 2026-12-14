// tests/acceptance.spec.ts
// Head-less acceptance tests for directive §30. Every assertion runs against the real simulation engine
// with a fixed seed. Render-side items (3D picture, animation, collision, packaging) are verified
// separately by the browser run and are deliberately NOT claimed here.

import { describe, expect, it } from 'vitest';
import type { Appearance } from '../src/engine/character';
import { canStrike } from '../src/engine/combat';
import { activationCost as activationCostProbe, breakthrough, canBreakthrough, maxEssence, nourishWall, qualityMultiplier, stageIndex } from '../src/engine/aperture';
import { GU_BY_ID, registerGuDefinition, unregisterGuDefinition } from '../src/data/guDefinitions';
import { PRIMEVAL_STONE } from '../src/data/items';
import { getRecipe } from '../src/data/recipes';
import { FACT_SAW_CLAIM, GameEngine, PLAYER_ID } from '../src/engine/gameEngine';
import { grottoBlocked, heightAt, isWalkable, landmark, walkSurfaceAt } from '../src/engine/terrain';
import * as act from '../src/engine/playerActions';
import { applySave, loadFromString, saveToString, type SaveData } from '../src/engine/saveSystem';

const LOOK: Appearance = {
  robeOuter: '#2b4a5e',
  robeInner: '#e9e4d6',
  trim: '#b8a26a',
  sash: '#1f2a33',
  hair: '#0d0d11',
  skin: '#e7c2a3',
  boots: '#1c1a18',
  hairStyle: 'topknotLong',
  height: 1.66,
  build: 0.98,
  elderly: false,
  feminine: false,
};

const SEED = 20261208;

function loadOrThrow(text: string): SaveData {
  const r = loadFromString(text);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

function newEngine(grade: 'D' | 'C' | 'B' | 'A' | 'TEN_EXTREME' = 'C', seed = SEED): GameEngine {
  const e = new GameEngine(seed);
  e.newGame({ seed, name: '试玩者', appearance: LOOK, aptitudeGrade: grade });
  return e;
}

function teleport(e: GameEngine, x: number, z: number): void {
  e.combat.place(PLAYER_ID, x, z);
  e.player.pos = { x, z };
  e.updateDetail();
}

function goTo(e: GameEngine, landmarkId: string, dx = 0, dz = 0): void {
  const l = landmark(landmarkId);
  teleport(e, l.x + dx, l.z + dz);
}

/** Run real-time frames. */
function frames(e: GameEngine, seconds: number): void {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) e.tickRealtime(dt);
}

/** An isolated corner of the map with no NPCs around, for clean combat experiments. */
const LAB = { x: 205, z: 135 };

function awakenedPlayerWith(grade: 'D' | 'C' | 'B' | 'A' | 'TEN_EXTREME', guDefId: string): GameEngine {
  const e = newEngine(grade);
  goTo(e, 'plaza');
  expect(act.holdCeremony(e).ok).toBe(true);
  goTo(e, 'academy');
  expect(act.takeStarterGu(e, 'moonlight_gu').ok).toBe(true);
  const starter = e.gu.get(e.chapter.starterGu!)!;
  starter.refinedProgress = 100;
  const extra = e.gu.spawn(guDefId, PLAYER_ID, 'storage', 'test')!;
  extra.refinedProgress = 100;
  act.absorbCarriedStones(e, e.inv.stones(e.player.inventory));
  teleport(e, LAB.x, LAB.z);
  return e;
}

/** Fire one moon blade and let it fly until it lands or expires. */
function fireAndResolve(e: GameEngine, guInstanceId: string, x: number, z: number): void {
  expect(e.combat.tryActivate(PLAYER_ID, guInstanceId, x, z).ok).toBe(true);
  frames(e, 1.6);
}

function totalStones(e: GameEngine): number {
  let total = 0;
  for (const c of e.characters.values()) total += e.inv.count(c.inventory, PRIMEVAL_STONE);
  for (const f of e.economy.factions.values()) total += e.inv.count(f.inventory, PRIMEVAL_STONE);
  return total;
}

describe('§30-1 开窍可以完成', () => {
  it('opens the aperture at the ceremony and awakens fellow students', () => {
    const e = newEngine('C');
    expect(e.player.aperture.awakened).toBe(false);
    goTo(e, 'plaza');
    const r = act.holdCeremony(e);
    expect(r.ok).toBe(true);
    expect(e.player.aperture.awakened).toBe(true);
    expect(e.player.aperture.rank).toBe(1);
    expect(e.player.aperture.subStage).toBe('initial');
    expect(e.chapter.ceremonyDone).toBe(true);
    expect(e.character('fangyuan')!.aperture.awakened).toBe(true);
    expect(e.gu.ownedBy('fangyuan').length).toBe(1);
    // A second ceremony is refused.
    expect(act.holdCeremony(e).ok).toBe(false);
    // Away from the plaza it cannot be held.
    const far = newEngine('C');
    expect(act.holdCeremony(far).ok).toBe(false);
  });
});

describe('§30-2 资质确实影响真元容量', () => {
  it('aptitude percent scales the essence pool exactly (甲等 = 九成, per source text)', () => {
    const a = newEngine('A');
    const d = newEngine('D');
    goTo(a, 'plaza');
    goTo(d, 'plaza');
    act.holdCeremony(a);
    act.holdCeremony(d);
    expect(a.player.aperture.aptitudePercent).toBe(90);
    expect(maxEssence(a.player.aperture)).toBe(90);
    expect(maxEssence(d.player.aperture)).toBe(30);
    expect(maxEssence(a.player.aperture) / maxEssence(d.player.aperture)).toBeCloseTo(3, 10);
  });
});

describe('§30-3 真元品质影响实际资源使用', () => {
  it('higher quality essence drives the same Gu for less, so a full pool yields more casts', () => {
    const initial = newEngine('B');
    goTo(initial, 'plaza');
    act.holdCeremony(initial);
    const middle = newEngine('B');
    goTo(middle, 'plaza');
    act.holdCeremony(middle);
    middle.player.aperture.subStage = 'middle';

    expect(qualityMultiplier(initial.player.aperture)).toBeCloseTo(1.0, 10);
    expect(qualityMultiplier(middle.player.aperture)).toBeCloseTo(1.15, 10);
    const costInitial = activationCostProbe(initial.player.aperture, 9, 1);
    const costMiddle = activationCostProbe(middle.player.aperture, 9, 1);
    expect(costMiddle).toBeLessThan(costInitial);
    // Same pool of 70 essence: quality decides how many moon blades it buys.
    const casts = (pool: number, cost: number): number => Math.floor(pool / cost);
    expect(casts(70, costMiddle)).toBeGreaterThan(casts(70, costInitial));
    // Driving a Gu above one's own rank costs far more.
    expect(activationCostProbe(initial.player.aperture, 18, 2)).toBeCloseTo(18 * 2.5, 10);
  });
});

describe('§30-4 修行消耗及突破正确', () => {
  it('wall washing spends essence, fills the wall, and breakthrough advances the sub-stage', () => {
    const e = newEngine('C');
    goTo(e, 'plaza');
    act.holdCeremony(e);
    const ap = e.player.aperture;
    ap.essence = maxEssence(ap);
    const before = ap.essence;
    expect(nourishWall(ap).ok).toBe(true);
    expect(before - ap.essence).toBeCloseTo(10, 10);
    expect(ap.wallProgress).toBeGreaterThan(0);
    expect(canBreakthrough(ap, 0).ok).toBe(false);

    for (let i = 0; i < 40 && ap.wallProgress < 100; i++) {
      if (ap.essence < 10) ap.essence = maxEssence(ap);
      nourishWall(ap);
    }
    expect(ap.wallProgress).toBe(100);
    ap.essence = maxEssence(ap) * 0.1;
    expect(canBreakthrough(ap, 0).ok).toBe(false);
    ap.essence = maxEssence(ap);
    expect(breakthrough(ap, 0).ok).toBe(true);
    expect(ap.subStage).toBe('middle');
    expect(ap.wallProgress).toBe(0);
  });

  it('killing grants no cultivation progress whatsoever', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const ap = e.player.aperture;
    ap.wallProgress = 7;
    ap.essence = maxEssence(ap);
    const dummy = e.combat.add({ id: 'boar_t', name: '野猪', team: 'wild', isBeast: true, hp: 1, x: LAB.x, z: LAB.z + 3 });
    e.combat.applyDamage(dummy, 999, 'true', PLAYER_ID);
    expect(dummy.alive).toBe(false);
    expect(ap.wallProgress).toBe(7);
    expect(stageIndex(ap)).toBe(0);
    expect(e.gu.refinedOf(PLAYER_ID).length).toBe(2);
  });
});

describe('§30-5 元石具有货币和修行双重用途', () => {
  it('stones buy goods and, when held, restore essence', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const ap = e.player.aperture;
    ap.essence = 0;
    const before = e.inv.stones(e.player.inventory);
    const r = act.absorbCarriedStones(e, 2);
    expect(r.used).toBe(2);
    // The moments spent holding the stones also let a little essence regenerate naturally.
    expect(ap.essence).toBeGreaterThanOrEqual(24);
    expect(ap.essence).toBeLessThan(24.5);
    expect(e.inv.stones(e.player.inventory)).toBe(before - 2);

    goTo(e, 'shop', 2, 2);
    const stones = e.inv.stones(e.player.inventory);
    const petals = e.inv.count(e.player.inventory, 'moon_orchid_petal');
    const bought = act.buy(e, 'shopkeeper', 'moon_orchid_petal', 2);
    expect(bought.ok).toBe(true);
    expect(e.inv.count(e.player.inventory, 'moon_orchid_petal')).toBe(petals + 2);
    expect(e.inv.stones(e.player.inventory)).toBe(stones - bought.total);
    expect(e.inv.stones(e.character('shopkeeper')!.inventory)).toBeGreaterThanOrEqual(120);
  });
});

describe('§30-6/7 蛊虫必须炼化，未炼化不可催动', () => {
  it('an unrefined Gu cannot be activated; refinement takes sessions, essence and time', () => {
    const e = newEngine('C');
    goTo(e, 'plaza');
    act.holdCeremony(e);
    goTo(e, 'academy');
    const taken = act.takeStarterGu(e, 'moonlight_gu');
    expect(taken.ok).toBe(true);
    const inst = e.gu.get(taken.instanceId!)!;
    expect(inst.ownerId).toBe(PLAYER_ID);
    expect(inst.refinedProgress).toBe(0);

    teleport(e, LAB.x, LAB.z);
    act.absorbCarriedStones(e, e.inv.stones(e.player.inventory));
    const essence = e.player.aperture.essence;
    const attempt = e.combat.tryActivate(PLAYER_ID, inst.instanceId, LAB.x, LAB.z + 5);
    expect(attempt.ok).toBe(false);
    expect(attempt.reason).toContain('炼化未成');
    expect(e.player.aperture.essence).toBe(essence);
    expect(e.combat.projectiles.length).toBe(0);

    const day = e.clock.day;
    const hour = e.clock.hour;
    let sessions = 0;
    while (inst.refinedProgress < 100 && sessions < 12) {
      expect(act.refineGuSession(e, inst.instanceId).ok).toBe(true);
      sessions += 1;
    }
    expect(sessions).toBe(4);
    expect(inst.refinedProgress).toBe(100);
    const elapsed = (e.clock.day - day) * 24 + e.clock.hour - hour;
    expect(elapsed).toBeCloseTo(8, 6);
    expect(e.player.aperture.essence).toBeLessThan(essence);
    expect(e.combat.tryActivate(PLAYER_ID, inst.instanceId, LAB.x, LAB.z + 5).ok).toBe(true);
  });

  it('a Gu that belongs to someone else cannot be driven', () => {
    const e = newEngine('C');
    const fangyuanGu = e.gu.ownedBy('academy_elder')[0];
    expect(fangyuanGu).toBeTruthy();
    const check = e.gu.canActivate(fangyuanGu.instanceId, PLAYER_ID, e.player.aperture);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('尚未炼化归属');
  });
});

describe('§30-8 喂养系统影响蛊虫状态', () => {
  it('a Gu hungers over days, weakens, dies without food, and recovers when fed its own food', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const moon = e.gu.ownedBy(PLAYER_ID).find((g) => g.definitionId === 'moonlight_gu')!;
    expect(e.gu.status(moon)).toBe('healthy');
    // Wrong food does nothing.
    const wrong = e.gu.feed(moon.instanceId, PLAYER_ID, e.player.inventory, e.inv);
    expect(wrong.ok).toBe(false);

    for (let d = 0; d < 3; d++) e.gu.dailyTick();
    expect(moon.satiety).toBeCloseTo(25, 6);
    expect(e.gu.status(moon)).toBe('hungry');
    expect(e.gu.satietyMultiplier(moon)).toBeCloseTo(0.85, 6);

    e.inv.add(e.player.inventory, 'moon_orchid_petal', 1, 'test');
    expect(e.gu.feed(moon.instanceId, PLAYER_ID, e.player.inventory, e.inv).ok).toBe(true);
    expect(moon.satiety).toBeCloseTo(85, 6);
    expect(e.inv.count(e.player.inventory, 'moon_orchid_petal')).toBe(0);

    for (let d = 0; d < 12 && moon.alive; d++) e.gu.dailyTick();
    expect(moon.alive).toBe(false);
    expect(e.gu.status(moon)).toBe('dead');
    const check = e.gu.canActivate(moon.instanceId, PLAYER_ID, e.player.aperture);
    expect(check.ok).toBe(false);
  });
});

describe('§30-9/10 催动消耗真元，蛊虫能力真实参与战斗', () => {
  it('a moon blade costs essence, flies, and damages its target', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const moon = e.gu.ownedBy(PLAYER_ID).find((g) => g.definitionId === 'moonlight_gu')!;
    e.player.aperture.essence = maxEssence(e.player.aperture);
    const target = e.combat.add({ id: 'dummy', name: '木桩', team: 'hostile', hp: 1000, x: LAB.x, z: LAB.z + 8 });
    const before = e.player.aperture.essence;
    const hpBefore = target.hp;
    fireAndResolve(e, moon.instanceId, LAB.x, LAB.z + 8);
    const spent = before - e.player.aperture.essence;
    expect(spent).toBeGreaterThan(8.9);
    expect(spent).toBeLessThanOrEqual(9);
    expect(target.hp).toBeLessThan(hpBefore);
    expect(hpBefore - target.hp).toBeCloseTo(22, 5);
    // Wearing: every activation costs the Gu a little of its life.
    expect(moon.health).toBeLessThan(100);
    // An empty aperture cannot fire.
    e.player.aperture.essence = 0;
    expect(e.combat.tryActivate(PLAYER_ID, moon.instanceId, LAB.x, LAB.z + 8).ok).toBe(false);
  });

  it('a defence Gu really reduces incoming damage', () => {
    const bare = awakenedPlayerWith('C', 'copper_skin_gu');
    const shielded = awakenedPlayerWith('C', 'jade_skin_gu');
    const jade = shielded.gu.ownedBy(PLAYER_ID).find((g) => g.definitionId === 'jade_skin_gu')!;
    shielded.combat.tryActivate(PLAYER_ID, jade.instanceId, LAB.x, LAB.z);
    frames(shielded, 0.6);
    const hitBare = bare.combat.applyDamage(bare.playerFighter!, 40, 'physical', null) ;
    const hitShielded = shielded.combat.applyDamage(shielded.playerFighter!, 40, 'physical', null);
    expect(hitShielded).toBeLessThan(hitBare * 0.7);
    expect(shielded.combat.applyDamage(shielded.playerFighter!, 40, 'moon', null)).toBeLessThan(hitBare * 0.8);
  });

  it('higher rank suppresses lower rank; a dodge grants invulnerability frames', () => {
    const low = awakenedPlayerWith('C', 'copper_skin_gu');
    const highRanker = low.combat.add({ id: 'dummy', name: '二转蛊师', team: 'hostile', hp: 1000, rankPower: 2.25, x: LAB.x, z: LAB.z + 8 });
    const previewUp = low.combat.computeDamage(low.playerFighter!, highRanker, 20, 'physical');
    const previewDown = low.combat.computeDamage(highRanker, low.playerFighter!, 20, 'physical');
    expect(previewDown.amount).toBeGreaterThan(previewUp.amount * 2);

    low.combat.tryDodge(PLAYER_ID, 1, 0);
    const dodged = low.combat.applyDamage(low.playerFighter!, 50, 'physical', highRanker.id);
    expect(dodged).toBe(0);
    expect(low.playerFighter!.hp).toBe(low.playerFighter!.maxHp);
  });

  it('a neutral beast can only be struck by the player, then turns hostile', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const boar = e.spawnBoar(LAB.x, LAB.z + 3);
    const bystandingClan = e.combat.add({ id: 'clan_t', name: '族人', team: 'clan', hp: 100, x: LAB.x + 2, z: LAB.z });
    expect(canStrike(bystandingClan, boar)).toBe(false);
    expect(e.combat.applyDamage(boar, 10, 'physical', bystandingClan.id)).toBe(0);
    expect(boar.team).toBe('wild');
    // 10 base × the rank multiplier of a Rank-1 initial master over a common beast (1.14).
    expect(e.combat.applyDamage(boar, 10, 'physical', PLAYER_ID)).toBeCloseTo(11.4, 6);
    expect(boar.team).toBe('beast');
    expect(boar.targetId).toBe(PLAYER_ID);
  });
});

describe('§30-11 蛊虫交易正确转移所有权', () => {
  it('buying a live Gu moves it to the buyer unrefined; a vital Gu can never be sold', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    e.inv.add(e.player.inventory, PRIMEVAL_STONE, 60, 'test');
    e.caravanLeaderVisible = true;
    const seller = e.character('caravan_leader')!;
    const forSale = e.gu.ownedBy(seller.id).find((g) => g.definitionId === 'copper_skin_gu')!;
    const stones = e.inv.stones(e.player.inventory);
    const r = act.buyLiveGu(e, seller.id, forSale.instanceId);
    expect(r.ok).toBe(true);
    expect(forSale.ownerId).toBe(PLAYER_ID);
    expect(forSale.refinedProgress).toBe(0);
    expect(e.gu.ownedBy(seller.id).some((g) => g.instanceId === forSale.instanceId)).toBe(false);
    expect(e.inv.stones(e.player.inventory)).toBe(stones - 28);
    expect(e.inv.stones(seller.inventory)).toBeGreaterThanOrEqual(400);

    const moon = e.gu.ownedBy(PLAYER_ID).find((g) => g.definitionId === 'moonlight_gu')!;
    expect(act.setVitalGu(e, moon.instanceId).ok).toBe(true);
    expect(e.gu.transfer(moon.instanceId, 'academy_elder').ok).toBe(false);
    expect(moon.ownerId).toBe(PLAYER_ID);
    expect(e.auditAll()).toEqual([]);
  });
});

describe('§30-12 炼蛊正确消耗材料', () => {
  it('refinement always consumes materials and essence; success yields an unrefined Gu', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    teleport(e, landmark('guChamber').x, landmark('guChamber').z + 2);
    e.player.aperture.essence = maxEssence(e.player.aperture);
    e.refinement.addAttainment(PLAYER_ID, 100);
    e.inv.add(e.player.inventory, 'moonflower_bud', 3, 'test');
    e.inv.add(e.player.inventory, 'moonlight_grass_seed', 1, 'test');
    const chance = e.refinement.chance(PLAYER_ID, getRecipe('recipe_moonlight'), true, false, e.player.aperture);
    expect(chance.total).toBeCloseTo(0.96, 6);
    const stonesBefore = e.inv.stones(e.player.inventory);
    const r = act.refineRecipe(e, 'recipe_moonlight', false);
    expect(r.ok).toBe(true);
    expect(r.success).toBe(true);
    expect(e.inv.count(e.player.inventory, 'moonflower_bud')).toBe(0);
    expect(e.inv.count(e.player.inventory, 'moonlight_grass_seed')).toBe(0);
    expect(e.inv.stones(e.player.inventory)).toBe(stonesBefore);
    expect(e.gu.ownedBy(PLAYER_ID).filter((g) => g.definitionId === 'moonlight_gu').length).toBe(2);
    expect(e.gu.ownedBy(PLAYER_ID).filter((g) => g.definitionId === 'moonlight_gu').some((g) => g.refinedProgress === 0)).toBe(true);
    expect(e.auditAll()).toEqual([]);
  });

  it('a failed refinement destroys the input Gu and keeps the materials spent', () => {
    const e = awakenedPlayerWith('C', 'little_light_gu');
    teleport(e, landmark('guChamber').x, landmark('guChamber').z + 2);
    e.player.aperture.essence = maxEssence(e.player.aperture);
    e.inv.add(e.player.inventory, 'fine_moon_orchid', 4, 'test');
    e.refinement.learn(PLAYER_ID, 'recipe_moon_edge', 1);
    // Enough attainment to be allowed to try; chance is then 0.35 + 0.03 + 0.25 + 0.10 = 0.73.
    e.refinement.addAttainment(PLAYER_ID, 10);
    // Attainment 0 → chance 0.35 + 0.25 + 0.1 = 0.70. Every attempt consumes its Gu, so each round
    // supplies fresh ones, a fresh orchid and a full aperture until a failure is observed.
    let failed = false;
    for (let i = 0; i < 80 && !failed; i++) {
      if (!e.gu.ownedBy(PLAYER_ID).some((g) => g.definitionId === 'moonlight_gu' && g.alive)) {
        e.gu.spawn('moonlight_gu', PLAYER_ID, 'storage', 'test')!.refinedProgress = 100;
      }
      if (!e.gu.ownedBy(PLAYER_ID).some((g) => g.definitionId === 'little_light_gu' && g.alive)) {
        e.gu.spawn('little_light_gu', PLAYER_ID, 'storage', 'test')!.refinedProgress = 100;
      }
      e.inv.add(e.player.inventory, 'fine_moon_orchid', 1, 'test');
      e.player.aperture.essence = maxEssence(e.player.aperture);
      const r = act.refineRecipe(e, 'recipe_moon_edge', false);
      expect(r.ok).toBe(true);
      if (!r.success) {
        failed = true;
        expect(e.gu.ownedBy(PLAYER_ID).some((g) => g.definitionId === 'moonlight_gu' && g.alive)).toBe(false);
        expect(e.gu.ownedBy(PLAYER_ID).some((g) => g.definitionId === 'little_light_gu' && g.alive)).toBe(false);
        // The attempt's own orchid is gone; the four set aside at the start were never touched.
        expect(e.inv.count(e.player.inventory, 'fine_moon_orchid')).toBe(4);
      }
    }
    expect(failed).toBe(true);
    expect(e.auditAll()).toEqual([]);
  });

  it('every term of the success chance is visible and explainable', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const inChamber = e.refinement.chance(PLAYER_ID, getRecipe('recipe_moonlight'), true, false, e.player.aperture);
    const outside = e.refinement.chance(PLAYER_ID, getRecipe('recipe_moonlight'), false, false, e.player.aperture);
    expect(inChamber.environment).toBeCloseTo(0.1, 6);
    expect(outside.environment).toBe(0);
    expect(inChamber.total - outside.total).toBeCloseTo(0.1, 6);
    e.refinement.addAttainment(PLAYER_ID, 50);
    const trained = e.refinement.chance(PLAYER_ID, getRecipe('recipe_moonlight'), false, false, e.player.aperture);
    expect(trained.attainment).toBeCloseTo(0.15, 6);
  });
});

describe('§30-13/14 NPC 遵循同样的规则并能独立活动与交易', () => {
  it('over twenty days NPCs feed their Gu, trade through the ledger and change what they do', () => {
    const e = newEngine('C');
    goTo(e, 'plaza');
    act.holdCeremony(e);
    const actionsSeen = new Set<string>();
    for (let i = 0; i < 20 * 48; i++) {
      e.advanceHours(0.5);
      for (const npc of e.characters.values()) if (!npc.isPlayer && npc.action.reason) actionsSeen.add(npc.action.type);
    }
    expect(e.clock.day).toBeGreaterThanOrEqual(21);
    expect(actionsSeen.has('cultivate')).toBe(true);
    expect(actionsSeen.has('forage') || actionsSeen.has('trade')).toBe(true);

    const traded = e.inv.recent(4000).filter((x) => x.ownerId === 'fangyuan' || x.ownerId === 'hunter');
    expect(traded.length).toBeGreaterThan(0);
    // Students advance by washing their own walls, exactly like the player.
    expect(stageIndex(e.character('fangzheng')!.aperture)).toBeGreaterThanOrEqual(1);
    expect(e.auditAll()).toEqual([]);
  });

  it('an NPC starves its Gu when it cannot get food', () => {
    const e = newEngine('C');
    const hunter = e.character('hunter')!;
    const boarGu = e.gu.ownedBy(hunter.id).find((g) => g.definitionId === 'white_boar_gu')!;
    // Strip the hunter of meat and keep him from acting.
    e.inv.remove(hunter.inventory, 'boar_meat', e.inv.count(hunter.inventory, 'boar_meat'), 'test');
    hunter.alive = false;
    for (let d = 0; d < 14 && boarGu.alive; d++) e.gu.dailyTick();
    expect(boarGu.alive).toBe(false);
  });

  it('what an NPC does not know never leaks: the player taking the inheritance unseen stays secret', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    e.inheritance.discoverSite(PLAYER_ID);
    e.inheritance.state.doorOpen = true;
    e.inheritance.state.guardianDefeated = true;
    // Nobody within sight: every character is at home doing nothing.
    for (const npc of e.characters.values()) {
      if (npc.isPlayer) continue;
      npc.pos = { ...npc.home };
      npc.action = { type: 'idle', startedDay: e.clock.day, hoursLeft: 4, reason: '', targetPos: null };
    }
    goTo(e, 'vase');
    expect(act.claimInheritance(e).ok).toBe(true);
    for (const npc of e.characters.values()) {
      if (npc.isPlayer) continue;
      expect(npc.knownFacts).not.toContain(FACT_SAW_CLAIM);
    }
    // ... but once someone sees it, the clan may hear of it.
    const e2 = awakenedPlayerWith('C', 'copper_skin_gu');
    e2.inheritance.discoverSite(PLAYER_ID);
    e2.inheritance.state.doorOpen = true;
    e2.inheritance.state.guardianDefeated = true;
    goTo(e2, 'vase');
    const witnessNpc = e2.character('gu_shizhu')!;
    witnessNpc.pos = { x: e2.player.pos.x + 2, z: e2.player.pos.z + 2 };
    expect(act.claimInheritance(e2).ok).toBe(true);
    expect(witnessNpc.knownFacts).toContain(FACT_SAW_CLAIM);
  });
});

describe('§30-15 死亡、存档和加载具有一致结果', () => {
  it('a save restored into a fresh engine continues to exactly the same state', () => {
    const e = newEngine('B');
    goTo(e, 'plaza');
    act.holdCeremony(e);
    goTo(e, 'academy');
    act.takeStarterGu(e, 'vitality_leaf_gu');
    act.absorbCarriedStones(e, e.inv.stones(e.player.inventory));
    act.refineGuSession(e, e.chapter.starterGu!);
    act.meditate(e, 6, false);
    goTo(e, 'shop', 2, 2);
    act.buy(e, 'shopkeeper', 'moon_orchid_petal', 1);

    const text = saveToString(e);
    const fresh = new GameEngine(999);
    applySave(fresh, loadOrThrow(text));
    expect(fresh.auditProblems).toEqual([]);

    const snap = (x: GameEngine): string =>
      JSON.stringify({
        clock: [x.clock.day, x.clock.hour],
        player: x.player.aperture,
        pos: x.player.pos,
        chars: [...x.characters.values()].map((c) => [c.id, c.alive, Math.round(c.hp * 100) / 100, Math.round(c.pos.x * 100), Math.round(c.pos.z * 100), c.inventory, c.action.type, c.aperture.wallProgress, c.aperture.essence]),
        gu: x.gu.all().map((g) => [g.instanceId, g.ownerId, g.refinedProgress, Math.round(g.satiety * 100), g.alive]),
        nodes: x.resources.nodes.map((n) => Math.round(n.amount * 10000) / 10000),
        wolves: x.wolves.state,
      });
    expect(snap(fresh)).toBe(snap(e));

    const continueRun = (x: GameEngine): void => {
      for (let i = 0; i < 6 * 48; i++) x.advanceHours(0.5);
      act.meditate(x, 4, true);
    };
    continueRun(e);
    continueRun(fresh);
    expect(snap(fresh)).toBe(snap(e));
    expect(e.auditAll()).toEqual([]);
    expect(fresh.auditAll()).toEqual([]);
  });

  it('a tampered save is rejected', () => {
    const e = newEngine('C');
    const text = saveToString(e);
    const parsed = JSON.parse(text) as { payload: string };
    const altered = JSON.parse(parsed.payload) as { wildBoars: number };
    altered.wildBoars = 999;
    const tampered = JSON.stringify({ ...parsed, payload: JSON.stringify(altered) });
    const r = loadFromString(tampered);
    expect(r.ok).toBe(false);
  });

  it('death is final for the body and consistent with the save', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    e.combat.applyDamage(e.playerFighter!, 9999, 'true', null);
    expect(e.player.alive).toBe(false);
    expect(e.player.hp).toBe(0);
    const fresh = new GameEngine(1);
    applySave(fresh, loadOrThrow(saveToString(e)));
    expect(fresh.player.alive).toBe(false);
  });
});

describe('§30-16 不存在严重资源复制漏洞', () => {
  it('a buy/sell loop never mints stones, and twenty days of world simulation stay balanced', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    goTo(e, 'shop', 2, 2);
    e.inv.add(e.player.inventory, PRIMEVAL_STONE, 200, 'test');
    const start = e.inv.stones(e.player.inventory);
    for (let i = 0; i < 20; i++) {
      act.buy(e, 'shopkeeper', 'moon_orchid_petal', 1);
      act.sell(e, 'shopkeeper', 'moon_orchid_petal', 1);
    }
    expect(e.inv.stones(e.player.inventory)).toBeLessThan(start);
    expect(e.auditAll()).toEqual([]);

    const world = newEngine('C');
    goTo(world, 'plaza');
    act.holdCeremony(world);
    for (let i = 0; i < 20 * 48; i++) world.advanceHours(0.5);
    expect(world.auditAll()).toEqual([]);
    for (const c of world.characters.values()) {
      for (const [id, qty] of Object.entries(c.inventory.items)) expect(qty, `${c.id}/${id}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('the ledger detects stock changed outside it', () => {
    const e = newEngine('C');
    e.player.inventory.items[PRIMEVAL_STONE] += 50;
    expect(e.auditAll().length).toBeGreaterThan(0);
  });

  it('an immortal Gu exists at most once in the world', () => {
    const e = newEngine('C');
    const def = { ...GU_BY_ID.get('moonlight_gu')!, id: 'immortal_test', name: '测试仙蛊', isImmortalGu: true };
    registerGuDefinition(def);
    try {
      const first = e.gu.spawn('immortal_test', PLAYER_ID, 'storage', 'test');
      const second = e.gu.spawn('immortal_test', 'academy_elder', 'storage', 'test');
      expect(first).not.toBeNull();
      expect(second).toBeNull();
      expect(e.gu.countAlive('immortal_test')).toBe(1);
    } finally {
      unregisterGuDefinition('immortal_test');
    }
  });
});

describe('§30-17 世界事件能够触发并改变状态', () => {
  it('the beast tide gathers, advances, assaults the gate and resolves', () => {
    const e = newEngine('C');
    goTo(e, 'guyue_gate', 0, 4);
    const start = e.wolves.startDay;
    const phases = new Set<string>();
    while (e.wolves.phase !== 'repelled' && e.wolves.phase !== 'breached' && e.clock.day < start + 3) {
      e.advanceHours(1);
      phases.add(e.wolves.phase);
    }
    expect(phases.has('gathering')).toBe(true);
    expect(phases.has('advancing')).toBe(true);
    expect(phases.has('assaulting')).toBe(true);
    expect(['repelled', 'breached']).toContain(e.wolves.phase);
    expect(e.chapter.tideOutcome).not.toBe('pending');
    expect(e.auditAll()).toEqual([]);
  });

  it('the caravan arrives on schedule and shifts what can be bought', () => {
    const e = newEngine('C');
    expect(e.caravanLeaderVisible).toBe(false);
    while (!e.caravanLeaderVisible && e.clock.day < 12) e.advanceHours(1);
    expect(e.caravanLeaderVisible).toBe(true);
    expect(e.clock.day).toBe(e.caravan.firstDay);
    const quote = e.economy.buyPrice('fine_jade', 'caravan_leader', e.player);
    expect(quote.stock).toBeGreaterThan(0);
  });

  it('prices respond to stock and demand', () => {
    const e = awakenedPlayerWith('C', 'copper_skin_gu');
    const full = e.economy.buyPrice('moon_orchid_petal', 'shopkeeper', e.player).unit;
    const seller = e.character('shopkeeper')!;
    e.inv.remove(seller.inventory, 'moon_orchid_petal', e.inv.count(seller.inventory, 'moon_orchid_petal') - 1, 'test');
    const scarce = e.economy.buyPrice('moon_orchid_petal', 'shopkeeper', e.player).unit;
    expect(scarce).toBeGreaterThan(full);
    e.economy.setDemand('moon_orchid_petal', 1.5);
    expect(e.economy.buyPrice('moon_orchid_petal', 'shopkeeper', e.player).unit).toBeGreaterThanOrEqual(scarce);
  });

  it('an NPC can reach the inheritance first, and it stays taken', () => {
    const e = newEngine('C');
    for (let i = 0; i < 22 * 48 && !e.inheritance.isClaimed(); i++) e.advanceHours(0.5);
    expect(e.inheritance.isClaimed()).toBe(true);
    expect(e.inheritance.state.claimedBy).toBe('fangyuan');
    expect(e.gu.ownedBy('fangyuan').map((g) => g.definitionId).sort()).toEqual(['earth_store_flower_gu', 'liquor_worm', 'moonlight_gu', 'white_boar_gu']);
    e.inheritance.discoverSite(PLAYER_ID);
    e.inheritance.state.doorOpen = true;
    goTo(e, 'vase');
    expect(act.claimInheritance(e).ok).toBe(false);
  });
});

describe('§30-18 玩家可以完成首章全部流程', () => {
  it('ceremony → first Gu → refine → vital Gu → training → middle stage → trade → inheritance → tide → rank 2', () => {
    const e = newEngine('C');
    const ap = e.player.aperture;

    goTo(e, 'plaza');
    expect(act.holdCeremony(e).ok).toBe(true);
    goTo(e, 'academy');
    expect(act.takeStarterGu(e, 'moonlight_gu').ok).toBe(true);
    const starterId = e.chapter.starterGu!;
    act.absorbCarriedStones(e, e.inv.stones(e.player.inventory));
    for (let i = 0; i < 4; i++) {
      if (ap.essence < 10) act.meditate(e, 6, false);
      expect(act.refineGuSession(e, starterId).ok).toBe(true);
    }
    expect(e.gu.get(starterId)!.refinedProgress).toBe(100);
    expect(act.setVitalGu(e, starterId).ok).toBe(true);
    expect(ap.vitalGuId).toBe(starterId);

    // Academy: five moon blades into the straw puppets.
    expect(act.startTraining(e).ok).toBe(true);
    goTo(e, 'academy', 1, 1);
    for (let i = 0; i < 5; i++) {
      // Striking a target leaves the body keyed up for a few breaths; rest is possible only after that.
      frames(e, 7.2);
      // Resting refills the essence; meditating would spend it on the wall instead.
      for (let rests = 0; ap.essence < 12 && rests < 8; rests++) act.restUntil(e, (e.clock.hour + 6) % 24);
      expect(ap.essence).toBeGreaterThanOrEqual(9);
      const puppet = e.combat.get(`puppet_${(i % 3) + 1}`)!;
      fireAndResolve(e, starterId, puppet.x, puppet.z);
    }
    expect(e.chapter.trainingHits).toBe(5);
    expect(e.chapter.trainingDone).toBe(true);

    // A real trade.
    goTo(e, 'shop', 2, 2);
    expect(act.buy(e, 'shopkeeper', 'moon_orchid_petal', 1).ok).toBe(true);
    expect(e.chapter.firstTrade).toBe(true);

    // The inheritance, found by exploration.
    e.inheritance.discoverSite(PLAYER_ID);
    goTo(e, 'fissure', 2, 2);
    const guardian = e.spawnGuardian();
    e.combat.applyDamage(guardian, 999, 'true', PLAYER_ID);
    expect(e.inheritance.state.guardianDefeated).toBe(true);
    goTo(e, 'stoneDoor', 0, 4);
    expect(act.tryDoor(e, 0).ok).toBe(false);
    expect(act.tryDoor(e, 1).ok).toBe(true);
    goTo(e, 'vase');
    const claim = act.claimInheritance(e);
    expect(claim.ok).toBe(true);
    expect(claim.guIds.length).toBe(3);
    goTo(e, 'academy', 2, 2);
    expect(act.reportInheritance(e).ok).toBe(true);

    // Cultivate with a helper that meditates and breaks through whenever the wall is full.
    const cultivateTo = (rank: number, sub: string, maxDays: number): void => {
      let days = 0;
      while (!(ap.rank === rank && ap.subStage === sub) && days < maxDays) {
        act.meditate(e, 12, true);
        days += 0.5;
        if (ap.wallProgress >= 100) act.attemptBreakthrough(e);
      }
    };
    cultivateTo(1, 'middle', 30);
    expect(ap.subStage).toBe('middle');

    // Survive the tide at the gate, fighting.
    goTo(e, 'guyue_gate', 0, 6);
    while (e.wolves.phase !== 'assaulting' && e.clock.day < e.wolves.startDay + 1) {
      if (ap.wallProgress >= 100) act.attemptBreakthrough(e);
      act.meditate(e, 2, true);
    }
    expect(e.wolves.phase).toBe('assaulting');
    let guard = 0;
    while (e.chapter.tideOutcome === 'pending' && guard < 4000) {
      guard += 1;
      e.tickRealtime(0.5);
      for (const c of [...e.combat.combatants.values()]) {
        if (c.alive && (c.id.startsWith('wolf_') || c.id === 'alpha')) e.combat.applyDamage(c, 60, 'true', PLAYER_ID);
      }
      if (e.wolves.alphaHp > 0 && guard % 20 === 0) e.wolves.alphaHp = Math.max(0, e.wolves.alphaHp - 80);
    }
    expect(e.chapter.tideOutcome).toBe('repelled');
    expect(e.wolves.state.playerKills).toBeGreaterThan(0);

    cultivateTo(2, 'initial', 80);
    expect(ap.rank).toBe(2);
    expect(ap.subStage).toBe('initial');
    expect(e.chapter.rank2).toBe(true);
    expect(e.chapter.complete).toBe(true);
    expect(e.chapter.stage).toBe('complete');
    expect(e.auditAll()).toEqual([]);
    expect(e.player.alive).toBe(true);
  });
});

describe('§31 地面通行性只排除真正的障碍', () => {
  it('uses the visible plaza surface at feet, including the diagonal edge and the lower tread', () => {
    const { x, z } = landmark('plaza');
    const base = heightAt(x, z);
    expect(walkSurfaceAt(x, z + 6)).toBeCloseTo(base + 0.40, 5);
    expect(walkSurfaceAt(x + 4.55, z + 4.55)).toBeCloseTo(base + 0.36, 5);
    expect(walkSurfaceAt(x + 7.5, z)).toBeCloseTo(Math.max(base + 0.20, heightAt(x + 7.5, z)), 5);
    expect(walkSurfaceAt(x + 15, z)).toBe(heightAt(x + 15, z));
  });

  it('灵泉洞的岩壁只阻挡洞外那一圈，远离灵泉的地面处处可走', () => {
    const a = landmark('springAltar');
    // 泉池高台
    expect(grottoBlocked(a.x + 2, a.z)).toBe(true);
    // 洞内空地
    expect(grottoBlocked(a.x + 8, a.z + 2)).toBe(false);
    // 洞壁岩体：在洞内空地之外，又不在进洞的走廊上
    expect(grottoBlocked(a.x + 12, a.z + 6)).toBe(true);
    expect(grottoBlocked(a.x, a.z + 13)).toBe(true);
    // 从洞口进来的路
    expect(grottoBlocked(a.x, a.z - 12)).toBe(false);
    expect(grottoBlocked(a.x + 1.5, a.z - 9)).toBe(false);
    // 远离灵泉的各地：开阔地面，不受洞窟影响
    for (const id of ['plaza', 'academy', 'bridge', 'stoneDoor', 'villageSquare', 'guyue_gate'] as const) {
      const l = landmark(id);
      expect(grottoBlocked(l.x, l.z), id).toBe(false);
    }
    // 村寨、学堂、寨门这些平地确实可以站人
    for (const id of ['plaza', 'academy', 'villageSquare', 'guyue_gate'] as const) {
      const l = landmark(id);
      expect(isWalkable(l.x, l.z), id).toBe(true);
    }
  });
});
