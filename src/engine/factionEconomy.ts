// src/engine/factionEconomy.ts
// Factions, merchants and prices. Primeval stones are the only currency and every trade is two ledger
// transfers (stones one way, goods the other). Prices derive from visible terms:
//   buy  = base × supply × demand × relation × bias        supply rises as the merchant's stock runs low
//   sell = base × (0.62 − 0.20 × stock/cap) × demand ÷ bias  a merchant pays less when he already has plenty
// The sell price is always below the buy price, so no buy/sell loop can mint stones.

import { getItem, PRIMEVAL_STONE } from '../data/items';
import type { ItemCategory } from '../data/types';
import type { CharacterState } from './character';
import type { Inventory, InventorySystem } from './auditLog';
import type { GuManager } from './guSystem';
import { clamp } from './rng';

export interface FactionState {
  id: string;
  name: string;
  inventory: Inventory;
  /** The player's standing with this faction, -100..100 */
  reputation: number;
  /** 0..100 — how actively the faction is hunting the player */
  alarm: number;
}

export interface MerchantProfile {
  characterId: string;
  factionId: string;
  buys: ItemCategory[] | 'all';
  /** Target stock per item; also caps how cheap an item can get. */
  stock: Record<string, number>;
  /** Live Gu for sale: definitionId → price in stones. */
  liveGu: Record<string, number>;
  /** >1 shrewd, <1 generous */
  priceBias: number;
}

export interface PriceQuote {
  base: number;
  supply: number;
  demand: number;
  relation: number;
  unit: number;
  stock: number;
  cap: number;
}

export interface TradeResult {
  ok: boolean;
  reason: string;
  unit: number;
  qty: number;
  total: number;
}

/** What pricing needs to know about a trader. CharacterState satisfies it. */
export interface TraderView {
  isPlayer: boolean;
  factionId: string;
}

/** Where the economy reads character inventories. The engine supplies its character table. */
export interface InventorySource {
  inventoryOf(characterId: string): Inventory | null;
}

const BUYABLE: readonly ItemCategory[] = ['food', 'material', 'medicine', 'relic', 'stone'];
const DEFAULT_GU_PRICE = 20;

export class EconomySystem {
  readonly factions = new Map<string, FactionState>();
  readonly merchants = new Map<string, MerchantProfile>();
  /** World demand multiplier per item id (events move this). */
  readonly demand: Record<string, number> = {};

  constructor(
    private readonly inv: InventorySystem,
    private readonly source: InventorySource,
  ) {}

  addFaction(f: FactionState): void {
    this.factions.set(f.id, f);
  }

  addMerchant(m: MerchantProfile): void {
    this.merchants.set(m.characterId, m);
  }

  faction(id: string): FactionState {
    const f = this.factions.get(id);
    if (!f) throw new Error(`Unknown faction: ${id}`);
    return f;
  }

  merchantOf(characterId: string): MerchantProfile | undefined {
    return this.merchants.get(characterId);
  }

  isMerchant(characterId: string): boolean {
    return this.merchants.has(characterId);
  }

  setDemand(itemId: string, multiplier: number): void {
    this.demand[itemId] = clamp(multiplier, 0.5, 3);
  }

  adjustReputation(factionId: string, delta: number): number {
    const f = this.faction(factionId);
    f.reputation = clamp(f.reputation + delta, -100, 100);
    return f.reputation;
  }

  adjustAlarm(factionId: string, delta: number): number {
    const f = this.faction(factionId);
    f.alarm = clamp(f.alarm + delta, 0, 100);
    return f.alarm;
  }

  private merchantInventory(merchantId: string): Inventory | null {
    return this.merchants.has(merchantId) ? this.source.inventoryOf(merchantId) : null;
  }

  private relationFactor(merchantId: string, trader: TraderView): number {
    const factionId = this.merchants.get(merchantId)?.factionId;
    if (trader.isPlayer) {
      const rep = factionId ? (this.factions.get(factionId)?.reputation ?? 0) : 0;
      if (rep < 0) return 1 + Math.min(0.4, -rep / 150);
      if (rep > 40) return 0.92;
      return 1;
    }
    return factionId === trader.factionId ? 0.96 : 1.04;
  }

