import type { MatterAccessory } from 'homebridge';
import type PanasonicPlatform from '../../platform';
import { SmartAppDevice } from '../../types';
import { LaundryStatus, resolveLaundryStatus } from '../laundry';
import BaseMatterAccessory from './base';

/**
 * A washing machine or dryer, as notifications only (see LaundryAccessory): a
 * contact sensor that opens when the cycle is done, and an occupancy sensor
 * that is occupied while one is running.
 */
export default class LaundryMatterAccessory extends BaseMatterAccessory {

  private readonly status: LaundryStatus | undefined;
  private readonly done: MatterAccessory;
  private readonly running: MatterAccessory;

  constructor(platform: PanasonicPlatform, device: SmartAppDevice, isDryer: boolean) {
    super(platform, device);

    this.status = resolveLaundryStatus(platform.smartApp, device);

    // BooleanState true is a closed contact.
    this.done = this.addAccessory(
      'done', this.roleName(isDryer ? '烘衣完成' : '洗衣完成'),
      this.matter.deviceTypes.ContactSensor,
      { clusters: { booleanState: { stateValue: true } } });
    this.running = this.addAccessory(
      'running', this.roleName(isDryer ? '烘衣中' : '洗衣中'),
      this.matter.deviceTypes.MotionSensor,
      { clusters: { occupancySensing: { occupancy: { occupied: false } } } });
  }

  get statusCommandTypes(): string[] {
    return this.status ? [this.status.commandType] : [];
  }

  protected pushStatus() {
    const current = this.status ? this.readRaw(this.status.commandType) : '';
    if (this.status === undefined || current === '') {
      return;
    }
    this.update(this.done, 'booleanState', { stateValue: !this.status.finished.has(current) });
    this.update(this.running, 'occupancySensing', {
      occupancy: { occupied: this.status.running.has(current) },
    });
  }
}
