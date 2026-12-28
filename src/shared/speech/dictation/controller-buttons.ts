/** Every button topo-desktop-agent can name, and what is printed on it. */
const CONTROLLER_BUTTON_LABELS = {
  a: 'A',
  b: 'B',
  x: 'X',
  y: 'Y',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  lb: 'LB',
  rb: 'RB',
  lt: 'LT',
  rt: 'RT',
  ls: 'LS',
  rs: 'RS',
  view: 'View',
  menu: 'Menu',
  y1: 'Y1',
  y2: 'Y2',
  'legion-left': 'Legion L',
  'legion-right': 'Legion R'
} as const
export type ControllerButton = keyof typeof CONTROLLER_BUTTON_LABELS

export function isControllerButton(value: unknown): value is ControllerButton {
  return typeof value === 'string' && Object.hasOwn(CONTROLLER_BUTTON_LABELS, value)
}

export function controllerButtonLabel(button: ControllerButton): string {
  return CONTROLLER_BUTTON_LABELS[button]
}
