import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const PROVINCE_ADMIN_LEVEL = '6';
const AUTONOMOUS_CITY_ISO = ['ES-CE', 'ES-ML'];
const PLACE_KINDS = ['city', 'town', 'village'];
const DETAIL = { tolerance: 0.004, decimals: 4 };
const OVERVIEW = { tolerance: 0.015, decimals: 3 };
const BBOX_DECIMALS = 4;
const OVERVIEW_MIN_STEPS = 40;

const overviewLevel = ([west, south, east, north]) => ({
  ...OVERVIEW,
  tolerance: Math.min(OVERVIEW.tolerance, Math.max(east - west, north - south) / OVERVIEW_MIN_STEPS),
});
const PLACE_DECIMALS = 5;

function parseArgs(argv) {
  const options = { pbfs: [], out: 'public/geodata', work: null };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--out') options.out = argv[++index];
    else if (flag === '--work') options.work = argv[++index];
    else options.pbfs.push(flag);
  }
  if (!options.pbfs.length) {
    throw new Error(
      'Usage: node scripts/build-geodata.mjs <spain-latest.osm.pbf> [canary-islands-latest.osm.pbf] [--out public/geodata] [--work <dir>]',
    );
  }
  return options;
}

function osmium(args, acceptedStatuses = [0]) {
  const result = spawnSync('osmium', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
  if (result.error) throw new Error(`Could not run osmium (${result.error.message}). Install osmium-tool.`);
  if (!acceptedStatuses.includes(result.status)) throw new Error(`osmium ${args[0]} failed:\n${result.stderr}`);
  return result.stdout;
}

function readGeoJsonSeq(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line.replace(/^\u001e/, '')));
}

const round = (value, decimals) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

function perpendicularDistance([x, y], [x1, y1], [x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function simplifyLine(points, tolerance) {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let farthest = -1;
    let maxDistance = 0;
    for (let index = first + 1; index < last; index++) {
      const distance = perpendicularDistance(points[index], points[first], points[last]);
      if (distance > maxDistance) {
        maxDistance = distance;
        farthest = index;
      }
    }
    if (farthest !== -1 && maxDistance > tolerance) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

function simplifyRing(ring, { tolerance, decimals }) {
  const open = ring.slice(0, -1);
  if (open.length < 3) return null;
  let split = 0;
  let maxDistance = -1;
  for (let index = 1; index < open.length; index++) {
    const distance = Math.hypot(open[index][0] - open[0][0], open[index][1] - open[0][1]);
    if (distance > maxDistance) {
      maxDistance = distance;
      split = index;
    }
  }
  const firstHalf = simplifyLine(open.slice(0, split + 1), tolerance);
  const secondHalf = simplifyLine([...open.slice(split), open[0]], tolerance);
  const simplified = [...firstHalf, ...secondHalf.slice(1)]
    .map(([lon, lat]) => [round(lon, decimals), round(lat, decimals)])
    .filter((point, index, all) => index === 0 || point[0] !== all[index - 1][0] || point[1] !== all[index - 1][1]);
  return simplified.length >= 4 ? simplified : null;
}

function polygonsOf(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function ringArea(ring) {
  let area = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    area += (ring[previous][0] - ring[index][0]) * (ring[previous][1] + ring[index][1]);
  }
  return Math.abs(area / 2);
}

function simplifyGeometry(geometry, level) {
  const polygons = polygonsOf(geometry);
  const simplified = polygons
    .map((polygon) => {
      const outer = simplifyRing(polygon[0], level);
      if (!outer) return null;
      const holes = polygon
        .slice(1)
        .map((ring) => simplifyRing(ring, level))
        .filter(Boolean);
      return [outer, ...holes];
    })
    .filter(Boolean);
  if (!simplified.length) {
    const largest = polygons.reduce((best, polygon) => (ringArea(polygon[0]) > ringArea(best[0]) ? polygon : best));
    const ring = largest[0].map(([lon, lat]) => [round(lon, level.decimals), round(lat, level.decimals)]);
    simplified.push([ring]);
  }
  return simplified.length === 1
    ? { type: 'Polygon', coordinates: simplified[0] }
    : { type: 'MultiPolygon', coordinates: simplified };
}

function bboxOf(geometry) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const polygon of polygonsOf(geometry)) {
    for (const [lon, lat] of polygon[0]) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  return [west, south, east, north];
}

function insideRing(lon, lat, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index];
    const [xj, yj] = ring[previous];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function insideGeometry(lon, lat, geometry) {
  return polygonsOf(geometry).some(
    (polygon) => insideRing(lon, lat, polygon[0]) && !polygon.slice(1).some((hole) => insideRing(lon, lat, hole)),
  );
}

function decodeOpl(value) {
  return value.replace(/%([0-9a-f]+)%/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)));
}

