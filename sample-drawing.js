const ink = '#24313e';
const detail = '#49596a';
const paper = '#ffffff';
const choose = items => items[Math.floor(Math.random() * items.length)];
const path = (d, fill = 'none', stroke = ink, width = 3.6) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const ellipse = (x, y, rx, ry, fill = 'none', stroke = ink, width = 3.6) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const place = (x, y, drawing) => `<g transform="translate(${x} ${y})">${drawing}</g>`;
const line = d => path(d, 'none', detail, 2.2);
const dot = (x, y, radius, fill = ink) => ellipse(x, y, radius, radius, fill, 'none');

function tube(d, color, width = 9) {
  return path(d, 'none', ink, width) + path(d, 'none', color, width - 4);
}

function wheel(x, y, radius) {
  const rim = radius - 8;
  const point = (angle, distance) => [Math.cos(angle) * distance, Math.sin(angle) * distance].map(n => n.toFixed(1)).join(' ');
  const spokes = Array.from({ length: 12 }, (_, i) => {
    const angle = (i + 0.25) * Math.PI / 6;
    return path(`M${point(angle + 0.32, 7)}L${point(angle, rim - 2)}`, 'none', detail, 1.8);
  }).join('');
  return place(x, y, ellipse(0, 0, radius, radius, 'none', ink, 5.5)
    + ellipse(0, 0, rim, rim, 'none', ink, 2.4) + spokes
    + ellipse(0, 0, 9, 9, paper, ink, 2.6) + dot(0, 0, 3));
}

function crankset(x, y, dx, dy, radius = 21) {
  const pedal = (px, py) => path(`M${px - 12} ${py}h24v6h-24Z`, '#e6ecef', ink, 2.4);
  return place(x, y, ellipse(0, 0, radius, radius, '#f5f7f7', ink, 3)
    + ellipse(0, 0, radius - 5, radius - 5, 'none', detail, 1.8)
    + path(`M${-dx} ${-dy}L${dx} ${dy}`, 'none', ink, 4.5)
    + pedal(-dx, -dy) + pedal(dx, dy) + dot(0, 0, 4));
}

function saddle(x, y) {
  return place(x, y, path('M-28 -1C-20 -9 -6 -9 7 -7L27 -5Q35 -3 30 2L13 6L-22 6Q-29 5 -28 -1Z', '#f2eeeb', ink, 3.3)
    + line('M-18 2H10'));
}

function roadBike(color) {
  // The rider's seat, grip and pedals are at (383, 222), (584, 214), (490, 421) and (432, 373).
  const frame = 'M275 382L400 270L597 266M606 291L461 397L275 382M400 270L461 397';
  return wheel(275, 382, 112) + wheel(649, 382, 112)
    + path('M275 370L459 377Q482 377 482 399Q482 419 458 418L275 394Q261 391 262 381Q263 371 275 370Z', 'none', detail, 2.1)
    + tube(frame, color, 10)
    + tube('M590 245L610 302Q627 348 649 382M400 270L383 226', color, 10)
    + path('M590 245L578 221Q574 214 584 214H605Q616 214 617 224', 'none', ink, 5)
    + line('M605 220C615 229 629 246 611 276')
    + saddle(383, 222) + crankset(461, 397, 29, 24);
}

function tandemBike(color) {
  // The stoker's grip is mounted to the front seatpost. Both riders have a crankset.
  const frame = 'M195 406L326 267L528 259L658 252M669 282L570 421L374 421L195 406M326 267L374 421L528 259L570 421';
  return wheel(195, 406, 96) + wheel(725, 406, 96)
    + path('M195 395L374 403L570 403Q589 403 589 421Q589 440 570 440L374 440L195 418Q182 417 182 406Q182 396 195 395Z', 'none', detail, 2.1)
    + tube(frame, color, 10)
    + tube('M326 267L312 238M528 259L512 232M651 236L673 291Q694 348 725 406', color, 10)
    + path('M521 246L489 236L475 223H460M651 236L641 218Q638 212 648 212H671Q681 212 681 221', 'none', ink, 4.8)
    + saddle(312, 233) + saddle(512, 227) + crankset(374, 421, 26, 17, 19) + crankset(570, 421, 26, 17, 19);
}

