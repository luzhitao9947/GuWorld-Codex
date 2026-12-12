// src/engine/playerActions.ts
// Everything the player can do, expressed as functions over the engine. The UI and the render layer only
// call these; each one checks its own preconditions and reports a plain-language reason on failure.

import { getGu } from '../data/guDefinitions';
import { getItem, PRIMEVAL_STONE } from '../data/items';
import type { CustomMoveSpec } from '../data/killerMoves';
import { RECIPES_BY_FRAGMENT, getRecipe } from '../data/recipes';
import type { AptitudeGrade } from '../data/types';
import type { TradeResult } from './factionEconomy';
import { absorbStones, awakenAperture, breakthrough, canBreakthrough, purifyEssence, RANK_UP_STONES, useStabilizingPowder } from './aperture';
import { maxHpFor, rankPowerOf, type CharacterState } from './character';
import { dist2, isBound } from './combat';
import { FACT_SAW_CLAIM, PLAYER_ID, type GameEngine } from './gameEngine';
import { DOOR_CHOICES, LORE_FACT } from './inheritance';
import { landmark } from './terrain';
import { ENROLLMENT_STONES, FELLOW_STUDENTS, STARTER_GU } from './worldSetup';

export interface ActionResult {
  ok: boolean;
  reason: string;
}

const SUBSTAGE_LABEL = ['初阶', '中阶', '高阶', '巅峰'];
const SUBSTAGE_ORDER = ['initial', 'middle', 'upper', 'peak'];

function stageLabel(ap: { rank: number; subStage: string }): string {
  return `${ap.rank}转${SUBSTAGE_LABEL[Math.max(0, SUBSTAGE_ORDER.indexOf(ap.subStage))]}`;
}

function fail(reason: string): ActionResult {
  return { ok: false, reason };
}

function near(e: GameEngine, x: number, z: number, radius: number): boolean {
  return dist2(e.player.pos.x, e.player.pos.z, x, z) <= radius;
}

function nearLandmark(e: GameEngine, id: string, radius: number): boolean {
  const l = landmark(id);
  return near(e, l.x, l.z, radius);
}

function syncPlayerBody(e: GameEngine): void {
  const f = e.playerFighter;
  if (!f) return;
  f.maxHp = e.player.maxHp;
  f.hp = Math.min(f.hp, f.maxHp);
  f.isGuMaster = e.player.aperture.awakened;
  f.rankPower = rankPowerOf(e.player.aperture);
}

/** A character can be talked to, sparred with or looted only when present and close. */
export function canReach(e: GameEngine, npcId: string, radius = 5): { npc: CharacterState | undefined; ok: boolean; reason: string } {
  const npc = e.character(npcId);
  if (!npc) return { npc: undefined, ok: false, reason: '查无此人' };
  if (npc.id === 'caravan_leader' && !e.caravanLeaderVisible) return { npc, ok: false, reason: '商队尚未到访' };
  if (!near(e, npc.pos.x, npc.pos.z, radius)) return { npc, ok: false, reason: '离得太远' };
  return { npc, ok: true, reason: '' };
}

/** Fixed killer moves become learnable once the Gu are refined and the recipes that make them are known. */
export function knownRecipeOutputs(e: GameEngine): string[] {
  return e.refinement
    .knownRecipes(PLAYER_ID)
    .filter((k) => k.recipe.guInputs.length > 0 && k.completeness >= 0.99)
    .map((k) => k.recipe.outputGu);
}

function refreshKillerMoves(e: GameEngine): void {
  e.killer.learnAvailable(PLAYER_ID, e.gu.refinedOf(PLAYER_ID).map((g) => g.definitionId), knownRecipeOutputs(e));
}

// ------------------------------------------------------------------ opening

/** The Hope Gu open the aperture at the plaza. Fellow students awaken at the same ceremony. */
export function holdCeremony(e: GameEngine): ActionResult & { grade?: AptitudeGrade; percent?: number } {
  if (e.chapter.ceremonyDone) return { ...fail('你已开窍') };
  if (!nearLandmark(e, 'plaza', 16)) return { ...fail('大典在前广场举行') };

  const ap = e.player.aperture;
  const grade = ap.aptitudeGrade;
  const percent = ap.aptitudePercent;
  awakenAperture(ap, grade, percent);
  ap.essence = e.maxEssence(ap) * 0.4;
  e.player.maxHp = maxHpFor(ap);
  syncPlayerBody(e);
  const fighter = e.playerFighter;
  if (fighter) fighter.hp = fighter.maxHp;

  e.awakenFellowStudents();

  e.chapter.ceremonyDone = true;
  e.advanceHours(1);
  e.refreshStage();
  return { ok: true, reason: '', grade, percent };
}

