// Theme switch shared by the website, the phone page and the local dashboard: a small sky
// where the sun sets into a moon, and the new theme spreads out from the switch.
(() => {
  const storageKey = 'toksmart_theme';
  const root = document.documentElement;
  const defaultMode = root.dataset.defaultTheme === 'dark' ? 'dark' : 'system';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const color = document.querySelector('meta[name="theme-color"]');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  function normalize(value) {
    return value === 'light' || value === 'dark' || value === 'system' ? value : defaultMode;
  }

  let mode = defaultMode;
  try {
    mode = normalize(localStorage.getItem(storageKey));
  } catch {
    // Keep the page default when browser storage is unavailable.
  }

  const resolve = () => (mode === 'system' ? (system.matches ? 'dark' : 'light') : mode);

  function apply() {
    const resolved = resolve();
    const changed = root.dataset.theme !== resolved;
    root.dataset.theme = resolved;
    root.classList.toggle('dark', resolved === 'dark');
    if (color) color.content = resolved === 'dark' ? '#07131f' : '#eef4f9';
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      button.setAttribute('aria-checked', String(resolved === 'dark'));
    });
    if (changed) root.dispatchEvent(new Event('toksmart-themechange'));
  }

  const style = `
.sky-switch{--w:68px;--h:34px;position:relative;flex:none;width:var(--w);height:var(--h);padding:0;
  overflow:hidden;border:0;border-radius:99px;cursor:pointer;isolation:isolate;
  background:linear-gradient(180deg,#58aef0,#bfe6ff);
  box-shadow:inset 0 2px 6px rgb(0 30 70/.35),0 0 0 1px rgb(255 255 255/.28);
  transition:box-shadow .5s}
.sky-switch:focus-visible{outline:2px solid #f4cf4e;outline-offset:3px}
.sky-switch i{position:absolute;display:block;pointer-events:none}
.sky-switch .night{inset:0;z-index:-2;background:linear-gradient(180deg,#071230,#27366f);opacity:0;transition:opacity .7s}
.sky-switch .star{width:2px;height:2px;border-radius:50%;background:#fff;box-shadow:0 0 4px 1px rgb(255 255 255/.8);
  opacity:0;transform:translateY(14px);transition:opacity .5s,transform .7s cubic-bezier(.2,.9,.3,1.4)}
.sky-switch .star:nth-of-type(2){left:11px;top:8px}
.sky-switch .star:nth-of-type(3){left:22px;top:21px;transition-delay:.08s}
.sky-switch .star:nth-of-type(4){left:30px;top:7px;transition-delay:.16s}
.sky-switch .star:nth-of-type(5){left:8px;top:23px;transition-delay:.22s}
.sky-switch .cloud{right:-4px;bottom:-9px;width:30px;height:15px;border-radius:99px;background:#fff;
  box-shadow:-13px 3px 0 -2px #fff,7px -5px 0 -3px #eaf7ff,-24px 8px 0 -3px #eaf7ff;
  transition:transform .6s cubic-bezier(.5,0,.2,1)}
.sky-switch .orb{left:4px;top:4px;width:26px;height:26px;overflow:hidden;border-radius:50%;
  background:radial-gradient(circle at 35% 32%,#fff6b8,#ffd23f 55%,#ff9d1c);
  box-shadow:0 0 0 4px rgb(255 214 90/.28),0 0 0 9px rgb(255 214 90/.14),0 0 18px 4px rgb(255 190 40/.55);
  transition:transform .65s cubic-bezier(.45,-.25,.25,1.35),box-shadow .6s,background .5s}
.sky-switch .shade{inset:0;border-radius:50%;background:radial-gradient(circle at 35% 32%,#f4f6ff,#cfd6ee);
  transform:translateX(-110%) rotate(-30deg);transition:transform .7s cubic-bezier(.45,0,.2,1)}
.sky-switch .shade::before,.sky-switch .shade::after{content:'';position:absolute;border-radius:50%;background:#a9b3d6}
.sky-switch .shade::before{width:8px;height:8px;left:12px;top:5px;box-shadow:-6px 9px 0 -1.5px #a9b3d6}
.sky-switch .shade::after{width:5px;height:5px;left:15px;top:16px}
.sky-switch[aria-checked=true] .night{opacity:1}
.sky-switch[aria-checked=true] .orb{transform:translateX(calc(var(--w) - 34px)) rotate(360deg);
  box-shadow:0 0 0 4px rgb(190 205 255/.18),0 0 0 9px rgb(190 205 255/.09),0 0 18px 3px rgb(150 170 255/.5)}
.sky-switch[aria-checked=true] .shade{transform:none}
.sky-switch[aria-checked=true] .star{opacity:1;transform:none}
.sky-switch[aria-checked=true] .cloud{transform:translateY(26px)}
.sky-switch:hover .orb{filter:brightness(1.08)}
::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}
@media (prefers-reduced-motion:reduce){.sky-switch,.sky-switch i,.sky-switch i::before{transition:none!important}}
`;

  function dress() {
    if (!document.querySelector('#sky-switch-style') && document.head?.appendChild) {
      const sheet = document.createElement('style');
      sheet.id = 'sky-switch-style';
      sheet.textContent = style;
      document.head.appendChild(sheet);
    }
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      if (button.children.length) return;
      button.classList.add('sky-switch');
      button.innerHTML =
        '<i class="night"></i><i class="star"></i><i class="star"></i><i class="star"></i>' +
        '<i class="star"></i><i class="cloud"></i><i class="orb"><i class="shade"></i></i>';
    });
    apply();
  }

  function save(next) {
    mode = next;
    try {
      localStorage.setItem(storageKey, mode);
    } catch {
      // The chosen theme still applies to this page.
    }
  }

  apply();
  document.addEventListener('DOMContentLoaded', dress);
  system.addEventListener('change', apply);
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-theme-toggle]');
    if (!button) return;
    save(resolve() === 'dark' ? 'light' : 'dark');
    if (!document.startViewTransition || calm.matches) {
      apply();
      return;
    }
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    // The switch flips first; the page then follows in a circle from it.
    button.setAttribute('aria-checked', String(mode === 'dark'));
    document.startViewTransition(apply).ready.then(() => {
      root.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
        {
          duration: 750,
          easing: 'cubic-bezier(.4,0,.2,1)',
          pseudoElement: '::view-transition-new(root)'
        }
      );
    });
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    mode = normalize(event.newValue);
    apply();
  });
})();
