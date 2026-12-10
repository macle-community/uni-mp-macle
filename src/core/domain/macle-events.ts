/**
 * Canonical list of WeChat native event names that Macle supports through the
 * dynamic-event bridge.
 *
 * Before this module existed the list was duplicated in two places with no shared
 * source: `transformers/template.ts` (as a `Set` used to decide which `bind:`
 * bindings to rewrite) and `transformers/runtime-patches.ts` (as a JS array literal
 * embedded in the generated page patch). Adding an event to one and forgetting the
 * other silently produced bindings with no matching handler.
 *
 * Consumers:
 * - `MACLE_DYNAMIC_EVENTS` — the `Set` for template rewriting.
 * - `macleDynamicEventNamesJs()` — the JSON array literal interpolated into the
 *   generated runtime patch, so the emitted JS always matches the transformer.
 */
export const MACLE_DYNAMIC_EVENT_NAMES = [
  'tap',
  'longpress',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'input',
  'change',
  'confirm',
  'submit',
  'focus',
  'blur',
  'scroll',
] as const;

export type MacleDynamicEventName = (typeof MACLE_DYNAMIC_EVENT_NAMES)[number];

export const MACLE_DYNAMIC_EVENTS: ReadonlySet<string> = new Set<string>(MACLE_DYNAMIC_EVENT_NAMES);

/** JSON array literal of the event names, for embedding in generated runtime code. */
export function macleDynamicEventNamesJs(): string {
  return JSON.stringify(MACLE_DYNAMIC_EVENT_NAMES);
}
