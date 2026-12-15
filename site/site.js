import { weeks, agentNames, matchingViews, sampleLink, readSample, runs, attempts } from './tour.mjs';

const root = document.documentElement;
const themeButton = document.querySelector('#theme');
themeButton.hidden = false;
function applyTheme(theme) {
  root.dataset.theme = theme;
  themeButton.setAttribute('aria-label', `Switch to ${theme === 'light' ? 'dark' : 'light'} theme`);
}
try {
  applyTheme(localStorage.getItem('openeval-site-theme') === 'light' ? 'light' : 'dark');
} catch {
  applyTheme('dark');
}
themeButton.addEventListener('click', () => {
  const theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(theme);
  try {
    localStorage.setItem('openeval-site-theme', theme);
  } catch {
    /* Theme still works without persistence. */
  }
});
const rows = [...document.querySelectorAll('[data-run]')];
let metric = 'pass',
  pinned = 0;
function detail(index, temporary = false) {
  document.querySelector('#selection-label').textContent =
    `${runs[index].name} · ${temporary ? 'INSPECTION' : 'PINNED INSPECTION'}`;
  const run = runs[index];
  document.querySelector('#selection-detail').textContent =
    metric === 'pass'
      ? `${run.passed} of 40 example attempts passed. Five attempts each on eight sample tasks.`
      : metric === 'time'
        ? `${run.time} seconds median duration across 40 example attempts. Lower is faster.`
        : `${run.tokens.toLocaleString('en-US')} input + output tokens across 40 example attempts. Cost is unavailable.`;
}
function paint() {
  rows.forEach((row, index) => {
    const run = runs[index];
    const value =
      metric === 'pass'
        ? `${(run.passed / 40) * 100}%`
        : metric === 'time'
          ? `${run.time} s`
          : `${run.tokens / 1000}k`;
    const amount =
      metric === 'pass' ? run.passed / 40 : metric === 'time' ? run.time / 60 : run.tokens / 140000;
    row.querySelector('.bar').style.setProperty('--amount', `${amount * 100}%`);
    row.querySelector('strong').textContent = value;
    row.setAttribute('aria-pressed', String(pinned === index));
    row.setAttribute(
      'aria-label',
      `${run.name}, ${metric === 'pass' ? 'pass rate' : metric}, ${value}. Pin inspection`,
    );
  });
  if (pinned !== null) detail(pinned);
}
rows.forEach((row, index) => {
  row.addEventListener('mouseenter', () => detail(index, true));
  row.addEventListener('focus', () => detail(index, true));
  const restore = () => {
    if (pinned !== null) detail(pinned);
    else clearInspection();
  };
  row.addEventListener('mouseleave', restore);
  row.addEventListener('blur', restore);
  row.addEventListener('click', () => {
    pinned = index;
    paint();
  });
});
document.querySelectorAll('[data-metric]').forEach((button) =>
  button.addEventListener('click', () => {
    metric = button.dataset.metric;
    document
      .querySelectorAll('[data-metric]')
      .forEach((control) => control.setAttribute('aria-pressed', String(control === button)));
    paint();
    if (pinned === null) clearInspection();
  }),
);
document.querySelector('.preview').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  pinned = null;
  paint();
  clearInspection();
});
function clearInspection() {
  document.querySelector('#selection-label').textContent = 'INSPECTION CLEARED';
  document.querySelector('#selection-detail').textContent =
    'Hover, focus, or select a run to inspect its values.';
}
paint();
document.querySelector('#copy-install').addEventListener('click', async () => {
  const status = document.querySelector('#copy-status');
  try {
    await navigator.clipboard.writeText(document.querySelector('#install-command').textContent);
    status.textContent = 'Commands copied. Paste them into your terminal.';
  } catch {
    status.textContent = 'Clipboard unavailable. Select the commands above and copy them manually.';
  }
});

