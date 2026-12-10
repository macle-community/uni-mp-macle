import { MACLE_LOGIN_ADAPTER, MACLE_USER_PROFILE_ADAPTER } from './auth';
import { MACLE_SYSTEM_INFO_ADAPTER, MACLE_SYSTEM_INFO_SYNC_ADAPTER } from './system';
import { buildOptionSanitizerAdapter } from './sanitize-options';
import {
  MACLE_ARRAY_BUFFER_TO_BASE64_ADAPTER,
  MACLE_BASE64_TO_ARRAY_BUFFER_ADAPTER,
  MACLE_CAN_I_USE_ADAPTER,
  MACLE_NEXT_TICK_ADAPTER,
  MACLE_REPORT_ANALYTICS_ADAPTER,
  MACLE_VIBRATE_LONG_ADAPTER,
  MACLE_VIBRATE_SHORT_ADAPTER,
} from './polyfills';

const API_ADAPTER_MAP: Record<string, string> = {
  login: MACLE_LOGIN_ADAPTER,
  getUserProfile: MACLE_USER_PROFILE_ADAPTER,
  getSystemInfoSync: MACLE_SYSTEM_INFO_SYNC_ADAPTER,
  getSystemInfo: MACLE_SYSTEM_INFO_ADAPTER,
  base64ToArrayBuffer: MACLE_BASE64_TO_ARRAY_BUFFER_ADAPTER,
  arrayBufferToBase64: MACLE_ARRAY_BUFFER_TO_BASE64_ADAPTER,
  nextTick: MACLE_NEXT_TICK_ADAPTER,
  canIUse: MACLE_CAN_I_USE_ADAPTER,
  vibrateShort: MACLE_VIBRATE_SHORT_ADAPTER,
  vibrateLong: MACLE_VIBRATE_LONG_ADAPTER,
  reportAnalytics: MACLE_REPORT_ANALYTICS_ADAPTER,
  request: buildOptionSanitizerAdapter('request', [
    'responseType',
    'enableHttp2',
    'enableQuic',
    'enableCache',
    'enableHttpDNS',
    'httpDNSServiceId',
    'enableChunked',
    'forceCellularNetwork',
    'useHighPerformanceMode',
    'enableProfile',
    'redirect',
  ]),
  navigateTo: buildOptionSanitizerAdapter('navigateTo', ['routeType']),
  showModal: buildOptionSanitizerAdapter('showModal', ['placeholderText']),
  compressImage: buildOptionSanitizerAdapter('compressImage', [
    'compressedWidth',
    'compressedHeight',
  ]),
  getLocation: buildOptionSanitizerAdapter('getLocation', [
    'altitude',
    'isHighAccuracy',
    'highAccuracyExpireTime',
  ]),
};

export function getWxApiAdapterSource(apiName: string): string | undefined {
  return API_ADAPTER_MAP[apiName];
}

/**
 * Every generated adapter snippet, keyed by the API it adapts.
 *
 * Exposed so a unit test can parse each snippet with Babel: these are JavaScript
 * templates embedded in TypeScript strings, so nothing else type-checks or even
 * tokenizes them before they are injected into a user's bundle. A syntax error here
 * would only surface as a broken build in the user's project.
 */
export const WX_API_ADAPTER_SOURCES: Readonly<Record<string, string>> = API_ADAPTER_MAP;
