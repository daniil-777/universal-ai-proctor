/** An in-memory LRU with a size budget. Documents and frames expire with the worker. */
export class EvidenceCache<T> {
  private readonly entries = new Map<string, {value:T; weight:number}>();
  private used = 0;
  private readonly capacity:number;
  private readonly maxWeight:number;
  constructor(capacity:number, maxWeight:number) { this.capacity = capacity; this.maxWeight = maxWeight; }

  get(key:string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key:string, value:T, weight:number) {
    if (weight > this.maxWeight || !Number.isFinite(weight) || weight < 0) return;
    this.drop(key);
    this.entries.set(key, {value, weight});
    this.used += weight;
    while (this.entries.size > this.capacity || this.used > this.maxWeight) {
      this.drop(this.entries.keys().next().value!);
    }
  }

  private drop(key:string) {
    const entry = this.entries.get(key);
    if (entry) this.used -= entry.weight;
    this.entries.delete(key);
  }
  clear() { this.entries.clear(); this.used = 0; }
}