// A bounded synthetic cohort makes the complete chart-to-message journey explorable.
const dialog = document.querySelector('#evidence-dialog');
const runSelect = document.querySelector('#evidence-run');
const filterSelect = document.querySelector('#evidence-filter');
const attemptList = dialog.querySelector('.attempt-list');
const compactEvidence = matchMedia('(max-width: 760px)');
let selectedAttempt = 0;
function renderMessages(attempt) {
  document.querySelector('#transcript-title').textContent =
    `Attempt ${String(attempt.index + 1).padStart(2, '0')} · ${attempt.task.name}`;
  const outcome = document.querySelector('#attempt-outcome');
  outcome.textContent = attempt.passed ? '✓ Passed' : '× Failed';
  outcome.style.color = attempt.passed ? 'var(--teal)' : 'var(--fail)';
  document.querySelector('#attempt-metrics').textContent =
    `${attempt.duration} s · ${attempt.tokens.toLocaleString('en-US')} I/O tokens · Cost unavailable`;
  const messages = document.querySelector('#example-messages');
  messages.replaceChildren();
  const addMessage = (role, text) => {
    const card = document.createElement('article');
    card.className = `message ${role.toLowerCase()}`;
    const label = document.createElement('span');
    label.className = 'role';
    label.textContent = role;
    const body = document.createElement('p');
    body.textContent = text;
    card.append(label, body);
    messages.append(card);
  };
  const task = attempt.task;
  addMessage('USER', task.prompt);
  addMessage('ASSISTANT', task.action);
  const tool = document.createElement('details');
  tool.className = 'message';
  tool.open = !attempt.passed;
  const summary = document.createElement('summary');
  summary.textContent = attempt.passed ? 'Example checks passed' : 'Example check failed';
  const output = document.createElement('pre');
  output.textContent = '✓ ' + task.check + '\n' + (attempt.passed ? '✓ ' + task.ok : '× ' + task.issue);
  tool.append(summary, output);
  messages.append(tool);
  addMessage(
    'ASSISTANT',
    attempt.passed ? task.ok : 'I can reproduce this. I’ll ' + task.fix[0].toLowerCase() + task.fix.slice(1),
  );
  if (task.demo) {
    const jump = document.createElement('a');
    jump.href = '#playground';
    jump.className = 'text-action';
    jump.textContent = 'Try the ' + task.name.toLowerCase() + ' reference →';
    jump.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      dialog.close();
      showDemo(false);
      const button = document.querySelector('[data-demo="' + task.demo + '"]');
      button.click();
      button.focus({ preventScroll: true });
    });
    messages.append(jump);
  }
}
function renderAttempts() {
  const run = runs[Number(runSelect.value)];
  const cohort = attempts(run);
  const visible = cohort.filter(
    (a) => filterSelect.value === 'all' || (filterSelect.value === 'passed') === a.passed,
  );
  if (!visible.some((a) => a.index === selectedAttempt)) selectedAttempt = visible[0]?.index ?? 0;
  document.querySelector('#evidence-summary').textContent =
    `${visible.length} shown · ${run.passed}/40 passed · ${40 - run.passed} failed`;
  const grid = document.querySelector('#attempt-grid');
  grid.replaceChildren();
  visible.forEach((attempt) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.outcome = attempt.passed ? 'passed' : 'failed';
    button.textContent = `${attempt.passed ? '✓' : '×'} ${String(attempt.index + 1).padStart(2, '0')}`;
    button.setAttribute(
      'aria-label',
      `Attempt ${attempt.index + 1}, ${attempt.task.name}, ${attempt.passed ? 'passed' : 'failed'}`,
    );
    button.setAttribute('aria-pressed', String(attempt.index === selectedAttempt));
    button.addEventListener('click', () => {
      selectedAttempt = attempt.index;
      [...grid.children].forEach((control) =>
        control.setAttribute('aria-pressed', String(control === button)),
      );
      renderMessages(attempt);
      if (compactEvidence.matches) {
        attemptList.open = false;
        dialog.scrollTop = 0;
        dialog.querySelector('#transcript-title').focus({preventScroll: true});
      }
    });
    grid.append(button);
  });
  renderMessages(cohort[selectedAttempt]);
}
function openEvidence(failedRoute = false) {
  document.querySelector('#tour').pause();
  if (failedRoute) {
    pinned = 0;
    paint();
  }
  runSelect.value = String(pinned ?? 0);
  filterSelect.value = 'all';
  selectedAttempt = 0;
  renderAttempts();
  attemptList.open = !compactEvidence.matches;
  dialog.showModal();
  dialog.scrollTop = 0;
}
document.querySelector('#open-evidence').addEventListener('click', () => openEvidence());
document.querySelector('#tour-evidence').addEventListener('click', () => openEvidence(true));
document.querySelector('#close-evidence').addEventListener('click', () => dialog.close());
document.querySelector('#evidence-install').addEventListener('click', () => dialog.close());
runSelect.addEventListener('change', () => {
  pinned = Number(runSelect.value);
  paint();
  renderAttempts();
});
filterSelect.addEventListener('change', () => {
  renderAttempts();
  attemptList.open = true;
});

