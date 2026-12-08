// HUD overlay: chronicle (year/season/day/population), resources, speed + fullscreen, event log, toasts.
import { SEASONS, YEAR } from '../sim/defs.js';

const RES = [
  ['logs', 'Logs', '#a07a52'], ['planks', 'Planks', '#d8b890'], ['stone', 'Stone', '#9a958c'],
  ['food', 'Food', '#c8a050'], ['iron', 'Iron', '#6a6a78'], ['tools', 'Tools', '#7a9ab8'],
  ['meat', 'Meat', '#a8443a'], ['grain', 'Grain', '#d8c070'], ['hides', 'Hides', '#8a5a36'], ['leather', 'Leather', '#6a4428'],
  ['wool', 'Wool', '#ece6d8'], ['cloth', 'Cloth', '#4a6a9a'], ['ale', 'Ale', '#b8862a'], ['honey', 'Honey', '#e0a830'],
];
const WEATHER = { clear: 'clear', cloudy: 'overcast', rain: 'rain', snow: 'snowfall' };
const NAME_A = ['Oak', 'Ash', 'Birch', 'Elm', 'Thorn', 'Stone', 'Wolf', 'Hawk', 'Fox', 'Mill', 'Brook', 'Ald', 'Bram', 'Cold', 'Hart', 'Wynd', 'West', 'North'];
const NAME_B = ['by', 'ton', 'ham', 'ford', 'wick', 'stead', 'field', 'bury', 'worth', 'ley', 'dale', 'thorpe', 'mere', 'hurst'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class UI {
  constructor(root, onSpeed) {
    root.innerHTML = `
      <div id="chron" class="panel">
        <div class="title">Chronicle of ${pick(NAME_A) + pick(NAME_B)}</div>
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
      <div id="hint" class="panel">Drag to rotate · right-drag to pan · scroll to zoom</div>`;
    this.el = (k) => root.querySelector(`[data-k="${k}"]`);
    this.res = Object.fromEntries(RES.map(([k]) => [k, root.querySelector(`[data-r="${k}"]`)]));
    this.toastsEl = root.querySelector('#toasts');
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

  setSpeed(s) {
    for (const b of this.buttons) b.classList.toggle('on', +b.dataset.speed === s);
  }

  update(sim) {
    const v = sim.villages[0]; // the village the HUD shows (the first, until one can be picked)
    const s = sim.seasonIndex();
    this.el('year').textContent = `Year ${sim.year()}`;
    const f = sim.dayFrac();
    const tod = f < 0.22 || f > 0.84 ? 'night' : f < 0.32 ? 'dawn' : f < 0.7 ? 'day' : 'dusk';
    this.el('season').textContent = `${SEASONS[s]} · day ${sim.dayOfSeason()}`;
    this.el('meta').textContent = `${tod[0].toUpperCase() + tod.slice(1)}, ${WEATHER[sim.weather.kind]}`;
    this.el('bar').style.width = `${(((sim.t / YEAR) % 1) * 100).toFixed(1)}%`;
    this.el('pop').textContent = v.villagers.length;
    for (const [k, el] of Object.entries(this.res)) el.textContent = Math.floor(v.res[k]);
    const last = v.log[v.log.length - 1];
    if (last && last.t !== this.lastLogT) {
      this.lastLogT = last.t;
      const items = v.log.slice(this.logEl.classList.contains('big') ? 0 : -7).reverse();
      this.el('log').innerHTML = items.map((e) => `<div class="e"><span class="t">${e.year}, ${e.season.toLowerCase()}</span>${e.msg}</div>`).join('');
    }
    while (v.toasts.length) {
      const t = v.toasts.shift();
      const d = document.createElement('div');
      d.className = 'toast';
      d.textContent = t.msg;
      this.toastsEl.appendChild(d);
      while (this.toastsEl.children.length > 3) this.toastsEl.firstChild.remove();
      setTimeout(() => d.remove(), 6600);
    }
  }
}
