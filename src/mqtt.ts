import camelcase from 'camelcase'
import mqtt, { type IClientOptions, type MqttClient } from 'mqtt'
import type { Delta, ServerAPI, Value } from '@signalk/server-api'
import { VICTRON_N2K_MANUFACTURER, type Config } from './config.js'
import { valueText, type Message } from './venusToDeltas.js'

const INITIAL_RECONNECT_MS = 1000
const MAX_RECONNECT_MS = 60000
const KEEPALIVE_MS = 50 * 1000
const CUSTOM_NAME_WAIT_MS = 10 * 1000

type Sent = { deltas: Delta[]; time: number }

export type MqttHooks = {
  toDelta: (m: Message) => Delta[]
  publish: (delta: Delta) => void
  hasCustomName: (service: string) => boolean
}

/** The VRM broker a portal is served by. */
export function vrmBrokerHost(portalId: string) {
  let sum = 0
  for (let idx = 0; idx < portalId.length; idx++) {
    sum += portalId.charCodeAt(idx)
  }
  return `mqtt${sum % 128}.victronenergy.com`
}

function brokerUrl(options: Config) {
  if (options.installType === 'vrm') {
    return `mqtts://${vrmBrokerHost(options.VRM.portalId ?? '')}:8883`
  }
  const port = options.installType === 'mqtt' ? 1883 : 8883
  return `${options.installType}://${options.MQTT.host}:${port}`
}

/** Marks of the virtual devices Signal K plugins create on the GX, which echo Signal K's own data. */
function marksVirtualDevice(last: string | undefined, value: Value) {
  if (typeof value !== 'string') {
    return false
  }
  return (
    (last === 'ProcessName' && value === 'signalk-virtual-device') ||
    (last === 'Serial' && value.startsWith('SK') && value.includes('SIGNALK')) ||
    (last === 'ProductName' && value.includes('SignalK Virtual'))
  )
}

const N2K_HOLD_MS = 10 * 1000

function manufacturerCode(payload: Buffer): unknown {
  try {
    return (JSON.parse(payload.toString()) as { value?: unknown }).value
  } catch {
    // an unparsable message is reported where it is handled
    return undefined
  }
}

function hasValues(delta: Delta) {
  return delta.updates.some((update) => 'values' in update && update.values.length > 0)
}

/** Reads Venus through its MQTT broker, on the GX or through VRM. */
export class VenusMqtt {
  private client: MqttClient | undefined
  private readonly isVRM: boolean
  private portalID: string | undefined
  private needsID: boolean
  private sentDeltas: Record<string, Sent> = {}
  private seenTopics = new Set<string>()
  private customNames: Record<string, string> = {}
  private customNameTimeouts: Record<string, number> = {}
  /** null while a request for the type is outstanding. */
  private fluidTypes: Record<string, number | null> = {}
  private temperatureTypes: Record<string, number | null> = {}
  private switchTypes: Record<string, number | null> = {}
  /** `<type>/<instance>` of the virtual devices Signal K created. */
  private virtualDevices = new Set<string>()
  /** Per service (`tank/20`): whether it is a non-Victron NMEA 2000 device Signal K reads itself. */
  private n2kIgnored = new Map<string, boolean>()
  /** Messages of a service held until its manufacturer code is known. */
  private n2kWaiting = new Map<string, [string, Buffer][]>()
  private n2kTimers = new Set<NodeJS.Timeout>()
  private pollTimer: NodeJS.Timeout | undefined
  private keepAliveTimer: NodeJS.Timeout | undefined

  constructor(
    private readonly app: ServerAPI,
    private readonly options: Config,
    private readonly hooks: MqttHooks
  ) {
    this.isVRM = options.installType === 'vrm'
    this.portalID = this.isVRM ? options.VRM.portalId : undefined
    this.needsID = !this.isVRM
  }

