import type {Control, Device} from "../../shared/protocol.ts"

// An effect's panel (2026-11-26, the producer: other control types, several dials in one control, a vintage control
// with more than one dial; toggles): the few settings a producer rides on that device, each a direct dial bound to its
// parameter between musical ends (not the parameter's whole range), and a switch that bypasses it. They share a group,
// shown as one panel on the card, and count as one control towards the card's limit.

// Wide ranges (2026-12-07, the producer: a few times wanted a level higher or lower than the dial allowed): each dial
// reaches its device's useful extremes; an EQ's boosts stop at +12 dB (the cap).
type Knob = { param: string, label: string, low: string, high: string, from: number, to: number }
const Knobs: Record<string, Knob[]> = {
    Crusher: [{param: "crush", label: "Crunch", low: "clean", high: "crushed", from: 0, to: 1},
        {param: "bits", label: "Bits", low: "hi-fi", high: "lo-fi", from: 16, to: 1},
        {param: "mix", label: "Mix", low: "dry", high: "all", from: 0, to: 1}],
    Reverb: [{param: "wet", label: "Wet", low: "dry", high: "wet", from: -60, to: 0},
        {param: "decay", label: "Size", low: "small", high: "huge", from: 0.2, to: 0.95}],
    DattorroReverb: [{param: "wet", label: "Wet", low: "dry", high: "wet", from: -60, to: 0},
        {param: "decay", label: "Decay", low: "short", high: "long", from: 0.2, to: 0.95}],
    // Dry/wet, feedback and time (2026-12-08, the producer: a delay's three most important settings); each over its
    // natural range: feedback 0 to 100 %, the time its musical steps from 1/128 to a whole bar.
    Delay: [{param: "wet", label: "Wet", low: "dry", high: "wet", from: -60, to: 0},
        {param: "feedback", label: "Feedback", low: "0 %", high: "100 %", from: 0, to: 1},
        {param: "delayMusical", label: "Time", low: "1/128", high: "1/1", from: 1, to: 20}],
    Waveshaper: [{param: "inputGain", label: "Drive", low: "clean", high: "driven", from: 0, to: 30},
        {param: "mix", label: "Mix", low: "dry", high: "all", from: 0, to: 1}],
    Tidal: [{param: "depth", label: "Depth", low: "steady", high: "pulsing", from: 0, to: 1}],
    Compressor: [{param: "threshold", label: "Squash", low: "light", high: "squashed", from: 0, to: -50},
        {param: "ratio", label: "Ratio", low: "gentle", high: "hard", from: 1, to: 20}],
    Revamp: [{param: "lowPass/frequency", label: "Low-pass", low: "dark", high: "open", from: 500, to: 20000},
        {param: "highPass/frequency", label: "Low cut", low: "full", high: "thin", from: 20, to: 1000},
        {param: "highShelf/gain", label: "Top", low: "dark", high: "bright", from: -24, to: 12},
        {param: "lowShelf/gain", label: "Body", low: "thin", high: "warm", from: -12, to: 12}]
}
export const MaxGroup = 4

// A dial on one effect parameter over its natural range (2026-12-08, the producer: when a parameter has a natural range,
// a control with that range): the panel's span for it when it has one, else the catalog's own range for a percentage or a
// mix (0 to 100 %, -100 to 100 %) or a level (from -60 dB, silence for a dial, to its top), with openDAW's labels for
// its ends. Null for anything else (a frequency, a time in ms: no natural ends to a producer).
export type Span = { from: number, to: number, low: string, high: string }
export const naturalSpan = (deviceKey: string, param: string, catalog: { device(key: string): { parameters: Array<{ path: string, min: string, max: string,
    stepped: boolean, range: [number, number] }> } | null }): Span | null => {
    const knob = (Knobs[deviceKey] ?? []).find(each => each.param === param)
    if (knob !== undefined) {return {from: knob.from, to: knob.to, low: knob.low, high: knob.high}}
    const found = catalog.device(deviceKey)?.parameters.find(each => each.path === param)
    if (found === undefined || found.stepped) {return null}
    const [low, high] = found.range
    if (/%/.test(found.min) && /%/.test(found.max)) {return {from: low, to: high, low: found.min, high: found.max}}
    if (/db/i.test(found.max) && high <= 0.01) {return {from: Math.max(low, -60), to: high, low: "-60 dB", high: found.max.replace(/db/i, "dB")}}
    return null
}
// What the producer reads for a device (openDAW's names aren't musicians' words: Revamp is an EQ).
const Plain: Record<string, string> = {Revamp: "EQ", Tidal: "Tremolo", Waveshaper: "Drive", DattorroReverb: "Reverb", Maximizer: "Limiter"}
export const plainName = (device: Device): string => Plain[device.key] ?? device.name