export function takeStarterGu(e: GameEngine, defId: string): ActionResult & { instanceId?: string } {
  if (!e.chapter.ceremonyDone) return { ...fail('尚未开窍') };
  if (e.chapter.starterGu) return { ...fail('入门蛊虫已经领过') };
  if (!(STARTER_GU as readonly string[]).includes(defId)) return { ...fail('族学只发四种入门蛊虫') };
  if (!nearLandmark(e, 'academy', 18) && !nearLandmark(e, 'guChamber', 14)) return { ...fail('到学堂或蛊室找家老领取') };
  const inst = e.gu.spawn(defId, PLAYER_ID, 'storage', '族学入门蛊虫');
  if (!inst) return { ...fail('蛊室中已无此蛊') };
  e.chapter.starterGu = inst.instanceId;
  e.player.hotbar = [inst.instanceId];
  e.refinement.grantClanBasics(PLAYER_ID);
  const clan = e.economy.faction('guyue');
  e.inv.transfer(clan.inventory, e.player.inventory, PRIMEVAL_STONE, ENROLLMENT_STONES, '入学例钱');
  const def = getGu(defId);
  e.addLog(`领得${def.name}。家老叮嘱：「蛊虫要吃${getItem(def.foodItemId).name}，饿久了会死。先打坐温养，把它炼化。」`, 'cultivation');
  e.refreshStage();
  return { ok: true, reason: '', instanceId: inst.instanceId };
}

// ------------------------------------------------------------------ Gu care

/** One refinement session (炼化): two hours and a little essence. */
export function refineGuSession(e: GameEngine, instId: string): ActionResult {
  const inst = e.gu.get(instId);
  if (!inst) return fail('并无此蛊');
  if (e.playerInCombat) return fail('战斗中无暇炼化');
  const r = e.gu.refine(instId, PLAYER_ID, e.player.aperture);
  if (!r.ok) return fail(r.reason);
  e.advanceHours(2);
  if (inst.refinedProgress >= 100) {
    e.addLog(`${getGu(inst.definitionId).name}炼化完成，已认你为主。`, 'cultivation');
    refreshKillerMoves(e);
  }
  return { ok: true, reason: '' };
}

export function feedGu(e: GameEngine, instId: string): ActionResult {
  const r = e.gu.feed(instId, PLAYER_ID, e.player.inventory, e.inv);
  return r.ok ? { ok: true, reason: '' } : fail(r.reason);
}

export function setVitalGu(e: GameEngine, instId: string): ActionResult {
  const inst = e.gu.get(instId);
  const r = e.gu.setVital(instId, PLAYER_ID);
  if (!r.ok || !inst) return fail(r.reason);
  e.player.aperture.vitalGuId = instId;
  e.chapter.vitalSet = true;
  e.addLog(`你与${getGu(inst.definitionId).name}性命相连，定它为本命蛊。`, 'cultivation');
  return { ok: true, reason: '' };
}

/** Sit and wash the aperture wall; optionally draw on carried stones when essence runs low. */
export function meditate(e: GameEngine, hours: number, useStones: boolean): ActionResult & { summary: string } {
  const ap = e.player.aperture;
  const fighter = e.playerFighter;
  if (!ap.awakened) return { ...fail('尚未开窍'), summary: '' };
  if (e.playerInCombat) return { ...fail('战斗中无法入定'), summary: '' };
  if (fighter && isBound(fighter)) return { ...fail('身被束缚'), summary: '' };
  const before = { essence: ap.essence, wall: ap.wallProgress, stones: e.inv.stones(e.player.inventory) };
  e.advanceHours(Math.min(24, Math.max(0.25, hours)), { cultivate: true, useStones });
  const summary = `真元 ${before.essence.toFixed(0)}→${ap.essence.toFixed(0)}　窍壁 ${before.wall.toFixed(0)}%→${ap.wallProgress.toFixed(0)}%　元石 ${before.stones}→${e.inv.stones(e.player.inventory)}`;
  return { ok: true, reason: '', summary };
}

