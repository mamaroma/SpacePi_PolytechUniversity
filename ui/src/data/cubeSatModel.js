// Schematic geometry shared by the 3D globe and its 2D map thumbnails.
export function cubeSatModel(satellite) {
  const large = satellite === "Polytech_Universe-6";
  const width = large ? 0.62 : 0.42;
  const length = large ? 0.87 : 0.98;
  const half = width / 2;
  const parts = [];
  const add = (x, y, z, w, h, d, color) => {
    parts.push({ position: [x, y, z], size: [w, h, d], color });
  };
  add(0, 0, 0, width, length, width, "#263746");
  const rows = large ? 4 : 3;
  for (const sign of [-1, 1]) {
    for (const side of [-1, 1]) {
      add(sign * half, 0, side * half, 0.055, length + 0.06, 0.055, "#c8d3dd");
    }
    add(0, sign * length / 2, 0, width + 0.045, 0.045, width + 0.045, "#a6b5c3");
    for (let row = 0; row < rows; row++) {
      const height = (length - 0.11) / rows;
      const y = height * (row - (rows - 1) / 2);
      const color = row % 2 ? "#496eaf" : "#34558e";
      add(0, y, sign * (half + 0.012), width - 0.09, height - 0.021, 0.026, color);
      add(sign * (half + 0.012), y, 0, 0.026, height - 0.021, width - 0.09, color);
    }
  }
  add(-half * 0.7, length * 0.60, -half * 0.64, 0.022, length * 0.22, 0.022, "#e1c080");
  add(half * 0.62, -length * 0.57, half * 0.72, 0.024, length * 0.15, 0.024, "#e1c080");
  return parts;
}

const thumbnails = new Map();
const visibleFaces = [
  { axis: 0, corners: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]], light: 0.68 },
  { axis: 1, corners: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]], light: 1.12 },
  { axis: 2, corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], light: 0.96 },
];

export function cubeSatThumbnail(satellite) {
  const key = satellite === "Polytech_Universe-6" ? "16U" : "3U";
  if (thumbnails.has(key)) return thumbnails.get(key);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "/cubesat-icon-256.png";

  const faces = cubeSatModel(satellite).flatMap(({ position, size, color }) =>
    visibleFaces.map(({ axis, corners, light }) => {
      const [x, y, z] = position.map((value, i) => value + (i === axis ? size[i] / 2 : 0));
      const vertices = corners.map((corner) => corner.map((value, i) => position[i] + size[i] * value / 2));
      return { vertices, color, light, depth: 0.56 * x + 0.34 * y + 0.76 * z };
    })
  ).sort((a, b) => a.depth - b.depth);

  for (const { vertices, color, light } of faces) {
    ctx.beginPath();
    for (const [x, y, z] of vertices) {
      ctx.lineTo(64 + 82 * (0.73 * x + 0.22 * y - 0.64 * z), 66 - 82 * (-0.42 * x + 0.91 * y - 0.14 * z));
    }
    ctx.closePath();
    const rgb = color.slice(1).match(/../g).map((hex) => Math.min(255, Math.round(parseInt(hex, 16) * light)));
    ctx.fillStyle = `rgb(${rgb.join(",")})`;
    ctx.fill();
    ctx.strokeStyle = "rgba(10, 18, 30, 0.45)";
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  const url = canvas.toDataURL();
  thumbnails.set(key, url);
  return url;
}