const demos = {
  route: {
    name: 'Route planner',
    id: 'map-route-planner-v2',
    kind: '01 / 03 · Web interface',
    question: 'Will the route stop at the finish?',
    tip: 'Select the watchtower, then advance to the finish. Try to go one step further.',
    check:
      'The last stop stays selected when you advance again. Invalid stops are rejected and Reset returns you to Start.',
    judge: 'Can you follow the trail and identify the next stop without relying on color?',
  },
  marbles: {
    name: 'Marble lab',
    id: 'kinetic-marble-lab',
    kind: '02 / 03 · Canvas physics',
    question: 'Can you repeat a launch?',
    tip: 'Pause the board. Reset it, then tap Launch. The score should climb by one even with the clock stopped. Resume to see the bounce.',
    check:
      'All 18 marbles start with a zero score and clock. Stepping moves the simulation, the first interaction scores and Reset clears both counters.',
    judge: 'Do the marbles change direction on contact? Slow the tempo to inspect two colliding marbles.',
  },
  fireflies: {
    name: 'Firefly garden',
    id: 'firefly-garden',
    kind: '03 / 03 · Canvas motion',
    question: 'Do the lights follow you?',
    tip: 'Tap a water lily, then another across the pond. Watch the fireflies gather and slowly return to the reeds.',
    check:
      'The scene starts with 48 fireflies. Time and particle positions change, interaction adds to the score and Reset clears both counters.',
    judge: 'Do the fireflies move independently? Try a different spot and see how the flock responds.',
  },
};
let demo = 'route';
const stage = document.querySelector('#live-demo');
const playButton = document.querySelector('#play-demo');
const stopButton = document.querySelector('#stop-demo');
const demoState = document.querySelector('#demo-state');
const demoButtons = document.querySelectorAll('[data-demo]');
function showDemo(active, focus = false) {
  const scene = demos[demo];
  stage.replaceChildren();
  stage.hidden = !active;
  stopButton.hidden = !active;
  playButton.hidden = active;
  if (!active) {
    demoState.textContent = scene.name + ' is ready to play.';
    if (focus) playButton.focus({ preventScroll: true });
    return;
  }
  document.querySelector('#tour').pause();
  const frame = document.createElement('iframe');
  frame.title = scene.name + ' reference demo';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.src = playButton.href;
  if (focus) frame.addEventListener('load', () => frame.focus({ preventScroll: true }), { once: true });
  stage.append(frame);
  demoState.textContent = scene.name + ' opened. Use Stop demo to close it.';
}
demoButtons.forEach((button) =>
  button.addEventListener('click', () => {
    if (demo === button.dataset.demo) return;
    demo = button.dataset.demo;
    const scene = demos[demo];
    demoButtons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    for (const field of ['kind', 'question', 'tip', 'check', 'judge']) {
      document.querySelector('#case-' + field).textContent = scene[field];
    }
    playButton.href = 'demos/' + scene.id + '.html';
    playButton.querySelector('img').src = 'demos/' + scene.id + '.svg';
    playButton.querySelector('span').lastChild.textContent = 'Play ' + scene.name.toLowerCase();
    document.querySelector('#case-file').href =
      'https://github.com/RasputinKaiser/OpenEval/blob/main/cases/visual-code/visual-' +
      scene.id +
      '.case.json';
    document.querySelector('#demo-full').href = playButton.href;
    showDemo(!stage.hidden);
  }),
);
playButton.addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  showDemo(true, event.detail === 0);
});
stopButton.addEventListener('click', () => showDemo(false, true));

