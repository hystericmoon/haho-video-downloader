// Names for all saved files and playlist folders: short, and only plain Latin letters, digits and a few safe signs.
// Old TVs and some Windows programs cannot open names with Arabic letters, emoji or wide signs. Arabic and Cyrillic are written with Latin letters.
// Pure helpers. The same rules run here (folder names) and inside yt-dlp (file names).

// [characters, plain text]. The characters go into a regular expression class.
const LETTERS: [string, string][] = [
  // Vowel marks, the long line, and invisible direction signs
  ['\\u0610-\\u061a\\u0640\\u064b-\\u065f\\u0670\\u06d6-\\u06ed\\u0300-\\u036f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff', ''],
  ['\\u0627\\u0622\\u0623\\u0671\\u0649\\u0629', 'a'], ['\\u0625', 'i'], ['\\u0621\\u0626\\u0624\\u0639', "'"],
  ['\\u0628', 'b'], ['\\u067e', 'p'], ['\\u062a\\u0637', 't'], ['\\u062b', 'th'], ['\\u062c', 'j'], ['\\u0686', 'ch'],
  ['\\u062d\\u0647\\u06be\\u06c1', 'h'], ['\\u062e', 'kh'], ['\\u062f\\u0636', 'd'], ['\\u0630', 'dh'], ['\\u0631', 'r'], ['\\u0632\\u0638', 'z'],
  ['\\u0633\\u0635', 's'], ['\\u0634', 'sh'], ['\\u063a', 'gh'], ['\\u0641', 'f'], ['\\u0642', 'q'], ['\\u0643\\u06a9', 'k'], ['\\u06af', 'g'],
  ['\\u0644', 'l'], ['\\u0645', 'm'], ['\\u0646', 'n'], ['\\u0648', 'w'], ['\\u064a\\u06cc\\u06d2', 'y'],
  ...Array.from({ length: 10 }, (_, i): [string, string] => [`\\u066${i}\\u06f${i}`, String(i)]),
  // European letters with marks
  ['\\u00c0-\\u00c5\\u0100\\u0102\\u0104', 'A'], ['\\u00e0-\\u00e5\\u0101\\u0103\\u0105', 'a'], ['\\u00c7\\u0106\\u010c', 'C'], ['\\u00e7\\u0107\\u010d', 'c'],
  ['\\u00c8-\\u00cb\\u0112\\u0118\\u011a', 'E'], ['\\u00e8-\\u00eb\\u0113\\u0119\\u011b', 'e'], ['\\u011e', 'G'], ['\\u011f', 'g'],
  ['\\u00cc-\\u00cf\\u012a\\u0130', 'I'], ['\\u00ec-\\u00ef\\u012b\\u0131', 'i'], ['\\u0141', 'L'], ['\\u0142', 'l'], ['\\u00d1\\u0143', 'N'], ['\\u00f1\\u0144', 'n'],
  ['\\u00d2-\\u00d6\\u00d8\\u014c\\u0150', 'O'], ['\\u00f2-\\u00f6\\u00f8\\u014d\\u0151', 'o'], ['\\u015a\\u015e\\u0160\\u0218', 'S'], ['\\u015b\\u015f\\u0161\\u0219', 's'],
  ['\\u00d9-\\u00dc\\u016a\\u0170', 'U'], ['\\u00f9-\\u00fc\\u016b\\u0171', 'u'], ['\\u00dd', 'Y'], ['\\u00fd\\u00ff', 'y'], ['\\u0179\\u017b\\u017d', 'Z'], ['\\u017a\\u017c\\u017e', 'z'],
  ['\\u00df', 'ss'], ['\\u00c6', 'AE'], ['\\u00e6', 'ae'], ['\\u0152', 'OE'], ['\\u0153', 'oe'], ['\\u2018\\u2019', "'"],
  // Cyrillic (Russian and Ukrainian)
  ['\\u0430', 'a'], ['\\u0410', 'A'], ['\\u0431', 'b'], ['\\u0411', 'B'], ['\\u0432', 'v'], ['\\u0412', 'V'], ['\\u0433\\u0491', 'g'], ['\\u0413\\u0490', 'G'], ['\\u0434', 'd'], ['\\u0414', 'D'], ['\\u0435\\u044d\\u0451', 'e'], ['\\u0415\\u042d\\u0401', 'E'], ['\\u0436', 'zh'], ['\\u0416', 'Zh'], ['\\u0437', 'z'], ['\\u0417', 'Z'], ['\\u0438\\u0456', 'i'], ['\\u0418\\u0406', 'I'], ['\\u0439\\u044b', 'y'], ['\\u0419\\u042b', 'Y'], ['\\u043a', 'k'], ['\\u041a', 'K'], ['\\u043b', 'l'], ['\\u041b', 'L'], ['\\u043c', 'm'], ['\\u041c', 'M'], ['\\u043d', 'n'], ['\\u041d', 'N'], ['\\u043e', 'o'], ['\\u041e', 'O'], ['\\u043f', 'p'], ['\\u041f', 'P'], ['\\u0440', 'r'], ['\\u0420', 'R'], ['\\u0441', 's'], ['\\u0421', 'S'], ['\\u0442', 't'], ['\\u0422', 'T'], ['\\u0443', 'u'], ['\\u0423', 'U'], ['\\u0444', 'f'], ['\\u0424', 'F'], ['\\u0445', 'kh'], ['\\u0425', 'Kh'], ['\\u0446', 'ts'], ['\\u0426', 'Ts'], ['\\u0447', 'ch'], ['\\u0427', 'Ch'], ['\\u0448', 'sh'], ['\\u0428', 'Sh'], ['\\u0449', 'shch'], ['\\u0429', 'Shch'], ['\\u044a\\u042a\\u044c\\u042c', ''], ['\\u044e', 'yu'], ['\\u042e', 'Yu'], ['\\u044f', 'ya'], ['\\u042f', 'Ya'], ['\\u0454', 'ye'], ['\\u0404', 'Ye'], ['\\u0457', 'yi'], ['\\u0407', 'Yi']
]
const NAME_MAX = 100
// [regular expression, new text], in order. Both JavaScript (with the "g" flag) and Python read them the same way.
const RULES: [string, string][] = [
  ...LETTERS.map(([c, to]): [string, string] => [`[${c}]+?`, to]),
  ["[^A-Za-z0-9 .()&,'_-]+", ' '], [' +', ' ']
]
const TRIM = "^[ .,&'-]+|[ .,&'-]+$"

