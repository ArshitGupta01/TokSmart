// Home page behaviour: sample file map, token lens, sky constellation and reveals.
// The page reads fully without this script; it only adds movement and interaction.
(() => {
  'use strict';
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // An address typed while the page is already open is cleared too.
  window.addEventListener('hashchange', () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  });

  // In-page links scroll and move focus without adding "#section" to the address.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey) return;
    const link = event.target.closest('a[href^="#"]');
    const target = link && document.getElementById(link.getAttribute('href').slice(1));
    if (!target) return;
    event.preventDefault();
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  });

  // Facts about the four-file example in benchmark/fixture_sessions.
  const files = {
    store: {
      name: 'store.py',
      defines: ['SessionStore, line 1', 'SessionStore.get, line 5'],
      links: ['Imported by test_sessions.py', 'get is possibly called by auth.py']
    },
    auth: {
      name: 'auth.py',
      defines: ['authenticate, line 1'],
      links: ['Imported and called by handlers.py', 'Possibly calls get in store.py']
    },
    handlers: {
      name: 'handlers.py',
      defines: ['primary, line 4', 'secondary, line 9'],
      links: ['Imports auth.py', 'Imported by test_sessions.py']
    },
    test: {
      name: 'test_sessions.py',
      defines: ['SessionTests, line 7', 'test_known_and_unknown, line 8'],
      links: ['Imports handlers.py', 'Imports store.py']
    }
  };
  const list = (id, items) => {
    document.getElementById(id).replaceChildren(
      ...items.map((text) => {
        const item = document.createElement('li');
        item.textContent = text;
        return item;
      })
    );
  };
  function select(key) {
    document.getElementById('inspect-name').textContent = files[key].name;
    list('inspect-defines', files[key].defines);
    list('inspect-links', files[key].links);
    document.querySelectorAll('.map path').forEach((path) => {
      path.classList.toggle('on', path.dataset.link.split(' ').includes(key));
    });
  }
  document.querySelectorAll('.map input').forEach((input) => {
    input.addEventListener('change', () => select(input.value));
  });
  select(document.querySelector('.map input:checked').value);

  // Token lens: light every line, then dim to what is sent while the count falls.
  const sheet = document.getElementById('sheet');
  const value = document.getElementById('meter-value');
  const from = Number(value.dataset.from);
  const to = Number(value.dataset.to);
  sheet.querySelectorAll('.listing li').forEach((line, index) => {
    line.style.setProperty('--i', index);
  });
  let run = 0;
  function focusLines() {
    const mine = ++run;
    sheet.dataset.state = 'all';
    value.textContent = String(from);
    setTimeout(() => {
      if (mine !== run) return;
      sheet.dataset.state = 'focused';
      const started = performance.now();
      const step = (now) => {
        if (mine !== run) return;
        const t = Math.min(1, (now - started) / 1300);
        value.textContent = String(Math.round(from - (from - to) * (1 - (1 - t) ** 3)));
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, 700);
  }
  document.getElementById('replay').addEventListener('click', () => {
    if (!still) focusLines();
  });

  // Reveal each tile, and start the lens, the first time it scrolls into view.
  if (!still && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('motion');
    sheet.dataset.state = 'all';
    value.textContent = String(from);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          if (entry.target === sheet) focusLines();
          else entry.target.classList.add('seen');
        }
      },
      { threshold: 0.25 }
    );
    document.querySelectorAll('.reveal').forEach((node) => observer.observe(node));
    observer.observe(sheet);
  }

  // A soft light follows the pointer across the cards.
  document.querySelectorAll('.tile, .docs-main article, .score').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const box = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - box.left}px`);
      card.style.setProperty('--my', `${event.clientY - box.top}px`);
    });
  });

  // Mark the menu entry for the section in the middle of the screen.
  const menu = new Map(
    [...document.querySelectorAll('.bar-nav a')].map((link) => [
      link.getAttribute('href').slice(1),
      link
    ])
  );
  if ('IntersectionObserver' in window) {
    const spy = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const link = menu.get(entry.target.id);
          if (entry.isIntersecting) link.setAttribute('aria-current', 'true');
          else link.removeAttribute('aria-current');
        }
      },
      { rootMargin: '-45% 0px -54% 0px' }
    );
    menu.forEach((_link, id) => spy.observe(document.getElementById(id)));
  }

  // The window leans back at the top of the page and stands up as you scroll.
  const bar = document.querySelector('.bar');
  const productWindow = document.getElementById('window');
  function onScroll() {
    bar.classList.toggle('scrolled', window.scrollY > 24);
    if (still) return;
    const top = productWindow.parentElement.getBoundingClientRect().top;
    const lean = Math.max(0, Math.min(1, (top - 120) / (window.innerHeight * 0.7)));
    productWindow.style.setProperty('--tilt', `${(lean * 16).toFixed(2)}deg`);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  // Code galaxy: files as stars in two spiral arms, turning in three dimensions. Light
  // runs along the links, and the view leans toward the pointer.
  const canvas = document.getElementById('constellation');
  const context = canvas.getContext('2d');
  if (!context) return;
  let width = 0;
  let height = 0;
  let stars = [];
  let threads = [];
  let lean = { x: 0, y: 0 };
  let aim = { x: 0, y: 0 };
  let visible = true;
  let frame = 0;
  const tints = ['150,220,255', '190,170,255', '255,222,130', '140,240,205'];

  function seed() {
    let state = 7;
    const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
    const count = Math.min(460, Math.round(width / 3.2));
    stars = Array.from({ length: count }, (_, index) => {
      const arm = index % 2;
      const reach = Math.pow(random(), 0.62);
      const angle = arm * Math.PI + reach * 5.4 + (random() - 0.5) * 0.75;
      return {
        x: Math.cos(angle) * reach,
        z: Math.sin(angle) * reach,
        y: (random() - 0.5) * 0.2 * (1.1 - reach),
        r: random() < 0.07 ? 2.6 : random() * 1.2 + 0.5,
        tint: tints[(arm + (random() < 0.2 ? 2 : 0)) % tints.length],
        phase: random() * Math.PI * 2
      };
    });
    threads = [];
    stars.forEach((a, i) => {
      for (let j = i + 1; j < stars.length && threads.length < count; j++) {
        const b = stars[j];
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.11) {
          threads.push([i, j]);
          break;
        }
      }
    });
  }
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    seed();
    draw(0);
  }
  function draw(time) {
    context.clearRect(0, 0, width, height);
    lean.x += (aim.x - lean.x) * 0.04;
    lean.y += (aim.y - lean.y) * 0.04;
    const turn = time * 0.000055 + lean.x * 0.5;
    const tip = 0.46 + lean.y * 0.22;
    const radius = Math.max(width * 0.62, 420);
    const centre = { x: width / 2, y: Math.min(height * 0.36, 380) };
    const placed = stars.map((star) => {
      const x = star.x * Math.cos(turn) - star.z * Math.sin(turn);
      const z = star.x * Math.sin(turn) + star.z * Math.cos(turn);
      const y = star.y * Math.cos(tip) - z * Math.sin(tip);
      const depth = star.y * Math.sin(tip) + z * Math.cos(tip);
      const scale = 2.3 / (2.3 + depth);
      return { x: centre.x + x * radius * scale, y: centre.y + y * radius * scale, scale, star };
    });
    context.globalCompositeOperation = 'lighter';
    const core = context.createRadialGradient(
      centre.x,
      centre.y,
      0,
      centre.x,
      centre.y,
      radius * 0.5
    );
    core.addColorStop(0, 'rgba(90,170,255,0.2)');
    core.addColorStop(1, 'rgba(90,170,255,0)');
    context.fillStyle = core;
    context.fillRect(0, 0, width, height);
    context.lineWidth = 0.7;
    threads.forEach(([i, j], index) => {
      const a = placed[i];
      const b = placed[j];
      context.strokeStyle = `rgba(150,215,255,${0.13 * a.scale})`;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
      if (index % 9 === 0) {
        const t = (time / 1500 + index * 0.071) % 1;
        context.fillStyle = `rgba(255,224,130,${0.9 * Math.sin(t * Math.PI)})`;
        context.beginPath();
        context.arc(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 1.7, 0, Math.PI * 2);
        context.fill();
      }
    });
    for (const { x, y, scale, star } of placed) {
      const twinkle = 0.65 + 0.35 * Math.sin(time * 0.002 + star.phase);
      context.fillStyle = `rgba(${star.tint},${Math.min(1, scale * 0.82) * twinkle})`;
      context.beginPath();
      context.arc(x, y, star.r * scale, 0, Math.PI * 2);
      context.fill();
      if (star.r > 2) {
        context.fillStyle = `rgba(${star.tint},${0.13 * twinkle})`;
        context.beginPath();
        context.arc(x, y, star.r * scale * 5, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.globalCompositeOperation = 'source-over';
  }
  function tick(time) {
    frame = 0;
    if (!visible || document.hidden) return;
    draw(time);
    frame = requestAnimationFrame(tick);
  }
  const start = () => {
    if (!still && !frame) frame = requestAnimationFrame(tick);
  };
  const hero = canvas.closest('.hero');
  hero.addEventListener('pointermove', (event) => {
    aim = {
      x: event.clientX / window.innerWidth - 0.5,
      y: event.clientY / window.innerHeight - 0.5
    };
  });
  hero.addEventListener('pointerleave', () => {
    aim = { x: 0, y: 0 };
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) start();
    }).observe(canvas);
  }
  document.addEventListener('visibilitychange', start);
  window.addEventListener('resize', resize);
  resize();
  start();
})();