  start() {
    if (!this.isVRM && !this.options.MQTT.host) {
      this.app.setPluginError('no host configured')
      return
    }

    const url = brokerUrl(this.options)
    const connectOptions: IClientOptions = {
      rejectUnauthorized: false,
      reconnectPeriod: INITIAL_RECONNECT_MS
    }
    const password = this.isVRM ? this.options.VRM.password : this.options.MQTT.password
    if (password) {
      connectOptions.username = this.isVRM ? this.options.VRM.userName : ''
      connectOptions.password = password
    }

    this.app.debug(`connecting to ${url}`)
    const client = mqtt.connect(url, connectOptions)
    this.client = client

    client.on('connect', () => {
      client.options.reconnectPeriod = INITIAL_RECONNECT_MS
      this.app.debug(`connected to ${url}`)
      this.app.setPluginStatus(`Connected to ${url}`)
      if (this.isVRM) {
        this.setupSubscription(client)
      } else {
        client.subscribe('N/+/+/#')
      }
    })

    client.on('error', (error) => {
      this.app.error(`error connecting to mqtt ${error.message}`)
      this.app.setPluginError(`connecting to mqtt: ${error.message}`)
    })

    client.on('close', () => {
      this.sentDeltas = {}
      this.customNames = {}
      this.customNameTimeouts = {}
      this.virtualDevices.clear()
      this.clearN2k()
      if (!this.isVRM) {
        this.needsID = true
        this.portalID = undefined
      }
      this.app.debug('mqtt close')
    })

    client.on('reconnect', () => {
      const next = Math.min(
        (client.options.reconnectPeriod ?? INITIAL_RECONNECT_MS) * 2,
        MAX_RECONNECT_MS
      )
      client.options.reconnectPeriod = next
      this.app.debug(`mqtt reconnect (next attempt in ${next / 1000}s)`)
    })

    client.on('message', (topic, payload) => {
      this.routeN2k(client, topic, payload)
    })
  }

  stop() {
    this.clearN2k()
    clearInterval(this.pollTimer)
    clearInterval(this.keepAliveTimer)
    this.client?.end()
    this.client = undefined
  }

  /** Writes a value for a topic, as `N/...` read it. */
  /** False when the broker is not connected, so nothing was sent. */
  write(topic: string, putPath: string | undefined, value: Value) {
    if (!this.client?.connected) {
      return false
    }
    const parts = topic.split('/')
    // N/985dadcb01dd/system/0/Dc/System/Power
    const wtopic = putPath
      ? `W/${parts[1] ?? ''}/${parts[2] ?? ''}/${parts[3] ?? ''}${putPath}`
      : 'W' + topic.slice(1)
    this.client.publish(wtopic, JSON.stringify({ value }))
    return true
  }

  private setupSubscription(client: MqttClient) {
    // a local install already subscribed to N/+/+/# on connect; a second,
    // overlapping subscription makes the broker deliver every message twice
    const portal = this.portalID ?? ''
    client.publish(`R/${portal}/system/0/Serial`, '')
    if (this.isVRM) {
      client.subscribe(`N/${portal}/+/#`)
    }
    if (this.options.pollInterval === -1) {
      return
    }
    clearInterval(this.pollTimer)
    this.pollTimer = setInterval(() => {
      this.app.debug('resending deltas...')
      this.resendDeltas()
    }, this.options.pollInterval * 1000)
    clearInterval(this.keepAliveTimer)
    this.keepAliveTimer = setInterval(() => {
      this.app.debug('sending keep alive')
      client.publish(`R/${portal}/system/0/Serial`, '')
      if (this.isVRM) {
        client.subscribe(`N/${portal}/+/#`)
      }
    }, KEEPALIVE_MS)
  }

  private resendDeltas() {
    const now = Date.now()
    for (const info of Object.values(this.sentDeltas)) {
      if (now - info.time > (this.options.pollInterval - 1) * 1000) {
        for (const delta of info.deltas) {
          const update = delta.updates[0]
          if (
            update &&
            'values' in update &&
            update.values[0] &&
            !update.values[0].path.startsWith('notifications.')
          ) {
            this.hooks.publish(structuredClone(delta))
          }
        }
      }
    }
  }

  /** An empty message means the value has gone: publish null for what it set. */
  private wentOffline(topic: string) {
    this.app.debug(`offline: ${topic}`)
    this.withdraw(topic)
  }

  private withdraw(topic: string) {
    const info = this.sentDeltas[topic]
    if (!info) {
      return
    }
    for (const delta of info.deltas) {
      for (const update of delta.updates) {
        if ('values' in update) {
          for (const pathValue of update.values) {
            pathValue.value = null
          }
        }
      }
      this.hooks.publish(delta)
    }
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.sentDeltas[topic]
  }

