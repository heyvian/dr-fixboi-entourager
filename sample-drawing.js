const ink = '#253c51';
const fine = '#5d7184';
const paper = '#fcfdfd';
const choose = list => list[Math.floor(Math.random() * list.length)];
const path = (d, fill = 'none', stroke = ink, width = 2.5) => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const oval = (x, y, rx, ry, fill = 'none', stroke = ink, width = 2.5) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const at = (x, y, body) => `<g transform="translate(${x} ${y})">${body}</g>`;
const eye = (x, y) => oval(x, y, 3.4, 3.4, ink, ink, 1);

function wheel(x, y, radius) {
  const spokes = Array.from({ length: 16 }, (_, i) => {
    const angle = Math.PI * i / 8;
    return path(`M${Math.cos(angle + 0.6) * 7} ${Math.sin(angle + 0.6) * 7}L${Math.cos(angle) * (radius - 5)} ${Math.sin(angle) * (radius - 5)}`, 'none', fine, 1.25);
  }).join('');
  return at(x, y, oval(0, 0, radius, radius, paper, ink, 4) + oval(0, 0, radius - 5, radius - 5, 'none', ink, 1.8)
    + spokes + oval(0, 0, 8, 8, paper, ink, 2));
}

function cycle(front, rear, ground, radius, accent, kind) {
  const axle = ground - radius;
  if (kind === 'unicycle') {
    return wheel(front, axle, radius) + path(`M${front - 4} ${axle - 4}L${front - 7} ${axle - radius - 53}h14l-2 ${radius + 53}Z`, accent)
      + path(`M${front - 22} ${axle - radius - 54}q22 -9 45 0v5h-45z`, paper)
      + path(`M${front} ${axle}l20 19h18m-38-19-22-16h-14`, 'none', ink, 4);
  }
  const bottom = (rear + front) / 2 - 18;
  const seat = kind === 'tandem' ? rear + 95 : rear + 107;
  const head = front - 34;
  const top = axle - 108;
  const frame = `M${rear} ${axle}L${seat} ${top}H${head}L${bottom} ${axle + 11}Z M${seat} ${top}L${bottom} ${axle + 11} M${head} ${top}L${front} ${axle}`;
  const double = kind === 'tandem' ? path(`M${seat + 180} ${top - 15}L${seat + 205} ${axle + 8}H${seat + 52}`, 'none', ink, 5)
    + path(`M${seat + 155} ${top - 19}h47q6 0 4 5h-51z`, paper) : '';
  return wheel(rear, axle, radius) + wheel(front, axle, radius)
    + path(frame, 'none', ink, 9) + path(frame, 'none', accent, 5) + double
    + path(`M${seat} ${top}v-24 M${head} ${top}l-12-29 27-10q10-4 17 8`, 'none', ink, 5)
    + path(`M${seat - 25} ${top - 25}q22-5 53 0v6h-53z`, paper)
    + oval(bottom, axle + 11, 24, 24, paper, ink, 3) + oval(bottom, axle + 11, 18, 18, 'none', fine, 1.4)
    + path(`M${bottom} ${axle + 11}l28 18h18M${bottom} ${axle + 11}l-24-13h-17`, 'none', ink, 4);
}

function elephant(accent) {
  return path('M-61 -83Q-88 -67 -117 -74q22 17 52 6', 'none')
    + path('M-50 -111Q-85 -91 -68 -38Q-53 -10 -1 -14L52 -16L71 51Q76 61 97 53L95 40L79 40L61 -30Q56 -49 33 -51L28 -70Z', '#edf1f2')
    + path('M-47 -27Q-26 -16 -11 -18L10 16L45 90Q50 101 77 97L77 84L58 82L36 8L21 -32', '#edf1f2')
    + path('M-34 -97Q-45 -139 -17 -167Q27 -193 58 -158Q78 -135 70 -106Q64 -70 92 -69Q115 -67 119 -84L131 -78Q127 -49 100 -49Q66 -46 52 -78Q26 -67 -2 -77Z', '#ecf1f2')
    + path('M-19 -153Q-47 -148 -44 -118Q-35 -94 -4 -91Q19 -102 19 -130Q15 -158 -19 -153Z', '#e2eaf0')
    + path('M-22 -145q-20 8-15 26t23 16M51-117q8 1 12 5M80-63l6-5M94-60l3-7M51-15l10-4', 'none', fine, 1.7)
    + eye(42, -135) + path('M62-99q-1 10-10 13 6 2 14-2', '#fdfeff')
    + path('M-68-54q33 12 60-15l13 13Q-25-18-63-34Z', accent);
}

function giraffe(accent) {
  const spots = Array.from({ length: 11 }, (_, i) => {
    const x = i < 6 ? -42 + i * 13 : 7 + (i - 6) * 1.4;
    const y = i < 6 ? -42 - (i % 2) * 16 : -99 - (i - 6) * 23;
    return at(x, y, path('M-6-3-3-9 4-7 8-1 4 6-3 5Z', '#f1e3cc', fine, 1.2));
  }).join('');
  return path('M-43-65q-25-7-38 11t-17 16', 'none')
    + path('M-58-66Q-79-39-43-20L-9-20 19 42q13 8 21-2L15-39Q40-58 34-83L49-206Q64-200 82-210L104-212Q116-223 105-235L66-249Q50-247 40-236L25-184L5-81Q-25-93-58-66Z', '#faf5e9')
    + path('M34-81 54-38l51 28 9-10-46-35-17-51 M-45-26-29-4 3 81q14 9 27-2L-4-9-17-34', '#faf5e9')
    + path('M44-236l-7-20m21 11 2-22M37-256q-6-5-1-8t5 7M60-267q-4-7 1-9t3 7M40-227q-16-12-20-2 4 11 19 8M96-221l5 2', 'none', ink, 2.2)
    + spots + eye(76, -229) + path('M19-170q13 3 26 3l-3 13-25-3z', accent);
}

