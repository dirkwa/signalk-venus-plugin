# Victron Venus plugin (dirkwa fork)

Signal K server plugin that reads a Victron GX device (Venus OS) over MQTT, VRM
or D-Bus and publishes its data, alarms and PUT handlers in Signal K. Fork of
sbender9/signalk-venus-plugin; not published to npm, bundled into the
`:dirkwa` image of dirkwa/signalk-server-images (`PLUGIN_BRANCHES`).

## Module map (`src/`)

- `index.ts` — plugin lifecycle, PUT handling, picks MQTT or D-Bus.
- `config.ts` — TypeBox schema (built per call: the block list and ignored
  senders offer what was seen), `Config`, `DEFAULTS`, `withDefaults`.
- `mqtt.ts` — `VenusMqtt`: the GX or VRM broker, portal id detection,
  keepalive, resending, offline topics.
- `dbus-listener.ts` — `DbusListener`: local or remote D-Bus, with a watchdog
  for silently dead links. `types/dbus-native.d.ts` types the parts of
  dbus-native 0.2 it uses.
- `venusToDeltas.ts` — `VenusToSignalK`: one Venus message to Signal K deltas,
  meta and PUT registrations; value conversions and state tables.
- `mappings.ts` — the Venus path to Signal K path tables.

## Contracts

- Plugin id `venus` and the configuration keys stay as upstream, so a
  configuration made for the App Store version keeps working.
- Signal K paths are what dashboards use: a renamed path is a breaking change.

## Gotchas

- Schema defaults are not applied at runtime: `start()` merges `DEFAULTS`.
- No install scripts; runtime dependencies stay pure JS.
- ESM: relative imports carry `.js`; the entry is `export default function (app)`.
- `test/*.log` are recorded Venus messages with the deltas they must produce.

## Commands

- `npm run format`, `npm run ci-lint`, `npm run typecheck`, `npm run build`,
  `npm test`; `npm run build:all` runs them all, before every commit.

## Workflow

- Conventional commits; one logical change per commit or PR.
- Never bump the version by hand; release-please.
- No AI attribution in commits or PRs.
