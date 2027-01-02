import type {
  ClosureControlState as MainClosureControlState,
  EnergyMeasurementStruct as MainEnergyMeasurementStruct,
  MatterHandlerContext as MainHandlerContext,
  KeypadInputHandlers as MainKeypadInputHandlers,
  MeasurementAccuracyRangeStruct as MainMeasurementAccuracyRangeStruct,
  MeasurementAccuracyStruct as MainMeasurementAccuracyStruct,
  MediaPlaybackState as MainMediaPlaybackState,
  MatterModeChangeHandler as MainModeChangeHandler,
  MatterAccessoryPart as MainPart,
  MatterPlaybackHandler as MainPlaybackHandler,
  PumpConfigurationAndControlState as MainPumpState,
  MatterRegistrationFailure as MainRegistrationFailure,
  MatterRegistrationResult as MainRegistrationResult,
  MatterResponseHandler as MainResponseHandler,
  RvcOperationalStateState as MainRvcOperationalStateState,
  MatterServerState as MainServerState,
  SmokeCoAlarmState as MainSmokeCoAlarmState,
  ValveConfigurationAndControlState as MainValveState,
} from './index.js'
import type {
  ClosureControlState,
  EnergyMeasurementStruct,
  MatterAccessoryEventEmitter,
  MatterAccessoryFeatures,
  MatterAccessoryPart,
  MatterAPI,
  MatterModeChangeHandler,
  MatterPlaybackHandler,
  MatterRegistrationFailure,
  MatterRegistrationResult,
  MatterResponseHandler,
  MatterServerState,
  MeasurementAccuracyRangeStruct,
  MeasurementAccuracyStruct,
  MediaPlaybackHandlers,
  MediaPlaybackState,
  PowerSourceState,
  PumpConfigurationAndControlState,
  RvcOperationalStateState,
  SmokeCoAlarmState,
} from './matterExports.js'

import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import * as mainEntry from './index.js'
import * as matterEntry from './matterExports.js'

