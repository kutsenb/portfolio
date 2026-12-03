// =========================================================================
// Theme toggle
// Applies a saved theme preference on load (falling back to the visitor's
// OS preference), and lets the sun/moon button in the header flip between
// light and dark, persisting the choice in localStorage.
// =========================================================================

(function () {
  var STORAGE_KEY = "theme";
  var root = document.documentElement;

  function getPreferredTheme() {
    var stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
    return window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }

  function applyTheme(theme) {
    if (theme === "light") {
      root.setAttribute("data-theme", "light");
    } else {
      root.removeAttribute("data-theme");
    }
  }

  // Apply immediately so there's no flash of the wrong theme.
  applyTheme(getPreferredTheme());

  document.addEventListener("DOMContentLoaded", function () {
    var toggle = document.getElementById("theme-toggle");
    if (!toggle) return;

    toggle.addEventListener("click", function () {
      var isLight = root.getAttribute("data-theme") === "light";
      var next = isLight ? "dark" : "light";
      applyTheme(next);
      localStorage.setItem(STORAGE_KEY, next);
    });
  });
})();

// =========================================================================
// Photo galleries + lightbox (projects and hobbies pages)
// Any element with data-gallery="name" is one set of photos. Its photos
// are either links with class "photo-link" (projects) or the grid images
// on the hobbies page. Clicking one opens it full size, with
// previous/next buttons (or the left/right arrow keys) that move through
// that set only. Esc, the close button, or a click outside the photo
// closes it. A link's data-caption is shown under the photo. A gallery
// marked data-lightbox="small" opens its photos at a smaller size, all
// scaled to fill the same box.
//
// Project photos: when a project has more than three, the third gets a
// "+N" label. A photo whose file is missing is removed, so a page never
// shows a broken image.
// =========================================================================

