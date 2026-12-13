// Smoky Room, browser version: the same 20 test flights as scripts/fly_smoke.py --player N.
import * as THREE from './lib/three.module.min.js';
import loadMujoco from './lib/mujoco.js';
import { Drone, gaussian } from './sim.js';
import { SHEET_URL } from './config.js';

const $ = id => document.getElementById(id);
const HARD_HIT = 25, LIMIT = 60, STEP = 0.04, SMOKE_GRAY = 150 / 255, VERSION = 'web-2';
// Damage (web-2): a touch costs ((peak force - 10 N) / 10)^2 health, at most 40, so bumps under
// 10 N are free, 25 N costs about 2, 40 N 9, 60 N 25 and 70 N or more 36-40. At 0 the drone is broken.
const damageOf = peak => Math.min(40, Math.max(0, (peak - 10) / 10) ** 2);
const store = {      // browser storage can be missing or blocked: the game works without it
  get(k) { try { return JSON.parse(localStorage.getItem('smoky.' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('smoky.' + k, JSON.stringify(v)); } catch { } },
};

// ---------------------------------------------------------------- the player
function mulberry(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const player = store.get('player') ?? 100000 + Math.floor(Math.random() * 900000);
store.set('player', player);
let profile = store.get('profile') ?? {};
if (store.get('version') !== VERSION) {      // a new version of the game: start the 20 flights again
  store.set('done', 0); store.set('all', []); store.set('version', VERSION);
}
let done = store.get('done') ?? 0;

// 20 flights: every room type at every smoke level, shuffled for this player
function plan(R) {
  const rand = mulberry(player), shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const out = [];
  for (let k = 0; k < 5; k++) {
    const smoke = shuffle([...R.smoke_levels]);
    for (let layout = 0; layout < 4; layout++) out.push({ flight: R.flights[k * 4 + layout], smoke: smoke[layout] });
  }
  return shuffle(out);
}

// ---------------------------------------------------------------- sending results
const outbox = () => store.get('outbox') ?? [];
async function send() {
  if (!SHEET_URL) return;
  for (const row of outbox()) {
    try {
      await fetch(SHEET_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(row) });
      store.set('outbox', outbox().filter(r => r.id !== row.id));
    } catch { return; }      // offline or blocked: try again after the next flight
  }
}
function keep(row) { store.set('outbox', [...outbox(), row]); store.set('all', [...(store.get('all') ?? []), row]); send(); }

// ---------------------------------------------------------------- 3D view through the drone's camera
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  float fogFactor = 1.0 - exp(-3.0 * vFogDepth / fogFar);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;      // smoke: at distance d, exp(-3 d / V) of an object's contrast is left (V = visibility)

const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true });
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 4 / 3, 0.01, 30);
camera.up.set(0, 0, 1);
scene.add(new THREE.AmbientLight(0xffffff, 0.75));
const top = new THREE.DirectionalLight(0xffffff, 0.9); top.position.set(0.3, 0.2, 3); scene.add(top);
const head = new THREE.DirectionalLight(0xffffff, 0.6); camera.add(head); head.position.set(0, 0, 1); scene.add(camera);
function speckle(base, size = 96) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * size * 0.02; i++) { g.fillStyle = `rgba(0,0,0,${0.25 + Math.random() * 0.3})`; g.fillRect(Math.random() * size, Math.random() * size, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function checker() {
  const c = document.createElement('canvas'); c.width = c.height = 2; const g = c.getContext('2d');
  g.fillStyle = '#8c7361'; g.fillRect(0, 0, 2, 2); g.fillStyle = '#bfa88f'; g.fillRect(0, 0, 1, 1); g.fillRect(1, 1, 1, 1);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const textures = { wall: speckle('#8c9ebf'), pillar: speckle('#66666b'), floor: checker() };
const room = new THREE.Group(); scene.add(room);
const box = (w, d, h, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat); m.position.set(x, y, z); return m; };
function buildRoom(f, C) {
  room.clear();
  const h = C.arena_half, c = C.ceiling, mat = (name, s) => { const t = textures[name].clone(); t.needsUpdate = true; t.repeat.set(s[0], s[1]); return new THREE.MeshLambertMaterial({ map: t }); };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * h, 2 * h), new THREE.MeshLambertMaterial({ map: textures.floor })); room.add(floor);
  room.add(box(2 * h, 2 * h, 0.1, new THREE.MeshLambertMaterial({ color: 0xe6e6e6, transparent: true, opacity: 0.12 }), 0, 0, c + 0.05));
  for (const [x, y, sx, sy] of [[0, h + 0.05, h + 0.1, 0.05], [0, -h - 0.05, h + 0.1, 0.05], [h + 0.05, 0, 0.05, h + 0.1], [-h - 0.05, 0, 0.05, h + 0.1]])
    room.add(box(2 * sx, 2 * sy, c, mat('wall', [Math.max(sx, sy) * 2, c]), x, y, c / 2));
  for (const [x, y, sx, sy] of f.obstacles) room.add(box(2 * sx, 2 * sy, c, mat('pillar', [Math.max(sx, sy) * 2, c]), x, y, c / 2));
  const green = new THREE.MeshBasicMaterial({ color: 0x1ad94d, transparent: true, opacity: 0.8 });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(C.goal_radius, C.goal_radius, 0.02, 40), green); disc.rotation.x = Math.PI / 2; disc.position.set(...f.goal, 0.01); room.add(disc);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, c, 12), new THREE.MeshBasicMaterial({ color: 0x1ad94d, transparent: true, opacity: 0.35 }));
  beam.rotation.x = Math.PI / 2; beam.position.set(...f.goal, c / 2); room.add(beam);
}
// the drone's own bumper ring, which shows at the bottom of the camera view
const body = new THREE.Group(); scene.add(body);
{
  const pink = new THREE.MeshLambertMaterial({ color: 0xff4dc4 }), half = 0.23 * Math.tan(Math.PI / 8) * 0.95;
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, b = box(0.015, 2 * half, 0.03, pink, 0.23 * Math.cos(a), 0.23 * Math.sin(a), 0.01); b.rotation.z = a; body.add(b); }
  body.add(box(0.1, 0.08, 0.04, new THREE.MeshLambertMaterial({ color: 0xff9ed1 }), 0, 0, 0));
  const strut = new THREE.MeshLambertMaterial({ color: 0x4d4d52 });
  for (let i = 0; i < 4; i++) { const s = box(0.44, 0.006, 0.006, strut, 0, 0, 0.01); s.rotation.z = i * Math.PI / 4; body.add(s); }
}
function frameView(d, smoke) {
  const p = d.pose(), q = new THREE.Quaternion(p.quat[1], p.quat[2], p.quat[3], p.quat[0]);
  body.position.set(p.x, p.y, p.z); body.quaternion.copy(q);
  // camera 5.5 cm ahead of the body, 9 cm up, looking along the drone's nose
  const eye = new THREE.Vector3(0.055, 0, 0.09).applyQuaternion(q).add(body.position), nose = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  camera.up.set(0, 0, 1).applyQuaternion(q); camera.position.copy(eye); camera.lookAt(eye.clone().add(nose));
  scene.fog = smoke ? new THREE.Fog(new THREE.Color(SMOKE_GRAY, SMOKE_GRAY, SMOKE_GRAY), 0, smoke) : null;
  scene.background = smoke ? new THREE.Color(SMOKE_GRAY, SMOKE_GRAY, SMOKE_GRAY) : new THREE.Color(0x2a3140);
  renderer.render(scene, camera);
}
function resize() { const r = $('view').getBoundingClientRect(); renderer.setSize(r.width, r.height, false); renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); }
new ResizeObserver(resize).observe($('stage'));
const grain = $('grain').getContext('2d'), noise = grain.createImageData(160, 120);
function shimmer() { for (let i = 0; i < noise.data.length; i += 4) { const v = Math.random() * 255; noise.data.set([v, v, v, 255], i); } grain.putImageData(noise, 0, 0); }

