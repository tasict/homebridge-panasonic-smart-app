import type { MatterAccessory } from 'homebridge';
import { FanCommand, fanLevelToPercent, percentToFanLevel } from '../command-helpers';
import BaseMatterAccessory from './base';

// Matter FanControl FanModeEnum.
enum FanMode {
  Off = 0,
  Low = 1,
  Medium = 2,
  High = 3,
  On = 4,
  Auto = 5,
}

// Matter FanControl FanModeSequenceEnum, by number of speeds (1, 2, more).
const SEQUENCES = { manual: [5, 1, 0], auto: [4, 3, 2] };

const OFF = { fanMode: FanMode.Off, percentSetting: 0, percentCurrent: 0 };

/**
 * A device that is a fan to Matter (air purifier, heat exchanger): the fan is
 * the device itself, so off is the device's power, and Auto is its automatic
 * fan speed.
 */
export default abstract class FanMatterAccessory extends BaseMatterAccessory {

  private fanAccessory!: MatterAccessory;
  private fan: FanCommand | undefined;
  // What the automatic speed currently is isn't reported by the devices; the
  // last manual speed stands in for it.
  private lastPercent = 50;

  /** Declares the fan; `fan` is undefined for a device that is only on or off. */
  protected addFan(fan: FanCommand | undefined) {
    this.fan = fan;
    const steps = Math.max(1, fan?.levels.steps.length ?? 1);
    const sequences = fan?.levels.auto !== undefined ? SEQUENCES.auto : SEQUENCES.manual;

    this.fanAccessory = this.addAccessory('', this.deviceName, this.matter.deviceTypes.Fan, {
      clusters: {
        fanControl: { ...OFF, fanModeSequence: sequences[Math.min(steps, sequences.length) - 1] },
      },
      handlers: {
        fanControl: {
          fanModeChange: ({ fanMode }) => this.handle(() => this.setFanMode(fanMode)),
          percentSettingChange: ({ percentSetting }) =>
            this.handle(() => this.setFanPercent(percentSetting)),
        },
      },
    });
  }

  get statusCommandTypes(): string[] {
    return [
      BaseMatterAccessory.PowerCommandType,
      ...(this.fan !== undefined ? [this.fan.commandType] : []),
    ];
  }

  protected pushStatus() {
    if (this.read(BaseMatterAccessory.PowerCommandType) !== undefined) {
      this.update(this.fanAccessory, 'fanControl', this.fanState());
    }
  }

  private fanState(): { fanMode: FanMode; percentSetting: number | null; percentCurrent: number } {
    if (!this.isOn()) {
      return OFF;
    }
    if (this.fan === undefined) {
      return { fanMode: FanMode.High, percentSetting: 100, percentCurrent: 100 };
    }
    const level = this.readRaw(this.fan.commandType);
    if (level === this.fan.levels.auto) {
      return { fanMode: FanMode.Auto, percentSetting: null, percentCurrent: this.lastPercent };
    }
    const percent = fanLevelToPercent(this.fan.levels, level) ?? this.lastPercent;
    this.lastPercent = percent;
    return { fanMode: this.modeFor(percent), percentSetting: percent, percentCurrent: percent };
  }

  /** Low, Medium or High for a speed; with two speeds Low and High, with one only High. */
  private modeFor(percent: number): FanMode {
    const count = this.fan?.levels.steps.length ?? 1;
    if (count <= 2) {
      return count === 2 && percent <= 50 ? FanMode.Low : FanMode.High;
    }
    return percent <= 33 ? FanMode.Low : percent <= 67 ? FanMode.Medium : FanMode.High;
  }

  private levelFor(mode: FanMode): string {
    const { steps } = this.fan!.levels;
    return mode === FanMode.Low ? steps[0]
      : mode === FanMode.Medium ? steps[Math.floor((steps.length - 1) / 2)]
        : steps[steps.length - 1];
  }

  private async setLevel(level: string) {
    if (this.fan !== undefined && this.readRaw(this.fan.commandType) !== level) {
      await this.send(this.fan.commandType, level);
    }
  }

  private async setFanMode(mode: number) {
    if (mode === this.fanState().fanMode) {
      return;
    }
    if (mode === FanMode.Off) {
      return this.setPower(false);
    }
    await this.setPower(true);
    // On keeps the speed; so does a mode the current speed already falls in.
    if (this.fan === undefined || mode === FanMode.On || mode === this.fanState().fanMode) {
      return;
    }
    if (mode <= FanMode.High) {
      await this.setLevel(this.levelFor(mode));
    } else if (this.fan.levels.auto !== undefined) {
      await this.setLevel(this.fan.levels.auto);
    }
  }

  private async setFanPercent(percent: number | null) {
    // Null comes with Auto, which the mode handler sets.
    if (percent === null || percent === this.fanState().percentSetting) {
      return;
    }
    if (percent === 0) {
      return this.setPower(false);
    }
    await this.setPower(true);
    if (this.fan !== undefined) {
      await this.setLevel(percentToFanLevel(this.fan.levels, percent));
    }
  }
}
