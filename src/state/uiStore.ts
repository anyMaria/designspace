import { create } from 'zustand';
import type { Tool, WheelMode } from '@/canvas/input';

export type PanelTab = 'list' | 'details' | 'actions';
export type DotGridDensity = 'fine' | 'normal' | 'wide';
/** "System" follows the OS `prefers-reduced-motion` media query; "On"/"Off" override it —
 * Settings → Canvas (§2.14). */
export type ReduceMotionSetting = 'system' | 'on' | 'off';

interface UiState {
  tool: Tool;
  wheelMode: WheelMode;
  panelOpen: boolean;
  panelTab: PanelTab;
  minimapOpen: boolean;
  /** Machine setting: open the app in full screen (Patch 1 · B1). */
  startFullscreen: boolean;
  /** Machine setting: the name pill under a hovered card (Patch 1 · B3). */
  showNamesOnHover: boolean;
  /** Machine setting: closing the window only hides it, so phones keep syncing. */
  keepRunning: boolean;
  /** Machine setting: signed in to MyJDownloader, so posts get their video or pictures. */
  jdownloader: boolean;
  /** Machine setting: the owner has been told once that JDownloader can do that. */
  jdHintShown: boolean;
  /** Machine setting: older video links have been offered once, see `offerOldLinks`. */
  jdOldOffered: boolean;
  /** Machine setting: Ctrl+Shift+Space opens Quick add from any program. */
  quickShortcut: boolean;
  /** Live state, not persisted. */
  fullscreen: boolean;
  dotGridDensity: DotGridDensity;
  reduceMotion: ReduceMotionSetting;
  settingsOpen: boolean;
  /** Which page Settings opens on; `null` for its usual one. */
  settingsPage: 'contentNetwork' | null;

  setTool: (tool: Tool) => void;
  setWheelMode: (mode: WheelMode) => void;
  togglePanel: () => void;
  setPanelTab: (tab: PanelTab) => void;
  toggleMinimap: () => void;
  setStartFullscreen: (v: boolean) => void;
  setShowNamesOnHover: (v: boolean) => void;
  setKeepRunning: (v: boolean) => void;
  setJdownloader: (v: boolean) => void;
  setQuickShortcut: (v: boolean) => void;
  openSettingsAt: (page: 'contentNetwork') => void;
  setFullscreen: (v: boolean) => void;
  setDotGridDensity: (v: DotGridDensity) => void;
  setReduceMotion: (v: ReduceMotionSetting) => void;
  setSettingsOpen: (v: boolean) => void;
}

/** Machine-local UI state (not persisted to the library DB) — §5.5. Settings persistence lands
 * with M2/M7; for M0 this just holds in-memory defaults. */
export const useUiStore = create<UiState>((set) => ({
  tool: 'select',
  wheelMode: 'zoom',
  panelOpen: true,
  panelTab: 'list',
  minimapOpen: true,
  startFullscreen: true,
  showNamesOnHover: true,
  keepRunning: false,
  jdownloader: false,
  jdHintShown: false,
  jdOldOffered: false,
  quickShortcut: true,
  fullscreen: false,
  dotGridDensity: 'normal',
  reduceMotion: 'system',
  settingsOpen: false,
  settingsPage: null,

  setTool: (tool) => set({ tool }),
  setWheelMode: (wheelMode) => set({ wheelMode }),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),
  setPanelTab: (panelTab) => set({ panelTab }),
  toggleMinimap: () => set((s) => ({ minimapOpen: !s.minimapOpen })),
  setStartFullscreen: (startFullscreen) => set({ startFullscreen }),
  setShowNamesOnHover: (showNamesOnHover) => set({ showNamesOnHover }),
  setKeepRunning: (keepRunning) => set({ keepRunning }),
  setJdownloader: (jdownloader) => set({ jdownloader }),
  setQuickShortcut: (quickShortcut) => set({ quickShortcut }),
  openSettingsAt: (settingsPage) => set({ settingsOpen: true, settingsPage }),
  setFullscreen: (fullscreen) => set({ fullscreen }),
  setDotGridDensity: (dotGridDensity) => set({ dotGridDensity }),
  setReduceMotion: (reduceMotion) => set({ reduceMotion }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen, settingsPage: null }),
}));
