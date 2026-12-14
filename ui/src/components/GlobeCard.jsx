import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Globe from "react-globe.gl";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { cubeSatModel } from "../data/cubeSatModel";


const POLYTECH_HTML_DATA = [
  { lat: 60.01, lng: 30.38, label: "SPbPU", id: "spbpu" },
];

// --------------------
// Utils
// --------------------
function validLatLon(lat, lon) {
  return lat != null && lon != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))
    && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180;
}

function splitByDateline(points) {
  const segs = [];
  let cur = [];
  let prevLng = null;

  for (const p of points) {
    if (!validLatLon(p.lat, p.lon)) continue;
    const lat = Number(p.lat);
    const lng = Number(p.lon);

    if (prevLng !== null) {
      const d = Math.abs(lng - prevLng);
      if (d > 180) {
        if (cur.length >= 2) segs.push(cur);
        cur = [];
      }
    }

    cur.push({ lat, lng, ts_utc: p.ts_utc });
    prevLng = lng;
  }

  if (cur.length >= 2) segs.push(cur);
  return segs;
}

function llToXyz(lat, lng, r) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);

  const x = -Math.sin(phi) * Math.cos(theta);
  const z = Math.sin(phi) * Math.sin(theta);
  const y = Math.cos(phi);

  return new THREE.Vector3(x * r, y * r, z * r);
}

function makeDashedLine(segment, r, color = "#724796", opacity = 0.95) {
  const verts = [];
  for (const p of segment) {
    const v = llToXyz(p.lat, p.lng, r);
    verts.push(v.x, v.y, v.z);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geom.computeBoundingSphere();

  const mat = new THREE.LineDashedMaterial({
    color,
    dashSize: r * 0.02,
    gapSize: r * 0.012,
    transparent: true,
    opacity
  });

  const line = new THREE.Line(geom, mat);
  line.computeLineDistances();
  return line;
}

function hexToRgb(hex) {
  const h = String(hex || "#9460b8").replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
  return {
    r: parseInt(full.slice(0, 2), 16) || 0,
    g: parseInt(full.slice(2, 4), 16) || 0,
    b: parseInt(full.slice(4, 6), 16) || 0,
  };
}

function mixRgb(a, b, t) {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

function rgbToHex({ r, g, b }) {
  const c = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Градиент вдоль трека: прошлое темнее, «сейчас» ярче — разные КА не сливаются. */
function makeGradientTrack(segment, r, baseColor, { chunks = 24 } = {}) {
  if (!segment || segment.length < 2) return [];
  const base = hexToRgb(baseColor);
  const dark = mixRgb(base, { r: 12, g: 8, b: 24 }, 0.55);
  const bright = mixRgb(base, { r: 255, g: 255, b: 255 }, 0.28);
  const nChunks = Math.min(chunks, segment.length - 1);
  const step = Math.max(1, Math.floor((segment.length - 1) / nChunks));
  const lines = [];
  for (let i = 0; i < segment.length - 1; i += step) {
    const j = Math.min(segment.length - 1, i + step);
    const t = ((i + j) / 2) / (segment.length - 1);
    lines.push(
      makeDashedLine(
        segment.slice(i, j + 1),
        r,
        rgbToHex(mixRgb(dark, bright, t)),
        0.28 + 0.72 * t
      )
    );
  }
  return lines;
}

function makeSatelliteModel(name, position, size, archived = false) {
  const guideLight = new THREE.Vector3(0.35, 0.7, 0.65).normalize();
  const parts = cubeSatModel(name).map(({ size: dimensions, position: offset, color }) => {
    const geometry = new THREE.BoxGeometry(...dimensions);
    const normals = geometry.getAttribute("normal");
    const colors = new Float32Array(normals.count * 3);
    const baseColor = new THREE.Color(color);
    if (archived) baseColor.lerp(new THREE.Color("#93869a"), 0.2);
    const shaded = new THREE.Color();
    const normal = new THREE.Vector3();
    for (let i = 0; i < normals.count; i++) {
      normal.fromBufferAttribute(normals, i);
      const brightness = 0.56 + 0.44 * Math.max(0, guideLight.dot(normal));
      shaded.copy(baseColor).multiplyScalar(brightness).toArray(colors, i * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.translate(...offset);
    return geometry;
  });
  const geometry = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  const model = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true }));
  model.name = name;
  model.position.copy(position);
  model.scale.setScalar(size);
  model.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), position.clone().normalize());
  model.rotateY(0.58);
  model.rotateX(-0.4);
  model.rotateZ(-0.22);
  return model;
}

