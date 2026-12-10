import { render } from 'preact';
import { Timer } from 'three';
import './ui/style.css';
import { Game } from './game/game';
import { App } from './ui/App';
import { installInventoryActions } from './ui/Inventory';
import { store, notify, toast } from './game/store';
import { loadLexicon } from './data/lexicon';
import { loadProfile } from './game/profile';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);
(window as any).__game = game;
(window as any).__store = store;
// double-click / Shift-click on items: the same actions in the stash and in a raid (they check which screen is up)
installInventoryActions(game);
render(<App game={game} />, document.getElementById('ui')!);

const progress = (p: number, label: string) => { store.loading = { p, label }; notify(); };

async function boot() {
  progress(0, 'Loading lexicon…');
  await loadLexicon();
  store.profile = await loadProfile();
  await game.init((p, l) => progress(0.05 + p * 0.95, l));
  store.screen = 'title';
  notify();
  const timer = new Timer();
  let last = 0;
  const frame = (t: number) => {
    if ((window as any).__devFreeze) { requestAnimationFrame(frame); return; }
    // frame cap: the player's choice in a raid, 30 fps behind menus (saves GPU power)
    const cap = store.screen === 'raid' ? store.profile?.settings.fpsCap ?? 0 : 30;
    if (cap > 0) {
      const interval = 1000 / cap;
      if (t - last < interval - 1) { requestAnimationFrame(frame); return; }
      // keep the cadence (not just "last frame time") so e.g. 60 on a 144 Hz display averages 60, not 48
      last = Math.max(last + interval, t - interval);
    } else last = t;
    timer.update(t);
    const dt = timer.getDelta();
    try {
      if (!store.paused) game.update(dt);
      else game.r.render(dt);
    } catch (e) {
      // one failing frame must not end the loop: an uncaught error here used to freeze the game for good
      const msg = String((e as Error)?.message ?? e);
      if (!loopErrors.has(msg)) { loopErrors.add(msg); console.error(e); }
      game.input.endFrame();
    }
    requestAnimationFrame(frame);
  };
  const loopErrors = new Set<string>();
  requestAnimationFrame(frame);
  // a GPU driver reset loses the WebGL context; three.js restores it, so tell the player instead of showing a frozen black screen
  // Ctrl is hold-to-crouch, and Ctrl+W (crouch + forward) is the browser's close-tab shortcut, which a page
  // cannot block: during a raid ask before leaving instead of losing the run
  window.addEventListener('beforeunload', (e) => { if (store.screen === 'raid' && !import.meta.env.DEV) { e.preventDefault(); e.returnValue = ''; } });
  canvas.addEventListener('webglcontextlost', () => toast('Graphics device reset · recovering', '显卡驱动重置，正在恢复画面…'));
  canvas.addEventListener('webglcontextrestored', () => { game.r.restoreContext(); toast('Graphics restored', '画面已恢复'); });
}
boot().catch((e) => { console.error(e); progress(0, `Error: ${e.message}`); });

// Development helpers for scripted play-testing (stripped from production builds).
if (import.meta.env.DEV) {
  (window as any).__dev = {
    async start(mode: import('./game/store').RaidMode = 'normal') {
      const { newProfile, loadProfile } = await import('./game/profile');
      store.profile = store.profile ?? (await loadProfile()) ?? newProfile();
      game.startRaid(store.profile, mode);
      store.screen = 'raid';
      notify();
    },
    run(secs: number, keys: string[] = []) {
      for (const k of keys) window.dispatchEvent(new KeyboardEvent('keydown', { code: k }));
      const n = Math.round(secs * 60);
      game.renderEnabled = false;
      for (let i = 0; i < n; i++) { game.input.locked = true; game.update(1 / 60); }
      game.renderEnabled = true;
      for (const k of keys) window.dispatchEvent(new KeyboardEvent('keyup', { code: k }));
      game.update(1 / 60);
      const p = game.player.pos;
      return { pos: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), grounded: game.player.grounded, hp: Math.round(game.player.hp), running: game.running };
    },
    /** Renders a fixed review viewpoint with the UI hidden (for visual QA screenshots). */
    shot(i: number, hideUi = true) {
      const V: [number, number, number, number, number, number][] = [
        [-54, 1.7, -8.5, -66, 4, -40], // academy hall facade
        [50, 1.7, -42, 50, 2.2, 10], // container lane
        [104, 1.7, -96, 132, 12, -60], // quay & crane
        [146, 1.9, 20, 210, 0, 22], // pier toward the sea
        [-18, 1.7, -78, 18, 2, -92], // warehouse interior
        [-80, 1.7, -46, -66, 1.2, -51], // hall ground floor rooms
        [-160, 70, 140, 0, 0, -20], // aerial overview
        [-118, 1.8, 30, -172, 9, 45], // hills toward the radio tower
        [20, 1.7, -118, 20, 2.5, -170], // north gate road
        [-50, 5.3, -36, -46, 4.6, -35], // archive room
      ];
      (window as any).__devFreeze = true;
      const [x, y, z, lx, ly, lz] = V[i % V.length];
      const cam = game.r.camera;
      (document.getElementById('ui') as HTMLElement).style.display = hideUi ? 'none' : '';
      game.weapons.view.visible = false;
      cam.fov = 70; cam.updateProjectionMatrix();
      cam.position.set(x, y, z);
      cam.lookAt(lx, ly, lz);
      cam.updateMatrixWorld();
      const t = performance.now() / 1000;
      game.map.update(t);
      game.updateInteriorLights(cam.position);
      game.r.followShadow(cam.position.clone().add(cam.getWorldDirection(new (cam.position.constructor as any)()).multiplyScalar(30)));
      game.r.render(1 / 60);
      game.r.render(1 / 60);
      return V.length;
    },
    /** Free camera review shot from (x,y,z) looking at (lx,ly,lz). */
    view(x: number, y: number, z: number, lx: number, ly: number, lz: number) {
      const cam = game.r.camera;
      (window as any).__devFreeze = true;
      (document.getElementById('ui') as HTMLElement).style.display = 'none';
      game.weapons.view.visible = false;
      cam.fov = 70; cam.updateProjectionMatrix();
      cam.position.set(x, y, z);
      cam.lookAt(lx, ly, lz);
      cam.updateMatrixWorld();
      game.map.update(performance.now() / 1000);
      game.updateInteriorLights(cam.position);
      game.r.followShadow();
      game.r.render(1 / 60);
      game.r.render(1 / 60);
      return 'ok';
    },
    /** Toggles a translucent overlay of the AI navigation mesh. */
    async navDebug(on = true) {
      const old = game.r.scene.getObjectByName('navDebug');
      if (old) game.r.scene.remove(old);
      if (!on) return 'off';
      const { NavMeshHelper } = await import('@recast-navigation/three');
      const THREE = await import('three');
      const h = new NavMeshHelper(game.nav.navMesh, { navMeshMaterial: new THREE.MeshBasicMaterial({ color: 0xff00ff, transparent: true, opacity: 0.45, depthWrite: false }) } as never);
      (h as any).name = 'navDebug';
      (h as any).position.y += 0.08;
      game.r.scene.add(h as any);
      return 'on';
    },
    showUi() { (document.getElementById('ui') as HTMLElement).style.display = ''; },
    game, store,
  };
}
