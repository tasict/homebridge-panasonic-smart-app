import type PanasonicPlatform from './platform';
import { SECONDS_BETWEEN_REQUEST } from './const';
import { TransientApiError } from './exceptions';
import { DEVICE_STATUS_REFRESH_INTERVAL, MAX_REFRESH_BACKOFF_INTERVALS } from './settings';
import { SmartAppDevice, SmartAppDeviceInfo } from './types';

/** An accessory (HomeKit or Matter) that shows a device's status. */
export interface DeviceSubscriber {
  /** Command types this accessory needs from every status poll. */
  readonly statusCommandTypes: string[];
  /** Whether status polls may use the local (LAN) path when the module is reachable. */
  readonly readsStatusLocally: boolean;
  /** A status was fetched, or another accessory of the device changed the cached one. */
  onStatus(status: SmartAppDeviceInfo): void;
  /** The device could not be read. */
  onUnreachable(error: Error): void;
}

/**
 * Polls one device's status and sends its commands, for every accessory that
 * shows the device: a device published over both HomeKit and Matter is still
 * polled once (the cloud is rate limited, and a fetched status replaces the
 * cached one, so two polls asking for different codes would undo each other).
 *
 * Only one poll per device is ever in flight, and polling backs off
 * exponentially while the device or the server keeps failing, so a slow
 * server can never pile up overlapping polls in the request queue.
 */
export default class DevicePoller {
  // Used to stagger the polling of devices created back-to-back during
  // discovery, so they don't all enqueue their polls on the same tick.
  private static _pollStartCounter = 0;

  private readonly subscribers = new Set<DeviceSubscriber>();

  private _startTimeout: NodeJS.Timeout | undefined;
  private _refreshInterval: NodeJS.Timeout | undefined;
  private _refreshInFlight = false;
  private _consecutiveRefreshFailures = 0;
  private _intervalsToSkip = 0;

  constructor(
    private readonly platform: PanasonicPlatform,
    public device: SmartAppDevice,
  ) {}

  private get name(): string {
    return this.device?.NickName || this.device?.GWID || 'Unknown';
  }

  /**
   * Adds an accessory and starts polling if it is the first one. The start is
   * staggered per device so all intervals don't fire on the same tick.
   */
  subscribe(subscriber: DeviceSubscriber) {
    this.subscribers.add(subscriber);
    if (this._startTimeout !== undefined || this._refreshInterval !== undefined) {
      return;
    }

    const offset = DevicePoller._pollStartCounter++ * SECONDS_BETWEEN_REQUEST * 1000;

    this._startTimeout = setTimeout(() => {
      this._startTimeout = undefined;
      this.refresh();

      this._refreshInterval = setInterval(
        this.refresh.bind(this),
        DEVICE_STATUS_REFRESH_INTERVAL,
      );
    }, offset);
  }

  /** Removes an accessory; polling stops with the last one. */
  unsubscribe(subscriber: DeviceSubscriber) {
    this.subscribers.delete(subscriber);
    if (this.subscribers.size > 0) {
      return;
    }
    if (this._startTimeout) {
      clearTimeout(this._startTimeout);
      this._startTimeout = undefined;
    }
    if (this._refreshInterval) {
      clearInterval(this._refreshInterval);
      this._refreshInterval = undefined;
    }
  }

