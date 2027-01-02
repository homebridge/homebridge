/**
 * The Matter exports of the `homebridge` package, as an entry of their own:
 *
 * ```typescript
 * import { deviceTypes, MatterStatus } from 'homebridge/matter'
 * ```
 *
 * The main entry (`'homebridge'`) exports these values too, and that is what
 * makes it expensive: importing any value from `'homebridge'` loads all of
 * matter.js into the process (about 0.6 s and 150 MB), also on a bridge with
 * Matter switched off. This entry lets a plugin take the Matter values from
 * here and everything else from `'homebridge'`. The Matter value exports of
 * the main entry are deprecated, to be removed from it in a later release.
 *
 * Most plugins need neither: `api.matter` carries the same objects
 * (`api.matter.deviceTypes`, `api.matter.clusters`, `api.matter.status`)
 * with no import at all, and types can be imported from either entry at no
 * cost (`import type`).
 */

export type { MatterAPI, MatterRegistrationFailure, MatterRegistrationResult, MatterServerState } from './api.js'

export type { SerializedMatterAccessory } from './matter/accessoryCache.js'

export type {
  ClosureControlHandlers,
  ClusterHandlerMap,
  ColorControlHandlers,
  DeviceEnergyManagementHandlers,
  DeviceEnergyManagementModeHandlers,
  DoorLockHandlers,
  EnergyEvseHandlers,
  EnergyEvseModeHandlers,
  FanControlHandlers,
  IdentifyHandlers,
  KeypadInputHandlers,
  LevelControlHandlers,
  MatterModeChangeHandler,
  MatterPlaybackHandler,
  MatterResponseHandler,
  MediaPlaybackHandlers,
  OnOffHandlers,
  RvcCleanModeHandlers,
  RvcOperationalStateHandlers,
  RvcRunModeHandlers,
  ServiceAreaHandlers,
  ThermostatHandlers,
  ValveConfigurationAndControlHandlers,
  WaterHeaterManagementHandlers,
  WaterHeaterModeHandlers,
  WindowCoveringHandlers,
} from './matter/clusterHandlerMap.js'

export type { ClusterStateMap } from './matter/clusterStateMap.js'

export type {
  ClosureControlState,
  ColorControlState,
  DeviceEnergyManagementState,
  DoorLockState,
  ElectricalEnergyMeasurementState,
  ElectricalPowerMeasurementState,
  EnergyEvseState,
  EnergyMeasurementStruct,
  EnergyModeState,
  FanControlState,
  LevelControlState,
  MeasurementAccuracyRangeStruct,
  MeasurementAccuracyStruct,
  MediaPlaybackState,
  MeterIdentificationState,
  OnOffState,
  PowerSourceState,
  PumpConfigurationAndControlState,
  RvcCleanModeState,
  RvcOperationalState,
  RvcOperationalStateState,
  RvcRunModeState,
  ServiceAreaState,
  SmokeCoAlarmState,
  ThermostatState,
  ValveConfigurationAndControlState,
  WaterHeaterManagementState,
  WaterHeaterModeState,
  WindowCoveringState,
} from './matter/clusterTypes.js'

// MatterStatus comes from the file that defines it, not from `./matter/index.js`:
// that one loads the whole Matter server with it.
export { MatterStatus } from './matter/errors.js'

export type { MatterRequests } from './matter/index.js'

export type {
  MatterAccessoriesResponse,
  MatterAccessoryInfo,
  MatterBridgeMetadata,
  MatterCommissioningInfo,
  MatterServerConfig,
} from './matter/sharedTypes.js'

export { ChildMatterMessageType, MatterBridgeStatus } from './matter/sharedTypes.js'

export type { SwitchAPI } from './matter/SwitchAPI.js'

export type {
  EndpointType,
  MatterAccessory,
  MatterAccessoryEventEmitter,
  MatterAccessoryFeatures,
  MatterAccessoryPart,
  MatterClusterHandlers,
  MatterClusterName,
  MatterCommandHandler,
  MatterConfig,
  MatterErrorDetails,
  MatterHandlerContext,
} from './matter/types.js'

export {
  clusterNames,
  clusters,
  deviceRequirements,
  devices,
  deviceTypes,
  MatterAccessoryEventTypes,
  MatterCommissioningError,
  MatterDeviceError,
  MatterError,
  MatterErrorType,
  MatterNetworkError,
  MatterStorageError,
} from './matter/types.js'