function unicycle(color) {
  return wheel(453, 390, 112)
    + tube('M453 390Q450 355 450 341V278M437 278H463M450 278V249', color, 9.5)
    + saddle(450, 245)
    + path('M426 370L480 410', 'none', ink, 5)
    + path('M415 370h23v6h-23zM469 410h23v6h-23z', '#e6ecef', ink, 2.4)
    + ellipse(453, 390, 8, 8, '#f5f7f7', ink, 2.8) + dot(453, 390, 3);
}

function smile(x, y) {
  return place(x, y, line('M0 0q7 6 14 0'));
}

function eye(x, y, size = 6) {
  return dot(x, y, size) + dot(x + 1.5, y - 1.8, size * 0.29, paper);
}

function elephant(color) {
  const skin = '#d9e3eb', shade = '#c7d6e1', ear = '#ebcdcd', vest = '#f8e4bd';
  const farLeg = path('M368 208Q349 230 367 254L408 288L415 360Q412 374 423 373H445Q455 369 446 361L437 349L435 281Q435 267 425 259L400 230L389 209Z', shade);
  const pose = path('M350 166Q324 180 315 173Q307 169 306 162M306 162q-8 4-8 11q10 2 12-5', 'none', ink, 3.1)
    + path('M366 139C338 148 334 177 347 205Q352 224 379 226Q415 226 429 202L451 169Q452 146 429 134Z', vest)
    + line('M365 215q32 3 51-15M372 178l22 3-1 17q-12 7-22-1zM375 183l16 2')
    + path('M374 210Q354 225 378 247L436 286Q447 294 452 313L475 398Q467 407 477 420H503Q515 416 508 408L497 399L479 294Q478 270 463 259L416 210Z', skin)
    + line('M478 413q3-7 8 0m3-1q3-7 8 0M484 336q-5 5-11 3')
    + path('M429 147Q445 140 458 155L494 184L568 201Q580 200 587 205Q596 212 589 217Q578 220 571 214L484 207Q476 205 469 201L421 172Q415 152 429 147Z', skin)
    + line('M492 191l-5 10M575 208l9 2')
    + path('M374 155Q350 126 366 92Q380 59 420 55Q470 51 488 91Q499 113 489 133Q482 148 491 158Q501 170 517 161Q525 156 530 160Q535 166 527 174Q502 198 478 181Q462 170 458 148Q421 170 374 155Z', skin)
    + path('M380 89Q348 92 349 120Q351 152 378 160Q408 167 423 143Q438 124 430 103Q417 78 380 89Z', shade)
    + path('M380 99Q358 105 360 125Q365 148 383 151Q402 153 414 136Q426 115 413 103Q401 96 380 99Z', ear, detail, 2.4)
    + path('M467 138q8 10 19 5-5 11-18 7z', paper, detail, 2.3)
    + line('M485 166l9-5m-5 12 9-5M508 170l2 7M451 98q8-7 17-3')
    + eye(462, 112, 6.3) + smile(445, 140)
    + path('M377 64Q383 46 402 41M397 58Q400 41 414 37', 'none', ink, 3);
  return farLeg + roadBike(color) + pose;
}

function goose(color) {
  const feather = '#f9f3e5', wing = '#e9dcc8', black = '#677785', foot = '#edbc8c';
  const farLeg = path('M375 200Q358 225 378 256L417 296L422 352Q417 360 416 365Q412 373 425 373H448Q454 370 448 366L438 357L440 293Q440 282 433 270L408 231L405 207Z', '#eab88d');
  const pose = path('M352 180Q334 173 303 156Q310 184 346 204Z', feather)
    + path('M351 170Q379 146 412 164Q431 153 434 126L436 102Q450 86 472 92L471 122Q470 152 455 182Q448 220 419 230Q381 238 351 213Q332 198 351 170Z', feather)
    + path('M430 140Q435 120 433 95Q431 76 445 63Q463 44 484 59Q496 67 495 82Q488 94 472 94L469 109Q471 124 461 140Q448 148 430 140Z', black)
    + path('M491 68L519 72Q529 79 516 84L487 88Q484 80 491 68Z', '#e8be85')
    + path('M437 82Q450 78 458 87Q467 91 485 87Q481 96 469 98Q453 99 443 93Z', paper, detail, 2.1)
    + eye(477, 70, 5) + line('M489 79q13 1 26-1M451 66q6-5 13-3')
    + path('M432 131Q447 137 467 132L466 147Q445 157 429 146Z', '#efc4b6')
    + path('M369 183Q382 162 408 175Q428 183 447 198L494 199L555 201Q573 198 585 205Q595 210 589 217Q578 220 569 214L492 216L436 216Q393 225 369 204Z', wing)
    + line('M375 199q32 17 67 4m-60 4 14-8m1 12 14-9m23 9 10-9M574 208l10 1')
    + path('M389 218Q399 227 414 222Q430 218 439 207L464 248Q474 267 468 283L487 398L508 412Q516 419 504 421H480Q468 422 471 411L473 400L449 301Q446 288 448 280L402 252Q387 237 389 218Z', foot)
    + line('M474 415q9-8 20 1M492 414l9 3');
  return farLeg + roadBike(color) + pose;
}

