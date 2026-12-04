import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import type { TimingSnapshot } from "./clock";
import type { TimelineActions } from "./timeline";

interface MonitorDeck {
  id: string | null;
  weights: number[];
  split: boolean;
}

export interface MonitorState {
  revision: number;
  generation: number;
  deck?: MonitorDeck;
  snapshot?: TimingSnapshot;
  theme: string;
}

export interface MonitorAction {
  id: string;
  generation: number;
  kind: "seek" | "page";
  value: number;
}

export class MonitorBridge {
  private deck: MonitorDeck = { id: null, weights: [], split: false };
  private snapshot?: TimingSnapshot;
  private generation = 0;
  private revision = 0;
  private sentGeneration = -1;
  private opened = false;
  private changing?: Promise<boolean>;
  private publishing = false;

  constructor(private readonly actions: TimelineActions) {}

  async listen() {
    if (!isTauri()) return;
    await Promise.all([
      listen("monitor-ready", () => {
        this.opened = true;
        this.sentGeneration = -1;
        this.publish();
      }),
      listen("monitor-closed", () => { this.opened = false; }),
      listen<MonitorAction>("monitor-action", ({ payload }) => {
        if (payload.id !== this.deck.id || payload.generation !== this.generation || !Number.isFinite(payload.value)) return;
        if (payload.kind === "seek") this.actions.seek(payload.value);
        if (payload.kind === "page" && Number.isInteger(payload.value)) this.actions.page(payload.value);
      }),
      listen<string>("monitor-error", ({ payload }) => this.actions.error(payload)),
      listen("monitor-toggle", () => void this.toggle().catch(this.actions.error)),
    ]);
  }

  async toggle() {
    if (this.changing || !isTauri()) return;
    this.changing = invoke<boolean>("toggle_time_monitor", { closeOnly: false });
    try {
      if (!await this.changing) this.opened = false;
    } finally { this.changing = undefined; }
  }

  async closeIfOpen() {
    if (!isTauri()) return;
    await this.changing;
    // The native window can exist before its first ready event reaches us.
    await invoke("toggle_time_monitor", { closeOnly: true });
    this.opened = false;
  }

  setDeck(id: string | null, weights: number[], split: boolean) {
    this.deck = { id, weights: [...weights], split };
    this.snapshot = undefined;
    this.generation++;
    this.publish();
  }

  update(snapshot: TimingSnapshot) {
    this.snapshot = snapshot;
    this.publish();
  }

  private publish() {
    this.revision++;
    if (!this.opened || this.publishing) return;
    this.publishing = true;
    // Keep only the latest state while a drag generates updates faster than IPC.
    const send = async () => {
      let sent = -1;
      while (this.opened && sent !== this.revision) {
        sent = this.revision;
        const generation = this.generation;
        const message: MonitorState = {
          revision: sent, generation,
          snapshot: this.snapshot, theme: document.documentElement.dataset.theme ?? "dark",
        };
        if (this.sentGeneration !== generation) message.deck = this.deck;
        await emitTo("monitor", "monitor-state", message);
        this.sentGeneration = generation;
      }
    };
    void send().catch(this.actions.error).finally(() => { this.publishing = false; });
  }
}