// The device's dials (only settings it has; an EQ band only when it's switched on) and its bypass, for a card.
export const effectPanel = (device: Device, where: string): Array<Omit<Control, "owner">> => {
    const ref = device.ref
    if (ref === undefined) {return []}
    const params = device.params ?? []
    const value = (name: string): number | undefined => params.find(param => param.ref === `${ref}.${name}`)?.value
    const on = (name: string): boolean => !name.includes("/") || (value(`${name.split("/")[0]}/enabled`) ?? 0) >= 0.5
    // An EQ used as one filter shows that filter, not the other one idling at its edge: openDAW's EQ comes with its low cut
    // on at 20 Hz (2026-12-08, session ef220558: "give me a low pass filter" got a Low cut dial beside it, turned up to
    // 1 kHz, the opposite of what was asked).
    const cutting = (band: string, edge: (hz: number) => boolean) => on(`${band}/frequency`) && !edge(value(`${band}/frequency`) ?? NaN)
    const idle = (param: string): boolean => device.key === "Revamp" && (
        (param === "highPass/frequency" && (value(param) ?? 0) <= 30 && cutting("lowPass", hz => hz >= 18000)) ||
        (param === "lowPass/frequency" && (value(param) ?? 0) >= 18000 && cutting("highPass", hz => hz <= 30)))
    const known = (Knobs[device.key] ?? []).filter(knob => value(knob.param) !== undefined && on(knob.param) && !idle(knob.param))
    // A device without a panel of its own: its wet or mix, if it has one.
    const amount = params.find(param => /\.(wet|mix)$/.test(param.ref))
    const knobs = known.length > 0 ? known : amount === undefined ? [] : [amount.ref.endsWith(".wet")
        ? {param: "wet", label: "Wet", low: "dry", high: "wet", from: -60, to: 0}
        : {param: "mix", label: "Mix", low: "dry", high: "all", from: 0, to: 1}]
    const name = plainName(device)
    const group = `${name} on ${where}`.slice(0, 40)
    const id = ref.replace(/\./g, "_")
    const dials = knobs.slice(0, MaxGroup - 1).map((knob): Omit<Control, "owner"> => ({
        ref: `c:${id}_${knob.param.replace(/\W/g, "_").toLowerCase()}`, kind: "direct", widget: "dial", group, label: knob.label,
        low: knob.low, high: knob.high, meaning: `The ${name}'s ${knob.label.toLowerCase()} on ${where}`,
        value: Math.max(0, Math.min(1, (value(knob.param)! - knob.from) / (knob.to - knob.from))),
        bind: [{ref: `${ref}.${knob.param}`, from: knob.from, to: knob.to}]}))
    const bypass: Omit<Control, "owner"> = {ref: `c:${id}_on`, kind: "direct", widget: "switch", group, label: "On",
        low: "off", high: "on", meaning: `The ${name} on ${where} switched on or bypassed`, value: device.enabled ? 1 : 0,
        bind: [{ref: `${ref}.enabled`, from: 0, to: 1}]}
    return [...dials, bypass]
}

// A card's controls counted as the producer sees them: a group is one.
export const slots = (controls: ReadonlyArray<Control>): number => new Set(controls.map(control => control.group ?? control.ref)).size