function relationTags(line) {
  if (!line.startsWith('r')) return null;
  const field = line.split(' ').find((part) => part.startsWith('T'));
  if (!field || field === 'T') return {};
  return Object.fromEntries(
    field
      .slice(1)
      .split(',')
      .map((pair) => pair.split('='))
      .map(([key, value]) => [decodeOpl(key), decodeOpl(value ?? '')]),
  );
}

function repairRelation(adminPbf, relationId, work) {
  const closure = join(work, `repair-${relationId}.osm.pbf`);
  osmium(['getid', '-r', adminPbf, `r${relationId}`, '-o', closure, '--overwrite'], [0, 1]);
  const lines = osmium(['cat', closure, '-f', 'opl']).split('\n').filter(Boolean);
  const presentWays = new Set(lines.filter((line) => line.startsWith('w')).map((line) => line.slice(1, line.indexOf(' '))));
  const repaired = lines.map((line) => {
    if (!line.startsWith(`r${relationId} `)) return line;
    return line
      .split(' ')
      .map((field) => {
        if (!field.startsWith('M')) return field;
        const members = field
          .slice(1)
          .split(',')
          .filter((member) => !member.startsWith('w') || presentWays.has(member.slice(1, member.indexOf('@'))));
        return `M${members.join(',')}`;
      })
      .join(' ');
  });
  const oplPath = join(work, `repair-${relationId}.opl`);
  writeFileSync(oplPath, `${repaired.join('\n')}\n`);
  const geojsonPath = join(work, `repair-${relationId}.geojsonseq`);
  osmium([
    'export', oplPath, '-f', 'geojsonseq', '--geometry-types=polygon', '--add-unique-id=type_id',
    '-x', 'print_record_separator=false', '-o', geojsonPath, '--overwrite',
  ]);
  return readGeoJsonSeq(geojsonPath).find((feature) => relationIdOf(feature) === relationId) ?? null;
}

function relationIdOf(feature) {
  const id = String(feature.id ?? feature.properties?.['@id'] ?? '');
  if (id.startsWith('r')) return Number(id.slice(1));
  if (id.startsWith('a')) {
    const areaId = Number(id.slice(1));
    return areaId % 2 === 1 ? (areaId - 1) / 2 : null;
  }
  return null;
}

function parsePopulation(value) {
  const population = Number.parseInt(value ?? '', 10);
  return Number.isFinite(population) ? population : null;
}

