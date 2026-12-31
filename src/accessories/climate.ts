import { Characteristic, Service, PlatformAccessory, CharacteristicValue } from 'homebridge';
import PanasonicPlatform from '../platform';
import BaseAccessory from './base';
import { PanasonicAccessoryContext, SmartAppDeviceInfo } from '../types';

export enum ClimateCommandType {
  Power = '0x00',
  Mode = '0x01',
  CurrentTemperature = '0x04',
  TargetTemperature = '0x03',
  FanSpeed = '0x02',
  FanPositionHorizontal = '0x0F',
  OutdoorTemperature = '0x21',
  OnTimer = '0x0B',
  OffTimer = '0x0C',
  NanoeX = '0x08',
  Econavi = '0x1B',
  Buzzer = '0x1E',
  TurboMode = '0x1A',
  SelfClean = '0x18',
  SleepMode = '0x05',
  MoldPrevention = '0x17',
  FanPositionVertical = '0x11',
  MotionDetection = '0x19',
  IndicatorLight = '0x1F',
  PM25 = '0x37',
}

export enum ClimateMode {
  Off = -1,
  Cool = 0,
  Dry = 1,
  FanOnly = 2,
  Auto = 3,
  Heat = 4,
}

// The unit's target temperature range (°C).
const MIN_TARGET = 16;
const MAX_TARGET = 30;

/**
 * An instance of this class is created for each accessory the platform registers.
 * Each accessory may expose multiple services of different service types.
 */
export default class ClimateAccessory extends BaseAccessory {

  // Target temperatures still on their way to the device.
  private _pendingTargets = 0;

  constructor(
    platform: PanasonicPlatform,
    accessory: PlatformAccessory<PanasonicAccessoryContext>,
  ) {
    super(platform, accessory);

    this.services['Climate'] = this.accessory.getService(this.platform.Service.HeaterCooler)
      || this.accessory.addService(this.platform.Service.HeaterCooler);


    // This is what is displayed as the default name on the Home app
    this.services['Climate'].setCharacteristic(
      this.platform.Characteristic.Name,
      accessory.context.device?.NickName || '空調',
    );

    this.onRead(
      this.services['Climate'], this.platform.Characteristic.Active, () => this.getActive())
      .onSet(this.setActive.bind(this));

    this.services['Climate']
      .getCharacteristic(this.platform.Characteristic.CurrentTemperature)
      .setProps({
        minValue: -100,
        maxValue: 100,
        minStep: 0.01,
      });

    this.onRead(
      this.services['Climate'], this.platform.Characteristic.CurrentHeaterCoolerState,
      () => this.currentHeaterCoolerState());

    this.services['Climate']
      .getCharacteristic(this.platform.Characteristic.TargetHeaterCoolerState)
      .onSet(this.setTargetHeaterCoolerState.bind(this));

    // Until the first status there is no target; HAP's defaults are below the
    // unit's range.
    for (const type of [
      this.platform.Characteristic.CoolingThresholdTemperature,
      this.platform.Characteristic.HeatingThresholdTemperature,
    ]) {
      const threshold = this.services['Climate'].getCharacteristic(type);
      if (Number(threshold.value) < MIN_TARGET) {
        threshold.updateValue(MIN_TARGET);
      }
    }

    // Cooling Threshold Temperature (optional)
    this.services['Climate']
      .getCharacteristic(this.platform.Characteristic.CoolingThresholdTemperature)
      .setProps({
        minValue: MIN_TARGET,
        maxValue: MAX_TARGET,
        minStep: 1,
      })
      .onSet(this.setCoolingThresholdTemperature.bind(this));

    // Heating Threshold Temperature (optional)
    this.services['Climate']
      .getCharacteristic(this.platform.Characteristic.HeatingThresholdTemperature)
      .setProps({
        minValue: MIN_TARGET,
        maxValue: MAX_TARGET,
        minStep: 1,
      })
      .onSet(this.setHeatingThresholdTemperature.bind(this));


    //////////
    // Update characteristic values asynchronously instead of using onGet handlers
    this.startStatusPolling();
  }

  get statusCommandTypes(): string[] {
    return [
      ClimateCommandType.Power,
      ClimateCommandType.Mode,
      ClimateCommandType.Buzzer,
      ClimateCommandType.CurrentTemperature,
      ClimateCommandType.TargetTemperature,
    ];
  }

  protected get primaryService(): Service {
    return this.services['Climate'];
  }

  protected onDeviceStatusUpdate(deviceStatus: SmartAppDeviceInfo) {
    // Power -> Active is handled by BaseAccessory.

    if (deviceStatus[ClimateCommandType.CurrentTemperature] !== undefined) {
      this.services['Climate'].updateCharacteristic(
        this.platform.Characteristic.CurrentTemperature,
        this.getDeviceInfoNumber(ClimateCommandType.CurrentTemperature));
    }

    // The mode and the target may have been changed elsewhere (the remote, the
    // Smart App, Matter).
    if (deviceStatus[ClimateCommandType.Mode] !== undefined) {
      this.services['Climate'].updateCharacteristic(
        this.platform.Characteristic.TargetHeaterCoolerState, this.targetHeaterCoolerState());
      this.services['Climate'].updateCharacteristic(
        this.platform.Characteristic.CurrentHeaterCoolerState, this.currentHeaterCoolerState());
    }
    this.updateTargetTemperature();
  }

