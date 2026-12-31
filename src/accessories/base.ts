import { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import PanasonicPlatform from '../platform';
import DevicePoller, { DeviceSubscriber } from '../device-poller';
import { PanasonicAccessoryContext, SmartAppDeviceInfo } from '../types';
import {
  FanLevels,
  fanLevelToPercent,
  isEnum,
  LEGACY_FAN_LEVELS,
  percentToFanLevel,
  resolveFanCommand,
} from './command-helpers';

/**
 * Shared behaviour for all Panasonic HomeKit accessories: accessory
 * information, cached-value helpers and command sending. The status comes from
 * the device's DevicePoller, which it shares with the device's Matter
 * accessories, if any.
 */
export default abstract class BaseAccessory implements DeviceSubscriber {
  // Power ('0x00') is common to every supported Smart App device type.
  protected static readonly PowerCommandType = '0x00';

  // Fan speed command and its levels. Defaults to the dehumidifier's '0x0E';
  // subclasses call useFanCommand() to resolve theirs from the CommandList.
  protected fanCommandType = '0x0E';
  protected fanLevels: FanLevels = LEGACY_FAN_LEVELS;

  protected services: Record<string, Service> = {};

  private readonly poller: DevicePoller;
  private _markedNotResponding = false;
  private _localInfoApplied = false;

  constructor(
    protected readonly platform: PanasonicPlatform,
    protected readonly accessory: PlatformAccessory<PanasonicAccessoryContext>,
  ) {
    this.poller = this.platform.pollerFor(accessory.context.device);

    // Accessory Information
    // https://developers.homebridge.io/#/service/AccessoryInformation
    this.accessory.getService(this.platform.Service.AccessoryInformation)
      ?.setCharacteristic(
        this.platform.Characteristic.Manufacturer,
        'Panasonic TW',
      )
      .setCharacteristic(
        this.platform.Characteristic.Model,
        accessory.context.device?.Model || 'Unknown',
      )
      .setCharacteristic(
        this.platform.Characteristic.SerialNumber,
        accessory.context.device?.GWID || 'Unknown',
      );
  }

  /**
   * Adds the module model and firmware read from the device's local device.xml
   * to the AccessoryInformation service (HardwareRevision / FirmwareRevision).
   * The cloud appliance Model is left untouched. Applied once, as soon as
   * local discovery (which runs in the background) has surfaced the metadata.
   */
  private applyLocalDeviceInformation() {
    if (this._localInfoApplied) {
      return;
    }

    const meta = this.platform.smartApp.getLocalMetadata(this.accessory.context.device);
    if (meta === undefined) {
      return;
    }

    const info = this.accessory.getService(this.platform.Service.AccessoryInformation);
    if (info === undefined) {
      return;
    }

    if (meta.moduleModel) {
      info.setCharacteristic(
        this.platform.Characteristic.HardwareRevision, meta.moduleModel);
    }
    if (meta.firmware) {
      info.setCharacteristic(
        this.platform.Characteristic.FirmwareRevision, meta.firmware);
    }

    this.platform.log.debug(
      `Accessory '${this.accessory.displayName}': applied local device info `
      + `(module '${meta.moduleModel}', firmware '${meta.firmware}').`);
    this._localInfoApplied = true;
  }

  // Command types fetched by every status poll.
  abstract get statusCommandTypes(): string[];

  // Service whose Active characteristic reflects the 'Not Responding' state.
  protected abstract get primaryService(): Service;

  // Applies a freshly fetched device status to the HomeKit characteristics.
  protected abstract onDeviceStatusUpdate(deviceStatus: SmartAppDeviceInfo): void;

  /**
   * Fetches the device status once and keeps polling it. Subclasses call this
   * at the end of their constructor.
   */
  protected startStatusPolling() {
    this.poller.subscribe(this);
  }

  /** Updates the characteristics from a device status (see DeviceSubscriber). */
  onStatus(deviceStatus: SmartAppDeviceInfo) {
    // Local discovery runs in the background, so the module's device.xml
    // details may only become available a poll or two after startup.
    this.applyLocalDeviceInformation();

    // Reflect the power state on the primary service. Skipped when the
    // response is missing the Power status - unless the accessory is
    // currently marked Not Responding, where any real value must replace
    // the error state or it would stick forever despite successful polls.
    if (!this.reflectsPowerOnPrimaryService) {
      // The subclass shows its state (and clears Not Responding) itself.
      this._markedNotResponding = false;
    } else if (deviceStatus[BaseAccessory.PowerCommandType] !== undefined
      || this._markedNotResponding) {
      this.primaryService.updateCharacteristic(
        this.platform.Characteristic.Active,
        this.getDeviceInfoNumber(BaseAccessory.PowerCommandType) === 1
          ? this.platform.Characteristic.Active.ACTIVE
          : this.platform.Characteristic.Active.INACTIVE);
      this._markedNotResponding = false;
    }

    this.onDeviceStatusUpdate(deviceStatus);
  }

  /** Marks the accessory 'Not Responding' (see DeviceSubscriber). */
  onUnreachable(error: Error) {
    this._markedNotResponding = true;
    this.showNotResponding(error);
  }

  /**
   * Whether the primary service has an Active characteristic that mirrors the
   * device's Power ('0x00'). Accessories without one (e.g. the smart switch,
   * whose circuits are Switch services) return false and show power themselves.
   */
  protected get reflectsPowerOnPrimaryService(): boolean {
    return true;
  }

  /** Whether status polls may use the local (LAN) path when the module is reachable. */
  get readsStatusLocally(): boolean {
    return true;
  }

  /** Marks the accessory 'Not Responding' in the Home app. */
  protected showNotResponding(error: Error) {
    this.primaryService.updateCharacteristic(this.platform.Characteristic.Active, error);
  }

  protected getDeviceInfoNumber(commandType: string, defaultValue: number | undefined = 0): number {
    try {

      const value: number = +this.platform.smartApp.getDeviceInfo(
        this.accessory.context.device, commandType, defaultValue.toString());

      // This runs on every poll for every characteristic - don't scan the
      // CommandList or build the message unless debug output is enabled.
      if (this.platform.log.debugMode) {
        const commandName = this.platform.smartApp.getCommandName(
          this.accessory.context.device, commandType);

        this.platform.log.debug(
          `'${this.accessory.displayName}' getDeviceInfoNumber`
          + `('${commandType}':'${commandName}'): ` + value);
      }

      return value;

    } catch (err) {
      this.platform.log.debug(
        `'${this.accessory.displayName}' getDeviceInfoNumber('${commandType}' Error: ${err}`);
    }

    return defaultValue;
  }

  /** Sends a command to the device; returns whether it succeeded (see DevicePoller). */
  protected sendCommandToDevice(
    command: string,
    value: string,
    subDeviceId?: number,
  ): Promise<boolean> {
    return this.poller.sendCommand(this, command, value, subDeviceId);
  }

  async setActive(value: CharacteristicValue) {
    this.platform.log.debug(`Accessory: setActive() for device '${this.accessory.displayName}'`);

    this.sendCommandToDevice(BaseAccessory.PowerCommandType,
      value === this.platform.Characteristic.Active.ACTIVE ? '1' : '0');

    this.primaryService.updateCharacteristic(this.platform.Characteristic.Active, value);
  }

  async getActive(): Promise<CharacteristicValue> {

    const value: number = this.getDeviceInfoNumber(BaseAccessory.PowerCommandType);
    return value === 1
      ? this.platform.Characteristic.Active.ACTIVE
      : this.platform.Characteristic.Active.INACTIVE;
  }

  /**
   * Uses the first of `candidates` the device's CommandList describes as a
   * fan-speed enum (or `fallback` with the legacy levels when it describes
   * none), with its speeds ordered from the enum's names. Returns whether the
   * device has a fan speed at all.
   */
  protected useFanCommand(candidates: string[], fallback?: string): boolean {
    const fan = resolveFanCommand(
      this.platform.smartApp, this.accessory.context.device, candidates, fallback);
    if (fan === undefined) {
      return false;
    }
    this.fanCommandType = fan.commandType;
    this.fanLevels = fan.levels;
    return true;
  }

  /** The current fan speed as a percentage; auto (and unknown values) read as 0. */
  protected fanPercent(): number {
    const value = this.platform.smartApp.getDeviceInfo(
      this.accessory.context.device, this.fanCommandType, '');
    return fanLevelToPercent(this.fanLevels, value) ?? 0;
  }

  /** Whether the fan is currently on its automatic speed. */
  protected isFanAuto(): boolean {
    return this.fanLevels.auto !== undefined
      && this.platform.smartApp.getDeviceInfo(
        this.accessory.context.device, this.fanCommandType, '') === this.fanLevels.auto;
  }

  /** Sends a manual step for a percentage above 0, otherwise auto (or the slowest step). */
  protected sendFanPercent(percent: number) {
    const level = percent > 0
      ? percentToFanLevel(this.fanLevels, percent)
      : this.fanLevels.auto ?? this.fanLevels.steps[0];
    this.sendCommandToDevice(this.fanCommandType, level);
    return fanLevelToPercent(this.fanLevels, level) ?? 0;
  }

  async setRotationSpeed(value: CharacteristicValue) {
    this.platform.log.debug(
      `Accessory: setRotationSpeed() for device '${this.accessory.displayName}'`);

    const percent = this.sendFanPercent(+value);

    // Snap the slider to the speed actually sent. HAP stores the requested
    // value once this setter returns, so the snap has to come after that.
    setImmediate(() => this.primaryService
      .getCharacteristic(this.platform.Characteristic.RotationSpeed).updateValue(percent));
  }

  async getRotationSpeed(): Promise<CharacteristicValue> {
    return this.fanPercent();
  }

  /**
   * Creates (or restores) one Switch per value of an enum command, named after
   * the value (e.g. each dehumidifier mode). Turning one on selects that value;
   * turning it off snaps the switches back to the current value, since a mode
   * can only be switched to, not turned off. Subtypes are 'Mode_<value>'.
   */
  protected setupModeSwitches(commandType: string) {
    const command = this.platform.smartApp.getCommandList(
      this.accessory.context.device, commandType);
    if (command === undefined || !isEnum(command)) {
      return;
    }

    for (const param of command.Parameters) {
      const name = String(param[0]);
      const value = String(param[1]);
      const subtype = 'Mode_' + value;

      this.platform.log.debug(`Accessory: Mode Switch for device '${name}'`);

      const service = this.accessory.getServiceById(this.platform.Service.Switch, subtype)
        || this.accessory.addService(this.platform.Service.Switch, name, subtype);

      service.setCharacteristic(this.platform.Characteristic.Name, name);
      service.addOptionalCharacteristic(this.platform.Characteristic.ConfiguredName);
      service.setCharacteristic(this.platform.Characteristic.ConfiguredName, name);

      service.getCharacteristic(this.platform.Characteristic.On)
        .onSet((on: CharacteristicValue) => {
          this.platform.log.info(
            `Setting ${this.accessory.displayName} ${name} to ${on ? 'on' : 'off'}`);

          if (on) {
            this.sendCommandToDevice(commandType, value);
            this.updateModeSwitches(commandType, +value);
          } else {
            this.updateModeSwitches(commandType);
          }
        })
        .onGet(() => this.getDeviceInfoNumber(commandType) === +value);

      this.services[subtype] = service;
    }
  }

  /** Shows `mode` (by default the cached one) as the only mode switch that is on. */
  protected updateModeSwitches(commandType: string, mode = this.getDeviceInfoNumber(commandType)) {
    const command = this.platform.smartApp.getCommandList(
      this.accessory.context.device, commandType);
    for (const param of command?.Parameters ?? []) {
      this.services['Mode_' + param[1]]?.updateCharacteristic(
        this.platform.Characteristic.On, mode === +param[1]);
    }
  }

  /**
   * Creates (or restores) a Switch service bound to a single on/off command
   * type, named after the device's CommandList entry. `onValue`/`offValue`
   * cover devices with inverted semantics (e.g. the dehumidifier buzzer,
   * where '0' means buzzer-on).
   */
  protected setupToggleSwitch(
    key: string,
    commandType: string,
    defaultName: string,
    onValue = '1',
    offValue = '0',
  ): Service {
    const name = this.platform.smartApp.getCommandName(
      this.accessory.context.device, commandType, defaultName);

    const service = this.accessory.getServiceById(this.platform.Service.Switch, commandType)
      || this.accessory.addService(this.platform.Service.Switch, name, commandType);

    service.setCharacteristic(this.platform.Characteristic.Name, name);
    service.getCharacteristic(this.platform.Characteristic.On)
      .onSet((value: CharacteristicValue) => {
        this.platform.log.debug(
          `Accessory: set '${name}' for device '${this.accessory.displayName}'`);

        this.sendCommandToDevice(commandType, value ? onValue : offValue);

        service.getCharacteristic(this.platform.Characteristic.On).updateValue(value);
      })
      .onGet(() => this.getDeviceInfoNumber(commandType) === +onValue);

    service.addOptionalCharacteristic(this.platform.Characteristic.ConfiguredName);
    service.setCharacteristic(this.platform.Characteristic.ConfiguredName, name);

    this.services[key] = service;
    return service;
  }

  // Stops the status updates (called on shutdown or when the device is removed).
  dispose() {
    this.poller.unsubscribe(this);
  }
}
