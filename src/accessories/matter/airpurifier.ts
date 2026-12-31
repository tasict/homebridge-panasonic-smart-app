import type { MatterAccessory } from 'homebridge';
import type PanasonicPlatform from '../../platform';
import { SmartAppDevice } from '../../types';
import { airQualityFor, PurifierCommands, resolvePurifierCommands } from '../airpurifier';
import FanMatterAccessory from './fan';

const MICROGRAMS_PER_M3 = 4; // MeasurementUnitEnum
const AIR = 0; // MeasurementMediumEnum
const MAX_PM25 = 1000;

/**
 * An air purifier. Homebridge has no Matter air purifier type, so it is a fan
 * (power, speed, automatic speed) with an air quality sensor and a nanoe
 * switch next to it.
 */
export default class AirPurifierMatterAccessory extends FanMatterAccessory {

  private readonly commands: PurifierCommands;
  private readonly airQuality: MatterAccessory;
  private readonly nanoe: MatterAccessory;

  constructor(platform: PanasonicPlatform, device: SmartAppDevice) {
    super(platform, device);

    this.commands = resolvePurifierCommands(platform.smartApp, device);
    this.addFan(this.commands.fan);

    this.airQuality = this.addAccessory(
      'air-quality', this.roleName('空氣品質'), this.matter.deviceTypes.AirQualitySensor, {
        clusters: {
          airQuality: { airQuality: 0 },
          pm25ConcentrationMeasurement: {
            measuredValue: null,
            minMeasuredValue: 0,
            maxMeasuredValue: MAX_PM25,
            measurementUnit: MICROGRAMS_PER_M3,
            measurementMedium: AIR,
          },
        },
      });

    this.nanoe = this.addSwitch('nanoe', this.roleName('nanoe'), async (on) => {
      await this.send(this.commands.nanoe, on ? '1' : '0');
    });
  }

  get statusCommandTypes(): string[] {
    return [...super.statusCommandTypes, this.commands.nanoe, this.commands.pm25];
  }

  protected pushStatus() {
    super.pushStatus();

    const nanoe = this.read(this.commands.nanoe);
    if (nanoe !== undefined) {
      this.updateSwitch(this.nanoe, nanoe === 1);
    }

    const pm25 = this.read(this.commands.pm25);
    if (pm25 !== undefined) {
      // HomeKit's Excellent to Poor (1-5) are Matter's Good to VeryPoor (1-5).
      this.update(this.airQuality, 'airQuality', { airQuality: airQualityFor(pm25) });
      this.update(this.airQuality, 'pm25ConcentrationMeasurement', {
        measuredValue: Math.max(0, Math.min(MAX_PM25, pm25)),
      });
    }
  }
}