// Playback and downloads still work with JavaScript disabled.
const film = document.querySelector('#tour');
const filmJumps = document.querySelector('.film-jumps');
if (film && filmJumps) {
  const chapters = [...filmJumps.querySelectorAll('[data-seek]')];
  filmJumps.hidden = false;
  let requestedTime = null;
  function seekWhenReady() {
    if (requestedTime == null || film.readyState === 0) return;
    film.currentTime = requestedTime;
    requestedTime = null;
  }
  film.addEventListener('loadedmetadata', seekWhenReady);
  for (const chapter of chapters) {
    chapter.addEventListener('click', async () => {
      requestedTime = Number(chapter.dataset.seek);
      seekWhenReady();
      try {
        await film.play();
      } catch {
        film.focus();
      }
    });
  }
  let playingChapter;
  function updateChapter() {
    const current = film.ended ? undefined : chapters.findLast(item => Number(item.dataset.seek) <= film.currentTime);
    if (current === playingChapter) return;
    playingChapter?.removeAttribute('aria-current');
    current?.setAttribute('aria-current', 'true');
    playingChapter = current;
  }
  film.addEventListener('timeupdate', updateChapter);
  film.addEventListener('ended', updateChapter);
}

const find = (id) => document.getElementById(id);
const plot = find('weeks');
const reader = find('excerpt');
const search = find('find-sample');
search.closest('.sample-find').hidden = false;
const modes = [...document.querySelectorAll('[data-mode]')];
const initial = readSample(location.search);
let selected = initial.index;
let mode = initial.view;
let previousSelection = initial.index;
let matchesByView = weeks.map(w => matchingViews(w, ''));
let matches = weeks.map((_, i) => i);
const bars = weeks.map((w, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute(
    'aria-label',
    w.date + ', ' + w.total + ' sessions. Read ' + w.project + ', ' + w.subject,
  );
  button.title = w.date + ' · ' + w.project + ' · ' + w.total + ' sessions';
  const stack = document.createElement('span');
  stack.className = 'stack';
  stack.style.height = (w.total / 50) * 100 + '%';
  w.counts.forEach((count, agent) => {
    const piece = document.createElement('i');
    piece.dataset.agent = agent;
    piece.style.flexGrow = String(count);
    stack.append(piece);
  });
  button.append(stack);
  button.addEventListener('click', () => selectWeek(i));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = matches.indexOf(i);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? matches.length - 1
          : index + (event.key === 'ArrowLeft' ? -1 : 1);
    const target = matches[Math.min(matches.length - 1, Math.max(0, next))];
    selectWeek(target);
    bars[target].focus();
  });
  plot.append(button);
  return button;
});
// Match highlighting stays text-only, including pasted markup and punctuation.
function marked(el, value, term) {
  el.replaceChildren();
  if (!term) { el.textContent = value; return; }
  const lower = value.toLowerCase();
  let cursor = 0;
  for (let i = lower.indexOf(term); i !== -1; i = lower.indexOf(term, cursor)) {
    const mark = document.createElement('mark');
    mark.textContent = value.slice(i, i + term.length);
    el.append(value.slice(cursor, i), mark);
    cursor = i + term.length;
  }
  el.append(value.slice(cursor));
}