  buyPrice(itemId: string, merchantId: string, buyer: TraderView): PriceQuote {
    const item = getItem(itemId);
    const profile = this.merchants.get(merchantId);
    const cap = profile?.stock[itemId] ?? 0;
    const merchantInventory = this.merchantInventory(merchantId);
    const stock = merchantInventory ? this.inv.count(merchantInventory, itemId) : 0;
    const frac = cap > 0 ? clamp(stock / cap, 0, 1) : 0;
    const supply = 1 + 0.6 * (1 - frac);
    const demand = this.demand[itemId] ?? 1;
    const relation = this.relationFactor(merchantId, buyer);
    const bias = profile?.priceBias ?? 1;
    const unit = Math.max(1, Math.round(item.basePrice * supply * demand * relation * bias));
    return { base: item.basePrice, supply, demand, relation, unit, stock, cap };
  }

  sellPrice(itemId: string, merchantId: string, seller: TraderView): PriceQuote {
    const item = getItem(itemId);
    const profile = this.merchants.get(merchantId);
    const cap = Math.max(1, profile?.stock[itemId] ?? 6);
    const merchantInventory = this.merchantInventory(merchantId);
    const stock = merchantInventory ? this.inv.count(merchantInventory, itemId) : 0;
    const frac = clamp(stock / cap, 0, 1);
    const demand = this.demand[itemId] ?? 1;
    const bias = profile?.priceBias ?? 1;
    let unit = Math.max(1, Math.floor(item.basePrice * (0.62 - 0.2 * frac) * demand * (1 / bias)));
    // A merchant never pays as much as he charges. A good worth less than that gap is simply not bought.
    const buyUnit = this.buyPrice(itemId, merchantId, seller).unit;
    if (unit >= buyUnit) unit = buyUnit - 1;
    return { base: item.basePrice, supply: 1 - frac * 0.32, demand, relation: 1 / bias, unit, stock, cap };
  }

  merchantAccepts(merchantId: string, itemId: string): boolean {
    const profile = this.merchants.get(merchantId);
    if (!profile || itemId === PRIMEVAL_STONE) return false;
    const category = getItem(itemId).category;
    return profile.buys === 'all' ? BUYABLE.includes(category) : profile.buys.includes(category);
  }

  buy(merchantId: string, buyer: CharacterState, itemId: string, qty: number): TradeResult {
    const fail = (reason: string): TradeResult => ({ ok: false, reason, unit: 0, qty: 0, total: 0 });
    if (qty <= 0) return fail('数量须为正');
    const merchantInventory = this.merchantInventory(merchantId);
    if (!merchantInventory) return fail('此人并非商贩');
    const quote = this.buyPrice(itemId, merchantId, buyer);
    if (quote.stock <= 0) return fail('存货已尽');
    const count = Math.min(qty, quote.stock);
    const total = quote.unit * count;
    const goods = getItem(itemId).name;
    if (!this.inv.transfer(buyer.inventory, merchantInventory, PRIMEVAL_STONE, total, `购${goods}×${count}`)) {
      return fail(`元石不足（需 ${total}）`);
    }
    this.inv.transfer(merchantInventory, buyer.inventory, itemId, count, `购入${goods}×${count}`);
    return { ok: true, reason: '', unit: quote.unit, qty: count, total };
  }

  sell(merchantId: string, seller: CharacterState, itemId: string, qty: number): TradeResult {
    const fail = (reason: string): TradeResult => ({ ok: false, reason, unit: 0, qty: 0, total: 0 });
    if (qty <= 0) return fail('数量须为正');
    if (!this.merchantAccepts(merchantId, itemId)) return fail('此人不收此物');
    const merchantInventory = this.merchantInventory(merchantId);
    if (!merchantInventory) return fail('此人并非商贩');
    const quote = this.sellPrice(itemId, merchantId, seller);
    if (quote.unit <= 0) return fail('此物太贱，无人肯收');
    const have = this.inv.count(seller.inventory, itemId);
    const afford = Math.floor(this.inv.count(merchantInventory, PRIMEVAL_STONE) / quote.unit);
    const count = Math.min(qty, have, afford);
    if (count <= 0) return fail(have <= 0 ? '你并无此物' : '对方元石不够');
    const total = quote.unit * count;
    const goods = getItem(itemId).name;
    if (!this.inv.transfer(seller.inventory, merchantInventory, itemId, count, `售出${goods}×${count}`)) return fail('你并无此物');
    this.inv.transfer(merchantInventory, seller.inventory, PRIMEVAL_STONE, total, `卖出${goods}×${count}得石`);
    return { ok: true, reason: '', unit: quote.unit, qty: count, total };
  }

