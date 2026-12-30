// Procedural canvas textures: what shows until the scans (scans.js) have loaded, and what no scan covers.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';

function canvas(size, draw, { repeat = true, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size, mulberry32(size * 7919 + draw.length));
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const rgb = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

function grain(g, s, rng, n, alpha, light = true) {
  for (let i = 0; i < n; i++) {
    const v = light ? 255 : 0;
    g.fillStyle = rgb(v, v, v, rng() * alpha);
    g.fillRect(rng() * s, rng() * s, 1 + rng() * 2, 1 + rng() * 2);
  }
}

// Normal map from a canvas texture's brightness: dark joints sink, light faces rise.
function normalsOf(tex, depth) {
  const s = tex.image.width, src = tex.image.getContext('2d').getImageData(0, 0, s, s).data;
  const h = (x, y) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255 * depth;
  return canvas(s, (g) => {
    const out = g.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = h(x - 1, y) - h(x + 1, y), dy = h(x, y + 1) - h(x, y - 1), l = Math.hypot(dx, dy, 1);
      out.data.set([(dx / l * 0.5 + 0.5) * 255, (dy / l * 0.5 + 0.5) * 255, (0.5 / l + 0.5) * 255, 255], (y * s + x) * 4);
    }
    g.putImageData(out, 0, 0);
  }, { srgb: false });
}

