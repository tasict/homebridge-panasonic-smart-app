import { Service, PlatformAccessory, CharacteristicValue } from 'homebridge';
import PanasonicPlatform from '../platform';
import BaseAccessory from './base';
import type SmartAppApi from '../smart-app';
import { PanasonicAccessoryContext, SmartAppDevice, SmartAppDeviceInfo } from '../types';

export enum SmartSwitchCommandType {
  // Set per circuit (addressed by its DeviceID); read back on DeviceID 1 alone.
  Power = '0x00',
  // Bitmask of the circuits that are on: bit 0 is circuit (DeviceID) 1.
  OperationState = '0x70',
}

export interface Circuit {
  id: number;
  name: string;
}

/** The circuits of a smart switch, as listed in its `Devices`. */
export function listCircuits(device: SmartAppDevice): Circuit[] {
  const listed = (device?.Devices ?? [])
    .filter((sub) => Number.isInteger(sub?.DeviceID) && sub.DeviceID > 0);
  const nickName = device?.NickName || '智慧開關';
  return listed.length > 0
    ? listed.map((sub) => ({
      id: sub.DeviceID,
      name: sub.Name?.trim() || (listed.length > 1 ? `${nickName} ${sub.DeviceID}` : nickName),
    }))
    : [{ id: 1, name: nickName }];
}

function operationState(smartApp: SmartAppApi, device: SmartAppDevice): number | undefined {
  const value = parseInt(
    smartApp.getDeviceInfo(device, SmartSwitchCommandType.OperationState, ''), 10);
  return Number.isFinite(value) ? value : undefined;
}

/** Whether a circuit is on, from the cached status. */
export function isCircuitOn(smartApp: SmartAppApi, device: SmartAppDevice, id: number): boolean {
  const state = operationState(smartApp, device);
  if (state !== undefined) {
    return (state & (1 << (id - 1))) !== 0;
  }
  // Without the bitmask, Power on DeviceID 1 is the first circuit's state.
  return id === 1 && +smartApp.getDeviceInfo(device, SmartSwitchCommandType.Power, '0') === 1;
}

/**
 * Reflects a sent circuit command in the cached bitmask, so the other circuits
 * and the next read agree until the next poll confirms it.
 */
export function cacheCircuitState(
  smartApp: SmartAppApi, device: SmartAppDevice, id: number, on: boolean) {
  const state = operationState(smartApp, device);
  if (state !== undefined) {
    const bit = 1 << (id - 1);
    smartApp.setDeviceInfo(
      device, SmartSwitchCommandType.OperationState, String(on ? state | bit : state & ~bit));
  }
}

/**
 * A smart wall switch (智慧開關, e.g. F540107 / F540207 / F540307) with one to
 * three circuits. Each circuit, listed in the device's `Devices`, is its own
 * Switch in the Home app; the Home app's "Display As" can show one as a light
 * or a fan. Circuits are addressed by DeviceID, which only the cloud API
 * carries, so commands always go through the cloud.
 */
export default class SmartSwitchAccessory extends BaseAccessory {

  private readonly circuits: Circuit[];

  constructor(
    platform: PanasonicPlatform,
    accessory: PlatformAccessory<PanasonicAccessoryContext>,
  ) {
    super(platform, accessory);

    this.circuits = listCircuits(accessory.context.device);

    for (const circuit of this.circuits) {
      const subtype = 'Circuit_' + circuit.id;
      const service = this.accessory.getServiceById(this.platform.Service.Switch, subtype)
        || this.accessory.addService(this.platform.Service.Switch, circuit.name, subtype);

      service.setCharacteristic(this.platform.Characteristic.Name, circuit.name);
      service.addOptionalCharacteristic(this.platform.Characteristic.ConfiguredName);
      service.setCharacteristic(this.platform.Characteristic.ConfiguredName, circuit.name);

      service.getCharacteristic(this.platform.Characteristic.On)
        .onSet((value: CharacteristicValue) => this.setCircuit(circuit, !!value))
        .onGet(() => this.isCircuitOn(circuit.id));

      this.services[subtype] = service;
    }

    // Update characteristic values asynchronously instead of using onGet handlers
    this.startStatusPolling();
  }

  get statusCommandTypes(): string[] {
    return [SmartSwitchCommandType.OperationState, SmartSwitchCommandType.Power];
  }

  protected get primaryService(): Service {
    return this.services['Circuit_' + this.circuits[0].id];
  }

  // The circuit bitmask is a cloud-side status; the local registers of a
  // multi-circuit switch can't be relied on to carry it.
  get readsStatusLocally(): boolean {
    return this.circuits.length === 1;
  }

  // Switch services have no Active characteristic: circuits show their own state.
  protected get reflectsPowerOnPrimaryService(): boolean {
    return false;
  }

  protected showNotResponding(error: Error) {
    for (const circuit of this.circuits) {
      this.services['Circuit_' + circuit.id]
        .updateCharacteristic(this.platform.Characteristic.On, error);
    }
  }

  protected onDeviceStatusUpdate(deviceStatus: SmartAppDeviceInfo) {
    if (deviceStatus[SmartSwitchCommandType.OperationState] === undefined
      && deviceStatus[SmartSwitchCommandType.Power] === undefined) {
      return;
    }
    for (const circuit of this.circuits) {
      this.services['Circuit_' + circuit.id].updateCharacteristic(
        this.platform.Characteristic.On, this.isCircuitOn(circuit.id));
    }
  }

  private isCircuitOn(id: number): boolean {
    return isCircuitOn(this.platform.smartApp, this.accessory.context.device, id);
  }

  private async setCircuit(circuit: Circuit, on: boolean) {
    this.platform.log.info(`Setting ${circuit.name} to ${on ? 'on' : 'off'}`);

    const sent = await this.sendCommandToDevice(
      SmartSwitchCommandType.Power, on ? '1' : '0', circuit.id);
    if (sent) {
      cacheCircuitState(
        this.platform.smartApp, this.accessory.context.device, circuit.id, on);
    }
  }
}
