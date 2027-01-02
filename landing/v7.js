/* Alacrán website behaviour. Everything here is an extra: with this file missing every page still reads and links work. */
(() => {
  const root = document.documentElement;
  root.classList.add('js');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // Moving headings: one span per word, named as a whole so a screen reader hears one sentence. The CSS does the moving.
  if (!reduced && 'IntersectionObserver' in window) {
    const seen = new IntersectionObserver((all) => all.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); seen.unobserve(x.target); } }), { rootMargin: '0px 0px -12% 0px' });
    $$('.sec h2, .cta h2, .gather h2 > span').forEach((h) => {
      const head = h.closest('h2'), text = h.textContent;
      if (!head.hasAttribute('aria-label')) head.setAttribute('aria-label', head.textContent);
      h.replaceChildren(...text.split(' ').flatMap((word, i) => {
        const w = document.createElement('span');
        w.className = 'w'; w.textContent = word; w.style.setProperty('--i', i);
        return i ? [' ', w] : [w];
      }));
      // The closing line and the scene follow the scrollbar where the browser can do that, not this observer.
      if (h.closest('.sec') || !CSS.supports('animation-timeline: view()')) { h.classList.add('words'); seen.observe(h); }
    });
  }

  // Header: a toggle on narrow screens, a hairline once the page scrolls.
  const nav = $('.nav'), toggle = $('.nav-toggle');
  const setNav = (open) => { nav.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open)); };
  toggle.addEventListener('click', () => setNav(!nav.classList.contains('open')));
  const onScroll = () => nav.classList.toggle('is-scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Menus are <details>: one open at a time, closed by a click elsewhere or Escape.
  const menus = $$('details.dl, details.guides');
  menus.forEach((d) => d.addEventListener('toggle', () => { if (d.open) menus.forEach((o) => { if (o !== d) o.open = false; }); }));
  document.addEventListener('click', (e) => {
    menus.forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    if (!nav.contains(e.target) || e.target.closest('.nav-links a')) setNav(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = menus.find((d) => d.open);
    if (open) { open.open = false; $('summary', open).focus(); } else if (nav.classList.contains('open')) { setNav(false); toggle.focus(); }
  });

  // File tabs.
  const tabs = $$('[role="tab"]');
  const show = (i) => tabs.forEach((t, k) => {
    t.setAttribute('aria-selected', String(k === i));
    t.tabIndex = k === i ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = k !== i;
  });
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(i));
    t.addEventListener('keydown', (e) => {
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const n = (to + tabs.length) % tabs.length;
      show(n); tabs[n].focus();
    });
  });

  // The hero: one real decision. It plays once, then presses Keep by itself unless someone touches it first.
  const demo = $('.demo');
  if (demo) {
    const ctl = $('.demo-ctl', demo), slot = $('.save-new', demo), now = $('.now', demo), done = $('.done', demo);
    const btn = Object.fromEntries($$('[data-do]', demo).map((b) => [b.dataset.do, b]));
    const first = slot.textContent;
    let auto = [], left = 0, since = 0;
    // Give both windows the height they need in every state, so saving never moves the page under the reader.
    const file = $('.win-file', demo), chat = $('.win-chat', demo);
    const reserve = () => {
      const { state } = demo.dataset, line = now.textContent;
      file.style.minHeight = chat.style.minHeight = '';
      demo.dataset.state = 'kept'; now.textContent ||= `"${first}"`;
      const h = file.offsetHeight;
      demo.dataset.state = 'wait';
      chat.style.minHeight = `${chat.offsetHeight}px`;
      demo.dataset.state = state; now.textContent = line;
      file.style.minHeight = `${h}px`;
    };
    const cancel = () => { auto.forEach(clearTimeout); auto = []; };
    const settle = (state, text, message) => {
      cancel();
      demo.classList.remove('is-paused');
      delete demo.dataset.play;
      demo.dataset.state = state;
      slot.textContent = text;
      now.textContent = state === 'kept' ? `"${text}"` : '';
      done.textContent = message;
      ctl.hidden = false;
      ctl.textContent = 'Play it again';
    };
    const edit = (on) => {
      const text = $('input', slot)?.value.trim() || slot.textContent || first;
      demo.dataset.state = on ? 'edit' : 'wait';
      btn.change.textContent = on ? 'Don’t change' : 'Change';
      if (!on) { slot.textContent = first; return; }
      const box = document.createElement('input');
      box.value = text; box.maxLength = 90; box.setAttribute('aria-label', 'New wording');
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter') keep(); });
      slot.replaceChildren(box);
      box.focus();
    };
    const keep = () => { settle('kept', $('input', slot)?.value.trim() || slot.textContent || first, 'Saved to your company file.'); btn.change.textContent = 'Change'; };
    btn.keep.addEventListener('click', keep);
    btn.discard.addEventListener('click', () => { btn.change.textContent = 'Change'; settle('gone', first, 'Not saved. The file stays as it was.'); });
    btn.change.addEventListener('click', () => edit(demo.dataset.state !== 'edit'));

    const schedule = (ms) => {
      left = ms; since = performance.now();
      auto = [setTimeout(() => btn.keep.classList.add('press'), ms - 260), setTimeout(() => { btn.keep.classList.remove('press'); keep(); }, ms)];
    };
    // The first time, it waits for the page's opening to finish.
    const play = (lead = 0) => {
      demo.style.setProperty('--lead', `${lead}ms`);
      settle('wait', first, '');
      void demo.offsetWidth;
      demo.dataset.play = '1';
      ctl.textContent = 'Pause';
      schedule(8200 + lead);
    };
    ctl.addEventListener('click', () => {
      if (!demo.dataset.play) { if (reduced) { settle('wait', first, ''); ctl.hidden = true; } else play(); return; }
      const paused = demo.classList.toggle('is-paused');
      ctl.textContent = paused ? 'Continue' : 'Pause';
      if (paused) { cancel(); left -= performance.now() - since; } else schedule(Math.max(left, 400));
    });
    // A hand on the card means the visitor has taken over.
    const take = (e) => { if (demo.dataset.play && !e.target.closest('.demo-ctl')) { cancel(); delete demo.dataset.play; ctl.hidden = true; } };
    demo.addEventListener('pointerdown', take);
    $('.save', demo).addEventListener('pointerenter', take);
    demo.addEventListener('focusin', take);
    reserve(); // before a link such as /#day has worked out where to scroll to
    document.fonts.ready.then(reserve);
    addEventListener('resize', reserve);
    if (!reduced) play(700);
  }

  // Mac install help: a Mac download opens the instructions; the download itself still goes ahead.
  const mac = $('dialog.mac-help');
  document.addEventListener('click', (e) => {
    if (!e.target.closest('a[href$=".dmg"]')) return;
    menus.forEach((d) => { d.open = false; });
    if (!mac.open) mac.showModal();
  });
  mac.addEventListener('click', (e) => { if (e.target === mac) mac.close(); });

  // Copy buttons: a command, or a question to paste into a chat.
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    const src = $('code, blockquote', b.parentElement);
    b.dataset.label ||= b.textContent;
    try { await navigator.clipboard.writeText(src.textContent); b.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(src); b.textContent = 'Press Cmd+C to copy'; }
    setTimeout(() => { b.textContent = b.dataset.label; }, 2200);
  });

  // The left menu can be taller than the window: open it at the page you are on.
  const here = $('.side a[aria-current]');
  if (here) { const side = here.closest('.side'); side.scrollTop = here.offsetTop - side.clientHeight / 2; }

  // "On this page": mark the section being read.
  const toc = $$('.toc li');
  if (toc.length) {
    const heads = toc.map((li) => document.getElementById(li.dataset.t));
    const spy = () => {
      let on = 0;
      heads.forEach((h, i) => { if (h.getBoundingClientRect().top < innerHeight * .3) on = i; });
      if (innerHeight + scrollY >= root.scrollHeight - 4) on = toc.length - 1;
      toc.forEach((li, i) => li.classList.toggle('on', i === on));
    };
    addEventListener('scroll', spy, { passive: true });
    spy();
  }
})();
