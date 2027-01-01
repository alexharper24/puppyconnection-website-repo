// What a listing's words are checked for before they are saved (Alex, 2027-01-01): likely spelling slips, and a
// coat color that disagrees with the record. lib/checks.js asks the question. Nothing here needs the database.
//
// This is a list of slips and not a dictionary. A full dictionary stops at breed names, kennel names and puppy
// names, and a check that is often wrong gets pressed past. Most of the slips found on the site on that date
// were real words in the wrong place ("Meet out beautiful girl"), which no dictionary catches. The browser
// still underlines an unknown word while it is typed. The kennels' editor keeps a copy in admin/worker/words.js.

const WRONG = `accomodate:accommodate acheive:achieve adorible:adorable adoreable:adorable affectionete:affectionate affectionatly:affectionately
agressive:aggressive allways:always alot:a_lot amzing:amazing amazeing:amazing anual:annual apricott:apricot availible:available availabe:available
avaliable:available beatiful:beautiful beautifull:beautiful beautful:beautiful becuase:because beleive:believe belive:believe brindel:brindle
buisness:business calender:calendar carring:caring champoin:champion childern:children choclate:chocolate chocolat:chocolate cuddely:cuddly
cuddley:cuddly curius:curious definately:definitely definitly:definitely desposit:deposit deworned:dewormed dissapoint:disappoint enviroment:environment
excelent:excellent excercise:exercise exelent:excellent experiance:experience expirience:experience familys:families famly:family favorate:favorite
foward:forward freind:friend freindly:friendly freinds:friends frist:first garantee:guarantee garentee:guarantee gaurantee:guarantee guarentee:guarantee
gental:gentle genticly:genetically greatful:grateful grils:girls gurl:girl handsom:handsome happyness:happiness healty:healthy
helthy:healthy heigth:height hypoalergenic:hypoallergenic hypoallergetic:hypoallergenic immunizatons:immunizations inteligent:intelligent intellegent:intelligent
intresting:interesting knowlege:knowledge lenght:length libary:library litle:little lovley:lovely loveing:loving loyl:loyal markngs:markings
medecine:medicine microchiped:microchipped micorchipped:microchipped minature:miniature miniture:miniature minitaure:miniature neccessary:necessary
necesary:necessary noticable:noticeable occassion:occasion occured:occurred oppurtunity:opportunity parvovirius:parvovirus peice:piece peoples:people's
perfact:perfect persanality:personality personalty:personality personallity:personality playfull:playful playfullness:playfulness pleasent:pleasant
plesant:pleasant posession:possession prefered:preferred proffesional:professional puppys:puppies puppie:puppy realy:really recieve:receive
recieved:received recomend:recommend reccomend:recommend refered:referred regester:register registerd:registered resonsible:responsible responsable:responsible
rubes:rubs schnauser:schnauzer schnauzzer:schnauzer seperate:separate shiping:shipping shnauzer:schnauzer sieze:seize socalized:socialized socailized:socialized
socilized:socialized speach:speech sweatheart:sweetheart sweethart:sweetheart temperment:temperament temperment:temperament temprament:temperament
temperant:temperament thier:their thouroughly:thoroughly tommorow:tomorrow tommorrow:tomorrow tounge:tongue transportion:transportation truely:truly
untill:until vacination:vaccination vacinations:vaccinations vaccinatons:vaccinations vaccinnated:vaccinated vacinated:vaccinated veternarian:veterinarian
veterinarain:veterinarian veterinarin:veterinarian vetinarian:veterinarian wating:waiting wich:which wierd:weird wonderfull:wonderful wonderfuly:wonderfully
writen:written youre:you're dont:don't doesnt:doesn't cant:can't wont:won't isnt:isn't hasnt:hasn't didnt:didn't wouldnt:wouldn't
couldnt:couldn't shouldnt:shouldn't arent:aren't wasnt:wasn't sence:sense`;
const FIX = new Map(WRONG.split(/\s+/).map((x) => { const [a, b] = x.split(':'); return [a, b.replace('_', ' ')]; }));