function goose(accent) {
  return path('M-92-69q-29-3-47-17 13 24 44 40Q-48 1-6-22L20 5Q38 5 43-7L21-44Q40-63 43-103L49-161Q74-164 92-157L105-165L81-177Q66-197 47-185Q27-175 23-147L5-94Q-47-116-92-69Z', '#f7f8f8')
    + path('M25-136 35-168Q48-198 70-179L82-171Q67-161 48-170L42-137Z', '#a6b4c1', ink, 2)
    + path('M54-179q6 2 18 7-10 8-23 3z', paper, fine, 1.3) + eye(67,-178)
    + path('M-90-69Q-48-90-5-69Q-16-31-69-47L-92-59Q-53-56-22-66M-66-48l12-9m5 11 17-10', '#edf1f4', ink, 2.1)
    + path('M-19-22Q-7-2 9 11L30 58q11 7 24 1l-4-9H38L22 4 0-27 M29-77l30 22 58 9-3 11-62-9-36-24', '#eaf0f4')
    + path('M22-131q12 8 24 7l-2 11q-14 2-26-8z', accent);
}

function crocodile(accent) {
  return path('M-54-67Q-119-54-155-90Q-143-42-74-25Q-25-11 22-27Q39-42 39-62L76-59Q103-61 130-72L131-85L103-92L62-91Q58-105 43-102L26-96Q-23-99-54-67Z', '#edf3ed')
    + path('M21-33 51-19 87-36l9 11-47 25-34-17 M-46-32l31 38 68 36q14 6 27-1L69 32l-15 2-60-43-13-29', '#edf3ed')
    + path('M57-83Q96-78 127-81M60-82l6 10 5-9m8 1 6 7 4-7m10 0 6 5 5-5M-52-68l8-10 9 5m5-10 9 5m8-9 10 4m-94 32 5-7m-20 1 4-6', 'none', ink, 1.7)
    + eye(43,-92) + path('M-44-57q31 3 60-11l10 13q-28 18-67 14z', accent);
}

function beaver(accent, rear) {
  return path('M-38-44Q-90-11-101-27-91-58-83-61-39-59Z', '#ece3dc')
    + path('M-87-54l-4 23m17-26-5 22m18-23-8 18m-16-13 21 9m-14-13 23 9', 'none', fine, 1.35)
    + path('M-52-73Q-68-46-38-25Q-19-14 9-22L25 17 55 30Q70 31 72 18L38 6L25-29Q37-46 36-67L69-60 101-47 105-58 76-75 40-84Z', '#f0e8df')
    + path('M-26-94Q-39-108-25-117-13-122-10-108Q26-123 50-94L61-84Q60-74 51-73L46-58Q37-54 32-62L34-73Q6-65-12-79Z', '#f0e8df')
    + path('M36-72h14l-3 13-10 1z', paper) + oval(55,-89,6,4,ink) + eye(32,-94)
    + path('M-52-61q30 5 55-18l8 11q-21 22-52 22z', accent)
    + (rear ? path('M-20-113q26-18 45 5', 'none', fine, 1.6) : path('M36-78l10 2m-4-8 12 1', 'none', fine, 1.4));
}

export function randomSampleDrawing() {
  const animal = choose(['elephant', 'giraffe', 'Canada goose', 'crocodile', 'beavers']);
  const kind = animal === 'beavers' ? 'tandem' : animal === 'giraffe' ? choose(['bicycle', 'unicycle', 'unicycle']) : choose(['bicycle', 'bicycle', 'unicycle']);
  const accent = choose(['#b7cee3', '#c3d6c4', '#e2c9ba', '#e8dbb8']);
  const showRider = { elephant, giraffe, 'Canada goose': goose, crocodile, beavers: beaver }[animal];
  const flip = Math.random() < 0.5;
  const unicycle = kind === 'unicycle';
  const tandem = kind === 'tandem';
  const rear = tandem ? 205 : 285;
  const front = unicycle ? 460 : tandem ? 728 : 650;
  const ground = 487;
  const radius = unicycle ? 100 : 88;
  const seat = unicycle ? front - 10 : rear + (tandem ? 101 : 116);
  const riderY = unicycle ? ground - 2 * radius - 29 : ground - radius - 96;
  const rider = at(seat, riderY, showRider(accent, true))
    + (tandem ? at(seat + 180, riderY, showRider('#c4d5e5', false)) : '');
  const groundLines = path(`M${unicycle ? 304 : rear - 104} 492h${unicycle ? 311 : front - rear + 209} M${unicycle ? 325 : rear - 82} 503h46m109 0h33m25 0h64`, 'none', '#8696a6', 1.25);
  const offsetY = animal === 'giraffe' && unicycle ? 34 : 0;
  const transform = `translate(0 ${offsetY})${flip ? ' translate(920 0) scale(-1 1)' : ''}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="920" height="560" viewBox="0 0 920 560"><rect width="920" height="560" fill="white"/><g stroke-linejoin="round" stroke-linecap="round" transform="${transform}">${groundLines}${cycle(front, rear, ground, radius, accent, kind)}${rider}</g></svg>`;
  const label = `${animal.toLowerCase().replaceAll(' ', '-')}-${kind}.svg`;
  return { url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), label, alt: `${animal} riding ${tandem ? 'a tandem bicycle' : `a ${kind}`}` };
}
