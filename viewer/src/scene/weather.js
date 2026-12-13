import * as T from 'three';

export const DEFAULT_COORDS = Object.freeze({
  lat: 51.4779,
  lon: -0.0015,
});

export const SEASONS = Object.freeze(['summer', 'autumn', 'winter', 'spring']);

export const seasonPresets = Object.freeze({
  summer: {
    label: 'Summer',
    skyClear: 0xfdf8e4,
    edgeClear: 0xececd8,
    sunWarm: 0xff9b5c,
    sunNoon: 0xfff1d6,
    sunMultiplier: 1.06,
    ambientMultiplier: 1.03,
    hemiSky: 0xfff9ea,
    hemiGround: 0x84896e,
    particleColor: null,
    particleCount: 0,
  },
  autumn: {
    label: 'Autumn',
    skyClear: 0xfbf0db,
    edgeClear: 0xe8dfd0,
    sunWarm: 0xf78c4f,
    sunNoon: 0xffe2be,
    sunMultiplier: 0.96,
    ambientMultiplier: 0.98,
    hemiSky: 0xfff0dc,
    hemiGround: 0x82745f,
    particleColor: 0xc96f32,
    particleCount: 95,
  },
  winter: {
    label: 'Winter',
    skyClear: 0xeaf1f7,
    edgeClear: 0xd5e1eb,
    sunWarm: 0xf2a988,
    sunNoon: 0xf2f5ff,
    sunMultiplier: 0.88,
    ambientMultiplier: 0.92,
    hemiSky: 0xebf3fc,
    hemiGround: 0x6f7b78,
    particleColor: null,
    particleCount: 0,
  },
  spring: {
    label: 'Spring',
    skyClear: 0xf6faee,
    edgeClear: 0xe3efe0,
    sunWarm: 0xffa672,
    sunNoon: 0xfff2dc,
    sunMultiplier: 1.02,
    ambientMultiplier: 1.01,
    hemiSky: 0xf9fff2,
    hemiGround: 0x7a8a6c,
    particleColor: 0xf4cdd6,
    particleCount: 70,
  },
});

export const weatherPresets = Object.freeze({
  sunny: { sun: 1, ambient: 1, rain: 0, speed: 0, opacity: 0 },
  cloudy: { sun: .42, ambient: .78, rain: 0, speed: 0, opacity: 0 },
  'light-rain': { sun: .3, ambient: .69, rain: 650, speed: 12, opacity: .48 },
  'heavy-rain': { sun: .18, ambient: .58, rain: 1500, speed: 19, opacity: .66 },
  storm: { sun: .1, ambient: .47, rain: 2100, speed: 24, opacity: .78 },
});

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const mix = (a, b, amount) => a + (b - a) * amount;
const color = (a, b, amount) => new T.Color(a).lerp(new T.Color(b), amount);
const DEG = Math.PI / 180;

function presetFor(weather) {
  if (!Object.hasOwn(weatherPresets, weather)) throw new RangeError(`Unknown weather: ${weather}`);
  return weatherPresets[weather];
}

function parseDateValue(date) {
  if (date instanceof Date && !Number.isNaN(date.getTime())) return date;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  return new Date();
}

export function dayOfYear(date) {
  const d = parseDateValue(date);
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.max(1, Math.min(366, Math.floor((d - start) / 86400000)));
}

export function seasonFromDate(date = new Date(), lat = DEFAULT_COORDS.lat) {
  const d = parseDateValue(date);
  const month = d.getMonth() + 1; // 1..12
  const southern = Number(lat) < 0;
  if (month === 12 || month <= 2) return southern ? 'summer' : 'winter';
  if (month >= 3 && month <= 5) return southern ? 'autumn' : 'spring';
  if (month >= 6 && month <= 8) return southern ? 'winter' : 'summer';
  return southern ? 'spring' : 'autumn';
}

