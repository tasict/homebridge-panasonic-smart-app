import type { MatterAccessory } from 'homebridge';
import type PanasonicPlatform from '../../platform';
import { SmartAppDevice } from '../../types';
import { ClimateCommandType, ClimateMode } from '../climate';
import { isEnum } from '../command-helpers';
import BaseMatterAccessory from './base';

// Matter Thermostat SystemModeEnum.
enum SystemMode {
  Off = 0,
  Auto = 1,
  Cool = 3,
  Heat = 4,
  FanOnly = 7,
  Dry = 8,
}

const MODE_BY_SYSTEM_MODE: Record<number, ClimateMode> = {
  [SystemMode.Auto]: ClimateMode.Auto,
  [SystemMode.Cool]: ClimateMode.Cool,
  [SystemMode.Heat]: ClimateMode.Heat,
  [SystemMode.FanOnly]: ClimateMode.FanOnly,
  [SystemMode.Dry]: ClimateMode.Dry,
};

// Matter Thermostat ControlSequenceOfOperationEnum.
const COOLING_ONLY = 0;
const COOLING_AND_HEATING = 4;

// The unit's target temperature range (°C), the same as over HomeKit.
const MIN_TARGET = 16;
const MAX_TARGET = 30;
const DEFAULT_TARGET = 26;

// The unit has one target temperature, Matter a cooling and a heating setpoint
// that must stay at least 2 °C apart (matter.js's default dead band). Auto's
// target is shown as target ± 1, so either end moves it; in the other modes
// the idle setpoint keeps the distance.
const DEAD_BAND = 2;
const AUTO_OFFSET = DEAD_BAND / 2;

const toMatter = (celsius: number) => Math.round(celsius * 100);
const clampTarget = (celsius: number) => Math.min(MAX_TARGET, Math.max(MIN_TARGET, celsius));

/**
 * An air conditioner as a Matter thermostat: power and mode (the system mode),
 * the target temperature and the room temperature, as ClimateAccessory shows
 * them in HomeKit.
 */
export default class ClimateMatterAccessory extends BaseMatterAccessory {

  private readonly thermostat: MatterAccessory;
  // The modes in the model's CommandList; all of them when it has none.
  private readonly modes: Set<number>;

  constructor(platform: PanasonicPlatform, device: SmartAppDevice) {
    super(platform, device);

    const command = platform.smartApp.getCommandList(device, ClimateCommandType.Mode);
    this.modes = new Set(command !== undefined && isEnum(command)
      ? command.Parameters.map((param) => Number(param[1]))
      : Object.values(MODE_BY_SYSTEM_MODE));

    // Homebridge derives the thermostat's features from the setpoints: both
    // make a heat pump with Auto, the cooling one alone a cooling-only unit.
    this.thermostat = this.addAccessory(
      '', this.deviceName, this.matter.deviceTypes.Thermostat, {
        clusters: {
          thermostat: {
            localTemperature: null,
            systemMode: SystemMode.Off,
            controlSequenceOfOperation: this.canHeat ? COOLING_AND_HEATING : COOLING_ONLY,
            // Optional in Matter: reported only if declared here.
            ...{ thermostatRunningState: { heat: false, cool: false, fan: false } },
            ...this.setpoints(ClimateMode.Cool, DEFAULT_TARGET),
            // The limits must keep the dead band too, so they are wider than the
            // unit's range where that costs no reachable temperature. What lies
            // outside it is set to the nearest temperature the unit takes.
            ...this.limits('Cool', MIN_TARGET, MAX_TARGET + (this.canHeat ? DEAD_BAND : 0)),
            ...(this.canHeat ? this.limits('Heat', MIN_TARGET - DEAD_BAND, MAX_TARGET) : {}),
          },
        },
        handlers: {
          thermostat: {
            systemModeChange: ({ systemMode }) =>
              this.handle(() => this.setSystemMode(systemMode)),
            occupiedCoolingSetpointChange: ({ occupiedCoolingSetpoint }) =>
              this.handle(() => this.setSetpoint('cool', occupiedCoolingSetpoint)),
            occupiedHeatingSetpointChange: ({ occupiedHeatingSetpoint }) =>
              this.handle(() => this.setSetpoint('heat', occupiedHeatingSetpoint)),
          },
        },
      });
  }

  get statusCommandTypes(): string[] {
    return [
      ClimateCommandType.Power,
      ClimateCommandType.Mode,
      ClimateCommandType.CurrentTemperature,
      ClimateCommandType.TargetTemperature,
    ];
  }

