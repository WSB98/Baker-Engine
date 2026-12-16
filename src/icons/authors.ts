import type { IconId } from './icon'

/**
 * Who drew the icons in Baker's set, and under which license, from the download's own `license.txt`
 * (game-icons.net, 2026-03-29, kept beside the pack as `LICENSE-game-icons.txt`). CC BY 3.0 needs
 * every author whose icon a game ships named in its credits: `creditsOf` lists them. `tools/icons.ts`
 * refuses to pack an author missing here, so a new download's license is read before it ships.
 *
 * No type-free imports: `tools/icons.ts` loads this file directly in Node.
 */

export type IconLicense = 'CC BY 3.0' | 'CC0 1.0'

export interface IconAuthor {
  /** As the license file names them. */
  readonly name: string
  readonly url?: string
  readonly license: IconLicense
}

export const LICENSE_URLS: Readonly<Record<IconLicense, string>> = {
  'CC BY 3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
}

export const ICON_SOURCE = 'https://game-icons.net'

/** By folder in the download. The license file names every one but Seregacthtuf, covered by its "CC BY 3.0 unless CC0 is mentioned". */
export const ICON_AUTHORS: Readonly<Record<string, IconAuthor>> = {
  'andymeneely': { name: 'Andy Meneely', url: 'http://www.se.rit.edu/~andy/', license: 'CC BY 3.0' },
  'aussiesim': { name: 'Aussiesim', license: 'CC BY 3.0' },
  'carl-olsen': { name: 'Carl Olsen', url: 'https://twitter.com/unstoppableCarl', license: 'CC BY 3.0' },
  'caro-asercion': { name: 'Caro Asercion', license: 'CC BY 3.0' },
  'cathelineau': { name: 'Cathelineau', license: 'CC BY 3.0' },
  'catsu': { name: 'Catsu', license: 'CC BY 3.0' },
  'darkzaitzev': { name: 'DarkZaitzev', url: 'http://darkzaitzev.deviantart.com', license: 'CC BY 3.0' },
  'delapouite': { name: 'Delapouite', url: 'https://delapouite.com', license: 'CC BY 3.0' },
  'faithtoken': { name: 'Faithtoken', url: 'http://fungustoken.deviantart.com', license: 'CC BY 3.0' },
  'felbrigg': { name: 'Felbrigg', url: 'http://blackdogofdoom.blogspot.co.uk', license: 'CC BY 3.0' },
  'generalace135': { name: 'GeneralAce135', license: 'CC BY 3.0' },
  'guard13007': { name: 'Guard13007', url: 'https://guard13007.com', license: 'CC BY 3.0' },
  'heavenly-dog': { name: 'HeavenlyDog', url: 'http://www.gnomosygoblins.blogspot.com', license: 'CC BY 3.0' },
  'irongamer': { name: 'Irongamer', url: 'http://ecesisllc.wix.com/home', license: 'CC BY 3.0' },
  'john-colburn': { name: 'John Colburn', url: 'http://ninmunanmu.com', license: 'CC BY 3.0' },
  'john-redman': { name: 'John Redman', url: 'http://www.uniquedicetowers.com', license: 'CC BY 3.0' },
  'kier-heyl': { name: 'Kier Heyl', license: 'CC BY 3.0' },
  'lorc': { name: 'Lorc', url: 'http://lorcblog.blogspot.com', license: 'CC BY 3.0' },
  'lord-berandas': { name: 'Lord Berandas', url: 'http://berandas.deviantart.com', license: 'CC BY 3.0' },
  'lucasms': { name: 'Lucas', license: 'CC BY 3.0' },
  'pepijn-poolman': { name: 'Pepijn Poolman', license: 'CC BY 3.0' },
  'pierre-leducq': { name: 'Pierre Leducq', license: 'CC BY 3.0' },
  'priorblue': { name: 'PriorBlue', license: 'CC BY 3.0' },
  'quoting': { name: 'Quoting', license: 'CC BY 3.0' },
  'rihlsul': { name: 'Rihlsul', license: 'CC BY 3.0' },
  'sbed': { name: 'Sbed', url: 'http://opengameart.org/content/95-game-icons', license: 'CC BY 3.0' },
  'seregacthtuf': { name: 'Seregacthtuf', license: 'CC BY 3.0' },
  'skoll': { name: 'Skoll', license: 'CC BY 3.0' },
  'sparker': { name: 'Sparker', url: 'http://citizenparker.com', license: 'CC BY 3.0' },
  'spencerdub': { name: 'SpencerDub', license: 'CC BY 3.0' },
  'starseeker': { name: 'Starseeker', license: 'CC BY 3.0' },
  'viscious-speed': { name: 'Viscious Speed', url: 'http://viscious-speed.deviantart.com', license: 'CC0 1.0' },
  'willdabeast': { name: 'Willdabeast', url: 'http://wjbstories.blogspot.com', license: 'CC BY 3.0' },
  'zajkonur': { name: 'Zajkonur', license: 'CC BY 3.0' },
  'zeromancer': { name: 'Zeromancer', license: 'CC0 1.0' },
}

/**
 * Folders of the download left out of the set, and why. `various-artists` (2 icons) names no author,
 * so a game shipping one could not name its author as CC BY requires.
 */
export const LEFT_OUT: Readonly<Record<string, string>> = {
  'various-artists': 'names no author, so CC BY attribution is impossible',
}

export const authorOf = (id: IconId): string => id.slice(0, id.indexOf('/'))

/** The authors to credit for `ids`, each once, by name. Unknown authors throw: credits must be complete. */
export function creditsOf(ids: Iterable<IconId>): IconAuthor[] {
  const folders = [...new Set([...ids].map(authorOf))]
  return folders
    .map((folder) => {
      const author = ICON_AUTHORS[folder]
      if (!author) throw new Error(`icons: no license on record for author '${folder}'`)
      return author
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** One line of credit for `ids`, in the wording game-icons.net asks for. */
export function creditLine(ids: Iterable<IconId>): string {
  const authors = creditsOf(ids)
  const names = authors.map((a) => a.name)
  const list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const licenses = [...new Set(authors.map((a) => a.license))].sort().join(' and ')
  return `Icons made by ${list}, from ${ICON_SOURCE}, under ${licenses}.`
}
