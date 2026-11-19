import type { API } from './api.js'

/**
 * The type of `api.hap`: everything HAP-NodeJS exports.
 */
// noinspection JSUnusedGlobalSymbols
export type HAP = API['hap']

/**
 * Export types for basically everything but the actual API implementation
 */
export type {
  AccessoryIdentifier,
  AccessoryName,
  AccessoryPlugin,
  AccessoryPluginConstructor,
  API,
  DynamicPlatformPlugin,
  IndependentPlatformPlugin,
  MatterAPI,
  MatterRegistrationFailure,
  MatterRegistrationResult,
  MatterServerState,
  PlatformIdentifier,
  PlatformName,
  PlatformPluginConstructor,
  PluginIdentifier,
  PluginInitializer,
  PluginName,
  ScopedPluginName,
  StaticPlatformPlugin,
} from './api.js'

/**
 * Export API const enums
 */
export { APIEvent, PluginType } from './api.js'

/**
 * Export bridge types
 */
export type {
  AccessoryConfig,
  BridgeConfiguration,
  HomebridgeConfig,
  PlatformConfig,
} from './bridgeService.js'

/**
 * Export port types
 */
export type { ExternalPortsConfiguration } from './externalPortService.js'

/**
 * Export Logger const enums
 */
export { LogLevel } from './logger.js'

/**
 * Export Logger types
 */
export type { Logger, Logging } from './logger.js'

/**
 * ═══════════════════════════════════════════════════════════════════════
 * Matter Protocol - Plugin API Exports
 * ═══════════════════════════════════════════════════════════════════════
 *
 * ⚠️ The Matter VALUES exported below (`MatterStatus`, `clusters`, `devices`,
 * `deviceTypes`, `clusterNames`, the Matter error classes and enums) are
 * deprecated on this entry. Because of them, importing any value from
 * `'homebridge'` loads all of matter.js. Take them from `'homebridge/matter'`
 * (see `src/matterExports.ts`) or, better, from `api.matter`. They will be
 * removed from this entry in a later release; the types stay.
 */

/**
 * Matter cache types
 */
export type { SerializedMatterAccessory } from './matter/accessoryCache.js'

/**
 * Matter cluster handler types for type-safe handler definitions
 */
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

/**
 * Matter cluster state map for type-safe state access
 */
export type { ClusterStateMap } from './matter/clusterStateMap.js'

/**
 * Matter cluster state types (per-cluster attribute interfaces)
 */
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

/**
 * Matter protocol status errors for plugin handlers
 *
 * Prefer `api.matter.status`, which carries the same error classes. Importing
 * `MatterStatus` from this package is a value import, so it resolves the
 * `homebridge` package when the plugin file is loaded rather than when an
 * error is thrown. On installs that keep Homebridge in a separate
 * `node_modules` tree that resolution fails, and because platforms usually
 * import every accessory file at startup, a single such import takes down the
 * entire plugin.
 *
 * @example
 * ```typescript
 * handlers: {
 *   onOff: {
 *     on: async () => {
 *       if (deviceIsBusy) {
 *         throw new api.matter!.status.Busy('Device is processing another command')
 *       }
 *       // ... control device
 *     }
 *   }
 * }
 * ```
 */
// From the file that defines it, not from `./matter/index.js`: that one loads
// the whole Matter server with it, which made a run-time import of any value
// from this entry take about five times as long as it has to.
export { MatterStatus } from './matter/errors.js'

/**
 * Matter cluster command request types namespace for type-safe handlers
 * @example
 * ```typescript
 * import type { MatterRequests } from 'homebridge'
 *
 * handlers: {
 *   levelControl: {
 *     moveToLevel: async (args: MatterRequests.MoveToLevel) => {
 *       console.log(`Level: ${args.level}`)
 *     }
 *   }
 * }
 * ```
 */
export type { MatterRequests } from './matter/index.js'

export type {
  MatterAccessoriesResponse,
  MatterAccessoryInfo,
  MatterBridgeMetadata,
  MatterCommissioningInfo,
  MatterServerConfig,
} from './matter/sharedTypes.js'

export { ChildMatterMessageType, MatterBridgeStatus } from './matter/sharedTypes.js'

/**
 * Matter device-type helper APIs (nested under `api.matter?.<helper>`)
 */
export type { SwitchAPI } from './matter/SwitchAPI.js'

/**
 * Matter accessory and configuration types
 */
export type {
  MatterAccessory,
  MatterAccessoryEventEmitter,
  MatterAccessoryFeatures,
  MatterAccessoryPart,
  MatterClusterHandlers,
  MatterClusterName,
  MatterCommandHandler,
  MatterConfig,
  MatterHandlerContext,
} from './matter/types.js'

/**
 * ═══════════════════════════════════════════════════════════════════════
 * Matter Protocol - device types, clusters and errors (values)
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * Matter device types, clusters, and cluster names
 * Access via api.matter?.deviceTypes, api.matter?.clusters, api.matter?.clusterNames
 */