describe('the homebridge/matter entry', () => {
  it('offers every matter value under the same name, and the same object, as the main entry', () => {
    const names = Object.keys(matterEntry).sort()

    expect(names).toEqual([
      'ChildMatterMessageType',
      'MatterAccessoryEventTypes',
      'MatterBridgeStatus',
      'MatterCommissioningError',
      'MatterDeviceError',
      'MatterError',
      'MatterErrorType',
      'MatterNetworkError',
      // No MatterRequests: it is a namespace of types, with nothing in it at run
      // time. The built package never had it as a value (the compiler leaves it
      // out); it only showed up here, where each file is compiled on its own.
      'MatterStatus',
      'MatterStorageError',
      'clusterNames',
      'clusters',
      'deviceRequirements',
      'deviceTypes',
      'devices',
    ])
    // The main entry's Matter values are deprecated, so a value added later
    // is offered here only (and on api.matter).
    const matterEntryOnly = ['deviceRequirements']
    for (const name of names.filter(name => !matterEntryOnly.includes(name))) {
      expect((matterEntry as Record<string, unknown>)[name], name).toBe((mainEntry as Record<string, unknown>)[name])
    }
  })

  it('offers the request types of the commands from both entries', () => {
    // Checked by the compiler: this does not build when the namespace is not exported.
    const request: matterEntry.MatterRequests.MoveToLevel = {
      level: 100,
      transitionTime: 0,
      optionsMask: {},
      optionsOverride: {},
    }
    const sameRequest: mainEntry.MatterRequests.MoveToLevel = request

    expect(sameRequest.level).toBe(100)
  })

  it('offers the types a plugin needs to describe an accessory, from both entries', () => {
    // Checked by the compiler: this does not build when one of them is not exported.
    const part: MatterAccessoryPart = { id: 'one', deviceType: matterEntry.deviceTypes.OnOffOutlet, clusters: {} }
    const context: MainHandlerContext = { uuid: 'uuid', partId: part.id }
    const features: MatterAccessoryFeatures = {
      rvcCleanMode: { directModeChange: true },
    }
    const handlers: MediaPlaybackHandlers & MainKeypadInputHandlers = {}
    const state: PowerSourceState & MainValveState = {}
    const api: MatterAPI | undefined = undefined
    const emitter: MatterAccessoryEventEmitter | MainPart | undefined = undefined

    expect([
      part,
      context,
      features,
      handlers,
      state,
      api,
      emitter,
    ]).toHaveLength(7)
    expect(matterEntry.deviceRequirements.Thermostat).toBeDefined()
  })

  it('offers the newer state types and the handler types that return an answer, from both entries', () => {
    // Checked by the compiler: this does not build when one of them is not exported.
    const states: Array<
      | Partial<ClosureControlState & MainClosureControlState>
      | Partial<MediaPlaybackState & MainMediaPlaybackState>
      | Partial<PumpConfigurationAndControlState & MainPumpState>
      | Partial<RvcOperationalStateState & MainRvcOperationalStateState>
      | Partial<SmokeCoAlarmState & MainSmokeCoAlarmState>
      | Partial<EnergyMeasurementStruct & MainEnergyMeasurementStruct>
      | Partial<MeasurementAccuracyStruct & MainMeasurementAccuracyStruct>
      | Partial<MeasurementAccuracyRangeStruct & MainMeasurementAccuracyRangeStruct>
    > = []
    const respond: MatterResponseHandler<{ keyCode: number }, { status: number }> & MainResponseHandler<{ keyCode: number }, { status: number }> = async () => ({ status: 0 })
    const changeMode: MatterModeChangeHandler & MainModeChangeHandler = async () => ({ status: 0, statusText: '' })
    const play: MatterPlaybackHandler & MainPlaybackHandler = async () => {}

    expect(states).toHaveLength(0)
    expect([respond, changeMode, play].every(handler => typeof handler === 'function')).toBe(true)
  })

  it('offers the type of api.getMatterServerState(), from both entries', () => {
    // Checked by the compiler: this does not build when one of them is not exported.
    const states: Array<MatterServerState & MainServerState> = [
      'off',
      'starting',
      'ready',
      'failed',
      'stopped',
    ]

    expect(states).toHaveLength(5)
  })

  it('offers the types of what a registration resolves with, from both entries', () => {
    // Checked by the compiler: this does not build when one of them is not exported.
    const failure: MatterRegistrationFailure & MainRegistrationFailure = { UUID: 'uuid-1', displayName: 'Light', reason: 'too bright' }
    const result: MatterRegistrationResult & MainRegistrationResult = {
      failed: [failure],
    }

    expect(result.failed).toHaveLength(1)
  })

  it('still takes a plugin\'s own stand-in for the registration that gives nothing', async () => {
    // Checked by the compiler: plugins have mocks from the time when the call gave Promise<void>.
    const standIn: Pick<MatterAPI, 'registerPlatformAccessories'> = {
      registerPlatformAccessories: async (): Promise<void> => {},
    }

    const result = await standIn.registerPlatformAccessories('homebridge-example', 'Example', [])

    expect(result?.failed).toBeUndefined()
  })

  it('names the descriptor and power topology clusters', () => {
    expect(matterEntry.clusterNames.Descriptor).toBe('descriptor')
    expect(matterEntry.clusterNames.PowerTopology).toBe('powerTopology')
  })

  it('is published as homebridge/matter next to an unchanged main entry', () => {
    const packageJSON = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))

    expect(packageJSON.exports).toEqual({
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './matter': { types: './dist/matterExports.d.ts', default: './dist/matterExports.js' },
    })
    // for typescript projects that still use the old "node" module resolution
    expect(packageJSON.typesVersions).toEqual({
      '*': {
        matter: ['dist/matterExports.d.ts'],
      },
    })
  })
})
