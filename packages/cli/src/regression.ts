/** 重み付きリッジ回帰。X: n×p（切片は自動で追加）、y: n、w: n */
export function ridge(X: number[][], y: number[], w: number[], lambda: number): { intercept: number; coef: number[] } {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  const P = p + 1;
  const A = Array.from({ length: P }, () => new Array(P).fill(0));
  const b = new Array(P).fill(0);
  for (let i = 0; i < n; i++) {
    const row = [1, ...X[i]];
    for (let j = 0; j < P; j++) {
      b[j] += w[i] * row[j] * y[i];
      for (let k = 0; k < P; k++) A[j][k] += w[i] * row[j] * row[k];
    }
  }
  for (let j = 1; j < P; j++) A[j][j] += lambda;
  const sol = solve(A, b);
  return { intercept: sol[0], coef: sol.slice(1) };
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]));
}

export function weightedCorr(x: number[], y: number[], w: number[]): number {
  let sw = 0,
    mx = 0,
    my = 0;
  for (let i = 0; i < x.length; i++) {
    sw += w[i];
    mx += w[i] * x[i];
    my += w[i] * y[i];
  }
  if (sw <= 0) return 0;
  mx /= sw;
  my /= sw;
  let sxy = 0,
    sxx = 0,
    syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += w[i] * (x[i] - mx) * (y[i] - my);
    sxx += w[i] * (x[i] - mx) ** 2;
    syy += w[i] * (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}