/** Rest until the given clock hour. */
export function restUntil(e: GameEngine, hour: number): ActionResult {
  if (e.playerInCombat) return fail('战斗中无法休息');
  const hours = ((hour - e.clock.hour + 24) % 24) || 24;
  e.advanceHours(hours, { rest: true });
  return { ok: true, reason: '' };
}

/** Draw the essence out of carried stones. Each stone takes a moment of stillness. */
export function absorbCarriedStones(e: GameEngine, count: number): ActionResult & { used: number } {
  const ap = e.player.aperture;
  if (!ap.awakened) return { ...fail('尚未开窍'), used: 0 };
  if (e.playerInCombat) return { ...fail('战斗中须握石凝神（按住 R 键汲取）'), used: 0 };
  let used = 0;
  for (let i = 0; i < count; i++) {
    if (!e.inv.remove(e.player.inventory, PRIMEVAL_STONE, 1, '握石汲取真元')) break;
    if (absorbStones(ap, 1) === 0) {
      e.inv.add(e.player.inventory, PRIMEVAL_STONE, 1, '空窍已满，元石收回');
      break;
    }
    used += 1;
  }
  if (used > 0) e.advanceHours(used * 0.05);
  return { ok: true, reason: '', used };
}

export function attemptBreakthrough(e: GameEngine): ActionResult {
  const ap = e.player.aperture;
  if (e.playerInCombat) return fail('战斗中无法突破');
  const check = canBreakthrough(ap, e.inv.stones(e.player.inventory));
  if (!check.ok) return fail(check.reasons.join('；'));
  if (ap.subStage === 'peak' && !e.inv.remove(e.player.inventory, PRIMEVAL_STONE, RANK_UP_STONES, '冲转耗石')) return fail('冲转需五块元石支撑');
  const previousRank = ap.rank;
  const r = breakthrough(ap, e.inv.stones(e.player.inventory));
  if (!r.ok) return fail(r.reason);
  e.player.maxHp = maxHpFor(ap);
  syncPlayerBody(e);
  const fighter = e.playerFighter;
  if (fighter) fighter.hp = Math.min(fighter.maxHp, fighter.hp + 40);
  refreshKillerMoves(e);
  if (ap.rank > previousRank) {
    if (ap.rank === 2) {
      e.chapter.rank2 = true;
      e.addLog('空窍壁由光膜化为水膜，真元海尽转赤铁之色。你已是二转蛊师。', 'cultivation');
    }
  } else {
    e.addLog(`窍壁破开一线，你踏入${stageLabel(ap)}。`, 'cultivation');
  }
  e.advanceHours(1);
  e.refreshStage();
  return { ok: true, reason: '' };
}

/** Use a liquor worm outside combat to purify the essence for a day. */
export function useLiquorWorm(e: GameEngine, instId: string): ActionResult {
  const inst = e.gu.get(instId);
  if (!inst) return fail('并无此蛊');
  if (e.playerInCombat) return fail('酒虫吞吐需些时辰，战斗中来不及');
  const def = getGu(inst.definitionId);
  if (def.effect.kind !== 'purify') return fail('此蛊不能提纯真元');
  const ap = e.player.aperture;
  const check = e.gu.canActivate(instId, PLAYER_ID, ap);
  if (!check.ok) return fail(check.reason);
  ap.essence = Math.max(0, ap.essence - (check.cost ?? 0));
  const r = purifyEssence(ap, def.effect.steps, def.effect.durationHours);
  if (!r.ok) return fail(r.reason);
  e.gu.applyActivationWear(inst);
  e.advanceHours(0.5);
  e.addLog('酒虫吞吐一遭，空窍中的真元澄澈了一分。', 'cultivation');
  return { ok: true, reason: '' };
}

