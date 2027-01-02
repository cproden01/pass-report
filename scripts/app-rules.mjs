// The site's own rating rules, for scripts that run outside a browser. They are read out of site/app.js each time, so there is no
// second copy to keep in step (until Jan 2 2027 the scorecard had its own, and it had drifted).
//   const app = appRules(); app.F.score = ...; app.dayScore(day)
import { readFileSync } from 'node:fs';
const NEED = ['chainFloor', 'noRep', 'PATCHY', 'SLUSH_SPOTS', 'SNOWY_SLUSH', 'PATCHY_ICE', 'wetRoad', 'inch', 'snowIn', 'snowShown', 'surface', 'icyRoad', 'iceLately', 'segScore', 'snowAdd', 'carryRate', 'fcRate', 'etaScore', 'left', 'nearSnow', 'roadBase', 'dayStats', 'theDays', 'tempNow', 'bareIce', 'ago', 'iceWas', 'dayScore', 'localHour', 'fmtIn', 'tzFmt'];
export function appRules() {
  const lines = readFileSync(new URL('../site/app.js', import.meta.url), 'utf8').split('\n');
  const take = (name) => {
    const i = lines.findIndex((l) => l.startsWith(`function ${name}(`) || l.startsWith(`const ${name} =`) || l.startsWith(`let ${name} =`));
    if (i < 0) throw new Error(`site/app.js no longer has "${name}", which the road scorecard needs`);
    for (let n = 1; n < 120; n++) { const code = lines.slice(i, i + n).join('\n'); try { new Function(code); if (/[;}]\s*(\/\/.*)?$/.test(code)) return code; } catch { /* not the whole of it yet */ } }
    throw new Error(`could not read "${name}" out of site/app.js`);
  };
  return new Function(`let F = {}; const H24 = (o) => o;\n${NEED.map(take).join('\n')}\nreturn { set F(v) { F = v; }, get F() { return F; }, ${NEED.join(', ')} };`)();
}
