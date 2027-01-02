// Made-up Open-Meteo answers for any request the app sends. mood: 'mixed' (waves of snow), 'calm' (45°F, dry) or 'storm' (24°F, 0.03 in of water an hour, all snow)
const H = 3600;
export function modelAnswer(u, nowS, mood = 'mixed') {
  const x = new URL(u), q = x.searchParams, g = (k) => (q.get(k) || '').split(',').filter(Boolean), off = -8 * H, unix = q.get('timeformat') === 'unixtime';
  const past = +(q.get('past_days') || 0), days = +(q.get('forecast_days') || 7), d0 = Math.floor((nowS + off) / 86400) * 86400 - off - past * 86400;
  const T = Array.from({ length: (days + past) * 24 }, (_, i) => d0 + i * H), D = Array.from({ length: days + past }, (_, i) => d0 + i * 86400);
  const iso = (t, day) => (unix ? t : new Date((t + off) * 1000).toISOString().slice(0, day ? 10 : 16));
  const w = (k, t) => {
    if (mood === 'over') return w0(k, t, t <= nowS ? 'storm' : 'dry24'); return w0(k, t, mood);
  };
  const w0 = (k, t, mood) => {
    const thaw = mood === 'thaw', warm = thaw && t > nowS + 36 * H, s = Math.sin(t / H / 9), c = Math.sin(t / H / 3.8), wet = mood === 'calm' || mood === 'dry24' ? 0 : mood === 'storm' || thaw ? 0.03 : c > 0.3 ? +(c * 0.04).toFixed(3) : 0, temp = mood === 'dry24' ? 24 : mood === 'calm' || warm ? 45 : mood === 'storm' || thaw ? 24 : +(30 + 6 * s).toFixed(1);
    const hPa = +(/(\d+)hPa/.exec(k) || [])[1];
    if (hPa) return /^temp/.test(k) ? temp + (hPa - 850) / 12 : /^geo/.test(k) ? (1000 - hPa) * 33 : 20 + 5 * c;
    if (/^precipitation_prob/.test(k)) return wet ? 90 : 5;
    if (warm && /^snowfall/.test(k)) return 0;
    if (/^(precipitation|snowfall_water)/.test(k)) return wet;
    if (/^snowfall/.test(k)) return wet * 7;
    if (/^temperature/.test(k)) return temp;
    if (/weather_code/.test(k)) return warm ? 63 : wet ? 73 : 1;
    if (/freezing/.test(k)) return mood === 'calm' || warm ? 9000 : mood === 'storm' || thaw ? 1000 : 3000 + 2500 * s;
    if (/pressure/.test(k)) return 1010 + 8 * s; if (/direction/.test(k)) return 180; if (/dew/.test(k)) return temp - 4; if (/aqi|pm2/.test(k)) return 30; if (/humid|cloud/.test(k)) return 70;
    return /cape/.test(k) ? 0 : 12 + 5 * s;
  };
  const one = () => {
    const ms = g('models'), names = /ensemble/.test(x.host) ? ['ncep_gefs_seamless', 'ecmwf_ifs025_ensemble'].flatMap((m) => ['', '_member01', '_member02', '_member03'].map((z) => `${z}_${m}`)) : ms.length > 1 ? ms.map((m) => `_${m}`) : [''];
    const o = { latitude: 44, longitude: -122, elevation: 1500, utc_offset_seconds: off, timezone: 'America/Los_Angeles', hourly_units: { freezing_level_height: 'ft' }, hourly: { time: T.map((t) => iso(t)) } };
    for (const k of g('hourly')) for (const n of names) o.hourly[k + n] = T.map((t) => w(k, t));
    if (g('daily').length) { o.daily = { time: D.map((t) => iso(t, 1)) }; for (const k of g('daily')) for (const n of names) o.daily[k + n] = D.map((t) => (/sunrise/.test(k) ? t + 7.8 * H : /sunset/.test(k) ? t + 16.5 * H : /daylight/.test(k) ? 31000 : w(k, t + 12 * H))); }
    if (g('current').length) { o.current = { time: nowS }; for (const k of g('current')) o.current[k] = w(k, nowS); }
    return o;
  };
  const n = g('latitude').length;
  return n > 1 ? Array.from({ length: n }, one) : one();
}
