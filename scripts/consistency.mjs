// Do the cards agree with each other? Runs inside the open page (page.evaluate) and returns what contradicts what.
// Each number can match its own source and still clash with the card next to it, so this compares card with card.
// Used by audit-site.mjs every day.
export function cardsAgree() {
  const out = [], n = { checks: 0 };
  const txt = (s) => { const e = document.querySelector(s)?.cloneNode(true); if (!e) return ''; e.querySelectorAll('select,script,style,details.notes').forEach((x) => x.remove()); e.querySelectorAll('*').forEach((x) => x.append(' ')); return e.textContent.replace(/\s+/g, ' ').trim(); };
  const num = (s, re) => { const m = re.exec(s); return m ? +m[1] : null; };
  const same = (what, vals) => { const v = Object.entries(vals).filter(([, x]) => x != null && x !== ''); if (v.length < 2) return; n.checks++; if (new Set(v.map(([, x]) => String(x))).size > 1) out.push(`${what}: ${v.map(([k, x]) => `${k} ${x}`).join(', ')}`); };
  const never = (what, cond) => { n.checks++; if (cond) out.push(what); };
  const hero = txt('.hero') || txt('#hero'), sign = txt('#sign'), sum = txt('#s-sum .body'), tiles = txt('#s-tiles .body'), days = txt('#s-days .body'), plan = txt('#s-plan .ratehead'), ice = txt('#s-ice .body'),
    rate = txt('#s-rate .ratehead'), rdays = txt('#s-rate .rdays'), road = txt('#s-road .body'), obs = txt('#s-obs .body'), snow = txt('#s-snowsum .body'), avy = txt('#s-avy .body'), route = txt('#s-route .body');
  if (!sum || /Reading every/.test(sum)) return { out: ['the bottom line never finished loading'], checks: 1 };
  const nowLine = (/Now (?:\d+\/10 )?(.*?) Next change/.exec(sum) || [])[1] || '', nowPt = (/More detail.* Now ([A-Z].*?°F)/.exec(sum) || [])[1] || '';
  const planNow = /Now: the current/.test(plan), hr0 = document.querySelector('#daydetail button.hr'), hrNow = hr0 && /Now/.test(hr0.textContent) ? hr0 : null;
  // 1. one rating everywhere
  same('road rating', { top: num(sign, /^(\d+) ?\/10/), 'bottom line': num(sum, /Now (\d+)\/10/), tile: num(tiles, /Road (\d+) ?\/10/), card: num(rate, /^(\d+) ?\/10/), 'Today tile': num(rdays, /Today (\d+) ?\/10/),
    planner: planNow ? num(plan, /^(\d+) ?\/10/) : null, 'planner now': num(txt('#s-plan .hstrip button'), /(\d+)$/), 'day list': num(txt('#s-days .day, #s-days [data-day]'), /Road (\d+)/) });
  // 2. one temperature for now
  same('temperature now', { top: num(hero, /(-?\d+)°F/), 'bottom line': num(nowLine, /(-?\d+)°F/), detail: num(nowPt, /(-?\d+)°F/), tile: num(tiles, /Weather (-?\d+)°F/), planner: planNow ? num(plan, /(-?\d+)°F/) : null, 'hourly Now': hrNow ? num(txt('#daydetail button.hr'), /(-?\d+)°/) : null });
  // 3. is something falling right now?
  const fall = (t) => (!t ? null : /no rain or snow/i.test(t) ? 'nothing' : /snowing|raining|freezing rain|\bsnow\b|\brain\b/i.test(t) ? 'something' : null);
  same('falling now', { 'bottom line': fall((/(no rain or snow|snowing|raining|rain and snow|freezing rain)[^·]*$/i.exec(nowLine) || [])[0]), detail: fall(nowPt), planner: planNow ? fall((/°F, ([^·]*)/.exec(plan) || [])[1]?.split(';')[0].replace(/\([^)]*\)/g, '')) : null });
  const crew = (/^Snow|^Rain|now, crews say/.test(nowPt) && /crews|WSDOT/.test(nowPt)), rep = [...document.querySelectorAll('#s-road .rep')].map((x) => x.textContent)[0] || '';
  never(`crews report "${(/Weather ([A-Z][\w ]*)/.exec(rep) || [])[1]}" but the bottom line says "${nowPt.slice(0, 60)}"`, /WSDOT/.test(sign) && !/WSDOT at .* mi away/.test(sign) && /Weather ?(Snowing|Light snow|Heavy snow|Raining|Light rain|Freezing rain)/i.test(rep) && !/season/i.test(rep) && !crew && !/freezing|snow|rain/i.test(nowPt.replace(/no rain or snow/i, '')));
  // 4. words that fit the number
  const s = num(sign, /^(\d+) ?\/10/), est = /estimate only/i.test(sign), lvl = (/^(High|Moderate|Low)/.exec(ice) || [])[1];
  never('an estimate is called Excellent or Good', est && (/Excellent|Good/.test(rate) || (planNow && /Excellent|Good/.test(plan))));
  same('estimate or crew report', { top: est, card: /estimate only/i.test(rate), planner: planNow ? /estimate only/i.test(plan) : null, tile: /estimate only/i.test(tiles) });
  never(`black ice is High but the road is rated ${s}`, lvl === 'High' && s != null && s < 3);
  never(`headline says Good at ${s}/10${lvl === 'High' ? ' with high black ice' : ''}`, /^Good\./.test(sum) && (s >= 3 || lvl === 'High'));
  never(`headline "${sum.slice(0, 50)}" at ${s}/10`, /^(Hard driving|Closed)/.test(sum) && s < 6);
  same('black ice level', { card: lvl, 'bottom line': (/ Black ice (High|Moderate)/.exec(sum) || [])[1] || (lvl === 'High' || lvl === 'Moderate' ? null : lvl) });
  // 5. snow: forecast, fallen, on the ground
  same('snow in the next 24 hours', { tile: num(tiles, /Snow report ([\d.]+) ?″/), days: /Snow, next 24 h None/.test(days) ? 0 : num(days, /Snow, next 24 h ([\d.]+) in/) });
  never('the tile says no rain or snow, with snow in the forecast', /No rain or snow forecast/.test(tiles) && num(tiles, /Snow report ([\d.]+) ?″/) >= 0.1);
  never('"no meaningful snow" next to a snow start time', /No meaningful snow/.test(snow) && /Snow starts around/.test(snow));
  const d24 = num(snow, /\+(\d+) in in 24 h/) ?? num(obs, /Last 24 h \+(\d+) in/);
  never(`black ice says no snow fell, the sensor gained ${d24} in`, d24 >= 1 && /No rain or snow in the last 24/.test(ice));
  same('snow on the ground', { tile: num(tiles, /([\d.]+) ?″ on the ground/), card: num(obs, /On the ground ([\d.]+) in/), detail: num(snow, /Snow on the ground ([\d.]+) in/) });
  // 5a. the forecasters' snow for a day is one number (Jan 1 2027: 3.6 in the table, 2.1 in the day row)
  const th = [...document.querySelectorAll('#s-snow table.mt th')].findIndex((x) => /NWS/.test(x.textContent));
  if (th > 0) { const tab = [...document.querySelectorAll('#s-snow table.mt tbody tr:not(.tot)')].map((r) => num(r.children[th]?.textContent || '', /([\d.]+)/)), row = [...document.querySelectorAll('#s-days .day .ds')].map((x) => num(x.textContent, /([\d.]+)″ snow/) ?? 0);
    for (let i = 0; i < Math.min(5, tab.length, row.length); i++) if (tab[i] != null) never(`NWS snow for day ${i + 1}: the table says ${tab[i]} in, the day row ${row[i]} in`, Math.abs(tab[i] - row[i]) > (row[i] >= 10 ? 0.6 : 0.15)); }
  const rest = (/Rest of today: (.*?)\./.exec(days) || [])[1];
  never(`"${rest}" next to a report of snow or ice on the road`, /Mostly dry/.test(rest || '') && /(snow|ice|icy|slush|chains required)/i.test((/Reported now: (.*?)\(/.exec(days) || [])[1] || ''));
  const cc = (sel, n) => Object.fromEntries([...document.querySelectorAll(`${sel} tbody tr`)].map((r) => [(/^(Today|\w{3})/.exec(r.textContent.trim()) || [])[1], num(r.children[n]?.textContent || '', /(\d+)%/)]).filter(([, v]) => v != null));
  const c1 = cc('#s-crain .raintab', 3), c2 = cc('#s-cpast .ctab:last-of-type', 5);
  for (const k of Object.keys(c1)) if (c2[k] != null) same(`chance of rain ${k} on the coast`, { 'rain card': c1[k], 'week ahead': c2[k] });
  // 5b. best snow days: the "most snow" day is the day tile with the most
  const most = document.querySelector('#s-best [data-most]')?.dataset.most, dayIn = [...document.querySelectorAll('#s-days .day .ds')].map((x) => num(x.textContent, /([\d.]+)″ snow/) ?? 0);
  if (dayIn.length) same('most snow in a day', { 'best days': most == null ? null : +most, tiles: Math.max(...dayIn) });
  never('best days says little or no snow, a day tile has more', /Little or no snow/.test(document.getElementById('s-best')?.textContent || '') && Math.max(0, ...dayIn) >= 0.5);
  const row = (id) => [...document.querySelectorAll(`#${id} .days .day`)].map((x) => ['.dn', '.dt', '.ds', '.dr'].map((k) => x.querySelector(k)?.textContent.trim()).join(' ')).join(' | ');
  if (row('s-best') && row('s-days')) same('the days on Today and in best snow days', { today: row('s-days'), best: row('s-best') });
  const tag = document.querySelector('#s-best .isbest .dn')?.textContent, said = (/Best (?:powder|snow) day: (\w+)/.exec(document.querySelector('#s-best .pwin')?.textContent || '') || [])[1];
  never(`the Best tag is on ${tag}, the text says ${said}`, (tag || said) && tag !== said);
  const ord = (x) => (x === 'Best' ? 1 : parseInt(x, 10)), tags = [...document.querySelectorAll('#s-best .day')].filter((x) => x.querySelector('.btag')).sort((x, y) => ord(x.querySelector('.btag').textContent) - ord(y.querySelector('.btag').textContent)).map((x) => x.querySelector('.dn').textContent).join(' ');
  const listed = [...document.querySelectorAll('#s-best .brank li b:first-child')].map((x) => x.textContent.replace(/[,:].*/, '')).join(' ');
  if (listed) same('order of the snow days', { tiles: tags, list: listed });
  // 5c. snow conditions: the same word for a day on both cards, and the best day is not one the rating calls rainy or icy while a better one is listed
  const chip = (e) => e?.querySelector('.cchip')?.textContent, bt = [...document.querySelectorAll('#s-best .day')], pick = document.querySelector('#s-cond [data-cday][aria-pressed=true]')?.dataset.cday, bestChip = chip(document.querySelector('#s-best .isbest'));
  if (pick && document.querySelector('#s-cond .chead')) same('snow condition of the day picked', { 'best days': chip(bt.find((x) => x.dataset.bday === pick)), conditions: document.querySelector('#s-cond .body > .chead .cchip')?.textContent });
  never(`the best snow day is "${bestChip}" while another ranked day is powder`, /Rainy|Icy|Slushy|Wet/.test(bestChip || '') && bt.some((x) => x.querySelector('.btag') && chip(x) === 'Powder'));
  never('says there is no real powder day, a day is rated Powder', /no real powder day'?$|light week with no real/.test(document.querySelector('#s-best .pwin')?.textContent || '') && bt.some((x) => chip(x) === 'Powder'));
  // 6. avalanche danger
  same('avalanche danger', { tile: num(tiles, /Avalanche (\d) /), card: num(avy, /^(\d) /) });
  // 7. today's range holds the temperature now
  const t = num(hero, /(-?\d+)°F/), hl = /High \/ low (-?\d+)° \/ (-?\d+)°F/.exec(days);
  never(`it is ${t}°F now, outside today's ${hl?.[1]}° / ${hl?.[2]}°`, /^.*Today,/.test(days) && hl && t != null && (t > +hl[1] + 1 || t < +hl[2] - 1));
  // 7b. a day's sentence fits its number, and the measured temperature is the same wherever it is shown (Jan 2 2027: 4/10 next to
  // "Mostly dry road expected", 27° next to 30° at the top, "Rest of evening 19°" with 27° measured)
  const drv = txt('#daydetail .drive'), dn = num(drv, /^Driving.*?(\d+) ?\/10/);
  never(`a day rated ${dn}/10 says "Mostly dry"`, dn >= 4 && /Mostly dry road expected/.test(drv));
  never(`a day rated ${dn}/10 says snow-covered road`, dn != null && dn <= 3 && /Snow-covered road likely/.test(drv));
  const bm = num(txt('#s-bands .body'), /(-?\d+)° measured/); same('measured temperature', { top: t, 'by elevation': bm });
  const n1 = document.querySelector('#s-next .next4 > div')?.textContent.replace(/\s+/g, ' ') || '', nr = /(-?\d+)°(?: \/ (-?\d+)°)?/.exec(n1);
  never(`it is ${t}°F now, the next hours start at ${nr?.[0]}`, /^Rest of/.test(n1) && nr && t != null && (t > +nr[1] + 1 || t < +(nr[2] ?? nr[1]) - 1));
  // 8. the pass in "Your drive" and in the rating come from one report
  const wx = /WSDOT pass report/.test(route) && /WSDOT/.test(sign) ? (/(Bare|Compact|Mostly|Snow|Slush|Wet|Roadway)[^·]*?(?= · WSDOT)/.exec(sign) || [])[0]?.trim() : '';
  if (wx && /snoqualmie/i.test(sign + hero) && /Snoqualmie/.test(route)) never(`the top says "${wx}", Your drive says something else`, !route.includes(wx));
  return { out, checks: n.checks };
}