  /** Retrieves the device status from Smart App and hands it to the accessories. */
  async refresh() {
    // Never overlap polls: if the previous one is still queued or running
    // (slow server), this tick is a no-op instead of queueing another one.
    if (this._refreshInFlight) {
      this.platform.log.debug(`Skipping refresh for '${this.name}' `
        + '- the previous refresh is still in progress.');
      return;
    }

    if (this._intervalsToSkip > 0) {
      this._intervalsToSkip--;
      return;
    }

    this._refreshInFlight = true;
    this.platform.log.debug(`Refresh status for device '${this.name}'`);

    try {
      const subscribers = [...this.subscribers];
      const commandTypes = new Set<string>();
      for (const subscriber of subscribers) {
        subscriber.statusCommandTypes.forEach((commandType) => commandTypes.add(commandType));
      }

      const status = await this.platform.smartApp.fetchDeviceInfo(
        this.device,
        [...commandTypes],
        subscribers.every((subscriber) => subscriber.readsStatusLocally),
      );

      // null: the poll was dropped for a global reason (full queue,
      // rate-limit pause, shutdown) - not this device's fault, so don't
      // mark it Not Responding or back off its polling.
      if (status === null) {
        return;
      }

      if (status === undefined) {
        this.onRefreshFailure();
        return;
      }

      this._consecutiveRefreshFailures = 0;
      this._intervalsToSkip = 0;

      if (this.platform.log.debugMode) {
        this.platform.log.debug(JSON.stringify(status));
      }
      this.subscribers.forEach((subscriber) => subscriber.onStatus(status));
    } catch (error) {
      if (error instanceof TransientApiError) {
        this.platform.log.debug(error.message);
        return;
      }

      this.platform.log.error('An error occurred while refreshing the device status. '
        + 'Turn on debug mode for more information.');

      // Only log if a Promise rejection reason was provided.
      // Some errors are already logged at source.
      if (error) {
        this.platform.log.debug(error);
      }

      this.onRefreshFailure();
    } finally {
      this._refreshInFlight = false;
    }
  }

  /**
   * Marks the accessories unreachable and backs off the polling exponentially
   * (skip 1, 3, 7, ... intervals, capped) while the failures persist. The next
   * successful refresh or command resets the backoff.
   */
  private onRefreshFailure() {
    this._consecutiveRefreshFailures++;
    this._intervalsToSkip = Math.min(
      2 ** this._consecutiveRefreshFailures,
      MAX_REFRESH_BACKOFF_INTERVALS,
    ) - 1;

    const error = new Error(`Could not read the status of '${this.name}'.`);
    this.subscribers.forEach((subscriber) => subscriber.onUnreachable(error));
  }

  /**
   * Sends a command through the priority queue for `sender`. Returns whether
   * it succeeded. A success proves the device is reachable, so the poll
   * backoff is reset, and the device's other accessories get the new state; a
   * failure schedules a refresh to correct what the accessories show.
   */
  async sendCommand(
    sender: DeviceSubscriber,
    command: string,
    value: string,
    subDeviceId?: number,
  ): Promise<boolean> {
    try {
      // Only send non-empty payloads to prevent a '500 Internal Server Error'
      this.platform.log.debug(
        `Sending command '${command}' with value '${value}' to device '${this.name}'`);

      await this.platform.smartApp.doCommand(this.device, command, value, subDeviceId);

      this._consecutiveRefreshFailures = 0;
      this._intervalsToSkip = 0;

      // After the sender, which may still have to update the cache itself (a
      // sub-device's state has no code of its own).
      setImmediate(() => this.notifyOthers(sender));
      return true;

    } catch (error) {
      if (error instanceof TransientApiError) {
        this.platform.log.debug(error.message);
        return false;
      }

      this.platform.log.error('An error occurred while sending a device update. '
        + 'Turn on debug mode for more information.');

      // Only log if a Promise rejection reason was provided.
      // Some errors are already logged at source.
      if (error) {
        this.platform.log.debug(error);
      }

      // The accessory may already show the new state - re-sync from the
      // device so it doesn't keep showing one that never applied.
      this._intervalsToSkip = 0;
      this.refresh();
      return false;
    }
  }

  private notifyOthers(sender: DeviceSubscriber) {
    const status = this.platform.smartApp.getCachedStatus(this.device);
    if (status === undefined) {
      return;
    }
    for (const subscriber of this.subscribers) {
      if (subscriber !== sender) {
        subscriber.onStatus(status);
      }
    }
  }
}
