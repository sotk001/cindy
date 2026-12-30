import { randomUUID } from 'node:crypto';

export interface TurnProgressSnapshot {
  turnKey: string;
  sequence: number;
  progress: number;
  consecutive: number;
  peak: number;
  lastProgressAt: number;
  lastItemAt: number;
}

export class TurnProgress {
  private readonly seen = new Set<string>();
  private readonly listeners = new Map<string, () => boolean>();
  private timer?: ReturnType<typeof setTimeout>;
  private state = this.initial();

  private initial(): TurnProgressSnapshot {
    const now = Date.now();
    return { turnKey: randomUUID(), sequence: 0, progress: 0, consecutive: 0, peak: 0, lastProgressAt: now, lastItemAt: now };
  }

  snapshot(): TurnProgressSnapshot { return { ...this.state }; }

  observe(id: string, notify: () => boolean): void {
    this.listeners.set(id, notify);
  }

  reset(): void {
    this.seen.clear();
    this.state = this.initial();
    this.queue();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.listeners.clear();
    this.seen.clear();
  }

  output(): void {
    if (this.state.consecutive) this.record({ type: 'agentMessage' }, false);
    else this.state.lastProgressAt = Date.now();
  }

  record(item: { type?: string; id?: string | null }, completed: boolean): void {
    if (!item.type) return;
    const reasoning = item.type === 'reasoning';
    if (reasoning && (!completed || !item.id)) return;
    if (item.id) {
      const key = (completed ? 'end:' : 'start:') + item.id;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      if (this.seen.size > 8192) this.seen.delete(this.seen.values().next().value!);
    }
    const s = this.state;
    s.sequence++;
    s.lastItemAt = Date.now();
    if (reasoning) {
      s.peak = Math.max(s.peak, ++s.consecutive);
    } else {
      s.progress++;
      s.lastProgressAt = s.lastItemAt;
      s.consecutive = 0;
    }
    this.queue();
  }

  private queue(): void {
    if (this.timer || !this.listeners.size) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      for (const [id, notify] of this.listeners) {
        try { if (notify()) continue; } catch {}
        this.listeners.delete(id);
      }
    }, 350);
    this.timer.unref?.();
  }
}