// ---------------------------------------------------------------- keys
const keys = new Set();
addEventListener('keydown', e => { keys.add(e.key.toLowerCase()); if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault(); onKey(e.key.toLowerCase()); });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
const stick = [0, 0, 0];
function readStick() {
  const k = n => keys.has(n) ? 1 : 0;
  const want = [k('w') + k('arrowup') - k('s') - k('arrowdown'), k('a') - k('d'), (k('arrowleft') - k('arrowright')) * 0.8];
  for (let i = 0; i < 3; i++) stick[i] += Math.max(-0.2, Math.min(0.2, Math.max(-1, Math.min(1, want[i])) - stick[i]));   // 0.2 s to full, like a stick
  return [...stick];
}

// ---------------------------------------------------------------- screens
let onKey = () => { };
function screen(text, buttons = [], small = '') {
  $('panel').hidden = false; $('msg').textContent = text; $('small').textContent = small;
  $('buttons').replaceChildren(...buttons.map(([label, act, main]) => { const b = document.createElement('button'); b.textContent = label; if (main) b.className = 'main'; b.onclick = act; return b; }));
  $('buttons').querySelector('button')?.focus();
}
const ask = (text, options) => new Promise(res => {
  screen(text, options.map(([key, label], i) => [`${key}  ${label}`, () => res(key), i === 0]));
  onKey = k => { const o = options.find(([key]) => key === k); if (o) res(o[0]); };
});
const waitW = (text, small = '') => new Promise(res => { screen(text, [['Start (W)', res, true]], small); onKey = k => { if (k === 'w' || k === 'arrowup') res(); }; });