// --------------------
// Sun dir (простая аппроксимация)
// --------------------
function dayOfYearUTC(d) {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const cur = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.floor((cur - start) / 86400000) + 1;
}
function sunDirectionFromDate(d) {
  const doy = dayOfYearUTC(d);
  const decl = 23.44 * Math.sin(((2 * Math.PI) / 365) * (doy - 81));

  const utcHours = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const subLon = (12 - utcHours) * 15;
  const subLat = decl;

  const v = llToXyz(subLat, subLon, 1);
  v.normalize();
  return v;
}

// --------------------
// Countries labels
// --------------------
function roughCentroid(feature) {
  const geom = feature?.geometry;
  if (!geom) return null;

  const points = [];
  const walk = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number") {
      if (coords.length >= 2 && isNum(coords[0]) && isNum(coords[1])) points.push(coords);
      return;
    }
    for (const c of coords) walk(c);
  };

  walk(geom.coordinates);
  if (!points.length) return null;

  let sumLat = 0,
    sumLng = 0;
  for (const [lng, lat] of points) {
    sumLat += lat;
    sumLng += lng;
  }
  return { lat: sumLat / points.length, lng: sumLng / points.length };
}

// --------------------
// Simple “beam + footprint annulus”
// --------------------
function makeBeamCone({ height, baseRadius, color = "#724796" }) {
  const geom = new THREE.ConeGeometry(baseRadius, height, 48, 1, true);
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide
  });
  const cone = new THREE.Mesh(geom, mat);
  return cone;
}

function makeFootprintAnnulus({ radiusOuter, radiusInner, color = "#724796" }) {
  const geom = new THREE.RingGeometry(radiusInner, radiusOuter, 96, 1);
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geom, mat);
  return { mesh, mat };
}

function makeSpotLight({ intensity = 1.6, angle = Math.PI / 7, distance = 800 }) {
  const light = new THREE.SpotLight(0x724796, intensity, distance, angle, 0.75, 1.0);
  light.castShadow = false;
  return light;
}

/* Высоты орбит спутников Polytech Universe (км) — оценочные.
 * Чем выше орбита — тем шире зона радиовидимости. */
const ORBIT_ALT_KM = {
  "Polytech_Universe-1": 530,
  "Polytech_Universe-2": 540,
  "Polytech_Universe-3": 565,
  "Polytech_Universe-4": 575,
  "Polytech_Universe-5": 575,
  "Polytech_Universe-6": 580,
};
export function orbitAltKmForSat(name) {
  return ORBIT_ALT_KM[name] ?? 565;
}

/* Зона покрытия (footprint) масштабируется по высоте орбиты + локальной
 * "выпуклости" Земли. На 565 км — base 0.24, на 530 км — чуть меньше,
 * на 580 — чуть больше. Шкала специально консервативная (от 0.18 до 0.28). */
export function footprintScaleByAlt(altKm) {
  const norm = Math.max(0.0, Math.min(1.0, (altKm - 480) / 200));
  return 0.18 + norm * 0.10;
}

/* Зависимость наземного радиуса (метры) для 2D-карты от высоты орбиты.
 * Эмпирически: ~ 1900 km на 500 км, ~ 2400 km на 600 км. */
export function coverageRadiusMeters(altKm) {
  const km = 1700 + (altKm - 500) * 7;  // 500 → 1700 km, 600 → 2400 km
  return km * 1000;
}