  private get canHeat(): boolean {
    return this.modes.has(ClimateMode.Heat);
  }

  private limits(kind: 'Cool' | 'Heat', min: number, max: number): Record<string, number> {
    return {
      [`absMin${kind}SetpointLimit`]: toMatter(min),
      [`min${kind}SetpointLimit`]: toMatter(min),
      [`absMax${kind}SetpointLimit`]: toMatter(max),
      [`max${kind}SetpointLimit`]: toMatter(max),
    };
  }

  /**
   * The mode as controllers see it. Dry and fan show as Auto, as over HomeKit:
   * the Home app has no such thermostat modes. A cooling-only unit has no Auto
   * in Matter, so there it is Cool.
   */
  private shownMode(): ClimateMode.Auto | ClimateMode.Cool | ClimateMode.Heat {
    if (!this.canHeat) {
      return ClimateMode.Cool;
    }
    const mode = this.read(ClimateCommandType.Mode);
    return mode === ClimateMode.Cool || mode === ClimateMode.Heat ? mode : ClimateMode.Auto;
  }

  private target(): number | undefined {
    const target = this.read(ClimateCommandType.TargetTemperature);
    return target === undefined ? undefined : clampTarget(target);
  }

  private setpoints(mode: ClimateMode, target: number): Record<string, number> {
    if (!this.canHeat) {
      return { occupiedCoolingSetpoint: toMatter(target) };
    }
    const cool = mode === ClimateMode.Cool ? target
      : target + (mode === ClimateMode.Heat ? DEAD_BAND : AUTO_OFFSET);
    return {
      occupiedCoolingSetpoint: toMatter(cool),
      occupiedHeatingSetpoint: toMatter(cool - DEAD_BAND),
    };
  }

  private systemMode(): SystemMode {
    if (!this.isOn()) {
      return SystemMode.Off;
    }
    const mode = this.shownMode();
    return mode === ClimateMode.Cool ? SystemMode.Cool
      : mode === ClimateMode.Heat ? SystemMode.Heat : SystemMode.Auto;
  }

  protected pushStatus() {
    const mode = this.read(ClimateCommandType.Mode);
    const room = this.read(ClimateCommandType.CurrentTemperature);
    const target = this.target();
    const on = this.isOn();

    // Heating or cooling as ClimateAccessory derives it for HomeKit.
    const active = on && room !== undefined && target !== undefined;
    const cool = active && room > target
      && (mode === ClimateMode.Cool || mode === ClimateMode.Auto);
    const heat = active && room < target
      && (mode === ClimateMode.Heat || (mode === ClimateMode.Auto && this.canHeat));

    this.update(this.thermostat, 'thermostat', {
      ...(this.read(ClimateCommandType.Power) !== undefined
        ? { systemMode: this.systemMode() } : {}),
      ...(room !== undefined ? { localTemperature: toMatter(room) } : {}),
      ...(target !== undefined ? this.setpoints(this.shownMode(), target) : {}),
      thermostatRunningState: { heat, cool, fan: on },
    });
  }

  private async setSystemMode(systemMode: number) {
    // Also when the unit runs in a mode shown as the requested one.
    if (systemMode === this.systemMode()) {
      return;
    }
    if (systemMode === SystemMode.Off) {
      return this.setPower(false);
    }
    const mode = MODE_BY_SYSTEM_MODE[systemMode];
    if (mode === undefined || !this.modes.has(mode)) {
      throw new Error(`'${this.deviceName}' has no such mode.`);
    }
    if (this.read(ClimateCommandType.Mode) !== mode) {
      await this.send(ClimateCommandType.Mode, String(mode));
    }
    await this.setPower(true);
  }

  private async setSetpoint(kind: 'cool' | 'heat', value: number) {
    const mode = this.shownMode();
    // The idle setpoint isn't a setting of the unit (matter.js also moves it on
    // its own, to keep the dead band): the next push puts it back.
    if ((mode === ClimateMode.Cool && kind === 'heat')
      || (mode === ClimateMode.Heat && kind === 'cool')) {
      return;
    }
    const offset = mode !== ClimateMode.Auto ? 0 : kind === 'cool' ? -AUTO_OFFSET : AUTO_OFFSET;
    // The unit takes whole degrees.
    const target = clampTarget(Math.round(value / 100 + offset));
    if (target !== this.read(ClimateCommandType.TargetTemperature)) {
      await this.send(ClimateCommandType.TargetTemperature, String(target));
    }
  }
}