function crocodile(color) {
  const green = '#d4e2c3', shade = '#cbdab8', belly = '#f1ebbf';
  const tail = path('M379 180Q353 179 319 169Q271 153 236 135Q251 168 284 184Q325 209 369 215Z', green)
    + line('M251 153Q283 185 355 201M276 153l-5 9m27 0-6 12m28-5-5 13m28-7-4 14');
  const farLeg = path('M375 204Q348 224 371 249L415 290L420 350Q412 363 418 372L447 373Q454 368 447 362L437 355L437 283Q434 271 424 263L402 215Z', shade);
  const pose = path('M368 154Q346 169 347 194Q347 220 377 226Q408 232 431 201L462 175L445 145Z', green)
    + path('M353 195Q373 210 386 209Q411 207 438 171Q436 201 417 216Q390 238 363 217Z', belly)
    + line('M364 215q17 4 28 1m-18 8 12-2')
    + path('M377 211Q370 229 387 243L433 275Q438 284 440 299L477 402L476 413Q477 422 492 421H509Q515 418 509 411L497 403L472 286Q473 275 467 264L425 215Z', green)
    + line('M479 412q7-4 14 1m0-5 7 5M465 329l-4 6m13 17-4 5')
    + path('M426 153Q439 140 457 155L486 183L560 198Q574 194 584 203Q595 213 586 217L573 214L482 205Q470 202 461 195L417 175Q411 162 426 153Z', green)
    + line('M485 193l-8 6M571 204q9 5 13 5')
    + path('M372 144Q365 112 384 90Q404 64 423 79Q435 66 452 80Q466 89 468 99L543 94Q569 93 579 107Q593 122 577 137Q552 154 501 157L445 161Q393 176 372 144Z', green)
    + path('M390 142Q425 143 458 130Q519 136 576 126L571 140Q537 157 483 156L437 164Q405 172 390 155Z', belly)
    + path('M393 142Q421 143 455 131Q514 141 575 126', 'none', ink, 3.5)
    + path('M461 134l10 1-5 9zM488 136h11l-6 10zM527 135l10-2-4 10zM553 131l10-3-4 10z', paper, detail, 2)
    + eye(442, 99, 7) + eye(410, 100, 5) + line('M431 89q7-6 16 1M400 91q5-4 12-3M385 142q3 10 12 10')
    + ellipse(559, 112, 5, 3, detail, 'none') + dot(544, 112, 2.5)
    + path('M374 155Q406 168 441 153L452 168Q413 184 376 170L354 183L358 168L335 171Z', '#efc9ae', ink, 3.1);
  return tail + farLeg + roadBike(color) + pose;
}

