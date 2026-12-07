// Swedish overlay: chronicle (year/season/day/population), resources, speed + fullscreen, event log, toasts.
import { SEASONS, YEAR } from '../sim/defs.js';

const RES = [
  ['logs', 'Timmer', '#a07a52'], ['planks', 'Plankor', '#d8b890'], ['stone', 'Sten', '#9a958c'],
  ['food', 'Mat', '#c8a050'], ['iron', 'Järn', '#6a6a78'], ['tools', 'Verktyg', '#7a9ab8'],
];
const WEATHER = { clear: 'klart', cloudy: 'mulet', rain: 'regn', snow: 'snöfall' };
const NAME_A = ['Ek', 'Björk', 'Lind', 'Ås', 'Sten', 'Al', 'Ulv', 'Hag', 'Tors', 'Frös', 'Ulle', 'Hammar', 'Kvarn', 'Rävs', 'Göt', 'Sigt', 'Väst', 'Norr'];
const NAME_B = ['by', 'torp', 'sta', 'hem', 'inge', 'stad', 'vik', 'hult', 'ryd', 'löv', 'säter', 'åker', 'tuna', 'köping'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class UI {
  constructor(root, onSpeed) {
    root.innerHTML = `
      <div id="chron" class="panel">
        <div class="title">Krönika över byn ${pick(NAME_A) + pick(NAME_B)}</div>
        <div class="year" data-k="year"></div>
        <div class="season" data-k="season"></div>
        <div class="meta" data-k="meta"></div>
        <div class="bar"><i data-k="bar"></i></div>
        <div class="pop"><b data-k="pop"></b>invånare</div>
      </div>
      <div id="res" class="panel">${RES.map(([k, l, c]) => `<span class="k"><span class="sw" style="background:${c}"></span>${l}</span><span class="v" data-r="${k}">0</span>`).join('')}</div>
      <div id="controls" class="panel">
        <button data-speed="0" title="Paus (mellanslag)">Paus</button>
        <button data-speed="1" class="on">1×</button>
        <button data-speed="2">2×</button>
        <button data-speed="5">5×</button>
        <span class="sep"></span>
        <button data-fs title="Helskärm (F)">Helskärm</button>
      </div>
      <div id="log" class="panel"><div class="h">Händelser</div><div data-k="log"></div></div>
      <div id="toasts"></div>
      <div id="hint" class="panel">Dra för att rotera · högerklick för att panorera · scrolla för att zooma</div>`;
    this.el = (k) => root.querySelector(`[data-k="${k}"]`);
    this.res = Object.fromEntries(RES.map(([k]) => [k, root.querySelector(`[data-r="${k}"]`)]));
    this.toastsEl = root.querySelector('#toasts');
    this.buttons = [...root.querySelectorAll('[data-speed]')];
    for (const b of this.buttons) b.addEventListener('click', () => onSpeed(+b.dataset.speed));
    root.querySelector('[data-fs]').addEventListener('click', () => this.toggleFullscreen());
    this.logLen = -1;
    this.lastLogT = -1;
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  }

  setSpeed(s) {
    for (const b of this.buttons) b.classList.toggle('on', +b.dataset.speed === s);
  }

  update(sim) {
    const s = sim.seasonIndex();
    this.el('year').textContent = `År ${sim.year()}`;
    const f = sim.dayFrac();
    const tod = f < 0.22 || f > 0.84 ? 'natt' : f < 0.32 ? 'gryning' : f < 0.7 ? 'dag' : 'skymning';
    this.el('season').textContent = `${SEASONS[s]} · dag ${sim.dayOfSeason()}`;
    this.el('meta').textContent = `${tod[0].toUpperCase() + tod.slice(1)}, ${WEATHER[sim.weather.kind]}`;
    this.el('bar').style.width = `${(((sim.t / YEAR) % 1) * 100).toFixed(1)}%`;
    this.el('pop').textContent = sim.villagers.length;
    for (const [k, el] of Object.entries(this.res)) el.textContent = Math.floor(sim.res[k]);
    const last = sim.log[sim.log.length - 1];
    if (last && last.t !== this.lastLogT) {
      this.lastLogT = last.t;
      const items = sim.log.slice(-7).reverse();
      this.el('log').innerHTML = items.map((e) => `<div class="e"><span class="t">${e.year}, ${e.season.toLowerCase()}</span>${e.msg}</div>`).join('');
    }
    while (sim.toasts.length) {
      const t = sim.toasts.shift();
      const d = document.createElement('div');
      d.className = 'toast';
      d.textContent = t.msg;
      this.toastsEl.appendChild(d);
      while (this.toastsEl.children.length > 3) this.toastsEl.firstChild.remove();
      setTimeout(() => d.remove(), 6600);
    }
  }
}
