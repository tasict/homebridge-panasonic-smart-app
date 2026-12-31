import type { API, MatterAccessory } from 'homebridge';
import type PanasonicPlatform from '../../platform';
import DevicePoller, { DeviceSubscriber } from '../../device-poller';
import { SmartAppDevice } from '../../types';

type MatterApi = NonNullable<API['matter']>;

// Matter allows 32 bytes for a bridged device's name, model and serial number
// (a Chinese character takes three).
const MAX_LABEL_BYTES = 32;

// A controller's write reaches the plugin while Homebridge is still applying
// it, so the resulting state is reported back a moment later.
const PUSH_DELAY = 500;

/** Cuts a text to what Matter allows, at a character boundary. */
export function fitLabel(text: string, maxBytes = MAX_LABEL_BYTES): string {
  let fitted = '';
  for (const char of text) {
    if (Buffer.byteLength(fitted + char) > maxBytes) {
      break;
    }
    fitted += char;
  }
  return fitted.trim();
}

/**
 * Shared behaviour for the Matter counterparts of the HomeKit accessories
 * (Homebridge 2, see PanasonicPlatform.resolveProtocol).
 *
 * Unlike a HomeKit accessory with its services, everything a device offers is
 * a Matter accessory of its own, named "<device> <role>": Apple Home ignores
 * the names of an accessory's child endpoints.
 *
 * Homebridge never asks the plugin for a value, so the state is pushed after
 * every poll and command. The state declared at registration is a constant
 * placeholder on purpose: Homebridge keeps the last known state of a cached
 * accessory only while the plugin declares the same as last time.
 */
export default abstract class BaseMatterAccessory implements DeviceSubscriber {
  // Power ('0x00') is common to every supported Smart App device type.
  protected static readonly PowerCommandType = '0x00';

  /** This device's Matter accessories, for registration. */
  readonly accessories: MatterAccessory[] = [];

  protected readonly matter: MatterApi;
  private readonly poller: DevicePoller;
  // Controller commands run one after another: two can arrive together (e.g.
  // both setpoints, or a fan's mode and speed), and each must see the state
  // the previous one left.
  private queue: Promise<unknown> = Promise.resolve();
  private _handling = 0;
  private _pushTimeout: NodeJS.Timeout | undefined;

  constructor(
    protected readonly platform: PanasonicPlatform,
    readonly device: SmartAppDevice,
  ) {
    this.matter = platform.api.matter!;
    this.poller = platform.pollerFor(device);
  }

  abstract get statusCommandTypes(): string[];

  get readsStatusLocally(): boolean {
    return true;
  }

  /** Reports the cached device status to the controllers. */
  protected abstract pushStatus(): void;

  /** Starts the status updates, once the accessories are registered. */
  start() {
    this.poller.subscribe(this);
    // The device's HomeKit accessory may already have fetched a status.
    this.schedulePush();
  }

  onStatus() {
    this.setReachable(true);
    this.schedulePush();
  }

  onUnreachable() {
    this.setReachable(false);
  }

  dispose() {
    clearTimeout(this._pushTimeout);
    this.poller.unsubscribe(this);
  }

  /** Declares one Matter accessory; `role` tells the device's accessories apart. */
  protected addAccessory(
    role: string,
    displayName: string,
    deviceType: MatterAccessory['deviceType'],
    state: Pick<MatterAccessory, 'clusters' | 'handlers'>,
  ): MatterAccessory {
    const { GWID: gwid, Model: model } = this.device;
    const accessory: MatterAccessory = {
      UUID: this.matter.uuid.generate(role ? `${gwid}:${role}` : gwid),
      displayName: fitLabel(displayName) || gwid,
      deviceType,
      serialNumber: fitLabel(role ? `${gwid}-${role}` : gwid),
      manufacturer: 'Panasonic TW',
      model: fitLabel(model || 'Unknown'),
      context: { gwid, role },
      ...state,
    };
    this.accessories.push(accessory);
    return accessory;
  }

  /**
   * "<device> <role>", shortening the device's name rather than the role: the
   * role is what tells the tiles apart.
   */
  protected roleName(role: string): string {
    const suffix = ` ${fitLabel(role, MAX_LABEL_BYTES / 2)}`;
    return fitLabel(this.deviceName, MAX_LABEL_BYTES - Buffer.byteLength(suffix)) + suffix;
  }

  protected get deviceName(): string {
    return this.device.NickName || this.device.Model || 'Panasonic';
  }

  /** An on/off accessory (shown as an outlet, which the Home app can display as a light or fan). */
  protected addSwitch(
    role: string, displayName: string, set: (on: boolean) => Promise<void>): MatterAccessory {
    return this.addAccessory(role, displayName, this.matter.deviceTypes.OnOffOutlet, {
      clusters: { onOff: { onOff: false } },
      handlers: {
        onOff: {
          on: () => this.handle(() => set(true)),
          off: () => this.handle(() => set(false)),
        },
      },
    });
  }

  /** Runs a controller's command after the previous one, then reports the resulting state. */
  protected handle(command: () => Promise<void>): Promise<void> {
    this._handling++;
    const result = this.queue.then(command);
    this.queue = result.catch(() => undefined).then(() => {
      this._handling--;
      this.schedulePush();
    });
    return result;
  }

  /** Sends a command; throwing tells the controller that it failed. */
  protected async send(command: string, value: string, subDeviceId?: number) {
    if (!await this.poller.sendCommand(command, value, subDeviceId)) {
      throw new Error(`'${this.deviceName}' did not accept the command.`);
    }
  }

  protected isOn(): boolean {
    return this.read(BaseMatterAccessory.PowerCommandType) === 1;
  }

  protected async setPower(on: boolean) {
    if (this.isOn() !== on) {
      await this.send(BaseMatterAccessory.PowerCommandType, on ? '1' : '0');
    }
  }

  /** A cached status value as it is, or '' while unknown. */
  protected readRaw(commandType: string): string {
    return String(this.platform.smartApp.getDeviceInfo(this.device, commandType, ''));
  }

  /** A cached status value as a number, or undefined while unknown. */
  protected read(commandType: string): number | undefined {
    const raw = this.readRaw(commandType);
    const value = raw === '' ? NaN : Number(raw);
    return Number.isFinite(value) ? value : undefined;
  }

  protected update(
    accessory: MatterAccessory, cluster: string, attributes: Record<string, unknown>) {
    this.matter.updateAccessoryState(accessory.UUID, cluster, attributes)
      .catch((error) => this.platform.log.debug(
        `Matter: updating ${cluster} of '${accessory.displayName}' failed: ${error}`));
  }

  protected updateSwitch(accessory: MatterAccessory, on: boolean) {
    this.update(accessory, 'onOff', { onOff: on });
  }

  private setReachable(reachable: boolean) {
    for (const accessory of this.accessories) {
      this.update(accessory, 'bridgedDeviceBasicInformation', { reachable });
    }
  }

  private schedulePush() {
    clearTimeout(this._pushTimeout);
    this._pushTimeout = setTimeout(() => {
      // Halfway through a command (e.g. mode set, power not yet) there is
      // nothing to report; handle() schedules the next push.
      if (this._handling === 0
        && this.platform.smartApp.getCachedStatus(this.device) !== undefined) {
        this.pushStatus();
      }
    }, PUSH_DELAY);
  }
}