export function useMedicine(e: GameEngine, itemId: string): ActionResult {
  const fighter = e.playerFighter;
  if (!fighter) return fail('……');
  if (itemId === 'healing_salve') {
    if (!e.inv.remove(e.player.inventory, 'healing_salve', 1, '敷用伤药')) return fail('没有伤药');
    fighter.hp = Math.min(fighter.maxHp, fighter.hp + 35);
    return { ok: true, reason: '伤口敷上药，疼痛缓了下来。' };
  }
  if (itemId === 'stabilizing_powder') {
    if (!e.inv.remove(e.player.inventory, 'stabilizing_powder', 1, '服下稳窍散')) return fail('没有稳窍散');
    useStabilizingPowder(e.player.aperture);
    return { ok: true, reason: '空窍的胀痛平复了几分。' };
  }
  return fail('此物不可直接使用');
}

// ------------------------------------------------------------------ refinement

export function studyRecipe(e: GameEngine, recipeId: string, hours: number): ActionResult {
  const r = e.refinement.study(PLAYER_ID, recipeId, hours);
  if (!r.ok) return fail(r.reason);
  e.advanceHours(hours);
  return { ok: true, reason: r.reason };
}

export function inChamber(e: GameEngine): boolean {
  return nearLandmark(e, 'guChamber', 12);
}

/** Read a fragment or a jade slip: reveals the recipes written on it, still incomplete. */
export function studyFragment(e: GameEngine, itemId: string): ActionResult & { learned: string[] } {
  const entries = RECIPES_BY_FRAGMENT.filter((f) => f.itemId === itemId);
  if (entries.length === 0) return { ...fail('此物无可读蛊方'), learned: [] };
  const learned: string[] = [];
  for (const entry of entries) {
    const recipe = getRecipe(entry.recipeId);
    if (e.refinement.learn(PLAYER_ID, recipe.id, recipe.fragmentCompleteness ?? 0.5)) learned.push(recipe.name);
  }
  return { ok: true, reason: learned.length > 0 ? `读懂了${learned.join('、')}` : '这些蛊方你已经读过了', learned };
}

export function refineRecipe(e: GameEngine, recipeId: string, useCatalyst: boolean): ActionResult & { success: boolean; chance: number } {
  const recipe = getRecipe(recipeId);
  if (e.playerInCombat) return { ...fail('战斗中无法炼蛊'), success: false, chance: 0 };
  const chamber = inChamber(e);
  const ctx = { inventory: e.player.inventory, invsys: e.inv, gu: e.gu, aperture: e.player.aperture, inChamber: chamber };
  const chance = e.refinement.chance(PLAYER_ID, recipe, chamber, useCatalyst, e.player.aperture);
  const result = e.refinement.attempt(PLAYER_ID, recipeId, ctx, e.rng, useCatalyst);
  if (!result.ok) return { ...fail(result.reason), success: false, chance: chance.total };
  e.advanceHours(chamber ? 2 : 3);
  e.addLog(`${result.reason}（成算 ${(chance.total * 100).toFixed(0)}%）`, 'cultivation');
  refreshKillerMoves(e);
  return { ok: true, reason: result.reason, success: result.success, chance: chance.total };
}

export function designKillerMove(e: GameEngine, spec: Omit<CustomMoveSpec, 'id'>): ActionResult {
  const r = e.killer.designCustom(PLAYER_ID, spec, e.gu.refinedOf(PLAYER_ID).map((g) => g.definitionId));
  if (!r.ok) return fail(r.reasons.join('；'));
  e.addLog(`你参详出杀招「${spec.name}」。`, 'cultivation');
  return { ok: true, reason: '' };
}

// ------------------------------------------------------------------ world

export function harvest(e: GameEngine, nodeId: string, qty: number): ActionResult & { itemId: string; taken: number } {
  const node = e.resources.get(nodeId);
  if (!node) return { ...fail('此处无可采之物'), itemId: '', taken: 0 };
  if (!near(e, node.x, node.z, 5)) return { ...fail('离得太远'), itemId: node.itemId, taken: 0 };
  if (e.playerInCombat) return { ...fail('战斗中无暇采集'), itemId: node.itemId, taken: 0 };
  const taken = e.resources.harvest(nodeId, qty, e.clock.hour);
  if (taken <= 0) return { ...fail(node.window ? '晨露只在清晨凝结' : '此处已被采尽'), itemId: node.itemId, taken: 0 };
  e.inv.add(e.player.inventory, node.itemId, taken, `采集${getItem(node.itemId).name}`);
  e.advanceHours(taken * node.hoursPerUnit);
  return { ok: true, reason: '', itemId: node.itemId, taken };
}