// A pattern for the words that are spelled right and in the wrong place, with what was probably meant.
const SLIPS = [
  [/\b(it|don|can|won|she|he|that|doesn|isn|didn|we|you|they|i);(s|t|re|ll|ve|d|m)\b/gi, (m) => `${m[1]}'${m[2]}`],
  [/\b(better|sweeter|cuter|happier|smarter|softer|calmer|prettier|other|rather|smaller|bigger|more \w+) (then) (?:him|her|this|that|them|any|a|the|you|me|most)\b/gi, () => 'than'],
  [/\b(?:sweeter|better|cuter|happier|smarter|prettier|calmer) (?:puppy|girl|boy|friend|companion|baby|dog|pup) (that|then) (?=[A-Z])/g, () => 'than'],
  [/\b(?:sweeter|better|cuter|happier|smarter|prettier|calmer) \w+ (then) (?:him|her|this|that|them|me)\b/gi, () => 'than'],
  [/\b(?:evenings?|nights?|days?|afternoons?|mornings?|time) (as) home\b/gi, () => 'at'],
  [/\b(anew) (?:adventure|home|family|friend|toy|best|life)\b/gi, () => 'a new'],
  [/\b(?:meet|see|love|visit) (out) (?:beautiful|handsome|sweet|adorable|gorgeous|little|precious|lovely|darling|stunning|boy|girl|puppy|puppies)\b/gi, () => 'our'],
  [/\bas \w+ (and) (?:she|he|they|it) (?:is|are)\b/gi, () => 'as'],
  [/\b(?:finding|meet|meeting|find|for|to|with) (is) (?:forever|new|family|favorite|very own|perfect)\b/gi, () => 'his or its'],
  [/\b(whom) (?:is|are|was|were|has|have|loves|will|enjoys)\b/gi, () => 'who'],
  [/\b(old sole)\b/gi, () => 'old soul'],
  [/\b(tails wags)\b/gi, () => 'tail wags'],
  [/\b(belly rub's)\b/gi, () => 'belly rubs'],
  [/\b(a) (?:adorable|amazing|apricot|eager|easygoing|elegant|energetic|excellent|exceptional|exquisite|incredible|intelligent|outgoing|outstanding|affectionate|absolute|active|all|extra|english|attentive|interesting|ideal|awesome|engaging|enchanting|old|open|eye|ear)\b/g, () => 'an'],
  [/\b(an) (?:beautiful|black|blue|brown|calm|charming|cute|darling|happy|handsome|gentle|gorgeous|great|little|loving|lovely|male|female|perfect|playful|puppy|red|sweet|stunning|very|wonderful|white)\b/g, () => 'a'],
  [/\b(?:go|goes|going) (their|his|her) (?:\w+ )?(?:forever )?(?:home|homes|family|families)\b/gi, (m) => `to ${m[1]}`],
  [/\b(apart) of (?:your|our|their|the|a)\b/gi, () => 'a part'],
  [/\b(loose) (?:his|her|their|your) (?:heart|mind)\b/gi, () => 'lose'],
  [/\b(your) (?:going to|welcome to|looking for|sure to|invited)\b/gi, () => "you're"],
  [/\b(it's) (?:own|first|new|forever|mother|father|mom|dad|littermates|breed)\b/gi, () => 'its'],
  [/\b(?!(?:very|so|really|bye|ha|no|had|that|much|many|night|chow|shih|big|too|soft|sweet|boop|girl|boy)\b)(\w{2,}) \1\b/gi, (m) => `${m[1]} once`],
  [/(\*{2,})/g, () => 'nothing'],
];

/** Each likely slip in the text, with what was probably meant. names are words that are right here whatever they look like. */
export function slips(text, names = []) {
  const t = String(text || '').replace(/[\u2018\u2019]/g, "'");
  const own = new Set(names.flatMap((n) => String(n || '').toLowerCase().split(/[^a-z']+/)).filter(Boolean));
  const out = [];
  const add = (word, meant, at) => {
    if (own.has(word.toLowerCase()) || out.some((x) => x.word.toLowerCase() === word.toLowerCase() && x.meant === meant)) return;
    out.push({ word, meant, near: t.slice(Math.max(0, at - 24), at + word.length + 24).replace(/\s+/g, ' ').trim() });
  };
  for (const m of t.matchAll(/[A-Za-z][A-Za-z']*/g)) { const f = FIX.get(m[0].toLowerCase()); if (f) add(m[0], f, m.index); }
  for (const [re, meant] of SLIPS) for (const m of t.matchAll(re)) {
    const word = m[1];
    add(re.source.startsWith('\\b(it|don') || re.source.includes('\\1') ? m[0] : word, meant(m), m.index + m[0].indexOf(word));
  }
  return out;
}

const COLORS = 'black|white|red|apricot|cream|brown|chocolate|tan|sable|brindle|merle|blue|lilac|fawn|gold|golden|silver|yellow|ruby|blenheim|liver|gray|grey|tricolor|tri-color|salt and pepper|salt & pepper|parti';
const SAME = { golden: 'gold', yellow: 'gold', grey: 'gray', silver: 'gray', chocolate: 'brown', liver: 'brown', 'tri-color': 'tricolor', 'salt & pepper': 'salt and pepper' };
const COLOR = new RegExp(`\\b(${COLORS})\\b`, 'gi');
// A color that is the puppy's own: beside coat or fur, or beside what the puppy is. "Blue eyes" and "golden heart" are neither.
const OWN = new RegExp(`\\b((?:(?:${COLORS})(?:\\s*(?:,|&|/|and|with)\\s*|\\s+))+)(?:(?:parti|phantom|merle|markings?|curly|wavy|soft|fluffy|silky)\\s+)*(coat|fur|hair|male|female|boy|girl|puppy|pup)\\b`, 'gi');
const colorsIn = (s) => new Set([...String(s || '').matchAll(COLOR)].map((m) => m[1].toLowerCase()).map((c) => SAME[c] || c));

/** The words that give this puppy a color its record does not have, or null. Any color in common is agreement. */
export function colorDisagrees(text, color) {
  const mine = colorsIn(color);
  if (!mine.size || mine.has('tricolor') || (mine.size === 1 && mine.has('parti'))) return null;
  const said = [...String(text || '').matchAll(OWN)];
  if (!said.length || said.some((m) => [...colorsIn(m[1])].some((c) => mine.has(c)))) return null;
  return said[0][0].replace(/\s+/g, ' ').trim();
}