(function () {
  var PHOTOS = ".photo-link, .mosaic-item img";
  var overlay, figure, photo, caption, counter, prevButton, nextButton, closeButton;
  var items = [];
  var current = 0;
  var opener = null;

  function describe(trigger) {
    var isImage = trigger.tagName === "IMG";
    var img = isImage ? trigger : trigger.querySelector("img");
    return {
      src: isImage ? trigger.src : trigger.href,
      alt: img ? img.alt : "",
      caption: trigger.getAttribute("data-caption") || "",
    };
  }

  function show(i) {
    current = (i + items.length) % items.length;
    var item = items[current];
    photo.src = item.src;
    photo.alt = item.alt;
    caption.textContent = item.caption;
    counter.textContent = items.length > 1 ? current + 1 + " / " + items.length : "";
  }

  function open(gallery, trigger) {
    var triggers = Array.prototype.slice.call(gallery.querySelectorAll(PHOTOS));
    items = triggers.map(describe);
    opener = trigger;
    prevButton.hidden = nextButton.hidden = items.length < 2;
    show(triggers.indexOf(trigger));
    overlay.classList.toggle("is-small", gallery.getAttribute("data-lightbox") === "small");
    overlay.classList.add("open");
    closeButton.focus();
  }

  function close() {
    overlay.classList.remove("open");
    photo.removeAttribute("src");
    if (opener) opener.focus({ preventScroll: true });
  }

  function onKey(event) {
    if (!overlay.classList.contains("open")) return;

    if (event.key === "Escape") {
      close();
    } else if (event.key === "ArrowLeft" && items.length > 1) {
      show(current - 1);
    } else if (event.key === "ArrowRight" && items.length > 1) {
      show(current + 1);
    } else if (event.key === "Tab") {
      // Keep keyboard focus on the lightbox buttons while it is open
      var buttons = [closeButton, prevButton, nextButton].filter(function (button) {
        return !button.hidden;
      });
      var next = buttons.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1);
      buttons[(next + buttons.length) % buttons.length].focus();
    } else {
      return;
    }
    event.preventDefault();
  }

  function makeButton(className, label, symbol, onClick) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "lightbox-button " + className;
    button.setAttribute("aria-label", label);
    button.textContent = symbol;
    button.addEventListener("click", onClick);
    return button;
  }

  function buildLightbox() {
    overlay = document.createElement("div");
    overlay.className = "lightbox-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Photo viewer");

    closeButton = makeButton("lightbox-close", "Close", "×", close);
    prevButton = makeButton("lightbox-prev", "Previous photo", "‹", function () {
      show(current - 1);
    });
    nextButton = makeButton("lightbox-next", "Next photo", "›", function () {
      show(current + 1);
    });

    figure = document.createElement("figure");
    figure.className = "lightbox-figure";
    photo = document.createElement("img");
    // The small lightbox sizes each photo from its shape (see style.css)
    photo.addEventListener("load", function () {
      photo.style.setProperty("--shape", photo.naturalWidth / photo.naturalHeight);
    });
    var text = document.createElement("figcaption");
    text.setAttribute("aria-live", "polite");
    caption = document.createElement("span");
    counter = document.createElement("span");
    counter.className = "lightbox-count";
    text.appendChild(caption);
    text.appendChild(counter);
    figure.appendChild(photo);
    figure.appendChild(text);

    [closeButton, prevButton, figure, nextButton].forEach(function (node) {
      overlay.appendChild(node);
    });
    document.body.appendChild(overlay);

    // A click anywhere outside the photo, caption and buttons closes it
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay || event.target === figure) close();
    });
    document.addEventListener("keydown", onKey);
  }

  function labelOverflow(gallery) {
    // Photos grouped in a .photo-pair are all shown, so they don't count
    var links = gallery.querySelectorAll(":scope > .photo-link");
    if (links.length <= 3) return;
    var extra = links.length - 3;
    var third = links[2];
    third.classList.add("has-more");
    third.setAttribute("data-more", "+" + extra);
    third.setAttribute("aria-label", third.querySelector("img").alt + " (and " + extra + " more photos)");
  }

  // A photo's width divided by its height, from the img attributes
  function shapeOf(link) {
    var img = link.querySelector("img");
    var width = Number(img.getAttribute("width"));
    var height = Number(img.getAttribute("height"));
    return width && height ? width / height : 1;
  }

  // In a one-photo-wide column, taller photos get proportionally more
  // height. Two photos in a .photo-pair split their row by width instead,
  // so both come out the same height.
  function shareSpace(gallery) {
    var links = gallery.querySelectorAll(".photo-link");
    Array.prototype.forEach.call(links, function (link) {
      var shape = shapeOf(link);
      var paired = link.parentNode.classList.contains("photo-pair");
      link.style.setProperty("--shape", shape);
      link.style.flexGrow = paired ? 100 * shape : 100 / shape;
    });
    Array.prototype.forEach.call(gallery.querySelectorAll(".photo-pair"), function (pair) {
      var total = 0;
      Array.prototype.forEach.call(pair.children, function (link) {
        total += shapeOf(link);
      });
      pair.style.flexGrow = 100 / total;
    });
  }

  function removeIfMissing(link) {
    var img = link.querySelector("img");
    function remove() {
      var gallery = link.closest("[data-gallery]");
      if (!gallery) return;
      link.parentNode.removeChild(link);
      if (!gallery.querySelector(PHOTOS)) {
        var layout = gallery.closest(".project-layout");
        if (layout) layout.classList.add("no-photos");
        gallery.parentNode.removeChild(gallery);
      }
    }
    if (img.complete && img.getAttribute("src") && img.naturalWidth === 0) remove();
    else img.addEventListener("error", remove);
  }

  function setUpGallery(gallery) {
    labelOverflow(gallery);
    shareSpace(gallery);

    Array.prototype.forEach.call(gallery.querySelectorAll(PHOTOS), function (trigger) {
      trigger.addEventListener("click", function (event) {
        // Let ctrl/cmd-click still open the file in a new tab
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        open(gallery, trigger);
      });

      if (trigger.tagName === "IMG") {
        // Plain images need help to work from the keyboard
        trigger.tabIndex = 0;
        trigger.setAttribute("role", "button");
        trigger.addEventListener("keydown", function (event) {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open(gallery, trigger);
          }
        });
      } else {
        removeIfMissing(trigger);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var galleries = document.querySelectorAll("[data-gallery]");
    if (galleries.length === 0) return;
    buildLightbox();
    galleries.forEach(setUpGallery);
  });
})();