function noteFirstTrade(e: GameEngine): void {
  if (e.chapter.firstTrade) return;
  e.chapter.firstTrade = true;
  e.addLog('第一笔买卖成了。元石在指间硌得发凉。', 'trade');
}

export function buy(e: GameEngine, merchantId: string, itemId: string, qty: number): TradeResult {
  const r = e.economy.buy(merchantId, e.player, itemId, qty);
  if (r.ok) noteFirstTrade(e);
  return r;
}

export function sell(e: GameEngine, merchantId: string, itemId: string, qty: number): TradeResult {
  const r = e.economy.sell(merchantId, e.player, itemId, qty);
  if (r.ok) noteFirstTrade(e);
  return r;
}

export function buyLiveGu(e: GameEngine, merchantId: string, instId: string): TradeResult {
  const r = e.economy.buyLiveGu(merchantId, e.player, instId, e.gu);
  if (r.ok) noteFirstTrade(e);
  return r;
}

export function sellLiveGu(e: GameEngine, merchantId: string, instId: string): TradeResult {
  const r = e.economy.sellLiveGu(merchantId, e.player, instId, e.gu);
  if (r.ok) noteFirstTrade(e);
  return r;
}

// ------------------------------------------------------------------ inheritance

export function hearRumorFrom(e: GameEngine, npcId: string): ActionResult {
  const npc = e.character(npcId);
  if (!npc) return fail('查无此人');
  if (!e.inheritance.knowsRumor(npcId)) return fail('对方对此一无所知');
  const fresh = e.inheritance.hearRumor(PLAYER_ID);
  if (!fresh) return { ok: true, reason: '这个故事你已经听过了。' };
  e.addLog('你听说了花酒行者留下的旧事。', 'inheritance');
  return { ok: true, reason: '' };
}

/** Someone who knows the fissure sells or reveals its whereabouts. */
export function learnSiteFrom(e: GameEngine, npcId: string, cost: number): ActionResult {
  const npc = e.character(npcId);
  if (!npc) return fail('查无此人');
  if (!e.inheritance.knowsSite(npcId)) return fail('对方并不知山缝所在');
  if (cost > 0 && !e.inv.transfer(e.player.inventory, npc.inventory, PRIMEVAL_STONE, cost, '买消息')) return fail(`元石不够（需 ${cost}）`);
  e.inheritance.discoverSite(PLAYER_ID);
  npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) + 3;
  e.addLog(`你得知了山缝的确切位置：竹海尽头，岩嘴西壁。`, 'inheritance');
  return { ok: true, reason: '' };
}

export function learnDoorLore(e: GameEngine): ActionResult {
  if (e.player.knownFacts.includes(LORE_FACT)) return { ok: true, reason: '你已知道花酒行者酿酒不用曲。' };
  e.player.knownFacts.push(LORE_FACT);
  e.addLog('原来花酒行者酿酒从不用曲，只以山中百花酿之。', 'inheritance');
  return { ok: true, reason: '' };
}

export function tryDoor(e: GameEngine, choiceIndex: number): ActionResult {
  if (!nearLandmark(e, 'stoneDoor', 7)) return fail('石门在山缝深处');
  const r = e.inheritance.tryDoor(choiceIndex);
  if (r.result === 'open') {
    e.addLog('「花」字机关陷下，石门缓缓开启。', 'inheritance');
    return { ok: true, reason: DOOR_CHOICES[choiceIndex]?.label ?? '' };
  }
  if (r.result === 'alreadyOpen') return fail('石门已开');
  if (r.result === 'sealed') return fail('机关卡死了，须等上几个时辰');
  const fighter = e.playerFighter;
  if (fighter) e.combat.applyDamage(fighter, r.damage, 'true', null);
  e.addLog('按错了机关，一蓬毒镖激射而出！', 'warning');
  return fail('机关不对');
}

