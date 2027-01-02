/**
 * Maps cluster attributes to Matter.js commands
 * This centralizes the logic for converting UI attribute updates to behavior commands
 *
 * Covers the clusters the Homebridge UI controls:
 * - Lights, switches and outlets (onOff, levelControl, colorControl)
 * - Fans and thermostats (attribute writes, which call the change handlers)
 * - Window coverings, door locks and water valves
 * - Robotic vacuums
 * - The mode clusters of water heaters, energy devices and EV chargers
 * - Media players (playback and key presses), and identify
 *
 * A cluster that is not listed here has no mapping, and asking for one throws.
 * Not mapped yet, as their commands need arguments the UI has no agreed shape
 * for: closureControl, waterHeaterManagement, deviceEnergyManagement, energyEvse.
 *
 * When a mapping returns null there is no command for the attributes, and the
 * caller writes them to the cluster state instead. So for a mapped cluster the
 * UI can write any attribute this file does not turn into a command (for
 * example doorLock lockState 0). The plugin is only told when the attribute
 * has a change handler (fan and thermostat).
 */

interface AttributeToCommandMapping {
  /**
   * Function that maps attributes to a command name and optional arguments
   */
  map: (attributes: Record<string, unknown>) => { command: string, args?: Record<string, unknown> } | null
}

/**
 * The options bitmap matter.js expects on level and colour commands. It is an
 * object of named bits, not a number: `optionsMask: 1` read as no bits at all,
 * so the "execute even if off" request was ignored, and a level command with no
 * options at all failed outright reading `optionsMask.executeIfOff` (#4029)
 */
const EXECUTE_IF_OFF = { executeIfOff: true }

/** The media playback commands that take no request. */
const MEDIA_PLAYBACK_COMMANDS = [
  'play',
  'pause',
  'stop',
  'startOver',
  'previous',
  'next',
]

/** How a value that was refused is shown in the error: short, and never the cause of a second error. */
function shown(value: unknown): string {
  if (typeof value === 'string') {
    return `the text "${value.length > 40
      ? `${value.slice(0, 40)}...`
      : value}"`
  }
  if (value === null || typeof value !== 'object') {
    return String(value)
  }
  return Array.isArray(value)
    ? 'a list'
    : 'an object'
}

/**
 * A number for a command argument, checked.
 *
 * A command from a Matter controller is checked by matter.js before it reaches
 * the plugin. One from the UI comes another way, with no such check: a level
 * of "abc" or 999 went to the plugin's handler as it was. So the values are
 * checked here, against the range Matter gives the argument. A number with a
 * fraction is rounded (a slider can give one), as Matter has whole numbers only.
 *
 * @throws when the value is not a number, or is outside the range
 */
