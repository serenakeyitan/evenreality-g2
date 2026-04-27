// Screen state machine. Drives the HUD into one of 4 well-defined modes,
// each with its own paint function and gesture meaning.
//
// LISTENING   — default; ASR partials show, no actions wanted
// SUGGESTING  — 3 options on screen, gestures pick or skip
// CONFIRMED   — 1.5s echo of what user picked + XP gained, auto-returns
// MENU        — settings: agent / mode / summary / exit
//
// Transitions:
//   LISTENING  --trigger-->  SUGGESTING
//   SUGGESTING --pick-->     CONFIRMED   (1.5s) --> LISTENING
//   SUGGESTING --skip-->     LISTENING
//   *          --⊙⊙-->       MENU         (toggles)
//   MENU       --⊙⊙-->       previous screen

export type Screen = 'listening' | 'suggesting' | 'confirmed' | 'menu'

export type MenuItemKey = 'agent' | 'mode' | 'summary' | 'exit'

export const MENU_ORDER: MenuItemKey[] = ['agent', 'mode', 'summary', 'exit']