function selectWeek(index, requestedMode, updateLink = true) {
  selected = index;
  const w = weeks[index];
  const q = search.value.trim().toLowerCase();
  if (w) {
    previousSelection = index;
    mode = requestedMode ?? (q ? matchesByView[index][0] : mode);
    const link = sampleLink(index, mode);
    if (updateLink && location.search + location.hash !== link) history.replaceState(null, '', link);
  }
  find('share-chat').disabled = !w;
  find('clear-sample').hidden = !search.value;
  const active = matches.indexOf(index);
  bars.forEach((button, i) => {
    button.disabled = !matches.includes(i);
    button.tabIndex = i === index ? 0 : -1;
    button.setAttribute('aria-pressed', String(i === index));
  });
  find('previous-chat').disabled = active <= 0;
  find('next-chat').disabled = active < 0 || active === matches.length - 1;
  find('week-count').textContent = w ? w.total + ' sessions' : 'No matching chats';
  marked(find('week-date'), w ? 'Week of ' + w.date : '', q);
  document.querySelectorAll('.key b').forEach((el, i) => (el.textContent = w ? w.counts[i] : '–'));
  marked(find('session-heading'), w ? w.project + ' / ' + w.subject : 'Try a different search', q);
  find('tour-hint').textContent = !w
    ? 'Clear your search to see all 12 weeks.'
    : q
      ? 'Match ' + (active + 1) + ' of ' + matches.length + ' · ' + w.date
      : 'Choose a week or use the arrow keys to read another chat.';
  modes.forEach((button) => {
    button.disabled = !w;
    button.setAttribute('aria-pressed', String(!!w && button.dataset.mode === mode));
    const hit = !!(w && q && matchesByView[index].includes(button.dataset.mode));
    button.toggleAttribute('data-match', hit);
    button.setAttribute('aria-label', button.textContent + (hit ? ', matches search' : ''));
  });
  reader.replaceChildren();
  function line(who, body, agent) {
    const label = document.createElement('strong');
    if (agent != null) label.dataset.agent = agent;
    marked(label, who, q);
    const content = document.createElement('p');
    marked(content, body, q);
    reader.append(label, content);
  }
  if (!w) line('No match', 'Try “map”, “tide” or “keyboard”.');
  else if (mode === 'chat') {
    line('You', w.question);
    line(agentNames[w.agent], w.answer, w.agent);
  } else if (mode === 'notes') line(agentNames[w.agent] + ' · Recorded note', w.note, w.agent);
  else line(w.tool, w.result, w.agent);
}
find('previous-chat').addEventListener('click', () => selectWeek(matches[matches.indexOf(selected) - 1]));
find('next-chat').addEventListener('click', () => selectWeek(matches[matches.indexOf(selected) + 1]));
modes.forEach((b) => b.addEventListener('click', () => selectWeek(selected, b.dataset.mode)));
function filterSamples() {
  const q = search.value.trim();
  matchesByView = weeks.map(w => matchingViews(w, q));
  matches = matchesByView.flatMap((views, i) => views.length ? [i] : []);
  selectWeek(matches.includes(previousSelection) ? previousSelection : matches.at(-1));
}
search.addEventListener('input', filterSamples);
find('clear-sample').addEventListener('click', () => {
  search.value = '';
  filterSamples();
  search.focus();
});
find('share-chat').addEventListener('click', async () => {
  const url = new URL(sampleLink(selected, mode), location.href);
  const hint = find('tour-hint');
  try {
    await navigator.clipboard.writeText(url.href);
    hint.textContent = 'Link copied. It opens this sample without your search text.';
  } catch {
    const link = document.createElement('a');
    link.href = url.href;
    link.textContent = 'Link to this sample';
    hint.replaceChildren(link, ' · Copy the link to share this view.');
  }
});
selectWeek(selected, mode, false);
document.querySelector('.workspace').hidden = false;

