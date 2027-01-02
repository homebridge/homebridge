/**
 * ColorControl Cluster Behavior
 *
 * Handles color control commands for RGB lights and color temperature lights
 */

import type { Duration } from '@matter/main'

import type {
  ColorTemperatureState,
  HueSaturationState,
  HueState,
  SaturationState,
  XYColorState,
} from '../clusterTypes.js'
import type { BehaviorRegistry } from './BehaviorRegistry.js'

import { ColorControlServer } from '@matter/main/behaviors/color-control'
import { ColorControl } from '@matter/main/clusters/color-control'

import { registryOf } from './EndpointContext.js'
import { lockStateForWrite } from './stateLock.js'

/**
 * A transition time as the plugin handlers get it: in tenths of a second, as
 * the Color Control commands carry it. matter.js hands the *Logic methods a
 * Duration in milliseconds instead.
 */
function tenthsOfSecond(transitionTime: Duration): number {
  return Math.round(transitionTime / 100)
}

/** The ranges of the colour values, as the Color Control cluster defines them. */
const MAX_HUE = 254
const MAX_ENHANCED_HUE = 65535
const MAX_SATURATION = 254
const MAX_XY = 65279

/** A value kept within a range. */
function within(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * The time a move at `rate` (units a second) takes to cover `distance`, in
 * tenths of a second, as the plugin handlers get a transition time.
 */
function tenthsOfSecondAtRate(distance: number, rate: number): number {
  return rate > 0
    ? Math.round(Math.abs(distance) / rate * 10)
    : 0
}

/** The colour values of the cluster state. Which ones there are depends on the features of the light. */
type ColorValues = Partial<Record<'currentHue' | 'enhancedCurrentHue' | 'currentSaturation' | 'currentX' | 'currentY' | 'colorTemperatureMireds', number>>

/**
 * A handler to try for a step or move command, with the request it is given.
 * The request is worked out only when the plugin has the handler.
 */
type TargetHandler = [handlerName: string, request: () => unknown]

/**
 * Custom ColorControl Server that calls plugin handlers
 *
 * ColorControl handles color changes for lights (hue, saturation, XY color, color temperature).
 * A plugin registers a handler under the name of the *Logic method (see ColorControlHandlers);
 * each override here calls that handler and then lets matter.js store the new color.
 *
 * Features (Xy, ColorTemperature, HueSaturation) are added by the device type, not this behavior.
 * This ensures each device only gets the features it needs.
 */
export class HomebridgeColorControlServer extends ColorControlServer {
  /**
   * True while matter.js is calling one of these methods as a step of its own
   * work, not because a controller asked for it. The plugin was (or will be)
   * told about the command itself, so it is not told about the step as well.
   */
  private internalStep = false

  /**
   * Run matter.js logic that calls other methods of this class as steps,
   * without telling the plugin about each step.
   */
  private async asInternalStep(logic: () => unknown): Promise<void> {
    const previous = this.internalStep
    this.internalStep = true
    try {
      await logic()
    } finally {
      this.internalStep = previous
    }
  }

  /**
   * Run the plugin handler for a ColorControl command, if there is one.
   *
   * All ColorControl handlers are optional, and matter.js calls some of these methods
   * internally: moveToHueAndSaturationLogic calls moveToHueLogic and moveToSaturationLogic,
   * and every color mode switch calls stopAllColorMovement. When the plugin did not register
   * a handler, skip it so the default matter.js logic still runs. The plugin is also not
   * called for an internal step of a command it has already been told about.
   */
  private async runOptionalHandler(
    registry: BehaviorRegistry,
    endpointId: string,
    commandName: string,
    args?: unknown,
  ): Promise<void> {
    if (this.internalStep) {
      return
    }
    if (!registry.getHandler(endpointId, 'colorControl', commandName)) {
      return
    }
    await registry.executeHandler(endpointId, 'colorControl', commandName, args)
    await lockStateForWrite(this)
  }

  /**
   * Tell the plugin where a step or a move command ends.
   *
   * A plugin has handlers for the "move to" commands only. matter.js carries
   * out a step (StepHue, StepSaturation, StepColor, StepColorTemperature) and
   * a move with an end (MoveSaturation, MoveColorTemperature) on its own,
   * without one of those: the colour changed in the Home app, and the plugin,
   * and so the light itself, was never told. Each of these commands works out
   * to one target, so the first handler of `handlers` the plugin has is called
   * with it, as the level commands do with the move-to-level handler (see
   * LevelControlBehavior). With none of them, matter.js carries on alone.
   *
   * MoveHue and MoveColor have no handler to go to: a hue that is moved goes
   * round and round with no end, and x and y each move at a rate of their own.
   */
  private async runTargetHandler(handlers: TargetHandler[]): Promise<void> {
    if (this.internalStep) {
      return
    }
    const registry = registryOf(this.endpoint)
    const endpointId = this.endpoint.id
    for (const [handlerName, request] of handlers) {
      if (registry.getHandler(endpointId, 'colorControl', handlerName)) {
        await registry.executeHandler(endpointId, 'colorControl', handlerName, request())
        await lockStateForWrite(this)
        return
      }
    }
  }

  /** Copy the named colour values, as matter.js stored them, to the cache. */
  private syncColorToCache(names: (keyof ColorValues)[]): void {
    const values = this.state as ColorValues
    const stateUpdate: ColorValues = {}
    for (const name of names) {
      if (values[name] !== undefined) {
        stateUpdate[name] = values[name]
      }
    }
    registryOf(this.endpoint).syncStateToCache(this.endpoint.id, 'colorControl', stateUpdate)
  }

  /**
   * Called for the StepHue and EnhancedStepHue commands: the hue goes up or
   * down by the step size, and round past the end of its range.
   */
  override async stepHueLogic(stepMode: ColorControl.StepMode, stepSize: number, transitionTime: Duration, isEnhancedHue = false): Promise<void> {
    const values = this.state as ColorValues
    const name = isEnhancedHue
      ? 'enhancedCurrentHue'
      : 'currentHue'
    const current = values[name]
    if (current !== undefined) {
      const up = stepMode === ColorControl.StepMode.Up
      const span = (isEnhancedHue ? MAX_ENHANCED_HUE : MAX_HUE) + 1
      const targetHue = (((current + (up
        ? stepSize
        : -stepSize)) % span) + span) % span
      const handlers: TargetHandler[] = [
        [
          'moveToHueLogic',
          () => ({
            targetHue,
            direction: up
              ? ColorControl.Direction.Up
              : ColorControl.Direction.Down,
            transitionTime: tenthsOfSecond(transitionTime),
            isEnhancedHue,
          }),
        ],
      ]
      // The handler for hue and saturation together takes the normal hue only
      if (!isEnhancedHue && values.currentSaturation !== undefined) {
        handlers.push([
          'moveToHueAndSaturationLogic',
          () => ({
            hue: targetHue,
            saturation: values.currentSaturation,
            transitionTime: tenthsOfSecond(transitionTime),
          }),
        ])
      }
      await this.runTargetHandler(handlers)
    }

    // Only reached if handler succeeded - update Matter state
    await super.stepHueLogic(stepMode, stepSize, transitionTime, isEnhancedHue)
    this.syncColorToCache([name])
  }

  /**
   * Called for the StepSaturation command: the saturation goes up or down by
   * the step size, and stops at the end of its range.
   */
  override async stepSaturationLogic(stepMode: ColorControl.StepMode, stepSize: number, transitionTime: Duration): Promise<void> {
    const values = this.state as ColorValues
    if (values.currentSaturation !== undefined) {
      const direction = stepMode === ColorControl.StepMode.Up
        ? 1
        : -1
      await this.runSaturationTargetHandler(
        within(values.currentSaturation + stepSize * direction, 0, MAX_SATURATION),
        tenthsOfSecond(transitionTime),
      )
    }

    // Only reached if handler succeeded - update Matter state
    await super.stepSaturationLogic(stepMode, stepSize, transitionTime)
    this.syncColorToCache(['currentSaturation'])
  }

  /**
   * Called for the MoveSaturation command: the saturation moves at a rate to
   * the end of its range (a stop of the move goes to stopHueAndSaturationMovement).
   */
  override async moveSaturationLogic(moveMode: ColorControl.MoveMode, rate: number): Promise<void> {
    const values = this.state as ColorValues
    if (values.currentSaturation !== undefined) {
      const targetSaturation = moveMode === ColorControl.MoveMode.Up
        ? MAX_SATURATION
        : 0
      await this.runSaturationTargetHandler(
        targetSaturation,
        tenthsOfSecondAtRate(targetSaturation - values.currentSaturation, rate),
      )
    }

    // Only reached if handler succeeded - update Matter state
    await super.moveSaturationLogic(moveMode, rate)
    this.syncColorToCache(['currentSaturation'])
  }

  /** Tell the plugin the saturation a step or move ends at: its saturation handler, or else the one for hue and saturation together. */
  private async runSaturationTargetHandler(targetSaturation: number, transitionTime: number): Promise<void> {
    const values = this.state as ColorValues
    const handlers: TargetHandler[] = [
      [
        'moveToSaturationLogic',
        () => ({ targetSaturation, transitionTime }),
      ],
    ]
    if (values.currentHue !== undefined) {
      handlers.push([
        'moveToHueAndSaturationLogic',
        () => ({ hue: values.currentHue, saturation: targetSaturation, transitionTime }),
      ])
    }
    await this.runTargetHandler(handlers)
  }

  /**
   * Called for the StepColor command: x and y each change by a step, and stop
   * at the end of their range. A step of 0 leaves that one where it is.
   */
  override async stepColorLogic(stepX: number, stepY: number, transitionTime: Duration): Promise<void> {
    const values = this.state as ColorValues
    if (values.currentX !== undefined && values.currentY !== undefined) {
      const targetX = within(values.currentX + stepX, 0, MAX_XY)
      const targetY = within(values.currentY + stepY, 0, MAX_XY)
      await this.runTargetHandler([
        [
          'moveToColorLogic',
          () => ({
            targetX,
            targetY,
            transitionTime: tenthsOfSecond(transitionTime),
          }),
        ],
      ])
    }

    // Only reached if handler succeeded - update Matter state
    await super.stepColorLogic(stepX, stepY, transitionTime)
    this.syncColorToCache(['currentX', 'currentY'])
  }

  /**
   * Called for the StepColorTemperature command: the color temperature goes up
   * or down by the step size, and stops at the limits of the command.
   */
  override async stepColorTemperatureLogic(stepMode: ColorControl.StepMode, stepSize: number, transitionTime: Duration, colorTemperatureMinimumMireds: number, colorTemperatureMaximumMireds: number): Promise<void> {
    const values = this.state as ColorValues
    if (values.colorTemperatureMireds !== undefined) {
      const direction = stepMode === ColorControl.StepMode.Up
        ? 1
        : -1
      const colorTemperatureMireds = within(values.colorTemperatureMireds + stepSize * direction, colorTemperatureMinimumMireds, colorTemperatureMaximumMireds)
      await this.runTargetHandler([
        [
          'moveToColorTemperatureLogic',
          () => ({
            colorTemperatureMireds,
            transitionTime: tenthsOfSecond(transitionTime),
          }),
        ],
      ])
    }

    // Only reached if handler succeeded - update Matter state
    await super.stepColorTemperatureLogic(stepMode, stepSize, transitionTime, colorTemperatureMinimumMireds, colorTemperatureMaximumMireds)
    this.syncColorToCache(['colorTemperatureMireds'])
  }

  /**
   * Called for the MoveColorTemperature command: the color temperature moves
   * at a rate to a limit of the command (a stop of the move goes to
   * stopColorTemperatureMovement).
   */
  override async moveColorTemperatureLogic(moveMode: ColorControl.MoveMode, rate: number, colorTemperatureMinimumMireds: number, colorTemperatureMaximumMireds: number): Promise<void> {
    const values = this.state as ColorValues
    if (values.colorTemperatureMireds !== undefined) {
      const colorTemperatureMireds = moveMode === ColorControl.MoveMode.Up
        ? colorTemperatureMaximumMireds
        : colorTemperatureMinimumMireds
      const transitionTime = tenthsOfSecondAtRate(colorTemperatureMireds - values.colorTemperatureMireds, rate)
      await this.runTargetHandler([
        [
          'moveToColorTemperatureLogic',
          () => ({ colorTemperatureMireds, transitionTime }),
        ],
      ])
    }

    // Only reached if handler succeeded - update Matter state
    await super.moveColorTemperatureLogic(moveMode, rate, colorTemperatureMinimumMireds, colorTemperatureMaximumMireds)
    this.syncColorToCache(['colorTemperatureMireds'])
  }

  /**
   * Called when a MoveHue, MoveSaturation or EnhancedMoveHue command stops the
   * movement. matter.js also calls it as a step of stopAllColorMovement, which
   * has told the plugin already.
   */
  override async stopHueAndSaturationMovement(): Promise<void> {
    await this.runOptionalHandler(registryOf(this.endpoint), this.endpoint.id, 'stopAllColorMovement')

    await super.stopHueAndSaturationMovement()
  }

  /**
   * Called when a MoveColorTemperature command stops the movement.
   */
  override async stopColorTemperatureMovement(): Promise<void> {
    await this.runOptionalHandler(registryOf(this.endpoint), this.endpoint.id, 'stopAllColorMovement')

    await super.stopColorTemperatureMovement()
  }

  /**
   * Called when color temperature is changed
   * @param colorTemperatureMireds - Target color temperature in mireds (micro reciprocal degrees)
   * @param transitionTime - Transition time (0 = as fast as possible); the plugin handler gets it in tenths of a second
   */
  override async moveToColorTemperatureLogic(colorTemperatureMireds: number, transitionTime: Duration): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, if the plugin registered one
    await this.runOptionalHandler(
      registry,
      endpointId,
      'moveToColorTemperatureLogic',
      {
        colorTemperatureMireds,
        transitionTime: tenthsOfSecond(transitionTime),
      },
    )

    // Only reached if handler succeeded - update Matter state
    await super.moveToColorTemperatureLogic(colorTemperatureMireds, transitionTime)

    // Sync color temperature to cache
    // Note: We extract the specific numeric value from the complex Matter.js state type
    const currentState = this.state as ColorTemperatureState
    if (currentState.colorTemperatureMireds !== undefined) {
      registry.syncStateToCache(endpointId, 'colorControl', {
        colorTemperatureMireds: currentState.colorTemperatureMireds,
      })
    }
  }

  /**
   * Called when hue and saturation are changed together
   * @param hue - Target hue value (0-254 for normal hue, 0-65535 for enhanced hue)
   * @param saturation - Target saturation value (0-254)
   * @param transitionTime - Transition time (0 = as fast as possible); the plugin handler gets it in tenths of a second
   */
  override async moveToHueAndSaturationLogic(hue: number, saturation: number, transitionTime: Duration): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, if the plugin registered one
    await this.runOptionalHandler(
      registry,
      endpointId,
      'moveToHueAndSaturationLogic',
      {
        hue,
        saturation,
        transitionTime: tenthsOfSecond(transitionTime),
      },
    )

    // Only reached if handler succeeded - update Matter state. matter.js does this
    // through moveToHueLogic and moveToSaturationLogic. A plugin with a handler for
    // the combined command has been told already, so those two stay quiet. A plugin
    // with only the two single handlers still gets them.
    const applyState = () => super.moveToHueAndSaturationLogic(hue, saturation, transitionTime)
    if (registry.getHandler(endpointId, 'colorControl', 'moveToHueAndSaturationLogic')) {
      await this.asInternalStep(applyState)
    } else {
      await applyState()
    }

    // Sync hue and saturation to cache
    const currentState = this.state as HueSaturationState
    const stateUpdate: Partial<HueSaturationState> = {}
    if (currentState.currentHue !== undefined) {
      stateUpdate.currentHue = currentState.currentHue
    }
    if (currentState.currentSaturation !== undefined) {
      stateUpdate.currentSaturation = currentState.currentSaturation
    }
    registry.syncStateToCache(endpointId, 'colorControl', stateUpdate)
  }

  /**
   * Called when XY color coordinates are changed
   * @param targetX - Target X value (0-65535 representing 0.0-1.0 in CIE color space)
   * @param targetY - Target Y value (0-65535 representing 0.0-1.0 in CIE color space)
   * @param transitionTime - Transition time (0 = as fast as possible); the plugin handler gets it in tenths of a second
   */
  override async moveToColorLogic(targetX: number, targetY: number, transitionTime: Duration): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, if the plugin registered one
    await this.runOptionalHandler(
      registry,
      endpointId,
      'moveToColorLogic',
      {
        targetX,
        targetY,
        transitionTime: tenthsOfSecond(transitionTime),
      },
    )

    // Only reached if handler succeeded - update Matter state
    await super.moveToColorLogic(targetX, targetY, transitionTime)

    // Sync XY color to cache
    const currentState = this.state as XYColorState
    const stateUpdate: Partial<XYColorState> = {}
    if (currentState.currentX !== undefined) {
      stateUpdate.currentX = currentState.currentX
    }
    if (currentState.currentY !== undefined) {
      stateUpdate.currentY = currentState.currentY
    }
    registry.syncStateToCache(endpointId, 'colorControl', stateUpdate)
  }

  /**
   * Called when hue is changed individually
   * @param targetHue - Target hue value
   * @param direction - Direction to move (shortest, longest, up, down)
   * @param transitionTime - Transition time; the plugin handler gets it in tenths of a second
   * @param isEnhancedHue - Whether this is enhanced hue (16-bit) or normal hue (8-bit)
   */
  override async moveToHueLogic(targetHue: number, direction: ColorControl.Direction, transitionTime: Duration, isEnhancedHue = false): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, if the plugin registered one
    await this.runOptionalHandler(
      registry,
      endpointId,
      'moveToHueLogic',
      {
        targetHue,
        direction,
        transitionTime: tenthsOfSecond(transitionTime),
        isEnhancedHue,
      },
    )

    // Only reached if handler succeeded - update Matter state
    await super.moveToHueLogic(targetHue, direction, transitionTime, isEnhancedHue)

    // Sync hue to cache
    const currentState = this.state as HueState
    const stateUpdate: Partial<HueState> = {}
    if (isEnhancedHue && currentState.enhancedCurrentHue !== undefined) {
      stateUpdate.enhancedCurrentHue = currentState.enhancedCurrentHue
    } else if (currentState.currentHue !== undefined) {
      stateUpdate.currentHue = currentState.currentHue
    }
    registry.syncStateToCache(endpointId, 'colorControl', stateUpdate)
  }

  /**
   * Called when saturation is changed individually
   * @param targetSaturation - Target saturation value (0-254)
   * @param transitionTime - Transition time; the plugin handler gets it in tenths of a second
   */
  override async moveToSaturationLogic(targetSaturation: number, transitionTime: Duration): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, if the plugin registered one
    await this.runOptionalHandler(
      registry,
      endpointId,
      'moveToSaturationLogic',
      {
        targetSaturation,
        transitionTime: tenthsOfSecond(transitionTime),
      },
    )

    // Only reached if handler succeeded - update Matter state
    await super.moveToSaturationLogic(targetSaturation, transitionTime)

    // Sync saturation to cache
    const currentState = this.state as SaturationState
    if (currentState.currentSaturation !== undefined) {
      registry.syncStateToCache(endpointId, 'colorControl', {
        currentSaturation: currentState.currentSaturation,
      })
    }
  }

  /**
   * Called when all color movement should be stopped
   */
  override async stopAllColorMovement(): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, if the plugin registered one
    await this.runOptionalHandler(
      registry,
      endpointId,
      'stopAllColorMovement',
    )

    // Only reached if handler succeeded - update Matter state. matter.js stops
    // the hue and saturation through stopHueAndSaturationMovement, which must
    // not call the plugin's stop handler a second time.
    await this.asInternalStep(() => super.stopAllColorMovement())
  }

  /**
   * Called for the StopMoveStep command. matter.js does not route that command
   * through stopAllColorMovement, so the plugin's stop handler is called here.
   */
  override async stopMoveStepLogic(): Promise<void> {
    await this.runOptionalHandler(registryOf(this.endpoint), this.endpoint.id, 'stopAllColorMovement')

    await super.stopMoveStepLogic()
  }

  /**
   * Called when a command needs another color mode (for example a hue command
   * while the light is in color temperature mode). matter.js stops any running
   * color movement first. That stop is a step of the new command, which the
   * plugin hears about next, so the plugin's stop handler is not called for it.
   */
  override async switchColorMode(oldMode: ColorControl.ColorMode, newMode: ColorControl.ColorMode): Promise<void> {
    await this.asInternalStep(() => super.switchColorMode(oldMode, newMode))
  }
}
