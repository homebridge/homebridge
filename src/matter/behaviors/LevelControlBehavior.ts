/**
 * LevelControl Cluster Behavior
 *
 * Handles brightness/level control for dimmable lights
 */

import { LevelControlServer } from '@matter/main/behaviors/level-control'
import { OnOffServer } from '@matter/main/behaviors/on-off'
import { LevelControl } from '@matter/main/clusters/level-control'

import { registryOf } from './EndpointContext.js'
import { pluginHandledOnOff } from './OnOffBehavior.js'
import { lockStateForWrite } from './stateLock.js'

export class HomebridgeLevelControlServer extends LevelControlServer {
  override async initialize(): Promise<void> {
    await super.initialize()

    // Report every change of the level, not only the level a command asked
    // for. matter.js keeps the level within the minimum and maximum, ignores
    // some commands while the light is off, and moves to the "on level" when
    // the light turns on - so the level it stored is the one to report.
    this.reactTo(this.events.currentLevel$Changed, this.syncLevelToCache)
  }

  /** Mirror the level matter.js stored into the accessory cache, whatever changed it. */
  private syncLevelToCache(currentLevel: number | null): void {
    registryOf(this.endpoint).syncStateToCache(this.endpoint.id, 'levelControl', { currentLevel })
  }

  /**
   * Whether matter.js is going to ignore this command: Matter says a level
   * command without on/off does nothing while the device is off, unless the
   * ExecuteIfOff option is set (in the request, or else in the options
   * attribute). The plugin is not told about a command that changes nothing.
   *
   * This holds whenever the endpoint has an On/Off cluster, also when its
   * Level Control has no OnOff feature (a speaker, whose On/Off is its mute,
   * or a pump), as matter.js does since 0.18.2.
   */
  private ignoredWhileOff(request: { optionsMask: LevelControl.Options, optionsOverride: LevelControl.Options }): boolean {
    const executeIfOff = request.optionsMask.executeIfOff
      ? request.optionsOverride.executeIfOff
      : this.state.options?.executeIfOff
    if (executeIfOff || !this.agent.has(OnOffServer)) {
      return false
    }
    return !this.agent.get(OnOffServer).state.onOff
  }

  /**
   * Whether the level is known. matter.js refuses a Move or a Step while it is
   * null (there is no level to move from), so the plugin is not told about
   * those either.
   */
  private levelKnown(): boolean {
    return this.state.currentLevel !== null
  }

