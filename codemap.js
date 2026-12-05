// Code map: indexed files grouped by folder. Imports and calls appear for the file you
// point at, and for the files a task typed below would send to an assistant.
(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const root = $('#codemap');
  if (!root) return;
  const canvas = $('#map-canvas');
  const context = canvas.getContext('2d');
  const project = $('#project');
  const shell = $('#app-shell');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const HUES = [212, 252, 168, 24, 336, 190, 92, 286, 8, 140];

  let graph = null;
  let nodes = [];
  let links = [];
  let folders = [];
  let hidden = new Set();
  let loaded = '';
  let wanted = 'map';
  let hover = null;
  let selected = null;
  let lit = new Map();
  let filter = '';
  let width = 0;
  let height = 0;
  let view = { x: 0, y: 0, k: 1 };
  let goal = null;
  let drag = null;
  let frame = 0;
  let request = 0;

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const number = (value) => value.toLocaleString();
  const dark = () => document.documentElement.dataset.theme === 'dark';
  const folderOf = (path) => (path.includes('/') ? path.slice(0, path.indexOf('/')) : 'root');
  const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
  const shade = (hue, light, alpha = 1) => `hsla(${hue}, 78%, ${light}%, ${alpha})`;
  const hueOf = (folder) => HUES[Math.max(0, folders.indexOf(folder)) % HUES.length];

  // Data -----------------------------------------------------------------------
  function build(data) {
    graph = data;
    const count = new Map();
    for (const file of data.files)
      count.set(folderOf(file.path), (count.get(folderOf(file.path)) || 0) + 1);
    folders = [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a.localeCompare(b));
    const byPath = new Map();
    nodes = data.files.map((file) => {
      const folder = folderOf(file.path);
      const node = {
        ...file,
        folder,
        name: nameOf(file.path),
        r: 3.5 + Math.min(8, Math.sqrt(file.symbol_count)),
        x: 0,
        y: 0,
        degree: 0,
        near: new Set()
      };
      byPath.set(file.path, node);
      return node;
    });
    links = data.links
      .map((link) => ({ ...link, a: byPath.get(link.source), b: byPath.get(link.target) }))
      .filter((link) => link.a && link.b);
    for (const link of links) {
      link.a.degree++;
      link.b.degree++;
      link.a.near.add(link.b);
      link.b.near.add(link.a);
    }
    arrange();
    hidden = new Set();
    selected = hover = null;
    lit = new Map();
    legend();
    details(null);
    $('#map-brief').hidden = true;
    $('#map-count').textContent =
      `${number(data.total_files)} files, ${number(links.length)} links` +
      (data.total_files > nodes.length ? ` (showing ${nodes.length} most connected)` : '');
    fit(true);
  }

  async function load(id) {
    const mine = ++request;
    loaded = id;
    $('#map-count').textContent = 'Mapping the repository…';
    try {
      const response = await fetch('/api/codegraph?project=' + encodeURIComponent(id));
      const data = await response.json();
      if (mine !== request) return;
      if (!response.ok) throw Error(data.error || 'Could not read the code map.');
      build(data);
    } catch (error) {
      if (mine !== request) return;
      loaded = '';
      $('#map-count').textContent = error.message;
    }
  }

  // Layout ---------------------------------------------------------------------
  let regions = [];

  // Largest files sit in the middle of their folder; folders are placed outward from the
  // largest, in a shape wider than it is tall, without overlapping.
  function arrange() {
    const groups = folders.map((folder) => {
      const members = nodes
        .filter((n) => n.folder === folder)
        .sort((a, b) => b.symbol_count - a.symbol_count || a.path.localeCompare(b.path));
      let reach = 0;
      members.forEach((node, index) => {
        const distance = 25 * Math.sqrt(index);
        const angle = index * 2.39996;
        node.dx = Math.cos(angle) * distance;
        node.dy = Math.sin(angle) * distance;
        reach = Math.max(reach, distance + node.r);
      });
      return { folder, members, radius: Math.max(38, reach + 22), x: 0, y: 0 };
    });
    const placed = [];
    for (const group of [...groups].sort((a, b) => b.radius - a.radius)) {
      for (let step = 0; step < 4000; step++) {
        const distance = step * 2.2;
        const angle = step * 0.42;
        group.x = Math.cos(angle) * distance * 1.55;
        group.y = Math.sin(angle) * distance * 0.8;
        const clear = placed.every(
          (other) =>
            Math.hypot(other.x - group.x, other.y - group.y) > other.radius + group.radius + 26
        );
        if (clear) break;
      }
      placed.push(group);
      for (const node of group.members) {
        node.x = group.x + node.dx;
        node.y = group.y + node.dy;
      }
    }
    regions = groups;
  }

  function fit(now, only) {
    const list = (only?.length ? only : nodes.filter(shown)) || [];
    if (!list.length || !width) return;
    const areas = only?.length
      ? list.map((n) => ({ x: n.x, y: n.y, radius: 60 }))
      : regions.filter((r) => !hidden.has(r.folder));
    const xs = areas.flatMap((a) => [a.x - a.radius, a.x + a.radius]);
    const ys = areas.flatMap((a) => [a.y - a.radius - 14, a.y + a.radius]);
    const w = Math.max(...xs) - Math.min(...xs) + 24;
    const h = Math.max(...ys) - Math.min(...ys) + 24;
    // Keep clear of the legend, toolbar, task bar and any open panel.
    const wide = width > 760;
    const left = wide ? 150 : 10;
    const right = wide && (selected || !$('#map-brief').hidden) ? 360 : 10;
    const top = wide ? 56 : 110;
    const bottom = 84;
    const roomX = Math.max(120, width - left - right);
    const roomY = Math.max(120, height - top - bottom);
    const k = Math.max(0.15, Math.min(1.6, roomX / w, roomY / h));
    const next = {
      k,
      x: left + roomX / 2 - ((Math.max(...xs) + Math.min(...xs)) / 2) * k,
      y: top + roomY / 2 - ((Math.max(...ys) + Math.min(...ys)) / 2) * k
    };
    if (now || still) {
      view = next;
      goal = null;
    } else goal = next;
    wake();
  }

  // Drawing --------------------------------------------------------------------
  const shown = (node) => !hidden.has(node.folder);
  function strength(node) {
    const focus = hover || selected;
    if (filter) return node.path.toLowerCase().includes(filter) ? 1 : 0.1;
    if (focus) return node === focus || focus.near.has(node) ? 1 : 0.12;
    if (lit.size) return lit.has(node.path) ? 1 : 0.16;
    return 1;
  }

  function curve(link) {
    const mx = (link.a.x + link.b.x) / 2;
    const my = (link.a.y + link.b.y) / 2;
    const bend = link.kind === 'calls' ? 0.14 : -0.1;
    return { x: mx - (link.b.y - link.a.y) * bend, y: my + (link.b.x - link.a.x) * bend };
  }

  function draw() {
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(view.x, view.y);
    context.scale(view.k, view.k);
    const night = dark();
    const ink = night ? '#e8eef7' : '#17263a';
    const quiet = night ? '#8d9db5' : '#5b6b82';
    const gold = night ? '#f2c94c' : '#b98600';

    context.textAlign = 'center';
    for (const region of regions) {
      if (hidden.has(region.folder)) continue;
      const hue = hueOf(region.folder);
      context.beginPath();
      context.arc(region.x, region.y, region.radius, 0, Math.PI * 2);
      context.fillStyle = shade(hue, night ? 60 : 50, night ? 0.05 : 0.045);
      context.fill();
      context.lineWidth = 1 / view.k;
      context.strokeStyle = shade(hue, night ? 66 : 45, 0.28);
      context.stroke();
      context.fillStyle = quiet;
      context.font = `600 ${12 / view.k}px Segoe UI, sans-serif`;
      context.fillText(region.folder, region.x, region.y - region.radius - 7 / view.k);
    }

    // Links stay out of the way until they answer a question.
    const focus = hover || selected;
    for (const link of links) {
      if (!shown(link.a) || !shown(link.b)) continue;
      const active = focus && (link.a === focus || link.b === focus);
      const picked = !focus && lit.has(link.a.path) && lit.has(link.b.path);
      // At rest only the links between production files show, very faintly.
      if (!active && !picked && (focus || lit.size || link.a.test || link.b.test)) continue;
      const control = curve(link);
      context.strokeStyle = active
        ? shade(hueOf(focus.folder), night ? 70 : 42, 0.8)
        : picked
          ? gold
          : night
            ? 'rgba(150,170,200,0.075)'
            : 'rgba(60,80,110,0.085)';
      context.lineWidth = (active || picked ? 1.3 : 0.8) / view.k;
      context.setLineDash(link.kind === 'imports' ? [] : [4 / view.k, 3 / view.k]);
      context.beginPath();
      context.moveTo(link.a.x, link.a.y);
      context.quadraticCurveTo(control.x, control.y, link.b.x, link.b.y);
      context.stroke();
    }
    context.setLineDash([]);

    for (const node of nodes) {
      if (!shown(node)) continue;
      const level = strength(node);
      const picked = lit.has(node.path);
      const hue = hueOf(node.folder);
      context.globalAlpha = level;
      context.beginPath();
      context.arc(node.x, node.y, node.r, 0, Math.PI * 2);
      context.fillStyle = picked
        ? gold
        : node.test
          ? night
            ? '#141c29'
            : '#ffffff'
          : shade(hue, night ? 64 : 50);
      context.fill();
      if (node.test && !picked) {
        context.lineWidth = 1.4;
        context.strokeStyle = shade(hue, night ? 62 : 48);
        context.stroke();
      }
      if (picked || node === selected) {
        context.beginPath();
        context.arc(node.x, node.y, node.r + 4, 0, Math.PI * 2);
        context.lineWidth = 1.4 / view.k;
        context.strokeStyle = picked ? gold : ink;
        context.stroke();
      }
      context.globalAlpha = 1;
    }

    // A few labels: whatever is in focus, then the most connected, never overlapping.
    const boxes = [];
    const size = 11.5 / view.k;
    const matters = (n) => n === focus || lit.has(n.path) || focus?.near.has(n);
    const ranked = nodes
      .filter((n) => shown(n) && strength(n) > 0.5)
      .sort(
        (a, b) => (b === focus) - (a === focus) || matters(b) - matters(a) || b.degree - a.degree
      );
    context.font = `${size}px Segoe UI, sans-serif`;
    let spare = view.k > 1.5 ? 60 : 12;
    for (const node of ranked) {
      if (!matters(node) && !filter && (focus || lit.size || spare <= 0)) continue;
      const y = node.y + node.r + size * 1.15;
      const half = context.measureText(node.name).width / 2 + 4;
      if (
        boxes.some((b) => Math.abs(b.y - y) < size * 1.25 && Math.abs(b.x - node.x) < b.half + half)
      )
        continue;
      boxes.push({ x: node.x, y, half });
      if (!matters(node)) spare--;
      context.lineWidth = 3.5 / view.k;
      context.lineJoin = 'round';
      context.strokeStyle = night ? 'rgba(17,23,34,.94)' : 'rgba(251,252,253,.94)';
      context.strokeText(node.name, node.x, y);
      context.fillStyle = ink;
      context.fillText(node.name, node.x, y);
    }
    context.restore();
  }

  // The map is still unless the camera is moving.
  function tick() {
    frame = 0;
    if (root.hidden) return;
    if (goal) {
      view.x += (goal.x - view.x) * 0.18;
      view.y += (goal.y - view.y) * 0.18;
      view.k += (goal.k - view.k) * 0.18;
      if (Math.abs(goal.k - view.k) < 0.002 && Math.abs(goal.x - view.x) < 0.5) {
        view = goal;
        goal = null;
      }
    }
    draw();
    if (goal) wake();
  }
  function wake() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  // Panels ---------------------------------------------------------------------
  function legend() {
    $('#map-legend').replaceChildren(
      ...folders.slice(0, 10).map((folder) => {
        const button = el('button', folder);
        button.type = 'button';
        button.style.setProperty('--hue', hueOf(folder));
        button.setAttribute('aria-pressed', 'true');
        button.onclick = () => {
          if (hidden.has(folder)) hidden.delete(folder);
          else hidden.add(folder);
          button.setAttribute('aria-pressed', String(!hidden.has(folder)));
          fit(false);
        };
        return button;
      })
    );
  }

  function copyButton(label, text) {
    const button = el('button', label, 'small-button');
    button.type = 'button';
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Copy blocked';
      }
    };
    return button;
  }

  function details(node) {
    selected = node;
    const card = $('#map-card');
    card.hidden = !node;
    if (!node) return wake();
    const close = el('button', 'Close', 'text-button');
    close.type = 'button';
    close.onclick = () => details(null);
    const head = el('header');
    head.append(el('h2', node.name), close);
    const facts = el(
      'p',
      `${number(node.symbol_count)} symbols, about ${number(node.tokens)} tokens to read whole`,
      'map-muted'
    );
    const list = el('ul');
    for (const [name, line] of node.symbols) {
      const item = el('li');
      item.append(el('span', name), el('code', ':' + line));
      list.append(item);
    }
    const uses = links.filter((l) => l.a === node).length;
    const used = links.filter((l) => l.b === node).length;
    card.replaceChildren(
      head,
      el('p', node.path, 'map-path'),
      facts,
      el('p', `Depends on ${uses}, used by ${used}`, 'map-muted'),
      list,
      copyButton('Copy path', node.path)
    );
    wake();
  }

  function meter(label, value, most, cls) {
    const row = el('div', undefined, 'map-meter ' + cls);
    const bar = el('i');
    row.append(el('span', label), bar, el('strong', number(value)));
    bar.style.setProperty('--share', String(Math.max(0.01, value / Math.max(1, most))));
    return row;
  }

  function brief(data) {
    const panel = $('#map-brief');
    panel.hidden = false;
    lit = new Map(data.paths.map((path) => [path, true]));
    details(null);
    const close = el('button', 'Clear', 'text-button');
    close.type = 'button';
    close.onclick = () => {
      lit = new Map();
      panel.hidden = true;
      $('#map-task input').value = '';
      fit(false);
    };
    const head = el('header');
    head.append(el('h2', 'What your assistant would get'), close);
    if (!data.paths.length) {
      panel.replaceChildren(
        head,
        el('p', data.reply.reason || 'Nothing matched. Name a file, class or function.')
      );
      return wake();
    }
    const sent = data.brief_tokens + data.range_tokens;
    const saved = data.file_tokens
      ? Math.max(0, Math.round((1 - sent / data.file_tokens) * 100))
      : 0;
    const total = el('p', undefined, 'map-saved');
    total.append(el('strong', saved + '%'), el('span', 'less to read than opening those files'));
    const lines = [...data.reply.results, ...(data.reply.callers || [])];
    const list = el('ol');
    for (const line of lines) list.append(el('li', line));
    panel.replaceChildren(
      head,
      total,
      meter('Whole files', data.file_tokens, data.file_tokens, 'whole'),
      meter('Brief plus its lines', sent, data.file_tokens, 'sent'),
      el(
        'p',
        `Brief ${number(data.brief_tokens)}, lines ${number(data.range_tokens)}. Estimated tokens (characters ÷ 4).`,
        'map-muted'
      ),
      list,
      copyButton('Copy brief', JSON.stringify(data.reply))
    );
    fit(false);
  }

  $('#map-task').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#map-task input');
    const button = $('#map-task button');
    const task = input.value.trim();
    if (!task || !loaded) return;
    button.disabled = true;
    try {
      const query = new URLSearchParams({ project: loaded, task });
      const response = await fetch('/api/preview?' + query);
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not build the brief.');
      brief(data);
    } catch (error) {
      $('#map-count').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  // Pointer --------------------------------------------------------------------
  const point = (event) => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const hit = (at) => {
    const x = (at.x - view.x) / view.k;
    const y = (at.y - view.y) / view.k;
    return nodes.find((n) => shown(n) && Math.hypot(n.x - x, n.y - y) < n.r + 6 / view.k) || null;
  };
  canvas.addEventListener('pointerdown', (event) => {
    const at = point(event);
    canvas.setPointerCapture(event.pointerId);
    drag = { node: hit(at), last: at, moved: false };
    goal = null;
  });
  canvas.addEventListener('pointermove', (event) => {
    const at = point(event);
    if (!drag) {
      const next = hit(at);
      canvas.style.cursor = next ? 'pointer' : 'grab';
      if (next !== hover) {
        hover = next;
        wake();
      }
      return;
    }
    const dx = at.x - drag.last.x;
    const dy = at.y - drag.last.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    if (drag.node) {
      drag.node.x += dx / view.k;
      drag.node.y += dy / view.k;
    } else {
      view.x += dx;
      view.y += dy;
    }
    drag.last = at;
    wake();
  });
  canvas.addEventListener('pointerup', () => {
    if (drag && !drag.moved) details(drag.node);
    drag = null;
  });
  canvas.addEventListener('pointercancel', () => (drag = null));
  canvas.addEventListener('pointerleave', () => {
    hover = null;
    wake();
  });
  function zoom(factor, at = { x: width / 2, y: height / 2 }) {
    const k = Math.max(0.12, Math.min(4, view.k * factor));
    view.x = at.x - ((at.x - view.x) / view.k) * k;
    view.y = at.y - ((at.y - view.y) / view.k) * k;
    view.k = k;
    goal = null;
    wake();
  }
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoom(event.deltaY < 0 ? 1.12 : 0.89, point(event));
    },
    { passive: false }
  );
  canvas.addEventListener('keydown', (event) => {
    const list = nodes.filter(shown).sort((a, b) => b.degree - a.degree);
    if (event.key === 'Escape') return details(null);
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(event.key) || !list.length)
      return;
    event.preventDefault();
    const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
    const index = list.indexOf(selected);
    details(list[(index + step + list.length) % list.length]);
    fit(false, [selected, ...selected.near]);
  });
  $('#map-filter').addEventListener('input', (event) => {
    filter = event.target.value.trim().toLowerCase();
    wake();
  });
  $('#map-fit').onclick = () => fit(false);
  $('#map-in').onclick = () => zoom(1.25);
  $('#map-out').onclick = () => zoom(0.8);

  // Modes ----------------------------------------------------------------------
  function show() {
    const id = project.value;
    const map = wanted === 'map' && Boolean(id);
    root.hidden = !map;
    shell.classList.toggle('mapping', map);
    document.querySelectorAll('[data-graph-mode]').forEach((button) => {
      const active = button.dataset.graphMode === (map ? 'map' : 'knowledge');
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      if (button.dataset.graphMode === 'map') button.disabled = !id && project.options.length < 2;
    });
    if (!map) return;
    resize();
    if (id !== loaded) load(id);
    wake();
  }
  document.querySelectorAll('[data-graph-mode]').forEach((button) => {
    button.onclick = () => {
      wanted = button.dataset.graphMode;
      // With several repositories none is preselected; open the first one.
      if (wanted === 'map' && !project.value && project.options.length > 1) {
        project.value = project.options[1].value;
        project.dispatchEvent(new Event('change'));
        return;
      }
      show();
    };
  });
  function resize() {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const first = !width;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = box.width;
    height = box.height;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (first && nodes.length) fit(true);
    wake();
  }
  new ResizeObserver(resize).observe(root);
  // The dashboard rewrites this label whenever the chosen repository changes.
  new MutationObserver(show).observe($('#scope-label'), { childList: true });
  project.addEventListener('change', show);
  // Refresh rereads the index, so the map has to be rebuilt too.
  $('#refresh').addEventListener('click', () => {
    loaded = '';
    show();
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== '/' || root.hidden) return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      event.preventDefault();
      event.stopPropagation();
      $('#map-filter').focus();
    },
    true
  );
  document.addEventListener('visibilitychange', wake);
  document.documentElement.addEventListener('toksmart-themechange', wake);
  show();
})();
