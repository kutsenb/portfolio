// =========================================================================
// 3D model viewer (projects page)
// Turns every <div class="cad-viewer" data-model="models/name.glb"> into a
// box where the model can be rotated, moved and zoomed. Plain WebGL, no
// outside libraries. Reads .glb (keeps part colours; in SolidWorks:
// Save As > "Extended Reality (*.glb)") and .stl (one colour), either as
// they are or zipped with gzip (.glb.gz), which downloads much faster.
//
// Optional attributes:
//   data-name="..."        what the model is, for screen readers
//   data-up="y|z|-y|-z"    which way is up in the file (default y)
//   data-view="-35,25"     starting angle in degrees (turn, tilt)
// =========================================================================

(function () {
  "use strict";

  var FOV = (28 * Math.PI) / 180;
  var CREASE = Math.cos((35 * Math.PI) / 180); // sharper bends get an edge line
  var MAX_EDGE_TRIANGLES = 700000; // skip edge lines on enormous models
  var PLAIN_COLOUR = [0.78, 0.8, 0.83, 1]; // used for .stl files
  var HALF_PI = Math.PI / 2;

  // ----------------------------------------------------------------- Maths

  // 4x4 matrices are 16 numbers, column by column (the WebGL order)
  function multiply(a, b) {
    var out = new Array(16);
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  var IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  function nodeMatrix(node) {
    if (node.matrix) return node.matrix;
    var t = node.translation || [0, 0, 0];
    var q = node.rotation || [0, 0, 0, 1];
    var s = node.scale || [1, 1, 1];
    var x = q[0], y = q[1], z = q[2], w = q[3];
    return [
      (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
      2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
      t[0], t[1], t[2], 1,
    ];
  }

  // Unit normal of the triangle starting at positions[i]
  function faceNormal(positions, i) {
    var ax = positions[i + 3] - positions[i], ay = positions[i + 4] - positions[i + 1], az = positions[i + 5] - positions[i + 2];
    var bx = positions[i + 6] - positions[i], by = positions[i + 7] - positions[i + 1], bz = positions[i + 8] - positions[i + 2];
    var x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    var length = Math.sqrt(x * x + y * y + z * z) || 1;
    return [x / length, y / length, z / length];
  }

  // Gives corners that sit on the same spot the same number
  function weld(positions) {
    var ids = new Array(positions.length / 3);
    var seen = new Map();
    for (var i = 0; i < ids.length; i++) {
      var key =
        Math.round(positions[i * 3] * 1e5) + "," +
        Math.round(positions[i * 3 + 1] * 1e5) + "," +
        Math.round(positions[i * 3 + 2] * 1e5);
      var id = seen.get(key);
      if (id === undefined) {
        id = seen.size;
        seen.set(key, id);
      }
      ids[i] = id;
    }
    return ids;
  }

  // ----------------------------------------------------------- File readers
  // Both return a list of parts; each part is a list of surfaces holding
  // triangle corners, their normals (may be null) and a colour.

  function readGLB(buffer) {
    var view = new DataView(buffer);
    if (view.getUint32(4, true) !== 2) throw new Error("unsupported glTF version");

    var json = null;
    var binStart = 0;
    var offset = 12;
    while (offset + 8 <= buffer.byteLength) {
      var length = view.getUint32(offset, true);
      var type = view.getUint32(offset + 4, true);
      if (type === 0x4e4f534a) {
        json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset + 8, length)));
      } else if (type === 0x004e4942) {
        binStart = offset + 8;
      }
      offset += 8 + length;
    }
    if (!json) throw new Error("no model data");
    if ((json.extensionsRequired || []).length) throw new Error("compressed models are not supported");

    function read(index) {
      var accessor = json.accessors[index];
      var bufferView = json.bufferViews[accessor.bufferView];
      var type = accessor.componentType;
      var bytes = type === 5126 || type === 5125 ? 4 : type === 5123 || type === 5122 ? 2 : 1;
      var size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type];
      var stride = bufferView.byteStride || bytes * size;
      var start = binStart + (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
      var out = type === 5126 ? new Float32Array(accessor.count * size) : new Uint32Array(accessor.count * size);
      for (var i = 0; i < accessor.count; i++) {
        for (var c = 0; c < size; c++) {
          var at = start + i * stride + c * bytes;
          out[i * size + c] =
            type === 5126 ? view.getFloat32(at, true)
            : type === 5125 ? view.getUint32(at, true)
            : bytes === 2 ? view.getUint16(at, true)
            : view.getUint8(at);
        }
      }
      return out;
    }

    function colourOf(index) {
      var material = (json.materials || [])[index] || {};
      var factor = (material.pbrMetallicRoughness || {}).baseColorFactor || [0.6, 0.6, 0.6, 1];
      // glTF colours are "linear light"; convert them to screen colours
      return [Math.pow(factor[0], 1 / 2.2), Math.pow(factor[1], 1 / 2.2), Math.pow(factor[2], 1 / 2.2), factor[3]];
    }

    var parts = [];

    function visit(index, parent) {
      var node = json.nodes[index];
      var m = multiply(parent, nodeMatrix(node));

      if (node.mesh !== undefined) {
        // For turning normals along with their part
        var a = [m[0], m[1], m[2]], b = [m[4], m[5], m[6]], c = [m[8], m[9], m[10]];
        var cross = function (u, v) {
          return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        };
        var nx = cross(b, c), ny = cross(c, a), nz = cross(a, b);
        var surfaces = [];

        json.meshes[node.mesh].primitives.forEach(function (primitive) {
          if (primitive.mode !== undefined && primitive.mode !== 4) return; // triangles only
          var points = read(primitive.attributes.POSITION);
          var normals = primitive.attributes.NORMAL === undefined ? null : read(primitive.attributes.NORMAL);
          var indices = primitive.indices === undefined ? null : read(primitive.indices);
          var count = indices ? indices.length : points.length / 3;
          var outPoints = new Float32Array(count * 3);
          var outNormals = normals ? new Float32Array(count * 3) : null;

          for (var k = 0; k < count; k++) {
            var v = (indices ? indices[k] : k) * 3;
            var x = points[v], y = points[v + 1], z = points[v + 2];
            outPoints[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
            outPoints[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
            outPoints[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
            if (normals) {
              var p = normals[v], q = normals[v + 1], r = normals[v + 2];
              var tx = p * nx[0] + q * ny[0] + r * nz[0];
              var ty = p * nx[1] + q * ny[1] + r * nz[1];
              var tz = p * nx[2] + q * ny[2] + r * nz[2];
              var length = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
              outNormals[k * 3] = tx / length;
              outNormals[k * 3 + 1] = ty / length;
              outNormals[k * 3 + 2] = tz / length;
            }
          }
          surfaces.push({ positions: outPoints, normals: outNormals, colour: colourOf(primitive.material) });
        });

        if (surfaces.length) parts.push(surfaces);
      }

      (node.children || []).forEach(function (child) {
        visit(child, m);
      });
    }

    json.scenes[json.scene || 0].nodes.forEach(function (root) {
      visit(root, IDENTITY);
    });
    return parts;
  }

  function readSTL(buffer) {
    var view = new DataView(buffer);
    var count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
    var start = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(512, buffer.byteLength)));
    var isText = buffer.byteLength !== 84 + count * 50 && /^\s*solid/.test(start) && /facet|endsolid/.test(start);
    var values = [];

    if (isText) {
      var pattern = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
      var text = new TextDecoder().decode(buffer);
      var match;
      while ((match = pattern.exec(text))) values.push(+match[1], +match[2], +match[3]);
    } else {
      if (!count || buffer.byteLength < 84 + count * 50) throw new Error("not an STL file");
      for (var i = 0; i < count; i++) {
        for (var j = 0; j < 9; j++) values.push(view.getFloat32(84 + i * 50 + 12 + j * 4, true));
      }
    }

    var positions = new Float32Array(values.length - (values.length % 9));
    positions.set(values.slice(0, positions.length));
    return [[{ positions: positions, normals: null, colour: PLAIN_COLOUR }]];
  }

  // Rounds off curved surfaces while keeping real corners sharp
  function smoothNormals(positions) {
    var ids = weld(positions);
    var faces = [];
    var touching = [];
    var i;
    for (i = 0; i < positions.length / 9; i++) {
      faces.push(faceNormal(positions, i * 9));
      for (var c = 0; c < 3; c++) {
        var id = ids[i * 3 + c];
        (touching[id] || (touching[id] = [])).push(i);
      }
    }
    var normals = new Float32Array(positions.length);
    for (i = 0; i < ids.length; i++) {
      var own = faces[Math.floor(i / 3)];
      var x = 0, y = 0, z = 0;
      var near = touching[ids[i]];
      for (var k = 0; k < near.length; k++) {
        var other = faces[near[k]];
        if (own[0] * other[0] + own[1] * other[1] + own[2] * other[2] > CREASE) {
          x += other[0];
          y += other[1];
          z += other[2];
        }
      }
      var length = Math.sqrt(x * x + y * y + z * z) || 1;
      normals.set([x / length, y / length, z / length], i * 3);
    }
    return normals;
  }

  // The lines that make it read like CAD: where two triangles of a part meet
  // at a sharp angle, or a surface simply ends
  function findEdges(surfaces, out) {
    var total = surfaces.reduce(function (sum, surface) {
      return sum + surface.positions.length;
    }, 0);
    var positions = new Float32Array(total);
    var at = 0;
    surfaces.forEach(function (surface) {
      positions.set(surface.positions, at);
      at += surface.positions.length;
    });

    var ids = weld(positions);
    var open = new Map();
    function push(a, b) {
      out.push(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]);
      out.push(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]);
    }
    for (var f = 0; f < positions.length / 9; f++) {
      var normal = faceNormal(positions, f * 9);
      for (var e = 0; e < 3; e++) {
        var a = f * 3 + e, b = f * 3 + ((e + 1) % 3);
        if (ids[a] === ids[b]) continue;
        var key = Math.min(ids[a], ids[b]) * 16777216 + Math.max(ids[a], ids[b]);
        var first = open.get(key);
        if (first === undefined) {
          open.set(key, { a: a, b: b, normal: normal });
        } else if (first) {
          var dot = normal[0] * first.normal[0] + normal[1] * first.normal[1] + normal[2] * first.normal[2];
          if (Math.abs(dot) < CREASE) push(a, b);
          open.set(key, null);
        }
      }
    }
    open.forEach(function (edge) {
      if (edge) push(edge.a, edge.b);
    });
  }

  // Reads a file, stands it upright, and shrinks it to fit a sphere of
  // radius 1 around the origin
  function prepare(buffer, up) {
    var isGLB = buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546c67;
    var parts = isGLB ? readGLB(buffer) : readSTL(buffer);
    var surfaces = [].concat.apply([], parts);
    var low = [Infinity, Infinity, Infinity];
    var high = [-Infinity, -Infinity, -Infinity];

    surfaces.forEach(function (surface) {
      [surface.positions, surface.normals].forEach(function (list) {
        if (!list || up === "y") return;
        for (var i = 0; i < list.length; i += 3) {
          var y = list[i + 1], z = list[i + 2];
          list[i + 1] = up === "z" ? z : up === "-z" ? -z : -y;
          list[i + 2] = up === "z" ? -y : up === "-z" ? y : -z;
        }
      });
      for (var i = 0; i < surface.positions.length; i++) {
        var value = surface.positions[i];
        if (value < low[i % 3]) low[i % 3] = value;
        if (value > high[i % 3]) high[i % 3] = value;
      }
    });

    var radius = Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2;
    if (!(radius > 0) || !isFinite(radius)) throw new Error("the model is empty");

    var triangles = 0;
    surfaces.forEach(function (surface) {
      var p = surface.positions;
      for (var i = 0; i < p.length; i++) p[i] = (p[i] - (low[i % 3] + high[i % 3]) / 2) / radius;
      if (!surface.normals) surface.normals = smoothNormals(p);
      triangles += p.length / 9;
    });

    var edges = [];
    if (triangles <= MAX_EDGE_TRIANGLES) {
      parts.forEach(function (part) {
        findEdges(part, edges);
      });
    }

    return {
      surfaces: surfaces,
      edges: new Float32Array(edges),
      floor: (low[1] - high[1]) / 2 / radius,
    };
  }

  // --------------------------------------------------------------- Drawing

  var VERTEX_SHADER =
    "attribute vec3 position; attribute vec3 normal;" +
    "uniform mat4 transform; uniform mat4 turn; varying vec3 vNormal;" +
    "void main() { vNormal = (turn * vec4(normal, 0.0)).xyz; gl_Position = transform * vec4(position, 1.0); }";

  var FRAGMENT_SHADER =
    "precision mediump float; uniform vec4 colour; uniform bool flatColour; varying vec3 vNormal;" +
    "void main() {" +
    "  vec3 rgb = colour.rgb;" +
    "  if (!flatColour) {" +
    "    vec3 n = normalize(vNormal); if (n.z < 0.0) n = -n;" +
    "    vec3 key = normalize(vec3(0.45, 0.7, 0.55)); vec3 fill = normalize(vec3(-0.75, 0.15, 0.4));" +
    "    float light = 0.36 + 0.55 * max(dot(n, key), 0.0) + 0.24 * max(dot(n, fill), 0.0);" +
    "    float shine = pow(max(dot(n, normalize(key + vec3(0.0, 0.0, 1.0))), 0.0), 36.0);" +
    "    float rim = pow(1.0 - n.z, 3.0);" +
    "    rgb = rgb * light + vec3(0.16 * shine + 0.12 * rim);" +
    "  }" +
    "  gl_FragColor = vec4(rgb * colour.a, colour.a);" +
    "}";

  function createRenderer(canvas) {
    var gl = canvas.getContext("webgl", { antialias: true, alpha: true });
    if (!gl) return null;

    var program, locations, buffers, model;

    function compile(type, source) {
      var shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    }

    function store(data) {
      var buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return buffer;
    }

    function upload() {
      program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
      gl.linkProgram(program);
      gl.useProgram(program);
      locations = {
        position: gl.getAttribLocation(program, "position"),
        normal: gl.getAttribLocation(program, "normal"),
        transform: gl.getUniformLocation(program, "transform"),
        turn: gl.getUniformLocation(program, "turn"),
        colour: gl.getUniformLocation(program, "colour"),
        flatColour: gl.getUniformLocation(program, "flatColour"),
      };

      // A faint floor grid just under the model
      var grid = [];
      var y = model.floor - 0.02;
      for (var i = -6; i <= 6; i++) {
        grid.push(i * 0.2, y, -1.2, i * 0.2, y, 1.2, -1.2, y, i * 0.2, 1.2, y, i * 0.2);
      }

      buffers = {
        surfaces: model.surfaces.map(function (surface) {
          return {
            points: store(surface.positions),
            normals: store(surface.normals),
            count: surface.positions.length / 3,
            colour: surface.colour,
          };
        }),
        edges: { points: store(model.edges), count: model.edges.length / 3 },
        grid: { points: store(new Float32Array(grid)), count: grid.length / 3 },
      };
    }

    function drawItem(item, mode, colour) {
      if (!item.count) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, item.points);
      gl.enableVertexAttribArray(locations.position);
      gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, 0, 0);
      if (item.normals) {
        gl.bindBuffer(gl.ARRAY_BUFFER, item.normals);
        gl.enableVertexAttribArray(locations.normal);
        gl.vertexAttribPointer(locations.normal, 3, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(locations.normal);
      }
      gl.uniform1i(locations.flatColour, item.normals ? 0 : 1);
      gl.uniform4fv(locations.colour, colour);
      gl.drawArrays(mode, 0, item.count);
    }

    return {
      load: function (next) {
        model = next;
        upload();
      },
      restore: function () {
        if (model) upload();
      },
      draw: function (camera, light) {
        if (!model) return;
        var ratio = Math.min(window.devicePixelRatio || 1, 2);
        var width = Math.round(canvas.clientWidth * ratio);
        var height = Math.round(canvas.clientHeight * ratio);
        if (!width || !height) return;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }

        var aspect = width / height;
        var distance = (1 / Math.sin(FOV / 2) / Math.min(aspect, 1) * 0.96) / camera.zoom;
        var near = Math.max(0.02, distance - 2.5);
        var far = distance + 4;
        var f = 1 / Math.tan(FOV / 2);
        var projection = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
        var cy = Math.cos(camera.yaw), sy = Math.sin(camera.yaw);
        var cx = Math.cos(camera.pitch), sx = Math.sin(camera.pitch);
        var turn = multiply(
          [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1],
          [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1]
        );
        var move = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, camera.panX, camera.panY, -distance, 1];

        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.uniformMatrix4fv(locations.turn, false, new Float32Array(turn));
        gl.uniformMatrix4fv(locations.transform, false, new Float32Array(multiply(projection, multiply(move, turn))));

        // Solid surfaces first, pushed back a hair so edge lines sit on top
        gl.disable(gl.BLEND);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1, 1);
        buffers.surfaces.forEach(function (surface) {
          if (surface.colour[3] >= 1) drawItem(surface, gl.TRIANGLES, surface.colour);
        });
        gl.disable(gl.POLYGON_OFFSET_FILL);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        drawItem(buffers.edges, gl.LINES, light ? [0.1, 0.12, 0.16, 0.42] : [0, 0, 0, 0.5]);
        drawItem(buffers.grid, gl.LINES, light ? [0.3, 0.36, 0.46, 0.2] : [0.75, 0.82, 0.95, 0.13]);

        // See-through surfaces last
        gl.depthMask(false);
        buffers.surfaces.forEach(function (surface) {
          if (surface.colour[3] < 1) drawItem(surface, gl.TRIANGLES, surface.colour);
        });
      },
    };
  }

  // ---------------------------------------------------------------- Widget

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(label, title, onClick) {
    var node = element("button", "cad-button", label);
    node.type = "button";
    if (title) node.setAttribute("aria-label", title);
    node.addEventListener("click", onClick);
    return node;
  }

  function setUp(host) {
    var url = host.getAttribute("data-model");
    var up = host.getAttribute("data-up") || "y";
    var angles = (host.getAttribute("data-view") || "-35,25").split(",");
    var home = { yaw: (angles[0] * Math.PI) / 180, pitch: (angles[1] * Math.PI) / 180, zoom: 1, panX: 0, panY: 0 };
    var camera = Object.assign({}, home);
    var isLocal = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var spinning = !reducedMotion;
    var onScreen = true;
    var ready = false;
    var frame = 0;
    var last = 0;
    var tween = null;

    // The box: a title bar, the viewing area and a row of controls
    var head = element("div", "cad-head");
    head.appendChild(element("span", "cad-title", "3D model"));
    var fullButton = button("Full screen", "", function () {
      if (document.fullscreenElement) document.exitFullscreen();
      else host.requestFullscreen();
    });
    fullButton.hidden = true;
    head.appendChild(fullButton);

    var stage = element("div", "cad-stage");
    var canvas = element("canvas");
    canvas.tabIndex = 0;
    canvas.hidden = true;
    canvas.setAttribute("role", "img");
    canvas.setAttribute(
      "aria-label",
      "Rotatable 3D model: " + (host.getAttribute("data-name") || "project") +
        ". Arrow keys rotate, plus and minus zoom, zero resets."
    );
    var message = element("div", "cad-message");
    message.setAttribute("role", "status");
    stage.appendChild(canvas);
    stage.appendChild(message);

    var bar = element("div", "cad-bar");
    bar.hidden = true;
    var spinButton = button("Spin", "Spin the model", function () {
      spinning = !spinning;
      showSpin();
      request();
    });
    [
      button("Reset", "Reset the view", function () { goTo(home); }),
      button("Front", "Front view", function () { goTo({ yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 }); }),
      button("Side", "Side view", function () { goTo({ yaw: -HALF_PI, pitch: 0, zoom: 1, panX: 0, panY: 0 }); }),
      button("Top", "Top view", function () { goTo({ yaw: 0, pitch: HALF_PI, zoom: 1, panX: 0, panY: 0 }); }),
      button("−", "Zoom out", function () { zoomBy(1 / 1.3); }),
      button("+", "Zoom in", function () { zoomBy(1.3); }),
      spinButton,
    ].forEach(function (node) {
      bar.appendChild(node);
    });
    var touch = window.matchMedia("(pointer: coarse)").matches;
    bar.appendChild(
      element(
        "p",
        "cad-hint",
        touch
          ? "Drag to rotate. Tap, then use two fingers to zoom and move."
          : "Drag to rotate, right-drag to move. Click, then scroll to zoom."
      )
    );

    host.appendChild(head);
    host.appendChild(stage);
    host.appendChild(bar);

    var renderer = null;

    function showSpin() {
      spinButton.setAttribute("aria-pressed", String(spinning));
    }
    showSpin();

    function request() {
      if (!frame && ready) frame = requestAnimationFrame(render);
    }

    function render(time) {
      frame = 0;
      var elapsed = last ? Math.min(time - last, 100) : 16;
      last = time;
      if (tween) {
        if (!tween.start) tween.start = time;
        var t = Math.min((time - tween.start) / 350, 1);
        var eased = t * (2 - t);
        Object.keys(tween.to).forEach(function (key) {
          camera[key] = tween.from[key] + (tween.to[key] - tween.from[key]) * eased;
        });
        if (t === 1) tween = null;
      } else if (spinning) {
        camera.yaw += elapsed * 0.00035;
      }
      renderer.draw(camera, document.documentElement.getAttribute("data-theme") === "light");
      if ((tween || spinning) && onScreen) request();
      else last = 0;
    }

    // Any direct control stops the idle spin and cancels a view change
    function take() {
      tween = null;
      if (spinning) {
        spinning = false;
        showSpin();
      }
    }

    function goTo(view) {
      take();
      var to = Object.assign({}, view);
      // Turn the short way round
      var turn = Math.PI * 2;
      camera.yaw = to.yaw + ((((camera.yaw - to.yaw + Math.PI) % turn) + turn) % turn) - Math.PI;
      if (reducedMotion) Object.assign(camera, to);
      else tween = { from: Object.assign({}, camera), to: to, start: 0 };
      request();
    }

    function rotate(dx, dy) {
      camera.yaw += dx;
      camera.pitch = Math.max(-HALF_PI, Math.min(HALF_PI, camera.pitch + dy));
      request();
    }

    function zoomBy(factor) {
      take();
      camera.zoom = Math.max(0.4, Math.min(8, camera.zoom * factor));
      request();
    }

    // Moves the model by a distance in screen pixels
    function pan(dx, dy) {
      var scale = 2 / camera.zoom / (canvas.clientHeight || 300);
      camera.panX += dx * scale;
      camera.panY -= dy * scale;
      request();
    }

    // ---- Mouse, touch and keyboard
    var pointers = new Map();

    canvas.addEventListener("pointerdown", function (event) {
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, move: event.button !== 0 || event.shiftKey });
      take();
    });

    canvas.addEventListener("pointermove", function (event) {
      var pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      var dx = event.clientX - pointer.x;
      var dy = event.clientY - pointer.y;
      if (pointers.size === 1) {
        if (pointer.move) pan(dx, dy);
        else rotate(dx * 0.01, dy * 0.01);
      } else {
        var other;
        pointers.forEach(function (value, id) {
          if (id !== event.pointerId) other = value;
        });
        var before = Math.hypot(pointer.x - other.x, pointer.y - other.y);
        var after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
        if (before > 0) zoomBy(after / before);
        pan(dx / 2, dy / 2);
      }
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    });

    ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (name) {
      canvas.addEventListener(name, function (event) {
        pointers.delete(event.pointerId);
      });
    });

    canvas.addEventListener("contextmenu", function (event) {
      event.preventDefault();
    });

    // The wheel only zooms once the model is selected, so scrolling past
    // the box still scrolls the page
    canvas.addEventListener(
      "wheel",
      function (event) {
        if (document.activeElement !== canvas && !document.fullscreenElement && !event.ctrlKey) return;
        event.preventDefault();
        // One notch of a mouse wheel is about a 15% step
        var delta = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
        zoomBy(Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.0012));
      },
      { passive: false }
    );

    canvas.addEventListener("dblclick", function () {
      goTo(home);
    });

    canvas.addEventListener("keydown", function (event) {
      var step = Math.PI / 18;
      var actions = {
        ArrowLeft: function () { take(); rotate(-step, 0); },
        ArrowRight: function () { take(); rotate(step, 0); },
        ArrowUp: function () { take(); rotate(0, -step); },
        ArrowDown: function () { take(); rotate(0, step); },
        "+": function () { zoomBy(1.2); },
        "=": function () { zoomBy(1.2); },
        "-": function () { zoomBy(1 / 1.2); },
        0: function () { goTo(home); },
        Escape: function () { canvas.blur(); },
      };
      if (!actions[event.key]) return;
      event.preventDefault();
      actions[event.key]();
    });

    // ---- Loading
    function say(text) {
      message.textContent = "";
      message.appendChild(element("p", "", text));
      message.hidden = false;
    }

    // While previewing on your own computer, any model file can be tried
    function offerFile(text) {
      say(text);
      if (!isLocal) return;
      var input = element("input");
      input.type = "file";
      input.accept = ".glb,.stl,.gz";
      input.hidden = true;
      input.addEventListener("change", function () {
        if (input.files[0]) openFile(input.files[0]);
      });
      message.appendChild(button("Open a model file", "", function () { input.click(); }));
      message.appendChild(input);
      message.appendChild(element("p", "cad-note", "Local preview only: choose or drop a .glb or .stl file."));
    }

    // A zipped model (.glb.gz) is a fraction of the download; unpack it here
    function unpack(buffer) {
      var start = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
      if (start[0] !== 0x1f || start[1] !== 0x8b) return buffer;
      var stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).arrayBuffer();
    }

    function openFile(file) {
      say("Loading 3D model…");
      file.arrayBuffer().then(unpack).then(show).catch(fail);
    }

    function fail() {
      ready = false;
      canvas.hidden = true;
      bar.hidden = true;
      fullButton.hidden = true;
      offerFile("This model file could not be read.");
    }

    function show(buffer) {
      // A short pause lets the "loading" text appear before the heavy work
      setTimeout(function () {
        try {
          var model = prepare(buffer, up);
          canvas.hidden = false;
          if (!renderer) renderer = createRenderer(canvas);
          if (!renderer) {
            canvas.hidden = true;
            say("This browser cannot show 3D models.");
            return;
          }
          renderer.load(model);
          ready = true;
          message.hidden = true;
          bar.hidden = false;
          fullButton.hidden = !host.requestFullscreen;
          request();
        } catch (error) {
          console.warn("3D model:", error.message);
          fail();
        }
      }, 30);
    }

    function load() {
      say("Loading 3D model…");
      fetch(url)
        .then(function (response) {
          if (!response.ok) throw new Error("missing");
          return response.arrayBuffer().then(unpack).then(show, fail);
        })
        .catch(function () {
          offerFile("3D model coming soon");
        });
    }

    if (isLocal) {
      stage.addEventListener("dragover", function (event) {
        event.preventDefault();
        stage.classList.add("is-dragover");
      });
      stage.addEventListener("dragleave", function () {
        stage.classList.remove("is-dragover");
      });
      stage.addEventListener("drop", function (event) {
        event.preventDefault();
        stage.classList.remove("is-dragover");
        if (event.dataTransfer.files[0]) openFile(event.dataTransfer.files[0]);
      });
    }

    // ---- Keeping the picture up to date
    canvas.addEventListener("webglcontextlost", function (event) {
      event.preventDefault();
      ready = false;
    });
    canvas.addEventListener("webglcontextrestored", function () {
      renderer.restore();
      ready = true;
      frame = 0;
      request();
    });
    new ResizeObserver(request).observe(stage);
    new MutationObserver(request).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    document.addEventListener("fullscreenchange", function () {
      fullButton.textContent = document.fullscreenElement === host ? "Exit full screen" : "Full screen";
      request();
    });

    // Only download the model once the box is nearly in view, and rest the
    // spin while it is scrolled away
    say("Loading 3D model…");
    var started = false;
    new IntersectionObserver(
      function (entries) {
        onScreen = entries[entries.length - 1].isIntersecting;
        if (!onScreen) return;
        if (!started) {
          started = true;
          load();
        }
        request();
      },
      { rootMargin: "300px" }
    ).observe(host);
  }

  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll(".cad-viewer").forEach(setUp);
  });
})();
