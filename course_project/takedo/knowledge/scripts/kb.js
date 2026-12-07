// The knowledge base's page-side helpers (project_plan/KNOWLEDGE.md, "apply"). The backend prepends this to every
// script it builds from an entry, after `const args = …`, and then calls one helper: `return kb.dx7(args)`. It runs as
// a `run` script does: synchronously, inside one edit, with `takedo` in scope (and its parts: project, api, lib, ref,
// bar, ppqn, pos). The music is worked out in the backend (knowledge.ts): what arrives here is pitches, bytes and
// field values, already checked against the catalog's ranges.
//
// Written 2026-11-12 against openDAW 652e6ca's source, not yet run in the studio.
const kb = (() => {
    const NotesTrack = 1   // TrackType.Notes (studio-adapters/src/timeline/TrackType.ts)
    const unitOf = name => {
        const unit = ref(name)
        if (unit === undefined || unit === null) {throw new Error(`no track ${name}`)}
        return unit
    }
    const deviceOf = unit => unit.inputAdapter.unwrap(`${unit.label} has no instrument`)
    // A nested field by the catalog's path ("oscillators/0/waveform"): arrays of fields are indexed.
    const fieldOf = (box, path) => path.split("/").reduce((node, part) => {
        if (node === undefined) {return undefined}
        return /^\d+$/.test(part) ? node.fields()[Number(part)] : node[part]
    }, box)
    const setFields = (box, settings) => {
        const missing = []
        Object.entries(settings ?? {}).forEach(([path, value]) => {
            const field = fieldOf(box, path)
            if (field === undefined || typeof field.setValue !== "function") {missing.push(path)} else {field.setValue(value)}
        })
        return missing
    }
    const newInstrument = (factory, name, volumeDb) => {
        const make = lib.adapters.InstrumentFactories[factory]
        if (make === undefined) {throw new Error(`no instrument factory ${factory}`)}
        const product = api.createInstrument(make)
        if (name) {product.instrumentBox.label.setValue(name)}
        if (volumeDb !== undefined && volumeDb !== null) {product.audioUnitBox.volume.setValue(volumeDb)}
        return product
    }
    // A new region over [from_bar, from_bar + bars) whose content (loop_bars long) repeats, after clearing that range
    // of the track (openDAW's own clip resolver: regions in the way are cut or removed, as when the user drops one).
    // No from_bar (a jam with the loop off): it starts on the bar the edit lands on (`here`), its pattern from the top.
    const writeNotes = (trackBox, trackAdapter, notes) => {
        const beat = ppqn("1.2.1") - ppqn("1.1.1")
        const position = typeof notes.from_bar === "number" ? (notes.from_bar - 1) * bar : here, duration = notes.bars * bar
        if (trackAdapter !== null) {
            const resolver = lib.core.RegionClipResolver
            if (resolver !== undefined) {
                resolver.fromRange(trackAdapter, position, position + duration)()
            } else if (trackAdapter.regions.collection.asArray().some(r => r.position < position + duration && r.complete > position)) {
                throw new Error("the track has regions in those bars, and this openDAW build doesn't export RegionClipResolver to clear them")
            }
        }
        // song: notes in the song's own bars from bar 1 (a bass line read from its chords), so wherever the region starts
        // it plays the bars it's under, and stops where they end.
        const songLength = notes.song === true ? notes.loop_bars * bar : 0
        const length = notes.song === true && position < songLength ? Math.min(duration, songLength - position) : duration
        const region = api.createNoteRegion({trackBox, position, duration: length,
            loopDuration: notes.song === true ? songLength : Math.min(length, notes.loop_bars * bar), name: notes.name ?? ""})
        if (notes.song === true) {region.loopOffset.setValue(position % songLength)}
        notes.notes.forEach(([start, pitch, length, velocity]) => api.createNoteEvent({owner: region,
            position: Math.round(start * beat), duration: Math.max(1, Math.round(length * beat)), pitch, velocity}))
        return {from: pos(position), bars: Math.round(length / bar), notes: notes.notes.length}
    }
    const makeSoundfont = args => {
        const id = lib.std.UUID.parse(args.uuid)
        const file = project.boxGraph.findBox(id).unwrapOrElse(() => project.boxGraph.createBox("SoundfontFileBox", id, box => box.fileName.setValue(args.file_name)))
        const product = api.createInstrument(lib.adapters.InstrumentFactories.Soundfont, {name: args.name, attachment: file})
        product.instrumentBox.presetIndex.setValue(args.preset)
        if (args.volume_db !== null && args.volume_db !== undefined) {product.audioUnitBox.volume.setValue(args.volume_db)}
        return {product, tuned: tune(product.audioUnitBox, args.effects)}
    }
    const makePreset = args => {
        const bytes = takedo.preset(args.uuid)
        if (bytes === null) {throw new Error(`the preset ${args.preset_name} isn't loaded in the page yet; try again in a moment`)}
        const product = newInstrument(args.device, args.name, args.volume_db)
        const attempt = lib.adapters.PresetDecoder.replaceAudioUnit(bytes, product.audioUnitBox, {keepTimeline: true})
        if (attempt.isFailure()) {throw new Error(`the preset ${args.preset_name} didn't apply: ${attempt.failureReason()}`)}
        const input = product.audioUnitBox.input.pointerHub.incoming().at(0)?.box
        if (input !== undefined && args.name) {input.label.setValue(args.name)}
        return {product, tuned: tune(product.audioUnitBox, args.effects)}
    }
    const notesTrackOf = unit => {
        const track = unit.tracks.values().find(candidate => candidate.type === NotesTrack)
        if (track === undefined) {throw new Error(`${unit.label} has no notes track`)}
        return track
    }
    // A sound's tuning (the producer's, from their sound library): effects at the end of the new track's chain, each set
    // by field path; a switch takes 0 or 1. Made with the track, so it never plays untuned.
    const tune = (audioUnitBox, effects) => (effects ?? []).map(({device, settings}) => {
        const factory = lib.core.EffectFactories.AudioNamed[device]
        if (factory === undefined) {throw new Error(`no audio effect ${device}`)}
        const box = api.insertEffect(audioUnitBox.audioEffects, factory)
        Object.entries(settings).forEach(([path, value]) => {
            const field = fieldOf(box, path)
            if (field === undefined || typeof field.setValue !== "function") {return}
            field.setValue(typeof field.getValue() === "boolean" ? value !== 0 : value)
        })
        return device
    })
    const isTubular = box => box.operators !== undefined && box.voiceLoad !== undefined
    return {
        // A DX7 voice (155 bytes) on a track's Tubular, or on a new Tubular track; optionally with notes, written in
        // the same edit so the new part is never heard half-made.
        dx7(args) {
            const preset = lib.adapters.TubularPreset
            if (preset === undefined) {throw new Error("this openDAW build doesn't export TubularPreset")}
            const voice = Uint8Array.from(args.voice)
            if (args.track) {
                const unit = unitOf(args.track), device = deviceOf(unit)
                if (!isTubular(device.box)) {throw new Error(`${unit.label}'s instrument isn't a Tubular: leave track out to add a new Tubular track`)}
                preset.apply(device.box, voice)
                if (args.name) {device.box.label.setValue(args.name)}
                return {track: args.track, voice: args.voice_name, ...(args.notes ? {notes: writeNotes(notesTrackOf(unit).box, notesTrackOf(unit), args.notes)} : {})}
            }
            const {trackBox, instrumentBox} = newInstrument("Tubular", null, args.volume_db)
            preset.apply(instrumentBox, voice)
            instrumentBox.label.setValue(args.name || args.voice_name)
            return {track: "new", name: instrumentBox.label.getValue(), voice: args.voice_name,
                ...(args.notes ? {notes: writeNotes(trackBox, null, args.notes)} : {})}
        },
        // Field settings on a track's instrument, or a new instrument track with them (and optionally notes).
        instrument(args) {
            if (args.track) {
                const unit = unitOf(args.track), device = deviceOf(unit)
                const missing = setFields(device.box, args.settings)
                if (args.name) {device.labelField.setValue(args.name)}
                return {track: args.track, ...(missing.length > 0 ? {not_found: missing} : {}),
                    ...(args.notes ? {notes: writeNotes(notesTrackOf(unit).box, notesTrackOf(unit), args.notes)} : {})}
            }
            const {trackBox, instrumentBox, audioUnitBox} = newInstrument(args.factory, args.name, args.volume_db)
            // A DX7 voice (a Tubular's), loaded first: the settings are tweaks on it. The voice names the box; the part's name wins.
            if (args.voice) {
                const preset = lib.adapters.TubularPreset
                if (preset === undefined) {throw new Error("this openDAW build doesn't export TubularPreset")}
                preset.apply(instrumentBox, Uint8Array.from(args.voice))
                if (args.name) {instrumentBox.label.setValue(args.name)}
            }
            const missing = setFields(instrumentBox, args.settings)
            const tuned = args.effects && args.effects.length > 0 ? tune(audioUnitBox, args.effects) : []
            return {track: "new", name: args.name, ...(missing.length > 0 ? {not_found: missing} : {}), ...(tuned.length > 0 ? {effects: tuned} : {}),
                ...(args.notes ? {notes: writeNotes(trackBox, null, args.notes)} : {})}
        },
        // Notes onto an existing track, replacing what was in those bars.
        pattern(args) {
            const unit = unitOf(args.track), track = notesTrackOf(unit)
            return writeNotes(track.box, track, args.notes)
        },
        // A notes region's notes rewritten in place (generate.ts, morphNotes: one stage of a part changing), so a loop
        // that never reaches a later region still hears it. A region mirrored elsewhere changes there too.
        replaceNotes(args) {
            const region = ref(args.region)
            if (region === null || region === undefined || region.optCollection === undefined) {throw new Error(`no notes region ${args.region}`)}
            const beat = ppqn("1.2.1") - ppqn("1.1.1")
            const collection = region.optCollection.unwrap(`${args.region} has no notes`)
            collection.events.asArray().slice().forEach(event => event.box.delete())
            args.notes.forEach(([start, pitch, length, velocity]) => api.createNoteEvent({owner: region.box,
                position: Math.round(start * beat), duration: Math.max(1, Math.round(length * beat)), pitch, velocity}))
            // A new loop length (a melody at half time: its whole loop at half the speed, twice as long), in phase: where
            // the old pattern is now (`here`), the new one is at that point times args.scale. The page then splits the
            // region at the playhead (loop off), keeping the bars played, and carries the offset on from there.
            if (typeof args.loop_beats === "number" && args.loop_beats > 0) {
                const loop = region.loopDuration > 0 ? region.loopDuration : region.duration
                const next = Math.round(args.loop_beats * beat)
                const played = Math.max(0, here - region.position)
                const now = (region.loopOffset + played) % loop
                const target = ((args.scale ?? 1) * now) % next
                region.box.loopDuration.setValue(next)
                region.box.loopOffset.setValue(((target - played) % next + next) % next)
            }
            return {region: args.region, notes: args.notes.length, ...(args.loop_beats ? {loop_beats: args.loop_beats} : {})}
        },
        // A compressor on a track keyed from another track's output, so the track ducks when the source plays
        // (openDAW 652e6ca: CompressorDeviceBox's side-chain pointer, as in its AudioUnitFreeze test). Auto makeup
        // off, or it lifts the part back up and undoes the duck.
        sidechain(args) {
            const unit = unitOf(args.track), source = unitOf(args.source)
            if (unit === source) {throw new Error("a track can't duck under itself: give another source")}
            const compressor = api.insertEffect(unit.box.audioEffects, lib.core.EffectFactories.AudioNamed.Compressor)
            compressor.sideChain.refer(source.box)
            compressor.automakeup.setValue(false)
            compressor.threshold.setValue(args.threshold)
            compressor.ratio.setValue(args.ratio)
            compressor.attack.setValue(args.attack)
            compressor.release.setValue(args.release)
            return {track: args.track, keyed_from: args.source, threshold: args.threshold, ratio: args.ratio}
        },
        // A new drum kit track: a Playfield whose pads are TakeDo samples (UUIDs from samples/manifest.json; the studio
        // reloads them from /sample-collections when the browser hasn't got them), optionally with notes. Pads at 60, 61, ...
        kit(args) {
            const uuid = lib.std.UUID.parse
            const product = api.createInstrument(lib.adapters.InstrumentFactories.Playfield, {name: args.name,
                attachment: args.pads.map(pad => ({note: pad.note, uuid: uuid(pad.uuid), name: pad.name,
                    durationInSeconds: pad.duration, exclude: pad.exclude}))})
            if (args.volume_db !== null && args.volume_db !== undefined) {product.audioUnitBox.volume.setValue(args.volume_db)}
            if (args.effects && args.effects.length > 0) {tune(product.audioUnitBox, args.effects)}
            // The producer's tuning per pad (their drum samples): its volume, pitch in cents, how much of the sample plays,
            // and its tone as a Revamp on the pad.
            const padBoxes = product.instrumentBox.samples.pointerHub.incoming().map(pointer => pointer.box)
            args.pads.forEach(pad => {
                const box = padBoxes.find(candidate => candidate.index.getValue() === pad.note)
                if (box === undefined || !pad.tuning) {return}
                box.volume.setValue(pad.tuning.volume)
                box.pitch.setValue(pad.tuning.pitch)
                box.sampleEnd.setValue(pad.tuning.sample_end)
                tune(box, pad.tuning.effects)
            })
            return {track: "new", name: product.instrumentBox.label.getValue(), pads: args.pads.map(pad => `${pad.note} ${pad.name}`),
                ...(args.notes ? {notes: writeNotes(product.trackBox, null, args.notes)} : {})}
        },
        // A new sampler track: a Nano playing one TakeDo sample across the keys, at its own pitch on root_key (an 808 bass
        // is a long TR-808 kick played as notes).
        sampler(args) {
            const id = lib.std.UUID.parse(args.uuid)
            const file = project.boxGraph.findBox(id).unwrapOrElse(() => project.boxGraph.createBox("AudioFileBox", id, box => {
                box.fileName.setValue(args.file_name)
                box.endInSeconds.setValue(args.duration)
            }))
            const product = api.createInstrument(lib.adapters.InstrumentFactories.Nano, {name: args.name, attachment: file})
            product.instrumentBox.rootKey.setValue(args.root_key)
            const missing = setFields(product.instrumentBox, args.settings)
            if (args.volume_db !== null && args.volume_db !== undefined) {product.audioUnitBox.volume.setValue(args.volume_db)}
            return {track: "new", name: product.instrumentBox.label.getValue(), root_key: args.root_key,
                ...(missing.length > 0 ? {not_found: missing} : {}),
                ...(args.notes ? {notes: writeNotes(product.trackBox, null, args.notes)} : {})}
        },
        // A new track on openDAW's Soundfont device playing one preset (index as openDAW lists the file's presets), the
        // file one of TakeDo's (the studio reloads it from /sample-collections) or openDAW's own.
        soundfont(args) {
            const {product, tuned} = makeSoundfont(args)
            return {track: "new", name: product.instrumentBox.label.getValue(), sound: args.preset_name, ...(tuned.length > 0 ? {effects: tuned} : {}),
                ...(args.notes ? {notes: writeNotes(product.trackBox, null, args.notes)} : {})}
        },
        // One of openDAW's factory presets as a new track (Tubular's FM Rhodes, Neon's house bass): its device made, then
        // the preset's instrument and its own effects put in, the track kept for the notes.
        preset(args) {
            const {product, tuned} = makePreset(args)
            return {track: "new", name: args.name, sound: args.preset_name, ...(tuned.length > 0 ? {effects: tuned} : {}),
                ...(args.notes ? {notes: writeNotes(product.trackBox, null, args.notes)} : {})}
        },
        // A part moved to another sound (args.make: soundfont or preset), its notes kept: a new track on the sound with the
        // old part's regions copied (args.from, a ref), moved by args.octave octaves, at its pan. args.whole: every region
        // where it is (compose, the loop on, stopped); else from the bar the edit lands on (`here`), the bars played left
        // to the old part, each region's pattern in phase.
        swap(args) {
            const from = unitOf(args.from)
            const {product, tuned} = args.make === "preset" ? makePreset(args) : makeSoundfont(args)
            if (typeof args.pan === "number") {product.audioUnitBox.panning.setValue(args.pan)}
            const shift = 12 * (args.octave ?? 0)
            let notes = 0, regions = 0
            // Each of the part's notes tracks onto a track of its own (2026-12-07, demo_bach: the harp plays two regions over
            // the same bars, on two tracks; on one track openDAW refuses them as overlapping).
            from.tracks.values().filter(track => track.type === NotesTrack).forEach((track, index) => {
                const live = track.regions.collection.asArray().filter(region => region.hasCollection && (args.whole || region.complete > here))
                if (live.length === 0) {return}
                const trackBox = index === 0 ? product.trackBox : api.createNoteTrack(product.audioUnitBox)
                live.forEach(region => {
                    const start = args.whole ? region.position : Math.max(region.position, here)
                    const loop = region.loopDuration > 0 ? region.loopDuration : region.duration
                    const made = api.createNoteRegion({trackBox, position: start, duration: region.complete - start,
                        loopDuration: loop, name: region.label ?? ""})
                    made.loopOffset.setValue((region.loopOffset + start - region.position) % loop)
                    region.optCollection.unwrap().events.asArray().forEach(event => {
                        api.createNoteEvent({owner: made, position: event.position, duration: event.duration,
                            pitch: Math.max(0, Math.min(127, event.pitch + shift)), velocity: event.velocity})
                        notes++
                    })
                    regions++
                })
            })
            return {track: "new", name: product.instrumentBox.label.getValue(), sound: args.preset_name, from: args.from,
                copied: {regions, notes, from: pos(args.whole ? 0 : here)}, ...(tuned.length > 0 ? {effects: tuned} : {})}
        },
        // A Soundfont track switched to another preset where it is (a choice of sounds picked on a card): its notes,
        // effects and mix stay. args.track: its name (the last unmuted one of that name) or ref.
        switchSound(args) {
            const units = project.rootBoxAdapter.audioUnits.adapters().filter(unit => unit.label === args.track)
            const unit = units.filter(unit => unit.box.mute.getValue() === false).at(-1) ?? units.at(-1) ?? unitOf(args.track)
            const box = deviceOf(unit).box
            if (box.presetIndex === undefined || box.file === undefined) {throw new Error(`${unit.label} isn't on the Soundfont device`)}
            const id = lib.std.UUID.parse(args.uuid)
            const file = project.boxGraph.findBox(id).unwrapOrElse(() => project.boxGraph.createBox("SoundfontFileBox", id, made => made.fileName.setValue(args.file_name)))
            const was = box.file.targetVertex.mapOr(target => target.box, null)
            if (was !== file) {
                box.file.refer(file)
                // A file no other track plays (demo_bach's Concert Harp) can't stay unreferenced: openDAW refuses the edit
                // ("requires an edge"). It goes; switching back makes it again by its uuid, from the same stored file.
                if (was !== null && was.pointerHub.incoming().length === 0) {was.delete()}
            }
            box.presetIndex.setValue(args.preset)
            return {track: unit.label, sound: args.preset_name}
        },
        // One of openDAW's effect presets (Large Plate, Soft Wall, Vocal EQ) at the end of a track's effects.
        effectPreset(args) {
            const bytes = takedo.preset(args.uuid)
            if (bytes === null) {throw new Error(`the preset ${args.preset_name} isn't loaded in the page yet; try again in a moment`)}
            const unit = unitOf(args.track)
            const field = unit.box.audioEffects
            const index = field.pointerHub.incoming().length
            const attempt = lib.adapters.PresetDecoder.insertEffectChain(bytes, field, index, lib.adapters.PresetHeader.ChainKind.Audio)
            if (attempt.isFailure()) {throw new Error(`the preset ${args.preset_name} didn't apply: ${attempt.failureReason()}`)}
            return {track: args.track, effect: args.preset_name, at: index + 1}
        },
        // bars: a glide over that many bars from the next bar line, written into the tempo lane, where the song is playing
        // on with the loop off (a Perform jam: the take replays it). Else, or with no bars, the tempo set at once.
        tempo(args) {
            const {engine, timelineBox, boxGraph} = project
            const glide = args.bars > 0 && engine.isPlaying.getValue() && !timelineBox.loopArea.enabled.getValue()
            if (!glide) {
                // A lane playing an earlier glide would hold its tempo over this one (2026-12-07, scenario tempo-dial: a
                // glide to 104 in the lane, then a step a beat to 80 with the loop on, and 104 played on): the lane off,
                // its points kept.
                if (timelineBox.tempoTrack.enabled.getValue()) {timelineBox.tempoTrack.enabled.setValue(false)}
                api.setBpm(args.bpm)
                return {bpm: timelineBox.bpm.getValue()}
            }
            const {tempoTrack} = timelineBox
            const events = tempoTrack.events.targetVertex.unwrap().box.events
            const points = events.pointerHub.incoming().map(pointer => pointer.box)
            const automated = tempoTrack.enabled.getValue() && points.length > 0
            const now = automated ? engine.bpm.getValue() : timelineBox.bpm.getValue()
            const start = here + bar, end = start + args.bars * bar
            // From here on, this glide only: the lane's later points (an earlier glide's, a stray one) go.
            points.filter(point => point.position.getValue() >= here).forEach(point => point.delete())
            const point = (position, value, index, linear) => boxGraph.createBox("ValueEventBox", lib.std.UUID.generate(), box => {
                box.events.refer(events)
                box.position.setValue(position)
                box.value.setValue(value)
                box.index.setValue(index)
                box.slope.setValue(NaN)
                box.interpolation.setValue(linear ? 1 : 0)
            })
            // The tempo playing now held up to the glide (a glide cut midway doesn't fall back to where it began).
            point(automated ? here : 0, now, 0, false)
            point(start, now, 0, true)
            point(end, args.bpm, 0, false)
            tempoTrack.enabled.setValue(true)
            return {bpm: args.bpm, from: now, glide: {from_bar: start / bar + 1, to_bar: end / bar + 1}}
        }
    }
})()