export function lureGuardian(e: GameEngine): ActionResult {
  const state = e.inheritance.state;
  if (state.guardianDefeated || state.guardianBypassed) return fail('老豕已不在缝口');
  if (!nearLandmark(e, 'fissure', 14)) return fail('要到山缝近前');
  if (!e.inv.remove(e.player.inventory, 'boar_meat', 3, '抛肉引开老豕')) return fail('需三份野猪肉');
  e.inheritance.bypassGuardian();
  e.combat.remove('guardian');
  e.addLog('你把野猪肉抛进竹丛。老豕哼了一声，循味走了。', 'inheritance');
  return { ok: true, reason: '' };
}

export function sneakPastGuardian(e: GameEngine): ActionResult {
  const state = e.inheritance.state;
  if (state.guardianDefeated || state.guardianBypassed) return fail('无需再避');
  if (!nearLandmark(e, 'fissure', 12)) return fail('要到山缝近前');
  const fighter = e.playerFighter;
  if (!fighter || !fighter.effects.some((x) => x.kind === 'stealth')) return fail('需先催动隐鳞蛊隐去身形');
  e.inheritance.bypassGuardian();
  e.combat.remove('guardian');
  e.addLog('鳞光折住身形，你贴着岩壁从老豕身后挤了过去。', 'inheritance');
  return { ok: true, reason: '' };
}

export function claimInheritance(e: GameEngine): ActionResult & { guIds: string[] } {
  if (!nearLandmark(e, 'vase', 9) && !nearLandmark(e, 'stoneDoor', 10)) return { ...fail('地藏花在石门之内'), guIds: [] };
  const result = e.inheritance.claim(PLAYER_ID, e.gu, e.player.inventory, e.inv, e.clock.day);
  if (!result.ok) return { ...fail(result.reason), guIds: [] };
  const seen = e.witness(FACT_SAW_CLAIM, e.player.pos.x, e.player.pos.z, 30, '看见你从花酒行者遗藏中取走东西。');
  e.addLog(`你打开了地藏花蛊的花苞：白豕蛊、酒虫，还有地藏花本身，尽归于你。${seen.length > 0 ? '有人瞧见了。' : '四下无人。'}`, 'inheritance');
  e.advanceHours(1);
  return { ok: true, reason: '', guIds: result.guIds };
}

export function reportInheritance(e: GameEngine): ActionResult & { reward: number } {
  const state = e.inheritance.state;
  if (state.claimedBy !== PLAYER_ID) return { ...fail('你并无遗藏可报'), reward: 0 };
  if (state.reportedToClan) return { ...fail('已经报过族里了'), reward: 0 };
  if (!nearLandmark(e, 'tower', 14) && !nearLandmark(e, 'academy', 14)) return { ...fail('要到家主阁或学堂禀报'), reward: 0 };
  const reward = 25;
  const clan = e.economy.faction('guyue');
  if (!e.inv.transfer(clan.inventory, e.player.inventory, PRIMEVAL_STONE, reward, '上报遗藏，族中赏石')) return { ...fail('族库元石不足，暂无赏赐'), reward: 0 };
  state.reportedToClan = true;
  e.economy.adjustReputation('guyue', 15);
  e.addLog('你把山缝中的发现禀明了族里。族长颔首，赏了元石。', 'inheritance');
  return { ok: true, reason: '', reward };
}

/** Take everything a dead character carried. Gu change owner unrefined. */
export function lootBody(e: GameEngine, npcId: string): ActionResult & { items: number; gu: number } {
  const npc = e.character(npcId);
  if (!npc) return { ...fail('查无此人'), items: 0, gu: 0 };
  if (npc.alive) return { ...fail('此人还活着'), items: 0, gu: 0 };
  if (!near(e, npc.pos.x, npc.pos.z, 4)) return { ...fail('离得太远'), items: 0, gu: 0 };
  let items = 0;
  for (const itemId of Object.keys({ ...npc.inventory.items })) {
    const qty = e.inv.count(npc.inventory, itemId);
    if (e.inv.transfer(npc.inventory, e.player.inventory, itemId, qty, `从${npc.name}身上取走`)) items += qty;
  }
  let gu = 0;
  for (const g of e.gu.ownedBy(npcId, true)) {
    if (g.alive && e.gu.transfer(g.instanceId, PLAYER_ID).ok) gu += 1;
  }
  if (items + gu === 0) return { ...fail('此人身上已无一物'), items: 0, gu: 0 };
  e.addLog(`你搜检了${npc.name}的遗物。`, 'warning');
  e.advanceHours(0.5);
  return { ok: true, reason: '', items, gu };
}

