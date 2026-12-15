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
const runs = [
  { name: 'Baseline', passed: 24, time: 48, tokens: 120000 },
  { name: 'Prompt revision', passed: 30, time: 41, tokens: 110000 },
  { name: 'Tool revision', passed: 34, time: 36, tokens: 98000 },
];
const rows = [...document.querySelectorAll('[data-run]')];
let metric = 'pass',
  pinned = 0;
function detail(index, temporary = false) {
  document.querySelector('#selection-label').textContent =
    `${runs[index].name} · ${temporary ? 'INSPECTION' : 'PINNED INSPECTION'}`;
  const run = runs[index];
  document.querySelector('#selection-detail').textContent =
    metric === 'pass'
      ? `${run.passed} of 40 example attempts passed. Same illustrative case cohort.`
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
const tasks = [
  'Route planner',
  'Data story',
  'Log summary',
  'Configuration edit',
  'Sortable results',
  'Test repair',
  'Accessible form',
  'Chart labels',
];
let selectedAttempt = 0;
function attempts() {
  const run = runs[Number(runSelect.value)];
  return Array.from({ length: 40 }, (_, index) => ({
    index,
    task: tasks[index % tasks.length],
    passed: index < run.passed,
    duration: run.time,
    tokens: run.tokens / 40,
  }));
}
function renderMessages(attempt) {
  document.querySelector('#transcript-title').textContent =
    `Attempt ${String(attempt.index + 1).padStart(2, '0')} · ${attempt.task}`;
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
  addMessage(
    'USER',
    `Complete the ${attempt.task.toLowerCase()} task. Keep the existing contract, handle empty input, and run the checks before finishing.`,
  );
  addMessage(
    'ASSISTANT',
    'I’ll inspect the fixture, make a focused change, and verify the expected behavior.',
  );
  const tool = document.createElement('details');
  tool.className = 'message';
  const summary = document.createElement('summary');
  summary.textContent = `Tool result · ${attempt.passed ? '6/6 checks passed' : '4/6 checks passed — inspect failures'}`;
  const output = document.createElement('pre');
  output.textContent = attempt.passed
    ? 'tests_pass\n✓ expected output\n✓ empty input\n✓ keyboard behavior\n✓ stable ordering\n✓ file boundaries\n✓ malformed input\n\nExit code: 0'
    : 'tests_pass\n✓ expected output\n× empty input: expected an explicit empty state\n✓ keyboard behavior\n✓ stable ordering\n✓ file boundaries\n× malformed input: expected a useful error\n\nExit code: 1';
  tool.append(summary, output);
  messages.append(tool);
  addMessage(
    'ASSISTANT',
    attempt.passed
      ? 'The requested behavior is implemented and all six example checks pass.'
      : 'The primary path works, but empty and malformed input still fail. This attempt is incomplete.',
  );
}
function renderAttempts() {
  const cohort = attempts();
  const visible = cohort.filter(
    (a) => filterSelect.value === 'all' || (filterSelect.value === 'passed') === a.passed,
  );
  if (!visible.some((a) => a.index === selectedAttempt)) selectedAttempt = visible[0]?.index ?? 0;
  const run = runs[Number(runSelect.value)];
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
      `Attempt ${attempt.index + 1}, ${attempt.task}, ${attempt.passed ? 'passed' : 'failed'}`,
    );
    button.setAttribute('aria-pressed', String(attempt.index === selectedAttempt));
    button.addEventListener('click', () => {
      selectedAttempt = attempt.index;
      [...grid.children].forEach((control) =>
        control.setAttribute('aria-pressed', String(control === button)),
      );
      renderMessages(attempt);
    });
    grid.append(button);
  });
  renderMessages(cohort[selectedAttempt]);
}
function openEvidence() {
  document.querySelector('#tour').pause();
  runSelect.value = String(pinned ?? 0);
  filterSelect.value = 'all';
  selectedAttempt = 0;
  renderAttempts();
  dialog.showModal();
}
document.querySelector('#open-evidence').addEventListener('click', openEvidence);
document.querySelector('#tour-evidence').addEventListener('click', openEvidence);
document.querySelector('#close-evidence').addEventListener('click', () => dialog.close());
document.querySelector('#evidence-install').addEventListener('click', () => dialog.close());
runSelect.addEventListener('change', renderAttempts);
filterSelect.addEventListener('change', renderAttempts);

