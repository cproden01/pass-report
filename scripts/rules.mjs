// Rules for the code itself, checked before a new version goes live. Each one is a kind of mistake that was made more than once:
// the same fact worked out in two places that then disagreed, or a failure that was hidden and read as good news.
import { readFileSync, readdirSync } from 'node:fs';
import { appRules } from './app-rules.mjs';
const at = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n'), bad = [], app = at('site/app.js');
const each = (lines, f) => lines.forEach((l, i) => f(l, (m) => bad.push(`app.js:${i + 1} ${m}: ${l.trim().slice(0, 110)}`)));
each(app, (l, say) => {
  // 1. a failure may only be swallowed with the reason why that can't mislead anyone
  if (/catch( \([a-z]*\))? ?\{ ?\}|\.catch\(\(\) => (null|\{ ?\}|\[\]|''|\(\{ features: \[\])/.test(l) && !/\/\/ quiet: \w/.test(l)) say('hides a failure without saying why ("// quiet: ...")');
  // 2. snow is added up by snowIn and snowShown, the temperature now comes from tempNow, and a road is closed by closesHere
  if (/reduce\(\((\w+), ?(\w+)\) => \1 \+ \(?\2\.snow\b/.test(l) && !/^const snow(In|Shown) =|snow-sum ok/.test(l)) say('adds up snow itself (use snowIn or snowShown)');
  if (/F\.obsTemp \? F\.obsTemp\.v|F\.obsTemp\?\.v/.test(l) && !/^const tempNow =/.test(l)) say('picks the temperature itself (use tempNow)');
  if (/RoadClosedFlag &&|\.closed && !\w+\.seasonal && .*(km|dist)\(/.test(l) && !/closesHere/.test(l)) say('decides itself whether a closure counts (use closesHere)');
  // 3. the words that say "nothing here" need to know whether it was checked
  if (/'No crew report here'/.test(l) && !/roadLost\(\)/.test(l)) say('says there is no crew report without asking roadLost()');
});
// 4. the scorecard grades the site's own rules, so they have to load outside a browser and give the known answers
const r = appRules(), is = (what, got, want) => { if (got !== want) bad.push(`${what}: ${got}, should be ${want}`); };
for (const [pave, rule, want] of [['Bare and dry', 'No restrictions', 0], ['Bare and wet', 'No restrictions', 1], ['Bare Pavement', 'Carry Chains or Traction Tires', 1], ['Bare and wet with slush in places', '', 3], ['Slush', '', 5], ['Packed snow', '', 6], ['Spots of ice', '', 6], ['Compact snow and ice', '', 8], ['Packed snow', 'Chains required', 7], ['Packed snow', 'Chains required on all vehicles', 8], ['Bare', 'Chains required on vehicles towing or over 10,000 GVW', 3], ['No Report', 'No restrictions', 0], ['Closed', '', 10]])
  is(`"${pave}" with "${rule}"`, r.segScore({ pavement: pave, chains: rule }, null).s, want);
const hoursAgo = (h) => Date.now() - h * 36e5, after = (ice, pave, temp, rule = '') => r.segScore({ pavement: pave, chains: rule, updated: hoursAgo(1), ice: { at: hoursAgo(ice), p: 'Spots of Ice' } }, temp).s;
is('bare, ice 5 hours ago, 27°F', after(5, 'Bare Pavement', 27, 'Carry Chains or Traction Tires'), 3); is('the same with no temperature', after(5, 'Bare Pavement', null), 3); is('the same at 45°F', after(5, 'Bare Pavement', 45), 0);
is('bare, ice 25 hours ago', after(25, 'Bare Pavement', 27), 0); is('slush, ice 5 hours ago', after(5, 'Slush', 27), 5); is('icy again', after(0.5, 'Bare Pavement', 27), 0);
// 5. a day's number and its sentence agree, over every mix of weather a day can have
r.F = {};
let n = 0;
for (const snow of [0, 0.1, 0.3, 1, 2, 5, 6, 11, 12, 30]) for (const rain of [0, 0.05, 0.5, 2]) for (const [hi, lo] of [[20, 5], [31, 24], [34, 30], [37, 33], [43, 37], [60, 45]]) for (const prevSnow of [0, 4, 8, 20]) for (const prevWet of [false, true]) for (const gust of [10, 50]) {
  const d = { snow, rain, hi, lo, prevSnow, prevWet, gust }, e = r.dayScore(d), wind = gust >= 45 ? 1 : 0, s = e.s - wind, tag = `${JSON.stringify(d)} gives ${e.s} and "${e.text}"`; n++;
  if (!(e.s >= 0 && e.s <= 9)) bad.push(`out of range: ${tag}`);
  if (/Mostly dry road/.test(e.text) && s > 0) bad.push(`dry words, wet number: ${tag}`);
  if (/^Snow-covered/.test(e.text) && s < 6 || s >= 7 && !/^Snow-covered/.test(e.text)) bad.push(`snow words don't fit: ${tag}`);
  if (s >= 4 && !/chains/i.test(e.text)) bad.push(`no word about chains at ${s}: ${tag}`);
  if (snow >= 0.3 && /dry/i.test(e.text)) bad.push(`says dry with snow: ${tag}`);
  if (snow < 30 && r.dayScore({ ...d, snow: snow + 6, gust: 10 }).s < r.dayScore({ ...d, gust: 10 }).s) bad.push(`more snow rates lower: ${tag}`);
}
// 6. no second copy of the rating words in the scripts
for (const f of readdirSync(new URL('.', import.meta.url)).filter((x) => /\.mjs$/.test(x) && !/^(rules|gate|compare|consistency)/.test(x))) if (/\/packed\|compact\//.test(at(`scripts/${f}`).join('\n'))) bad.push(`scripts/${f} has its own copy of the rating rules (use app-rules.mjs)`);
console.log(`rules: ${app.length} lines and ${n} kinds of day, ${bad.length} problems`); bad.slice(0, 30).forEach((b) => console.log(' ✗', b.slice(0, 330))); process.exit(bad.length ? 1 : 0);
