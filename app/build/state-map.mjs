// The map on the Ohio, Michigan, Illinois, Wisconsin and Kentucky puppy pages (Alex, 2027-01-01): the towns where breeders have
// puppies listed now, and the drive from each state's larger cities to Goshen, Indiana. The dots come from the
// listings at every build, so a town appears with its first listed puppy and leaves with its last.
// town-centers.json holds the center of every town in the ten states around these maps, from the Census Bureau's
// TIGERweb service (read 2027-01-01). A town it does not know is left off the map and named in the build log.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOWNS = JSON.parse(fs.readFileSync(path.join(HERE, 'town-centers.json'), 'utf8'));
// Unincorporated places with a post office, which the Census list leaves out.
const MORE_TOWNS = { Michigan: { osseo: [41.885, -84.543] } };
const GOSHEN = [41.574, -85.83];
// Each state's outline in state-shapes.json is drawn to its own box, so these place it: west, east, south, north.
const BOX = {
  Indiana: [-88.098, -84.784, 37.772, 41.761], Ohio: [-84.82, -80.519, 38.403, 41.978], Michigan: [-90.418, -82.413, 41.696, 48.19],
  Illinois: [-91.513, -87.495, 36.97, 42.508], Missouri: [-95.774, -89.099, 35.996, 40.613], Kentucky: [-89.571, -81.965, 36.497, 39.147],
  Iowa: [-96.639, -90.14, 40.375, 43.501], Pennsylvania: [-80.519, -74.69, 39.72, 42.27], 'West Virginia': [-82.644, -77.719, 37.202, 40.638],
  Wisconsin: [-92.889, -86.805, 42.492, 47.081],
};
// The part of the country each map shows, and where each city is with the side its label sits on.
const VIEW = {
  Ohio: { frame: [-87.5, -80.35, 38.3, 42.3], with: ['Michigan', 'Indiana', 'Kentucky', 'West Virginia', 'Pennsylvania'],
    at: { Lima: [40.74, -84.11, 'r'], Toledo: [41.65, -83.54, 'b'], Dayton: [39.76, -84.19, 't'], Columbus: [39.96, -83, 'r'], Cleveland: [41.5, -81.69, 'b'], Cincinnati: [39.15, -84.46, 'r'] } },
  Michigan: { frame: [-87.9, -82.1, 40.8, 43.9], with: ['Indiana', 'Ohio', 'Illinois'],
    at: { Kalamazoo: [42.29, -85.59, 'r'], 'Grand Rapids': [42.96, -85.67, 'l'], Lansing: [42.73, -84.56, 'r'], Detroit: [42.33, -83.05, 'b'] } },
  Wisconsin: { frame: [-92.9, -84.9, 40.9, 45.3], with: ['Illinois', 'Indiana', 'Michigan', 'Iowa'],
    at: { Milwaukee: [43.04, -87.91, 'r'], Madison: [43.07, -89.4, 't'], 'Green Bay': [44.51, -88.01, 'l'] } },
  Kentucky: { frame: [-89.7, -81.8, 36.3, 42.1], with: ['Indiana', 'Ohio', 'Illinois', 'Michigan', 'Missouri', 'West Virginia'],
    at: { Covington: [39.08, -84.51, 't'], Louisville: [38.25, -85.76, 'b'], Lexington: [38.04, -84.5, 'r'], 'Bowling Green': [36.99, -86.44, 'l'] } },
  Illinois: { frame: [-91.8, -84.7, 38.3, 42.75], with: ['Indiana', 'Missouri', 'Iowa', 'Michigan', 'Kentucky'],
    at: { Chicago: [41.88, -87.63, 't'], Joliet: [41.53, -88.08, 'l'], Rockford: [42.27, -89.09, 'l'], Champaign: [40.12, -88.24, 'l'] } },
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tidy = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/^saint /, 'st. ').replace(/^st /, 'st. ');
const miles = (a, b) => Math.hypot((a[0] - b[0]) * 69, (a[1] - b[1]) * 69 * Math.cos(a[0] * Math.PI / 180));

export const townAt = (town, state) => {
  const key = tidy(town), all = { ...TOWNS[state], ...MORE_TOWNS[state] };
  return all[key] || all[key.replace(/ /g, '')] || null;
};

// `towns` is [[town, state], ...] for every breeder with a puppy listed. Returns the map, and whether most of the
// towns on it are near Goshen, because the sentence beside the map says so only while that is true.
export function stateMap(S, rows, towns, shapes, warn = console.warn) {
  const v = VIEW[S];
  if (!v) return null;
  let [w, e, s, n] = v.frame;
  const seen = new Map();
  for (const [town, state] of towns) {
    if (!town || !(state === S || v.with.includes(state))) continue;
    const at = townAt(town, state);
    if (!at) { warn(`town map: no location for ${town}, ${state}, so the ${S} map leaves it off. Check the spelling on the breeder's record, or add it to MORE_TOWNS in state-map.mjs.`); continue; }
    seen.set(at.join(), at);
    // A breeder in the state itself always shows, so the frame grows to reach them.
    if (state === S) { w = Math.min(w, at[1] - 0.3); e = Math.max(e, at[1] + 0.3); s = Math.min(s, at[0] - 0.25); n = Math.max(n, at[0] + 0.25); }
  }
  const dots = [...seen.values()].filter(([la, lo]) => lo > w && lo < e && la > s && la < n);
  const k = Math.cos((s + n) / 2 * Math.PI / 180), W = (e - w) * k * 100, H = (n - s) * 100;
  const x = (lo) => (lo - w) * k * 100, y = (la) => (n - la) * 100;
  const at = (la, lo) => `left:${(x(lo) / W * 100).toFixed(2)}%;top:${(y(la) / H * 100).toFixed(2)}%`;
  const outlines = [...v.with, S].map((st) => {
    const g = shapes[st], b = BOX[st];
    return `<path${st === S ? ' class="here"' : ''} transform="translate(${x(b[0]).toFixed(1)} ${y(b[3]).toFixed(1)}) scale(${(x(b[1]) - x(b[0])) / g.w} ${(y(b[2]) - y(b[3])) / g.h})" d="${g.d}" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  const cities = rows.map(([c, , t]) => `<li class="at-${v.at[c][2]}" style="${at(v.at[c][0], v.at[c][1])}"><b>${esc(c)}</b> <span>${esc(t)}</span></li>`).join('');
  return {
    nearGoshen: dots.length > 0 && dots.filter((d) => miles(d, GOSHEN) <= 45).length * 2 > dots.length,
    dots: dots.length,
    html: `<div class="town-map" style="aspect-ratio:${W.toFixed(0)}/${H.toFixed(0)}"><svg viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" aria-hidden="true" focusable="false">${outlines}</svg>${dots.map((d) => `<i style="${at(d[0], d[1])}"></i>`).join('')}<b class="to" style="${at(41.56, -86.12)}" aria-hidden="true">Goshen</b><ul aria-label="The drive to Goshen, Indiana">${cities}</ul></div>`,
  };
}