export function makeTextures() {
  const thatch = canvas(512, (g, s, rng) => {
    g.fillStyle = '#9a7638';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const x = rng() * s, y = rng() * s, L = 10 + rng() * 26;
      const t = rng();
      g.strokeStyle = t < 0.33 ? rgb(196, 160, 88, 0.55) : t < 0.66 ? rgb(120, 88, 40, 0.5) : rgb(168, 132, 70, 0.6);
      g.lineWidth = 0.8 + rng() * 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rng() - 0.5) * 3, y + L);
      g.stroke();
    }
    for (let y = 0; y < s; y += 64) {
      const grd = g.createLinearGradient(0, y + 44, 0, y + 64);
      grd.addColorStop(0, 'rgba(40,25,10,0)');
      grd.addColorStop(1, 'rgba(40,25,10,0.45)');
      g.fillStyle = grd;
      g.fillRect(0, y + 44, s, 20);
    }
  });

  const plaster = canvas(256, (g, s, rng) => {
    g.fillStyle = '#e9dfc8';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) {
      const x = rng() * s, y = rng() * s, r = 10 + rng() * 40;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      const d = rng() < 0.5;
      grd.addColorStop(0, d ? 'rgba(150,130,100,0.12)' : 'rgba(255,255,245,0.15)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    grain(g, s, rng, 3000, 0.08, false);
    grain(g, s, rng, 2000, 0.1, true);
    // dirt near the bottom edge of each repeat (splash)
    const grd = g.createLinearGradient(0, s * 0.8, 0, s);
    grd.addColorStop(0, 'rgba(90,70,45,0)');
    grd.addColorStop(1, 'rgba(90,70,45,0.18)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  });

  const timber = canvas(256, (g, s, rng) => {
    g.fillStyle = '#4b3324';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 220; i++) {
      const y = rng() * s;
      g.strokeStyle = rng() < 0.5 ? rgb(30, 18, 10, 0.35) : rgb(110, 80, 55, 0.25);
      g.lineWidth = 0.6 + rng() * 1.5;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= s; x += 16) g.lineTo(x, y + Math.sin(x * 0.03 + i) * 2);
      g.stroke();
    }
  });

  const planks = canvas(256, (g, s, rng) => {
    const W = 32;
    for (let x = 0; x < s; x += W) {
      const t = 0.85 + rng() * 0.3;
      g.fillStyle = rgb(128 * t, 94 * t, 62 * t);
      g.fillRect(x, 0, W, s);
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = rgb(70, 48, 30, 0.25 + rng() * 0.2);
        g.lineWidth = 0.6 + rng();
        const xx = x + 2 + rng() * (W - 4);
        g.beginPath();
        g.moveTo(xx, 0);
        g.bezierCurveTo(xx + rng() * 3, s * 0.3, xx - rng() * 3, s * 0.6, xx, s);
        g.stroke();
      }
      g.fillStyle = 'rgba(25,15,8,0.85)';
      g.fillRect(x, 0, 2, s);
      g.fillStyle = 'rgba(255,230,200,0.08)';
      g.fillRect(x + 2, 0, 2, s);
      for (const y of [s * 0.1, s * 0.6]) {
        g.fillStyle = 'rgba(30,30,30,0.7)';
        g.fillRect(x + 7, y, 3, 3);
        g.fillRect(x + W - 10, y, 3, 3);
      }
    }
  });

  const stone = canvas(512, (g, s, rng) => {
    g.fillStyle = '#7d776c';
    g.fillRect(0, 0, s, s);
    let y = 0;
    while (y < s) {
      const h = 34 + rng() * 26;
      let x = -rng() * 60;
      while (x < s) {
        const w = 46 + rng() * 70;
        const t = 0.78 + rng() * 0.38;
        const warm = rng() * 14;
        g.fillStyle = rgb(150 * t + warm, 144 * t + warm * 0.6, 132 * t);
        const r = 6;
        g.beginPath();
        g.roundRect(x + 2, y + 2, w - 4, h - 4, r);
        g.fill();
        const grd = g.createLinearGradient(0, y, 0, y + h);
        grd.addColorStop(0, 'rgba(255,255,255,0.10)');
        grd.addColorStop(1, 'rgba(0,0,0,0.22)');
        g.fillStyle = grd;
        g.fill();
        for (let i = 0; i < 30; i++) {
          g.fillStyle = rgb(60, 58, 50, rng() * 0.25);
          g.fillRect(x + rng() * w, y + rng() * h, 2, 2);
        }
        if (rng() < 0.25) {
          g.fillStyle = 'rgba(80,110,60,0.18)';
          g.fillRect(x + 4, y + h - 10, w * rng(), 6);
        }
        x += w;
      }
      y += h;
    }
  });

  const shingles = canvas(256, (g, s, rng) => {
    g.fillStyle = '#3d3029';
    g.fillRect(0, 0, s, s);
    const H = 24, W = 22;
    for (let row = 0; row * H < s + H; row++) {
      const off = (row % 2) * W * 0.5;
      for (let x = -W; x < s + W; x += W) {
        const t = 0.8 + rng() * 0.35;
        g.fillStyle = rgb(112 * t, 92 * t, 78 * t);
        g.beginPath();
        const xx = x + off, yy = row * H;
        g.moveTo(xx + 1, yy);
        g.lineTo(xx + W - 1, yy);
        g.lineTo(xx + W - 1, yy + H + 4);
        g.quadraticCurveTo(xx + W / 2, yy + H + 9, xx + 1, yy + H + 4);
        g.closePath();
        g.fill();
        g.fillStyle = 'rgba(0,0,0,0.3)';
        g.fillRect(xx, yy, W, 3);
      }
    }
  });

  const cloth = canvas(128, (g, s) => {
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? '#f1e6cf' : '#ffffff';
      g.fillRect(i * 16, 0, 16, s);
    }
  });

  const soft = canvas(64, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  }, { repeat: false });

  const smoke = canvas(128, (g, s, rng) => {
    for (let i = 0; i < 14; i++) {
      const x = s / 2 + (rng() - 0.5) * s * 0.35, y = s / 2 + (rng() - 0.5) * s * 0.35, r = s * (0.18 + rng() * 0.2);
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.35)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, s, s);
    }
  }, { repeat: false });

  return { thatch, plaster, timber, planks, stone, shingles, shinglesNor: normalsOf(shingles, 1.5), cloth, soft, smoke };
}