  /** Buy a live Gu. Ownership changes atomically; the buyer must refine it from scratch. */
  buyLiveGu(merchantId: string, buyer: CharacterState, guInstanceId: string, gu: GuManager): TradeResult {
    const fail = (reason: string): TradeResult => ({ ok: false, reason, unit: 0, qty: 0, total: 0 });
    const inst = gu.get(guInstanceId);
    const profile = this.merchants.get(merchantId);
    const merchantInventory = this.merchantInventory(merchantId);
    if (!inst || !profile || !merchantInventory || !inst.alive || inst.ownerId !== merchantId) return fail('此蛊不在此人手中');
    const price = profile.liveGu[inst.definitionId];
    if (!price) return fail('此蛊不出售');
    if (!this.inv.transfer(buyer.inventory, merchantInventory, PRIMEVAL_STONE, price, '购蛊')) return fail(`元石不足（需 ${price}）`);
    const moved = gu.transfer(inst.instanceId, buyer.id);
    if (!moved.ok) {
      this.inv.transfer(merchantInventory, buyer.inventory, PRIMEVAL_STONE, price, '购蛊不成，退石');
      return fail(moved.reason);
    }
    inst.location = 'storage';
    return { ok: true, reason: '', unit: price, qty: 1, total: price };
  }

  /** Sell a Gu to a merchant at 60% of that merchant's listed price. Vital Gu cannot be sold. */
  sellLiveGu(merchantId: string, seller: CharacterState, guInstanceId: string, gu: GuManager): TradeResult {
    const fail = (reason: string): TradeResult => ({ ok: false, reason, unit: 0, qty: 0, total: 0 });
    const inst = gu.get(guInstanceId);
    const profile = this.merchants.get(merchantId);
    const merchantInventory = this.merchantInventory(merchantId);
    if (!inst || !profile || !merchantInventory || inst.ownerId !== seller.id) return fail('此蛊不为你所有');
    if (inst.isVital) return fail('本命蛊与性命相连，无法转让');
    const price = Math.floor((profile.liveGu[inst.definitionId] ?? DEFAULT_GU_PRICE) * 0.6);
    if (!this.inv.transfer(merchantInventory, seller.inventory, PRIMEVAL_STONE, price, '收蛊付石')) return fail('对方元石不够');
    const moved = gu.transfer(inst.instanceId, merchantId);
    if (!moved.ok) {
      this.inv.transfer(seller.inventory, merchantInventory, PRIMEVAL_STONE, price, '售蛊不成，退石');
      return fail(moved.reason);
    }
    inst.location = 'shop';
    return { ok: true, reason: '', unit: price, qty: 1, total: price };
  }

  /** Move goods from a faction treasury to a merchant up to the merchant's target stock. */
  restock(merchantId: string, factionId: string, itemId: string, qty: number): number {
    const faction = this.factions.get(factionId);
    const profile = this.merchants.get(merchantId);
    const merchantInventory = this.merchantInventory(merchantId);
    if (!faction || !profile || !merchantInventory) return 0;
    const cap = profile.stock[itemId] ?? 0;
    const room = cap - this.inv.count(merchantInventory, itemId);
    const count = Math.min(qty, room, this.inv.count(faction.inventory, itemId));
    if (count <= 0) return 0;
    this.inv.transfer(faction.inventory, merchantInventory, itemId, count, '铺面调拨');
    return count;
  }

  /** Conservation and arbitrage audit across every faction inventory and merchant price pair. */
  audit(): string[] {
    const problems: string[] = [];
    for (const f of this.factions.values()) problems.push(...this.inv.verify(f.inventory));
    const trader: TraderView = { isPlayer: true, factionId: 'guyue' };
    for (const [id, profile] of this.merchants) {
      for (const itemId of Object.keys(profile.stock)) {
        const sell = this.sellPrice(itemId, id, trader).unit;
        const buy = this.buyPrice(itemId, id, trader).unit;
        if (sell >= buy) problems.push(`${id}/${itemId}: sell ${sell} >= buy ${buy} (arbitrage)`);
      }
    }
    return problems;
  }

  serialize(): { factions: [string, { reputation: number; alarm: number }][]; demand: Record<string, number> } {
    return {
      factions: [...this.factions.values()].map((f) => [f.id, { reputation: f.reputation, alarm: f.alarm }]),
      demand: { ...this.demand },
    };
  }

  restore(snap: { factions: [string, { reputation: number; alarm: number }][]; demand: Record<string, number> }): void {
    for (const [id, s] of snap.factions) {
      const f = this.factions.get(id);
      if (f) {
        f.reputation = s.reputation;
        f.alarm = s.alarm;
      }
    }
    for (const k of Object.keys(this.demand)) delete this.demand[k];
    Object.assign(this.demand, snap.demand);
  }
}