function main() {
  const startedAt = Date.now();
  const options = parseArgs(process.argv.slice(2));
  const pbfs = options.pbfs.map((path) => resolve(path));
  const out = resolve(options.out);
  const work = resolve(options.work ?? join(tmpdir(), 'eclipse-weather-geodata'));
  mkdirSync(work, { recursive: true });

  const timestamps = pbfs.map((pbf) => {
    const timestamp = osmium(['fileinfo', '-g', 'header.option.osmosis_replication_timestamp', pbf]).trim();
    if (!timestamp) throw new Error(`${basename(pbf)} has no osmosis_replication_timestamp in its header`);
    return timestamp;
  });
  const osmTimestamp = [...timestamps].sort()[0];
  const source = `Geofabrik ${pbfs.map((pbf) => basename(pbf).replace(/\.osm\.pbf$/, '')).join(' + ')}`;

  const filtered = (name, expressions) => {
    const parts = pbfs.map((pbf, index) => {
      const part = join(work, `${name}-${index}.osm.pbf`);
      osmium(['tags-filter', pbf, ...expressions, '-o', part, '--overwrite']);
      return part;
    });
    const merged = join(work, `${name}.osm.pbf`);
    osmium(['merge', ...parts, '-o', merged, '--overwrite']);
    return merged;
  };

  const adminPbf = filtered('admin', ['r/boundary=administrative']);
  const areasPath = join(work, 'admin.geojsonseq');
  osmium([
    'export', adminPbf, '-f', 'geojsonseq', '--geometry-types=polygon', '--add-unique-id=type_id',
    '-x', 'print_record_separator=false', '-o', areasPath, '--overwrite',
  ]);
  const oplPath = join(work, 'admin-relations.opl');
  osmium(['cat', adminPbf, '-t', 'relation', '-f', 'opl', '-o', oplPath, '--overwrite']);

  const placesPbf = filtered('places', [`n/place=${PLACE_KINDS.join(',')}`]);
  const placesPath = join(work, 'places.geojsonseq');
  osmium([
    'export', placesPbf, '-f', 'geojsonseq', '--geometry-types=point', '--add-unique-id=type_id',
    '-x', 'print_record_separator=false', '-o', placesPath, '--overwrite',
  ]);

  const isProvince = (tags) => {
    const iso = tags['ISO3166-2'] ?? '';
    if (tags.boundary !== 'administrative' || !tags.name) return false;
    if (tags.admin_level === PROVINCE_ADMIN_LEVEL) return iso.startsWith('ES-');
    return tags.admin_level === '4' && AUTONOMOUS_CITY_ISO.includes(iso);
  };
  const built = readGeoJsonSeq(areasPath)
    .map((feature) => ({ feature, id: relationIdOf(feature), tags: feature.properties ?? {} }))
    .filter(({ id, tags }) => id !== null && isProvince(tags));
  const builtIds = new Set(built.map(({ id }) => id));
  const repairedNames = [];
  for (const line of readFileSync(oplPath, 'utf8').split('\n')) {
    const tags = relationTags(line);
    if (!tags || !isProvince(tags)) continue;
    const id = Number(line.slice(1, line.indexOf(' ')));
    if (builtIds.has(id)) continue;
    const feature = repairRelation(adminPbf, id, work);
    if (!feature) throw new Error(`No polygon could be built for ${tags.name} (relation ${id}), even without its missing members`);
    built.push({ feature, id, tags: feature.properties ?? tags });
    repairedNames.push(tags.name);
  }
  const provinces = built
    .map(({ feature, id, tags }) => ({ id, name: tags.name, iso: tags['ISO3166-2'], geometry: feature.geometry, bbox: bboxOf(feature.geometry) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const placesByProvince = new Map(provinces.map((province) => [province.id, []]));
  let unassigned = 0;
  for (const feature of readGeoJsonSeq(placesPath)) {
    const tags = feature.properties ?? {};
    const id = String(feature.id ?? '');
    if (!id.startsWith('n') || !tags.name || !PLACE_KINDS.includes(tags.place)) continue;
    const [lon, lat] = feature.geometry.coordinates;
    const province = provinces.find(
      ({ bbox: [west, south, east, north], geometry }) =>
        lon >= west && lon <= east && lat >= south && lat <= north && insideGeometry(lon, lat, geometry),
    );
    if (!province) {
      unassigned++;
      continue;
    }
    placesByProvince.get(province.id).push({
      osmNodeId: Number(id.slice(1)),
      name: tags.name,
      lat: round(lat, PLACE_DECIMALS),
      lon: round(lon, PLACE_DECIMALS),
      kind: tags.place,
      population: parsePopulation(tags.population),
    });
  }

  const meta = { source, osmTimestamp, generatedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors' };
  rmSync(join(out, 'provinces'), { recursive: true, force: true });
  mkdirSync(join(out, 'provinces'), { recursive: true });
  const index = {
    meta,
    provinces: provinces.map((province) => ({
      id: province.id,
      name: province.name,
      iso: province.iso,
      bbox: province.bbox.map((value) => round(value, BBOX_DECIMALS)),
      places: placesByProvince.get(province.id).length,
    })),
  };
  for (const province of provinces) {
    const places = placesByProvince.get(province.id).sort((a, b) => a.osmNodeId - b.osmNodeId);
    writeFileSync(
      join(out, 'provinces', `${province.id}.json`),
      JSON.stringify({ id: province.id, name: province.name, outline: simplifyGeometry(province.geometry, DETAIL), places }),
    );
  }
  const overview = {
    osmTimestamp,
    provinces: provinces.map((province) => ({ id: province.id, name: province.name, outline: simplifyGeometry(province.geometry, overviewLevel(province.bbox)) })),
  };
  writeFileSync(join(out, 'overview.json'), JSON.stringify(overview));
  writeFileSync(join(out, 'index.json'), JSON.stringify(index));

  const files = readdirSync(join(out, 'provinces'));
  console.log(
    JSON.stringify({
      osmTimestamp,
      provinces: provinces.length,
      places: index.provinces.reduce((sum, province) => sum + province.places, 0),
      unassignedPlaces: unassigned,
      repairedProvinces: repairedNames,
      files: files.length + 2,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    }),
  );
}

main();