export { clusterNames, clusters, devices, deviceTypes, MatterAccessoryEventTypes } from './matter/types.js'

/**
 * Matter error types for error handling
 */
export {
  MatterCommissioningError,
  MatterDeviceError,
  MatterError,
  MatterErrorType,
  MatterNetworkError,
  MatterStorageError,
} from './matter/types.js'

export type { EndpointType, MatterErrorDetails } from './matter/types.js'

/**
 * Export Platform Accessory const enums
 */
export { PlatformAccessoryEvent } from './platformAccessory.js'

/**
 * Export Platform Accessory Types
 */
export type { PlatformAccessory, UnknownContext } from './platformAccessory.js'

/**
 * Export server types
 */
export type { HomebridgeOptions } from './server.js'

/**
 * Export User Types
 */
export type { User } from './user.js'

/**
 * Export the enums from hap-nodejs.
 *
 * These are value exports. HAP-NodeJS declares them as normal enums (it did as `const enum` before
 * its version 2.4), so `import { Categories } from 'homebridge'` stays in the code a plugin is built
 * to, whatever its compiler set-up. The plugin then loads the `homebridge` package at run time. That
 * needs `homebridge` to be found from the plugin's folder (it is not on every install), and it loads
 * everything this entry exports, including the device types and clusters of matter.js.
 *
 * To stay clear of both, read the enums from the API object, which needs no import:
 * `api.hap.Categories.LIGHTBULB`, `api.hap.HAPStatus`, `api.hap.Perms` and so on.
 */
export {
  Access,
  AccessCodeManagementEvent,
  AccessCodeResponseStatus,
  AccessControlEvent,
  AccessLevel,
  AccessoryEventTypes,
  AdaptiveLightingControllerEvents,
  AdaptiveLightingControllerMode,
  AudioBitrate,
  AudioCodecTypes,
  AudioRecordingCodecType,
  AudioRecordingSamplerate,
  AudioSamplerate,
  AudioStreamingCodecType,
  AudioStreamingSamplerate,
  ButtonState,
  ButtonType,
  CameraControllerEvents,
  Categories,
  ChangeReason,
  CharacteristicEventTypes,
  DataFormatTags,
  DataStreamConnectionEvent,
  DataStreamServerEvent,
  DataStreamStatus,
  DefaultControllerType,
  DoorbellOperatingState,
  DoorbellOperatingStateAbnormalReason,
  ErrorStatusCode,
  EventTriggerOption,
  Formats,
  H264Level,
  H264Profile,
  HAPServerEventTypes,
  HAPStatus,
  HDSProtocolSpecificErrorReason,
  HDSStatus,
  HomeKeyFinish,
  MediaContainerType,
  NFCAccessManagementEvent,
  NFCAccessResponseStatus,
  PacketDataType,
  Perms,
  Protocols,
  RemoteControllerEvents,
  ResourceRequestReason,
  ServiceEventTypes,
  SiriAudioSessionEvents,
  SRTPCryptoSuites,
  StreamRequestTypes,
  TargetCategory,
  TargetUpdates,
  Topics,
  Units,
} from '@homebridge/hap-nodejs'

/**
 * Export HAP-NodeJS namespaces as type only
 */
export type { DataStreamParser } from '@homebridge/hap-nodejs'

/**
 * Export HAP-NodeJS classes as type only
 */
export type {
  AccessCodeManagement,
  AccessControlManagement,
  AdaptiveLightingController,
  CameraController,
  Characteristic,
  ColorUtils,
  DataStreamConnection,
  DataStreamManagement,
  DataStreamReader,
  DataStreamServer,
  DataStreamWriter,
  DoorbellController,
  HAPServer,
  HapStatusError,
  HAPStorage,
  HDSProtocolError,
  NFCAccessManagement,
  RecordingManagement,
  RemoteController,
  RTPStreamManagement,
  Service,
  SiriAudioSession,
} from '@homebridge/hap-nodejs'

/**
 * Export HAP-NodeJS interfaces as type only
 */
export type {
  AccessCodeManagementOptions,
  ActiveAdaptiveLightingTransition,
  AdaptiveLightingOptions,
  AdaptiveLightingTransitionCurveEntry,
  BrightnessAdjustmentMultiplierRange,
  CameraControllerOptions,
  CameraRecordingConfiguration,
  CameraRecordingDelegate,
  CameraStreamingDelegate,
  CharacteristicOperationContext,
  CharacteristicProps,
  Controller,
  ControllerConstructor,
  ControllerContext,
  ControllerServiceMap,
  DataStreamProtocolHandler,
  DoorbellOptions,
  ErrorStatusEntry,
  H264CodecParameters,
  MediaContainerConfiguration,
  NFCAccessDeviceCredentialKey,
  NFCAccessIssuerKey,
  NFCAccessManagementOptions,
  NFCAccessReaderKey,
  NFCAccessState,
  ProxiedSourceResponse,
  PublishInfo,
  RecordingManagementState,
  RecordingPacket,
  RTPProxyOptions,
  RTPStreamManagementState,
  SelectedH264CodecParameters,
  SerializableController,
  ServiceConfigurationChange,
  SiriAudioStreamProducer,
  SiriAudioStreamProducerConstructor,
  SourceResponse,
  StoredAccessCode,
  VideoRecordingOptions,
} from '@homebridge/hap-nodejs'

