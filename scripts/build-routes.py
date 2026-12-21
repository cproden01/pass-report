#!/usr/bin/env python3
"""Builds site/data/routes.json: the lines of the "Your drive" routes, cut into the stretches that
ODOT crews report on, so the app can color each stretch by its rating.

Geometry: ODOT's State Highways layer (gis.odot.state.or.us, Highway_Network layer 0), which carries
milepoints (M values) on every vertex. A crew report covers a milepoint range on one ODOT highway; we
find the highway by the report's map point, and widen the range to take in that point (a few TripCheck
points sit just past their own range, e.g. "South of Bend").

Run it again only when a route is added or ODOT moves a report's limits:
  python3 scripts/build-routes.py [oregon-roads.json files ...]
"""
import json, math, os, sys, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.environ.get('HWY_CACHE', '/tmp/odot-hwy')
LAYER = 'https://gis.odot.state.or.us/arcgis1006/rest/services/agol/Highway_Network/MapServer/0/query'

WA_LAYER = 'https://data.wsdot.wa.gov/arcgis/rest/services/Shared/StateRoutes/MapServer/0/query'
# WSDOT reports each pass as one stretch with no limits given. These are the usual limits of its chain
# rules (I-90: Denny Creek mp 47 to Easton mp 70; US 2: west of the summit mp 58 to mp 72).
WA_LEGS = {'wa090': [(47, 70, 'WSDOT|Snoqualmie Pass I-90')], 'wa002': [(58, 72, 'WSDOT|Stevens Pass US 2')]}

BEND = (44.0582, -121.3153)
# Each route, Bend first: pieces of ODOT highways as (highway number, from, to). A from/to is a
# milepoint, or a place, which is put on the highway at its nearest point.
ROUTES = {
  # the usual way: US 97 to Crescent, the Crescent Cutoff Road (Klamath County) to OR 58 at milepost 72.9
  'eug58': [('004', BEND, 185.39), ('cutoff', None, None), ('018', 72.9, 'min')],
  'sal22': [('017', BEND, 'min'), ('016', 'max', ('end', '162', 'max')), ('162', 'max', 'min')],
  'alb20': [('017', BEND, 'min'), ('016', 'max', 'min')],
  'pdx26': [('004', BEND, ('end', '053', 'max')), ('053', 'max', 'min'), ('026', ('end', '053', 'min'), 'min')],
  'kla97': [('004', BEND, (42.2249, -121.7817))],
  'bach372': [('372', 'min', 'max')],
  'sea90': [('wa090', 2.0, 106.6)],    # Seattle (I-5) to Ellensburg
  'evt2': [('wa002', 'min', 99.9)],    # Everett to Leavenworth
}


def km(a, b):
  return math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 111.2 * math.cos(math.radians(a[0])))


def hwy(n):
  os.makedirs(CACHE, exist_ok=True)
  f = os.path.join(CACHE, f'{n}.json' if n.startswith('wa') else f'h{n}.json')
  if not os.path.exists(f):
    if n.startswith('wa'):  # WSDOT state routes, increasing direction, with milepoints
      q = urllib.parse.urlencode({'where': f"StateRouteNumber='{n[2:]}' AND (RelRouteType IS NULL OR RelRouteType='')",
        'returnM': 'true', 'outSR': 4326, 'geometryPrecision': 5, 'outFields': 'RouteID', 'f': 'json'})
      urllib.request.urlretrieve(f'{WA_LAYER}?{q}', f)
    else:
      q = urllib.parse.urlencode({'where': f"HWYNUMB='{n}' AND ST_HWY_SFX='00' AND RDWY_ID='1' AND MLGE_TYP='0'",
        'returnM': 'true', 'outSR': 4326, 'geometryPrecision': 5, 'outFields': 'HWYNAME', 'f': 'json'})
      urllib.request.urlretrieve(f'{LAYER}?{q}', f)
  d = json.load(open(f))
  pts = {}
  for ft in d['features']:
    for p in ft['geometry']['paths']:
      for lon, lat, m in p:
        if m is not None: pts[round(m, 3)] = (lat, lon)
  return sorted((m, ll) for m, ll in pts.items())  # [(M, (lat, lon))] in milepoint order


H = {}
def line(n):
  if n not in H: H[n] = hwy(n)
  return H[n]


def nearest(n, pt):
  return min(line(n), key=lambda v: km(v[1], pt))


def resolve(n, x):
  L = line(n)
  if x == 'min': return L[0][0]
  if x == 'max': return L[-1][0]
  if isinstance(x, tuple) and x[0] == 'end':
    other = line(x[1]); end = other[0] if x[2] == 'min' else other[-1]
    return nearest(n, end[1])[0]
  if isinstance(x, tuple): return nearest(n, x)[0]
  return x