const shots = [...document.querySelectorAll('.shot-links a')];
const previewImage = find('shot-preview');
const fullLink = find('shot-full');
shots.forEach((link) =>
  link.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const label = link.querySelector('strong').textContent;
    shots.forEach((item) =>
      item === link ? item.setAttribute('aria-current', 'true') : item.removeAttribute('aria-current'),
    );
    previewImage.src = link.href;
    fullLink.href = link.href;
    previewImage.alt = label + '. ' + link.querySelector('span').textContent;
    find('shot-caption').textContent = label + ' · 681 synthetic sessions';
  }),
);
const menu = find('menu-toggle');
menu.hidden = false;
function closeMenu() {
  menu.setAttribute('aria-expanded', 'false');
  find('navigation').classList.remove('expanded');
}
menu.addEventListener('click', (event) => {
  const open = menu.getAttribute('aria-expanded') !== 'true';
  menu.setAttribute('aria-expanded', String(open));
  find('navigation').classList.toggle('expanded', open);
  if (open && event.detail === 0) find('navigation').querySelector('a').focus();
});
document.addEventListener('focusin', (event) => {
  if (!menu.contains(event.target) && !find('navigation').contains(event.target)) closeMenu();
});
document.addEventListener('click', (event) => {
  if (!menu.contains(event.target)) closeMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menu.focus();
  }
});

// A small, deterministic elevation field gives the film's ridge its contour lines.
// Draw once. No external map tiles or continuous animation loop.
function drawContours() {
  const canvas = find('topography');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const step = 4,
    W = canvas.width / step,
    H = Math.ceil(canvas.height / step);
  const hill = (x, y, a, b, r, t) => Math.exp(-(((x - a) / r) ** 2 + ((y - b) / t) ** 2));
  function height(x, y) {
    x += 18 * Math.sin(y / 45) + 9 * Math.cos((y + x) / 31) + 3 * Math.sin((x - y) / 12);
    y += 24 * Math.sin(x / 91) + 13 * Math.cos((x + y) / 39) + 3 * Math.sin((x - y) / 19);
    return (
      132 * hill(x, y, 686, 88, 172, 112) +
      90 * hill(x, y, 435, 280, 138, 107) +
      72 * hill(x, y, 940, 287, 180, 112) -
      62 * hill(x, y, 506, 35, 94, 137) -
      68 * hill(x, y, 672, 419, 191, 145) +
      38 * Math.sin((x + 1.4 * y) / 158) +
      13 * Math.cos((x - y) / 86)
    );
  }
  const field = Array.from({ length: H + 1 }, (_, y) =>
    Array.from({ length: W + 1 }, (_, x) => height(x * step, y * step)),
  );
  for (let major = 0; major <= 1; major++) {
    ctx.beginPath();
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const corners = [field[y][x], field[y][x + 1], field[y + 1][x + 1], field[y + 1][x]];
        const lo = Math.ceil(Math.min(...corners) / 4),
          hi = Math.floor(Math.max(...corners) / 4);
        for (let level = lo; level <= hi; level++) {
          if (Number(level % 5 === 0) !== major) continue;
          let start = true;
          for (let k = 0; k < 4; k++) {
            const a = corners[k],
              b = corners[(k + 1) % 4],
              z = level * 4;
            if (a >= z === b >= z) continue;
            const t = (z - a) / (b - a);
            const X = step * (x + [t, 1, 1 - t, 0][k]),
              Y = step * (y + [0, t, 1, 1 - t][k]);
            if (start) ctx.moveTo(X, Y);
            else ctx.lineTo(X, Y);
            start = !start;
          }
        }
      }
    ctx.strokeStyle = major ? '#9b86eb' : '#7260ac';
    ctx.lineWidth = major ? 1.4 : 0.78;
    ctx.stroke();
  }
}
drawContours();