  /**
   * Run the plugin's handler for a level command.
   *
   * Every level handler is optional, and plugins rarely register them all: the
   * docs and examples only show moveToLevelWithOnOff. So a command with no
   * handler of its own name is not failed. The first registered name in
   * `handlerNames` is called with the request (a command and its "with on/off"
   * twin take the same request). When none of those is registered and the
   * command works out to one target level (step, move, and a stop of a move
   * matter.js runs over time), the plugin's
   * move-to-level handler is called with that level, so the level never
   * changes without the plugin being told. With no handler at all, matter.js
   * carries on alone.
   *
   * Returns the name of the handler that was called, if any.
   */
  private async runHandler(handlerNames: string[], request: unknown, target?: { handlerNames: string[], request: () => LevelControl.MoveToLevelRequest | undefined }): Promise<string | undefined> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)
    const registered = (names: string[]) => names.find(name => registry.getHandler(endpointId, 'levelControl', name))

    const handlerName = registered(handlerNames)
    if (handlerName) {
      await registry.executeHandler(endpointId, 'levelControl', handlerName, request)
      await lockStateForWrite(this)
      return handlerName
    }

    const targetHandlerName = target && registered(target.handlerNames)
    const targetRequest = targetHandlerName
      ? target.request()
      : undefined
    if (targetHandlerName && targetRequest) {
      await registry.executeHandler(endpointId, 'levelControl', targetHandlerName, targetRequest)
      await lockStateForWrite(this)
      return targetHandlerName
    }
    return undefined
  }

  /**
   * Run the plugin's handler for a "with on/off" level command. When the
   * handler that ran is a "with on/off" handler, the plugin switched the device
   * on or off itself, so the on or off matter.js runs for the command does not
   * call the plugin's on/off handlers again.
   *
   * Before matter.js 0.18.2 those handlers were never called for a level
   * command, so a plugin wrote its "with on/off" handler to switch the device
   * too. An on handler that restores the last level then put back the old
   * level straight after the new one was set.
   */
  private async runWithOnOffHandler(...args: Parameters<HomebridgeLevelControlServer['runHandler']>): Promise<void> {
    const handlerName = await this.runHandler(...args)
    if (handlerName?.endsWith('WithOnOff')) {
      pluginHandledOnOff(this.context)
    }
  }

  /**
   * The move-to-level request a step command works out to: the current level
   * moved by the step size, kept within the minimum and maximum level.
   */
  private stepTarget(request: LevelControl.StepRequest): LevelControl.MoveToLevelRequest {
    const direction = request.stepMode === LevelControl.StepMode.Up
      ? 1
      : -1
    return {
      level: Math.min(this.maxLevel, Math.max(this.minLevel, this.currentLevel + request.stepSize * direction)),
      transitionTime: request.transitionTime,
      optionsMask: request.optionsMask,
      optionsOverride: request.optionsOverride,
    }
  }

  /**
   * The move-to-level request a move command works out to: the maximum level
   * when moving up, the minimum level when moving down.
   */
  private moveTarget(request: LevelControl.MoveRequest): LevelControl.MoveToLevelRequest {
    return {
      level: request.moveMode === LevelControl.MoveMode.Up
        ? this.maxLevel
        : this.minLevel,
      transitionTime: null,
      optionsMask: request.optionsMask,
      optionsOverride: request.optionsOverride,
    }
  }

  /**
   * The move-to-level request a stop works out to: the level the light is at
   * now. A plugin with only a move-to-level handler was sent to the end of a
   * move (the maximum level), and never heard where the move stopped.
   *
   * Only when matter.js runs the move over time (the plugin turned on
   * `managedTransitionTimeHandling`). Otherwise matter.js jumps to the end of
   * the move at once, and the plugin already has that level.
   */
  private stopTarget(request: LevelControl.StopRequest): LevelControl.MoveToLevelRequest | undefined {
    if (!this.state.managedTransitionTimeHandling) {
      return undefined
    }
    return {
      level: this.currentLevel,
      transitionTime: 0,
      optionsMask: request.optionsMask,
      optionsOverride: request.optionsOverride,
    }
  }

  /**
   * Handle moveToLevel command
   */
  override async moveToLevel(request: LevelControl.MoveToLevelRequest): Promise<void> {
    // Execute user handler, falling back to the handler of the twin command
    if (!this.ignoredWhileOff(request)) {
      await this.runHandler(['moveToLevel', 'moveToLevelWithOnOff'], request)
    }

    // Only reached if handler succeeded - update Matter state. The cache
    // follows from syncLevelToCache, with the level matter.js stored.
    await super.moveToLevel(request)
  }

  /**
   * Handle move command
   */
  override async move(request: LevelControl.MoveRequest): Promise<void> {
    // Execute user handler, falling back to the handler of the twin command.
    // matter.js refuses a rate of 0, and a move while the level is unknown,
    // so the plugin is not told about those.
    if (request.rate !== 0 && this.levelKnown() && !this.ignoredWhileOff(request)) {
      await this.runHandler(['move', 'moveWithOnOff'], request, {
        handlerNames: ['moveToLevel', 'moveToLevelWithOnOff'],
        request: () => this.moveTarget(request),
      })
    }

    // Only reached if handler succeeded
    await super.move(request)
  }

  /**
   * Handle step command
   */
  override async step(request: LevelControl.StepRequest): Promise<void> {
    // Execute user handler, falling back to the handler of the twin command.
    // matter.js refuses a step size of 0, and a step while the level is
    // unknown, so the plugin is not told about those.
    if (request.stepSize !== 0 && this.levelKnown() && !this.ignoredWhileOff(request)) {
      await this.runHandler(['step', 'stepWithOnOff'], request, {
        handlerNames: ['moveToLevel', 'moveToLevelWithOnOff'],
        request: () => this.stepTarget(request),
      })
    }

    // Only reached if handler succeeded
    await super.step(request)
  }

  /**
   * Handle stop command
   */
  override async stop(request: LevelControl.StopRequest): Promise<void> {
    // Execute user handler, falling back to the handler of the twin command
    if (!this.ignoredWhileOff(request)) {
      await this.runHandler(['stop', 'stopWithOnOff'], request, {
        handlerNames: ['moveToLevel', 'moveToLevelWithOnOff'],
        request: () => this.stopTarget(request),
      })
    }

    // Only reached if handler succeeded
    await super.stop(request)
  }

  /**
   * Handle moveToLevelWithOnOff command
   */
  override async moveToLevelWithOnOff(request: LevelControl.MoveToLevelRequest): Promise<void> {
    // Execute user handler, falling back to the handler of the twin command
    await this.runWithOnOffHandler(['moveToLevelWithOnOff', 'moveToLevel'], request)

    // Only reached if handler succeeded - update Matter state.
    //
    // This also turns the OnOff cluster on or off where the device type
    // couples them: matter.js does that itself, from inside this command's
    // transaction, and its rule is `off` only when the target is minLevel
    // (deferred to commit) rather than anything at or below zero.
    //
    // ⚠️ Do NOT write the OnOff cluster here as well. `endpoint.set()` opens
    // a SECOND transaction, and the one running this command already holds
    // the lock on `onOff.state` - matter.js then throws
    // "Cannot lock <endpoint>.onOff.state synchronously" and the whole
    // command fails, after the plugin's handler has already run (#3993).
    // HomebridgeOnOffServer reports the coupled change to the cache instead.
    // The level cache follows from syncLevelToCache, with the level matter.js stored.
    await super.moveToLevelWithOnOff(request)
  }

  /**
   * Handle moveWithOnOff command
   */
  override async moveWithOnOff(request: LevelControl.MoveRequest): Promise<void> {
    // Execute user handler, falling back to the plain move handler.
    // matter.js refuses a rate of 0, and a move while the level is unknown,
    // so the plugin is not told about those.
    if (request.rate !== 0 && this.levelKnown()) {
      await this.runWithOnOffHandler(['moveWithOnOff', 'move'], request, {
        handlerNames: ['moveToLevelWithOnOff', 'moveToLevel'],
        request: () => this.moveTarget(request),
      })
    }

    // Only reached if handler succeeded
    await super.moveWithOnOff(request)
  }

  /**
   * Handle stepWithOnOff command
   */
  override async stepWithOnOff(request: LevelControl.StepRequest): Promise<void> {
    // Execute user handler, falling back to the plain step handler. matter.js
    // refuses a step size of 0, and a step while the level is unknown, so the
    // plugin is not told about those.
    if (request.stepSize !== 0 && this.levelKnown()) {
      await this.runWithOnOffHandler(['stepWithOnOff', 'step'], request, {
        handlerNames: ['moveToLevelWithOnOff', 'moveToLevel'],
        request: () => this.stepTarget(request),
      })
    }

    // Only reached if handler succeeded
    await super.stepWithOnOff(request)
  }

  /**
   * Handle stopWithOnOff command
   */
  override async stopWithOnOff(request: LevelControl.StopRequest): Promise<void> {
    // Execute user handler, falling back to the plain stop handler
    await this.runWithOnOffHandler(['stopWithOnOff', 'stop'], request, {
      handlerNames: ['moveToLevelWithOnOff', 'moveToLevel'],
      request: () => this.stopTarget(request),
    })

    // Only reached if handler succeeded
    await super.stopWithOnOff(request)
  }
}