export function resolveSeason(mode = 'auto', date = new Date(), lat = DEFAULT_COORDS.lat) {
  if (!mode || mode === 'auto') return seasonFromDate(date, lat);
  if (!Object.hasOwn(seasonPresets, mode)) throw new RangeError(`Unknown season: ${mode}`);
  return mode;
}

export function defaultTimezoneOffsetHours(lon) {
  if (!Number.isFinite(lon)) return 0;
  // Nearest half-hour standard meridian.
  return Math.round((lon / 15) * 2) / 2;
}

export function sunTimesForDate(date = new Date(), lat = DEFAULT_COORDS.lat, lon = DEFAULT_COORDS.lon, tzOffsetHours = null) {
  const safeLat = clamp(Number.isFinite(lat) ? lat : DEFAULT_COORDS.lat, -89.9, 89.9);
  const safeLon = clamp(Number.isFinite(lon) ? lon : DEFAULT_COORDS.lon, -180, 180);
  const tz = Number.isFinite(tzOffsetHours) ? tzOffsetHours : defaultTimezoneOffsetHours(safeLon);
  const n = dayOfYear(date);
  const gamma = (2 * Math.PI / 365) * (n - 1);

  const declination =
    0.006918
    - 0.399912 * Math.cos(gamma)
    + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma)
    + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma)
    + 0.00148 * Math.sin(3 * gamma);

  const eqTimeMinutes = 229.18 * (
    0.000075
    + 0.001868 * Math.cos(gamma)
    - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma)
    - 0.040849 * Math.sin(2 * gamma)
  );

  const solarNoon = 12 - (safeLon - tz * 15) / 15 - eqTimeMinutes / 60;
  const latRad = safeLat * DEG;
  // Standard atmospheric refraction + solar radius (-0.833 deg)
  const cosH0 = (Math.sin(-0.833 * DEG) - Math.sin(latRad) * Math.sin(declination))
    / (Math.cos(latRad) * Math.cos(declination));

  if (cosH0 <= -1) {
    return {
      sunrise: 0, sunset: 24, solarNoon, dayLength: 24,
      declination, tzOffsetHours: tz, alwaysDay: true, alwaysNight: false,
    };
  }
  if (cosH0 >= 1) {
    return {
      sunrise: solarNoon, sunset: solarNoon, solarNoon, dayLength: 0,
      declination, tzOffsetHours: tz, alwaysDay: false, alwaysNight: true,
    };
  }

  const halfDayHours = (Math.acos(cosH0) / DEG) / 15;
  const sunrise = clamp(solarNoon - halfDayHours, 0, 24);
  const sunset = clamp(solarNoon + halfDayHours, 0, 24);
  return {
    sunrise,
    sunset,
    solarNoon,
    dayLength: sunset - sunrise,
    declination,
    tzOffsetHours: tz,
    alwaysDay: false,
    alwaysNight: false,
  };
}