// ---------------------------------------------------------------- one flight
function fly(mujoco, R, item, practice) {
  return new Promise(resolve => {
    const d = new Drone(mujoco, item.flight, R.constants, R.mixer);
    buildRoom(item.flight, R.constants);
    let bearing = 0.2 * gaussian(Math.random), forces = [], trace = [], path = 0, last = d.pose(), flash = 0, acc = 0, prev = performance.now(), quit = false;
    let health = 100, peak = 0, broke = false;       // peak force of the touch going on now
    const showHealth = () => {
      const h = Math.max(0, health);
      $('hlabel').textContent = `Drone ${h.toFixed(0)}%`;
      $('fill').style.width = `${h}%`;
      $('fill').style.background = h > 60 ? '#49e07a' : h > 30 ? '#f2b233' : '#ff4b2b';
    };
    $('health').hidden = false; showHealth();
    $('panel').hidden = true; onKey = k => { if (k === 'r') quit = true; };
    const smokeText = item.smoke ? `visibility ${item.smoke} m` : 'clear air';
    function tick(now) {
      acc += Math.min(0.2, (now - prev) / 1000); prev = now;
      let over = quit;
      for (let n = 0; acc >= STEP && n < 3 && !over; n++, acc -= STEP) {
        const s = readStick(), f = d.step(s), p = d.pose();
        if (f > 5 && (forces.at(-1) ?? 0) <= 5) flash = 6;
        if (f > 5) {                   // damage grows with the touch's peak force, as it happens
          if (f > peak) { health -= damageOf(f) - damageOf(peak); peak = f; showHealth(); }
        } else peak = 0;
        if (health <= 0) broke = true;
        forces.push(f); path += Math.hypot(p.x - last.x, p.y - last.y); last = p;
        trace.push([...s.map(v => +v.toFixed(2)), +p.x.toFixed(3), +p.y.toFixed(3), +p.yaw.toFixed(3), +f.toFixed(1)]);
        bearing = Math.exp(-0.01) * bearing + Math.sqrt(1 - Math.exp(-0.02)) * 0.2 * gaussian(Math.random);
        over = d.reached || d.flipped() || broke || forces.length * STEP >= LIMIT;
      }
      const p = d.pose(), dx = item.flight.goal[0] - p.x, dy = item.flight.goal[1] - p.y;
      $('needle').setAttribute('transform', `rotate(${-(Math.atan2(dy, dx) - p.yaw + bearing) * 180 / Math.PI})`);
      $('hud').textContent = `${item.flight.kind}, ${smokeText}${practice ? ' (practice)' : ''}`;
      $('clock').textContent = `${Math.max(0, LIMIT - forces.length * STEP).toFixed(0)} s left`;
      $('hit').style.display = flash-- > 0 ? 'block' : 'none';
      frameView(d, item.smoke); shimmer();
      if (!over) return requestAnimationFrame(tick);
      const max = Math.max(0, ...forces), hits = forces.filter((f, i) => f > HARD_HIT && (i === 0 || forces[i - 1] <= HARD_HIT)).length;
      const how = d.reached ? 'You made it!' : quit ? 'Gave up' : broke ? 'The drone is too damaged to fly' : d.flipped() ? 'Crashed' : 'Out of time';
      $('health').hidden = true;
      d.free();
      resolve({ how, damage: 100 - Math.max(0, health), row: { id: `${player}-${item.flight.seed}-${VERSION}`, player, when: new Date().toISOString(), version: VERSION, room: item.flight.kind,
        layout: item.flight.layout, seed: item.flight.seed, visibility: item.smoke || 'clear', reached: +d.reached, clean: +(d.reached && max < HARD_HIT),
        gave_up: +quit, seconds: +(forces.length * STEP).toFixed(2), hard_hits: hits, max_force: +max.toFixed(1), path_m: +path.toFixed(2),
        damage: +(100 - Math.max(0, health)).toFixed(1), broke: +broke,
        drone_experience: profile.drone_experience ?? '', gaming: profile.gaming ?? '', trace: JSON.stringify(trace.filter((_, i) => i % 2 === 0)) } });
    }
    requestAnimationFrame(tick);
  });
}

