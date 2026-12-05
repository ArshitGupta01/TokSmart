// Home page behaviour: sample file map, token lens, sky constellation and reveals.
// The page reads fully without this script; it only adds movement and interaction.
(() => {
  'use strict';
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  // Constellation: file-like points drift in the sky and link when close or near the pointer.
  const canvas = document.getElementById('constellation');
  const context = canvas.getContext('2d');
  if (!context) return;
  let width = 0;
  let height = 0;
  let points = [];
  let pointer = null;
  let visible = true;
  let frame = 0;
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const count = Math.min(90, Math.round((width * height) / 15000));
    points = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      dx: (Math.random() - 0.5) * 0.22,
      dy: (Math.random() - 0.5) * 0.22,
      r: Math.random() * 1.6 + 0.7
    }));
    draw();
  }
  function line(a, b, strength) {
    context.strokeStyle = `rgba(150, 220, 255, ${strength})`;
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
  }
  function draw() {
    context.clearRect(0, 0, width, height);
    points.forEach((a, index) => {
      for (let j = index + 1; j < points.length; j++) {
        const distance = Math.hypot(a.x - points[j].x, a.y - points[j].y);
        if (distance < 118) line(a, points[j], 0.2 * (1 - distance / 118));
      }
      if (pointer) {
        const distance = Math.hypot(a.x - pointer.x, a.y - pointer.y);
        if (distance < 190) line(a, pointer, 0.55 * (1 - distance / 190));
      }
      context.fillStyle = 'rgba(220, 244, 255, 0.8)';
      context.beginPath();
      context.arc(a.x, a.y, a.r, 0, Math.PI * 2);
      context.fill();
    });
  }
  function tick() {
    frame = 0;
    if (!visible || document.hidden) return;
    for (const point of points) {
      point.x = (point.x + point.dx + width) % width;
      point.y = (point.y + point.dy + height) % height;
    }
    draw();
    frame = requestAnimationFrame(tick);
  }
  const start = () => {
    if (!still && !frame) frame = requestAnimationFrame(tick);
  };
  const hero = canvas.closest('.hero');
  hero.addEventListener('pointermove', (event) => {
    const box = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
  });
  hero.addEventListener('pointerleave', () => {
    pointer = null;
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
