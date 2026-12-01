// =========================================================================
// Minecraft bee that follows the cursor (capstone page only)
// A decorative pixel-art bee, drawn on a canvas in the style of the one in
// Minecraft: yellow and black striped body, black eyes and antennae, little
// legs, a stinger, and translucent wings that flutter. It hangs about 2 cm
// from the cursor (2 CSS centimetres), faces the way the cursor is, tilts as
// it flies, and wears a name tag that reads "Fall report underway".
//
// - Pure decoration: hidden from screen readers and never blocks clicks.
// - Works with a mouse or a finger (it follows the last touch).
// - Without a pointer (or when the mouse leaves the window) it drifts around
//   a spot near the top right of the screen.
// - With "reduce motion" switched on in the visitor's system settings, it
//   just sits still instead of flying.
// =========================================================================

(function () {
  "use strict";

  var MESSAGE = "Fall report underway";
  var DISTANCE_CM = 2; // how far the bee stays from the cursor
  var CELL = 5; // CSS pixels per pixel of bee

  // Colours, close to the Minecraft bee texture
  var COLOURS = {
    Y: "#f6c12f", // yellow
    H: "#ffd85b", // lighter yellow along the top edge
    D: "#d49a12", // darker yellow along the bottom edge
    F: "#edb622", // face (slightly darker than the side)
    G: "#cf9810", // face, bottom edge
    K: "#2a2220", // black stripes, antennae and stinger
    E: "#16100f", // eyes
    L: "#3c3230", // legs
    V: "#a9c9d6", // wing edge
    W: "#e8f6fa", // wing
  };

  // The bee faces right; it is mirrored when it needs to face left.
  // Every row is 18 characters wide. "." is empty.
  var BODY = [
    "..................",
    "............K....K",
    ".............K..K.",
    ".............K..K.",
    "..HHKKHHKKHHFFFFF.",
    "..YYKKYYKKYYFFFFF.",
    "..YYKKYYKKYYFFFFF.",
    "..YYKKYYKKYYFEFEF.",
    ".KYYKKYYKKYYFEFEF.",
    "K.YYKKYYKKYYFFFFF.",
    "..DDKKDDKKDDGGGGG.",
    "....L..L..L.......",
    "....L..L..L.......",
  ];

  // Two wing positions, swapped quickly to make them flutter.
  var WINGS = [
    [
      "....VVVV..........",
      "...VWWWWV.........",
      "...VWWWWWV........",
      "....VWWWWWV.......",
    ],
    [
      "..................",
      "..................",
      "....VVVVVV........",
      "...VWWWWWWWV......",
    ],
  ];

  var COLS = BODY[0].length;
  var ROWS = BODY.length;

  function drawRows(ctx, rows, cellPx, dx, alpha) {
    ctx.globalAlpha = alpha;
    for (var y = 0; y < rows.length; y++) {
      var row = rows[y];
      for (var x = 0; x < row.length; x++) {
        var colour = COLOURS[row.charAt(x)];
        if (!colour) continue;
        ctx.fillStyle = colour;
        ctx.fillRect((x + dx) * cellPx, y * cellPx, cellPx, cellPx);
      }
    }
    ctx.globalAlpha = 1;
  }

  function measureCentimetres() {
    var probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;height:0;width:1cm";
    document.body.appendChild(probe);
    var px = probe.getBoundingClientRect().width || 96 / 2.54;
    document.body.removeChild(probe);
    return px;
  }

  function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
  }

  function start() {
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    var cellPx = Math.max(1, Math.round(CELL * dpr));
    var width = COLS * cellPx;
    var height = ROWS * cellPx;
    var cssWidth = width / dpr;
    var cssHeight = height / dpr;

    // Draw the two flutter frames once, up front.
    var frames = WINGS.map(function (wings) {
      var canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      var context = canvas.getContext("2d");
      drawRows(context, wings, cellPx, 1, 0.45); // far wing, fainter
      drawRows(context, BODY, cellPx, 0, 1);
      drawRows(context, wings, cellPx, 0, 0.8); // near wing
      return canvas;
    });

    // Elements
    var bee = document.createElement("div");
    bee.className = "mc-bee";
    bee.setAttribute("aria-hidden", "true");

    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = cssWidth + "px";
    canvas.style.height = cssHeight + "px";
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;

    var tag = document.createElement("div");
    tag.className = "mc-bee-tag";
    tag.textContent = MESSAGE;

    bee.appendChild(canvas);
    bee.appendChild(tag);
    document.body.appendChild(bee);

    var tagWidth = tag.offsetWidth;
    var tagHeight = tag.offsetHeight;
    var distance = DISTANCE_CM * measureCentimetres();

    function homePoint() {
      return {
        x: Math.max(cssWidth, window.innerWidth - 130),
        y: Math.min(190, window.innerHeight * 0.3),
      };
    }

    var pos = homePoint();
    var vel = { x: 0, y: 0 };
    var pointer = null; // last known pointer position, or null when away
    var facing = 1;
    var tilt = 0;
    var seconds = 0;
    var lastTime = null;

    function draw(frameIndex) {
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      if (facing < 0) {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(frames[frameIndex], 0, 0);
      ctx.restore();
    }

    function place(x, y, bobX, bobY) {
      var halfTag = tagWidth / 2 + 6;
      var px = clamp(x, halfTag, Math.max(halfTag, window.innerWidth - halfTag));
      var py = clamp(y, cssHeight / 2 + 4, Math.max(cssHeight / 2 + 4, window.innerHeight - cssHeight / 2 - 4));
      bee.classList.toggle("is-below", py - cssHeight / 2 < tagHeight + 14);
      bee.style.transform =
        "translate3d(" + (px - cssWidth / 2 + bobX).toFixed(1) + "px," + (py - cssHeight / 2 + bobY).toFixed(1) + "px,0)";
    }

    // Sitting still: reduce-motion visitors get a calm bee that stays put.
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduceMotion.matches) {
      draw(1);
      var rest = homePoint();
      place(rest.x, rest.y, 0, 0);
      window.addEventListener("resize", function () {
        var again = homePoint();
        place(again.x, again.y, 0, 0);
      });
      return;
    }

    // Following the pointer
    function onPointer(event) {
      pointer = { x: event.clientX, y: event.clientY };
    }
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    document.documentElement.addEventListener("mouseleave", function () {
      pointer = null;
    });

    function frame(now) {
      if (lastTime === null) lastTime = now;
      var dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      seconds += dt;

      // Where the bee wants to be
      var target;
      if (pointer) {
        var dx = pointer.x - pos.x;
        var dy = pointer.y - pos.y;
        var away = Math.sqrt(dx * dx + dy * dy);
        var ux = away < 1 ? facing : dx / away;
        var uy = away < 1 ? 0 : dy / away;
        // The spot 2 cm from the pointer, on the bee's own side of it
        target = { x: pointer.x - ux * distance, y: pointer.y - uy * distance };
      } else {
        var home = homePoint();
        target = {
          x: home.x + Math.cos(seconds * 0.9) * 70,
          y: home.y + Math.sin(seconds * 1.7) * 22,
        };
      }

      // A soft spring, so it glides and slightly overshoots like a flier
      var stiffness = 18;
      var damping = 7;
      vel.x += ((target.x - pos.x) * stiffness - vel.x * damping) * dt;
      vel.y += ((target.y - pos.y) * stiffness - vel.y * damping) * dt;
      var speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      if (speed > 1100) {
        vel.x *= 1100 / speed;
        vel.y *= 1100 / speed;
      }
      pos.x += vel.x * dt;
      pos.y += vel.y * dt;

      // Face where the pointer (or the wander target) is
      var lookAt = (pointer ? pointer.x : target.x) - pos.x;
      if (lookAt > 14) facing = 1;
      else if (lookAt < -14) facing = -1;

      // Lean into the flight direction
      var wantedTilt = clamp(vel.x * 0.02, -16, 16);
      tilt += (wantedTilt - tilt) * Math.min(1, dt * 8);
      canvas.style.transform = "rotate(" + tilt.toFixed(1) + "deg)";

      // Hovering bob, plus wing flutter
      var bobX = Math.sin(seconds * 1.7) * 3;
      var bobY = Math.sin(seconds * 5.2) * 3.5 + Math.sin(seconds * 2.1) * 2;
      draw(Math.floor(seconds * 30) % 2);
      place(pos.x, pos.y, bobX, bobY);

      window.requestAnimationFrame(frame);
    }

    window.requestAnimationFrame(frame);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