// ---------------------------------------------------------------- the whole session
async function main() {
  let mujoco, R;
  try { [mujoco, R] = await Promise.all([loadMujoco(), fetch('rooms.json').then(r => r.json())]); }
  catch (e) { return screen(`Sorry, this computer couldn't load the game.\n\n${e.message}`); }
  resize();
  const flights = plan(R);
  if (done >= flights.length) return screen('All done already. Thank you!', [], `Player ${player}`);
  if (!profile.agree) {
    await ask('This game is for a high school project about helping people fly drones through smoke.\n\n'
      + 'It saves how you fly and how each flight goes, under a random number. No name and nothing else about you. '
      + 'Results go to the project\'s Google Sheet. You can stop any time.', [['y', 'OK, let\'s play']]);
    profile.agree = 'y';
    profile.drone_experience = await ask('Have you flown a drone before?', [['1', 'Never'], ['2', 'A few times'], ['3', 'A lot']]);
    profile.gaming = await ask('How often do you play video games?', [['1', 'Rarely'], ['2', 'Every week'], ['3', 'Most days']]);
    store.set('profile', profile);
  }
  send();
  const controls = 'Fly to the green beam. The arrow shows roughly where it is.\nW/S or ↑/↓ forward and back · ←/→ turn · A/D slide · R give up\n\n'
    + 'Careful: hitting things damages the drone (top right). Light bumps are free, hard crashes cost a lot. At 0% it can\'t fly.';
  const total = () => (store.get('all') ?? []).reduce((s, x) => s + (x.damage ?? 0), 0);
  if (done === 0) {
    for (const [n, item] of R.practice.map((f, i) => [i, { flight: f, smoke: i ? 2 : 0 }])) {
      await waitW(`${controls}\n\nPractice flight ${n + 1} of 2 (not saved)`);
      const r = await fly(mujoco, R, item, true);
      await waitW(`${r.how}\nDamage taken: ${r.damage.toFixed(0)}%. That was practice.\n\n${n ? 'Now the real ones: 20 flights' : 'One more practice, with smoke'}`);
    }
  }
  while (done < flights.length) {
    await waitW(`${controls}\n\nFlight ${done + 1} of ${flights.length}`);
    const r = await fly(mujoco, R, flights[done], false);
    keep(r.row); done++; store.set('done', done);
    const n = (store.get('all') ?? []).filter(x => x.clean).length;
    if (done < flights.length) await waitW(`${r.how}\n${r.row.seconds.toFixed(0)} s, damage taken ${r.damage.toFixed(0)}%, worst hit ${r.row.max_force.toFixed(0)} N\n\n`
      + `Clean arrivals so far: ${n} of ${done} · Average damage: ${(total() / done).toFixed(0)}% per flight`);
  }
  const backup = () => { $('small').replaceChildren(Object.assign(document.createElement('textarea'), { value: btoa(JSON.stringify(store.get('all'))), readOnly: true })); };
  screen(`All done, thank you!\nClean arrivals: ${(store.get('all') ?? []).filter(x => x.clean).length} of ${flights.length}\n`
    + `Average damage: ${(total() / flights.length).toFixed(0)}% per flight (lower is better)`,
    [['Show a backup code', backup]], SHEET_URL ? `Your results were sent. Player ${player}.` : `Please send the person who shared this the backup code. Player ${player}.`);
}
main();
