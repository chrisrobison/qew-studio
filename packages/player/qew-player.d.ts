/** Types for the `<qew-player>` custom element (package `qew-player`). */
export interface QewTimeline { format: 'qew-timeline'; version: string; composition: { title: string; width: number; height: number; fps: number; duration: number; bpm: number }; tracks: unknown[]; clips: unknown[]; variables?: Record<string, { value: QewVariableValue; type: string }>; warnings: { line: number; message: string }[] }
export type QewVariableValue = string | number | boolean | null | QewVariableValue[] | { [key: string]: QewVariableValue };
export interface QewVariableChange { name: string; value: QewVariableValue; previous: QewVariableValue }
export interface QewErrorDetail { message: string; line: number | null; fatal: boolean; file?: string | null }

export class QewPlayerElement extends HTMLElement {
  /** URL of a `.qew` script (or leave empty and use an inline `<script type="text/qew">`). */
  src: string | null;
  controls: boolean;
  /** Opt-in (needs `controls`): hide the bar until playback starts, fade it when idle, show it on pointer movement or focus. */
  autohide: boolean;
  autoplay: boolean;
  loop: boolean;
  muted: boolean;
  /** Play audio clips through the Web Audio mixer (sample-accurate loops, in-points and pan). */
  webaudio: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  volume: number;
  /** A compiled timeline; setting it loads it without parsing. */
  timeline: QewTimeline | null;
  /** Map of media path to URL (blob:, data: or http) overriding normal resolution. */
  assets: Record<string, string> | null;
  /** Base URL for relative media paths when a timeline is supplied directly. */
  baseUrl: string | null;
  load(input: string | { source: string } | QewTimeline): Promise<void>;
  /** Set a declared runtime variable; updates bound text immediately without restarting playback. */
  set(name: string, value: QewVariableValue): this;
  get(name: string): QewVariableValue;
  readonly variables: Record<string, QewVariableValue>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  addEventListener<K extends 'ready' | 'timeupdate' | 'play' | 'pause' | 'seeked' | 'ended' | 'stalled' | 'resumed' | 'autoplayblocked'>(type: K, listener: (e: CustomEvent) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: 'variablechange', listener: (e: CustomEvent<QewVariableChange>) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: 'error', listener: (e: CustomEvent<QewErrorDetail>) => void, options?: boolean | AddEventListenerOptions): void;
}
declare global { interface HTMLElementTagNameMap { 'qew-player': QewPlayerElement } }
