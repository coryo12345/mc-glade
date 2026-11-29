import './style.css';
import { App } from './app';
import { demoScene } from './gen/demo';
import { fallbackBakery, fetchInstallInfo } from './mc/loader';
import { View } from './render/view';
import { loadMinecraft } from './ui/dialogs';
import { h } from './ui/dom';
import { mountUI } from './ui/panels';
import { toast } from './ui/widgets';

async function main() {
  const root = document.getElementById('app')!;
  const viewport = h('div', { class: 'viewport' });
  root.append(viewport);

  const firstRun = !localStorage.getItem('mcglade.scene');
  const view = new View(viewport);
  const app = new App(view, fallbackBakery());
  if (firstRun) {
    app.scene = demoScene();
    app.commit();
    app.rebuild();
    view.frameBounds(app.world.bounds());
  }
  mountUI(app, root);
  (window as unknown as { mcglade: App }).mcglade = app;

  const s = app.settings;
  if (!s.autoLoad) return;
  const info = await fetchInstallInfo(s.mcDir || undefined);
  if (!info) {
    toast('Asset server not reachable — use "Load Minecraft assets" to pick a client .jar.', 'info');
    return;
  }
  if (!info.exists || info.versions.length === 0) {
    toast('No Minecraft install found. Click "Load Minecraft assets" to choose its folder.', 'info');
    return;
  }
  const version =
    (s.version && info.versions.some((v) => v.id === s.version) && s.version) ||
    info.versions.find((v) => v.type === 'release' && !v.inheritsFrom)?.id ||
    info.versions[0].id;
  s.mcDir ||= info.dir;
  s.version = version;
  const packs = s.packs.filter((p) => info.resourcePacks.includes(p));
  app.saveSettings();
  await loadMinecraft(app, s.mcDir, version, packs);
}

void main();
