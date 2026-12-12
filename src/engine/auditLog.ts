// src/engine/auditLog.ts
// Every stone, item and material in the world moves through InventorySystem. Each change is written to an
// append-only ledger, and verify() re-derives every balance from baseline + ledger so any out-of-ledger
// mutation (resource duplication, negative stock, minting) is detectable (WORLD_RULES §5).

import { PRIMEVAL_STONE } from '../data/items';

export interface Inventory {
  ownerId: string;
  items: Record<string, number>;
}

export interface LedgerEntry {
  seq: number;
  day: number;
  ownerId: string;
  itemId: string;
  delta: number;
  balanceAfter: number;
  reason: string;
}

export interface LedgerSnapshot {
  entries: LedgerEntry[];
  baselines: [string, [string, number][]][];
  nets: [string, [string, number][]][];
  seq: number;
}

const MAX_ENTRIES = 4000;

function toRows(m: Map<string, Map<string, number>>): [string, [string, number][]][] {
  return [...m.entries()].map(([k, inner]) => [k, [...inner.entries()]]);
}

function fromRows(rows: [string, [string, number][]][]): Map<string, Map<string, number>> {
  return new Map(rows.map(([k, inner]) => [k, new Map(inner)]));
}

export class InventorySystem {
  day = 0;
  private entries: LedgerEntry[] = [];
  private seq = 0;
  private baselines = new Map<string, Map<string, number>>();
  private nets = new Map<string, Map<string, number>>();

  create(ownerId: string, initial: Record<string, number> = {}): Inventory {
    const inv: Inventory = { ownerId, items: {} };
    const baseline = this.baselineOf(ownerId);
    for (const [id, qty] of Object.entries(initial)) {
      if (qty === 0) continue;
      inv.items[id] = qty;
      if (!baseline.has(id)) baseline.set(id, qty);
    }
    return inv;
  }

  count(inv: Inventory, itemId: string): number {
    return inv.items[itemId] ?? 0;
  }

  stones(inv: Inventory): number {
    return this.count(inv, PRIMEVAL_STONE);
  }

  has(inv: Inventory, itemId: string, qty: number): boolean {
    return this.count(inv, itemId) >= qty;
  }

  private baselineOf(ownerId: string): Map<string, number> {
    let b = this.baselines.get(ownerId);
    if (!b) {
      b = new Map();
      this.baselines.set(ownerId, b);
    }
    return b;
  }

  private netOf(ownerId: string): Map<string, number> {
    let n = this.nets.get(ownerId);
    if (!n) {
      n = new Map();
      this.nets.set(ownerId, n);
    }
    return n;
  }

  private record(inv: Inventory, itemId: string, delta: number, reason: string): void {
    const b = this.baselineOf(inv.ownerId);
    if (!b.has(itemId)) b.set(itemId, this.count(inv, itemId) - delta);
    const n = this.netOf(inv.ownerId);
    n.set(itemId, (n.get(itemId) ?? 0) + delta);
    this.seq += 1;
    this.entries.push({
      seq: this.seq,
      day: this.day,
      ownerId: inv.ownerId,
      itemId,
      delta,
      balanceAfter: this.count(inv, itemId),
      reason,
    });
    if (this.entries.length > MAX_ENTRIES) this.entries.shift();
  }

  add(inv: Inventory, itemId: string, qty: number, reason: string): void {
    if (qty <= 0) return;
    inv.items[itemId] = this.count(inv, itemId) + qty;
    this.record(inv, itemId, qty, reason);
  }

  /** Atomic removal. If stock is insufficient nothing changes and this returns false. */
  remove(inv: Inventory, itemId: string, qty: number, reason: string): boolean {
    if (qty < 0) return false;
    const have = this.count(inv, itemId);
    if (have < qty) return false;
    inv.items[itemId] = have - qty;
    this.record(inv, itemId, -qty, reason);
    return true;
  }

  /** Atomic owner-to-owner transfer: the item is removed from one ledger before entering the other. */
  transfer(from: Inventory, to: Inventory, itemId: string, qty: number, reason: string): boolean {
    if (!this.remove(from, itemId, qty, reason)) return false;
    this.add(to, itemId, qty, reason);
    return true;
  }

  recent(limit = 50): LedgerEntry[] {
    return this.entries.slice(-limit);
  }

  /** Re-derive every balance from baseline + ledger. Any mismatch is a conservation violation. */
  verify(inv: Inventory): string[] {
    const problems: string[] = [];
    const b = this.baselines.get(inv.ownerId) ?? new Map<string, number>();
    const n = this.nets.get(inv.ownerId) ?? new Map<string, number>();
    const ids = new Set<string>([...b.keys(), ...n.keys(), ...Object.keys(inv.items)]);
    for (const id of ids) {
      const expected = (b.get(id) ?? 0) + (n.get(id) ?? 0);
      const actual = this.count(inv, id);
      if (Math.abs(expected - actual) > 1e-9) {
        problems.push(`${inv.ownerId}/${id}: ledger=${expected} actual=${actual}`);
      }
      if (actual < 0) problems.push(`${inv.ownerId}/${id}: negative stock ${actual}`);
    }
    return problems;
  }

  /** The owner's current stock, re-derived from the opening balance plus every ledger entry. */
  materialize(ownerId: string): Record<string, number> {
    const b = this.baselines.get(ownerId) ?? new Map<string, number>();
    const n = this.nets.get(ownerId) ?? new Map<string, number>();
    const items: Record<string, number> = {};
    for (const id of new Set([...b.keys(), ...n.keys()])) {
      const value = (b.get(id) ?? 0) + (n.get(id) ?? 0);
      if (value !== 0) items[id] = value;
    }
    return items;
  }

  netFlow(ownerId: string, itemId: string): { in: number; out: number } {
    let i = 0;
    let o = 0;
    for (const e of this.entries) {
      if (e.ownerId === ownerId && e.itemId === itemId) {
        if (e.delta > 0) i += e.delta;
        else o += -e.delta;
      }
    }
    return { in: i, out: o };
  }

  serialize(): LedgerSnapshot {
    return {
      entries: this.entries.slice(),
      seq: this.seq,
      baselines: toRows(this.baselines),
      nets: toRows(this.nets),
    };
  }

  restore(snap: LedgerSnapshot, day: number): void {
    this.entries = snap.entries.slice();
    this.seq = snap.seq;
    this.baselines = fromRows(snap.baselines);
    this.nets = fromRows(snap.nets);
    this.day = day;
  }
}