function giraffe(color) {
  const coat = '#f6dfb0', shade = '#ecd4aa', spots = '#d9ad84', hoof = '#b9a493';
  const farLeg = path('M439 229Q423 229 417 245L400 280Q397 289 402 300L414 360Q414 369 421 370H442Q449 368 445 359L434 352L425 292L451 269Q462 251 450 238Z', shade)
    + path('M413 360q17 5 31-1l4 7q2 5-6 5h-22q-6 0-7-11Z', hoof, ink, 2.5);
  const pose = path('M410 212Q382 209 371 223Q355 240 344 234M345 233q-12-12-25 1q13 16 25 1', 'none', ink, 3.3)
    + path('M448 173Q440 169 423 168L357 149Q353 135 342 132L333 135L335 142L321 144Q312 148 321 154L344 159L418 193Q441 203 451 188Z', shade)
    + path('M448 182Q427 173 425 156L442 84L474 91L465 166Q475 189 476 211Q481 236 460 246Q433 254 412 241Q392 230 399 209Q409 185 448 182Z', coat)
    + path('M457 186Q475 174 488 188L525 210L578 188Q587 175 596 176Q605 177 601 184L610 183Q623 185 615 192L591 200L527 233Q518 235 508 231L456 209Q440 199 457 186Z', coat)
    + path('M438 229Q454 218 470 231Q490 243 478 264L459 291L478 370Q485 383 486 394L502 402Q509 407 501 411H473Q467 409 466 400L444 355L432 301Q429 286 437 270L427 249Q424 237 438 229Z', coat)
    + path('M467 398q18-2 22-1l13 6q9 6-1 9h-26q-6 0-8-14Z', hoof, ink, 2.5)
    + path('M440 114Q429 109 434 94Q445 67 470 67L501 72Q523 78 536 89Q545 99 534 109Q525 118 510 115L480 111L462 120Z', coat)
    + path('M446 80Q427 77 414 60Q434 56 452 67Z', shade)
    + path('M453 70L447 46Q446 37 439 38Q431 39 433 46Q436 52 442 49L446 73Z', coat, ink, 3)
    + path('M476 72L479 48Q479 41 472 38Q465 37 463 43Q463 49 471 51L470 71Z', coat, ink, 3)
    + path('M504 89Q529 83 538 95Q545 107 530 113Q513 119 501 113Z', '#f5ebca', detail, 2.5)
    + ellipse(527, 100, 3.2, 2.1, ink, 'none') + eye(491, 91, 5.5) + line('M484 82q8-4 13 0M515 109q6 3 11-1')
    + path('M436 124Q448 133 469 126L467 140Q449 149 432 138L410 159L415 141L398 145L430 126Z', '#ecc6bb', ink, 3.1)
    + path('M440 150l9-6 10 4-1 9-13 4zM439 166l8-4 11 2 5 7-8 7-13-3zM413 205l9-11 11 2 6 8-8 10-13 1zM444 187l10-5 11 9-3 9-12 1zM407 219l8-2 7 6-2 9-11-3zM458 245l9 2-1 9-8 6-7-3zm-15 39 10-2 7 7-4 8-9 2zm9 36 10-1 7 10-4 8-12-4zm12 34 8 1 8 9-3 9-9-3z', spots, detail, 2)
    + line('M546 214l-8-5M581 191l7 5M461 268l-9 2');
  return farLeg + unicycle(color) + pose;
}