const demos = {
  route: {
    name: 'Route planner',
    file: 'map-route-planner-v2.html',
    description: 'Choose a landmark. Step through the route. Watch the tour.',
  },
  marbles: {
    name: 'Kinetic Marble Lab',
    file: 'kinetic-marble-lab.html',
    description: 'Add an impulse. Change the tempo. Watch gravity do its work.',
  },
  fireflies: {
    name: 'Firefly garden',
    file: 'firefly-garden.html',
    description: 'Stir the garden and follow its wandering lights.',
  },
};
let demo = 'route';
const stage = document.querySelector('#demo-stage');
const routePlaceholder = stage.firstElementChild.cloneNode(true);
const playButton = document.querySelector('#play-demo');
const stopButton = document.querySelector('#stop-demo');
function stopDemo() {
  stage.replaceChildren();
  if (demo === 'route') stage.append(routePlaceholder.cloneNode(true));
  else {
    const placeholder = document.createElement('div');
    placeholder.className = 'demo-placeholder';
    const orbs = document.createElement('div');
    orbs.className = 'demo-orbs';
    orbs.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) orbs.append(document.createElement('i'));
    const heading = document.createElement('strong');
    heading.textContent = demos[demo].name;
    const description = document.createElement('p');
    description.textContent = demos[demo].description;
    placeholder.append(orbs, heading, description);
    stage.append(placeholder);
  }
  playButton.hidden = false;
  stopButton.hidden = true;
  document.querySelector('#demo-state').textContent = 'Ready when you are. No account or install.';
}
document.querySelectorAll('[data-demo]').forEach((button) =>
  button.addEventListener('click', () => {
    demo = button.dataset.demo;
    document
      .querySelectorAll('[data-demo]')
      .forEach((control) => control.setAttribute('aria-pressed', String(control === button)));
    stopDemo();
  }),
);
playButton.addEventListener('click', () => {
  document.querySelector('#tour').pause();
  const frame = document.createElement('iframe');
  frame.title = `${demos[demo].name} reference demo`;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.src = `demos/${demos[demo].file}`;
  stage.replaceChildren(frame);
  playButton.hidden = true;
  stopButton.hidden = false;
  document.querySelector('#demo-state').textContent =
    `${demos[demo].name} running. Use the controls in the demo. Stop closes it.`;
  stopButton.focus();
});
stopButton.addEventListener('click', () => {
  stopDemo();
  playButton.focus();
});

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
  film.addEventListener('timeupdate', () => {
    const current = chapters.filter((item) => Number(item.dataset.seek) <= film.currentTime).at(-1);
    for (const item of chapters) {
      if (current === item && !film.ended) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  });
}

// A curated conversation per week. Only the counts derive from the 681-session
// fixture. All text is fictional and is shipped directly with the tour.
const weeks = [
  [
    'Sep 28',
    [6, 5, 2],
    0,
    'Fieldbook',
    'Photo imports',
    'Can I import the same field photo twice?',
    'The importer checks the file digest before adding a photo. The second import links to the first copy.',
    'Two photos can share a filename. Compare the contents before deciding.',
    'Import test',
    '2 files read · 1 photo added · 1 duplicate',
  ],
  [
    'Oct 5',
    [13, 7, 2],
    1,
    'Kepler',
    'Night vision',
    'Why did we change the labels on the star chart?',
    'A white label was bright enough to spoil night vision. The dim red labels stay readable in the dark.',
    'Check the dimmest setting on a small screen.',
    'Contrast check',
    'Red labels · 5.2 to 1 contrast',
  ],
  [
    'Oct 12',
    [14, 4, 2],
    0,
    'Canopy',
    'Wind animation',
    'The branches all move at once. What did we try?',
    'Each branch now samples the wind at its own position. Gusts travel across the crown from left to right.',
    'Use the same gust for nearby leaves to keep the movement connected.',
    'Frame comparison',
    '3 crown positions · 3 distinct phases',
  ],
  [
    'Oct 19',
    [10, 8, 4],
    2,
    'Tidepool',
    'Station times',
    'Why did high tide move by an hour?',
    'We applied the station offset twice. The chart now stores UTC observations and converts them once for display.',
    'Test the first tide after the clocks change.',
    'Time zone tests',
    '8 passed · 0 failures',
  ],
  [
    'Oct 26',
    [7, 7, 1],
    0,
    'Nightjar',
    'Elevation profile',
    'Can we see how steep the last mile is?',
    'Select the final mile in the profile. The map follows the selection and shows the climb along that section.',
    'Keep distance on the horizontal axis when samples are uneven.',
    'Route fixture',
    '1.0 mile selected · 420 ft gained',
  ],
  [
    'Nov 2',
    [5, 10, 3],
    1,
    'Fieldbook',
    'Reading list',
    'Can I find the page I left halfway through?',
    'The reading list now saves the paragraph and the surrounding heading together. It can find the passage after a layout change.',
    'Page numbers move with the type size. Test with twice the usual size.',
    'Reading test',
    'Saved position restored after reflow',
  ],
  [
    'Nov 9',
    [11, 9, 2],
    0,
    'Kepler',
    'Telescope controls',
    'Does the arrow key keep moving the telescope when I leave the tab?',
    'The control releases on focus loss. Switching tabs stops the motion even if the key is still down.',
    'Check key repeat and window blur together.',
    'Keyboard test',
    'Focus lost · 0 active commands',
  ],
  [
    'Nov 16',
    [20, 15, 5],
    2,
    'Canopy',
    'Seasonal colors',
    'How did we keep the pines green?',
    'The seasonal palette now follows the tree species. Only the deciduous canopy turns gold in autumn.',
    'Test a mixed stand with both species visible.',
    'Scene check',
    '12 pines unchanged · 18 maples updated',
  ],
  [
    'Nov 23',
    [14, 10, 2],
    0,
    'Tidepool',
    'Chart shortcuts',
    'Can I compare two tides without using a mouse?',
    'The arrow keys move between readings. Press Enter to keep one tide selected while you inspect another.',
    'Keep the selected time visible on narrow screens.',
    'Keyboard test',
    '2 readings selected · 6 h 12 min apart',
  ],
  [
    'Nov 30',
    [14, 21, 2],
    1,
    'Nightjar',
    'Compass drift',
    'The compass jumps when it crosses north. Why?',
    'The rotation took the long way from 359 degrees to 1 degree. It now takes the shorter two-degree turn.',
    'Check the reverse direction as well.',
    'Heading tests',
    '359° to 1° · 2° clockwise',
  ],
  [
    'Dec 7',
    [21, 23, 2],
    2,
    'Kepler',
    'Orbit trails',
    'How do we stop the sky view slowing down overnight?',
    'We keep the newest orbit points in a fixed-length buffer. When it fills up the oldest point drops off.',
    'Compare memory use after one orbit and a hundred.',
    'Overnight simulation',
    '100 orbits · 2,048 retained points',
  ],
  [
    'Dec 14',
    [11, 12, 5],
    1,
    'Nightjar',
    'Offline trail maps',
    'Why did we switch to local map tiles?',
    'The old map went blank without a connection. We switched to local tiles so the trail stays visible.',
    'Field test: turn off the network, reopen Nightjar and follow the ridge.',
    'Grep · src/offline-maps.ts',
    'Verified the local copy.',
  ],
].map(([date, counts, agent, project, subject, question, answer, note, tool, result]) => ({
  date,
  counts,
  agent,
  project,
  subject,
  question,
  answer,
  note,
  tool,
  result,
  total: counts.reduce((n, c) => n + c, 0),
}));