export function formatTime(value) {
  if (!Number.isFinite(value)) throw new TypeError('Time must be a finite number');
  const minutes = ((Math.round(value * 60) % 1440) + 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

export function atmosphereAt(hour, weather, options = null) {
  if (!Number.isFinite(hour)) throw new TypeError('Time must be a finite number');
  const time = clamp(hour, 0, 24);
  const preset = presetFor(weather);

  const hasGeo = options && (options.date !== undefined || options.lat !== undefined || options.lon !== undefined);
  const lat = Number.isFinite(options?.lat) ? options.lat : DEFAULT_COORDS.lat;
  const lon = Number.isFinite(options?.lon) ? options.lon : DEFAULT_COORDS.lon;
  const season = options?.season
    ? resolveSeason(options.season, options.date, lat)
    : (hasGeo ? seasonFromDate(options.date, lat) : null);
  const seasonPreset = season ? seasonPresets[season] : null;

  let elevation;
  let sunPosition;
  let sunTimes = null;

  if (hasGeo) {
    sunTimes = sunTimesForDate(options.date, lat, lon, options.tzOffsetHours);
    const latRad = clamp(lat, -89.9, 89.9) * DEG;
    const hourAngle = (time - sunTimes.solarNoon) * 15 * DEG;
    const sinAlt = Math.sin(latRad) * Math.sin(sunTimes.declination)
      + Math.cos(latRad) * Math.cos(sunTimes.declination) * Math.cos(hourAngle);
    elevation = clamp(sinAlt, -1, 1);

    // Sun arc: east (+X / -X matching original viewer orientation), north (-Z) in Southern Hemisphere
    const cosAlt = Math.sqrt(Math.max(0, 1 - elevation * elevation));
    const northFactor = lat < 0 ? -1 : 1;
    const sunX = -Math.sin(hourAngle) * cosAlt * 34;
    const sunZ = northFactor * (Math.cos(hourAngle) * cosAlt * 22 + 6);
    const sunY = Math.max(1, Math.max(0, elevation) * 38);
    sunPosition = [sunX, sunY, sunZ];
  } else {
    elevation = Math.sin((time - 6) * Math.PI / 12);
    sunPosition = [Math.cos((time - 6) * Math.PI / 12) * -30, Math.max(1, Math.max(0, elevation) * 35), 17];
  }

  // Twilight extends below the horizon, keeping the transition continuous.
  const daylight = clamp((elevation + .18) / .55, 0, 1);
  const sunHeight = Math.max(0, elevation);
  const cloud = 1 - preset.ambient;
  const twilight = (1 - T.MathUtils.smoothstep(Math.abs(elevation), .02, .38)) *
    mix(.8, 1, daylight) * (1 - cloud * .45);

  const skyBase = seasonPreset ? seasonPreset.skyClear : 0xfaf8ea;
  const edgeBase = seasonPreset ? seasonPreset.edgeClear : 0xe8ebdf;
  const sunWarm = seasonPreset ? seasonPreset.sunWarm : 0xff9f68;
  const sunNoon = seasonPreset ? seasonPreset.sunNoon : 0xffecd3;
  const sunMult = seasonPreset ? seasonPreset.sunMultiplier : 1;
  const ambMult = seasonPreset ? seasonPreset.ambientMultiplier : 1;

  const skyDay = color(skyBase, 0xa8b5bd, clamp(cloud * 1.8, 0, 1));
  const edgeDay = color(edgeBase, 0x8798a4, clamp(cloud * 1.8, 0, 1));
  return {
    season: season ?? 'spring',
    sunTimes,
    hemisphereIntensity: mix(.20, 2.25 * preset.ambient * ambMult, daylight),
    hemisphereSkyColor: new T.Color(seasonPreset ? seasonPreset.hemiSky : 0xfffaf0),
    hemisphereGroundColor: new T.Color(seasonPreset ? seasonPreset.hemiGround : 0x7d8470),
    roomLightLevel: weather === 'storm' ? 1 : 1 - T.MathUtils.smoothstep(daylight, .3, .7),
    sunIntensity: 2.15 * preset.sun * sunMult * Math.pow(sunHeight, .55),
    sunColor: color(sunWarm, sunNoon, clamp(sunHeight * 3, 0, 1)),
    sunPosition,
    skyCenter: color(0x111c34, skyDay, daylight).lerp(new T.Color(0xffa455), twilight * .8),
    skyEdge: color(0x1a2941, edgeDay, daylight).lerp(new T.Color(0xef713d), twilight * .95),
  };
}

// Two brief flashes, repeated infrequently. No shadow-map updates are needed.
export function stormFlash(seconds) {
  const phase = ((seconds % 9) + 9) % 9;
  if (phase >= 5 && phase < 5.09) return 1.8;
  if (phase >= 5.2 && phase < 5.34) return 1.2;
  return 0;
}

export function createWeatherEffects(scene, random = Math.random) {
  let rain = null;
  let seasonalParticles = null;
  let currentSeason = 'summer';
  let preset = weatherPresets.sunny;
  let kind = 'sunny';
  let elapsed = 0;
  const flash = new T.HemisphereLight(0xc9dcff, 0x637b9a, 0);
  scene.add(flash);

  function disposeRain() {
    if (!rain) return;
    scene.remove(rain);
    rain.geometry.dispose();
    rain.material.dispose();
    rain = null;
  }

  function disposeSeasonalParticles() {
    if (!seasonalParticles) return;
    scene.remove(seasonalParticles);
    seasonalParticles.geometry.dispose();
    seasonalParticles.material.dispose();
    seasonalParticles = null;
  }

  function rebuildSeasonalParticles() {
    disposeSeasonalParticles();
    if (preset.rain) return;
    const sp = seasonPresets[currentSeason];
    if (!sp?.particleCount) return;
    const positions = new Float32Array(sp.particleCount * 3);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = random() * 44 - 22;
      positions[i + 1] = random() * 14 + 0.5;
      positions[i + 2] = random() * 54 - 30;
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
    const material = new T.PointsMaterial({
      color: sp.particleColor,
      size: currentSeason === 'autumn' ? 0.24 : 0.16,
      transparent: true,
      opacity: currentSeason === 'autumn' ? 0.78 : 0.62,
      depthWrite: false,
    });
    seasonalParticles = new T.Points(geometry, material);
    seasonalParticles.frustumCulled = false;
    seasonalParticles.name = 'Seasonal particles';
    scene.add(seasonalParticles);
  }

  function setSeason(season) {
    if (!Object.hasOwn(seasonPresets, season)) throw new RangeError(`Unknown season: ${season}`);
    if (currentSeason === season && (seasonalParticles || !seasonPresets[season].particleCount || preset.rain)) return;
    currentSeason = season;
    rebuildSeasonalParticles();
  }

  function setWeather(value) {
    preset = presetFor(value);
    kind = value;
    elapsed = 0;
    flash.intensity = 0;
    disposeRain();
    if (!preset.rain) {
      rebuildSeasonalParticles();
      return;
    }
    disposeSeasonalParticles();
    const positions = new Float32Array(preset.rain * 6);
    for (let i = 0; i < positions.length; i += 6) {
      const x = random() * 64 - 32, y = random() * 34, z = random() * 76 - 48;
      positions.set([x, y, z, x - .12, y - .9, z], i);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
    const material = new T.LineBasicMaterial({ color: 0xd7e8f4, transparent: true, opacity: preset.opacity, depthWrite: false });
    rain = new T.LineSegments(geometry, material);
    rain.frustumCulled = false;
    rain.name = 'Weather rain';
    scene.add(rain);
  }

  function update(delta) {
    const dt = clamp(Number.isFinite(delta) ? delta : 0, 0, .1);
    elapsed += dt;
    if (rain) {
      const positions = rain.geometry.attributes.position;
      for (let i = 0; i < positions.count; i += 2) {
        let y = positions.getY(i) - preset.speed * dt;
        if (y < 0) y += 34;
        positions.setY(i, y);
        positions.setY(i + 1, y - .9);
      }
      positions.needsUpdate = true;
      flash.intensity = kind === 'storm' ? stormFlash(elapsed) : 0;
      return;
    }
    if (seasonalParticles) {
      const positions = seasonalParticles.geometry.attributes.position;
      const fallSpeed = currentSeason === 'autumn' ? 1.15 : 0.65;
      for (let i = 0; i < positions.count; i++) {
        let x = positions.getX(i) + Math.sin(elapsed * 1.4 + i) * 0.45 * dt;
        let y = positions.getY(i) - fallSpeed * dt;
        if (y < 0.2) y += 14;
        if (x > 22) x -= 44;
        else if (x < -22) x += 44;
        positions.setXYZ(i, x, y, positions.getZ(i));
      }
      positions.needsUpdate = true;
    }
  }

  return {
    setWeather,
    setSeason,
    update,
    get active() { return Boolean(rain || seasonalParticles); },
    dispose() { disposeRain(); disposeSeasonalParticles(); scene.remove(flash); },
  };
}
