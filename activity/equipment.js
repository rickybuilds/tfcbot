// Original equipment silhouettes on a 64-unit canvas.
const art = [
  `<g transform="rotate(16 32 32)"><path fill="#e04f39" d="M12 13h17v34H12zM35 9h17v38H35z"/><path fill="#ffae75" d="M15 15h4v27h-4zM38 11h4v31h-4z"/><path fill="#ffcd62" d="M10 42h21v12H10zM33 42h21v12H33z"/><path d="M11 50h19m4 0h19" stroke="#ae6629"/></g>`,
  `<path d="M23 22V11h18v11" fill="none" stroke="#869bae" stroke-width="6"/><rect x="5" y="18" width="54" height="35" rx="6" fill="#ced9d8"/><path fill="#fff" d="M8 22h48v6H8z"/><path fill="#d63831" d="M27 23h10v8h8v10h-8v8H27v-8h-8V31h8z"/>`,
  `<path fill="#6db953" d="M10 13l13-5q9 18 18 0l13 5-3 15 6 6-7 20H14L7 34l6-6z"/><path fill="#b9ef86" d="M13 15l8-3 11 15 11-15 8 3-7 15H20z"/><path fill="#2e663e" d="M16 36h32v6H16zm2 10h28v5H18z"/>`,
  `<circle cx="43" cy="13" r="8" fill="none" stroke="#d4dbda" stroke-width="3"/><path fill="#a6b5b9" d="M22 21V8h17l12 19-5 3-12-13v4z"/><rect fill="#429bea" x="15" y="18" width="34" height="39" rx="12"/><path fill="#b8edff" d="M16 27h32v6H16zm0 14h32v6H16z"/><path fill="#2671b1" d="M28 19h8v37h-8z"/>`,
  `<g transform="rotate(-39 32 32)"><path fill="#586365" d="M3 21h48v18H3zM18 38h10l-4 14H14z"/><path fill="#bcc4ba" d="M6 23h40v5H6zM2 17h7v25H2zM42 17h8v25h-8z"/><path fill="#ff7742" d="M50 20l13 10-13 10zM15 21h6v18h-6z"/><path fill="#303a44" d="M26 20v-8h11v8z"/></g>`,
  `<path d="M30 34L10 56m21-22 2 23m-2-23 20 22" stroke="#a9b6b9" stroke-width="6"/><path fill="#cf4133" d="M7 12h30l7 10v16H7z"/><path fill="#ff8763" d="M10 15h24l4 6H10z"/><path fill="#85949e" d="M31 18h28v7H31zm0 12h28v7H31z"/><circle cx="18" cy="29" r="7" fill="#202328"/><circle cx="18" cy="29" r="4" fill="#ffcd4e"/>`,
  `<path fill="#8e77cd" d="M8 58l4-11 11-6Q8 7 32 6q24 1 9 35l11 6 4 11z"/><path fill="#34234c" d="M15 22h34v12H15zM22 40l10 8 10-8-10 18z"/><path fill="#fcda86" d="M18 24l12 2-4 5h-6zm28 0-12 2 4 5h6z"/>`,
  `<path fill="#f7be42" d="M14 12Q25 4 37 11T58 9l-4 30q-9 7-20 0t-20 0z"/><path fill="#bf392c" d="M32 14l4 7 9 1-7 6 2 8-8-5-8 5 2-8-7-6 9-1z"/><path stroke="#ebebd7" stroke-width="5" d="M12 6v52"/>`,
];
const icons = art.map(body => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g stroke="#10181e" stroke-width="1.5" stroke-linejoin="round">${body}</g></svg>`;
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
});

export function equipment(index) {
  const icon = document.createElement("i");
  icon.style.backgroundImage = icons[index];
  icon.setAttribute("aria-hidden", "true");
  return icon;
}