const agentNames = ['Codex', 'Claude Code', 'Hemlock'];
const find = (id) => document.getElementById(id);
const plot = find('weeks');
const reader = find('excerpt');
const search = find('find-sample');
search.closest('label').hidden = false;
const modes = [...document.querySelectorAll('[data-mode]')];
let selected = weeks.length - 1;
let mode = 'chat';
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
function matchedMode(w, q) {
  const contains = (...fields) => fields.some((field) => field.toLowerCase().includes(q));
  if (contains(w.project, w.subject, agentNames[w.agent], w.question, w.answer, w.date)) return 'chat';
  if (contains(w.note)) return 'notes';
  if (contains(w.tool, w.result)) return 'tools';
}

function selectWeek(index, requestedMode) {
  selected = index;
  const w = weeks[index];
  const q = search.value.trim().toLowerCase();
  // Keep the chosen view while browsing, but always reveal a new search hit.
  mode = requestedMode ?? (w && q ? matchedMode(w, q) : mode);
  const active = matches.indexOf(index);
  bars.forEach((button, i) => {
    button.disabled = !matches.includes(i);
    button.tabIndex = i === index ? 0 : -1;
    button.setAttribute('aria-pressed', String(i === index));
  });
  find('previous-chat').disabled = active <= 0;
  find('next-chat').disabled = active < 0 || active === matches.length - 1;
  find('week-count').textContent = w ? w.total + ' sessions' : 'No matching chats';
  find('week-date').textContent = w ? 'Week of ' + w.date : '';
  document.querySelectorAll('.key b').forEach((el, i) => (el.textContent = w ? w.counts[i] : '–'));
  find('session-heading').textContent = w ? w.project + ' / ' + w.subject : 'Try a different search';
  find('tour-hint').textContent = !w
    ? 'Clear your search to see all 12 weeks.'
    : search.value.trim()
      ? matches.length +
        ' matching ' +
        (matches.length === 1 ? 'week' : 'weeks') +
        ' · ' +
        w.date +
        ' selected'
      : 'Pick a week to read one of its conversations.';
  modes.forEach((button) => {
    button.disabled = !w;
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  });
  reader.replaceChildren();
  function line(who, body, agent) {
    const label = document.createElement('strong');
    if (agent != null) label.dataset.agent = agent;
    label.textContent = who;
    const content = document.createElement('p');
    content.textContent = body;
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
search.addEventListener('input', () => {
  const q = search.value.trim().toLowerCase();
  matches = weeks.flatMap((w, i) => (matchedMode(w, q) ? [i] : []));
  selectWeek(matches.at(-1), q ? undefined : 'chat');
});
selectWeek(selected);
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