// =========================================================================
// GitHub contributions graph, with a Conway's Game of Life easter egg
// This is a static site with no backend, so real contribution data is
// fetched client-side from a well-known CORS-enabled community mirror
// (github-contributions-api.jogruber.de, the same source used by several
// open-source "GitHub calendar" widgets) instead of GitHub's own graph
// endpoint, which blocks cross-origin requests. Results are cached in
// localStorage for the day so navigating between pages doesn't refetch.
//
// Clicking (or pressing Enter/Space on) the graph seeds Conway's Game of
// Life from that real data and plays it for up to 36 generations, fading
// each cell between "dead" and "alive" every 160ms, then settles back to
// the real graph after a short pause. Clicking again mid-run resets it
// immediately. If the data can't be loaded, the widget just stays hidden.
// =========================================================================

(function () {
  var USERNAME = "kutsenb";
  var API_URL = "https://github-contributions-api.jogruber.de/v4/" + USERNAME + "?y=last";
  var CACHE_KEY = "contrib-cache-" + USERNAME;
  var WEEKS = 24;
  var DAYS = 7;
  var CELL = 10;
  var GAP = 2;
  var PITCH = CELL + GAP;
  var LEFT_GUTTER = 22;
  var TOP_GUTTER = 14;
  var MAX_GENERATIONS = 36;
  var STEP_MS = 160;
  var RESET_DELAY_MS = 1500;
  var MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var IDLE_LABEL = "GitHub contributions. Activate to bring them to life.";
  var PLAYING_LABEL = "Contributions playing Game of Life. Activate to restore.";

  function todayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function dateKey(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function readCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    } catch (e) {
      return null;
    }
  }

  function writeCache(data) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ date: todayKey(), data: data }));
    } catch (e) {
      // Storage is optional (private browsing, quota, etc.) - safe to skip.
    }
  }

  function loadContributions() {
    var cached = readCache();
    if (cached && cached.date === todayKey() && cached.data) {
      return Promise.resolve(cached.data);
    }

    var controller = new AbortController();
    var timeoutId = setTimeout(function () {
      controller.abort();
    }, 8000);

    return fetch(API_URL, { signal: controller.signal })
      .then(function (res) {
        if (!res.ok) throw new Error("bad status");
        return res.json();
      })
      .then(function (json) {
        var data = (json && json.contributions) || [];
        writeCache(data);
        return data;
      })
      .catch(function () {
        return (cached && cached.data) || null;
      })
      .finally(function () {
        clearTimeout(timeoutId);
      });
  }

  // Standard Conway's Game of Life step on a finite (dead-edge) board.
  function nextGeneration(cells, width, height) {
    return cells.map(function (alive, index) {
      var x = index % width;
      var y = Math.floor(index / width);
      var neighbors = 0;
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          var nx = x + dx;
          var ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          if (cells[ny * width + nx]) neighbors++;
        }
      }
      return neighbors === 3 || Boolean(alive && neighbors === 2);
    });
  }

  function buildGrid(contributions) {
    var byDate = {};
    contributions.forEach(function (entry) {
      byDate[entry.date] = entry;
    });

    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var weekStart = new Date(today);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());
    var gridStart = new Date(weekStart);
    gridStart.setDate(gridStart.getDate() - (WEEKS - 1) * 7);

    var days = [];
    for (var c = 0; c < WEEKS; c++) {
      for (var r = 0; r < DAYS; r++) {
        var d = new Date(gridStart);
        d.setDate(d.getDate() + c * 7 + r);
        var key = dateKey(d);
        var entry = byDate[key];
        days.push({
          col: c,
          row: r,
          date: d,
          level: entry ? entry.level : 0,
        });
      }
    }
    return days;
  }

  function renderGraph(svg, days) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var width = LEFT_GUTTER + WEEKS * PITCH;
    var height = TOP_GUTTER + DAYS * PITCH;
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);

    var svgNS = svg.namespaceURI;
    var rects = [];
    var seed = [];
    var lastMonth = null;

    days.forEach(function (day) {
      if (day.row === 0) {
        var month = day.date.getMonth();
        if (month !== lastMonth) {
          lastMonth = month;
          var label = document.createElementNS(svgNS, "text");
          label.textContent = MONTH_NAMES[month];
          label.setAttribute("x", LEFT_GUTTER + day.col * PITCH);
          label.setAttribute("y", TOP_GUTTER - 4);
          svg.appendChild(label);
        }
      }

      var rect = document.createElementNS(svgNS, "rect");
      rect.setAttribute("x", LEFT_GUTTER + day.col * PITCH);
      rect.setAttribute("y", TOP_GUTTER + day.row * PITCH);
      rect.setAttribute("width", CELL);
      rect.setAttribute("height", CELL);
      rect.setAttribute("rx", 2);
      rect.setAttribute("data-level", day.level);
      rect.setAttribute("data-date", dateKey(day.date));
      svg.appendChild(rect);
      rects.push(rect);
      seed.push(day.level > 0);
    });

    ["Mon", "Wed", "Fri"].forEach(function (name, i) {
      var row = i * 2 + 1;
      var label = document.createElementNS(svgNS, "text");
      label.textContent = name;
      label.setAttribute("x", 0);
      label.setAttribute("y", TOP_GUTTER + row * PITCH + CELL * 0.8);
      svg.appendChild(label);
    });

    return { rects: rects, seed: seed };
  }

  function setupGameOfLife(wrap, svg, board) {
    var generation = 0;
    var cells = null;
    var previousCells = null;
    var timer = null;
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    function reset() {
      clearTimeout(timer);
      generation = 0;
      svg.classList.remove("is-living");
      wrap.setAttribute("aria-label", IDLE_LABEL);
      wrap.setAttribute("aria-pressed", "false");
    }

    function cellsEqual(a, b) {
      for (var i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    }

    function step() {
      previousCells = cells;
      cells = nextGeneration(cells, WEEKS, DAYS);
      generation++;
      svg.classList.add("is-living");
      board.rects.forEach(function (rect, i) {
        rect.classList.toggle("is-alive", cells[i]);
      });
      wrap.setAttribute("aria-label", PLAYING_LABEL);
      wrap.setAttribute("aria-pressed", "true");

      // Stop early once the board dies out or locks into a static shape,
      // rather than silently waiting out the rest of the 36-generation
      // budget on a board that's no longer visibly changing.
      var settled = cellsEqual(cells, previousCells);
      var done = generation >= MAX_GENERATIONS || settled || reduceMotion.matches;
      timer = setTimeout(done ? reset : step, done ? RESET_DELAY_MS : STEP_MS);
    }

    function activate() {
      if (generation) {
        reset();
        return;
      }
      // A real contribution history is often too sparse on its own for
      // Game of Life to do anything interesting - isolated single cells
      // just die of underpopulation in one step. Real active days are
      // always included; a light random scatter on top gives the board
      // enough density to actually ripple for a few seconds before it
      // settles, while still growing out of your real graph each time.
      cells = board.seed.map(function (alive) {
        return alive || Math.random() < 0.13;
      });
      step();
    }

    wrap.addEventListener("click", activate);
    wrap.addEventListener("pointerenter", function (event) {
      // Only auto-play on a real mouse hover (touch/pen "enter" fires on
      // tap, which would double up with the click handler above).
      if (event.pointerType === "mouse" && !generation) activate();
    });
    wrap.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      } else if (event.key === "Escape") {
        reset();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var wrap = document.getElementById("contrib-wrap");
    var svg = document.getElementById("contrib-graph");
    if (!wrap || !svg) return;

    loadContributions().then(function (contributions) {
      if (!contributions) return;

      var days = buildGrid(contributions);
      var board = renderGraph(svg, days);
      setupGameOfLife(wrap, svg, board);

      wrap.hidden = false;
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          wrap.classList.add("is-ready");
        });
      });
    });
  });
})();