function beaver({ x, y, reach, pedalX, pedalY, finish, scarf, fur, shade, lowTail = false }) {
  const gripX = reach[0] - x;
  const gripY = reach[1] - y;
  const footX = pedalX - x;
  const footY = pedalY - y;
  const farFootX = finish[0] - x;
  const farFootY = finish[1] - y;
  const farLeg = path(`M-22 -1Q-34 13 -14 36L${farFootX - 13} ${farFootY - 57}L${farFootX - 7} ${farFootY - 14}q-13 7-12 15h31q7-6-1-11L${farFootX + 6} ${farFootY - 16}L${farFootX + 1} ${farFootY - 63}L15 11Z`, shade);
  const tail = lowTail
    ? path('M-39-37Q-76-19-107 7Q-121 23-109 31Q-92 40-74 22Q-47 2-32-18Z', '#d8c3b0')
      + line('M-107 21q20-10 38-28m-31 33q20-14 41-33m-42 14 9 13m4-24 10 14m4-23 10 14')
    : path('M-32-44Q-71-32-115-19Q-133-13-130 4Q-126 17-109 14Q-70 7-30-22Z', '#d8c3b0')
      + line('M-120-5q21-2 38-14m-35 24q26-7 53-22m-48 22-4-10m15 7-4-13m16 9-5-14m17 7-5-13');
  const body = tail
    + path('M-18-103Q-49-98-52-68Q-63-44-48-21Q-34 1-5-1Q27-2 41-30L49-61Q45-91 18-103Z', fur)
    + path('M-41-49Q-45-30-29-17Q-12-6 10-15Q21-22 22-40Q4-53-16-41Z', '#f2e2ce', detail, 2.2)
    + path(`M-18 -9Q-25 9 -6 27L${footX - 18} ${footY - 58}L${footX - 7} ${footY - 16}Q${footX - 18} ${footY - 9} ${footX - 12} ${footY - 1}L${footX + 14} ${footY - 1}Q${footX + 22} ${footY - 7} ${footX + 14} ${footY - 13}L${footX + 4} ${footY - 18}L${footX + 1} ${footY - 69}Q${footX - 1} ${footY - 78} ${footX - 9} ${footY - 87}L19 -10Z`, fur)
    + line(`M${footX + 4} ${footY - 7}q5-3 10 1m-16-5q4-3 7-1`)
    + path(`M38 -59Q49 -68 58 -57L${gripX - 38} ${gripY - 12}L${gripX - 13} ${gripY - 8}Q${gripX - 2} ${gripY - 15} ${gripX + 7} ${gripY - 6}Q${gripX + 15} ${gripY + 2} ${gripX + 7} ${gripY + 6}L${gripX - 10} ${gripY + 3}L${gripX - 42} ${gripY + 3}Q${gripX - 49} ${gripY + 1} ${gripX - 55} ${gripY - 2}L35 -43Q30 -52 38 -59Z`, fur)
    + path('M-31-73Q-48-90-35-113Q-29-125-10-128Q15-147 39-128Q53-119 56-105L69-97Q74-89 66-84L58-80Q50-67 28-68Q-7-62-31-73Z', fur)
    + ellipse(-22, -118, 12, 14, fur) + ellipse(-20, -117, 5.5, 7.5, '#e2bfb3', detail, 2)
    + path('M41-86Q54-100 69-93Q80-88 72-81Q63-72 47-76Z', '#f3e3ce', detail, 2.5)
    + path('M53-77h13l-3 15-11-1Z', paper, ink, 2.4) + line('M60-77l-2 14')
    + ellipse(69, -94, 7, 4.8, ink, 'none') + eye(47, -107, 5.8)
    + line('M41-115q6-4 12-1m6 35 10-3m-37-7 7 1m-4 6 6 2m-8-48 8-9m-16 7 1-8')
    + path('M-43-72Q-17-62 22-71L33-65Q5-49-29-58L-63-51L-54-61L-72-64Z', scarf, ink, 2.9);
  return { far: place(x, y, farLeg), near: place(x, y, body) };
}

function beavers(color) {
  const rear = beaver({ x: 312, y: 232, reach: [466, 223], pedalX: 400, pedalY: 438, finish: [348, 404], scarf: '#bad9dc', fur: '#e2c7ab', shade: '#d5b99c' });
  const front = beaver({ x: 512, y: 226, reach: [665, 212], pedalX: 596, pedalY: 438, finish: [544, 404], scarf: '#efcbba', fur: '#e7d1b6', shade: '#d9bea6', lowTail: true });
  return rear.far + front.far + tandemBike(color) + rear.near + front.near;
}

// Pose and frame are selected together so every combination has matching contact points.
const samples = [
  { label: 'elephant-bicycle.svg', alt: 'An elephant riding a bicycle', draw: elephant },
  { label: 'canada-goose-bicycle.svg', alt: 'A Canada goose riding a bicycle', draw: goose },
  { label: 'crocodile-bicycle.svg', alt: 'A crocodile riding a bicycle', draw: crocodile },
  { label: 'giraffe-unicycle.svg', alt: 'A giraffe riding a unicycle', draw: giraffe },
  { label: 'beavers-tandem.svg', alt: 'Two beavers riding a tandem bicycle', draw: beavers },
];

export function randomSampleDrawing() {
  const { label, alt, draw } = choose(samples);
  const color = choose(['#a9cbdc', '#afd5ca', '#efc1ae', '#e4c891']);
  const transform = Math.random() < 0.5 ? 'translate(920 0) scale(-1 1)' : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="920" height="560" viewBox="0 0 920 560">
    <rect width="920" height="560" fill="white"/>
    <g stroke-linejoin="round" stroke-linecap="round" transform="${transform}">${draw(color)}</g>
  </svg>`;
  return { url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), label, alt };
}
