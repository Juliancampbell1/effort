/*
 * Effort characters. Every friend = a body shape + an extra + a color, so they
 * can be told apart at a glance and not by color alone. All original drawings
 * on a 100x100 grid. Add a shape or extra here and it appears in the picker.
 */
(function () {
  "use strict";
  const C = "var(--c)", DARK = "#1c1a24";

  // draw: the body. eyes: how far the face sits below its usual height.
  const SHAPES = {
    round: { label: "Round", eyes: 0, draw: '<circle cx="50" cy="50" r="44"/>' },
    block: { label: "Block", eyes: 0, draw: '<rect x="8" y="9" width="84" height="84" rx="19"/>' },
    cat: { label: "Cat", eyes: 6, draw: '<path d="M11 42L12 5Q13 1 17 4L37 18Q50 14 63 18L83 4Q87 1 88 5L89 42Q96 94 50 94Q4 94 11 42Z"/>' },
    bear: { label: "Bear", eyes: 5, draw: '<circle cx="19" cy="20" r="16"/><circle cx="81" cy="20" r="16"/><circle cx="50" cy="54" r="41"/>' },
    ghost: { label: "Ghost", eyes: -4, draw: '<path d="M10 90V46a40 40 0 0 1 80 0V90q0 7-6 3l-9-8-12 9-13-9-13 9-12-9-9 8q-6 4-6-3Z"/>' },
    drop: { label: "Drop", eyes: 11, draw: '<path d="M50 2Q55 20 74 33Q93 47 91 65Q87 95 50 95Q13 95 9 65Q7 47 26 33Q45 20 50 2Z"/>' },
    flower: { label: "Flower", eyes: 0, draw: '<circle cx="50" cy="50" r="35"/>' + Array.from({ length: 6 }, (_, i) => {
      const a = i / 6 * 6.2832 - 1.5708;
      return '<circle cx="' + (50 + 31 * Math.cos(a)).toFixed(1) + '" cy="' + (50 + 31 * Math.sin(a)).toFixed(1) + '" r="20"/>';
    }).join("") + '<circle cx="50" cy="50" r="31" fill="#fff" opacity=".3"/>' },
  };

  const line = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';
  const EXTRAS = {
    none: { label: "Nothing extra", draw: "" },
    headset: { label: "Headset", draw: '<path d="M9 52V44a41 41 0 0 1 82 0v8" ' + line + ' stroke="#f2f2f4" stroke-width="8"/><rect x="-1" y="42" width="18" height="30" rx="8" fill="#ff6b12"/><rect x="83" y="42" width="18" height="30" rx="8" fill="#ff6b12"/><path d="M10 70q4 17 22 17" ' + line + ' stroke="#f2f2f4" stroke-width="5"/>' },
    glasses: { label: "Glasses", draw: '<g class="onface"><circle cx="33" cy="47" r="15" fill="#ffffff66"/><circle cx="67" cy="47" r="15" fill="#ffffff66"/><path d="M48 46q2-3 4 0M18 46a15 15 0 1 0 30 1a15 15 0 1 0-30-1M52 46a15 15 0 1 0 30 1a15 15 0 1 0-30-1" ' + line + ' stroke="' + DARK + '" stroke-width="5"/></g>' },
    beanie: { label: "Beanie", draw: '<path d="M15 30Q18-6 50-6T85 30Z" fill="#2f7cf6"/><rect x="10" y="22" width="80" height="15" rx="7.500" fill="#f2f2f4"/><circle cx="50" cy="-8" r="9" fill="#f2f2f4"/>' },
    cap: { label: "Cap", draw: '<path d="M14 31Q16-2 50-2T86 31Z" fill="#e23b3b"/><path d="M48 24H97q8 0 5 6-3 5-11 5H48Z" fill="#a82222"/><circle cx="50" cy="-1" r="4" fill="#a82222"/>' },
    bow: { label: "Bow", draw: '<g transform="translate(76 15) rotate(18)"><path d="M0 0L-21-13Q-26 0-21 13ZM0 0L21-13Q26 0 21 13Z" fill="#ff3d7f" stroke="#fff" stroke-width="2.500"/><circle r="7" fill="#fff"/></g>' },
    sprout: { label: "Sprout", draw: '<path d="M50 12V-6" ' + line + ' stroke="#2f8f4e" stroke-width="5"/><path d="M50-5Q28-6 26-22Q46-24 50-5ZM50-7Q54-24 74-20Q70-4 50-7Z" fill="#58d27c"/>' },
  };

  const COLORS = [["#ff6b12", "Orange"], ["#ff5252", "Red"], ["#b6e34a", "Lime"], ["#f2f2f4", "White"], ["#e06ad6", "Magenta"], ["#5b8cff", "Blue"], ["#c79a6d", "Tan"]];

  function svg(p) {
    const own = (o, k, d) => Object.hasOwn(o, k) ? o[k] : o[d];
    const s = own(SHAPES, p.shape, "round"), x = own(EXTRAS, p.extra, "none");
    return '<svg viewBox="0 0 100 100"><g fill="' + C + '">' + s.draw + "</g>" +
      '<ellipse cx="31" cy="' + (30 + s.eyes) + '" rx="11" ry="7" fill="#fff" opacity=".38" transform="rotate(-32 31 ' + (30 + s.eyes) + ')"/>' +
      '<g transform="translate(0 ' + s.eyes + ')"><g class="eyes" fill="' + DARK + '"><ellipse cx="34" cy="48" rx="6" ry="9"/><ellipse cx="66" cy="48" rx="6" ry="9"/></g>' +
      '<path class="lids" d="M26 49q8 6 16 0M58 49q8 6 16 0" ' + line + ' stroke="' + DARK + '" stroke-width="5"/>' +
      '<path class="grin" d="M36 66q14 13 28 0" ' + line + ' stroke="' + DARK + '" stroke-width="5.500"/>' + (x.draw.includes("onface") ? x.draw : "") + "</g>" +
      (x.draw.includes("onface") ? "" : x.draw) + "</svg>";
  }

  // Someone we have no character for still gets a steady one from their name.
  function fromName(name) {
    let h = 7;
    for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) >>> 0;
    const at = (o, n) => Object.keys(o)[n % Object.keys(o).length];
    return { name, shape: at(SHAPES, h), extra: at(EXTRAS, h >>> 5), color: COLORS[(h >>> 9) % COLORS.length][0] };
  }

  window.EffortCharacters = { SHAPES, EXTRAS, COLORS, svg, fromName };
})();
