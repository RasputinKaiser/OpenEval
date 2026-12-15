// A curated conversation per week. Only the counts derive from the 681-session
// fixture. All text is fictional and is shipped directly with the tour.
export const weeks = [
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
  id: date.toLowerCase().replace(' ', '-'),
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

export const agentNames = ['Codex', 'Claude Code', 'Hemlock'];

const views = ['chat', 'notes', 'tools'];

export function matchingViews(week, query) {
  const term = query.trim().toLowerCase();
  if (!term) return views;
  const fields = [
    [week.project, week.subject, agentNames[week.agent], week.question, week.answer, week.date],
    [week.note],
    [week.tool, week.result],
  ];
  return views.filter((_, i) => fields[i].some(text => text.toLowerCase().includes(term)));
}

// Links carry only public fixture keys. Never include a visitor's search.
export function sampleLink(index, view) {
  const q = new URLSearchParams({week: weeks[index].id});
  if (view !== 'chat' && views.includes(view)) q.set('read', view);
  return '?' + q + '#explore';
}

export function readSample(search) {
  const q = new URLSearchParams(search);
  const index = weeks.findIndex(week => week.id === q.get('week'));
  const view = q.get('read');
  return {
    index: index < 0 ? weeks.length - 1 : index,
    view: index >= 0 && views.includes(view) ? view : 'chat',
  };
}

// The table, chart and attempt inspector use the same fictional cohort.
export const runs = [
  { name: 'Baseline', passed: 24, time: 48, tokens: 120000 },
  { name: 'Prompt revision', passed: 30, time: 41, tokens: 110000 },
  { name: 'Tool revision', passed: 34, time: 36, tokens: 98000 },
];
// Eight examples, each with five illustrative attempts. Outcomes stay paired
// between runs, so opening the same number shows the effect of a revision.
const tasks = [
  {
    name: 'Route planner',
    demo: 'route',
    prompt: 'Build a five-stop route. Next must stop at Finish and Reset must take me back to Start.',
    action: 'I’ll go to the watchtower and advance twice to test the boundary.',
    check: 'Watchtower → Finish',
    ok: 'Next at Finish stays on stop 5.',
    issue: 'Next at Finish moved to a nonexistent sixth stop.',
    fix: 'Clamp the step index before updating the active landmark.',
  },
  {
    name: 'Marble lab',
    demo: 'marbles',
    prompt: 'Make 18 marbles bounce under gravity. A launch must score, even before the clock advances.',
    action: 'I’ll reset the board and send one impulse before the first step.',
    check: '18 marbles at reset',
    ok: 'The first launch changed the score from 0 to 1.',
    issue: 'The counter stayed at 0 until a marble hit the floor.',
    fix: 'Count the launch separately from floor collisions.',
  },
  {
    name: 'Firefly garden',
    demo: 'fireflies',
    prompt: 'Give 48 fireflies organic motion. Reset should return the garden to its initial state.',
    action: 'I’ll run 20 short steps, gather the lights and reset the scene.',
    check: '48 particles changed position',
    ok: 'The clock and score both returned to 0.',
    issue: 'The clock restarted but the previous score remained.',
    fix: 'Reset the interaction count along with the clock.',
  },
  {
    name: 'Data story',
    prompt: 'Compare the baseline and current runs. The baseline cost is missing.',
    action: 'I’ll switch from latency to cost and check the missing value.',
    check: 'Latency changed from 4.8 s to 3.1 s',
    ok: 'The cost comparison is unavailable.',
    issue: 'The chart presented missing cost as $0.',
    fix: 'Omit the bar and computed difference when a cost is missing.',
  },
  {
    name: 'Sortable results',
    prompt: 'Make the score column sortable and expose its direction to screen readers.',
    action: 'I’ll sort twice and read the active column header each time.',
    check: 'Rows reordered by score',
    ok: 'The sort direction reversed in the accessible header.',
    issue: 'The rows reversed but the header still said ascending.',
    fix: 'Update aria-sort on the same action that reorders the rows.',
  },
  {
    name: 'Status card',
    prompt: 'Create a self-contained status card with a title and description.',
    action: 'I’ll inspect the exported SVG alongside the visible title.',
    check: 'The 800 by 500 view box is present',
    ok: 'The file contains both a title and a description.',
    issue: 'There is a title but no description in the SVG.',
    fix: 'Include a text summary of the run in the SVG description.',
  },
  {
    name: 'Accessible form',
    prompt: 'Filter the supplied results by status. Show an empty state if no rows match.',
    action: 'I’ll choose a status with no matching rows and submit.',
    check: 'Nonmatching rows are hidden',
    ok: 'The empty state appeared when the last row vanished.',
    issue: 'An empty table was left with no explanation.',
    fix: 'Show the empty state whenever the filtered row count is zero.',
  },
  {
    name: 'Chart labels',
    prompt: 'Plot weekly throughput and keep the label and value for each week in the SVG.',
    action: 'I’ll compare the plotted values with the source rows.',
    check: 'Every supplied week has a label',
    ok: 'Each plotted value matches its source row.',
    issue: 'The last point repeated the previous week’s value.',
    fix: 'Read the last value from its own row instead of reusing the previous point.',
  },
];
export function attempts(run) {
  return Array.from({ length: 40 }, (_, index) => {
    // Symmetric offsets preserve the displayed median and token sum.
    const spread = (index % 2 === 0 ? 1 : -1) * (1 + ((Math.floor(index / 2) * 7) % 10));
    return {
      index,
      task: tasks[index % tasks.length],
      passed: (index * 31 + 29) % 40 < run.passed,
      duration: run.time + spread,
      tokens: run.tokens / 40 + spread * 73,
    };
  });
}