export default function GlobeCard({
  sat,
  orbitError,
  orbitData: orbit = null,
  multiOrbitData = {},
  mapSats = new Set(),
  fleetColorMap = {},
  deadSatellites = {},
  onSatelliteClick,
  focusTarget = null,
  receivedPoints = [],
}) {
  const globeRef = useRef(null);
  const overlayRef = useRef(new THREE.Group());
  const lightsRef = useRef({ ambient: null, sun: null });

  // Размер холста. react-globe.gl без явных width/height рисует canvas
  // размером с окно браузера; контейнер его обрезает, и центр Земли уезжает
  // в правый нижний угол. Поэтому меряем .globe-inner и передаём размеры явно.
  const innerRef = useRef(null);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) {
        setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const beamRef = useRef({
    spot: null,
    target: null
  });

  // true once the THREE.js scene is ready — guards the orbit drawing effect
  const [globeReady, setGlobeReady] = useState(false);

  const [countryLabels, setCountryLabels] = useState([]);
  const [showCountryLabels, setShowCountryLabels] = useState(false);
  // Состояние и ref'ы для модального оверлея НИКа
  const [nikOverlayOpen, setNikOverlayOpen] = useState(false);

  const polytechHtmlElFn = useCallback((d) => {
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "position:relative;cursor:pointer;";

    const icon = document.createElement("img");
    icon.src = "/spbpu-logo.png";
    icon.style.cssText = "width:30px;height:30px;border-radius:6px;display:block;box-shadow:0 0 12px rgba(114,71,150,0.7);";
    wrapper.appendChild(icon);

    wrapper.addEventListener("click", (e) => {
      e.stopPropagation();
      setNikOverlayOpen((v) => !v);
    });

    return wrapper;
  }, []);

  const onSatClickRef = useRef(onSatelliteClick);
  onSatClickRef.current = onSatelliteClick;

  const track = useMemo(() => orbit?.track ?? [], [orbit]);
  const current = useMemo(() => orbit?.current ?? null, [orbit]);
  const segments = useMemo(() => splitByDateline(track), [track]);

  // ---- load countries
  useEffect(() => {
    let alive = true;
    const url =
      "https://raw.githubusercontent.com/holtzy/D3-graph-gallery/master/DATA/world.geojson";

    fetch(url)
      .then((r) => r.json())
      .then((geo) => {
        if (!alive) return;
        const feats = Array.isArray(geo?.features) ? geo.features : [];
        const labels = feats
          .map((f) => {
            const c = roughCentroid(f);
            const name = f?.properties?.name || f?.properties?.NAME || f?.properties?.admin || "";
            if (!c || !name) return null;
            return { ...c, name };
          })
          .filter(Boolean);
        setCountryLabels(labels);
      })
      .catch(() => alive && setCountryLabels([]));

    return () => {
      alive = false;
    };
  }, []);

  // ---- scene init (space bg, sun light, WASD, labels, + raise planet)
  useEffect(() => {
    let stop = false;
    let cleanup = null;

    const initWhenReady = () => {
      if (stop) return;

      const g = globeRef.current;
      if (!g) return requestAnimationFrame(initWhenReady);

      const scene = g.scene?.();
      const controls = g.controls?.();
      const camera = g.camera?.();
      if (!scene || !controls || !camera) return requestAnimationFrame(initWhenReady);

      // overlay once — and signal that the scene is ready for orbit drawing
      if (!scene.children.includes(overlayRef.current)) scene.add(overlayRef.current);
      setGlobeReady(true);

      // space background
      if (!scene.userData.__spaceBgLoaded) {
        scene.userData.__spaceBgLoaded = true;
        const loader = new THREE.TextureLoader();
        loader.load(
          "https://unpkg.com/three-globe/example/img/night-sky.png",
          (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            scene.background = tex;
          },
          undefined,
          () => {}
        );
      }

      // lights once
      if (!lightsRef.current.ambient) {
        const ambient = new THREE.AmbientLight(0xffffff, 0.22);
        const sun = new THREE.DirectionalLight(0xffffff, 1.25);
        sun.position.set(650, 0, 0);
        scene.add(ambient);
        scene.add(sun);
        lightsRef.current = { ambient, sun };
      }

      // update sun every 8s
      const updateSun = () => {
        const v = sunDirectionFromDate(new Date());
        const dist = 750;
        const sun = lightsRef.current.sun;
        if (!sun) return;
        sun.position.set(v.x * dist, v.y * dist, v.z * dist);
        sun.lookAt(0, 0, 0);
      };
      updateSun();
      const sunTimer = setInterval(updateSun, 8000);

      // emissive night map (optional)
      try {
        if (typeof g.globeMaterial === "function") {
          const loader = new THREE.TextureLoader();
          loader.load(
            "https://unpkg.com/three-globe/example/img/earth-night.jpg",
            (nightTex) => {
              nightTex.colorSpace = THREE.SRGBColorSpace;
              const mat = g.globeMaterial();
              if (mat) {
                mat.emissive = new THREE.Color(0xffffff);
                mat.emissiveMap = nightTex;
                mat.emissiveIntensity = 0.9;
                mat.needsUpdate = true;
              }
            },
            undefined,
            () => {}
          );
        }
      } catch {}

      // Центрируем планету в кадре (раньше target.y=0.22 «поднимал» Землю
      // и в широкой панели она уезжала вбок).
      controls.target.set(0, 0, 0);
      if (Number.isFinite(camera.position.length()) && camera.position.length() > 0) {
        // Не трогаем дистанцию — только смотрим в центр сферы.
        camera.lookAt(0, 0, 0);
      }
      controls.update();
      try {
        // Стартовый ракурс: чуть сбоку и сверху, Земля по центру.
        g.pointOfView({ lat: 25, lng: 30, altitude: 2.35 }, 0);
      } catch {}

      // keyboard controls — use THREE.Spherical directly because
      // rotateLeft/rotateUp/dollyIn are private in bundled OrbitControls
      const onKeyDown = (e) => {
        const rot  = 0.085;
        const zoom = 0.11;

        const cam  = camera;
        const ctrl = controls;
        const sph  = new THREE.Spherical().setFromVector3(
          cam.position.clone().sub(ctrl.target)
        );

        switch (e.key) {
          case "ArrowLeft":  case "a": case "A":
            sph.theta -= rot; break;
          case "ArrowRight": case "d": case "D":
            sph.theta += rot; break;
          case "ArrowUp":    case "w": case "W":
            sph.phi = Math.max(0.05, sph.phi - rot); break;
          case "ArrowDown":  case "s": case "S":
            sph.phi = Math.min(Math.PI - 0.05, sph.phi + rot); break;
          case "+": case "=":
            sph.radius = Math.max(ctrl.minDistance || 110, sph.radius * (1 - zoom)); break;
          case "-": case "_":
            sph.radius = Math.min(ctrl.maxDistance || 5000, sph.radius * (1 + zoom)); break;
          default:
            return;
        }

        cam.position.copy(ctrl.target).add(
          new THREE.Vector3().setFromSpherical(sph)
        );
        ctrl.update();
        e.preventDefault();
      };
      window.addEventListener("keydown", onKeyDown, { passive: false });

      // labels on zoom
      const onControlsChange = () => {
        const dist = controls?.object?.position?.length?.() ?? 9999;
        setShowCountryLabels(dist < 260);
      };
      onControlsChange();
      controls.addEventListener?.("change", onControlsChange);

      cleanup = () => {
        clearInterval(sunTimer);
        window.removeEventListener("keydown", onKeyDown);
        controls.removeEventListener?.("change", onControlsChange);
      };
    };

    initWhenReady();

    return () => {
      stop = true;
      if (cleanup) cleanup();
    };
  }, []);

  // ---- draw orbit overlays + simplified beam + annulus footprint
  // globeReady is in deps so this re-runs once the scene is initialized,
  // even if orbit data arrived first (race condition fix)
  useEffect(() => {
    if (!globeReady) return;          // wait for THREE.js scene
    const g = globeRef.current;
    if (!g) return;

    const scene = g.scene?.();
    if (!scene) return;

    const R0 = typeof g.getGlobeRadius === "function" ? g.getGlobeRadius() : 100;
    let cleanupRaf = null;

    const grp = overlayRef.current;
    const satelliteModels = [];

    // orbit track — градиент по цвету выбранного КА
    const trackR = R0 * 1.01;
    const primaryTrackColor = fleetColorMap[sat] || "#9460b8";
    for (const seg of segments) {
      for (const line of makeGradientTrack(seg, trackR, primaryTrackColor)) grp.add(line);
    }

    // satellite + simplified beam
    if (current && validLatLon(current.lat, current.lon)) {
      const lat = Number(current.lat);
      const lng = Number(current.lon);

      // A small visual offset keeps all faces of the model above the globe.
      const rSurface = R0 * 1.01;
      const rSat = R0 * 1.065;

      const satPos = llToXyz(lat, lng, rSat);
      const groundPos = llToXyz(lat, lng, rSurface);

      const model = makeSatelliteModel(sat, satPos, R0 * 0.16);
      satelliteModels.push(model);
      grp.add(model);

      // footprint sizes — масштаб зависит от высоты орбиты
      const altKm = orbitAltKmForSat(sat);
      const footprintOuter = R0 * footprintScaleByAlt(altKm);
      const blindInner = footprintOuter * 0.38;

      // beam cone: wide end on Earth, narrow end at the satellite
      const height = Math.max(0.001, rSat - rSurface);
      const cone = makeBeamCone({ height, baseRadius: footprintOuter, color: "#724796" });

      // place at mid and point down
      const midPos = satPos.clone().add(groundPos).multiplyScalar(0.5);
      cone.position.copy(midPos);

      const dirUp = satPos.clone().normalize();
      const upY = new THREE.Vector3(0, 1, 0);
      cone.quaternion.setFromUnitVectors(upY, dirUp);

      grp.add(cone);

      // footprint ring
      const { mesh: ring, mat: ringMat } = makeFootprintAnnulus({
        radiusOuter: footprintOuter,
        radiusInner: blindInner,
        color: "#724796"
      });

      ring.position.copy(groundPos.clone().multiplyScalar(1.002));

      // align ring plane to sphere tangent
      const outward = groundPos.clone().normalize();
      const zAxis = new THREE.Vector3(0, 0, 1);
      ring.quaternion.setFromUnitVectors(zAxis, outward);

      grp.add(ring);

      // spotlight (optional)
      const angle = Math.min(Math.PI / 6.5, Math.atan(footprintOuter / height) * 1.05);
      const spot = makeSpotLight({ intensity: 1.6, angle, distance: height * 2.2 });
      spot.position.copy(satPos);

      const targetObj = new THREE.Object3D();
      targetObj.position.copy(groundPos);
      scene.add(targetObj);
      spot.target = targetObj;

      scene.add(spot);
      beamRef.current.spot = spot;
      beamRef.current.target = targetObj;

      // very subtle breathing for ring only
      let raf = 0;
      const t0 = performance.now();
      const animate = () => {
        const t = (performance.now() - t0) / 1000;
        ringMat.opacity = 0.48 + 0.06 * (0.5 + 0.5 * Math.sin(t * 1.2));
        raf = requestAnimationFrame(animate);
      };
      raf = requestAnimationFrame(animate);

      // POV — только если нет внешнего focusTarget (легенда сама ведёт камеру)
      if (!focusTarget?.name) {
        try {
          g.pointOfView({ lat, lng, altitude: 2.2 }, 600);
        } catch {}
      }

      cleanupRaf = () => cancelAnimationFrame(raf);
    }

    // Draw other fleet satellites (not the primary one which is drawn above)
    for (const [satName, oData] of Object.entries(multiOrbitData)) {
      if (!mapSats.has(satName)) continue;
      if (satName === sat) continue;
      const isDead = !!deadSatellites[satName];
      const color = fleetColorMap[satName] || "#9460b8";
      if (!isDead) {
        for (const seg of splitByDateline(oData?.track ?? [])) {
          for (const line of makeGradientTrack(seg, trackR, color)) grp.add(line);
        }
      }

      const extraCur = oData?.current;
      if (extraCur && validLatLon(extraCur.lat, extraCur.lon)) {
        const rSurface2 = R0 * 1.01;
        const rSat2 = R0 * 1.065;
        const ePos = llToXyz(Number(extraCur.lat), Number(extraCur.lon), rSat2);
        const model = makeSatelliteModel(satName, ePos, R0 * (isDead ? 0.13 : 0.15), isDead);
        satelliteModels.push(model);
        grp.add(model);
        if (isDead) continue;

        const groundPos2 = llToXyz(Number(extraCur.lat), Number(extraCur.lon), rSurface2);
        const groundFootprint = R0 * footprintScaleByAlt(orbitAltKmForSat(satName));
        const height2 = rSat2 - rSurface2;
        const cone2 = makeBeamCone({ height: height2, baseRadius: groundFootprint, color });
        cone2.material.opacity = 0.14;
        cone2.position.copy(ePos.clone().add(groundPos2).multiplyScalar(0.5));
        cone2.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ePos.clone().normalize());
        grp.add(cone2);

        const blindInner = groundFootprint * 0.38;
        const { mesh: ring2 } = makeFootprintAnnulus({
          radiusOuter: groundFootprint,
          radiusInner: blindInner,
          color,
        });
        ring2.position.copy(groundPos2.clone().multiplyScalar(1.002));
        const outward2 = groundPos2.clone().normalize();
        ring2.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), outward2);
        ring2.material.opacity = 0.32;
        grp.add(ring2);
      }
    }

    // Click handler for satellites
    const onClick = (e) => {
      const g = globeRef.current;
      if (!g) return;
      const renderer = g.renderer?.();
      const camera = g.camera?.();
      if (!renderer || !camera) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(mouse, camera);
      const hit = raycaster.intersectObjects(satelliteModels, false)[0];
      if (!hit) return;

      // A model on the far side must not intercept clicks through the globe.
      const surface = raycaster.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), R0), new THREE.Vector3());
      if (!surface || hit.distance < surface.distanceTo(raycaster.ray.origin)) {
        onSatClickRef.current?.(hit.object.name);
      }
    };

    const canvas = globeRef.current?.renderer?.()?.domElement;
    if (canvas) canvas.addEventListener("click", onClick);

    return () => {
      if (cleanupRaf) cleanupRaf();
      if (canvas) canvas.removeEventListener("click", onClick);
      grp.traverse((object) => {
        object.geometry?.dispose();
        object.material?.dispose();
      });
      grp.clear();
      if (beamRef.current.spot) scene.remove(beamRef.current.spot);
      if (beamRef.current.target) scene.remove(beamRef.current.target);
      beamRef.current.spot = null;
      beamRef.current.target = null;
    };
  }, [segments, current, globeReady, multiOrbitData, mapSats, fleetColorMap, sat, deadSatellites, focusTarget]);

  // Легенда / внешний клик — плавно переносим камеру на выбранный КА
  useEffect(() => {
    if (!focusTarget?.name || !globeReady) return;
    const g = globeRef.current;
    if (!g?.pointOfView) return;
    const oData =
      (focusTarget.name === sat ? orbit : null) ||
      multiOrbitData[focusTarget.name] ||
      deadSatellites[focusTarget.name];
    const cur = oData?.current;
    if (!cur || !validLatLon(cur.lat, cur.lon)) return;
    try {
      g.pointOfView(
        { lat: Number(cur.lat), lng: Number(cur.lon), altitude: 1.85 },
        900
      );
    } catch {}
  }, [focusTarget, globeReady, multiOrbitData, sat, orbit, deadSatellites]);

  // -------------------------
  // UI sizing (вынесено в константы, чтобы проще править)
  // -------------------------
  // Хочешь ещё выше — поставь 86vh / 90vh
  const CARD_HEIGHT = "82vh";
  const CARD_MIN_H = 760;

  const rxPoints = useMemo(() => {
    const out = [];
    for (const p of receivedPoints ?? []) {
      if (!validLatLon(p.lat, p.lon)) continue;
      out.push({ lat: Number(p.lat), lon: Number(p.lon) });
      if (out.length >= 400) break;
    }
    return out;
  }, [receivedPoints]);

  // Высота внутреннего контейнера = card - шапка
  const INNER_HEIGHT = "calc(82vh - 60px)";
  const INNER_MIN_H = 680;

  return (
    <div className="globe-card" style={{ height: CARD_HEIGHT, minHeight: CARD_MIN_H }}>
      <div className="card-header">
        <span className="card-title">🌍 Orbit Ground Track (TLE/SGP4) — 3D Globe</span>
        <span className="card-meta">
          {orbitError
            ? <span style={{ color: "var(--red)" }}>Orbit error: {orbitError}</span>
            : `${track.length} pts · WASD/Arrows rotate · +/- zoom`}
        </span>
      </div>

      <div
        ref={innerRef}
        className="globe-inner"
        style={{ height: INNER_HEIGHT, minHeight: INNER_MIN_H }}
      >
        {canvasSize.w > 0 && canvasSize.h > 0 && (
        <Globe
          ref={globeRef}
          width={canvasSize.w}
          height={canvasSize.h}
          backgroundColor="rgba(0,0,0,1)"
          globeImageUrl="https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg"
          bumpImageUrl="https://unpkg.com/three-globe/example/img/earth-topology.png"
          showAtmosphere={true}
          atmosphereColor="#9460b8"
          atmosphereAltitude={0.12}
          // labels (страны)
          labelsData={showCountryLabels ? countryLabels : []}
          labelLat={(d) => d.lat}
          labelLng={(d) => d.lng}
          labelText={(d) => d.name}
          labelSize={0.9}
          labelDotRadius={0.15}
          labelAltitude={0.01}
          // SPbPU interactive marker
          htmlElementsData={POLYTECH_HTML_DATA}
          htmlLat={(d) => d.lat}
          htmlLng={(d) => d.lng}
          htmlAltitude={0.005}
          htmlElement={polytechHtmlElFn}
          htmlElementVisibilityModifier={(el, isVisible) => {
            el.style.opacity = isVisible ? "1" : "0";
            el.style.pointerEvents = isVisible ? "auto" : "none";
          }}
          pointsData={rxPoints}
          pointLat={(d) => d.lat}
          pointLng={(d) => d.lon}
          pointColor={() => "#8ad27b"}
          pointAltitude={0.012}
          pointRadius={0.22}
          pointsMerge={true}
        />
        )}
      </div>

      {/* Модальный оверлей карточки приёмной станции НИК СПбПУ —
          рендерится в <body>, чтобы поверх шапки и карты */}
      {nikOverlayOpen && createPortal(
        <div
          onClick={() => setNikOverlayOpen(false)}
          style={{
            position: "fixed", inset: 0, background: "rgba(8,5,18,0.78)",
            backdropFilter: "blur(6px)", zIndex: 100000,
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 24,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(440px, 100%)", background: "#130e22",
              border: "1px solid #724796", borderRadius: 14, overflow: "hidden",
              boxShadow: "0 24px 64px rgba(0,0,0,.85)",
              fontFamily: "'Inter', system-ui, sans-serif", color: "#ede8f5",
              animation: "nik-card-in 0.18s ease",
            }}
          >
            <button
              onClick={() => setNikOverlayOpen(false)}
              style={{
                position: "absolute", top: 12, right: 18, zIndex: 2,
                background: "rgba(19,14,34,0.85)", border: "1px solid rgba(243,151,104,0.6)",
                color: "#f39768", borderRadius: 8, width: 30, height: 30,
                cursor: "pointer", fontSize: 16, lineHeight: 1,
              }}
              aria-label="Закрыть"
            >×</button>
            <img
              src="/nik-spbpu.png" alt="НИК СПбПУ"
              style={{
                display: "block", width: "100%", height: 220, objectFit: "cover",
                borderBottom: "1px solid rgba(114,71,150,0.45)",
              }}
            />
            <div style={{ padding: "14px 18px 18px" }}>
              <div style={{ fontWeight: 700, color: "#9460b8", fontSize: 16, marginBottom: 4, letterSpacing: 0.3 }}>
                Приёмная станция НИК СПбПУ
              </div>
              <div style={{ fontSize: 12, color: "#cbb98c", marginBottom: 12, fontStyle: "italic" }}>
                Научно-исследовательский корпус СПбПУ Петра&nbsp;Великого
              </div>
              <div style={{ fontSize: 13, color: "#ede8f5", lineHeight: 1.6, marginBottom: 12 }}>
                Наземная LoRa-станция приёма телеметрии и AIS-пакетов со спутников
                программы <span style={{ color: "#f39768", fontWeight: 600 }}>Polytech Universe</span>
                {" "}в моменты пролёта над Санкт-Петербургом.
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", fontSize: 12, fontFamily: "'Space Mono',monospace", color: "#c2b5d4" }}>
                <span style={{ color: "#8aa090" }}>Адрес:</span>
                <span>ул. Политехническая, 29АФ</span>
                <span style={{ color: "#8aa090" }}>Координаты:</span>
                <span>60.0094° N · 30.3756° E</span>
                <span style={{ color: "#8aa090" }}>Диапазон:</span>
                <span>437.0–437.5 МГц UHF</span>
              </div>
            </div>
          </div>
          <style>{`
            @keyframes nik-card-in {
              from { opacity: 0; transform: translateY(8px) scale(0.97); }
              to   { opacity: 1; transform: translateY(0)    scale(1); }
            }
          `}</style>
        </div>,
        document.body
      )}
    </div>
  );
}
