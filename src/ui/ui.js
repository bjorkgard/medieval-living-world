// HUD overlay: chronicle (year/season/day/population) with the village picker, resources, speed + fullscreen,
// event log, toasts.
import { SEASONS, YEAR } from '../sim/defs.js';

const RES = [
  ['logs', 'Logs', '#a07a52'], ['planks', 'Planks', '#d8b890'], ['stone', 'Stone', '#9a958c'],
  ['food', 'Food', '#c8a050'], ['iron', 'Iron', '#6a6a78'], ['tools', 'Tools', '#7a9ab8'],
  ['meat', 'Meat', '#a8443a'], ['grain', 'Grain', '#d8c070'], ['hides', 'Hides', '#8a5a36'], ['leather', 'Leather', '#6a4428'],
  ['wool', 'Wool', '#ece6d8'], ['cloth', 'Cloth', '#4a6a9a'], ['ale', 'Ale', '#b8862a'], ['honey', 'Honey', '#e0a830'],
];
const WEATHER = { clear: 'clear', cloudy: 'overcast', rain: 'rain', snow: 'snowfall' };

// The next village index d (+1 / -1) steps from i among n, wrapping round.
export const cycle = (i, n, d) => (((i + d) % n) + n) % n;

export class UI {
  constructor(root, onSpeed, onSelect) {
    root.innerHTML = `
      <div id="chron" class="panel">
        <div class="pick">
          <button class="arr" data-step="-1" aria-label="Previous village" title="Previous village ([)">‹</button>
          <button class="h title" data-k="title" aria-expanded="false" title="Pick a village" disabled></button>
          <button class="arr" data-step="1" aria-label="Next village" title="Next village (])">›</button>
        </div>
        <div class="list" data-k="list" hidden></div>
        <div class="year" data-k="year"></div>
        <div class="season" data-k="season"></div>
        <div class="meta" data-k="meta"></div>
        <div class="bar"><i data-k="bar"></i></div>
        <div class="pop"><b data-k="pop"></b>villagers</div>
      </div>
      <div id="res" class="panel">
        <button class="h" data-toggle="res" aria-expanded="true">Resources</button>
        <div class="grid">${RES.map(([k, l, c]) => `<span class="k"><span class="sw" style="background:${c}"></span>${l}</span><span class="v" data-r="${k}">0</span>`).join('')}</div>
      </div>
      <div id="controls" class="panel">
        <button data-speed="0" title="Pause (Space)">Pause</button>
        <button data-speed="1" class="on">1×</button>
        <button data-speed="2">2×</button>
        <button data-speed="5">5×</button>
        <span class="sep"></span>
        <button data-fs title="Fullscreen (F)">Fullscreen</button>
        <button data-share title="Share link to this page">Share</button>
      </div>
      <div id="log" class="panel"><button class="h" data-toggle="log" aria-expanded="false">Events</button><div data-k="log"></div></div>
      <div id="toasts"></div>
      <div id="hint" class="panel">Drag to rotate · right-drag to pan · scroll to zoom · click a villager to follow</div>
      <div id="tip" class="panel" hidden><div class="h"></div><div class="lines"></div></div>
      <div id="follow" class="panel" hidden></div>`;
    this.el = (k) => root.querySelector(`[data-k="${k}"]`);
    this.res = Object.fromEntries(RES.map(([k]) => [k, root.querySelector(`[data-r="${k}"]`)]));
    this.toastsEl = root.querySelector('#toasts');
    this.tipEl = root.querySelector('#tip');
    this.followEl = root.querySelector('#follow');
    this.buttons = [...root.querySelectorAll('[data-speed]')];
    for (const b of this.buttons) b.addEventListener('click', () => onSpeed(+b.dataset.speed));
    root.querySelector('[data-fs]').addEventListener('click', () => this.toggleFullscreen());
    const share = root.querySelector('[data-share]');
    share.addEventListener('click', () => this.share(share));
    this.lastLogT = -1;
    // Header buttons: Resources collapses/opens, Events expands/shrinks.
    for (const b of root.querySelectorAll('[data-toggle]')) {
      b.addEventListener('click', () => {
        const panel = root.querySelector(`#${b.dataset.toggle}`);
        const on = panel.classList.toggle(b.dataset.toggle === 'res' ? 'closed' : 'big');
        b.setAttribute('aria-expanded', String(b.dataset.toggle === 'res' ? !on : on));
        this.lastLogT = -1; // re-render log at the new length
      });
    }
    this.logEl = root.querySelector('#log');
    // Village picker: the shown village is this.selected; arrows step, the title opens the list.
    this.selected = 0;
    this.n = 0;
    this.onSelect = onSelect;
    this.chron = root.querySelector('#chron');
    for (const b of root.querySelectorAll('[data-step]')) b.addEventListener('click', () => this.select(cycle(this.selected, this.n, +b.dataset.step)));
    this.el('title').addEventListener('click', () => this.openList(this.el('list').hidden));
    this.el('list').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) this.select(+b.dataset.i); });
    // a press anywhere but the title or the list closes the list (capture: the canvas handlers see it too)
    document.addEventListener('pointerdown', (e) => { if (!this.el('list').hidden && !e.target.closest?.('[data-k="title"], [data-k="list"]')) this.openList(false); }, true);
  }

  // Show village i in the HUD and fly there (also when it is already shown: re-frames it). Returns the flight's promise.
  select(i) {
    this.selected = i;
    this.openList(false);
    return this.onSelect(i);
  }

  openList(on) {
    this.el('list').hidden = !on;
    this.el('title').setAttribute('aria-expanded', String(on));
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  }

  // Native share sheet where available (mobile), else copy the address to the clipboard.
  async share(btn) {
    const url = location.href.split('#')[0];
    if (navigator.share) return navigator.share({ title: document.title, url }).catch(() => {});
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = 'Link copied';
    } catch {
      prompt('Copy this link:', url);
      return;
    }
    setTimeout(() => (btn.textContent = 'Share'), 2000);
  }

  // Hover tooltip: info = { title, lines } at the pointer (x, y), or null to hide. Sits below-right of the cursor,
  // flipped to the other side where it would run off the viewport.
  tip(info, x, y) {
    const el = this.tipEl;
    el.hidden = !info;
    if (!info) return;
    const key = [info.title, ...info.lines].join('\n');
    if (key !== this.tipKey) { // re-picked every frame: rebuild only when the text changes
      this.tipKey = key;
      el.firstChild.textContent = info.title;
      el.lastChild.replaceChildren(...info.lines.map((l) => Object.assign(document.createElement('div'), { textContent: l })));
    }
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(4, x + 16 + w > innerWidth ? x - 16 - w : x + 16)}px`;
    el.style.top = `${Math.max(4, y + 20 + h > innerHeight ? y - 12 - h : y + 20)}px`;
  }

  // The follow chip: the followed villager's name, or null to hide it.
  follow(name) {
    this.followEl.hidden = !name;
    if (name) this.followEl.textContent = `Following ${name} · Esc to stop`;
  }

  setSpeed(s) {
    for (const b of this.buttons) b.classList.toggle('on', +b.dataset.speed === s);
  }

  update(sim) {
    const v = sim.villages[this.selected];
    this.el('title').textContent = `Chronicle of ${v.name}`;
    if (sim.villages.length !== this.n) { // a village was founded: it joins the list, the selection stays
      this.n = sim.villages.length;
      this.chron.classList.toggle('multi', this.n > 1);
      this.el('title').disabled = this.n < 2;
      this.el('list').innerHTML = sim.villages.map((x, i) => `<button data-i="${i}"><span></span><b></b></button>`).join('');
    }
    sim.villages.forEach((x, i) => {
      const b = this.el('list').children[i];
      b.firstChild.textContent = x.name;
      b.lastChild.textContent = x.villagers.length;
      b.classList.toggle('on', i === this.selected);
      b.setAttribute('aria-current', String(i === this.selected));
    });
    const s = sim.seasonIndex();
    this.el('year').textContent = `Year ${sim.year()}`;
    const f = sim.dayFrac();
    const tod = f < 0.22 || f > 0.84 ? 'night' : f < 0.32 ? 'dawn' : f < 0.7 ? 'day' : 'dusk';
    this.el('season').textContent = `${SEASONS[s]} · day ${sim.dayOfSeason()}`;
    this.el('meta').textContent = `${tod[0].toUpperCase() + tod.slice(1)}, ${WEATHER[sim.weather.kind]}`;
    this.el('bar').style.width = `${(((sim.t / YEAR) % 1) * 100).toFixed(1)}%`;
    this.el('pop').textContent = v.villagers.length;
    for (const [k, el] of Object.entries(this.res)) el.textContent = Math.floor(v.res[k]);
    // the events of every village (lines of the later ones carry their name), oldest first
    const log = sim.villages.flatMap((x) => x.log).sort((a, b) => a.t - b.t);
    const last = log[log.length - 1];
    if (last && last.t !== this.lastLogT) {
      this.lastLogT = last.t;
      const items = log.slice(this.logEl.classList.contains('big') ? 0 : -7).reverse();
      this.el('log').innerHTML = items.map((e) => `<div class="e"><span class="t">${e.year}, ${e.season.toLowerCase()}</span>${e.msg}</div>`).join('');
    }
    for (const t of sim.villages.flatMap((x) => x.toasts.splice(0))) {
      const d = document.createElement('div');
      d.className = 'toast';
      d.textContent = t.msg;
      this.toastsEl.appendChild(d);
      while (this.toastsEl.children.length > 3) this.toastsEl.firstChild.remove();
      setTimeout(() => d.remove(), 6600);
    }
  }
}
