// src/engine/refinement.ts
// Refinement (炼蛊): every success chance is a sum of visible terms. No hidden failure rate exists.
//   total = clamp(0.05, 0.96, base + attainment×0.30 + completeness×0.25 + environment + catalyst − rankPenalty)
// Materials and essence are always consumed; failures destroy or weaken the input Gu (WORLD_RULES §3).

import { getGu } from '../data/guDefinitions';
import { getRecipe, RECIPES, type Recipe } from '../data/recipes';
import { qualityMultiplier, spendEssence, type ApertureState } from './aperture';
import type { Inventory, InventorySystem } from './auditLog';
import type { GuManager } from './guSystem';
import { clamp, type Rng } from './rng';

export interface ChanceBreakdown {
  base: number;
  attainment: number;
  completeness: number;
  environment: number;
  catalyst: number;
  rankPenalty: number;
  total: number;
}

export interface RefineContext {
  inventory: Inventory;
  invsys: InventorySystem;
  gu: GuManager;
  aperture: ApertureState;
  inChamber: boolean;
}

export interface RefineOutcome {
  ok: boolean;
  reason: string;
  success: boolean;
  chance: ChanceBreakdown | null;
  rolled: number | null;
  outputInstanceId: string | null;
  lostGu: string[];
  attainmentGained: number;
}

export interface RefineSnapshot {
  known: [string, [string, number][]][];
  attainment: [string, number][];
}

/**炼道造诣 0..100 maps to at most +0.30 success chance. */
export const ATTAINMENT_SCALE = 0.3;

export class RefinementSystem {
  /** ownerId → recipeId → completeness 0..1 */
  private known = new Map<string, Map<string, number>>();
  private attainment = new Map<string, number>();

  reset(): void {
    this.known.clear();
    this.attainment.clear();
  }

  getAttainment(ownerId: string): number {
    return this.attainment.get(ownerId) ?? 0;
  }

  addAttainment(ownerId: string, amount: number): void {
    this.attainment.set(ownerId, clamp(this.getAttainment(ownerId) + amount, 0, 100));
  }

  completenessOf(ownerId: string, recipeId: string): number {
    return this.known.get(ownerId)?.get(recipeId) ?? 0;
  }

  knows(ownerId: string, recipeId: string): boolean {
    return this.completenessOf(ownerId, recipeId) > 0;
  }

  knownRecipes(ownerId: string): { recipe: Recipe; completeness: number }[] {
    const m = this.known.get(ownerId);
    if (!m) return [];
    return [...m.entries()]
      .filter(([, c]) => c > 0)
      .map(([id, completeness]) => ({ recipe: getRecipe(id), completeness }));
  }

  /** Learn a recipe from teaching or a fragment. Completeness only ever increases. */
  learn(ownerId: string, recipeId: string, completeness: number): boolean {
    getRecipe(recipeId);
    let m = this.known.get(ownerId);
    if (!m) {
      m = new Map();
      this.known.set(ownerId, m);
    }
    if ((m.get(recipeId) ?? 0) >= completeness) return false;
    m.set(recipeId, completeness);
    return true;
  }

  /** The recipes a new clan member starts with (the academy's basic curriculum). */
  grantClanBasics(ownerId: string): void {
    for (const recipe of RECIPES) {
      if (recipe.defaultCompleteness > 0) this.learn(ownerId, recipe.id, recipe.defaultCompleteness);
    }
  }

  /** Study an incomplete recipe. Raises completeness by 12.5% per hour (more with higher attainment). */
  study(ownerId: string, recipeId: string, hours = 1): { ok: boolean; reason: string; completeness: number } {
    const c = this.completenessOf(ownerId, recipeId);
    if (c <= 0) return { ok: false, reason: '尚未习得此蛊方', completeness: 0 };
    if (c >= 1) return { ok: false, reason: '此蛊方已尽数参透', completeness: 1 };
    const gain = 0.125 * hours * (1 + this.getAttainment(ownerId) / 100);
    const next = clamp(c + gain, 0, 1);
    this.learn(ownerId, recipeId, next);
    this.addAttainment(ownerId, 0.5 * hours);
    if (next >= 1) this.addAttainment(ownerId, 4);
    return { ok: true, reason: next >= 1 ? '蛊方补全！' : '', completeness: next };
  }

  chance(ownerId: string, recipe: Recipe, inChamber: boolean, useCatalyst: boolean, aperture: ApertureState | null): ChanceBreakdown {
    const out = getGu(recipe.outputGu);
    const attainment = (this.getAttainment(ownerId) / 100) * ATTAINMENT_SCALE;
    const completeness = this.completenessOf(ownerId, recipe.id) * 0.25;
    const environment = inChamber ? recipe.chamberBonus : 0;
    const catalyst = useCatalyst && recipe.catalyst ? recipe.catalyst.bonus : 0;
    const rankPenalty = aperture && out.rank > aperture.rank ? 0.25 : 0;
    const raw = recipe.baseRate + attainment + completeness + environment + catalyst - rankPenalty;
    return { base: recipe.baseRate, attainment, completeness, environment, catalyst, rankPenalty, total: clamp(raw, 0.05, 0.96) };
  }

