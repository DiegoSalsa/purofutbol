(() => {
  'use strict';
  const view = document.getElementById('view'), sub = document.getElementById('sub');
  const state = { tab: 'partidos', partidos: null, canales: null };
  const TZ = 'America/Santiago';
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    n.append(...kids.filter((x) => x != null)); return n;
  };
  const dayLabel = (iso) => new Intl.DateTimeFormat('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z'));
  const todayCl = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  const get = async (p) => { const r = await fetch(p, { cache: 'no-cache' }); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };

  async function load() {
    view.replaceChildren(...[1, 2, 3, 4].map(() => el('div', { class: 'sk' })));
    try {
      [state.partidos, state.canales] = await Promise.all([get('data/partidos.json'), get('data/canales.json')]);
      render();
    } catch (e) {
      view.replaceChildren(el('div', { class: 'err' }, el('p', {}, 'No pudimos cargar los datos.'),
        el('button', { class: 'btn', type: 'button', onclick: load }, 'Reintentar')));
    }
  }
  const matchCard = (p) => el('div', { class: 'card' + (p.la_u ? ' u' : '') },
    el('div', { class: 't' }, `${p.local} vs ${p.visita}`),
    el('div', { class: 'm' }, [p.hora ? p.hora + ' h' : 'Hora por confirmar', p.ronda, p.estadio].filter(Boolean).join(' · ')),
    p.canal ? el('div', { class: 'm' }, 'Dónde ver: ' + p.canal) : null,
    p.referencia ? el('div', { class: 'row' }, el('a', { class: 'btn alt', href: p.referencia, target: '_blank', rel: 'noopener' }, 'Más información')) : null);

  function renderMatches(list, onlyUpcoming) {
    const t = todayCl(); let items = list, note = null;
    if (onlyUpcoming) {
      items = list.filter((p) => p.fecha >= t);
      if (!items.length) { items = list.slice(-20); note = 'No hay partidos próximos en el calendario. Se muestran los últimos.'; }
    }
    if (!items.length) return [el('p', {}, 'No hay partidos para mostrar.')];
    const out = note ? [el('p', { class: 'm' }, note)] : []; let cur = '';
    for (const p of items.slice(0, 60)) {
      if (p.fecha !== cur) { cur = p.fecha; out.push(el('h2', {}, dayLabel(cur))); }
      out.push(matchCard(p));
    }
    return out;
  }
  function renderChannels() {
    return state.canales.map((c) => el('div', { class: 'card' },
      el('div', { class: 't' }, c.nombre),
      el('div', { class: 'row' },
        c.externo ? el('a', { class: 'btn', href: c.url, target: '_blank', rel: 'noopener' }, 'Abrir en Safari')
                  : el('button', { class: 'btn', type: 'button', onclick: () => openPlayer(c) }, 'Ver'))));
  }
  function render() {
    document.querySelectorAll('.tabs button').forEach((b) => (b.dataset.tab === state.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    sub.textContent = state.tab === 'partidos' ? 'Liga de Primera 2026' : state.tab === 'la-u' ? 'Universidad de Chile' : 'Señales';
    const body = state.tab === 'partidos' ? renderMatches(state.partidos, true)
      : state.tab === 'la-u' ? renderMatches(state.partidos.filter((p) => p.la_u), false) : renderChannels();
    view.replaceChildren(...body);
  }
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b || !state.partidos) return;
    state.tab = b.dataset.tab; render(); scrollTo(0, 0);
  });

  /* Reproductor: HLS nativo en iOS, iframe, fallback y "Abrir en Safari". iOS exige gesto: botón Reproducir. */
  const player = document.getElementById('player'), stage = document.getElementById('p-stage'), msg = document.getElementById('p-msg');
  function openPlayer(c) {
    document.getElementById('p-title').textContent = c.nombre; msg.textContent = '';
    player.hidden = false; stage.replaceChildren();
    const tryChannel = (ch, fb) => {
      stage.replaceChildren();
      if (ch.tipo === 'hls') {
        const v = el('video', { controls: '', playsinline: '', 'webkit-playsinline': '', preload: 'none' });
        v.addEventListener('error', () => fail(ch, fb));
        v.src = ch.url;
        const ov = el('div', { class: 'overlay' }, el('button', { class: 'btn', type: 'button', onclick: () => { ov.remove(); v.play().catch(() => fail(ch, fb)); } }, 'Reproducir'));
        stage.append(v, ov);
      } else {
        const f = el('iframe', { allow: 'autoplay; fullscreen; encrypted-media', allowfullscreen: '', referrerpolicy: 'no-referrer' });
        const ov = el('div', { class: 'overlay' }, el('button', { class: 'btn', type: 'button', onclick: () => { f.src = ch.url; ov.remove(); } }, 'Reproducir'));
        stage.append(f, ov);
      }
    };
    const fail = (ch, fb) => {
      const next = fb && state.canales.find((x) => x.id === fb);
      if (next) { msg.textContent = 'La señal falló, probando alternativa.'; tryChannel(next, next.fallback); return; }
      msg.textContent = 'No se pudo reproducir. ';
      msg.append(el('a', { class: 'btn', href: ch.url, target: '_blank', rel: 'noopener' }, 'Abrir en Safari'));
    };
    tryChannel(c, c.fallback);
  }
  document.getElementById('p-close').addEventListener('click', () => { player.hidden = true; stage.replaceChildren(); });

  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js', { scope: './' }).catch((e) => console.error('sw', e)));
  load();
})();
