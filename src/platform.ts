import {
  API,
  APIEvent,
  Characteristic,
  DynamicPlatformPlugin,
  Logger,
  MatterAccessory,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';
import SmartAppApi from './smart-app';
import DehumidifierAccessory from './accessories/dehumidifier';
import ClimateAccessory from './accessories/climate';
import AirPurifierAccessory from './accessories/airpurifier';
import ErvAccessory from './accessories/erv';
import SmartSwitchAccessory from './accessories/smart-switch';
import LaundryAccessory, { resolveLaundryStatus } from './accessories/laundry';
import BaseMatterAccessory from './accessories/matter/base';
import ClimateMatterAccessory from './accessories/matter/climate';
import AirPurifierMatterAccessory from './accessories/matter/airpurifier';
import ErvMatterAccessory from './accessories/matter/erv';
import SmartSwitchMatterAccessory from './accessories/matter/smart-switch';
import LaundryMatterAccessory from './accessories/matter/laundry';
import DevicePoller from './device-poller';

import PanasonicPlatformLogger from './logger';
import { PanasonicAccessoryContext, PanasonicPlatformConfig, SmartAppDevice } from './types';
import { isRefusal } from './exceptions';
import {
  DISCOVERY_RETRY_DELAY,
  LOGIN_RETRY_DELAY,
  MATTER_MIN_HOMEBRIDGE_VERSION,
  MATTER_REGISTER_ATTEMPTS,
  MATTER_REGISTER_RETRY_DELAY,
  MAX_NO_OF_FAILED_LOGIN_ATTEMPTS,
  PLATFORM_NAME,
  PLUGIN_NAME,
} from './settings';

// Smart App DeviceType values (equal to the TaiSEIA SA type ids).
enum SupportDeviceType {
  Climate = '1',
  WashMachine = '3',
  Dehumidifier = '4',
  Dryer = '6',
  AirPurifier = '8',
  HeatExchanger = '14',
  SmartSwitch = '17',
}

// Where a device is published.
type Protocol = 'hap' | 'both' | 'matter';

/**
 * Panasonic Smart App Platform Plugin for Homebridge
 * Based on https://github.com/homebridge/homebridge-plugin-template
 */
export default class PanasonicPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service = this.api.hap.Service;
  public readonly Characteristic: typeof Characteristic = this.api.hap.Characteristic;

  // Used to track restored cached accessories
  private readonly accessories: PlatformAccessory<PanasonicAccessoryContext>[] = [];

  // Active accessory handlers, keyed by accessory UUID, so we can stop their polling.
  private readonly handlers = new Map<string, { dispose(): void }>();

  // One status poller per device, keyed by GWID, shared by its accessories.
  private readonly pollers = new Map<string, DevicePoller>();

  // Matter (Homebridge 2 with Matter enabled on this plugin's bridge only):
  // cached accessories by UUID, and the active handlers by GWID.
  private matterEnabled = false;
  private readonly matterAccessories = new Map<string, MatterAccessory>();
  private readonly matterHandlers = new Map<string, BaseMatterAccessory>();

  // Pending login or device-discovery retry (they never overlap).
  private _retryTimeout: NodeJS.Timeout | undefined;
  private noOfFailedLoginAttempts = 0;
  private isShutDown = false;

  public readonly smartApp: SmartAppApi;
  public readonly log: PanasonicPlatformLogger;

  public platformConfig: PanasonicPlatformConfig;

  /**
   * This constructor is where you should parse the user config
   * and discover/register accessories with Homebridge.
   *
   * @param logger Homebridge logger
   * @param config Homebridge platform config
   * @param api Homebridge API
   */
  constructor(
    homebridgeLogger: Logger,
    config: PlatformConfig,
    public readonly api: API,
  ) {
    this.platformConfig = config as PanasonicPlatformConfig;

    // Initialise logging utility
    this.log = new PanasonicPlatformLogger(homebridgeLogger, this.platformConfig.debugMode);

    // Create Smart App communication module
    this.smartApp = new SmartAppApi(
      this.platformConfig,
      this.log,
      this.api.user.storagePath(),
    );

    /**
     * When this event is fired it means Homebridge has restored all cached accessories from disk.
     * Dynamic Platform plugins should only register new accessories after this event was fired,
     * in order to ensure they weren't added to homebridge already. This event can also be used
     * to start discovery of new accessories.
     */
    this.api.on(APIEvent.DID_FINISH_LAUNCHING, () => {
      this.log.debug('Finished launching and restored cached accessories.');
      this.configurePlugin();
    });

    // Stop all timers on shutdown so we don't leak intervals or keep hitting the API.
    this.api.on(APIEvent.SHUTDOWN, () => {
      this.isShutDown = true;
      clearTimeout(this._retryTimeout);
      this.smartApp.dispose();
      this.handlers.forEach(handler => handler.dispose());
      this.handlers.clear();
      this.matterHandlers.forEach(handler => handler.dispose());
      this.matterHandlers.clear();
    });
  }

  async configurePlugin() {
    this.matterEnabled = this.detectMatter();
    await this.loginAndDiscoverDevices();
  }

  async loginAndDiscoverDevices() {
    if (!this.platformConfig.email) {
      this.log.error('Email is not configured - aborting plugin start. '
        + 'Please set the field `email` in your config and restart Homebridge.');
      return;
    }

    if (!this.platformConfig.password) {
      this.log.error('Password is not configured - aborting plugin start. '
        + 'Please set the field `password` in your config and restart Homebridge.');
      return;
    }

    this.log.info('Preparing Smart App session.');
    this.smartApp.startSession()
      .then(() => {
        this.log.info('Smart App session ready.');
        this.noOfFailedLoginAttempts = 0;
        this.discoverDevices();
      })
      .catch((error) => {
        if (this.isShutDown) {
          return;
        }
        this.log.error('Could not establish a Smart App session. '
          + 'Skipping device discovery.');

        // Only a refused login counts: during an outage (e.g. the router is
        // still starting after a power cut) it is retried until it works.
        if (!isRefusal(error)) {
          this.log.error('The Smart App server can\'t be reached or is having issues. '
            + `Trying again in ${LOGIN_RETRY_DELAY / 1000} seconds.`);
          this._retryTimeout = setTimeout(
            this.loginAndDiscoverDevices.bind(this), LOGIN_RETRY_DELAY);
          return;
        }
        this.noOfFailedLoginAttempts++;

        if (this.noOfFailedLoginAttempts < MAX_NO_OF_FAILED_LOGIN_ATTEMPTS) {
          this.log.error(
            'The Smart App server might be experiencing issues at the moment. '
            + `The plugin will try to log in again in ${LOGIN_RETRY_DELAY / 1000} seconds. `
            + 'If the issue persists, make sure you configured the correct email and password '
            + 'and run the latest version of the plugin. '
            + 'Restart Homebridge when you change your config.',
          );

          this._retryTimeout = setTimeout(
            this.loginAndDiscoverDevices.bind(this),
            LOGIN_RETRY_DELAY,
          );
        } else {
          this.log.error(
            'Maximum number of failed login attempts reached '
            + `(${MAX_NO_OF_FAILED_LOGIN_ATTEMPTS}). `
            + 'Check your login details and restart Homebridge to reset the plugin.',
          );
        }
      });
  }

  /**
   * This function is invoked when Homebridge restores cached accessories from disk at startup.
   * It should be used to set up event handlers for characteristics and update respective values.
   */
  configureAccessory(accessory: PlatformAccessory) {
    this.log.info(`Loading accessory '${accessory.displayName}' from cache.`);

    /**
     * We don't have to set up the handlers here,
     * because our device discovery function takes care of that.
     *
     * But we need to add the restored accessory to the
     * accessories cache so we can access it during that process.
     */
    this.accessories.push(accessory as PlatformAccessory<PanasonicAccessoryContext>);
  }

  /** Homebridge 2: called for every cached Matter accessory, before launching finishes. */
  configureMatterAccessory(accessory: MatterAccessory) {
    this.matterAccessories.set(accessory.UUID, accessory);
  }

  /** The device's status poller, shared by its HomeKit and Matter accessories. */
  pollerFor(device: SmartAppDevice): DevicePoller {
    let poller = this.pollers.get(device.GWID);
    if (poller === undefined) {
      poller = new DevicePoller(this, device);
      this.pollers.set(device.GWID, poller);
    }
    poller.device = device;
    return poller;
  }

  /**
   * Whether this plugin's bridge can publish Matter accessories. Older
   * Homebridge versions with Matter report the plugin's own state updates back
   * to it as controller commands, and have no air quality readings.
   */
  private detectMatter(): boolean {
    const enabled = this.api.versionGreaterOrEqual?.(MATTER_MIN_HOMEBRIDGE_VERSION) === true
      && this.api.isMatterAvailable?.() === true
      && this.api.isMatterEnabled?.() === true
      && this.api.matter !== undefined;

    if (!enabled && (this.configuredGwids('matterDevices').size > 0
      || this.configuredGwids('matterMigrationDevices').size > 0)) {
      this.log.warn('Some devices are set to Matter, but Matter is not enabled on this bridge '
        + `(it needs Homebridge ${MATTER_MIN_HOMEBRIDGE_VERSION} or later) - publishing them `
        + 'over HomeKit instead. See the Matter section of the plugin settings.');
    }
    return enabled;
  }

  /** Where the settings want a device published, as far as that is possible. */
  private resolveProtocol(device: SmartAppDevice): Protocol {
    const gwid = device.GWID.toUpperCase();
    // Both wins: it is the safe one of the two.
    const wanted: Protocol = this.configuredGwids('matterMigrationDevices').has(gwid) ? 'both'
      : this.configuredGwids('matterDevices').has(gwid) ? 'matter' : 'hap';

    if (wanted === 'hap' || !this.matterEnabled) {
      return 'hap';
    }
    if (!this.isMatterDevice(device.DeviceType)) {
      this.log.warn(`'${device.NickName}' is set to Matter, but Homebridge has no Matter type `
        + 'for this kind of appliance - publishing it over HomeKit.');
      return 'hap';
    }
    return wanted;
  }

  isSupportedDevice(deviceType: string): boolean {

    switch (deviceType) {
      case SupportDeviceType.Dehumidifier:
      case SupportDeviceType.Climate:
      case SupportDeviceType.AirPurifier:
      case SupportDeviceType.HeatExchanger:
      case SupportDeviceType.SmartSwitch:
      case SupportDeviceType.WashMachine:
      case SupportDeviceType.Dryer:
        return true;

      default:
        return false;
    }

    return false;

  }

  /** Whether Homebridge has a Matter type that fits the device; it has none for dehumidifiers. */
  isMatterDevice(deviceType: string): boolean {
    return this.isSupportedDevice(deviceType) && deviceType !== SupportDeviceType.Dehumidifier;
  }

  /**
   * Fetches all of the user's devices from Smart App and sets up handlers.
   *
   * Accessories must only be registered once. Previously created accessories
   * must not be registered again to prevent "duplicate UUID" errors.
   */
  async discoverDevices() {
    this.log.info('Discovering devices on Smart App.');

    let smartAppDevices: SmartAppDevice[];
    try {
      smartAppDevices = await this.smartApp.fetchDevices();
    } catch (error) {
      if (this.isShutDown) {
        return;
      }
      // Without the device list the cached accessories get no handlers, so
      // HomeKit can't control them - keep retrying instead of waiting for a
      // restart. An expired token has already triggered a re-login by now.
      this.log.error(`${error instanceof Error ? error.message : String(error)} `
        + `Retrying in ${DISCOVERY_RETRY_DELAY / 1000} seconds.`);
      this._retryTimeout = setTimeout(this.discoverDevices.bind(this), DISCOVERY_RETRY_DELAY);
      return;
    }

    try {
      // Locate LAN modules in the background so reads/commands can prefer the
      // local path. It's non-blocking: accessories start on the cloud and
      // switch to local once discovery finishes.
      this.smartApp.discoverLocalDevices().catch(error => this.log.debug(error));

      // Devices the user excluded via the custom UI (by GWID).
      const excludedGwids = this.configuredGwids('excludedDevices');

      // Devices to publish over Matter, and those of them that then leave HomeKit.
      const matterDevices: SmartAppDevice[] = [];
      const matterOnlyDevices: SmartAppDevice[] = [];

      // Loop over the discovered (indoor) devices and register each
      // one if it has not been registered before.
      for (const device of smartAppDevices) {

        // Check if the device is supported
        if (!this.isSupportedDevice(device.DeviceType)) {
          this.log.info(`Skipping unsupport device '${device.NickName}' with ${device.DeviceType}`);
          continue;
        }

        // A washer or dryer is only useful if its model reports when a cycle
        // is done; without that its sensors could never change.
        if ((device.DeviceType === SupportDeviceType.WashMachine
          || device.DeviceType === SupportDeviceType.Dryer)
          && resolveLaundryStatus(this.smartApp, device) === undefined) {
          this.log.info(`Skipping '${device.NickName}' (${device.Model}): its model doesn't `
            + 'report when a cycle is done. Turn on debug mode and report the CommandList '
            + 'in a GitHub issue to get it supported.');
          continue;
        }

        // Skip devices the user chose not to expose to HomeKit. Any cached
        // accessory for them is removed by the exclusion cleanup below.
        if (excludedGwids.has(device.GWID.toUpperCase())) {
          this.log.info(`Skipping '${device.NickName}' (${device.GWID}) `
            + '- excluded from HomeKit in the plugin settings.');
          continue;
        }

        const protocol = this.resolveProtocol(device);
        if (protocol !== 'hap') {
          matterDevices.push(device);
        }
        if (protocol === 'matter') {
          matterOnlyDevices.push(device);
        } else {
          this.publishToHomeKit(device);
        }
      }

      const publishedGwids = await this.publishToMatter(matterDevices);

      // A device leaves HomeKit only once it really is on Matter.
      for (const device of matterOnlyDevices) {
        if (!publishedGwids.has(device.GWID)) {
          this.log.warn(`Keeping '${device.NickName}' (${device.GWID}) on HomeKit, `
            + 'because it could not be published over Matter.');
          this.publishToHomeKit(device);
          continue;
        }
        const accessory = this.homeKitAccessory(device);
        if (accessory !== undefined) {
          this.log.info(`Removing HomeKit accessory '${accessory.displayName}' `
            + `(${device.GWID}) - it is now published over Matter.`);
          this.removeAccessory(accessory);
        }
      }

      // Remove accessories the user has excluded. Unlike the account-absence
      // cleanup below, this is a deliberate user choice (the device is still on
      // the account), so it needs no confirmation fetch and runs even when the
      // device list came back empty.
      const excludedAccessories = this.accessories.filter(
        accessory => accessory.context.device
          && excludedGwids.has(accessory.context.device.GWID.toUpperCase()));

      for (const accessory of excludedAccessories) {
        this.log.info(`Removing '${accessory.displayName}' `
          + `(${accessory.context.device?.GWID}) - excluded from HomeKit in the settings.`);
        this.removeAccessory(accessory);
      }

      await this.removeUnwantedMatterAccessories(excludedGwids, publishedGwids);

      // At this point, we set up all devices from Smart App, but we did not unregister
      // cached devices that do not exist on the Smart App account anymore.
      // Guard: if the server returned an empty device list (e.g. a temporary
      // glitch that still reports success), skip the cleanup - otherwise a
      // single bad response would wipe every cached accessory and the user
      // would lose their HomeKit room assignments and automations.
      if (smartAppDevices.length === 0) {
        this.log.info('Smart App returned no devices - skipping cached accessory cleanup. '
          + 'If you really removed every device from your account, remove the stale '
          + 'accessories manually via the Homebridge UI.');
        return;
      }

      const isOnAccount = (devices: SmartAppDevice[], gwid: unknown) =>
        devices.some(device => device.GWID === gwid);

      let staleAccessories = this.accessories.filter(
        accessory => accessory.context.device
          && !isOnAccount(smartAppDevices, accessory.context.device.GWID));
      let staleMatterAccessories = this.matterEnabled
        ? [...this.matterAccessories.values()].filter(
          accessory => !isOnAccount(smartAppDevices, accessory.context.gwid))
        : [];

      if (staleAccessories.length > 0 || staleMatterAccessories.length > 0) {
        // A transiently incomplete device list must not unregister accessories
        // (the user would lose their HomeKit room assignments and automations),
        // so confirm the absence with a second fetch before removing anything.
        const confirmedDevices = await this.smartApp.fetchDevices();

        if (confirmedDevices.length === 0) {
          this.log.info('Smart App returned no devices on the confirmation fetch '
            + '- skipping cached accessory cleanup.');
          return;
        }

        staleAccessories = staleAccessories.filter(
          accessory => !isOnAccount(confirmedDevices, accessory.context.device.GWID));
        staleMatterAccessories = staleMatterAccessories.filter(
          accessory => !isOnAccount(confirmedDevices, accessory.context.gwid));
      }

      for (const cachedAccessory of staleAccessories) {
        // This cached device does not exist on the Smart App account (anymore).
        const guid = cachedAccessory.context.device?.GWID;
        this.log.info(`Removing accessory '${cachedAccessory.displayName}' (${guid}) `
          + 'because it does not exist on the Smart App account (anymore?).');

        this.removeAccessory(cachedAccessory);
      }

      await this.removeMatterAccessories(staleMatterAccessories,
        'its device does not exist on the Smart App account (anymore?)');
    } catch (error) {
      this.log.error(error);
    }
  }

  private homeKitAccessory(
    device: SmartAppDevice): PlatformAccessory<PanasonicAccessoryContext> | undefined {
    const uuid = this.api.hap.uuid.generate(device.GWID);
    return this.accessories.find(accessory => accessory.UUID === uuid);
  }

  /** Publishes a device over HomeKit; one that fails must not keep the others from starting. */
  private publishToHomeKit(device: SmartAppDevice) {
    try {
      this.setUpHomeKitAccessory(device);
    } catch (error) {
      this.log.error(`Could not set up '${device.NickName}' (${device.GWID}) `
        + `for HomeKit: ${error}`);
    }
  }

  /** Registers the device's HomeKit accessory, or restores it from the cache. */
  private setUpHomeKitAccessory(device: SmartAppDevice) {
    // Generate a unique id for the accessory.
    // This should be generated from something globally unique,
    // but constant, for example, the device serial number or MAC address
    const uuid = this.api.hap.uuid.generate(device.GWID);

    // Check if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above.
    const existingAccessory = this.homeKitAccessory(device);

    if (existingAccessory !== undefined) {
      // The accessory already exists
      this.log.info(`Restoring accessory '${existingAccessory.displayName}' `
        + `(${device.GWID}) from cache.`);

      // If you need to update the accessory.context then you should run
      // `api.updatePlatformAccessories`. eg.:
      existingAccessory.context.device = device;
      this.api.updatePlatformAccessories([existingAccessory]);

      // Create the accessory handler for the restored accessory
      this.createPanasonicAccessory(device.DeviceType, this, existingAccessory);

    } else {
      this.log.info(`Adding accessory '${device.NickName}' (${device.GWID}).`);
      // The accessory does not yet exist, so we need to create it
      const accessory = new this.api.platformAccessory<PanasonicAccessoryContext>(
        device.NickName || device.Model || device.GWID, uuid);

      // Store a copy of the device object in the `accessory.context` property,
      // which can be used to store any data about the accessory you may need.
      accessory.context.device = device;

      // Create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.createPanasonicAccessory(device.DeviceType, this, accessory);

      // Link the accessory to your platform
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    }
  }

  /**
   * Registers the devices' Matter accessories and returns the GWIDs of those
   * that are published. Homebridge restores no handlers from its cache, so
   * every accessory is registered again on each launch (its pairing and last
   * known state survive).
   */
  private async publishToMatter(devices: SmartAppDevice[]): Promise<Set<string>> {
    const handlers: BaseMatterAccessory[] = [];
    for (const device of devices) {
      try {
        const handler = this.createMatterAccessory(device);
        if (handler !== undefined) {
          this.matterHandlers.get(device.GWID)?.dispose();
          this.matterHandlers.set(device.GWID, handler);
          handlers.push(handler);
        }
      } catch (error) {
        this.log.error(`Could not set up '${device.NickName}' (${device.GWID}) `
          + `for Matter: ${error}`);
      }
    }

    const published = new Set<string>();
    if (handlers.length === 0 || !await this.registerMatterAccessories(handlers)) {
      return published;
    }

    for (const handler of handlers) {
      // Homebridge logs an accessory it refuses without telling the plugin.
      const [main] = handler.accessories;
      const [cluster] = Object.keys(main.clusters ?? {});
      if (await this.api.matter!.getAccessoryState(main.UUID, cluster) === undefined) {
        continue;
      }
      handler.start();
      published.add(handler.device.GWID);
      this.log.info(`${this.matterAccessories.has(main.UUID) ? 'Restored' : 'Added'} `
        + `'${handler.device.NickName}' (${handler.device.GWID}) over Matter.`);
    }
    return published;
  }

  /** Registers the accessories; false if the bridge's Matter server isn't available. */
  private async registerMatterAccessories(handlers: BaseMatterAccessory[]): Promise<boolean> {
    const accessories = handlers.flatMap(handler => handler.accessories);

    for (let attempt = 1; ; attempt++) {
      try {
        await this.api.matter!.registerPlatformAccessories(
          PLUGIN_NAME, PLATFORM_NAME, accessories);
        return true;
      } catch (error) {
        // The server can still be starting right after the launch.
        if (attempt >= MATTER_REGISTER_ATTEMPTS) {
          this.log.error(`Could not register the Matter accessories: ${error}`);
          return false;
        }
        this.log.debug(`Matter registration attempt ${attempt} failed, retrying: ${error}`);
        await new Promise(resolve => setTimeout(resolve, MATTER_REGISTER_RETRY_DELAY));
      }
    }
  }

  /**
   * Removes the cached Matter accessories the settings no longer ask for, and
   * those of a published device that its model no longer offers (e.g. a
   * circuit or mode that is gone).
   */
  private async removeUnwantedMatterAccessories(
    excludedGwids: Set<string>, publishedGwids: Set<string>) {
    if (!this.matterEnabled) {
      return;
    }
    const wantedGwids = new Set([
      ...this.configuredGwids('matterDevices'),
      ...this.configuredGwids('matterMigrationDevices'),
    ]);

    for (const accessory of [...this.matterAccessories.values()]) {
      const gwid = String(accessory.context.gwid);
      const handler = publishedGwids.has(gwid) ? this.matterHandlers.get(gwid) : undefined;

      let reason: string | undefined;
      if (excludedGwids.has(gwid.toUpperCase())) {
        reason = 'its device is excluded in the settings';
      } else if (!wantedGwids.has(gwid.toUpperCase())) {
        reason = 'its device is published over HomeKit only';
      } else if (handler !== undefined
        // Without a CommandList the model's features are unknown, not gone.
        && this.smartApp.getCommands(handler.device).length > 0
        && !handler.accessories.some(({ UUID }) => UUID === accessory.UUID)) {
        reason = 'its device no longer offers it';
      }

      if (reason !== undefined) {
        await this.removeMatterAccessories([accessory], reason);
      }
    }
  }

  private async removeMatterAccessories(accessories: MatterAccessory[], reason: string) {
    for (const accessory of accessories) {
      this.log.info(`Removing Matter accessory '${accessory.displayName}' - ${reason}.`);
      this.matterAccessories.delete(accessory.UUID);
      try {
        await this.api.matter!.unregisterPlatformAccessories(
          PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      } catch (error) {
        this.log.error(`Could not remove Matter accessory '${accessory.displayName}': ${error}`);
      }
    }
  }

  /** GWIDs (upper-cased) in one of the settings' device lists, which the custom UI manages. */
  private configuredGwids(
    list: 'excludedDevices' | 'matterDevices' | 'matterMigrationDevices'): Set<string> {
    const gwids = this.platformConfig[list];
    return new Set(
      (Array.isArray(gwids) ? gwids : [])
        .filter((gwid): gwid is string => typeof gwid === 'string')
        .map(gwid => gwid.toUpperCase()),
    );
  }

  /** Stops the handler, unregisters the accessory, and drops it from the cache. */
  private removeAccessory(accessory: PlatformAccessory<PanasonicAccessoryContext>) {
    this.handlers.get(accessory.UUID)?.dispose();
    this.handlers.delete(accessory.UUID);

    this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);

    const index = this.accessories.indexOf(accessory);
    if (index !== -1) {
      this.accessories.splice(index, 1);
    }
  }

  /** The device's Matter accessories, or undefined if Matter has no type for it. */
  private createMatterAccessory(device: SmartAppDevice): BaseMatterAccessory | undefined {
    switch (device.DeviceType) {
      case SupportDeviceType.Climate:
        return new ClimateMatterAccessory(this, device);
      case SupportDeviceType.AirPurifier:
        return new AirPurifierMatterAccessory(this, device);
      case SupportDeviceType.HeatExchanger:
        return new ErvMatterAccessory(this, device);
      case SupportDeviceType.SmartSwitch:
        return new SmartSwitchMatterAccessory(this, device);
      case SupportDeviceType.WashMachine:
      case SupportDeviceType.Dryer:
        return new LaundryMatterAccessory(
          this, device, device.DeviceType === SupportDeviceType.Dryer);
      default:
        return undefined;
    }
  }

  createPanasonicAccessory(
    deviceType: string,
    platform: PanasonicPlatform,
    accessory: PlatformAccessory<PanasonicAccessoryContext>) {

    // Replace any existing handler for this accessory (e.g. on cache restore) and stop its timer.
    this.handlers.get(accessory.UUID)?.dispose();

    let handler: { dispose(): void } | undefined;

    switch (deviceType) {
      case SupportDeviceType.Dehumidifier:
        handler = new DehumidifierAccessory(platform, accessory);
        break;
      case SupportDeviceType.Climate:
        handler = new ClimateAccessory(platform, accessory);
        break;
      case SupportDeviceType.AirPurifier:
        handler = new AirPurifierAccessory(platform, accessory);
        break;
      case SupportDeviceType.HeatExchanger:
        handler = new ErvAccessory(platform, accessory);
        break;
      case SupportDeviceType.SmartSwitch:
        handler = new SmartSwitchAccessory(platform, accessory);
        break;
      case SupportDeviceType.WashMachine:
      case SupportDeviceType.Dryer:
        handler = new LaundryAccessory(
          platform, accessory, deviceType === SupportDeviceType.Dryer);
        break;
      default:
        this.log.info(`Skipping unsupported deviceType: '${deviceType}' `);
    }

    if (handler) {
      this.handlers.set(accessory.UUID, handler);
    }
  }

}
