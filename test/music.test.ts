import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { arrange, endsOpen, hz, lift, once, parsePattern, rub, rubPairs, stretch, tonicMidi, tuneShape, type Song } from '../src/audio/music'

const tiny = (over: Partial<Song> = {}): Song => ({
  title: 'Tiny',
  tonic: 'C',
  mode: 'ionian',
  bpm: 60,
  meter: { beats: 4, steps: 1 },
  parts: { tune: { voice: 'flute', follow: 'key', octave: 4, level: 1, gate: 1 } },
  sections: { a: { bars: 1, harmony: '1', parts: { tune: '1 3 5 -' } } },
  form: ['a'],
  ...over,
})

describe('the notation', () => {
  it('turns degrees into pitches and steps into seconds', () => {
    const { notes, duration } = arrange(tiny())
    expect(notes.map((n) => n.pitches[0])).toEqual([60, 64, 67])
    expect(notes.map((n) => n.t)).toEqual([0, 1, 2])
    expect(duration).toBe(4)
    expect(hz(69)).toBe(440)
    expect(tonicMidi('A', 4)).toBe(69)
  })

  it('reads octave marks, accidentals, lengths, ties, accents and chords', () => {
    const song = tiny({ sections: { a: { bars: 2, harmony: '1', parts: { tune: "1':2! _ b3? | 1+3+5:2 5,>1>3 #4" } } } })
    const { notes } = arrange(song)
    expect(notes[0]).toMatchObject({ pitches: [72], d: 3, vel: 1 })
    expect(notes[1]).toMatchObject({ pitches: [63], vel: 0.5 })
    expect(notes[2]).toMatchObject({ pitches: [60, 64, 67], d: 2, arp: false })
    expect(notes[3]).toMatchObject({ pitches: [55, 60, 64], arp: true })
    expect(notes[4]?.pitches).toEqual([66])
  })

  it('repeats a pattern shorter than its section, and cuts one that is longer', () => {
    const { notes } = arrange(tiny({ sections: { a: { bars: 2, harmony: '1', parts: { tune: '1 2 3' } } } }))
    expect(notes.map((n) => n.pitches[0])).toEqual([60, 62, 64, 60, 62, 64, 60, 62])
  })

  it('moves a part that follows the chords with the harmony', () => {
    const song = tiny({
      mode: 'aeolian',
      tonic: 'A',
      parts: { tune: { voice: 'lute', follow: 'chord', octave: 3, level: 1 } },
      sections: { a: { bars: 4, harmony: '1 4 7 5M', parts: { tune: '1+3+5:4' } } },
    })
    const { notes, chords } = arrange(song)
    // A minor, D minor, G major under the tonic, and E major by force: its third is G sharp.
    expect(notes.map((n) => n.pitches)).toEqual([[57, 60, 64], [62, 65, 69], [55, 59, 62], [52, 56, 59]])
    expect(chords.map((c) => c.pcs)).toEqual([[0, 3, 7], [5, 8, 0], [10, 2, 5], [7, 11, 2]])
  })

  it("opens a part's filter across each section, through a held note too", () => {
    const song = tiny({
      parts: { tune: { voice: 'reese', follow: 'key', octave: 2, level: 1, gate: 1, sweep: [0, 1] } },
      sections: { a: { bars: 2, harmony: '1', parts: { tune: '1:2 _ 1' } } },
      form: ['a', 'a'],
    })
    const opens = arrange(song).notes.map((n) => n.open)
    // A section of 8 steps: the held note opens from 0 to 3/8, the next from 3/8 to 4/8, and the section after starts shut again.
    expect(opens.slice(0, 4)).toEqual([[0, 0.375], [0.375, 0.5], [0.5, 0.875], [0.875, 1]])
    expect(opens[4]).toEqual([0, 0.375])
    expect(arrange(tiny()).notes[0]?.open).toBeUndefined()
  })

  it('counts every bar between bar lines', () => {
    expect(() => parsePattern('1 2 3 4 | 1 2 3', 4, 'here')).toThrow('here: bar 2 has 3 steps, a bar is 4')
    expect(() => parsePattern('1 2 x', 4, 'here')).toThrow('"x" is not a note')
    expect(() => arrange(tiny({ form: ['b'] }))).toThrow('which is no section')
    expect(() => arrange(tiny({ sections: { a: { bars: 1, harmony: '1', parts: { other: '1' } } } }))).toThrow('no such part')
  })

  it('swings every second step, and plays drums a character a step', () => {
    const song = tiny({ meter: { beats: 2, steps: 2 }, swing: 0.25, sections: { a: { bars: 1, harmony: '1', parts: {}, drums: { kick: 'x-Xo' } } } })
    const { hits } = arrange(song)
    expect(hits.map((h) => [h.t, h.vel])).toEqual([[0, 0.8], [1, 1], [1.625, 0.45]])
  })

  it('writes a single hit at the start of a stretch', () => {
    expect(once(4)).toBe('x---')
  })

  it("gives a section its own metre, tempo and key, and tells its chords in the song's frame", () => {
    const song = tiny({
      sections: {
        a: { bars: 1, harmony: '1', parts: { tune: '1 3 5 -' } },
        // Three beats in two steps each at twice the speed, a tone up: a bar is 6 steps of a quarter second.
        b: { bars: 2, harmony: '1 5', bpm: 120, meter: { beats: 3, steps: 2 }, tonic: 'D', mode: 'dorian', parts: { tune: '1:2 3:2 5:2' } },
      },
      form: ['a', 'b'],
    })
    const { notes, bars, chords, duration, sections } = arrange(song)
    expect(bars).toEqual([0, 4, 5.5])
    expect(duration).toBe(7)
    expect(sections.map((s) => s.beats)).toEqual([4, 3])
    // D Dorian's 1 3 5 is D F A, where C major's was C E G.
    expect(notes.slice(3, 6).map((n) => [n.t, n.pitches[0]])).toEqual([[4, 62], [4.5, 65], [5, 69]])
    // D minor and A minor, counted from C.
    expect(chords.map((c) => c.pcs)).toEqual([[0, 4, 7], [2, 5, 9], [9, 0, 4]])
  })

  it('stretches a line to a longer note and lifts one by octaves, leaving lengths and bar lines alone', () => {
    expect(stretch("1! - 5, 3':6 | 1>3", 2)).toBe("1:2! -:2 5,:2 3':6 | 1>3:2")
    expect(lift("1 5,:2! | 1>3>5:4 -:2 _ #7'")).toBe("1' 5',:2! | 1'>3'>5':4 -:2 _ #7''")
    expect(parsePattern(lift('5,'), 1, 'here')).toEqual(parsePattern('5', 1, 'here'))
    expect(lift("1'", -1)).toBe("1,'")
  })

  it('marks where a loop goes back to', () => {
    const song = tiny({ sections: { i: { bars: 2, harmony: '1', parts: {} }, a: { bars: 1, harmony: '1', parts: { tune: '1' } } }, form: ['i', 'a'], loopFrom: 1 })
    expect(arrange(song).loopAt).toBe(8)
    expect(arrange(song).loopEnd).toBe(arrange(song).duration)
  })

  it('marks an ending a loop leaves out, and checks where it falls', () => {
    const sections = { i: { bars: 1, harmony: '1', parts: {} }, a: { bars: 1, harmony: '5', parts: { tune: '5' } }, end: { bars: 1, harmony: '1', parts: { tune: '1' } } }
    const song = tiny({ sections, form: ['i', 'a', 'end'], loopFrom: 1, endFrom: 2 })
    const arranged = arrange(song)
    expect([arranged.loopAt, arranged.loopEnd, arranged.duration]).toEqual([4, 8, 12])
    // The song closes at home; its loop is pulled round from the fifth.
    expect(arranged.chords.at(-1)!.pcs[0]).toBe(0)
    expect(endsOpen(arranged)).toBe(true)
    expect(() => arrange({ ...song, endFrom: 1 })).toThrow(/endFrom/)
    expect(() => arrange({ ...song, endFrom: 3 })).toThrow(/endFrom/)
  })
})