  /**
   * Signal K normally reads the CAN bus itself, so a non-Victron NMEA 2000
   * device would arrive twice. A service's messages wait until its
   * manufacturer code arrives, or until a full publish ends without it.
   */
  private routeN2k(client: MqttClient, topic: string, payload: Buffer) {
    if (payload.length === 0) {
      this.dropHeld(topic)
    }
    if (!this.options.ignoreNonVictronN2k || this.needsID || payload.length === 0) {
      this.onMessage(client, topic, payload)
      return
    }
    const [, , type, instance, ...path] = topic.split('/')
    if (type === 'full_publish_completed') {
      for (const service of [...this.n2kWaiting.keys()]) {
        this.decideN2k(client, service, false)
      }
      this.onMessage(client, topic, payload)
      return
    }
    const service = `${type ?? ''}/${instance ?? ''}`
    if (path.join('/') === 'Mgmt/N2kManufacturerCode') {
      const code = manufacturerCode(payload)
      this.decideN2k(client, service, typeof code === 'number' && code !== VICTRON_N2K_MANUFACTURER)
    }
    const ignored = this.n2kIgnored.get(service)
    if (ignored === false) {
      this.onMessage(client, topic, payload)
    } else if (ignored === undefined) {
      this.holdN2k(client, service, topic, payload)
    }
  }

  private holdN2k(client: MqttClient, service: string, topic: string, payload: Buffer) {
    let waiting = this.n2kWaiting.get(service)
    if (!waiting) {
      const held: [string, Buffer][] = []
      waiting = held
      this.n2kWaiting.set(service, held)
      // the custom name wait counts from the first message, not from its replay
      this.customNameTimeouts[`com.victronenergy.${service.replace('/', '.')}`] ??= Date.now()
      // Venus OS before 3.x does not publish full_publish_completed
      const timer = setTimeout(() => {
        this.n2kTimers.delete(timer)
        if (this.n2kWaiting.get(service) === held) {
          this.decideN2k(client, service, false)
        }
      }, N2K_HOLD_MS)
      this.n2kTimers.add(timer)
    }
    waiting.push([topic, payload])
  }

  private decideN2k(client: MqttClient, service: string, ignored: boolean) {
    if (ignored) {
      this.app.debug(`Ignoring non-Victron NMEA 2000 device ${service}`)
      // released before its code arrived: take back what it published
      for (const topic of Object.keys(this.sentDeltas)) {
        if (topic.split('/').slice(2, 4).join('/') === service) {
          this.withdraw(topic)
        }
      }
    }
    this.n2kIgnored.set(service, ignored)
    const waiting = this.n2kWaiting.get(service) ?? []
    this.n2kWaiting.delete(service)
    if (!ignored) {
      // a held name must be known before the device's other values are named
      const names = waiting.filter(([topic]) => topic.endsWith('/CustomName'))
      const rest = waiting.filter(([topic]) => !topic.endsWith('/CustomName'))
      for (const [topic, payload] of [...names, ...rest]) {
        this.onMessage(client, topic, payload)
      }
    }
  }

  private dropHeld(topic: string) {
    const [, , type, instance] = topic.split('/')
    const waiting = this.n2kWaiting.get(`${type ?? ''}/${instance ?? ''}`)
    if (!waiting) {
      return
    }
    // in place: the hold timer recognises its buffer by identity
    for (let i = waiting.length - 1; i >= 0; i--) {
      if (waiting[i]?.[0] === topic) {
        waiting.splice(i, 1)
      }
    }
  }

  private clearN2k() {
    for (const timer of this.n2kTimers) {
      clearTimeout(timer)
    }
    this.n2kTimers.clear()
    this.n2kIgnored.clear()
    this.n2kWaiting.clear()
  }