// ------------------------------------------------------------------ training and sparring

/** Three straw puppets stand up on the academy yard as moon-blade targets. */
export function startTraining(e: GameEngine): ActionResult & { puppetIds: string[] } {
  if (!e.chapter.ceremonyDone) return { ...fail('尚未开窍'), puppetIds: [] };
  if (!nearLandmark(e, 'academy', 22)) return { ...fail('打靶在学堂前的空地上'), puppetIds: [] };
  const puppetIds = ['puppet_1', 'puppet_2', 'puppet_3'];
  if (e.combat.get('puppet_1')) return { ok: true, reason: '草傀蛊已立在空地上', puppetIds };
  const l = landmark('academy');
  const spots = [
    { x: l.x + 9, z: l.z + 6 },
    { x: l.x + 13, z: l.z + 3 },
    { x: l.x + 11, z: l.z - 2 },
  ];
  spots.forEach((spot, i) => {
    e.combat.add({ id: puppetIds[i], name: '草傀蛊', team: 'target', hp: 40, x: spot.x, z: spot.z, meleeDamage: 0, attackRange: 0, aggroRange: 0, radius: 0.35, height: 1.5 });
  });
  e.addLog('家老挥手，三只草傀蛊立到空地中央。「用月刃射它们。」', 'cultivation');
  return { ok: true, reason: '', puppetIds };
}

export function clearTraining(e: GameEngine): void {
  for (let i = 1; i <= 3; i++) e.combat.remove(`puppet_${i}`);
}

/** A bout to first blood only: neither side can be reduced below 1 hp. */
export function sparWith(e: GameEngine, npcId: string): ActionResult {
  const { npc, ok, reason } = canReach(e, npcId, 8);
  if (!ok || !npc) return fail(reason);
  if (!npc.aperture.awakened) return fail(`${npc.name}尚未开窍`);
  if (e.sparNpcId) return fail('已在切磋之中');
  if (e.playerInCombat) return fail('先了结眼前的战斗');
  const f = e.ensureFighter(npcId);
  const p = e.playerFighter;
  if (!f || !p) return fail('……');
  e.combat.reset(npcId);
  f.team = 'duel';
  f.nonLethal = true;
  f.targetId = PLAYER_ID;
  f.rankPower = rankPowerOf(npc.aperture);
  f.maxHp = npc.maxHp;
  f.hp = f.maxHp;
  p.nonLethal = true;
  e.sparNpcId = npcId;
  e.addLog(`你与${npc.name}拆招。点到即止。`, 'combat');
  return { ok: true, reason: '' };
}

/** Called every frame by the game layer; resolves a spar as soon as one side yields. */
export function updateSpar(e: GameEngine): string | null {
  const id = e.sparNpcId;
  if (!id) return null;
  const f = e.combat.get(id);
  const p = e.playerFighter;
  const npc = e.character(id);
  if (!f || !p || !npc) {
    e.sparNpcId = null;
    if (p) p.nonLethal = false;
    return null;
  }
  const apart = dist2(p.x, p.z, f.x, f.z) > 30;
  if (p.hp > 1 && f.hp > 1 && !apart) return null;

  const won = f.hp <= 1;
  e.combat.reset(id);
  e.combat.reset(PLAYER_ID);
  p.nonLethal = false;
  f.team = npc.factionId === 'guyue' ? 'clan' : 'wild';
  npc.hp = npc.maxHp;
  e.sparNpcId = null;

  let note: string;
  if (won) {
    npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) + 6;
    const firstWin = !npc.knownFacts.includes(`spar_lost:${PLAYER_ID}`);
    if (firstWin) {
      npc.knownFacts.push(`spar_lost:${PLAYER_ID}`);
      e.inv.transfer(npc.inventory, e.player.inventory, PRIMEVAL_STONE, 3, '切磋彩头');
    }
    note = firstWin ? `${npc.name}收手认负，掷给你三块元石作彩头。` : `${npc.name}再度认负。`;
  } else {
    npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) + 2;
    note = `你不是${npc.name}的对手。对方收了手。`;
  }
  e.addLog(note, 'combat');
  return note;
}
