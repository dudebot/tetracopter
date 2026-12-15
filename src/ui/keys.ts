import { PilotInput } from '../sim/Simulation';

/**
 * The key bindings, as data. The on-screen key map, the README table and
 * the keyboard handler are all built from this list.
 */

export interface FlightKey {
    /** KeyboardEvent.code values */
    codes: string[];
    axis: keyof PilotInput;
    sign: 1 | -1;
}

export const FLIGHT_KEYS: FlightKey[] = [
    { codes: ['KeyW'], axis: 'forward', sign: 1 },
    { codes: ['KeyS'], axis: 'forward', sign: -1 },
    { codes: ['KeyA'], axis: 'left', sign: 1 },
    { codes: ['KeyD'], axis: 'left', sign: -1 },
    { codes: ['Space'], axis: 'up', sign: 1 },
    { codes: ['ShiftLeft', 'ShiftRight'], axis: 'up', sign: -1 },
    { codes: ['ArrowUp'], axis: 'pitch', sign: 1 },
    { codes: ['ArrowDown'], axis: 'pitch', sign: -1 },
    { codes: ['ArrowLeft'], axis: 'yaw', sign: 1 },
    { codes: ['ArrowRight'], axis: 'yaw', sign: -1 },
    { codes: ['KeyQ'], axis: 'roll', sign: -1 },
    { codes: ['KeyE'], axis: 'roll', sign: 1 },
];

export type CommandId = 'reset' | 'kick' | 'pause' | 'retarget' | 'thrust' | 'trail' | 'follow';

export const COMMAND_KEYS: { code: string; command: CommandId }[] = [
    { code: 'KeyR', command: 'reset' },
    { code: 'KeyK', command: 'kick' },
    { code: 'KeyP', command: 'pause' },
    { code: 'KeyH', command: 'retarget' },
    { code: 'KeyT', command: 'thrust' },
    { code: 'KeyL', command: 'trail' },
    { code: 'KeyF', command: 'follow' },
];

/** What is shown to the user. Order is display order. */
export const KEY_MAP: { keys: string; action: string }[] = [
    { keys: 'W / S', action: 'Move the target forward / back' },
    { keys: 'A / D', action: 'Move the target left / right' },
    { keys: 'Space / Shift', action: 'Move the target up / down' },
    { keys: '↑ / ↓', action: 'Pitch the target nose up / nose down' },
    { keys: '← / →', action: 'Yaw the target left / right' },
    { keys: 'Q / E', action: 'Roll the target left / right' },
    { keys: 'K', action: 'Shove the craft (the same shove the shove test uses)' },
    { keys: 'H', action: 'Hold here: move the target to where the craft is now' },
    { keys: 'R', action: 'Reset' },
    { keys: 'P', action: 'Pause' },
    { keys: 'T / L / F', action: 'Toggle thrust arrows / trail / camera follow' },
    { keys: 'Mouse drag / wheel', action: 'Orbit / zoom the camera' },
];