function wholeNumber(cluster: string, name: string, value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${cluster}.${name} must be a number from ${min} to ${max}, but it is ${shown(value)}`)
  }
  return Math.round(value)
}

/** The largest value of each kind of Matter number used below. */
const MAX_UINT8 = 255
const MAX_UINT16 = 65535
const MAX_UINT32 = 4294967295
/** A level, a hue and a saturation go up to 254: 255 stands for "no value". */
const MAX_LEVEL = 254
/** A colour temperature and a colour coordinate go up to 65279 (0xFEFF). */
const MAX_COLOR_VALUE = 65279
/** A transition time (in tenths of a second) goes up to 65534: 65535 stands for "no value". */
const MAX_TRANSITION_TIME = 65534

/** The transition time of a colour command: the one that was given, or none. */
function transitionTime(attributes: Record<string, unknown>): number {
  return attributes.transitionTime === undefined || attributes.transitionTime === null
    ? 0
    : wholeNumber('colorControl', 'transitionTime', attributes.transitionTime, 0, MAX_TRANSITION_TIME)
}

/** Every Matter mode cluster changes its mode with the same command. */
function mapModeChange(cluster: string, attributes: Record<string, unknown>): { command: string, args?: Record<string, unknown> } | null {
  if ('currentMode' in attributes) {
    return {
      command: 'changeToMode',
      args: {
        newMode: wholeNumber(cluster, 'currentMode', attributes.currentMode, 0, MAX_UINT8),
      },
    }
  }
  return null
}

/**
 * Central registry of attribute-to-command mappings for each cluster
 */
const CLUSTER_COMMAND_MAPPINGS: Record<string, AttributeToCommandMapping> = {
  // ============================================================================
  // BASIC LIGHTING & POWER
  // ============================================================================

  // OnOff Cluster - Used by lights, switches, outlets
  onOff: {
    map: (attributes) => {
      // Only a real boolean is a command. Anything else (the text "false",
      // for one) is left to the state write, where matter.js refuses it.
      if (attributes.onOff === true) {
        return { command: 'on' }
      }
      if (attributes.onOff === false) {
        return { command: 'off' }
      }
      return null
    },
  },

  // LevelControl Cluster - Used by dimmable lights
  levelControl: {
    map: (attributes) => {
      if ('currentLevel' in attributes) {
        return {
          command: 'moveToLevelWithOnOff',
          args: {
            level: wholeNumber('levelControl', 'currentLevel', attributes.currentLevel, 0, MAX_LEVEL),
            transitionTime: null,
            optionsMask: EXECUTE_IF_OFF,
            optionsOverride: EXECUTE_IF_OFF,
          },
        }
      }
      return null
    },
  },

  // ============================================================================
  // COLOR CONTROL
  // ============================================================================

  // ColorControl Cluster - Used by color temperature and RGB lights
  colorControl: {
    map: (attributes) => {
      // Color temperature control (in mireds)
      if ('colorTemperatureMireds' in attributes) {
        return {
          command: 'moveToColorTemperature',
          args: {
            colorTemperatureMireds: wholeNumber('colorControl', 'colorTemperatureMireds', attributes.colorTemperatureMireds, 0, MAX_COLOR_VALUE),
            transitionTime: transitionTime(attributes),
            optionsMask: EXECUTE_IF_OFF,
            optionsOverride: EXECUTE_IF_OFF, // Execute even if light is off
          },
        }
      }

      // XY color space control
      if ('colorX' in attributes && 'colorY' in attributes) {
        return {
          command: 'moveToColor',
          args: {
            colorX: wholeNumber('colorControl', 'colorX', attributes.colorX, 0, MAX_COLOR_VALUE),
            colorY: wholeNumber('colorControl', 'colorY', attributes.colorY, 0, MAX_COLOR_VALUE),
            transitionTime: transitionTime(attributes),
            optionsMask: EXECUTE_IF_OFF,
            optionsOverride: EXECUTE_IF_OFF, // Execute even if light is off
          },
        }
      }

      // Hue & Saturation control
      if ('currentHue' in attributes && 'currentSaturation' in attributes) {
        return {
          command: 'moveToHueAndSaturation',
          args: {
            hue: wholeNumber('colorControl', 'currentHue', attributes.currentHue, 0, MAX_LEVEL),
            saturation: wholeNumber('colorControl', 'currentSaturation', attributes.currentSaturation, 0, MAX_LEVEL),
            transitionTime: transitionTime(attributes),
            optionsMask: EXECUTE_IF_OFF,
            optionsOverride: EXECUTE_IF_OFF, // Execute even if light is off
          },
        }
      }

      // Only one of the two: move that one and leave the other as it is
      if ('currentHue' in attributes) {
        return {
          command: 'moveToHue',
          args: {
            hue: wholeNumber('colorControl', 'currentHue', attributes.currentHue, 0, MAX_LEVEL),
            direction: 0, // shortest way round
            transitionTime: transitionTime(attributes),
            optionsMask: EXECUTE_IF_OFF,
            optionsOverride: EXECUTE_IF_OFF,
          },
        }
      }
      if ('currentSaturation' in attributes) {
        return {
          command: 'moveToSaturation',
          args: {
            saturation: wholeNumber('colorControl', 'currentSaturation', attributes.currentSaturation, 0, MAX_LEVEL),
            transitionTime: transitionTime(attributes),
            optionsMask: EXECUTE_IF_OFF,
            optionsOverride: EXECUTE_IF_OFF,
          },
        }
      }

      return null
    },
  },

  // ============================================================================
  // FAN CONTROL
  // ============================================================================

  // FanControl Cluster - Used by fans
  // There is no command for the fan mode or the speed: the attribute is
  // written, and the write calls the fanModeChange / percentSettingChange
  // handler.
  fanControl: {
    map: () => null,
  },

  // ============================================================================
  // WINDOW COVERINGS (BLINDS)
  // ============================================================================

  // WindowCovering Cluster - Used by blinds, shades, curtains
  windowCovering: {
    map: (attributes) => {
      // Direct commands via _command attribute
      if ('_command' in attributes) {
        const cmd = attributes._command

        if (cmd === 'upOrOpen' || cmd === 'downOrClose' || cmd === 'stopMotion') {
          return { command: cmd }
        }
      }

      // Position control (lift)
      if ('targetPositionLiftPercent100ths' in attributes) {
        return {
          command: 'goToLiftPercentage',
          args: {
            liftPercent100thsValue: wholeNumber('windowCovering', 'targetPositionLiftPercent100ths', attributes.targetPositionLiftPercent100ths, 0, 10000),
          },
        }
      }

      // Position control (tilt) - for venetian blinds
      if ('targetPositionTiltPercent100ths' in attributes) {
        return {
          command: 'goToTiltPercentage',
          args: {
            tiltPercent100thsValue: wholeNumber('windowCovering', 'targetPositionTiltPercent100ths', attributes.targetPositionTiltPercent100ths, 0, 10000),
          },
        }
      }

      return null
    },
  },

  // ============================================================================
  // DOOR LOCK
  // ============================================================================

  // DoorLock Cluster
  doorLock: {
    map: (attributes) => {
      // Direct command via _command attribute
      if ('_command' in attributes) {
        const cmd = attributes._command

        if (cmd === 'lockDoor' || cmd === 'unlockDoor') {
          return { command: cmd }
        }
      }

      // Or via lockState attribute (1 = Locked, 2 = Unlocked). Other enum
      // values (e.g. 0 = NotFullyLocked, 3 = Unlatched) must not trigger a
      // command - especially not an unlock.
      if (attributes.lockState === 1) {
        return { command: 'lockDoor' }
      }
      if (attributes.lockState === 2) {
        return { command: 'unlockDoor' }
      }

      return null
    },
  },

  // ============================================================================
  // WATER VALVE
  // ============================================================================

  // ValveConfigurationAndControl Cluster - Used by water valves
  valveConfigurationAndControl: {
    map: (attributes) => {
      // Direct command via _command attribute
      if ('_command' in attributes) {
        const cmd = attributes._command

        if (cmd === 'open' || cmd === 'close') {
          return { command: cmd }
        }
      }

      // Or via targetState attribute (0 = Closed, 1 = Open). Other enum
      // values (e.g. 2 = Transitioning) must not trigger a command.
      if (attributes.targetState === 1) {
        return { command: 'open' }
      }
      if (attributes.targetState === 0) {
        return { command: 'close' }
      }

      return null
    },
  },

  // ============================================================================
  // THERMOSTAT
  // ============================================================================

  // Thermostat Cluster
  thermostat: {
    map: (attributes) => {
      // Setpoint raise/lower command
      if ('_command' in attributes && attributes._command === 'setpointRaiseLower') {
        return {
          command: 'setpointRaiseLower',
          args: {
            // 0 = heat, 1 = cool, 2 = both; the amount is in tenths of a degree
            mode: wholeNumber('thermostat', 'mode', attributes.mode ?? 0, 0, 2),
            amount: wholeNumber('thermostat', 'amount', attributes.amount ?? 10, -128, 127),
          },
        }
      }

      // The system mode and the setpoints have no command: the attribute is
      // written, and the write calls the plugin's change handler.
      return null
    },
  },

  // ============================================================================
  // ROBOTIC VACUUM
  // ============================================================================

  // Robotic Vacuum Operational State - for action buttons (pause, resume, goHome)
  // Note: Start/stop is controlled via rvcRunMode.changeToMode, not rvcOperationalState.
  // The behavior supports: pause, resume, goHome
  rvcOperationalState: {
    map: (attributes) => {
      // Direct command invocation via _command attribute
      if ('_command' in attributes) {
        const cmd = attributes._command
        if (cmd === 'pause' || cmd === 'resume' || cmd === 'goHome') {
          return { command: cmd }
        }
        return null
      }

      // Handle operationalState attribute changes
      // Map state values to available commands:
      // 1 = Running → resume, 2 = Paused → pause
      // Other states (0=Stopped, 64+=dock states) → state-only update
      if ('operationalState' in attributes) {
        switch (attributes.operationalState) {
          case 1: // Running
            return { command: 'resume' }
          case 2: // Paused
            return { command: 'pause' }
          default:
            return null // State-only update for stopped/docked/charging etc.
        }
      }

      return null
    },
  },

  // Robotic Vacuum Run Mode - for mode selection (Idle, Cleaning, Mapping)
  rvcRunMode: {
    map: attributes => mapModeChange('rvcRunMode', attributes),
  },

  // Robotic Vacuum Clean Mode - for cleaning method selection (Vacuum, Mop, etc.)
  rvcCleanMode: {
    map: attributes => mapModeChange('rvcCleanMode', attributes),
  },

  // Service Area - for room/zone selection
  serviceArea: {
    map: (attributes) => {
      // Select multiple areas
      if ('selectedAreas' in attributes && Array.isArray(attributes.selectedAreas)) {
        return {
          command: 'selectAreas',
          args: {
            newAreas: attributes.selectedAreas.map(area => wholeNumber('serviceArea', 'selectedAreas', area, 0, MAX_UINT32)),
          },
        }
      }
      // Skip a single area
      if ('skipArea' in attributes) {
        return {
          command: 'skipArea',
          args: {
            skippedArea: wholeNumber('serviceArea', 'skipArea', attributes.skipArea, 0, MAX_UINT32),
          },
        }
      }
      return null
    },
  },

  // ============================================================================
  // WATER HEATERS, ENERGY DEVICES, EV CHARGERS
  // ============================================================================

  // The mode clusters all work like the vacuum's
  waterHeaterMode: {
    map: attributes => mapModeChange('waterHeaterMode', attributes),
  },
  deviceEnergyManagementMode: {
    map: attributes => mapModeChange('deviceEnergyManagementMode', attributes),
  },
  energyEvseMode: {
    map: attributes => mapModeChange('energyEvseMode', attributes),
  },

  // ============================================================================
  // MEDIA PLAYERS AND IDENTIFY
  // ============================================================================

  // MediaPlayback Cluster - the commands that take no request
  mediaPlayback: {
    map: (attributes) => {
      if ('_command' in attributes) {
        const cmd = attributes._command
        if (typeof cmd === 'string' && MEDIA_PLAYBACK_COMMANDS.includes(cmd)) {
          return { command: cmd }
        }
        return null
      }

      // Or via currentState (0 = Playing, 1 = Paused, 2 = NotPlaying). The
      // other value (3 = Buffering) is not something to ask for.
      switch (attributes.currentState) {
        case 0:
          return { command: 'play' }
        case 1:
          return { command: 'pause' }
        case 2:
          return { command: 'stop' }
        default:
          return null
      }
    },
  },

  // KeypadInput Cluster - one key press
  keypadInput: {
    map: (attributes) => {
      if (typeof attributes.keyCode === 'number') {
        return {
          command: 'sendKey',
          args: {
            keyCode: wholeNumber('keypadInput', 'keyCode', attributes.keyCode, 0, MAX_UINT8),
          },
        }
      }
      return null
    },
  },

  // Identify Cluster - identify for a number of seconds (0 stops it)
  identify: {
    map: (attributes) => {
      if (typeof attributes.identifyTime === 'number') {
        return {
          command: 'identify',
          args: {
            identifyTime: wholeNumber('identify', 'identifyTime', attributes.identifyTime, 0, MAX_UINT16),
          },
        }
      }
      return null
    },
  },
}

/**
 * Maps attributes to a Matter.js command for a given cluster
 * @param cluster The cluster name (e.g., 'onOff', 'levelControl')
 * @param attributes The attributes to map
 * @returns Command name and optional arguments, or null when the attributes
 * have no command and the caller should write them to the state instead
 * (for a fan mode or a thermostat setpoint, that write calls the handler)
 * @throws when the cluster has no mapping at all, or a value for a command is not a number in the range Matter allows
 */
export function mapAttributesToCommand(
  cluster: string,
  attributes: Record<string, unknown>,
): { command: string, args?: Record<string, unknown> } | null {
  // Only a cluster that is listed above: a name such as "constructor" or
  // "toString" is there on every object, and is no mapping.
  const mapping = Object.hasOwn(CLUSTER_COMMAND_MAPPINGS, cluster)
    ? CLUSTER_COMMAND_MAPPINGS[cluster]
    : undefined

  if (!mapping) {
    throw new Error(`Command mapping not implemented for cluster: ${cluster}`)
  }

  return mapping.map(attributes)
}
