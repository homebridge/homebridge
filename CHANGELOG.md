# Change Log

All notable changes to `homebridge` will be documented in this file. This project tries to adhere to [Semantic Versioning](http://semver.org/).

## v2.6.1 (Pending Release)

### Changes

- ci: stop the dependency bot updating matter.js
- fix: read a child bridge port written as text as a number, and ignore one that is not 1 to 65535 (#4091) (@iskhakovzak)
- fix(matter): save a vacuum to the cache after a room choice, and an energy device after a command
- fix(matter): save the state of an accessory's parts after a restart
- fix(matter): restore external outlets, sensors, switches and media players after a restart
- feat(api): add getMatterServerState, so a plugin can see if the Matter server is ready or failed
- feat(matter): check that a child bridge's matter port is free before its plugin starts
- fix(matter): keep homebridge running when a plugin does not handle a refused registration
- fix(matter): show a cluster a plugin adds to a restored accessory at the first start
- feat(matter): tell a plugin which accessories of a registration were not registered, and why
- fix(matter): stop the endless handler calls when a fan or thermostat change fails while a second one waits
- test: cover the config file, plugin block and child bridge error paths of the server
- ci: do not publish a beta or latest release when lint failed and the tests were skipped
- ci: take the npm version script at a fixed commit in the publish job
- fix: keep homebridge running when a plugin throws as it starts, and keep the cached accessories of a plugin that failed
- fix(matter): keep saving the accessory cache when a plugin puts a value that can not be written in a context that was saved before
- fix(matter): register an accessory that names a cluster with no handlers, and take its endpoint off the bridge when a registration fails late
- fix(matter): fail a command whose plugin handler does not finish within 30 seconds, so the accessory is not blocked for good
- fix(matter): tell a plugin's colour handlers where a step or move command ends
- fix(matter): do not take the storage lock from a running homebridge after the clock was set forward
- perf: do not load the matter server when a plugin imports a value from homebridge
- ci: give the release jobs read-only access to the repository, and take the actions of the publish job at a fixed commit
- test: do not fail the real node tests on a slow machine, and cover the teardown, forced exit and failed start of the cli
- fix: keep an accessory in homekit when a plugin gives a new object for it in updatePlatformAccessories
- fix: say in the log when insecure mode is on, and say in the help what it allows
- fix: keep the main bridge running when a child bridge or the parent process sends a message that is not as expected
- fix: let only the user that runs homebridge read the accessory cache files and the matter storage folder
- fix(matter): do not write the pairing codes of an external accessory in the log at every start
- fix(matter): refuse a command from the ui whose value is not a number in the range matter allows, before it reaches the plugin
- fix: do not tell people to paste their config.json into a website, and say so when the file can not be read
- fix: do not say that homebridge got a sigterm after a fatal error, and end with exit code 1 when the shutdown after it takes too long
- fix(matter): tell the ui the matter port of the main bridge when it is not set in the config
- fix: run the same platform on the main bridge and on a child bridge whichever comes first in the config
- perf: do not write the accessory cache again when a plugin saves with nothing new, and turn each accessory into json once per save
- perf(matter): do not tell paired controllers that the bridge changed when the cached accessories come back at a restart
- fix: do not wait for good at start for an npm that does not answer
- perf(matter): write the cache and tell the ui once, not twice, for an on, off or toggle command
- fix: wait before a child bridge that a signal keeps ending is started again
- ci: say in each workflow what access its token has, so none gets the default of the repository
- fix: restart a child bridge that crashes after it was started by hand, when it had been stopped for crashing too often
- fix: do not keep an external accessory as published when its publish failed, so it can be published again
- fix(matter): keep a damaged accessory cache file under another name, and do not delete it
- fix(matter): do not fail a command when the state it changed holds a number that json can not hold, while the ui is watching
- fix(matter): send state changes of the main bridge to the ui when it asked for them while homebridge was starting
- fix: start homebridge when one of the folders it searches for plugins can not be read
- fix: do not mark a child bridge as down when a message to it could not be sent
- test: fail the coverage run below a minimum level, give the server tests a folder of their own, and do not rely on a wait that was too short or on a port no other test takes
- feat: export the types of the HAP-NodeJS lock, doorbell and error status helpers
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.5.0-beta`

### Matter Dependencies

- `@matter/main` @ `v0.18.3-alpha`
- `@matter/nodejs` @ `v0.18.3-alpha`

## v2.6.0 (2026-12-20)

### ⚠️ Upgrade notes

- **For users**: Homebridge now uses HAP-NodeJS 2.4.0. Cameras have a new, modern form for iOS 27, with tiered live views at home, views from away over WebRTC, and recordings which the camera uploads itself. A plugin needs an update to offer it. A camera set up as before keeps working.
- **For users**: Homebridge needs Node.js 22.20 or later, 24 or 26. Node.js 22.12 to 22.19 are no longer supported.
- **For users**: every bridge, and every accessory published on its own, raises its configuration number once at its first start on 2.6.0. The Home app reads the accessory again. Pairings, rooms and names stay.
- **For users**: a member of the home who is not an admin can no longer change a camera's Record Audio setting or its status light, or write Manually Disabled, Firmware Update Enabled or Proximity Control Enabled.
- **For users**: the log can show warnings which were silent before, about how a plugin declared a characteristic. Each names the characteristic and the line of the plugin's code. Report it to the plugin's author.
- **For developers**: some HAP-NodeJS types changed, and a TypeScript plugin may need small changes before it builds again. See its [upgrade notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v2.4.0) and [Upgrading camera plugins](https://github.com/homebridge/HAP-NodeJS/blob/v2.4.0/guides/UpgradingCameraPlugins.md).
- **For developers**: Homebridge now uses matter.js 0.18.2, which changes three things for plugins with Matter accessories:
  - When an identify is stopped early, your `identify` handler is called again with an `identifyTime` of `0`. Stop any flashing or sound, and do not start it again.
  - If you only have a `moveToLevel` handler, a level change that also turns the accessory on or off now calls your `on` or `off` handler afterwards. To do both in one handler, add `moveToLevelWithOnOff`. See [DimmableLight](https://developers.homebridge.io/#/matter-device-type/DimmableLight).
  - Registering an accessory with a `currentLevel` outside its range no longer fails. Matter uses the nearest allowed level, and Homebridge logs a warning. See [value ranges](https://developers.homebridge.io/#/api/matter-state#value-ranges).

### Changes

- ci: let the dependency bot update matter.js to its nightly builds too
- docs: fix the api comments on changing a matter accessory and api.version's date
- fix(matter): log why the bridge refuses an accessory, such as a duplicate uuid
- ci: replace the wiki discord notification action, which crashed on an edit summary
- fix(matter): tell a plugin only about the level commands matter.js carries out
- fix(matter): tell a plugin to stop identifying when an effect ends it early
- fix(matter): warn when a plugin registers a level outside the accessory's range
- fix(matter): do not call on/off handlers after a plugin's own with-on/off level handler
- feat(api): add replaceController to PlatformAccessory, to give a running camera new options without a restart (#4081) (@hjdhjd)
- docs: add QNAP to the readme's install list (#4082) (@tasict)
- chore: raise the minimum Node.js 22 version to 22.20.0, which hap-nodejs 2.4.0 needs
- fix(matter): cap the name a bridge announces at the 32 bytes the DN key allows (#4085) (@tasict)
- ci: show the published version and its npm link in the release job's summary
- docs: fix the api comments' links to the hap-nodejs reference
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.4.0`

### Matter Dependencies

- `@matter/main` @ `v0.18.2`
- `@matter/nodejs` @ `v0.18.2`

## v2.5.1 (2026-11-29)

### Changes

- ci: refresh upstream Homebridge dependencies daily and on demand for alpha
- docs: bring the readme's install list in line with the wiki
- docs(matter): fix the concentration unit values in the example (4 = µg/m³, 0 = ppm)
- fix(matter): reject rvc clean mode changes while the robot is not idle, unless DirectModeChange
- fix(matter): check a requested mode exists before calling the plugin's changeToMode handler
- fix(matter): expose the optional readings a plugin declares, like an air quality sensor's pm2.5
- fix(matter): send the ui each main-bridge accessory's state, so its tiles can be controlled (#4014)
- fix(matter): send the level commands with on/off to the plugin's handlers (#4045) (@zerafachris)
- fix(matter): fall back to the plain level handlers for move, step and stop with on/off
- fix(matter): keep matter's session decrypt failures out of the normal log (#4026)
- fix: stop counting a child bridge restart asked for in the ui as a crash
- fix: tell a child bridge started again after a manual stop when homebridge shuts down
- fix: skip only the accessory with no name when a child bridge loads its accessories
- fix: keep a child bridge running when the bridge refuses one of its accessories
- fix(matter): keep the storage of matter servers that start together in their own folders
- fix(matter): stop reporting an unpaired bridge as paired once its accessory cache is saved
- fix(matter): keep calling the handlers of a cluster with no state after a restart
- fix(matter): report a matter server that fails to go online as a failed start
- fix(matter): make toggle work without a toggle handler and call the plugin only once
- fix(matter): run a level command with no handler of its own through one that can do it
- fix(matter): answer a robot vacuum's skip area command instead of always failing it
- fix(matter): check a robot vacuum's select areas request before calling the plugin
- fix(matter): stop calling a plugin's fan and thermostat handlers for the state it reports itself
- fix(matter): put the old value back when a fan or thermostat change handler fails
- fix(matter): start matter when bridge.bind holds an ip address or an unknown interface
- fix(matter): clear a storage lock left by a killed run whose process id is in use again (#4047)
- fix(matter): let a closure register without a descriptor tag by adding the garage door tag
- fix(matter): keep the saved state and apply a new name when a plugin registers a restored accessory
- fix(matter): keep the saved state and context when an accessory comes back with a new structure
- fix(matter): let a tilt-only window covering register and keep a type matter allows
- fix(matter): let a window covering that declares its position register without configStatus
- fix(matter): stop writing an internal window covering flag into the plugin's context
- fix(matter): stop each matter server adding its own shutdown signal listeners
- fix(matter): show the pairing codes in one banner only and keep the passcode files private
- refactor(matter): turn a plugin handler error into a matter failure in one place
- refactor(matter): drop the repeated error wrapping from the on/off, level and colour behaviors
- refactor(matter): drop the repeated error wrapping from the covering, closure, lock and valve code
- refactor(matter): drop the repeated error wrapping from the robot vacuum behaviors
- refactor(matter): drop the repeated error wrapping from the thermostat and identify behaviors
- refactor(matter): drop the repeated error wrapping from the water heater and energy behaviors
- refactor(matter): remove helpers, a behavior map and six no-op classes that nothing uses
- refactor(matter): look a device type's cluster up by name instead of searching by cluster number
- refactor(matter): drop the level control work-around that matter.js 0.18 no longer needs
- refactor(matter): read the paired controllers from matter.js alone, not from three places
- refactor(matter): read a cluster's state from its entries instead of probing key by key
- refactor(matter): take the pairing codes from matter.js instead of encoding them by hand
- fix(matter): save and report a pairing change once instead of twice for the first controller
- fix: let a plugin unregister an accessory that is not on the bridge without an error
- fix: keep one characteristic warning listener on an accessory that is registered again
- fix: start with a damaged accessory cache file, and keep the good backup when restoring from it
- fix: only save an accessory passed to updatePlatformAccessories when it is already in the cache
- fix: skip a plugin block whose _bridge has no valid username instead of crashing at start-up
- fix: load the other accessories of a static platform when the bridge refuses one of them
- fix: log a duplicate external accessory instead of ending homebridge with an unhandled error
- fix: call every shutdown listener and finish the teardown when one plugin's listener throws
- fix: load a commonjs plugin whose main has no file extension or names a folder
- fix: read nested conditions, fallback lists and sub-path maps in a plugin's exports field
- fix: start without the global npm folder when npm can not be run to find it
- fix: log what stopped homebridge when the thrown value is not an error object
- fix: end with exit code 1 after a fatal error so a supervisor restarts homebridge
- fix: refresh a child bridge's config on restart when its username is lower case in config.json
- fix: keep running when a message can not be sent because the parent process has gone
- fix: ignore an ipc message of null instead of throwing in the message listener
- fix: end a child bridge as soon as its teardown is done, and tear down when its parent has gone
- fix(matter): never hand the main bridge's matter port out to a child bridge or accessory as well
- fix(matter): only remove the vendor from a product label where it is a word of its own
- fix(matter): set unreadable stored data aside instead of deleting it, and never for a system error
- build: declare @matter/nodejs and import the other matter packages through @matter/main
- fix: start without matter, and with homekit, when matter.js can not be loaded
- feat: add the homebridge/matter entry for the matter values, and deprecate them on the main entry
- fix(matter): make a thermostat's raise or lower command work without a handler of its own
- fix(matter): call a color light's stop handler for a stop command, and one handler per command
- fix(matter): give a plugin the real reason and the cause when a registration or update fails
- fix(matter): remove the handlers and part mappings a failed registration left behind
- fix(matter): register the other accessories of a call when the bridge refuses one of them
- fix(matter): apply an update that comes straight after a new accessory is registered
- fix(matter): take only the name, device information and context from updatePlatformAccessories
- fix(matter): unregister an accessory by its uuid alone, and stop its own server when it has one
- fix(matter): give every handler the context the docs promise, with the accessory and the part
- fix: give a platform that only does matter its cached accessories back, and warn on a wrong name
- fix(matter): report a bridge whose matter server failed to start as failed, not as still starting
- fix(matter): resolve updateAccessoryState and updatePlatformAccessories when the update is done
- fix(matter): shorten a name or label by bytes, as matter allows, and never inside a character
- docs(matter): mark MatterAccessory.getState as deprecated, as it has never been called
- docs(matter): deprecate the ready event a plugin can not receive, and name only methods that exist
- fix(matter): make removeFabric remove the paired controller instead of always failing
- fix(matter): fail only the registration of a thermostat matter.js refuses, not all of homebridge
- fix(matter): let a command the plugin has no handler for change the state instead of failing
- fix(matter): let two commands sent together for one accessory both succeed
- fix(matter): keep the clean mode and service area of a robot vacuum that has no handlers
- fix(matter): answer a command for a window covering with no handlers instead of an internal error
- docs(matter): say how apple home presents the energy device types, from a user's test report
- fix(matter): keep a child bridge and its homekit side running when its matter server fails to start
- fix(matter): answer a ui control sent to one child bridge when that child cannot reply
- fix(matter): echo the request id on every accessory info reply, so the ui no longer drops it
- fix(matter): report a real main bridge failure for a ui control instead of accessory not found
- fix: check the _bridge block a child bridge reads from config.json when it restarts
- fix(matter): stop waiting to bring a child bridge online once it is torn down
- fix: drop the pairing details of an earlier child bridge process from its status
- fix(matter): send the ui the same accessory fields from a child bridge as from the main bridge
- fix(matter): send ui updates for an external accessory published after monitoring was switched on
- fix: do not load the plugin or start the bridge in a child process that was told to stop
- fix: restart a crashed child bridge at once when asked, instead of waiting out the back-off
- fix(matter): list only the child bridge the ui asks for, and skip one that is not running
- fix(matter): keep a child bridge running when a plugin handler rejects a ui control with no error
- fix: ignore a message from the parent process whose id is not a known request
- refactor: type the messages between a child bridge and the main process by their id
- docs: correct the comments on child bridge messages, and two typos in config errors
- refactor: drop a child bridge's pending restart timer when homebridge shuts down
- test: cover the child process message switch, and replace two tests that checked their own setup
- fix: keep an accessory the bridge refuses out of the cache, and log it instead of throwing
- fix: give an external accessory a random port when its port is in use, and name a taken bridge port
- fix: name the pin in the error for a pin that is not a text, and warn about one homekit can not use
- fix: log that the bridge was not published instead of failing start-up on its setup payload
- fix: read port numbers written as text as numbers, and ignore a port that is not 1 to 65535
- fix: wait for the hap accessories to leave the network on shutdown, and log an unpublish that fails
- fix: save the other cached accessories when one accessory has a context that can not be written
- fix: leave the accessory cache file alone when it could not be read, instead of overwriting it
- fix: write the accessory cache through a temporary file so a crash can not leave half a file
- fix: print the warnings of the bridge itself and of accessories whose plugin is not loaded
- fix: drop a cached accessory whose uuid is on the bridge already before the plugin is given it
- docs: say that the firmware revision of a cached accessory is reset to 0 on every start
- fix: type the identify listener of a platform accessory with the arguments it is called with
- perf: write the accessory cache at most once a second however often a plugin saves it
- fix: warn once when an accessory gets no port from a used-up pool, however often it asks
- fix: give a clear error or warning for a config.json with the wrong kind of value in it
- refactor: type caught errors as unknown and replace any, casts and ts-expect-error with real types
- refactor: remove unused storage and server methods and fix typos
- fix: name the accessory in a characteristic warning, and end the line with one full stop
- docs: stop marking the whole bridge hap option as deprecated when only its boolean form is
- test: start the server without loading local plugins or using the network, and check what it does
- test: run the bridge service tests on the real bridge, and cover external and old-style accessories
- test: cover storage, mac addresses, ports and the parts of a platform accessory that had no test
- fix(matter): refuse ev charger diagnostics on an enabled charger before calling the plugin
- fix(matter): wait for the open or close handler of a blind with no position on a percentage command
- fix(matter): skip the level handler for a command matter ignores, and cache the level it stored
- fix(matter): store the right position and the secure state when a closure with no handlers moves
- fix(matter): cache only the fan attribute a controller changed, as matter holds it
- fix(matter): cache the tilt position too after a blind with lift and tilt opens, closes or stops
- fix(matter): keep an energy device paused or adjusting when a controller cancels a forecast change
- fix(matter): give a lock or valve handler a request object when the command comes from the ui
- fix(matter): let the ui change only the hue of a light, and the mode of an energy device
- fix(matter): cache the discharging state of an ev charger and the reason of a power adjustment
- feat(matter): tell the plugin when a controller changes the unoccupied setpoint of a thermostat
- docs(matter): say which commands matter records as finished at once, so the plugin reports the rest
- fix(matter): match the cluster state types to matter.js 0.18 and add types for four more clusters
- feat(matter): let a handler answer a mode change, vacuum, media or key command with its own status
- refactor(matter): use real types in place of casts in the registry, thermostat and command mapper
- docs(matter): correct comments on color transition times, the door lock base and the vacuum state
- refactor(matter): drop an unused registry method and three copies of the optional handler helper
- test(matter): replace behavior tests that could not fail, cover the ui mapping of blinds and areas
- fix: let a plugin pass log.info, log.warn, log.error and the other log methods around as functions
- fix: stop node's memory leak warning when more than ten platforms listen for didFinishLaunching
- fix: find a plugin whose scope has a dot, and keep a dot in an accessory or platform name
- fix: do not start an accessory or platform of a plugin whose initializer failed
- fix: apply the plugins list of config.json when the plugin path points at a single plugin
- fix: stop with an error when -U or -P is given without a path instead of using the default
- docs: say when a hap enum imported from homebridge stays in a plugin at run time
- docs: say what a plugin built with isolatedModules can use in place of homebridge's const enums
- feat: export more hap-nodejs enums and types from homebridge, like MDNSAdvertiser and HAPConnection
- feat: let a typescript plugin call api.once, api.off and api.removeListener without a cast
- docs: correct the versionGreaterOrEqual example, say when it throws, and fix a link in the api docs
- docs: mark api.version as deprecated, as it has been 2.7 since v1.3.0 and says nothing new
- docs: bring CLAUDE.md and the copilot instructions in line with the code as it is now
- test: make the logger timestamp tests pass on any locale and able to fail
- test: make the storage path tests independent of each other and cover setting the path
- test: let the matter lazy loading check see imports over several lines and through other files
- test: cover the platform accessory calls of the api and let the getAccessoryState tests fail
- test: cover the engines and dependency checks of a plugin and what it registers
- test: cover plugin registration, lookup and loading from disk in the plugin manager
- test: cover every command line option and the node version warning of the cli
- test: cover the prefix, the format parameters and the output stream of each log level
- build: stop publishing the 83 declaration map files, which point at sources that are not published
- build: remove three unused dev dependencies (ts-node, @types/debug, @prettier/plugin-xml)
- build: compile to es2024, which node 22 runs in full, and drop tsconfig options that are defaults
- build: remove eslint settings that do nothing, and the global comment they forced on cli.ts
- ci: pin the wiki notification action to a commit and keep the npm publish token to the publish job
- fix: say what a plugin threw at load or start when it is not an Error, in place of undefined
- refactor: type the prefixed logger, the plugin module and the matter state event without any
- fix: leave the other accessories untouched when one in a register call is not a PlatformAccessory
- fix: keep a higher colour level of the terminal when colour is forced with -C
- fix: name a scoped plugin in full in its version and dependency warnings
- refactor: look up the plugin of an accessory and of a platform with one shared method
- docs: correct comments in the api, the package entry and the logger that said little or were wrong
- fix(matter): write the removal of the last accessory to the cache when the bridge stops
- fix(matter): save the other accessories to the cache when one has a value json can not hold
- fix(matter): keep the cache entry of an accessory that could not be rebuilt at start
- fix(matter): list external accessories in the ui when the main bridge is in externals-only mode
- fix(matter): stop reporting a port conflict with a child bridge whose matter is disabled
- fix(matter): log each child bridge config message once, and no warning for a port left out
- fix(matter): ignore a matterPorts range that is not two whole port numbers, with an error
- fix(matter): hand out an accessory with its public fields only, without the live endpoints
- fix(matter): wait for the bridge's lock when telling controllers the accessory list changed
- fix(matter): give the port-in-use help when matter.js reports that the port is taken
- fix(matter): stop setting a matter.js network variable that did nothing but log an error
- fix(matter): keep matter.js from reading its own config file, the command line and exit code
- fix(matter): send matter.js warnings and errors to stderr, as homebridge's own are
- fix(matter): report a matter server that matter.js shut down by itself, and stop calling it running
- fix(matter): do not bring a matter server online that was told to stop while it was starting
- fix(matter): make the enums of ten more clusters reachable through api.matter.types
- fix(matter): export the types of accessory parts, handler context and the newer clusters
- docs(matter): say in the plugin api docs where matter differs from hap and what really happens
- fix(matter): keep the pairing code when the credentials file is there but can not be read
- fix(matter): make the matter error handler safe for any thrown value and name the kind once
- fix(matter): colour matter.js info lines grey and show warnings from its commissioning code
- test(matter): keep the base manager tests out of the real storage folder and check what they claim
- fix(matter): still send the ui its accessory list when a cache entry has no device type
- fix(matter): send the ui the live state of an accessory when a value is held as a bigint
- fix(matter): warn once for a cluster name homebridge does not know, not at every update
- refactor(matter): log the set-up steps of each accessory at debug level and correct two messages
- docs(matter): correct comments that described how the matter code used to work
- refactor(matter): replace casts and any in the matter api and server with the real types
- refactor(matter): remove matter server methods and manager types that nothing uses
- fix(matter): give the port back when an external accessory's server refuses its config
- test(matter): cover a state update for an unknown accessory, an unknown part and a refused value
- fix(matter): register a window covering that can only open and close
- fix(matter): let a typescript handler return its own answer to a command
- fix(matter): give a command sent from the ui a request object when it has request fields
- fix(matter): answer not mine before mapping a ui command on a bridge without the accessory
- fix(matter): let the ui send media playback, key press and identify commands
- fix(matter): export the newer state types, the answering handler types and two cluster names
- fix(matter): warn at registration for an attribute name the cluster does not have
- fix: say in plain words when the port set for a child bridge is in use by another program
- fix: let a child bridge wait for the hap goodbye and the matter servers when it shuts down
- fix(matter): send the ui updates for a main bridge external accessory published while it watches
- fix(matter): tell a plugin the matter server has stopped, not that it is still starting
- fix(matter): forget the routing entry of an external accessory when a plugin unregisters it
- refactor(matter): run a ui command through the matter.js command lookup of the endpoint
- refactor(matter): let matter.js drop the log lines of its quiet facilities by facility level
- fix(matter): tell a plugin about an identify effect through a new triggerEffect handler
- refactor(matter): leave the saved subscriptions of a removed fabric to matter.js
- fix(matter): keep every feature a plugin composed on a thermostat that has handlers
- refactor(matter): find the handler registry of an endpoint in one shared helper
- fix(matter): erase what matter.js stored for an accessory when a plugin unregisters it
- fix(matter): refuse a vacuum pause, resume or go home in a state matter does not allow it in
- chore: use an https repository url, drop the stale maintainers field and correct the labeler job
- fix: warn at start-up when a bridge uses the well-known default pin 031-45-154
- chore: add the homepage url to package.json
- fix(matter): warn when a plugin declares a cluster its device type does not carry
- test(matter): keep the measurements spec's matter.js storage out of the home directory
- refactor(matter): type what a matter server lists for the ui in place of any
- fix(matter): keep every cached accessory when homebridge stops while the cache is being restored
- fix(matter): stop a command hanging when its handler awaits an update of the same cluster
- fix: stop with an error when -U or -P is followed by another option in place of a path
- fix: publish an external accessory once when a plugin publishes it twice at the same time
- fix(matter): turn a bigint inside a struct into a number too, so the ui gets the state
- fix(matter): report a child bridge whose matter port is taken as a failed start
- fix: say what is wrong with a child bridge's matter settings read again at a restart
- fix: check the pin of a child bridge's settings read again at a restart
- fix: say the default pin is only a risk while a bridge is not paired
- fix: count a child bridge crash as one after a restart that a stop cut short
- fix(matter): write the pairing files one save at a time, so two saves at once both work
- docs(matter): list the two unoccupied setpoint change handlers with the other five
- fix(matter): make each attribute of the four new cluster state types optional, like the others
- fix(matter): read only a matter answer from what a handler returns, not an http response
- fix(matter): tell the ui when matter refuses a command it sent, in place of success
- fix(matter): stop a slow child bridge handler showing as accessory not found in the ui
- fix: show what a thrown plain object holds in the log, in place of [object Object]
- fix: start with the default bridge again for a bridge section of null, with a warning
- fix(matter): use the fallback label when the vendor name is inside a word of the name
- fix(matter): tell a plugin with only a level handler where a timed level move stopped
- fix(matter): keep the energy mode a device energy management plugin declares without a handler
- fix(matter): take a new setting a plugin declares for a restored accessory, not the cached one
- fix(matter): keep the context a plugin passes when its restored accessory changed structure
- docs(matter): say when a restored accessory takes the plugin's new settings and context
- fix(matter): refuse a lock, unlock, open or close that has no handler, and keep the state
- fix(matter): match a bridge.bind address as HAP does (#4049) (@stalinCCCP415)
- fix(matter): register an accessory whose saved mode is no longer in its list of modes (#4057)
- fix(matter): restore cached external accessories safely (#4048) (@inakietxeba)
- ci: check that the packed tarball installs and the bridge starts on Node 22 and 26 (#4055)
- refactor(matter): drop the decrypt failure log filter, matter.js 0.18.1 logs these at debug itself
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.3.1`

### Matter Dependencies

- `@matter/main` @ `v0.18.1`
- `@matter/nodejs` @ `v0.18.1`

## v2.5.0 (2026-11-01)

### Changes

- fix: guard child bridge shutdown before bridgeService is assigned (#3999) (@SAY-5)
- perf: reduce plugin discovery filesystem calls (#4000) (@n0rt0nthec4t)
- perf: index accessory operations (#4003) (@n0rt0nthec4t)
- perf: remove shell from npm prefix lookup (#4004) (@n0rt0nthec4t)
- test: restore and enforce type checking (#4005) (@n0rt0nthec4t)
- feat: expose RVC direct mode change capability (#4001) (@jbwhy)
- fix: validate stored Matter credentials (#4006) (@n0rt0nthec4t)
- perf: cache Homebridge package metadata (#4007) (@n0rt0nthec4t)
- fix: coalesce child bridge port requests (#4008) (@n0rt0nthec4t)
- fix(matter): report a plugin's manufacturer and model on an external matter accessory
- fix(matter): keep a restored accessory's owner, so the cache stops losing it on alternate restarts
- fix(matter): re-arm state monitoring on child bridge start, so the ui keeps showing changes (#3993)
- chore(deps): dependency updates
- fix(matter): keep the cluster features a plugin chose when homebridge attaches its handlers
- fix(matter): restore a cached accessory with the cluster features the plugin composed
- fix(matter): show a thermostat's temperature when it registers after the bridge is online
- feat(matter): turn on fan auto mode when a fan declares a sequence that offers it
- feat(matter): add auto mode to a room air conditioner that starts in auto or declares a deadband
- feat(matter): let an air quality sensor report every level, not only good and poor
- feat(matter): add the water heater device type, with mode and boost handlers
- fix(matter): keep a light's lighting feature on its on/off cluster when handlers are attached
- docs(matter): say which clusters the media player device type actually carries
- fix(matter): pass accessory information to the UI (#4019) (@thecloudseeker)
- fix(matter): keep uniqueId when re-registering a restored accessory (#4020) (@thecloudseeker)
- fix: read matter.js native fabric storage to report commissioned state (#4021) (@AxelDreemurr)
- fix(matter): preserve accessory cache on read errors (#4023) (@ethanjnrg)
- fix(matter): skip malformed accessory cache entries (#4024) (@ethanjnrg)
- fix(matter): report cache save failures without blocking shutdown (#4025) (@ethanjnrg)
- fix(matter): fall back to matter.js when a ColorControl handler is missing (#4028) (@cestercian)
- fix(matter): stop the ui's light commands failing when sent together or without options (#4029)
- fix(matter): show a newly registered accessory in the ui without a restart (#4013)
- docs(matter): say a restored accessory needs registering again, and keeps its cached state (#4015)
- fix(matter): shorten an accessory's over-long name, model or serial and say which (#4016)
- chore(deps): update matter.js to v0.18.0, with the changes its new checks need
- feat(api): expose bridge HAP enablement to plugins (#4037) (@n0rt0nthec4t)
- feat(api): add isMatterExternalsOnly to match isHapExternalsOnly
- fix(matter): only enable matter for main bridge plugins when the main bridge uses it
- fix: keep external accessory ports off the ports bridges are configured to use (#4035)
- fix(matter): resolve register and unregister once the bridge has finished (#4033)
- fix(matter): give a power source with no battery the wired feature, so it registers
- fix(matter): build a composed accessory together with its parts
- feat(matter): add solar, battery, ev charger, meter and tariff device types (#4034)
- fix: accept a config.json that starts with a UTF-8 BOM (#4039) (@b84330808)
- chore(docs): regenerate docs for `v2.5.0`

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.3.0`

### Matter Dependencies

- `@matter/main` @ `v0.18.0`

## v2.4.0 (2026-08-16)

### Changes

- chore(deps): dependency updates
- fix(matter): echo the control correlationId so the ui stops retrying successful commands
- refactor(matter): collapse the three identical rvc operational command handlers into one
- fix(matter): keep a restored colour light's colour features, so it stops failing on every restart
- fix(matter): only warn about a cluster the plugin actually supplies handlers for
- feat(matter): expose the device type requirements, so a plugin can choose its own cluster features
- feat(matter): send each cluster's feature map to the ui, so it can offer only the controls a device has
- fix(matter): send the feature map for accessory parts too, not just the accessory
- fix(matter): keep a whole matter message in the debug log, so a report's value is not cut off (#3958)
- fix(matter): stop a brightness command failing on a dimmable light by writing the on/off state twice (#3993)
- fix(matter): keep an accessory's endpoint when a plugin updates it, so state updates keep working

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.2.2`

### Matter Dependencies

- `@matter/main` @ `v0.17.9`

## v2.3.1 (2026-08-10)

### Changes

- fix(matter): stop rejecting the bridge's own storage path on windows (#3987)

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.2.0`

### Matter Dependencies

- `@matter/main` @ `v0.17.9`

## v2.3.0 (2026-08-08)

### Changes

- feat: make identifying material in bonjour configurable (#3965) (@naterator)
- fix(matter): compose PowerSource for all device types (#3968) (@zbuc)
- fix(matter): restore cached accessories into the bridge before going online (#3969) (@keremerkan)
- feat(matter): expose matter status errors on `api.matter.status`
- feat(matter): detect thermostat features from the declared setpoints
- fix(matter): read cluster features from the behavior, not the cluster
- fix(matter): retry Matter server start on transient storage-lock contention
- fix(matter): retry parts-list notification on synchronous lock contention
- fix(matter): reject bridged registrations that arrive before the server is running
- test(matter): cover cache-restore attach-in-place and pre-online ordering
- fix(matter): defer bridge online until registrations settle (#3973) (@keremerkan)
- fix(matter): add FixedLabel and PowerSource to composed parents (#3972) (@keremerkan)
- feat(matter): expose commissioned fabrics in the child bridge status (#3974)
- fix(matter): read the fabric vendor id from cluster-shaped fabric entries (#3974)
- fix(matter): declare ac/dc feature on power measurement (#3977) (@keremerkan)
- feat(matter): populate bridged accessory firmware version from firmwareRevision (#3976) (@keremerkan)
- chore(deps): dependency updates
- chore(deps): bump `@matter/main` to the released v0.17.7
- feat: Support for NodeJS 26 
- feat(matter): warn when a thermostat's setpoint limits cannot satisfy its auto-mode deadband
- fix(matter): advertise the power source device type on endpoints with a battery, per the Matter spec
- fix(matter): seed a battery's unknown charge state, so a late first report is not rejected (#3982)
- chore(deps): updated `@matter/main` from `v0.17.6` to `v0.17.9`
  - [see changelog &rarr;](https://github.com/matter-js/matter.js/blob/main/CHANGELOG.md)
- feat(matter): expose the closure, media player and speaker device types to plugins
- fix(matter): expose the clusters and enums the new device types need, so plugins are not left with magic numbers
- fix(matter): route closure, media playback and keypad commands to plugin handlers
- fix(matter): give composed parts the same preparation as their parent accessory
- fix(matter): measure thermostat setpoint limits against the declared absolute limits
- fix(matter): report zero commissioned fabrics as not commissioned (#3974)

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.2.0`

### Matter Dependencies

- `@matter/main` @ `v0.17.9`

## v2.2.1 (2026-07-19)

### Changes

- fix(matter): add electrical clusters to public cluster name map
- chore(deps): dependency updates
- docs(matter): document update cadence for electrical measurement clusters
- docs: regenerate docs for `v2.2.1`

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.9`

### Matter Dependencies

- `@matter/main` @ `v0.17.6`

## v2.2.0 (2026-07-18)

### Changes

- chore: dependency updates
  - updated `@matter/main` from `v0.17.4` to `v0.17.6`, [see changelog](https://github.com/matter-js/matter.js/blob/main/CHANGELOG.md)
- fix(matter): add missing occupancy cluster to motion sensor
- fix(matter): add missing switch cluster to generic switch
- fix(matter): add missing smoke/co cluster to smoke sensor
- fix(matter): add missing pump control cluster to pump
- fix(matter): add missing thermostat cluster to room ac
- feat(matter): bump configuration version on bridge changes
- fix(matter): repair dead bridged device info guard
- fix(matter): make water valve open/close commands work
- feat(matter): map valve commands for ui control
- chore(ci): bump actions/setup-node to v7
- fix: preserve concurrent accessory registration during cache restore (#3919) (@zerafachris)
- feat(matter): add electrical power and energy measurement clusters (#3962)
- feat(matter): add disableIpv4 option for ipv6-only matter mdns
- fix(matter): ignore unexpected door lock state values
- fix(matter): coerce bigint values in accessory state updates
- fix(matter): allocate child bridge matter port from the matter pool
- docs: regenerate docs for `v2.2.0`

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.9`

### Matter Dependencies

- `@matter/main` @ `v0.17.6`

## v2.1.1 (2026-07-12)

### Changes

- chore: update `actions/checkout` to `v7`
- chore: dependency updates
- fix: keep api shutdown listener attached across child bridge restart
- fix(cli): unref shutdown fallback timer so process exits promptly
- fix: clear currentInitializingPlugin once each initializer settles
- fix: keep npm-prefix lookup quiet when user has noisy npm env vars
- fix: hoist QR-code error level out of printSetupInfo
- fix: cap restart attempts on signal-based child bridge exits too
- fix: use disconnect event instead of polling for parent connection
- fix: also check bridged accessories for UUID collisions in registerPlatform
- fix: surface publish errors from bridge.publish and external accessory publish
- fix(plugin): include exported keys in initializer-not-found error
- fix: reset child bridge restart cap after a stable run
- docs: regenerate docs for `v2.1.1`

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.8`

### Matter Dependencies

- `@matter/main` @ `v0.17.4`

## v2.1.0 (2026-06-04)

### Changes

- chore: add past release deprecation workflow (#3940)
- fix: normalise main bridge username to uppercase before MAC validation
- fix(matter): clean up half-started external Matter server on publish failure
- fix: tolerate missing platforms/accessories arrays in refreshConfig
- fix: defensively validate activePlugins is an array
- fix(api): make isMatterEnabled() truthful during plugin initialisation
- fix(matter): release Matter ports when external accessories unregister or fail
- fix(matter): use a sentinel error class to detect cross-bridge routing
- fix: stop concurrent requestMatterAccessories callers stranding each other
- fix(matter): drop BehaviorRegistry handlers when accessories unregister
- fix: ack stopMatterMonitoring when there are no active clients
- fix(matter): strip invalid child bridge Matter configs instead of just logging
- fix: send fallback error when no Matter bridge has the requested accessory
- fix(matter): close half-built ServerNode when start() fails after creation
- feat: persist plugin attribution for external accessories so the UI can show their QR codes
- fix(matter): echo correlationId on accessoriesData responses
- fix(matter): serialize fabric/node IDs as strings, not BigInt
- feat: allow disabling both hap and matter on a bridge
- feat(matter): support disabling matter in place without tear down
- fix(matter): set door lock state directly
- fix(matter): echo correlationId on monitoringStarted/Stopped acks
- feat: nested hap/matter bridge config with `externalsOnly` mode
- fix(matter): read the Matter shutdown handler via a getter
- test: add spec-inclusive typecheck script and fix existing spec errors
- chore: add test-file lint rules and fix existing violations
- refactor(matter): delegate log rendering to matter.js
- chore: dependency updates
- docs: refresh copilot instruction file (#3949) (@Sev7een)

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.7`

### Matter Dependencies

- `@matter/main` @ `v0.17.1`

## v2.0.2 (2026-05-09)

### Changes

- feat(matter): log Matter.js version at bridge & child bridge startup
- chore: dependency updates

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.6`

## v2.0.1 (2026-05-05)

### Changes

- docs: add `CLAUDE.md` to repo
- feat: expose `hap` flag on child bridge metadata
- chore: dependency updates
- fix: disable hap publishing on child bridges
- fix: drop legacy request type aliases removed in matter v0.17.x
- fix: keep accessory listeners attached during teardown

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.5`

## v2.0.0 (2026-05-04)

### ⚠️ Breaking Changes

- **For Users:**
  - Before upgrading, you will want to ensure that the plugin(s) you are using are compatible with this new version of Homebridge. If you are unsure, see the link below or open an issue with the developer of your plugin(s) in question.
  - Node.js v18 and v20 are no longer supported. Homebridge v2 requires Node.js v22 or v24.

- **For Plugin Developers:**
  - **HAP-NodeJS rename + major upgrade.** The dependency was renamed from `hap-nodejs` to `@homebridge/hap-nodejs` and bumped from `0.14.x` to `2.x`. Plugins importing directly from `hap-nodejs` must update both the package name and adjust to the v2 API. The recommended path is to import HAP types from `homebridge` (which re-exports them) rather than depending on `@homebridge/hap-nodejs` directly.
  - **ESM-only.** The published package is now ESM (`"type": "module"`). Plugins authored as CommonJS that load `homebridge` via `require()` will not work; use `import` syntax. Plugins must publish ESM (or dual ESM/CJS) builds.
  - **Output directory renamed `lib/` → `dist/`.** Plugins doing dirty-imports like `homebridge/lib/api` must switch to the public exports (`import { API } from 'homebridge'`).
  - **`bin/homebridge` → `bin/homebridge.js`.** The bin entry now includes the `.js` extension (ESM requires it). The npm-managed `homebridge` shim is unaffected; only hardcoded paths to the script need updating.
  - **Legacy deprecation cleanup (#3648).** The following were removed in v2:
    - Module-level `withPrefix`, `setDebugEnabled`, `setTimestampEnabled`, `forceColor` exports from `homebridge`. Use `Logger.withPrefix(...)`, `Logger.setDebugEnabled(...)`, etc. on the `Logger` class.
    - `PlatformAccessory.reachable`, `PlatformAccessory.updateReachability`, `PlatformAccessory.getServiceByUUIDAndSubType`, `PlatformAccessory.configureCameraSource`. Use `getServiceById` and standard HAP camera registration patterns.
    - `API.publishCameraAccessories`. Use `API.publishExternalAccessories` (this is what the deprecated method delegated to internally).
    - `HomebridgeConfig.mdns` field is no longer forwarded to child bridges and is ignored. Use `bridge.advertiser` instead.

- Please visit the following link to learn more about the changes and how to prepare:
  - [Updating-To-Homebridge-v2.0](https://github.com/homebridge/homebridge/wiki/Updating-To-Homebridge-v2.0)

### Added

- set debug `-D` setting per child bridge
- feat: matter implementation
  - fix: matter fix [1] - matter cache getter (@talrhv)
  - fix: matter fix [2] - various fixes
  - fix: matter fix [3] - combined devices
  - fix: matter fix [4] - general fixes
  - fix: matter fix [5] - expose `WaterValve` device (#3909) (@donavanbecker)
  - fix: matter fix [6] - crash when bridge bind is set (#3910) (@gtalusan)
  - fix: matter fix [7] - fix level control for non-lighting devices
  - fix: add powerSource to clusterNames and ClusterStateMap (#3912) (@gtalusan)
  - fix: enable Rechargeable feature for PowerSource cluster when batChargeState is provided (#3914) (@gtalusan)
  - fix: remove API event listeners in Matter manager teardown (#3915) (@gtalusan)
  - fix: remove stateChange/commissioning listeners from MatterServer on teardown (#3916) (@gtalusan)
  - fix: remove duplicate API event listeners from Server (#3917) (@gtalusan)
  - fix: remove process message listener on IpcService teardown (#3918) (@gtalusan)
  - fix: bind MdnsService to bridge.bind interface (#3920) (@gtalusan)
  - fix: matter fix [15] - various enhancements
  - fix: Add `GenericSwitch` to `api.matter.deviceTypes` (#3923) (@donavanbecker)
  - refactor(matter): namespace switch helper as api.matter.switch.emit

### Changed

- Address legacy deprecation cleanup (#3648) (@hjdhjd)
- general code modernisation:
  - ⚠️ move from `commonjs` to `esm` modules
  - use lint rules from `@antfu/eslint-config`
  - migrate from `jest` to `vitest` for testing
  - ⚠️ drop support for node `v18` and `20`
- fix(server): wire bridge.hap=false through

### Removed

- ⚠️ remove deprecated `--remove-orphans` flag

### Homebridge Dependencies

- `@homebridge/hap-nodejs` @ `v2.1.4`

## v1.11.4 (2026-03-29)

### Changed

- updated dependencies

### Homebridge Dependencies

- `hap-nodejs` @ `v0.14.3`

## v1.11.3 (2026-03-21)

### Changed

- updated dependencies

### Homebridge Dependencies

- `hap-nodejs` @ `v0.14.2`

## v1.11.2 (2026-02-08)

### Changed

- updated dependencies
- regenerate docs after `typedoc` update
- update homebridge v2 info notice with more info

### Homebridge Dependencies

- `hap-nodejs` @ `v0.14.1`

## v1.11.1 (2025-10-29)

### Changed

- updated dependencies
- add node 24 to node engines in `package.json`

### Homebridge Dependencies

- `hap-nodejs` @ `v0.14.0`

## v1.11.0 (2025-07-13)

### Changes

- return port in `childBridgeStatusUpdate` event response
- update dependencies, including `jest` to `v30`
- regenerate docs after `typedoc` update

### Homebridge Dependencies

- `hap-nodejs` @ `v0.13.1`

## v1.10.0 (2025-06-07)

### Changed

- updated dependencies including `hap-nodejs` to `v0.13.1`
- move v2.0 notice to show just once + node notice

### Homebridge Dependencies

- `hap-nodejs` @ `v0.13.1`

## v1.9.0 (2025-02-11)

### Changed

- Added method updateDisplayName() (#3764) (@justjam2013)
- Fixed method handleUpdatePlatformAccessories() (#3765) (@justjam2013)
- Make it possible to set Characteristic.SerialNumber via config.json (#3761) (@vvorcun)
- fix: check for valid array in `handleUpdatePlatformAccessories`
- minor dependency updates

### Homebridge Dependencies

- `hap-nodejs` @ `v0.12.3`

## v1.8.5 (2024-10-25)

### Changed

- support plugins with dots in their npm scope (#3687) (@gtalusan)
- mark compatible with node v22
- minor dependency updates

### Homebridge Dependencies

- `hap-nodejs` @ `v0.12.3`

## v1.8.4 (2024-07-19)

### Fixed

- Fix default FirmwareRevision (#3644) (@hjdhjd)

### Changed

- Detect config interface on registerPlatform (#3609) (@duddu)
- Updated dependencies, fix `typedoc` generation
- Added log messaging about upcoming Homebridge v2.0.0 update
  - NOTICE TO USERS AND PLUGIN DEVELOPERS
    - Homebridge v2.0 is on the way and brings some breaking changes to existing plugins.
    - Please visit the following link to learn more about the changes and how to prepare:
      - [Updating-To-Homebridge-v2.0](https://github.com/homebridge/homebridge/wiki/Updating-To-Homebridge-v2.0)

### Homebridge Dependencies

- `hap-nodejs` @ `v0.12.2`

## v1.8.3 (2024-06-19)

### Changed

- Updated dependencies (`hap-nodejs`)

### Homebridge Dependencies

- `hap-nodejs` @ `v0.12.2`

## v1.8.2 (2024-05-16)

### Changed

- Updated dependencies (`hap-nodejs`)
- correct comment for automatically added 'alpha' labels in labeler.yml (#3608) (@techm4te)

### Homebridge Dependencies

- `hap-nodejs` @ `v0.12.1`

## v1.8.1 (2024-04-27)

### Fixed

- shared use of `commander` between homebridge and the UI repo

### Other Changes

- Update Discord Webhook

## v1.8.0 (2024-04-20)

### Added

- allow for FirmwareRevision override in config
- add GitHub labeler action
- allow custom `NODE_OPTIONS` and `DEBUG` on child bridges
- add logging success colour (#3581)
- adds alpha publisher

### Changed

- improve `README` installation docs
- updated dependencies
- updated Discord Webhooks so notifications are seperated for `release` and `pre-release`
- updated lint rules for imports
- regenerate docs
- update hap-nodejs version

### Homebridge Dependencies

- `hap-nodejs` @ `v0.12.0`

## v1.7.0 (2023-11-04)

*Reminder: Node.js v18.15.0 or later is **required** to run Homebridge.*

### Other Changes

- Update dependencies by @bwp91 in https://github.com/homebridge/homebridge/pull/3459 and https://github.com/homebridge/homebridge/pull/3460

## v1.6.1 (2023-04-30)

### Bug Fixes

- Fixed an issue with the `avahi` advertiser on Synology that resulted in homebridge not starting by @Supereg in https://github.com/homebridge/HAP-NodeJS/pull/1003
- Resolved an issue where developers weren't able to compile strict TypeScript projects against Homebridge

## v1.6.0 (2022-11-26)

### What's Changed

- Updated `hap-nodejs` to [v0.11.0](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.11.0) adding support for `systemd-resolved` mDNS advertisers and improved support for systems running avahi mDNS advertiser. The release also contains general bug fixes and improvements.
- Support resolved mDNS advertiser by @elyscape in https://github.com/homebridge/homebridge/pull/3260
- Update to provide compatibility with hap-nodejs 0.11.0 by @Supereg in https://github.com/homebridge/homebridge/pull/3263

### New Contributors

- @elyscape made their first contribution in https://github.com/homebridge/homebridge/pull/3260

## v1.5.1 (2022-10-25)

### Changes

- Upgrade hap-nodejs to [v0.10.4](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.10.4) containing minor bug fixes by @Supereg (https://github.com/homebridge/homebridge/commit/968ae0c501ed3fcafbaaef945b13e9d5dbef2c95)
- suppress warning generated from running npm -g prefix by @oznu (https://github.com/homebridge/homebridge/commit/2aa6fad3345f5bcfa2fc128f5d9ac110ec52ecfd)

## v1.5.0 (2022-06-22)

### Featured Changes

- Add support for stopping / starting a child bridge via the Homebridge UI @oznu [#3139](https://github.com/homebridge/homebridge/pull/3139)

### Other Changes

- Add support for package.json exports field @ShogunPanda [#3016](https://github.com/homebridge/homebridge/pull/3016), [#3165](https://github.com/homebridge/homebridge/pull/3165)

## v1.4.1 (2022-04-29)

### Featured Changes

- Upgraded HAP-NodeJS to [v0.10.2](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.10.2)
  - Fix an issue with network interface family detection when running Node.js 18 @oznu [#947](https://github.com/homebridge/HAP-NodeJS/pull/947)
  - Fixed memory leak with HomeKit DataStreams @Supereg [#943](https://github.com/homebridge/HAP-NodeJS/pull/943)
- Strict plugin resolution option added to Homebridge plugin @oznu [#3117](https://github.com/homebridge/homebridge/pull/3117) 
- Replace https://git.io URLs as the service is [being depreciated](https://github.blog/changelog/2022-04-25-git-io-deprecation/)

### Bug Fixes

This release upgrades various dependencies with bug fixes and security fixes.

## v1.4.0 (2022-01-22)

### Featured Changes

- HomeKit Secure Video @Supereg [#3056](https://github.com/homebridge/homebridge/pull/3056)
- New advertiser: Avahi/D-Bus API @adriancable

### Bug Fixes

- Fix ES Module loading with absolute path @seydx [#3070](https://github.com/homebridge/homebridge/pull/3070) 
- Fix casing of generated inline docs @Supereg [#3066](https://github.com/homebridge/homebridge/pull/3066)

## v1.3.9 (2021-12-29)

### Bug Fixes

- Fixed a crash occurring for any encrypted communication when running Node.js 17 on linux based machines [#3046](https://github.com/homebridge/homebridge/issues/3046)

## v1.3.8 (2021-10-22)

### Featured Changes

- PluginManager would abort plugin loading if one plugin encounters a loading error [#3017](https://github.com/homebridge/homebridge/issues/3017)

### Other Changes

- Move to centrally managed Issue form templates and GitHub Action workflows [#3011](https://github.com/homebridge/homebridge/issues/3011)

## v1.3.6 (2021-11-10)

### Notable changes

- Added support for ESM modules and async plugin initializers [#2915](https://github.com/homebridge/homebridge/issues/2915)
- Upgraded HAP-NodeJS to [v0.9.7](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.9.7) providing bug fixes [#3008](https://github.com/homebridge/homebridge/issues/3008)

## v1.3.5 (2021-10-08)

### Notable changes

This version adds new services and characteristics introduced with iOS 15.

- `AccessCode` and `NFCAccess` services and corresponding characteristics.
- Services related to the support of Siri enabled HomeKit devices:
  - The following services were newly added: `Assistant`, `SiriEndpoint`
  - The following services received new optional characteristics: `Siri` and `SmartSpeaker`

### Bug Fixes

This release upgrades various dependencies with bug fixes and security fixes.

This includes the `dns-packet` security vulnerability referenced under [CVE-2021-23386](https://github.com/advisories/GHSA-3wcq-x3mq-6r9p).
Only users who use the `bonjour` mdns advertiser are impacted by this vulnerability.

## v1.3.4 (2021-03-16)

### Bug Fixes

- Fixed a characteristic warning for Cameras or Video Doorbells, which might be emitted on startup under certain conditions. _This warning had no impact on the functionality of Cameras_.

## v1.3.3 (2021-03-10)

### Bug Fixes

- [#2855](https://github.com/homebridge/homebridge/issues/2855) - Fixed an issue to handle the situation where Siri or a Home Hub sends unexpected values for the characteristic format type. This should fix the situations where accessories could be controlled from the Home app, but not via Siri and/or automations.

### Other Changes

- [#2856](https://github.com/homebridge/homebridge/issues/2856) - Gracefully handle duplicate UUID errors when restoring the accessory cache.
- Update [HAP-NodeJS](https://github.com/homebridge/HAP-NodeJS) to [v0.9.3](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.9.3).

## v1.3.2 (2021-03-04)

Please make sure you have done the following before updating:

- Read the full [release notes for v1.3.0](https://github.com/homebridge/homebridge/releases/tag/v1.3.0) if you have not already done so.

### Notable Changes

- [#2849](https://github.com/homebridge/homebridge/issues/2849) - Added the ability for more than one accessory of the same type to be added to a single child bridge. [See docs for more info](https://github.com/homebridge/homebridge/wiki/Child-Bridges#multiple-accessories-on-the-same-child-bridge).

### Other Changes

- Warnings about "slow" plugin characteristics will no longer be shown for external / unbridged accessories (typically Cameras or TVs) as these do not slow down the entire bridge.

## v1.3.1 (2021-02-23)

Please make sure you have done the following before updating:

- Read the full [release notes for v1.3.0](https://github.com/homebridge/homebridge/releases/tag/v1.3.0) if you have not already done so.
- Updated all existing plugins to their latest version.
- Create a [backup](https://github.com/homebridge/homebridge/wiki/Backup-and-Restore) of your Homebridge instance.
- Review the [mDNS Options](https://github.com/homebridge/homebridge/wiki/mDNS-Options) that you may need to adjust after updating to Homebridge v1.3.x.

### Notable Changes

- [#2820](https://github.com/homebridge/homebridge/issues/2820) - Automatically correct bad characteristic values provided by plugins in more cases, this should fix the vast majority of problems users were facing after upgrading to v1.3.0.
- [#2820](https://github.com/homebridge/homebridge/issues/2820) - Fix an issue where a child bridge would not load if another non-child-bridge plugin created a [circular reference](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Errors/Cyclic_object_value) on the plugin's config object at runtime.
- [#2799](https://github.com/homebridge/homebridge/issues/2799) - The [Current Temperature](https://developers.homebridge.io/#/characteristic/CurrentTemperature) characteristic now has a default minimum value of `-273.15` down from `0`.
- Characteristic warning messaging improvements.
- Update [HAP-NodeJS](https://github.com/homebridge/HAP-NodeJS) to [v0.9.2](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.9.2).

## v1.3.0 (2021-02-20)

### Pre-Update Checklist

Please make sure you have done the following before updating:

- Updated all existing plugins to their latest version.
- Create a [backup](https://github.com/homebridge/homebridge/wiki/Backup-and-Restore) of your Homebridge instance.
- Review the [mDNS Options](https://github.com/homebridge/homebridge/wiki/mDNS-Options) that you may need to adjust after updating to Homebridge v1.3.0.

### Adaptive Lighting

The new Adaptive Lightning feature introduced with iOS 14 can now be used by plugin developers. Most of the actively maintained plugins already secretly added support for it.

### Child Bridges

Child bridges allow any Homebridge platform or accessory to optionally run as its own independent accessory, separate from the main bridge, and in an isolated process. Running certain accessories in a child bridge can improve the general responsiveness and reliability of Homebridge.

Why you might run a child bridge:

- To isolate plugin code from the main bridge - in this mode the plugin will run in its own child process, preventing it from ever crashing the main bridge if a fatal exception occurs.
  - If the child bridge process does crash, Homebridge will automatically restart it, without impacting the main bridge or other plugins.
- To isolate slow plugins, preventing them from slowing down the main bridge or other plugins.
- To gain the ability to restart individual accessories after a config change or plugin update without having to restart the main bridge or other plugins. 
- To gain all the benefits of running multiple instances of Homebridge without the management overhead.

Child bridge support is available for all existing plugins. You can enable it via the Homebridge UI on an accessory/platform basis from the "Bridge Settings" menu item:

<p align="center">
<img src="https://user-images.githubusercontent.com/3979615/108302130-73e23f00-71f7-11eb-9b1a-5caa4465c532.png" width="600px">
</p>

Learn more about child bridges here: https://github.com/homebridge/homebridge/wiki/Child-Bridges

### mDNS Advertiser Selection

Homebridge v1.3.0 ships with two different Bonjour/mDNS advertisers which users can choose from, `Ciao` and `Bonjour HAP`.

- Homebridge v1.1.x shipped with `Bonjour HAP`
- Homebridge v1.2.x shipped with `Ciao`

The default for new users will be `Bonjour HAP`, you can swap between the two from the "Homebridge Settings" screen in the Homebridge UI:

<p align="center">
<img src="https://user-images.githubusercontent.com/3979615/108302458-21555280-71f8-11eb-8273-0e604ded60eb.png" width="600px">
</p>

See https://github.com/homebridge/homebridge/wiki/mDNS-Options for more information.

### Breaking Changes

The `"mdns"."interface"` option has been removed, please use `"bridge"."bind"` instead. This new option takes an array of interface names or IP addresses. You can also configure this option using the "Network Interfaces" option under the Homebridge Settings section of the UI.

See https://github.com/homebridge/homebridge/wiki/mDNS-Options for more information.

### Other Notable Changes

- Added the ability to disable individual plugins without having to remove their config from the `config.json` file.
- Homebridge will no longer crash if a plugin cannot be found for a certain accessory / platform config block.
- Improved stability with malfunctioning plugins or plugins which read/write handlers take too long to respond. You may have been there, where you whole Homebridge instance went down only because one plugin or accessory didn't behave properly. We have invested some time to reduce the possibility of such scenarios; or at least give hints where we can reliably detect that something gone wrong.
- Plugin characteristics are now strictly validated, if an invalid value is passed in the bridge will now force it to a known good value and show a warning in the logs, this should prevent some of the "Not Responding" issues users have faced in the past.

### Changes For Developers

- Added the ability to use promise-based characteristic getters and setters. Have a look at [characteristic.onGet](https://developers.homebridge.io/HAP-NodeJS/classes/characteristic.html#onget) and [characteristic.onSet](https://developers.homebridge.io/HAP-NodeJS/classes/characteristic.html#onset).
- Added support for Characteristics with Additional Authorization, by using [characteristic.setupAdditionalAuthorization](https://developers.homebridge.io/HAP-NodeJS/classes/characteristic.html#setupadditionalauthorization).
- For a more detailed list, have a look at the release notes of `HAP-NodeJS` [v0.9.0](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.9.0).
- Added an [API.versionGreaterOrEqual](https://developers.homebridge.io/homebridge/interfaces/api.html#versiongreaterorequal)
call to the homebridge API object. This will from now on replace the float based API `version` number property.

### Compatibility

Homebridge v1.3.0 does not introduce breaking changes for the majority of existing plugins, while you may see [Characteristic Warnings](https://github.com/homebridge/homebridge/wiki/Characteristic-Warnings) in the logs, these are just issues that were already present prior to v1.3.0 - just hidden from view. You should update your plugins before updating Homebridge.

A large number of plugins have been tested during an extensive beta period, the results can be [viewed here](https://github.com/homebridge/homebridge/wiki/Homebridge-1.3.0-Release-Plugin-Testing-Status).

### Rolling Back

If for any reason Homebridge v1.3.0 is not working for you, you can roll back to a previous version of Homebridge easily using the Homebridge UI.

See https://github.com/homebridge/homebridge/wiki/How-To-Change-Homebridge-Version for more information.

<p align="center">
<img src="https://user-images.githubusercontent.com/64748380/102620583-d473d380-4103-11eb-827b-276a13503424.gif" width="600px">
</p>

## v1.2.5 (2020-12-28)

### Bug Fixes

- Updated HAP-NodeJS to [v0.8.5](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.8.5) incorporating fixes made to the `ciao` mDNS library. Refer to the release notes of HAP-NodeJS for more technical details.

## v1.2.4 (2020-12-05)

### Bug Fixes

- Updated the mdns library `ciao` to [v1.1.0](https://github.com/homebridge/ciao/releases/tag/v1.1.0) introducing further stability improvements.

## v1.2.3 (2020-09-21)

### Bug Fixes

- Updated the mdns library `ciao` to the latest version
  - Includes general bug fixes and stability improvements
  - Improved compatibility with machines running avahi
  - Fixed handling of updated ip addresses
  - Fixes for Darwin system running in a VM

## v1.2.2 (2020-09-16)

### Bug Fixes

- Added a warning when a plugin takes too long to load and prevents homebridge from starting.
- Update hap-nodejs to v0.8.2 resolving some advertising issues on some uncommon platforms

#### For Developers

- Updated the typing of the accessory context to be any again to allow less strict typing. Though we encourage you to write your own Type Definition for better type safety!

## v1.2.1 (2020-09-15)

### Bug Fixes

- Fixed a bug related to mdns discovery where on some machines (FreeBSD and some containerized installs) the accessory is not correctly advertised on the local network

## v1.2.0 (2020-09-14)

### Notable Changes

- Updated [HAP-Nodejs](https://github.com/homebridge/HAP-NodeJS) to v0.8.0 (see [HAP-NodeJS release notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.8.0)). This includes the rewritten bonjour/mdns library `ciao`, which improves Accessory discovery on the local network ([#2619](https://github.com/homebridge/homebridge/issues/2619)).
- Add ability to type an accessory context using generics ([2664](https://github.com/homebridge/homebridge/pull/2664))

## v1.1.6 (2020-09-07)

### Bug Fixes

- Fixed an incompatibility introduced in v1.1.3 with the `commander ` library

## v1.1.3 (2020-09-03)

### Bug Fixes

- Updated [HAP-Nodejs](https://github.com/homebridge/HAP-NodeJS) to v0.7.9 (see [HAP-NodeJS release notes](https://github.com/homebridge/HAP-NodeJS/releases)):
  - IP addresses for camera streaming endpoints are automatically and more reliably set
  - Added latest changes made to iOS 14 beta 4 and 5

## v1.1.2 (2020-08-12)

### Bug Fixes

- [#2646](https://github.com/homebridge/homebridge/pull/2646) - Fixed an issue with scoped plugin registration / cached accessory restoration.

## v1.1.1 (2020-06-17)

### Bug Fixes

- Updated [HAP-Nodejs](https://github.com/homebridge/HAP-NodeJS) to v0.7.4 (see [v0.7.4 release notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.7.4))

## v1.1.0 (2020-05-17)

*Reminder: Node.js v10.17.0 or later is **required** to run Homebridge.*

### Notable Changes

- Bumped API version to `2.6` with the following changes:
  - AccessoryPlugins and Accessory objects returned by StaticPlatformPlugins can now define the optional `getControllers` method to configure controllers like the RemoteController or CameraController
- Updated [HAP-Nodejs](https://github.com/homebridge/HAP-NodeJS) to v0.7.3.
  - Moved to the built-in Node.js crypto library for *chacha20-poly1305- encryption and decryption. This gives a 10x performance boost when doing crypto.
  - All debuggers are now prefixed with the library name, `HAP-NodeJS:`.
  - [v0.7.0 Release Notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.7.0)
  - [v0.7.1 Release Notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.7.1)
  - [v0.7.2 Release Notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.7.2)
  - [v0.7.3 Release Notes](https://github.com/homebridge/HAP-NodeJS/releases/tag/v0.7.3)

### Bug Fixes

- [#2551](https://github.com/homebridge/homebridge/issues/2551) Fixed a breaking change to the `identify` event on PlatformAccessory.

### For Developers

**Plugins Using TypeScript:** Homebridge now only exports *types* that are safe to use in your code and won't result in the `homebridge` library being a runtime dependency. If you have been using types correctly then you will not be impacted by this change.

## v1.0.4 (2020-04-30)

### Bug Fixes

- Fixed a crash that could occur if a plugin called `updateReachability` before the accessory was added to the bridge (https://github.com/devbobo/homebridge-arlo/issues/40#issuecomment-620928214)
- Fixed a crash that could occur while pairing when running plugins (like homebridge-nest) which register a AccessoryInformation service that already has added an Identify listener of HAP-NodeJS (https://github.com/homebridge/homebridge/issues/2548)
- Fixed mdns advertising to include all (and only) reachable addresses for the given machine

## v1.0.3 (2020-04-29)

- Some users were seemingly unable to pair new homebridge instances or encountered "no response" for all of their accessories if plugins chose to supply an empty serial number for their accessory information. This is now resolved.
- Added a check that plugins can't expose an accessory with an empty set of services (which would also cause HomeKit reject the accessory)

## v1.0.2 (2020-04-28)

### Bug Fixes

- [#2527](https://github.com/homebridge/homebridge/pull/2527) Improve cached accessory resolution.
- [#2528](https://github.com/homebridge/homebridge/pull/2528) Removing orphaned cached accessories is now the default behavior.
  - The `-R` flag was deprecated. A new `-K`/`--keep-orphans` flag was introduced to disable this behavior.

## v1.0.1 (2020-04-27)

### Notable Changes

- [#2522](https://github.com/homebridge/homebridge/pull/2522) Allow plugins that have strict Homebridge version requirements to still load, instead an error message will be posted in the Homebridge logs letting users know they may face issues using the current version of the plugin.

## v1.0.0 (2020-04-27)

### Breaking Changes

- **The minimum Node.js version required is now `v10.17.0`.**
- **Important notice:** The update to the underlying HAP-NodeJS library brings many fixes to the HomeKit Accessory Protocol. One of those is the permission management of people you may have added to your Home. It is strongly recommended that you remove every person added to your Home and then invite them back into your home. This will ensure that permissions for all people in your home are downgraded correctly.
- [#2481](https://github.com/homebridge/homebridge/pull/2481) - Platforms will no longer load unless they have been explicitly configured in the `config.json`
- [#2482](https://github.com/homebridge/homebridge/pull/2482) - Dropped support for the `BridgeSetupManager`

If you encounter any issues in v1.0.0 you can roll back to v0.4.53 using this command:

```
sudo npm install -g --unsafe-perm homebridge@0.4.53
```

### Notable Changes

- [#2476](https://github.com/homebridge/homebridge/pull/2476) - Project converted to Typescript by [@Supereg](https://github.com/Supereg)
- Homebridge API version was bumped to `2.5` with the following additions:
  - The signatures of `registerAccessory` and `registerPlatform` have been adjusted. The plugin name, which was passed as the first argument, can now be left out and will be determined automatically by homebridge.
  - The `PlatformAccessory` class received a new method `configureController` which can be used to access the new Controller API (used for Apple TV Remotes and Cameras) introduced with HAP-NodeJS 0.6.0
  - Cameras can now be added to the bridge using a `DynamicPlatformPlugin` and the methods `configureCameraSource` or `configureController` of the `PlatformAccessory` (removing the need to create an external accessory)
  - The hidden service and primary service properties are now properly restored for cached accessories
- [#2391](https://github.com/homebridge/homebridge/pull/2391) - [HAP-NodeJS](https://github.com/homebridge/HAP-NodeJS) 
updated to 0.6.0 with some changes highlighted here:
  - HAP-NodeJS was converted to Typescript as well (thanks to [@hassankhan](https://github.com/hassankhan))
  - Support for exposing Cameras through a Bridge was added
  - Support for Apple TV Remotes (with and without Siri Voice transmission) using the new RemoteController API
  - Introduction of the new CameraController API which improves on the existing API and opens the way for a possible future introduction of an API for HomeKit Secure Video
  - Introduced new APIs to mark a service as primary service
  - Added new characteristic property `adminOnlyAccess` to limit certain access rights to the home-owner
  - Added new services and characteristics for:
    - HomeKit Routers (`WiFiRouter` and `WiFiSatellite` services)
    - HomeKit Secure Video (`CameraOperatingMode` and `CameraEventRecordingManagement` services)
    - `AccessControl` service
    - `SmartSpeaker` service
    - `PowerManagement` service
    - `TransferTransportManagement` service
  - Updated to HAP Protocol Version 1.1.0:
    - Support of the HomeKit Data Stream (HDS) protocol (used by Remotes and Secure Video)
    - Support for Timed Writes and Write Responses
  - Fixed a bug in the encryption layer, which would sometimes encrypt events in the wrong order causing corrupted responses. 
    This issue typically affected service which expose their state using 'target' characteristics 
    and 'current' characteristics like Doors, Locks and Windows.
  - Improved HAP specification compatibility, while noting the following changes affecting compatibility:
    - For `/characteristics` `PUT` request the HAP server will return `204 No Content` if all characteristic writes succeeded and `207 Multi-Status` if at least one write failed or when a write-response is delivered.
    - For `/characteristics` `GET` request the HAP server will return `200 Success` if all characteristic reads succeeded and `207 Multi-Status` if at least one write failed. 
    - The HAP server will now return short UUIDs for Apple predefined services and characteristics for the `/accessories` route.
  - Many, many more bug fixes and improvements.

### Other Changes

- Homebridge now exports TypeScript types that can be used in the development of plugins.
  - See the [homebridge-examples](https://github.com/homebridge/homebridge-examples) repo for examples of how to do this.
  - We also have created a [plugin template](https://github.com/homebridge/homebridge-plugin-template) you can use as a base for your own plugins.

## v0.4.53 (2020-03-18)

### Notable Changes

- Added the ability to use [scoped npm](https://docs.npmjs.com/using-npm/scope.html) modules as Homebridge plugins. This means plugin developers can now publish Homebridge plugins to npm under their own user or npm organisation, such as `@username/homebridge-plugin`.