def simplify(pts, tol):
  # Douglas-Peucker on (lat, lon) in degrees
  if len(pts) < 3: return pts
  a, b = pts[0][1], pts[-1][1]
  def dist(p):
    (y, x), (y1, x1), (y2, x2) = p[1], a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == dy == 0: return math.hypot(x - x1, y - y1)
    t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - x1 - t * dx, y - y1 - t * dy)
  i, dmax = max(((i, dist(p)) for i, p in enumerate(pts[1:-1], 1)), key=lambda v: v[1])
  if dmax < tol: return [pts[0], pts[-1]]
  return simplify(pts[:i + 1], tol)[:-1] + simplify(pts[i:], tol)


NONSTATE = 'https://gis.odot.state.or.us/arcgis1006/rest/services/agol/federal_aid_eligible_roads/MapServer/1/query'
def cutoff():
  # Crescent Cutoff Rd from ODOT's federal-aid roads layer (non-state), chained from US 97 west to OR 58
  f = os.path.join(CACHE, 'cutoff.json')
  if not os.path.exists(f):
    q = urllib.parse.urlencode({'where': "ROAD_NAME='CRESCENT CUTOFF RD' AND JRSDCT LIKE '%KLAMATH%'", 'outFields': 'ROAD_NAME',
      'returnGeometry': 'true', 'outSR': 4326, 'geometryPrecision': 5, 'f': 'json'})
    urllib.request.urlretrieve(f'{NONSTATE}?{q}', f)
  segs = [[(a[1], a[0]) for p in ft['geometry']['paths'] for a in p] for ft in json.load(open(f))['features'] if ft['attributes'].get('ROAD_NAME') == 'CRESCENT CUTOFF RD']
  line, used = [max([p for s in segs for p in (s[0], s[-1])], key=lambda p: p[1])], set()  # start at the east end, on US 97
  while True:
    nxt = None
    for i, s in enumerate(segs):
      if i in used: continue
      if km(s[0], line[-1]) < 0.01: nxt = (i, s); break
      if km(s[-1], line[-1]) < 0.01: nxt = (i, s[::-1]); break
    if not nxt: break
    used.add(nxt[0]); line += nxt[1][1:]
  return [(None, ll) for ll in line]


def main():
  # TripCheck drops a report now and then, so take every report from each file given (default: the
  # current one), keyed by highway and name
  files = sys.argv[1:] or [os.path.join(ROOT, 'site/data/oregon-roads.json')]
  reports = list({f"{r['hwy']}|{r['name']}": r for f in files for r in json.load(open(f))['reports']}.values())
  out = {}
  for rid, pieces in ROUTES.items():
    runs = []
    for n, a, b in pieces:
      joint = runs[-1]['pts'][-1] if runs else None
      if n == 'cutoff':  # a county road with no crew report
        L = cutoff()
        runs.append({'leg': None, 'pts': ([joint] if joint else []) + L})
        print(rid, 'Crescent Cutoff Rd', len(L), 'points', file=sys.stderr)
        continue
      ma, mb = resolve(n, a), resolve(n, b)
      lo, hi = min(ma, mb), max(ma, mb)
      L = [v for v in line(n) if lo - 1e-6 <= v[0] <= hi + 1e-6]
      if ma > mb: L.reverse()
      # the crew reports on this highway: the ones whose map point lies on it
      reps = list(WA_LEGS.get(n, []))
      for r in ([] if n.startswith('wa') else reports):
        if r.get('lat') is None or not r.get('mp'): continue
        m, ll = nearest(n, (r['lat'], r['lon']))
        if km(ll, (r['lat'], r['lon'])) > 1.5 or max(r['mp'] + [m]) < lo or min(r['mp'] + [m]) > hi: continue  # on this highway, and overlapping this piece
        reps.append((min(r['mp'] + [m]), max(r['mp'] + [m]), f"{r['hwy']}|{r['name']}"))
      def leg(m):
        hit = [k for s, e, k in reps if m is not None and s <= m <= e]
        return hit[0] if hit else None
      if joint: L.insert(0, joint)  # join this highway to the last one (e.g. through Sisters)
      cur = None
      for v in L:
        k = leg(v[0])
        if cur is None or cur['leg'] != k:
          if cur: cur['pts'].append(v)  # share the joint so the line has no gap
          cur = {'leg': k, 'pts': [v]}; runs.append(cur)
        else: cur['pts'].append(v)
      print(rid, n, round(ma, 2), '->', round(mb, 2), [k for *_, k in reps], file=sys.stderr)
    out[rid] = [{'leg': r['leg'], 'pts': [[round(ll[0], 5), round(ll[1], 5)] for _, ll in simplify(r['pts'], 0.0004)]}
                for r in runs if len(r['pts']) > 1]
  json.dump(out, open(os.path.join(ROOT, 'site/data/routes.json'), 'w'), separators=(',', ':'))
  print('points:', sum(len(r['pts']) for v in out.values() for r in v), file=sys.stderr)


main()