  essenceCostOf(recipe: Recipe, aperture: ApertureState): number {
    return recipe.essenceCost / qualityMultiplier(aperture);
  }

  /** Pre-flight check listing everything missing. An empty array means the refinement can start. */
  missing(ownerId: string, recipeId: string, ctx: RefineContext, useCatalyst: boolean): string[] {
    const recipe = getRecipe(recipeId);
    const problems: string[] = [];
    if (this.completenessOf(ownerId, recipeId) <= 0) problems.push('尚未习得此蛊方');
    if (this.getAttainment(ownerId) < recipe.minAttainment) problems.push(`炼道造诣不足（需 ${recipe.minAttainment}）`);
    for (const input of recipe.guInputs) {
      if (!ctx.gu.ownedBy(ownerId).some((g) => g.definitionId === input)) problems.push(`缺少${getGu(input).name}`);
    }
    for (const m of recipe.materials) {
      if (!ctx.invsys.has(ctx.inventory, m.itemId, m.qty)) problems.push(`材料不足：${m.itemId}×${m.qty}`);
    }
    if (useCatalyst && recipe.catalyst && !ctx.invsys.has(ctx.inventory, recipe.catalyst.itemId, recipe.catalyst.qty)) {
      problems.push(`缺少催化材料：${recipe.catalyst.itemId}`);
    }
    const essenceCost = this.essenceCostOf(recipe, ctx.aperture);
    if (ctx.aperture.essence < essenceCost) problems.push(`真元不足（需 ${essenceCost.toFixed(0)}）`);
    return problems;
  }

  /** Run one refinement attempt. Consumption happens before the roll, success or failure. */
  attempt(ownerId: string, recipeId: string, ctx: RefineContext, rng: Rng, useCatalyst = false): RefineOutcome {
    const recipe = getRecipe(recipeId);
    const problems = this.missing(ownerId, recipeId, ctx, useCatalyst);
    if (problems.length > 0) {
      return { ok: false, reason: problems.join('；'), success: false, chance: null, rolled: null, outputInstanceId: null, lostGu: [], attainmentGained: 0 };
    }

    const chance = this.chance(ownerId, recipe, ctx.inChamber, useCatalyst, ctx.aperture);
    spendEssence(ctx.aperture, this.essenceCostOf(recipe, ctx.aperture));
    for (const m of recipe.materials) ctx.invsys.remove(ctx.inventory, m.itemId, m.qty, `炼蛊·${recipe.name}`);
    if (useCatalyst && recipe.catalyst) {
      ctx.invsys.remove(ctx.inventory, recipe.catalyst.itemId, recipe.catalyst.qty, `炼蛊催化·${recipe.name}`);
    }

    const inputs = recipe.guInputs
      .map((id) => ctx.gu.ownedBy(ownerId).find((g) => g.definitionId === id))
      .filter((g): g is NonNullable<typeof g> => Boolean(g));
    const rolled = rng.next();
    const success = rolled < chance.total;
    this.addAttainment(ownerId, 2);
    const lostGu: string[] = [];

    if (success) {
      for (const g of inputs) ctx.gu.kill(g, `炼成${getGu(recipe.outputGu).name}，化为蛊方的一部分`);
      let outputInstanceId: string | null = null;
      for (let i = 0; i < recipe.outputCount; i++) {
        const out = ctx.gu.spawn(recipe.outputGu, ownerId, 'storage', `由${recipe.name}炼成`);
        if (out) outputInstanceId = out.instanceId;
      }
      return { ok: true, reason: `炼成 ${getGu(recipe.outputGu).name}！`, success: true, chance, rolled, outputInstanceId, lostGu, attainmentGained: 2 };
    }

    // Failure: materials are gone; the input Gu either die or are weakened by the recipe's failure rule.
    if (recipe.failure === 'inputsLost') {
      for (const g of inputs) {
        ctx.gu.kill(g, `炼蛊失败（${recipe.name}）`);
        lostGu.push(g.definitionId);
      }
    } else {
      for (const g of inputs) {
        const died = ctx.gu.damage(g, 40, `炼蛊失败受创（${recipe.name}）`);
        if (died) lostGu.push(g.definitionId);
      }
    }
    const names = inputs.map((g) => getGu(g.definitionId).name).join('、');
    const reason =
      recipe.failure === 'inputsLost'
        ? `炼蛊失败，${names || '材料'}尽毁。`
        : `炼蛊失败，${names}受创。`;
    return { ok: true, reason, success: false, chance, rolled, outputInstanceId: null, lostGu, attainmentGained: 2 };
  }

  serialize(): RefineSnapshot {
    return {
      known: [...this.known.entries()].map(([k, m]) => [k, [...m.entries()]]),
      attainment: [...this.attainment.entries()],
    };
  }

  restore(snap: RefineSnapshot): void {
    this.known = new Map(snap.known.map(([k, rows]) => [k, new Map(rows)]));
    this.attainment = new Map(snap.attainment);
  }
}
