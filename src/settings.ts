// Name of the plugin (must match the `name` of the package.json).
export const PLUGIN_NAME = 'homebridge-panasonic-smart-app';

// The platform the plugin creates (see config.json).
export const PLATFORM_NAME = 'Panasonic Smart App Platform';

// 360 sec = 6 min
export const LOGIN_RETRY_DELAY = 360 * 1000;

export const MAX_NO_OF_FAILED_LOGIN_ATTEMPTS = 5;

// A failed startup device-list fetch is retried after this delay (until it
// succeeds), since cached accessories stay uncontrollable until then.
// 60 sec = 1 min
export const DISCOVERY_RETRY_DELAY = 60 * 1000;

// Used to renew the token periodically. Only a safety measure, since we are handling
// network errors dynamically and re-issuing a login upon a 401 Unauthorized error.
// 604,800 sec = 7 days
export const LOGIN_TOKEN_REFRESH_INTERVAL = 604800 * 1000;

// On startup a saved token younger than this is reused as-is (its acquisition
// time is stored alongside it); an older one is validated/refreshed via
// RefreshToken1 first. Keep this below the token's server lifetime, which is at
// least LOGIN_TOKEN_REFRESH_INTERVAL. 259,200 sec = 3 days.
export const STORED_TOKEN_MAX_REUSE_AGE = 259200 * 1000;

// 60 sec = 1 min
export const DEVICE_STATUS_REFRESH_INTERVAL = 60 * 1000;

// When a device keeps failing to respond, its polling backs off exponentially
// up to this many refresh intervals between attempts (see DevicePoller).
export const MAX_REFRESH_BACKOFF_INTERVALS = 8;

// The first Homebridge version whose Matter support has what the plugin needs
// (see PanasonicPlatform.detectMatter).
export const MATTER_MIN_HOMEBRIDGE_VERSION = '2.5.1';

// The bridge's Matter server can still be starting when the plugin registers
// its accessories: try for 10 x 3 sec = 30 sec.
export const MATTER_REGISTER_ATTEMPTS = 10;
export const MATTER_REGISTER_RETRY_DELAY = 3 * 1000;