/**
 * Export HAP-NodeJS type aliases as type only
 */
export type {
  AccessoriesCallback,
  AccessoryCharacteristicChange,
  AdditionalAuthorizationHandler,
  AddPairingCallback,
  AudioCodecConfiguration,
  AudioCodecParameters,
  AudioFrame,
  AudioInfo,
  AudioRecordingCodec,
  AudioRecordingOptions,
  AudioStreamingCodec,
  AudioStreamingOptions,
  ButtonConfiguration,
  CameraRecordingOptions,
  CameraStreamingOptions,
  CharacteristicChange,
  CharacteristicGetCallback,
  CharacteristicGetHandler,
  CharacteristicSetCallback,
  CharacteristicSetHandler,
  CharacteristicValue,
  ConstructorArgs,
  ControllerType,
  ErrorHandler,
  EventHandler,
  FrameHandler,
  GlobalEventHandler,
  GlobalRequestHandler,
  HAPHttpError,
  HAPPincode,
  IdentificationCallback,
  IdentifyCallback,
  InterfaceName,
  IPAddress,
  IPv4Address,
  IPv6Address,
  ListPairingsCallback,
  MacAddress,
  NodeCallback,
  Nullable,
  PairCallback,
  PairingsCallback,
  PartialAllowingNull,
  PreparedDataStreamSession,
  PrepareStreamCallback,
  PrepareStreamRequest,
  PrepareStreamResponse,
  PrimitiveTypes,
  ReadCharacteristicsCallback,
  ReconfiguredVideoInfo,
  ReconfigureStreamRequest,
  RemovePairingCallback,
  RequestHandler,
  Resolution,
  ResourceRequestCallback,
  ResponseHandler,
  RTPTime,
  SerializedServiceMap,
  ServiceCharacteristicChange,
  ServiceId,
  SessionIdentifier,
  SnapshotRequest,
  SnapshotRequestCallback,
  Source,
  StartStreamRequest,
  StateChangeDelegate,
  StopStreamRequest,
  StreamingRequest,
  StreamRequestCallback,
  StreamSessionIdentifier,
  SupportedButtonConfiguration,
  SupportedConfiguration,
  TargetConfiguration,
  TLVEncodable,
  VideoInfo,
  VideoStreamingOptions,
  VoidCallback,
  WithUUID,
  WriteCharacteristicsCallback,
} from '@homebridge/hap-nodejs'

/**
 * Export HAP-NodeJS variables as type only
 */
export type { LegacyTypes, uuid } from '@homebridge/hap-nodejs'

/**
 * Export HAP-NodeJS functions as type only
 */
export type {
  clone,
  decode,
  decodeErrorStatus,
  decodeList,
  decodeWithLists,
  encode,
  encodeErrorStatus,
  encodeHardwareFinish,
  encodeOperatingStateResponse,
  epochMillisFromMillisSince2001_01_01,
  epochMillisFromMillisSince2001_01_01Buffer,
  once,
} from '@homebridge/hap-nodejs'

/**
 * More enums from HAP-NodeJS (value exports, like the list above: prefer `api.hap.<name>` at run time)
 */
export {
  CharacteristicWarningType,
  EventedHTTPServerEvent,
  HAPConnectionEvent,
  HAPConnectionState,
  HAPHTTPCode,
  HAPPairingHTTPCode,
  HDSConnectionErrorType,
  MDNSAdvertiser,
  MessageType,
  PermissionTypes,
  ResourceRequestType,
  TLVErrorCode,
  VideoCodecPacketizationMode,
  VideoCodecType,
} from '@homebridge/hap-nodejs'

/**
 * More HAP-NodeJS classes, interfaces and type aliases, as type only
 */
export type {
  Accessory,
  AdaptiveLightingControllerUpdate,
  Bridge,
  CameraControllerServiceMap,
  CameraControllerState,
  CameraStreamingOptionsBase,
  CharacteristicContext,
  CharacteristicWarning,
  ControllerIdentifier,
  DataStreamMessage,
  HAPConnection,
  HAPUsername,
  HDSConnectionError,
  HDSFrame,
  PrepareSessionCallback,
  RemoteControllerServiceMap,
  SerializedControllerState,
  UUID,
} from '@homebridge/hap-nodejs'