// Old TV also drops @mentions, #hashtags (not numbers such as #2) and a "(TV)" at the end.
const TV_RULES: [string, string][] = [['(^| )[@#][^ 0-9][^ ]*', ' '], ['[(]TV[)] *$', ''], ...RULES]
const rules = (tv: boolean) => (tv ? TV_RULES : RULES)

export function cleanName(text: string, fallback: string, max = NAME_MAX, tv = false): string {
  let v = text
  for (const [re, to] of rules(tv)) v = v.replace(new RegExp(re, 'g'), to)
  const trim = new RegExp(TRIM, 'g')
  return v.replace(trim, '').slice(0, max).replace(trim, '') || fallback
}

// yt-dlp flags that make the name fields. The title itself is not changed.
//   vname: the clean title, at most 100 letters. Not set when nothing is left, such as a title with only Japanese letters.
//   vid:   the clean id of the video, used when there is no vname.
//   vcut:  the id again, only when the title was cut, so two long titles with the same start stay apart.
export function cleanNameArgs(tv = false): string[] {
  const out: string[] = []
  const parse = (from: string, to: string) => out.push('--parse-metadata', `${from}:${to}`)
  const swap = (field: string, re: string, to: string) => out.push('--replace-in-metadata', field, re, to)
  parse('%(title)s', '(?s)(?P<vtitle>.+)'); parse('%(id)s', '(?s)(?P<vcode>.+)')
  for (const [re, to] of rules(tv)) swap('vtitle,vcode', re, to)
  swap('vtitle,vcode', TRIM, '')
  parse('%(vtitle)s', `(?P<vname>.{1,${NAME_MAX}})`); swap('vname', TRIM, '')
  parse('%(vcode)s', '(?P<vid>.{1,40})')
  parse('%(vtitle)s/%(vid)s', `^[^/]{${NAME_MAX + 1},}/(?P<vcut>.+)$`)
  return out
}
export const FILE_NAME = '%(vname,vid|Video)s%(vcut& - {}|)s'