  /**
   * Shows the unit's target temperature. It has a single one, so both
   * thresholds show it.
   */
  private updateTargetTemperature() {
    const cached = this.platform.smartApp.getDeviceInfo(
      this.accessory.context.device, ClimateCommandType.TargetTemperature);
    if (cached === '' || !Number.isFinite(+cached)) {
      return;
    }

    const target = Math.min(MAX_TARGET, Math.max(MIN_TARGET, +cached));
    this.services['Climate']
      .updateCharacteristic(this.platform.Characteristic.CoolingThresholdTemperature, target)
      .updateCharacteristic(this.platform.Characteristic.HeatingThresholdTemperature, target);
  }

  /** Sends the target temperature set through one of the two thresholds. */
  private setTargetTemperature(threshold: Characteristic, value: CharacteristicValue) {
    // In Auto, a controller may write both thresholds when only one was moved.
    // The other one still has its old value, which must not undo the new target.
    if (this._pendingTargets > 0 && value === threshold.value) {
      return;
    }

    this._pendingTargets++;
    // The unit takes whole degrees.
    this.sendCommandToDevice(
      ClimateCommandType.TargetTemperature, Math.round(+value).toString(),
    ).finally(() => {
      this._pendingTargets--;
    });

    threshold.updateValue(value);
  }

  /** The unit's mode as HomeKit has it, where its dry and fan modes show as Auto. */
  private targetHeaterCoolerState(): number {
    const { TargetHeaterCoolerState } = this.platform.Characteristic;
    switch (this.getDeviceInfoNumber(ClimateCommandType.Mode)) {
      case ClimateMode.Cool:
        return TargetHeaterCoolerState.COOL;
      case ClimateMode.Heat:
        return TargetHeaterCoolerState.HEAT;
      default:
        return TargetHeaterCoolerState.AUTO;
    }
  }

  /** What the unit is doing, derived from its mode, the room and the target temperature. */
  private currentHeaterCoolerState(): number {
    const { CurrentHeaterCoolerState } = this.platform.Characteristic;
    if (this.getDeviceInfoNumber(BaseAccessory.PowerCommandType) === 0) {
      return CurrentHeaterCoolerState.INACTIVE;
    }

    const mode = this.getDeviceInfoNumber(ClimateCommandType.Mode);
    const room = this.getDeviceInfoNumber(ClimateCommandType.CurrentTemperature);
    const target = this.getDeviceInfoNumber(ClimateCommandType.TargetTemperature);
    if (room > target && (mode === ClimateMode.Cool || mode === ClimateMode.Auto)) {
      return CurrentHeaterCoolerState.COOLING;
    }
    if (room < target && (mode === ClimateMode.Heat || mode === ClimateMode.Auto)) {
      return CurrentHeaterCoolerState.HEATING;
    }
    return CurrentHeaterCoolerState.IDLE;
  }

  async setCoolingThresholdTemperature(value: CharacteristicValue) {

    this.platform.log.debug(
      'Accessory: setCoolingThresholdTemperature() for device '
      + `'${this.accessory.displayName}'`);

    this.setTargetTemperature(this.services['Climate']
      .getCharacteristic(this.platform.Characteristic.CoolingThresholdTemperature), value);
  }

  async setHeatingThresholdTemperature(value: CharacteristicValue) {

    this.platform.log.debug(
      `Accessory: setHeatingThresholdTemperature() for device '${this.accessory.displayName}'`);

    this.setTargetTemperature(this.services['Climate']
      .getCharacteristic(this.platform.Characteristic.HeatingThresholdTemperature), value);
  }

  async setTargetHeaterCoolerState(value: CharacteristicValue) {

    this.platform.log.debug(
      `Accessory: setTargetHeaterCoolerState() for device '${this.accessory.displayName}'`);

    let mode = ClimateMode.Auto;

    switch (value) {
      case this.platform.Characteristic.TargetHeaterCoolerState.AUTO:
        mode = ClimateMode.Auto;
        break;

      case this.platform.Characteristic.TargetHeaterCoolerState.COOL:
        mode = ClimateMode.Cool;
        break;

      case this.platform.Characteristic.TargetHeaterCoolerState.HEAT:
        mode = ClimateMode.Heat;
        break;

      default:
        this.platform.log.error('Unknown TargetHeaterCoolerState', value );
        return;
    }


    this.sendCommandToDevice(ClimateCommandType.Mode, mode.toString());

    this.services['Climate'].getCharacteristic(this.platform.Characteristic.TargetHeaterCoolerState)
      .updateValue(value);
  }

}
