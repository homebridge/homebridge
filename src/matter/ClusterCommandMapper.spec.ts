import { describe, expect, it } from 'vitest'

import { mapAttributesToCommand } from './ClusterCommandMapper.js'

describe('clusterCommandMapper', () => {
  describe('onOff cluster', () => {
    it('should map onOff=true to "on" command', () => {
      const result = mapAttributesToCommand('onOff', { onOff: true })
      expect(result).toEqual({ command: 'on' })
    })

    it('should map onOff=false to "off" command', () => {
      const result = mapAttributesToCommand('onOff', { onOff: false })
      expect(result).toEqual({ command: 'off' })
    })

    it.each(['false', 'true', 0, 1, null])('does not turn a light on or off for the value %j, which is not a boolean', (onOff) => {
      expect(mapAttributesToCommand('onOff', { onOff })).toBeNull()
    })
  })

  describe('levelControl cluster', () => {
    // matter.js reads optionsMask.executeIfOff, so a level command sent without
    // the options bitmap failed outright from the UI tile (#4029)
    it('sends the options as a bitmap object, which matter.js reads by name', () => {
      const result = mapAttributesToCommand('levelControl', { currentLevel: 127 })
      expect(result?.args?.optionsMask).toEqual({ executeIfOff: true })
      expect(result?.args?.optionsOverride).toEqual({ executeIfOff: true })
    })

    it('should map currentLevel to "moveToLevelWithOnOff" command', () => {
      const result = mapAttributesToCommand('levelControl', { currentLevel: 128 })
      expect(result).toEqual({
        command: 'moveToLevelWithOnOff',
        args: {
          level: 128,
          transitionTime: null,
          optionsMask: { executeIfOff: true },
          optionsOverride: { executeIfOff: true },
        },
      })
    })

    it('should map currentLevel=0 to "moveToLevelWithOnOff" command', () => {
      const result = mapAttributesToCommand('levelControl', { currentLevel: 0 })
      expect(result).toEqual({
        command: 'moveToLevelWithOnOff',
        args: {
          level: 0,
          transitionTime: null,
          optionsMask: { executeIfOff: true },
          optionsOverride: { executeIfOff: true },
        },
      })
    })

    it('should map currentLevel=254 (max) to "moveToLevelWithOnOff" command', () => {
      const result = mapAttributesToCommand('levelControl', { currentLevel: 254 })
      expect(result).toEqual({
        command: 'moveToLevelWithOnOff',
        args: {
          level: 254,
          transitionTime: null,
          optionsMask: { executeIfOff: true },
          optionsOverride: { executeIfOff: true },
        },
      })
    })

    it('should return null for unknown attributes', () => {
      const result = mapAttributesToCommand('levelControl', { unknownAttr: 100 })
      expect(result).toBeNull()
    })
  })

  describe('colorControl cluster', () => {
    describe('colorTemperatureMireds', () => {
      it('should map colorTemperatureMireds to "moveToColorTemperature" command with default transition', () => {
        const result = mapAttributesToCommand('colorControl', { colorTemperatureMireds: 250 })
        expect(result).toEqual({
          command: 'moveToColorTemperature',
          args: {
            colorTemperatureMireds: 250,
            transitionTime: 0,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('should use provided transitionTime when specified', () => {
        const result = mapAttributesToCommand('colorControl', {
          colorTemperatureMireds: 250,
          transitionTime: 10,
        })
        expect(result).toEqual({
          command: 'moveToColorTemperature',
          args: {
            colorTemperatureMireds: 250,
            transitionTime: 10,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('should include optionsMask and optionsOverride for ExecuteIfOff', () => {
        const result = mapAttributesToCommand('colorControl', { colorTemperatureMireds: 300 })
        expect(result?.args).toHaveProperty('optionsMask', { executeIfOff: true })
        expect(result?.args).toHaveProperty('optionsOverride', { executeIfOff: true })
      })
    })

    describe('colorX and colorY', () => {
      it('should map colorX and colorY to "moveToColor" command', () => {
        const result = mapAttributesToCommand('colorControl', {
          colorX: 19661,
          colorY: 26214,
        })
        expect(result).toEqual({
          command: 'moveToColor',
          args: {
            colorX: 19661,
            colorY: 26214,
            transitionTime: 0,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('should use provided transitionTime when specified', () => {
        const result = mapAttributesToCommand('colorControl', {
          colorX: 19661,
          colorY: 26214,
          transitionTime: 20,
        })
        expect(result).toEqual({
          command: 'moveToColor',
          args: {
            colorX: 19661,
            colorY: 26214,
            transitionTime: 20,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('should include optionsMask and optionsOverride for ExecuteIfOff', () => {
        const result = mapAttributesToCommand('colorControl', {
          colorX: 0.5,
          colorY: 0.5,
        })
        expect(result?.args).toHaveProperty('optionsMask', { executeIfOff: true })
        expect(result?.args).toHaveProperty('optionsOverride', { executeIfOff: true })
      })
    })

    describe('currentHue and currentSaturation', () => {
      it('should map hue and saturation to "moveToHueAndSaturation" command', () => {
        const result = mapAttributesToCommand('colorControl', {
          currentHue: 120,
          currentSaturation: 200,
        })
        expect(result).toEqual({
          command: 'moveToHueAndSaturation',
          args: {
            hue: 120,
            saturation: 200,
            transitionTime: 0,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      // It used to send the missing one as 0, which turned the light red or white
      it('moves only the hue when no saturation is given', () => {
        const result = mapAttributesToCommand('colorControl', {
          currentHue: 100,
        })
        expect(result).toEqual({
          command: 'moveToHue',
          args: {
            hue: 100,
            direction: 0,
            transitionTime: 0,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('moves only the saturation when no hue is given', () => {
        const result = mapAttributesToCommand('colorControl', {
          currentSaturation: 200,
          transitionTime: 5,
        })
        expect(result).toEqual({
          command: 'moveToSaturation',
          args: {
            saturation: 200,
            transitionTime: 5,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('should use provided transitionTime when specified', () => {
        const result = mapAttributesToCommand('colorControl', {
          currentHue: 120,
          currentSaturation: 200,
          transitionTime: 15,
        })
        expect(result).toEqual({
          command: 'moveToHueAndSaturation',
          args: {
            hue: 120,
            saturation: 200,
            transitionTime: 15,
            optionsMask: { executeIfOff: true },
            optionsOverride: { executeIfOff: true },
          },
        })
      })

      it('should include optionsMask and optionsOverride for ExecuteIfOff', () => {
        const result = mapAttributesToCommand('colorControl', {
          currentHue: 180,
          currentSaturation: 254,
        })
        expect(result?.args).toHaveProperty('optionsMask', { executeIfOff: true })
        expect(result?.args).toHaveProperty('optionsOverride', { executeIfOff: true })
      })
    })

    it('should return null for unknown color attributes', () => {
      const result = mapAttributesToCommand('colorControl', { unknownAttr: 100 })
      expect(result).toBeNull()
    })
  })

  describe('doorLock cluster', () => {
    it('should map lockState=1 (locked) to "lockDoor" command', () => {
      const result = mapAttributesToCommand('doorLock', { lockState: 1 })
      expect(result).toEqual({ command: 'lockDoor' })
    })

    it('should map lockState=2 (unlocked) to "unlockDoor" command', () => {
      const result = mapAttributesToCommand('doorLock', { lockState: 2 })
      expect(result).toEqual({ command: 'unlockDoor' })
    })

    it('should map _command attribute directly', () => {
      const result = mapAttributesToCommand('doorLock', { _command: 'lockDoor' })
      expect(result).toEqual({ command: 'lockDoor' })
    })

    it('should return null for unexpected lockState values instead of unlocking', () => {
      expect(mapAttributesToCommand('doorLock', { lockState: 0 })).toBeNull()
      expect(mapAttributesToCommand('doorLock', { lockState: 3 })).toBeNull()
      expect(mapAttributesToCommand('doorLock', { lockState: null })).toBeNull()
    })
  })

  describe('valveConfigurationAndControl cluster', () => {
    it('should map targetState=1 (open) to "open" command', () => {
      const result = mapAttributesToCommand('valveConfigurationAndControl', { targetState: 1 })
      expect(result).toEqual({ command: 'open' })
    })

    it('should map targetState=0 (closed) to "close" command', () => {
      const result = mapAttributesToCommand('valveConfigurationAndControl', { targetState: 0 })
      expect(result).toEqual({ command: 'close' })
    })

    it('should map _command attribute directly', () => {
      const result = mapAttributesToCommand('valveConfigurationAndControl', { _command: 'open' })
      expect(result).toEqual({ command: 'open' })
    })

    it('should return null for unexpected targetState values instead of closing', () => {
      expect(mapAttributesToCommand('valveConfigurationAndControl', { targetState: 2 })).toBeNull()
      expect(mapAttributesToCommand('valveConfigurationAndControl', { targetState: null })).toBeNull()
    })

    it('should return null for unknown attributes (state-only update)', () => {
      const result = mapAttributesToCommand('valveConfigurationAndControl', { openDuration: 60 })
      expect(result).toBeNull()
    })
  })

  describe('windowCovering cluster', () => {
    it('should map targetPositionLiftPercent100ths to "goToLiftPercentage" command', () => {
      const result = mapAttributesToCommand('windowCovering', {
        targetPositionLiftPercent100ths: 5000,
      })
      expect(result).toEqual({
        command: 'goToLiftPercentage',
        args: { liftPercent100thsValue: 5000 },
      })
    })

    it('should map targetPositionTiltPercent100ths to "goToTiltPercentage" command', () => {
      const result = mapAttributesToCommand('windowCovering', {
        targetPositionTiltPercent100ths: 7500,
      })
      expect(result).toEqual({
        command: 'goToTiltPercentage',
        args: { tiltPercent100thsValue: 7500 },
      })
    })

    it.each(['upOrOpen', 'downOrClose', 'stopMotion'])('should map _command=%s to that command', (command) => {
      expect(mapAttributesToCommand('windowCovering', { _command: command })).toEqual({ command })
    })

    it('should not turn an unknown _command into a command', () => {
      expect(mapAttributesToCommand('windowCovering', { _command: 'calibrate' })).toBeNull()
      // the position that came with it is still used
      expect(mapAttributesToCommand('windowCovering', { _command: 'calibrate', targetPositionLiftPercent100ths: 0 })).toEqual({
        command: 'goToLiftPercentage',
        args: { liftPercent100thsValue: 0 },
      })
    })
  })

  describe('serviceArea cluster', () => {
    it('should map selectedAreas to "selectAreas"', () => {
      expect(mapAttributesToCommand('serviceArea', {
        selectedAreas: [1, 3],
      })).toEqual({
        command: 'selectAreas',
        args: {
          newAreas: [1, 3],
        },
      })
    })

    it('should map skipArea to "skipArea"', () => {
      expect(mapAttributesToCommand('serviceArea', { skipArea: 2 })).toEqual({
        command: 'skipArea',
        args: { skippedArea: 2 },
      })
    })

    it('should return null for selectedAreas that is not a list, and for other attributes', () => {
      expect(mapAttributesToCommand('serviceArea', { selectedAreas: 1 })).toBeNull()
      expect(mapAttributesToCommand('serviceArea', { currentArea: 1 })).toBeNull()
    })
  })

  describe('thermostat cluster', () => {
    it('should return null for occupiedHeatingSetpoint (triggers handler automatically)', () => {
      const result = mapAttributesToCommand('thermostat', {
        occupiedHeatingSetpoint: 2100,
      })
      expect(result).toBeNull()
    })

    it('should return null for occupiedCoolingSetpoint (triggers handler automatically)', () => {
      const result = mapAttributesToCommand('thermostat', {
        occupiedCoolingSetpoint: 2400,
      })
      expect(result).toBeNull()
    })

    it('should return null for systemMode (triggers handler automatically)', () => {
      const result = mapAttributesToCommand('thermostat', {
        systemMode: 3,
      })
      expect(result).toBeNull()
    })

    it('should map _command=setpointRaiseLower to "setpointRaiseLower" command', () => {
      const result = mapAttributesToCommand('thermostat', {
        _command: 'setpointRaiseLower',
        mode: 0,
        amount: 100,
      })
      expect(result).toEqual({
        command: 'setpointRaiseLower',
        args: {
          mode: 0,
          amount: 100,
        },
      })
    })
  })

  describe('fanControl cluster', () => {
    it('should return null for percentSetting (triggers handler automatically)', () => {
      const result = mapAttributesToCommand('fanControl', {
        percentSetting: 75,
      })
      expect(result).toBeNull()
    })

    it('should return null for fanMode (triggers handler automatically)', () => {
      const result = mapAttributesToCommand('fanControl', {
        fanMode: 1,
      })
      expect(result).toBeNull()
    })

    it('should return null for unknown attributes', () => {
      const result = mapAttributesToCommand('fanControl', { unknownAttr: 100 })
      expect(result).toBeNull()
    })
  })

  describe('rvcOperationalState cluster', () => {
    it('should map operationalState=2 (Paused) to "pause" command', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { operationalState: 2 })
      expect(result).toEqual({ command: 'pause' })
    })

    it('should map operationalState=1 (Running) to "resume" command', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { operationalState: 1 })
      expect(result).toEqual({ command: 'resume' })
    })

    it('should return null for operationalState=0 (Stopped) - state-only update', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { operationalState: 0 })
      expect(result).toBeNull()
    })

    it('should return null for dock states - state-only update', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { operationalState: 66 })
      expect(result).toBeNull()
    })

    it('should map _command=pause to "pause" command', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { _command: 'pause' })
      expect(result).toEqual({ command: 'pause' })
    })

    it('should map _command=resume to "resume" command', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { _command: 'resume' })
      expect(result).toEqual({ command: 'resume' })
    })

    it('should map _command=goHome to "goHome" command', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { _command: 'goHome' })
      expect(result).toEqual({ command: 'goHome' })
    })

    it('should return null for unsupported _command values', () => {
      const result = mapAttributesToCommand('rvcOperationalState', { _command: 'stop' })
      expect(result).toBeNull()
    })
  })

  describe('rvcRunMode cluster', () => {
    it('should map currentMode to "changeToMode" command', () => {
      const result = mapAttributesToCommand('rvcRunMode', { currentMode: 1 })
      expect(result).toEqual({
        command: 'changeToMode',
        args: { newMode: 1 },
      })
    })

    it('should map currentMode=0 (Idle) to "changeToMode" command', () => {
      const result = mapAttributesToCommand('rvcRunMode', { currentMode: 0 })
      expect(result).toEqual({
        command: 'changeToMode',
        args: { newMode: 0 },
      })
    })
  })

  describe('the mode clusters of water heaters, energy devices and ev chargers', () => {
    it.each([
      'rvcCleanMode',
      'waterHeaterMode',
      'deviceEnergyManagementMode',
      'energyEvseMode',
    ])('should map currentMode of %s to "changeToMode"', (cluster) => {
      expect(mapAttributesToCommand(cluster, { currentMode: 2 })).toEqual({
        command: 'changeToMode',
        args: { newMode: 2 },
      })
      expect(mapAttributesToCommand(cluster, { supportedModes: [] })).toBeNull()
    })
  })

  describe('media players and identify', () => {
    it('maps a media playback command that takes no request', () => {
      for (const command of [
        'play',
        'pause',
        'stop',
        'startOver',
        'previous',
        'next',
      ]) {
        expect(mapAttributesToCommand('mediaPlayback', { _command: command })).toEqual({ command })
      }
    })

    it('has no command for a media playback command it does not know', () => {
      expect(mapAttributesToCommand('mediaPlayback', { _command: 'seek' })).toBeNull()
    })

    it('maps the wanted playback state to play, pause and stop', () => {
      expect(mapAttributesToCommand('mediaPlayback', { currentState: 0 })).toEqual({ command: 'play' })
      expect(mapAttributesToCommand('mediaPlayback', { currentState: 1 })).toEqual({ command: 'pause' })
      expect(mapAttributesToCommand('mediaPlayback', { currentState: 2 })).toEqual({ command: 'stop' })
      expect(mapAttributesToCommand('mediaPlayback', { currentState: 3 })).toBeNull()
    })

    it('maps a key code to a key press', () => {
      expect(mapAttributesToCommand('keypadInput', { keyCode: 4 })).toEqual({
        command: 'sendKey',
        args: { keyCode: 4 },
      })
      expect(mapAttributesToCommand('keypadInput', { keyCode: '4' })).toBeNull()
    })

    it('maps an identify time to the identify command', () => {
      expect(mapAttributesToCommand('identify', { identifyTime: 10 })).toEqual({
        command: 'identify',
        args: { identifyTime: 10 },
      })
      expect(mapAttributesToCommand('identify', {})).toBeNull()
    })
  })

  // A command from a controller is checked by matter.js. One from the UI is not, so it is checked here.
  describe('values that are not what Matter allows', () => {
    it.each([
      {
        cluster: 'levelControl',
        attributes: { currentLevel: 'abc' },
        message: 'levelControl.currentLevel must be a number from 0 to 254, but it is the text "abc"',
      },
      {
        cluster: 'levelControl',
        attributes: { currentLevel: 999 },
        message: 'levelControl.currentLevel must be a number from 0 to 254, but it is 999',
      },
      {
        cluster: 'levelControl',
        attributes: { currentLevel: -1 },
        message: 'levelControl.currentLevel must be a number from 0 to 254, but it is -1',
      },
      {
        cluster: 'levelControl',
        attributes: { currentLevel: Number.NaN },
        message: 'levelControl.currentLevel must be a number from 0 to 254, but it is NaN',
      },
      {
        cluster: 'levelControl',
        attributes: {
          currentLevel: { level: 5 },
        },
        message: 'levelControl.currentLevel must be a number from 0 to 254, but it is an object',
      },
      {
        cluster: 'colorControl',
        attributes: { colorTemperatureMireds: '300' },
        message: 'colorControl.colorTemperatureMireds must be a number from 0 to 65279',
      },
      {
        cluster: 'colorControl',
        attributes: { colorTemperatureMireds: 300, transitionTime: 'fast' },
        message: 'colorControl.transitionTime must be a number from 0 to 65534',
      },
      {
        cluster: 'colorControl',
        attributes: { colorX: 70000, colorY: 1 },
        message: 'colorControl.colorX must be a number from 0 to 65279',
      },
      {
        cluster: 'colorControl',
        attributes: {
          colorX: 1,
          colorY: [1],
        },
        message: 'colorControl.colorY must be a number from 0 to 65279, but it is a list',
      },
      {
        cluster: 'colorControl',
        attributes: { currentHue: 255, currentSaturation: 10 },
        message: 'colorControl.currentHue must be a number from 0 to 254',
      },
      {
        cluster: 'colorControl',
        attributes: { currentHue: 10, currentSaturation: true },
        message: 'colorControl.currentSaturation must be a number from 0 to 254, but it is true',
      },
      {
        cluster: 'colorControl',
        attributes: { currentHue: '10' },
        message: 'colorControl.currentHue must be a number from 0 to 254',
      },
      {
        cluster: 'colorControl',
        attributes: { currentSaturation: 300 },
        message: 'colorControl.currentSaturation must be a number from 0 to 254',
      },
      {
        cluster: 'windowCovering',
        attributes: { targetPositionLiftPercent100ths: 10001 },
        message: 'windowCovering.targetPositionLiftPercent100ths must be a number from 0 to 10000',
      },
      {
        cluster: 'windowCovering',
        attributes: { targetPositionTiltPercent100ths: 'half' },
        message: 'windowCovering.targetPositionTiltPercent100ths must be a number from 0 to 10000',
      },
      {
        cluster: 'thermostat',
        attributes: { _command: 'setpointRaiseLower', mode: 3 },
        message: 'thermostat.mode must be a number from 0 to 2',
      },
      {
        cluster: 'thermostat',
        attributes: { _command: 'setpointRaiseLower', amount: 500 },
        message: 'thermostat.amount must be a number from -128 to 127',
      },
      {
        cluster: 'rvcRunMode',
        attributes: { currentMode: 'clean' },
        message: 'rvcRunMode.currentMode must be a number from 0 to 255',
      },
      {
        cluster: 'waterHeaterMode',
        attributes: { currentMode: 256 },
        message: 'waterHeaterMode.currentMode must be a number from 0 to 255',
      },
      {
        cluster: 'serviceArea',
        attributes: {
          selectedAreas: [1, 'kitchen'],
        },
        message: 'serviceArea.selectedAreas must be a number from 0 to 4294967295, but it is the text "kitchen"',
      },
      {
        cluster: 'serviceArea',
        attributes: { skipArea: -5 },
        message: 'serviceArea.skipArea must be a number from 0 to 4294967295',
      },
      {
        cluster: 'keypadInput',
        attributes: { keyCode: 1000 },
        message: 'keypadInput.keyCode must be a number from 0 to 255',
      },
      {
        cluster: 'identify',
        attributes: { identifyTime: Number.POSITIVE_INFINITY },
        message: 'identify.identifyTime must be a number from 0 to 65535',
      },
    ])('refuses $cluster $attributes', ({ cluster, attributes, message }) => {
      expect(() => mapAttributesToCommand(cluster, attributes)).toThrow(message)
    })

    it('keeps a long text out of the error', () => {
      expect(() => mapAttributesToCommand('levelControl', {
        currentLevel: 'x'.repeat(500),
      })).toThrow(`but it is the text "${'x'.repeat(40)}..."`)
    })

    it('takes the values at both ends of the range', () => {
      expect(mapAttributesToCommand('levelControl', { currentLevel: 0 })?.args?.level).toBe(0)
      expect(mapAttributesToCommand('levelControl', { currentLevel: 254 })?.args?.level).toBe(254)
      expect(mapAttributesToCommand('thermostat', { _command: 'setpointRaiseLower', amount: -128 })?.args?.amount).toBe(-128)
    })

    it('rounds a number with a fraction, as a slider can give one and Matter has whole numbers only', () => {
      expect(mapAttributesToCommand('levelControl', { currentLevel: 127.5 })?.args?.level).toBe(128)
      expect(mapAttributesToCommand('colorControl', { currentHue: 10.2, currentSaturation: 99.7 })?.args).toMatchObject({ hue: 10, saturation: 100 })
    })

    it.each([
      'constructor',
      'toString',
      '__proto__',
      'hasOwnProperty',
    ])('has no mapping for the cluster name "%s", which every object has', (cluster) => {
      expect(() => mapAttributesToCommand(cluster, { onOff: true })).toThrow(`Command mapping not implemented for cluster: ${cluster}`)
    })
  })

  describe('unknown cluster', () => {
    it('should throw error for unmapped clusters', () => {
      expect(() => mapAttributesToCommand('unknownCluster', { someAttr: 123 }))
        .toThrow('Command mapping not implemented for cluster: unknownCluster')
    })
  })

  describe('edge cases', () => {
    it('should handle empty attributes object', () => {
      const result = mapAttributesToCommand('onOff', {})
      expect(result).toBeNull()
    })

    it.each([null, undefined])('refuses a level of %s, so it does not reach the plugin', (level) => {
      expect(() => mapAttributesToCommand('levelControl', { currentLevel: level })).toThrow(`levelControl.currentLevel must be a number from 0 to 254, but it is ${level}`)
    })
  })
})