describe("the numbers about a song's writing", () => {
  const two = (other: string, harmony = '1'): Song =>
    tiny({
      parts: { tune: { voice: 'flute', follow: 'key', octave: 4, level: 1, gate: 1 }, under: { voice: 'strings', follow: 'key', octave: 3, level: 1, gate: 1 } },
      sections: { a: { bars: 1, harmony, parts: { tune: '1:4', under: other } } },
    })

  it('measures two parts a semitone apart, in any octave, and names them', () => {
    const clean = two('5:4')
    expect(rub(clean, arrange(clean))).toBe(0)
    const clash = two('b2:4')
    expect(rub(clash, arrange(clash))).toBeGreaterThan(0.5)
    expect([...rubPairs(clash, arrange(clash)).keys()].join(' ')).toContain('tune')
  })

  it("tells a tune's count, range and first note", () => {
    const shape = tuneShape(arrange(tiny()), 'tune')
    expect(shape).toMatchObject({ notes: 3, range: 7, first: 0 })
  })

  it('knows a song that ends away from its tonic chord, so a loop is pulled round', () => {
    expect(endsOpen(arrange(two('5:4')))).toBe(false)
    expect(endsOpen(arrange(two('5:4', '5')))).toBe(true)
  })
})

describe('the kit', () => {
  // The kit cannot run in Node. This holds the rule its notes leave the graph by: a source stopped
  // any other way would not be counted, and its note would be gated off while it still sounded.
  it('stops every source through `until`, so the kit knows when a note is over and unplugs it', () => {
    const kit = readFileSync(resolve(import.meta.dirname, '../src/audio/music/kit.ts'), 'utf8')
    const stops = [...kit.matchAll(/\.stop\(([^\n]*)/g)].map((match) => match[1]!)
    expect(stops.length).toBeGreaterThan(30)
    expect(stops.filter((given) => !given.startsWith('until('))).toEqual([])
  })
})
