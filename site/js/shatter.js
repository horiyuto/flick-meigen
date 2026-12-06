// 壁を割れたかけらに分ける。座標は壁の幅と高さに対する割合（0〜100）。
export function shardPolygons(cols = 4, rows = 3, rng = Math.random) {
  // 外周の点は動かさず、内側の点だけを少しずらしてひびを不規則にする。
  const points = [];
  for (let r = 0; r <= rows; r += 1) {
    const row = [];
    for (let c = 0; c <= cols; c += 1) {
      const inner = r > 0 && r < rows && c > 0 && c < cols;
      const jitterX = inner ? (rng() - 0.5) * (60 / cols) : 0;
      const jitterY = inner ? (rng() - 0.5) * (60 / rows) : 0;
      row.push([(c * 100) / cols + jitterX, (r * 100) / rows + jitterY]);
    }
    points.push(row);
  }

  const shards = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = points[r][c];
      const b = points[r][c + 1];
      const d = points[r + 1][c];
      const e = points[r + 1][c + 1];
      const flip = (r + c) % 2 === 0;
      const triangles = flip ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]];
      for (const tri of triangles) {
        shards.push({
          points: tri,
          cx: (tri[0][0] + tri[1][0] + tri[2][0]) / 3,
          cy: (tri[0][1] + tri[1][1] + tri[2][1]) / 3,
        });
      }
    }
  }
  return shards;
}
