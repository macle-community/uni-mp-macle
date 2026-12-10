import type { Rule } from '../domain/types';

/**
 * Hand-maintained rule supplements.
 *
 * `src/core/rules/rules.ts` is **generated** by `scripts/extract-rules.ts` from the
 * upstream `index.js`. These entries are Macle-specific APIs that have no WeChat
 * documentation page, so they cannot be extracted from that source. Keeping them here
 * (rather than editing the generated file) means `npm run extract-rules` no longer
 * deletes them.
 *
 * **Status semantics:** `0` = supported, `1` = partially supported, `2` = unsupported.
 */
export const SUPPLEMENTAL_APIS: Record<string, Rule> = {
  createWebviewContext: { status: 0, desc: 'Create a WebviewContext object for web-view messaging', body: {} },
  getAuthCode: { status: 0, desc: 'Obtain user authorization code (login credential)', body: {} },
  getOpenUserInfo: { status: 0, desc: 'Obtain user public information', body: {} },
  getStatusBarHeight: { status: 0, desc: 'Get status bar height', body: {} },
  isOnline: { status: 0, desc: 'Determine current network connection status', body: {} },
  setCustomEvent: { status: 0, desc: 'Register a mini program custom event', body: {} },
  removeCustomEvent: { status: 0, desc: 'Remove a mini program custom event listener', body: {} },
  capsuleStyle: { status: 0, desc: 'Set the capsule style', body: {} },
  setCapsuleShow: { status: 0, desc: 'Set whether to hide the capsule', body: {} },
  setSwipeBack: { status: 0, desc: 'Configure swipe-back gesture', body: {} },
  reportLog: { status: 0, desc: 'Custom log reporting interface', body: {} },
  cancelAuthorize: { status: 0, desc: 'Cancel part of mini program authorization', body: {} },
  deauthorize: { status: 0, desc: 'Cancel all mini program authorization', body: {} },
  cancelTimer: { status: 0, desc: 'Cancel countdown timer', body: {} },
  createTimer: { status: 0, desc: 'Create countdown timer', body: {} },
  gotoBrowser: { status: 0, desc: 'Jump to a third-party app/browser', body: {} },
  startPay: { status: 0, desc: 'Start Macle payment', body: {} },
  submitReport: { status: 0, desc: 'Submit report', body: {} },
  getsmallappinfo: { status: 0, desc: 'Query basic mini program info', body: {} },
  backgroundFetchData: { status: 0, desc: 'Get pre-fetched background data', body: {} },
};

/**
 * Generated rules whose upstream `status` value was overridden by hand.
 *
 * The upstream `index.js` records the *WeChat* compatibility status; these Macle
 * overrides correct entries whose real Macle support differs. Keeping them declared
 * makes the divergence explicit and re-applied after every `extract-rules` run.
 * Keyed by the rule table (`apis` / `components`) then by rule name.
 */
export const RULE_STATUS_OVERRIDES: Record<'apis' | 'components', Record<string, number>> = {
  apis: {
    reportPerformance: 0,
    NodesRef: 0,
  },
  components: {
    'cover-image': 0,
    'cover-view': 0,
    camera: 0,
    map: 0,
  },
};