  private onMessage(client: MqttClient, topic: string, payload: Buffer) {
    if (payload.length === 0) {
      this.wentOffline(topic)
      return
    }

    let value: Value
    try {
      value = (JSON.parse(payload.toString()) as { value: Value }).value
    } catch (err) {
      this.app.debug(`bad message on ${topic}: ${String(err)}`)
      return
    }

    if (this.needsID) {
      if (topic.endsWith('system/0/Serial')) {
        this.portalID = valueText(value)
        this.app.debug(`detected portalId ${this.portalID}`)
        this.needsID = false
        this.setupSubscription(client)
      }
      return
    }

    if (!this.seenTopics.has(topic)) {
      this.app.debug(`found ${topic} = ${JSON.stringify(value)}`)
      this.seenTopics.add(topic)
    }

    const parts = topic.split('/')
    const type = parts[2] ?? ''
    const instance = parts[3] ?? ''
    const last = parts[parts.length - 1]
    const senderName = `com.victronenergy.${type}.${instance}`
    const device = `${type}/${instance}`

    if (this.virtualDevices.has(device)) {
      return
    }
    if (marksVirtualDevice(last, value)) {
      this.ignoreVirtualDevice(device, senderName)
      return
    }

    if (this.waitingForCustomName(senderName, type, instance, last, value)) {
      return
    }

    let fluidType: number | undefined
    let temperatureType: number | undefined
    let switchType: number | undefined

    if (type === 'tank') {
      if (last === 'FluidType') {
        this.fluidTypes[instance] = value as number
        return
      }
      const known = this.fluidTypes[instance]
      if (known === undefined) {
        client.publish(`R/${parts[1] ?? ''}/${type}/${instance}/FluidType`, '')
        client.publish(`R/${parts[1] ?? ''}/${type}/${instance}/Capacity`, '')
        this.fluidTypes[instance] = null
      }
      if (known === undefined || known === null) {
        return
      }
      fluidType = known
    } else if (type === 'temperature') {
      if (last === 'TemperatureType') {
        this.temperatureTypes[instance] = value as number
        return
      }
      const known = this.temperatureTypes[instance]
      if (known === undefined) {
        client.publish(`R/${parts[1] ?? ''}/${type}/${instance}/TemperatureType`, '')
        this.temperatureTypes[instance] = null
      }
      if (known === undefined || known === null) {
        return
      }
      temperatureType = known
    }

    if (parts[4] === 'SwitchableOutput') {
      if (last === 'Type') {
        this.switchTypes[instance] = value as number
        return
      }
      const known = this.switchTypes[instance]
      if (known === undefined || known === null) {
        return
      }
      switchType = known
    }

    const deltas = this.hooks.toDelta({
      path: '/' + parts.slice(4).join('/'),
      instanceName: this.instanceName(senderName, instance),
      senderName,
      value,
      fluidType,
      topic,
      temperatureType,
      switchType
    })

    if (deltas.some(hasValues)) {
      this.sentDeltas[topic] = { deltas: structuredClone(deltas), time: Date.now() }
      for (const delta of deltas) {
        this.hooks.publish(delta)
      }
    }
  }

  private ignoreVirtualDevice(device: string, senderName: string) {
    this.app.debug(`ignoring ${senderName}, a virtual device created by Signal K`)
    this.virtualDevices.add(device)
    for (const topic of Object.keys(this.sentDeltas)) {
      if (topic.split('/').slice(2, 4).join('/') === device) {
        this.withdraw(topic)
      }
    }
  }

  /**
   * With device names on, messages of a device wait until its CustomName
   * arrived, or until it is clear none will.
   */
  private waitingForCustomName(
    senderName: string,
    type: string,
    instance: string,
    last: string | undefined,
    value: Value
  ) {
    if (
      !this.options.useDeviceNames ||
      this.customNames[senderName] !== undefined ||
      !this.hooks.hasCustomName(`com.victronenergy.${type}`)
    ) {
      return false
    }
    if (last === 'CustomName') {
      this.app.debug(`got CustomName "${valueText(value)}" for ${senderName}`)
      this.customNames[senderName] = camelcase(valueText(value))
      return false
    }
    const since = this.customNameTimeouts[senderName]
    if (since === undefined) {
      this.customNameTimeouts[senderName] = Date.now()
      return true
    }
    if (Date.now() - since > CUSTOM_NAME_WAIT_MS) {
      this.customNames[senderName] = instance
      this.app.debug(`timed out waiting on CustomName for ${senderName}`)
      return false
    }
    return true
  }

  private instanceName(senderName: string, instance: string) {
    const mapping = this.options.instanceMappings?.find(
      (mapping) => senderName.startsWith(mapping.type) && String(mapping.venusId) === instance
    )
    if (mapping) {
      return mapping.signalkId
    }
    const customName = this.options.useDeviceNames ? this.customNames[senderName] : undefined
    return customName || instance
  }
}
