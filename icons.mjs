const paths = {
  field: '<path d="M12 14v6m-4 1h8M6 6a8 8 0 0 0 0 11m12-11a8 8 0 0 1 0 11M9 8a5 5 0 0 0 0 7m6-7a5 5 0 0 1 0 7"/><circle cx="12" cy="11" r="1.3"/>',
  shield: '<path d="M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z"/><path d="M8 11h8m-4-4v8"/>',
  turret: '<path d="M4 20h16l-2-6H6zm2-6V9l5-3 4 2 5-5 2 2-6 7v2"/>',
  build: '<path d="m4 20 8-9m-4-5 4-4 7 6-3 3-3-2-2 3z"/>',
  research: '<path d="M9 3h6m-5 0v6l-6 9a2 2 0 0 0 1.7 3h12.6a2 2 0 0 0 1.7-3l-6-9V3M7 14h10"/><circle cx="11" cy="17" r=".7"/>',
  launch: '<path d="M8 14c1-5 6-10 13-11-1 7-6 12-11 13l-2-2zm1-3-4 1-2 4 5-1m5 0-1 5 4-2 1-4M6 18l-3 3"/><circle cx="16" cy="8" r="1.6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  radar:
    '<circle cx="12" cy="12" r="9"/><path d="m12 12 6-6m-8 2a5 5 0 1 0 7 6"/><circle cx="12" cy="12" r="1"/>',
  map: '<path d="m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15"/>',
  book: '<path d="M12 6Q8 2 3 4v14q5-2 9 2 4-4 9-2V4q-5-2-9 2Zm0 0v14"/>',
  expand: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  reset: '<path d="M3 4v6h6M4 9a8 8 0 1 1 0 7"/>',
  pause: '<path stroke-width="3" d="M8 5v14M16 5v14"/>',
  play: '<path d="m7 4 12 8-12 8z"/>',
  crosshair:
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>',
  layers: '<path d="m2 8 10-5 10 5-10 5zM3 12l9 5 9-5m-18 9"/> <path d="m3 16 9 5 9-5"/>',
  banner: '<path d="M5 21V4l6-2 8 3v13l-8-3-6 2"/>',
  chevrons: '<path d="m4 13 8-7 8 7m-16 5 8-7 8 7"/>',
  coins:
    '<ellipse cx="10" cy="6" rx="7" ry="3"/><path d="M3 6v8c0 3 7 4 11 2M3 10c0 2 5 4 10 2m4-6v4"/><circle cx="17" cy="16" r="5"/>',
  troops:
    '<circle cx="9" cy="8" r="3"/><path d="M2 20v-3a7 7 0 0 1 14 0v3m0-15a3 3 0 0 1 0 6m2 3q4 1 4 6"/>',
  flag: '<path d="M5 21V3m0 1q4-3 8 0t7 0v9q-3 2-7 0t-8 0"/>',
  focus: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/><path d="m12 7 5 5-5 5-5-5z"/>',
  send: '<path d="m2 10 19-7-7 18-3-9zM11 12l10-9"/>',
  pointer: '<path d="m5 2 14 11-7 1-3 7z"/>',
  activity: '<path d="M2 13h5l3-8 4 14 3-8 2 2h3"/>',
  more: '<path stroke-width="3" d="M4 12h.2m7.8 0h.2m7.8 0h.2"/>',
  sound: '<path d="M3 9h4l5-5v16l-5-5H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="M3 9h4l5-5v16l-5-5H3zm13 0 6 6m0-6-6 6"/>',
  withdraw: '<path d="M5 20V4m1 1q4-3 8 0l4-1-2 6-4 1q-3-2-6-1m6 7h9m-4-4 4 4-4 4"/>',
  x: '<path d="m6 6 12 12m0-12L6 18"/>',
};
export function icon(name) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    paths[name] +
    '</svg>'
  );
}
export function castle(team, kind = 'capital', level = 1) {
  const palettes = [
    ['#b4f2cd', '#649b7f', '#365e4b', '#1a352a'],
    ['#ffd1ac', '#b47d64', '#724c3f', '#452c29'],
    ['#ffdea0', '#b39b62', '#73623c', '#443b26'],
    ['#ded1ff', '#9983b0', '#635074', '#382841'],
    ['#c2e9ff', '#679dc5', '#3c698a', '#203a51'],
    ['#ffd4e6', '#bf819b', '#824e68', '#492a40'],
  ];
  const [light, top, shade, line] = palettes[team] ?? ['#dfdfc5', '#a6b09a', '#6a7c69', '#3c5042'];
  const poly = (p, c) =>
    '<polygon points="' +
    p +
    '" fill="' +
    c +
    '" stroke="' +
    line +
    '" stroke-width=".85" stroke-linejoin="round"/>';
  function tower(x, y, w, h) {
    let k = w * 0.5;
    return (
      '<g transform="translate(' +
      x +
      ' ' +
      y +
      ')">' +
      poly('0,0 ' + w + ',' + k + ' ' + w + ',' + (k + h) + ' 0,' + h, top) +
      poly(w + ',' + k + ' ' + 2 * w + ',0 ' + 2 * w + ',' + h + ' ' + w + ',' + (k + h), shade) +
      poly('0,0 ' + w + ',' + -k + ' ' + 2 * w + ',0 ' + w + ',' + k, light) +
      '<path d="M' +
      w * 0.25 +
      ' ' +
      h * 0.37 +
      'v4m' +
      w * 0.5 +
      ' -2v4" stroke="' +
      line +
      '" stroke-width="1.5"/></g>'
    );
  }
  const flag =
    '<path d="M36 18V4" stroke="' +
    light +
    '" stroke-width="1.6"/><path d="M37 4l11 3-11 4z" fill="' +
    light +
    '"/>';
  let body;
  switch (kind) {
    case 'capital':
      if (level >= 2) {
        const roof = (x,y,w) => poly(`${x-w},${y} ${x},${y-10} ${x+w},${y} ${x},${y+3}`, '#dbc083');
        body = tower(8, 36, 24, 14) + tower(22, 33, 15, 19) +
          tower(7, 28, 6, 20) + tower(49, 28, 6, 20) +
          tower(25, 19, 10, 23) + tower(16, 44, 8, 12) + tower(37, 44, 8, 12);
        if (level >= 3) body += roof(13,28,8) + roof(55,28,8) +
          tower(28, 12, 7, 12) + roof(35,12,9) + roof(24,44,9) + roof(45,44,9) +
          poly('28,52 35,44 42,49 35,55', '#f1d58b');
        else body += flag;
        if (level >= 4) body += tower(2,43,5,10) + roof(7,43,6) + tower(56,43,5,10) + roof(61,43,6);
        break;
      }
      body = tower(26, 21, 9, 11) + tower(11, 38, 13, 10) + tower(30, 33, 14, 12) +
        tower(21, 45, 12, 10) + tower(26, 25, 10, 19) + tower(10, 36, 6, 14) +
        tower(47, 33, 6, 14) + tower(24, 47, 6, 12) + flag;
      break;
    case 'stronghold':
      body = tower(9, 40, 17, 11) + tower(26, 35, 16, 11) + tower(14, 35, 6, 15) +
        tower(40, 30, 6, 15) + tower(26, 27, 9, 20) + tower(28, 48, 6, 11) + flag;
      break;
    case 'smallMarket':
    case 'market':
      body = tower(9,38,21,13) + tower(37,30,9,15) +
        poly('8,37 16,26 35,32 32,44', '#e0be79') + poly('32,44 35,32 52,25 52,35', top) +
        poly('12,42 30,48 30,53 12,47', light);
      if (level >= 2) body = tower(18,24,11,13) + poly('15,24 28,12 43,22 28,28', '#d6b36e') + body;
      if (level >= 3) body += tower(41,41,8,12) + poly('39,40 49,30 59,38 49,44', '#f2d587');
      if (level >= 4) body += tower(6,46,7,8) + poly('4,46 13,38 22,44 14,49', '#f2d587');
      break;
    case 'silverMine':
      body = tower(9,41,22,10) + poly('13,39 24,19 37,25 43,41 28,46', shade) +
        poly('27,31 34,12 41,20 38,34', '#e1ede5') + poly('40,38 47,21 54,29 50,39', '#a9c8c6') +
        poly('18,44 24,33 31,35 33,47', line);
      if (level >= 2) body += tower(41,45,7,8) + poly('40,44 46,32 51,37 48,45', '#d4e9e9');
      break;
    case 'barracks':
      body = tower(6, 38, 11, 10) + tower(29, 39, 12, 11) + tower(22, 23, 10, 12) + flag;
      if (level >= 2) body += tower(46,31,7,15) + poly('44,31 53,22 62,29 54,34',light);
      break;
    case 'outpost':
      body = tower(19, 35, 16, 15) + tower(26, 26, 9, 17) + flag;
      break;
    case 'smallFort':
    case 'fortress':
      body = tower(11, 36, 24, 12) + tower(27, 21, 8, 11) +
        tower(5, 33, 8, 14) + tower(49, 33, 8, 14) + tower(27, 44, 8, 14) +
        poly('23,32 29,23 41,21 48,27 46,33 34,39', top) +
        poly('23,32 34,39 46,33 46,37 34,43 23,36', shade) +
        poly('31,26 46,18 50,21 36,30', light) +
        poly('36,30 50,21 50,25 36,34', shade);
      if (level >= 2) body += poly('28,23 43,14 47,17 33,26', '#e1c68b') +
        poly('33,26 47,17 47,21 33,30', shade);
      break;
    case 'smallAirDefense':
    case 'airDefense':
      body = tower(8, 41, 24, 9) + tower(24, 30, 10, 14) +
        '<g transform="rotate(-28 35 26)">' +
        '<path d="M12 23 Q35 57 58 23Z" fill="' + shade + '" stroke="' + line + '" stroke-width="1.4"/>' +
        '<ellipse cx="35" cy="23" rx="23" ry="6" fill="' + top + '" stroke="' + light + '" stroke-width="1.6"/>' +
        '<path d="M15 23l20-10 20 10m-20-10v12" fill="none" stroke="' + light + '" stroke-width="1.7"/>' +
        '<circle cx="35" cy="13" r="2.7" fill="#fff0ac"/></g>' +
        poly('41,45 48,34 53,36 47,48', light) + poly('47,48 53,36 56,39 51,50', shade);
      if (level >= 2) body += tower(4,44,6,7) +
        `<path d="M11 43V27m-5 0q4 6 10 0m-13-3q7 9 16 0" fill="none" stroke="${light}" stroke-width="2"/>`;
      if (kind === 'smallAirDefense') body = '<g transform="translate(6 7) scale(.83)">' + body + '</g>';
      break;
    case 'smallLab':
    case 'laboratory':
      body = tower(10, 39, 23, 10) +
        `<path d="M17 36c0-12 7-22 18-22s18 10 18 22c-6 8-30 8-36 0z" fill="${top}" stroke="${line}" stroke-width="1.4"/>` +
        `<path d="M17 36c3-12 7-18 18-22-5 5-6 16-5 27-6 0-10-2-13-5z" fill="${light}"/>` +
        `<path d="M35 14q10 8 10 26M19 29q16 8 32 0" fill="none" stroke="${line}" stroke-width="1.6"/>` +
        tower(39, 43, 9, 8);
      if (level >= 2) body = tower(8,27,7,16) + poly('7,27 15,16 24,25 16,29', light) + body;
      if (level >= 3) body += tower(45,31,7,14) + poly('44,31 52,17 60,29 53,33', '#d5bd78');
      if (level >= 4) body += tower(5,40,6,11) + poly('4,40 11,28 18,39 11,42', '#d5bd78');
      break;
    case 'strategicSilo':
      body = tower(5,43,27,9) + tower(10,35,7,12) + tower(46,34,5,12) +
        `<ellipse cx="33" cy="41" rx="16" ry="7" fill="${line}" stroke="${light}" stroke-width="1.5"/>` +
        poly('25,40 26,18 32,5 38,18 40,40 33,45', light) +
        poly('33,44 33,18 32,5 38,18 40,40', shade) +
        poly('25,29 20,37 20,43 27,40', top) + poly('39,29 45,36 46,42 39,40', top) +
        `<path d="M27 21l6 3 5-3M26 34l7 3 6-3" fill="none" stroke="${line}" stroke-width="2"/>`;
      break;
    case 'fluxBase':
    case 'smallFluxBase': {
      const coil = (x,y) => `<g transform="translate(${x} ${y})"><path d="M0 2v29" stroke="${line}" stroke-width="5"/>
        <path d="M0 2v28" stroke="${light}" stroke-width="2"/><ellipse cy="12" rx="6" ry="2.6" fill="${shade}" stroke="${light}" stroke-width="1.4"/>
        <ellipse cy="18" rx="5" ry="2.3" fill="${shade}" stroke="${light}" stroke-width="1.4"/><circle r="3" fill="${light}"/></g>`;
      body = tower(8,41,24,10) + coil(24,12) + coil(45,16) +
        `<path d="M26 12l7 4-2 4 12-4" fill="none" stroke="#bdedff" stroke-width="2"/>`;
      if (kind === 'smallFluxBase') body = '<g transform="translate(8 7) scale(.8)">' + body + '</g>';
      break;
    }
    case 'missileBase':
      body = tower(8, 44, 24, 7) + tower(14, 33, 6, 11) +
        poly('32,42 39,23 50,9 50,25 42,45', light) +
        poly('32,42 42,45 50,25 50,9 44,25', top) +
        poly('35,32 28,35 24,45 33,42', shade) +
        poly('46,32 48,40 43,49 41,42', top) +
        poly('30,44 41,47 37,51 28,48', shade);
      if (level >= 2) body = poly('16,37 24,16 35,4 34,20 25,40', light) +
        poly('16,37 25,40 34,20 35,4 28,20', top) + body;
      break;
    default:
      body = '<path d="M33 49V18m0 1q6-5 16 0l-3 9q-7-4-13 0M19 52l14-6 15 5" fill="none" stroke="' +
        light + '" stroke-width="2.5"/>';
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 70 70">' + body + '</svg>';
}
