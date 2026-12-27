import Decimal from 'decimal.js';
import {
  astToRationalFunction,
  polyAdd,
  polyDegree,
  polyDerivative,
  polyDivMod,
  polyGcd,
  polyMakeMonic,
  polyMul,
  polyPow,
  polySub,
  polyToAst,
  polyToIntegerPrimitive,
  polyTrim,
  Q_ONE,
  Q_ZERO,
  qAdd,
  qDiv,
  QFrac,
  qIsZero,
  qMul,
  qNorm,
  QPoly,
  qSub,
} from './m4_symbolic';
import { evalAstInterval, formatExactRational, getRationalExponentPair, getDecimalClass, evalAstDecimal } from './m5_numerical';
import { certifyRationalSignOnInterval, IsolatedRoot, solvePolynomialRoots } from './m6_roots';
import { ASTNode, LimitResult, PrecisionLevel, VTFsLocale } from './types';

function numLitNode(v: number): ASTNode {
  return { type: 'number', value: v, raw: String(v) };
}

function bigIntSqrtExact(n: bigint): bigint | null {
  if (n < 0n) return null;
  if (n === 0n || n === 1n) return n;
  let x = 1n << ((BigInt(n.toString(2).length) + 1n) >> 1n);
  while (true) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  return x * x === n ? x : null;
}

function qFracSqrtExact(q: QFrac): QFrac | null {
  if (q.num < 0n) return null;
  const sn = bigIntSqrtExact(q.num);
  const sd = bigIntSqrtExact(q.den);
  if (sn === null || sd === null) return null;
  return qNorm(sn, sd);
}

/**
 * Computes exact monic polynomial square root Q(x) such that Q(x)^2 = P(x) / lead(P),
 * or returns null if P is not a constant positive multiple of a polynomial square.
 */
function polyExactSquareFactor(pRaw: QPoly): { scale: QFrac; sq: QPoly } | null {
  const p = polyTrim(pRaw);
  const deg = polyDegree(p);
  if (deg < 2 || deg % 2 !== 0) return null;
  const lead = p[deg];
  if (lead.num <= 0n || lead.den <= 0n) return null;

  const monic = p.map((c) => qDiv(c, lead));
  const half = deg / 2;
  const q: QPoly = new Array(half + 1).fill(Q_ZERO);
  q[half] = Q_ONE;

  for (let i = half - 1; i >= 0; i--) {
    let sum = Q_ZERO;
    for (let j = i + 1; j <= half - 1; j++) {
      const k = i + half - j;
      if (k >= 0 && k <= half) {
        sum = qAdd(sum, qMul(q[j], q[k]));
      }
    }
    const target = monic[i + half];
    q[i] = qDiv(qSub(target, sum), { num: 2n, den: 1n });
  }

  // Verify exact identity q^2 === monic
  const check = polySub(polyMul(q, q), monic);
  if (polyTrim(check).length !== 0) return null;
  return { scale: lead, sq: polyTrim(q) };
}

/**
 * Splits a nonzero polynomial P(x) into scale * sq(x)^2 * sf(x) where sq(x) is monic
 * and sf(x) is monic square-free (when deg(P) <= 12).
 */
function splitSquareFactorPoly(pRaw: QPoly): { scale: QFrac; sq: QPoly; sf: QPoly } {
  const p = polyTrim(pRaw);
  if (p.length === 0) return { scale: Q_ZERO, sq: [], sf: [] };
  const deg = polyDegree(p);
  if (deg === 0) return { scale: p[0], sq: [Q_ONE], sf: [Q_ONE] };
  const lead = p[deg];
  let rem = polyMakeMonic(p);
  let sq: QPoly = [Q_ONE];

  if (deg <= 12) {
    for (let iter = 0; iter < 6; iter++) {
      const dRem = polyDerivative(rem);
      if (dRem.length === 0) break;
      const g = polyGcd(rem, dRem);
      if (polyDegree(g) <= 0) break;
      // Only extract factors that divide rem twice (guaranteed square part)
      const g2 = polyMul(g, g);
      const dm = polyDivMod(rem, g2);
      if (dm.remainder.length === 0) {
        sq = polyMul(sq, g);
        rem = polyMakeMonic(dm.quotient);
      } else {
        // Compute square-free decomposition step: g = gcd(rem, rem'), u = rem / g, v = gcd(g, u)
        const u = polyDivMod(rem, g).quotient;
        const v = polyGcd(g, u);
        if (polyDegree(v) <= 0) break;
        const v2 = polyMul(v, v);
        const dmV = polyDivMod(rem, v2);
        if (dmV.remainder.length !== 0) break;
        sq = polyMul(sq, v);
        rem = polyMakeMonic(dmV.quotient);
      }
    }
  }
  return { scale: lead, sq: polyTrim(sq), sf: polyTrim(rem) };
}

/**
 * Rewrites exact square roots of squares:
 * - sqrt(u^2) -> abs(u)
 * - sqrt(u^(2k)) -> abs(u)^k
 * - sqrt(c * Q(x)^2) -> sqrt(c) * abs(Q(x)) for positive rational c
 * - sqrt(c * Q(x)^2 * R(x)) -> abs(Q(x)) * sqrt(c * R(x)) for positive rational c
 */
export function rewritePerfectSquareRadicals(node: ASTNode): ASTNode {
  const walk = (n: ASTNode): ASTNode => {
    if (n.type === 'unary') {
      const arg = walk(n.arg);
      if (n.fn === 'sqrt') {
        // Direct sqrt(u^(2k)) -> abs(u)^k
        if (arg.type === 'binary' && arg.op === '^') {
          const ratExp = getRationalExponentPair(arg.right);
          if (ratExp && ratExp.q === 1 && ratExp.p > 0 && ratExp.p % 2 === 0) {
            const halfExp = ratExp.p / 2;
            const absNode: ASTNode = { type: 'unary', fn: 'abs', arg: arg.left };
            return halfExp === 1 ? absNode : { type: 'binary', op: '^', left: absNode, right: numLitNode(halfExp) };
          }
        }
        // Rational polynomial square detection: sqrt(c * Q(x)^2) -> sqrt(c) * |Q(x)|
        const rf = astToRationalFunction(arg);
        if (rf && polyDegree(rf.den) === 0 && polyDegree(rf.num) >= 2) {
          const d0 = rf.den[0];
          const scaledNum = rf.num.map((c) => qDiv(c, d0));
          const exactSq = polyExactSquareFactor(scaledNum);
          if (exactSq) {
            const qNode = polyToAst(exactSq.sq);
            const absNode: ASTNode = { type: 'unary', fn: 'abs', arg: qNode };
            const sFrac = qFracSqrtExact(exactSq.scale);
            if (sFrac) {
              if (sFrac.num === sFrac.den) return absNode;
              const sNode: ASTNode =
                sFrac.den === 1n
                  ? numLitNode(Number(sFrac.num))
                  : {
                      type: 'binary',
                      op: '/',
                      left: numLitNode(Number(sFrac.num)),
                      right: numLitNode(Number(sFrac.den)),
                    };
              return { type: 'binary', op: '*', left: sNode, right: absNode };
            }
            const cNode: ASTNode =
              exactSq.scale.den === 1n
                ? numLitNode(Number(exactSq.scale.num))
                : {
                    type: 'binary',
                    op: '/',
                    left: numLitNode(Number(exactSq.scale.num)),
                    right: numLitNode(Number(exactSq.scale.den)),
                  };
            return { type: 'binary', op: '*', left: { type: 'unary', fn: 'sqrt', arg: cNode }, right: absNode };
          }
        }
        // Also handle rational polynomial perfect square with constant denominator: sqrt(P / Q)
        if (rf && polyDegree(rf.den) >= 2 && polyDegree(rf.num) >= 2) {
          const sqN = polyExactSquareFactor(rf.num);
          const sqD = polyExactSquareFactor(rf.den);
          if (sqN && sqD) {
            const ratio = qDiv(sqN.scale, sqD.scale);
            const absFrac: ASTNode = {
              type: 'unary',
              fn: 'abs',
              arg: { type: 'binary', op: '/', left: polyToAst(sqN.sq), right: polyToAst(sqD.sq) },
            };
            const sFrac = qFracSqrtExact(ratio);
            if (sFrac) {
              if (sFrac.num === sFrac.den) return absFrac;
              const sNode: ASTNode =
                sFrac.den === 1n
                  ? numLitNode(Number(sFrac.num))
                  : {
                      type: 'binary',
                      op: '/',
                      left: numLitNode(Number(sFrac.num)),
                      right: numLitNode(Number(sFrac.den)),
                    };
              return { type: 'binary', op: '*', left: sNode, right: absFrac };
            }
          }
        }
      }
      return { ...n, arg };
    }
    if (n.type === 'nthroot') {
      const arg = walk(n.arg);
      if (n.n === 2) return walk({ type: 'unary', fn: 'sqrt', arg });
      return { ...n, arg };
    }
    if (n.type === 'binary') {
      return { ...n, left: walk(n.left), right: walk(n.right) };
    }
    return n;
  };
  return walk(node);
}

// ============================================================
// RATIONAL-POLYNOMIAL & RADICAL LINEAR COMBINATION ENGINE
// ============================================================

export interface RatFn {
  num: QPoly;
  den: QPoly;
}

const RF_ZERO: RatFn = { num: [], den: [Q_ONE] };
const RF_ONE: RatFn = { num: [Q_ONE], den: [Q_ONE] };

function rfNorm(numRaw: QPoly, denRaw: QPoly): RatFn | null {
  const den = polyTrim(denRaw);
  if (den.length === 0) return null;
  const num = polyTrim(numRaw);
  if (num.length === 0) return RF_ZERO;
  if (polyDegree(num) > 18 || polyDegree(den) > 18) return null;

  let n = num;
  let d = den;
  if (polyDegree(n) > 0 && polyDegree(d) > 0) {
    const g = polyGcd(n, d);
    if (polyDegree(g) > 0) {
      n = polyDivMod(n, g).quotient;
      d = polyDivMod(d, g).quotient;
    }
  }
  const dLead = d[d.length - 1];
  n = n.map((c) => qDiv(c, dLead));
  d = d.map((c) => qDiv(c, dLead));

  // Guard coefficient bit size
  for (const c of n) {
    if (c.num.toString().length > 60 || c.den.toString().length > 60) return null;
  }
  for (const c of d) {
    if (c.num.toString().length > 60 || c.den.toString().length > 60) return null;
  }
  return { num: polyTrim(n), den: polyTrim(d) };
}

function rfAdd(a: RatFn, b: RatFn): RatFn | null {
  if (a.num.length === 0) return b;
  if (b.num.length === 0) return a;
  const num = polyAdd(polyMul(a.num, b.den), polyMul(b.num, a.den));
  const den = polyMul(a.den, b.den);
  return rfNorm(num, den);
}

function rfNeg(a: RatFn): RatFn {
  return { num: a.num.map((c) => ({ num: -c.num, den: c.den })), den: a.den };
}

function rfMul(a: RatFn, b: RatFn): RatFn | null {
  if (a.num.length === 0 || b.num.length === 0) return RF_ZERO;
  return rfNorm(polyMul(a.num, b.num), polyMul(a.den, b.den));
}

function rfDiv(a: RatFn, b: RatFn): RatFn | null {
  if (b.num.length === 0) return null;
  if (a.num.length === 0) return RF_ZERO;
  return rfNorm(polyMul(a.num, b.den), polyMul(a.den, b.num));
}

/**
 * Canonicalized term: coeff * sqrt(radPoly), where radPoly is null for pure rational terms,
 * or a primitive integer-coefficient polynomial (with positive leading sign only if normalized safely).
 * IMPORTANT: we preserve the exact sign of radPoly (must be > 0 on the domain)!
 */
export interface RadicalTerm {
  coeff: RatFn;
  radPoly: QPoly | null; // null => 1
  radKey: string; // '1' or primitive poly key
}

export interface RadicalLinearForm {
  /** Common positive-leading denominator polynomial D(x) (rational denominator clearing). */
  denominator: QPoly;
  /** Pure rational numerator polynomial C(x). */
  rationalPart: QPoly;
  /** Radical terms A_i(x) * sqrt(P_i(x)) (at most 2 distinct radicals). */
  radicals: Array<{ coeff: QPoly; radicand: QPoly; key: string }>;
  /** True if all term rational denominators were cleared without changing signs beyond D(x). */
  allRadicandsPositiveRequired: QPoly[];
}

function normalizeRadicand(pRaw: QPoly): { scaleSqrt: RatFn | null; radPoly: QPoly; sqFactor: QPoly } | null {
  const p = polyTrim(pRaw);
  if (p.length === 0) return null;
  if (polyDegree(p) === 0) {
    if (p[0].num <= 0n) return null;
    const sq = qFracSqrtExact(p[0]);
    if (sq) {
      return {
        scaleSqrt: { num: [sq], den: [Q_ONE] },
        radPoly: [Q_ONE],
        sqFactor: [Q_ONE],
      };
    }
    return { scaleSqrt: null, radPoly: p, sqFactor: [Q_ONE] };
  }
  const { scale, sq, sf } = splitSquareFactorPoly(p);
  // Make sf primitive with exact sign preserved!
  const { coeffs: sfInts, scaleDen } = polyToIntegerPrimitive(sf);
  // polyToIntegerPrimitive flips sign if leading coeff < 0; check against original scale!
  const sfOrigLead = sf[sf.length - 1];
  const origLead = qMul(scale, sfOrigLead);
  const signMatch = (origLead.num > 0n) === (sfInts[sfInts.length - 1] > 0n);
  const signedSf: QPoly = sfInts.map((v) => ({ num: signMatch ? v : -v, den: 1n }));
  // Recompute positive scalar ratio k = scale / (signedSf_lead / sf_lead) = (p / (sq^2 * signedSf))
  const exactCheck = polyDivMod(p, polyMul(polyMul(sq, sq), signedSf));
  if (exactCheck.remainder.length !== 0 || polyDegree(exactCheck.quotient) !== 0) {
    // Fallback: keep primitive integer polynomial directly with exact sign
    const origSign = p[p.length - 1].num > 0n;
    const { coeffs: rawInts } = polyToIntegerPrimitive(p);
    const primPoly: QPoly = rawInts.map((v) => ({ num: origSign ? v : -v, den: 1n }));
    const kDiv = polyDivMod(p, primPoly);
    if (kDiv.remainder.length !== 0 || polyDegree(kDiv.quotient) !== 0) return null;
    const k = kDiv.quotient[0];
    if (k.num <= 0n) return null;
    const sK = qFracSqrtExact(k);
    if (sK) return { scaleSqrt: { num: [sK], den: [Q_ONE] }, radPoly: primPoly, sqFactor: [Q_ONE] };
    return { scaleSqrt: null, radPoly: p, sqFactor: [Q_ONE] };
  }
  void scaleDen;
  const kPos = exactCheck.quotient[0];
  if (kPos.num <= 0n) return null;
  const sqK = qFracSqrtExact(kPos);
  if (sqK) {
    return {
      scaleSqrt: { num: [sqK], den: [Q_ONE] },
      radPoly: signedSf,
      sqFactor: sq,
    };
  }
  // Keep kPos absorbed into radicand as primitive integer polynomial with positive kPos
  const absorbed = signedSf.map((c) => qMul(c, kPos));
  return { scaleSqrt: null, radPoly: polyTrim(absorbed), sqFactor: sq };
}

function makeRadKey(p: QPoly | null): string {
  if (!p) return '1';
  if (polyDegree(p) === 0) return `c:${p[0].num}/${p[0].den}`;
  return `p:${p.map((c) => `${c.num}/${c.den}`).join(',')}`;
}

function combineTerms(terms: RadicalTerm[]): RadicalTerm[] | null {
  const map = new Map<string, RadicalTerm>();
  for (const t of terms) {
    if (t.coeff.num.length === 0) continue;
    const prev = map.get(t.radKey);
    if (!prev) {
      map.set(t.radKey, t);
    } else {
      const summed = rfAdd(prev.coeff, t.coeff);
      if (!summed) return null;
      if (summed.num.length === 0) {
        map.delete(t.radKey);
      } else {
        map.set(t.radKey, { coeff: summed, radPoly: prev.radPoly, radKey: prev.radKey });
      }
    }
  }
  const out = Array.from(map.values());
  // Count non-constant/non-1 radicals
  const radCount = out.filter((t) => t.radPoly !== null).length;
  if (radCount > 2) return null;
  return out;
}

/**
 * Only extracts exact radical linear combinations when the expression does NOT contain
 * unresolved abs/trig/exp/log sub-expressions.
 * Note: For `sqrt(P)` where `P` contains a square factor `sq(x)^2`, we ONLY simplify it out
 * when `sq` is constant (degree 0) — non-constant `|sq(x)|` must already be resolved by `resolveAbsOnInterval`.
 */
function astToRadicalTerms(node: ASTNode): RadicalTerm[] | null {
  const rf = astToRationalFunction(node);
  if (rf) {
    const n = rfNorm(rf.num, rf.den);
    if (!n) return null;
    return n.num.length === 0 ? [] : [{ coeff: n, radPoly: null, radKey: '1' }];
  }

  if (node.type === 'unary') {
    if (node.fn === 'neg') {
      const inner = astToRadicalTerms(node.arg);
      if (!inner) return null;
      return inner.map((t) => ({ ...t, coeff: rfNeg(t.coeff) }));
    }
    if (node.fn === 'sqrt') {
      const argRf = astToRationalFunction(node.arg);
      if (!argRf || polyDegree(argRf.den) !== 0) return null;
      const d0 = argRf.den[0];
      const poly = argRf.num.map((c) => qDiv(c, d0));
      const norm = normalizeRadicand(poly);
      if (!norm) return null;
      // Refuse dropping a non-constant |sqFactor(x)| silently!
      if (polyDegree(norm.sqFactor) > 0) return null;
      if (polyDegree(norm.radPoly) === 0 && norm.radPoly[0].num === 1n && norm.radPoly[0].den === 1n && norm.scaleSqrt) {
        return [{ coeff: norm.scaleSqrt, radPoly: null, radKey: '1' }];
      }
      const coeff = norm.scaleSqrt ?? RF_ONE;
      return [{ coeff, radPoly: norm.radPoly, radKey: makeRadKey(norm.radPoly) }];
    }
    return null;
  }

  if (node.type === 'nthroot' && node.n === 2) {
    return astToRadicalTerms({ type: 'unary', fn: 'sqrt', arg: node.arg });
  }

  if (node.type === 'binary') {
    if (node.op === '+') {
      const l = astToRadicalTerms(node.left);
      const r = astToRadicalTerms(node.right);
      if (!l || !r) return null;
      return combineTerms([...l, ...r]);
    }
    if (node.op === '-') {
      const l = astToRadicalTerms(node.left);
      const r = astToRadicalTerms(node.right);
      if (!l || !r) return null;
      return combineTerms([...l, ...r.map((t) => ({ ...t, coeff: rfNeg(t.coeff) }))]);
    }
    if (node.op === '*') {
      const l = astToRadicalTerms(node.left);
      const r = astToRadicalTerms(node.right);
      if (!l || !r) return null;
      const out: RadicalTerm[] = [];
      for (const a of l) {
        for (const b of r) {
          const c = rfMul(a.coeff, b.coeff);
          if (!c) return null;
          if (!a.radPoly && !b.radPoly) {
            out.push({ coeff: c, radPoly: null, radKey: '1' });
          } else if (a.radPoly && !b.radPoly) {
            out.push({ coeff: c, radPoly: a.radPoly, radKey: a.radKey });
          } else if (!a.radPoly && b.radPoly) {
            out.push({ coeff: c, radPoly: b.radPoly, radKey: b.radKey });
          } else if (a.radPoly && b.radPoly) {
            if (a.radKey === b.radKey) {
              // sqrt(P) * sqrt(P) = P (exact for P > 0)
              const cp = rfMul(c, { num: a.radPoly, den: [Q_ONE] });
              if (!cp) return null;
              out.push({ coeff: cp, radPoly: null, radKey: '1' });
            } else {
              const prod = polyMul(a.radPoly, b.radPoly);
              const norm = normalizeRadicand(prod);
              if (!norm || polyDegree(norm.sqFactor) > 0) return null;
              const cf = norm.scaleSqrt ? rfMul(c, norm.scaleSqrt) : c;
              if (!cf) return null;
              if (polyDegree(norm.radPoly) === 0 && norm.radPoly[0].num === 1n && norm.radPoly[0].den === 1n) {
                out.push({ coeff: cf, radPoly: null, radKey: '1' });
              } else {
                out.push({ coeff: cf, radPoly: norm.radPoly, radKey: makeRadKey(norm.radPoly) });
              }
            }
          }
        }
      }
      return combineTerms(out);
    }
    if (node.op === '/') {
      const l = astToRadicalTerms(node.left);
      const r = astToRadicalTerms(node.right);
      if (!l || !r || r.length !== 1) return null;
      const denom = r[0];
      if (denom.coeff.num.length === 0) return null;
      if (!denom.radPoly) {
        const out: RadicalTerm[] = [];
        for (const a of l) {
          const c = rfDiv(a.coeff, denom.coeff);
          if (!c) return null;
          out.push({ coeff: c, radPoly: a.radPoly, radKey: a.radKey });
        }
        return combineTerms(out);
      } else {
        // Divide by denom.coeff * sqrt(P): multiply by sqrt(P) / (denom.coeff * P)
        const dP = denom.radPoly;
        const dKey = denom.radKey;
        const scaleRf = rfMul(denom.coeff, { num: dP, den: [Q_ONE] });
        if (!scaleRf) return null;
        const out: RadicalTerm[] = [];
        for (const a of l) {
          const c0 = rfDiv(a.coeff, scaleRf);
          if (!c0) return null;
          if (!a.radPoly) {
            out.push({ coeff: c0, radPoly: dP, radKey: dKey });
          } else if (a.radKey === dKey) {
            const cp = rfMul(c0, { num: dP, den: [Q_ONE] });
            if (!cp) return null;
            out.push({ coeff: cp, radPoly: null, radKey: '1' });
          } else {
            const prod = polyMul(a.radPoly, dP);
            const norm = normalizeRadicand(prod);
            if (!norm || polyDegree(norm.sqFactor) > 0) return null;
            const cf = norm.scaleSqrt ? rfMul(c0, norm.scaleSqrt) : c0;
            if (!cf) return null;
            out.push({ coeff: cf, radPoly: norm.radPoly, radKey: makeRadKey(norm.radPoly) });
          }
        }
        return combineTerms(out);
      }
    }
    if (node.op === '^') {
      const ratExp = getRationalExponentPair(node.right);
      if (!ratExp || ratExp.q !== 2 || Math.abs(ratExp.p) > 5) return null;
      const baseRf = astToRationalFunction(node.left);
      if (!baseRf || polyDegree(baseRf.den) !== 0) return null;
      const d0 = baseRf.den[0];
      const poly = baseRf.num.map((c) => qDiv(c, d0));
      const norm = normalizeRadicand(poly);
      if (!norm || polyDegree(norm.sqFactor) > 0) return null;
      const absP = Math.abs(ratExp.p);
      const kInt = (absP - 1) / 2;
      const intPow = kInt === 0 ? [Q_ONE] : polyPow(poly, kInt);
      if (ratExp.p > 0) {
        const coeff = rfMul(norm.scaleSqrt ?? RF_ONE, { num: intPow, den: [Q_ONE] });
        if (!coeff) return null;
        return [{ coeff, radPoly: norm.radPoly, radKey: makeRadKey(norm.radPoly) }];
      } else {
        const denPow = polyMul(intPow, poly);
        const coeff = rfDiv(norm.scaleSqrt ?? RF_ONE, { num: denPow, den: [Q_ONE] });
        if (!coeff) return null;
        return [{ coeff, radPoly: norm.radPoly, radKey: makeRadKey(norm.radPoly) }];
      }
    }
  }

  return null;
}

function polyLcm(aRaw: QPoly, bRaw: QPoly): QPoly {
  const a = polyTrim(aRaw);
  const b = polyTrim(bRaw);
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  if (polyDegree(a) === 0) return polyMakeMonic(b);
  if (polyDegree(b) === 0) return polyMakeMonic(a);
  const g = polyGcd(a, b);
  const q = polyDivMod(b, g).quotient;
  return polyMakeMonic(polyMul(a, q));
}

/**
 * Step A: Common-denominator algebraic form N(x)/D(x) with up to 2 square-root radicals:
 *   expr(x) = ( C(x) + A_0(x)*sqrt(P_0(x)) + A_1(x)*sqrt(P_1(x)) ) / D(x)
 */
export function extractRadicalLinearForm(node: ASTNode): RadicalLinearForm | null {
  const terms = astToRadicalTerms(node);
  if (!terms || terms.length === 0) return null;
  const radTerms = terms.filter((t) => t.radPoly !== null);
  if (radTerms.length === 0) return null; // Pure rational already handled by Sturm!

  let commonDen: QPoly = [Q_ONE];
  for (const t of terms) {
    commonDen = polyLcm(commonDen, t.coeff.den);
    if (polyDegree(commonDen) > 14) return null;
  }

  // Convert commonDen to integer-primitive polynomial with positive leading coeff
  const { coeffs: denInts } = polyToIntegerPrimitive(commonDen);
  const D: QPoly = denInts.map((v) => ({ num: v, den: 1n }));

  let rationalPart: QPoly = [];
  const radicals: Array<{ coeff: QPoly; radicand: QPoly; key: string }> = [];
  const reqPos: QPoly[] = [];

  for (const t of terms) {
    const dm = polyDivMod(D, t.coeff.den);
    if (dm.remainder.length !== 0) return null;
    const cPoly = polyMul(t.coeff.num, dm.quotient);
    if (!t.radPoly) {
      rationalPart = polyAdd(rationalPart, cPoly);
    } else {
      radicals.push({ coeff: polyTrim(cPoly), radicand: polyTrim(t.radPoly), key: t.radKey });
      if (polyDegree(t.radPoly) > 0) reqPos.push(polyTrim(t.radPoly));
    }
  }

  // Guard coefficient growth
  if (polyDegree(rationalPart) > 16 || radicals.some((r) => polyDegree(r.coeff) > 16)) return null;

  return {
    denominator: D,
    rationalPart: polyTrim(rationalPart),
    radicals,
    allRadicandsPositiveRequired: reqPos,
  };
}

/**
 * Computes the polynomial eliminant Δ(x) such that every zero of N(x) (where radicals are defined)
 * is a zero of Δ(x).
 * - 1 radical:  A*sqrt(P) + C         => Δ = A²*P - C²
 * - 2 radicals: A*sqrt(P) + B*sqrt(Q) => Δ = A²*P - B²*Q
 * - 2 rad + C:  A*sqrt(P) + B*sqrt(Q) + C => Δ = (C² - A²P - B²Q)² - 4*A²*B²*P*Q
 */
export function buildRadicalEliminantPoly(form: RadicalLinearForm): {
  delta: QPoly;
  kind: 'one_rad' | 'two_rad' | 'two_rad_plus_c';
} | null {
  const C = form.rationalPart;
  const r = form.radicals;
  let delta: QPoly | null = null;
  let kind: 'one_rad' | 'two_rad' | 'two_rad_plus_c' = 'one_rad';

  if (r.length === 1) {
    const A = r[0].coeff;
    const P = r[0].radicand;
    delta = polySub(polyMul(polyMul(A, A), P), polyMul(C, C));
    kind = 'one_rad';
  } else if (r.length === 2 && C.length === 0) {
    const A = r[0].coeff;
    const P = r[0].radicand;
    const B = r[1].coeff;
    const Q = r[1].radicand;
    delta = polySub(polyMul(polyMul(A, A), P), polyMul(polyMul(B, B), Q));
    kind = 'two_rad';
  } else if (r.length === 2 && C.length > 0) {
    const A = r[0].coeff;
    const P = r[0].radicand;
    const B = r[1].coeff;
    const Q = r[1].radicand;
    const a2p = polyMul(polyMul(A, A), P);
    const b2q = polyMul(polyMul(B, B), Q);
    const c2 = polyMul(C, C);
    const lhs = polySub(c2, polyAdd(a2p, b2q));
    const four: QPoly = [{ num: 4n, den: 1n }];
    delta = polySub(polyMul(lhs, lhs), polyMul(polyMul(four, a2p), b2q));
    kind = 'two_rad_plus_c';
  } else {
    return null;
  }

  delta = polyTrim(delta);
  if (delta.length === 0 || polyDegree(delta) > 24) return null;
  for (const c of delta) {
    if (c.num.toString().length > 90 || c.den.toString().length > 90) return null;
  }
  return { delta, kind };
}

function evalQPolyDecimal(p: QPoly, x: Decimal, Cls: typeof Decimal): Decimal {
  let acc = new Cls(0);
  for (let i = p.length - 1; i >= 0; i--) {
    const c = new Cls(p[i].num.toString()).div(new Cls(p[i].den.toString()));
    acc = acc.mul(x).add(c);
  }
  return acc;
}

/**
 * Evaluates a RadicalLinearForm's numerator N(x) at x with verified interval arithmetic.
 */
function evalFormNumeratorSignAtPoint(
  form: RadicalLinearForm,
  x: Decimal,
  Cls: typeof Decimal
): '+' | '-' | null {
  const radSumNode: ASTNode[] = [];
  if (form.rationalPart.length > 0) radSumNode.push(polyToAst(form.rationalPart));
  for (const r of form.radicals) {
    radSumNode.push({
      type: 'binary',
      op: '*',
      left: polyToAst(r.coeff),
      right: { type: 'unary', fn: 'sqrt', arg: polyToAst(r.radicand) },
    });
  }
  if (radSumNode.length === 0) return null;
  const numAst = radSumNode.reduce((acc, cur) => ({ type: 'binary', op: '+', left: acc, right: cur }));

  const halfW = Cls.pow(10, -Math.max(12, Math.min(20, Cls.precision - 10)));
  const iv = evalAstInterval(numAst, x.sub(halfW), x.add(halfW), Cls);
  if (iv.defined && !iv.possiblyUndefined) {
    if (iv.lo.gt(0)) return '+';
    if (iv.hi.lt(0)) return '-';
  }
  // Fallback with tighter ball if needed
  const tiny = Cls.pow(10, -Math.max(18, Cls.precision - 6));
  const iv2 = evalAstInterval(numAst, x.sub(tiny), x.add(tiny), Cls);
  if (iv2.defined && !iv2.possiblyUndefined) {
    if (iv2.lo.gt(0)) return '+';
    if (iv2.hi.lt(0)) return '-';
  }
  return null;
}

function pickInteriorSamplePoint(
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal
): Decimal {
  if (isLeftInf && isRightInf) return new Cls(0);
  if (isLeftInf) return hiDec.sub(1);
  if (isRightInf) return loDec.add(1);
  return loDec.add(hiDec).div(2);
}

/**
 * Step A + Step B + Step C:
 * Rigorously certifies the uniform sign of an algebraic radical expression on ANY interval
 * (bounded or unbounded) using common denominator + conditional conjugate/eliminant Δ(x) + Sturm!
 */
export function certifyRadicalSignOnInterval(
  workAst: ASTNode,
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal,
  locale: VTFsLocale = 'vi'
): { sign: '+' | '-' | '0' | 'undefined' | 'uncertain'; certified: boolean; note: string } | null {
  const isEn = locale === 'en';
  const form = extractRadicalLinearForm(workAst);
  if (!form) return null;

  // 1. Certify denominator D(x) has strict uniform sign on (lo, hi)
  const dCert = certifyRationalSignOnInterval(
    form.denominator,
    [Q_ONE],
    loDec,
    hiDec,
    isLeftInf,
    isRightInf,
    Cls,
    locale
  );
  if (!dCert.certified || (dCert.sign !== '+' && dCert.sign !== '-')) {
    return null;
  }
  const denSign = dCert.sign === '+' ? 1 : -1;

  // 2. Certify every polynomial radicand P_i(x) > 0 strictly on (lo, hi)
  for (const radP of form.allRadicandsPositiveRequired) {
    const pCert = certifyRationalSignOnInterval(radP, [Q_ONE], loDec, hiDec, isLeftInf, isRightInf, Cls, locale);
    if (!pCert.certified || pCert.sign !== '+') return null;
  }

  // 3. Fast path: all nonzero terms already have identical strict sign on (lo, hi)!
  let allTermPos = true;
  let allTermNeg = true;
  let anyTermNonZero = false;
  if (form.rationalPart.length > 0) {
    anyTermNonZero = true;
    const cCert = certifyRationalSignOnInterval(
      form.rationalPart,
      [Q_ONE],
      loDec,
      hiDec,
      isLeftInf,
      isRightInf,
      Cls,
      locale
    );
    if (cCert.certified && cCert.sign === '+') allTermNeg = false;
    else if (cCert.certified && cCert.sign === '-') allTermPos = false;
    else {
      allTermPos = false;
      allTermNeg = false;
    }
  }
  for (const r of form.radicals) {
    if (r.coeff.length === 0) continue;
    anyTermNonZero = true;
    const aCert = certifyRationalSignOnInterval(r.coeff, [Q_ONE], loDec, hiDec, isLeftInf, isRightInf, Cls, locale);
    if (aCert.certified && aCert.sign === '+') allTermNeg = false;
    else if (aCert.certified && aCert.sign === '-') allTermPos = false;
    else {
      allTermPos = false;
      allTermNeg = false;
    }
  }
  if (!anyTermNonZero) {
    return {
      sign: '0',
      certified: true,
      note: isEn ? 'Certified identically 0 via radical common denominator' : 'Chứng nhận bằng 0 đồng nhất qua quy đồng căn thức',
    };
  }
  if (allTermPos || allTermNeg) {
    const numSign = allTermPos ? 1 : -1;
    const finalSign: '+' | '-' = numSign * denSign > 0 ? '+' : '-';
    return {
      sign: finalSign,
      certified: true,
      note: isEn
        ? `Certified ${finalSign} via common denominator N(x)/D(x) & Sturm (same-sign terms)`
        : `Chứng nhận ${finalSign} bằng quy đồng N(x)/D(x) & Sturm (các số hạng cùng dấu)`,
    };
  }

  // 4. Conditional conjugate / polynomial eliminant Δ(x) + Sturm certification!
  const elim = buildRadicalEliminantPoly(form);
  if (!elim) return null;

  const deltaCert = certifyRationalSignOnInterval(
    elim.delta,
    [Q_ONE],
    loDec,
    hiDec,
    isLeftInf,
    isRightInf,
    Cls,
    locale
  );

  if (deltaCert.certified && (deltaCert.sign === '+' || deltaCert.sign === '-')) {
    // Theorem (IVT): Δ(x) has ZERO real roots on (lo, hi) AND N(x) is continuous on (lo, hi)
    // => N(x) has ZERO real roots and strict uniform sign on ALL of (lo, hi)!
    const sampleX = pickInteriorSamplePoint(loDec, hiDec, isLeftInf, isRightInf, Cls);
    const numSignStr = evalFormNumeratorSignAtPoint(form, sampleX, Cls);
    if (numSignStr) {
      const numSign = numSignStr === '+' ? 1 : -1;
      const finalSign: '+' | '-' = numSign * denSign > 0 ? '+' : '-';
      return {
        sign: finalSign,
        certified: true,
        note: isEn
          ? `Certified ${finalSign} via radical common denominator, conjugate eliminant Δ(x), & Sturm`
          : `Chứng nhận ${finalSign} bằng quy đồng căn thức, nhân liên hợp Δ(x) & chuỗi Sturm`,
      };
    }
  }

  // 5. Spurious-conjugate-root elimination!
  // Example: sqrt(|x^2 - 4|) + ln(x + 3) on (-2, 0.543235...):
  // Δ(x) has a spurious root at x ≈ -0.84036 where A√P - C = 0 while A < 0, C < 0 (so N = A√P + C < 0).
  // Theorem (IVT): Every real root of N(x) must be a root of Δ(x). If EVERY strictly interior root
  // of Δ(x) in (lo, hi) is strictly proven NOT a root of N(x), then N(x) is root-free on (lo, hi)!
  const loNumBound = isLeftInf ? -Infinity : loDec.toNumber();
  const hiNumBound = isRightInf ? Infinity : hiDec.toNumber();
  const elimPrec: PrecisionLevel = Math.max(25, Math.min(50, Cls.precision - 24)) as PrecisionLevel;
  const deltaSol = solvePolynomialRoots(elim.delta, loNumBound, hiNumBound, elimPrec, locale);
  if (deltaSol.allIsolated) {
    const endpointTol = Cls.pow(10, -Math.max(16, Math.min(22, elimPrec - 3)));
    const branchStrictTol = Cls.pow(10, -Math.max(12, Math.min(18, elimPrec - 7)));

    const interiorSpurious: Decimal[] = [];
    let allInteriorSpurious = true;

    for (const r of deltaSol.roots) {
      // Skip roots lying outside or indistinguishable from an open interval endpoint
      if (!isLeftInf && r.xDec.sub(loDec).lte(endpointTol)) continue;
      if (!isRightInf && hiDec.sub(r.xDec).lte(endpointTol)) continue;

      let isStrictlySpurious = false;
      if (elim.kind === 'one_rad') {
        const aVal = evalQPolyDecimal(form.radicals[0].coeff, r.xDec, Cls);
        const cVal = evalQPolyDecimal(form.rationalPart, r.xDec, Cls);
        // Same strict sign => A*sqrt(P) + C cannot be zero!
        isStrictlySpurious = aVal.mul(cVal).gt(branchStrictTol);
      } else if (elim.kind === 'two_rad') {
        const aVal = evalQPolyDecimal(form.radicals[0].coeff, r.xDec, Cls);
        const bVal = evalQPolyDecimal(form.radicals[1].coeff, r.xDec, Cls);
        isStrictlySpurious = aVal.mul(bVal).gt(branchStrictTol);
      } else {
        isStrictlySpurious = evalFormNumeratorSignAtPoint(form, r.xDec, Cls) !== null;
      }

      if (!isStrictlySpurious) {
        allInteriorSpurious = false;
        break;
      }
      interiorSpurious.push(r.xDec);
    }

    if (allInteriorSpurious) {
      // Verify uniform strict sign in every sub-gap separated by the proven-spurious roots
      const samples: Decimal[] = [];
      if (interiorSpurious.length === 0) {
        samples.push(pickInteriorSamplePoint(loDec, hiDec, isLeftInf, isRightInf, Cls));
      } else {
        samples.push(
          isLeftInf ? interiorSpurious[0].sub(1) : loDec.add(interiorSpurious[0]).div(2)
        );
        for (let i = 0; i < interiorSpurious.length - 1; i++) {
          samples.push(interiorSpurious[i].add(interiorSpurious[i + 1]).div(2));
        }
        const lastS = interiorSpurious[interiorSpurious.length - 1];
        samples.push(isRightInf ? lastS.add(1) : lastS.add(hiDec).div(2));
      }

      let commonSign: '+' | '-' | null = null;
      let consistent = true;
      for (const sx of samples) {
        const s = evalFormNumeratorSignAtPoint(form, sx, Cls);
        if (!s) {
          consistent = false;
          break;
        }
        if (commonSign === null) commonSign = s;
        else if (commonSign !== s) {
          consistent = false;
          break;
        }
      }

      if (consistent && commonSign) {
        const numSign = commonSign === '+' ? 1 : -1;
        const finalSign: '+' | '-' = numSign * denSign > 0 ? '+' : '-';
        return {
          sign: finalSign,
          certified: true,
          note: isEn
            ? `Certified ${finalSign} via radical eliminant Δ(x) + Sturm (${interiorSpurious.length} spurious conjugate root(s) excluded)`
            : `Chứng nhận ${finalSign} bằng nhân liên hợp Δ(x) & Sturm (đã loại ${interiorSpurious.length} nghiệm ngoại lai)`,
        };
      }
    }
  }

  return null;
}

/**
 * Finds exact roots of radical derivative equations f'(x) = 0 on (effRangeLo, effRangeHi)
 * by building the polynomial eliminant Δ(x), solving Δ(x) = 0 via exact Sturm+Brent/Newton,
 * and filtering out spurious roots introduced by squaring!
 */
export function solveRadicalEliminantRoots(
  derivAst: ASTNode,
  effRangeLo: number,
  effRangeHi: number,
  precision: PrecisionLevel,
  Cls: typeof Decimal,
  locale: VTFsLocale = 'vi'
): { roots: IsolatedRoot[]; handled: boolean } {
  const form = extractRadicalLinearForm(derivAst);
  if (!form) return { roots: [], handled: false };
  const elim = buildRadicalEliminantPoly(form);
  if (!elim) return { roots: [], handled: false };

  const sol = solvePolynomialRoots(elim.delta, effRangeLo, effRangeHi, precision, locale);
  if (!sol.allIsolated) return { roots: [], handled: false };

  const verified: IsolatedRoot[] = [];
  const zeroTol = Cls.pow(10, -Math.max(12, Math.min(20, precision - 6)));
  const radMinTol = Cls.pow(10, -Math.max(18, precision - 4));

  for (const r of sol.roots) {
    // 1. All radicands must be strictly positive at r (P(r) = 0 is non-differentiable, handled in Step 7)
    let allRadPos = true;
    for (const radP of form.allRadicandsPositiveRequired) {
      const pv = evalQPolyDecimal(radP, r.xDec, Cls);
      if (pv.lte(radMinTol)) {
        allRadPos = false;
        break;
      }
    }
    if (!allRadPos) continue;

    // 2. Denominator must not vanish at r
    const dv = evalQPolyDecimal(form.denominator, r.xDec, Cls);
    if (dv.abs().lte(radMinTol)) continue;

    // 3. Exact branch check to eliminate spurious roots from squaring!
    let isGenuine = false;
    if (elim.kind === 'one_rad') {
      const aVal = evalQPolyDecimal(form.radicals[0].coeff, r.xDec, Cls);
      const cVal = evalQPolyDecimal(form.rationalPart, r.xDec, Cls);
      // Genuine root of A*sqrt(P) + C = 0 iff A*C <= 0 (or both ~ 0)
      isGenuine = aVal.mul(cVal).lte(zeroTol) || (aVal.abs().lte(zeroTol) && cVal.abs().lte(zeroTol));
    } else if (elim.kind === 'two_rad') {
      const aVal = evalQPolyDecimal(form.radicals[0].coeff, r.xDec, Cls);
      const bVal = evalQPolyDecimal(form.radicals[1].coeff, r.xDec, Cls);
      // Genuine root of A*sqrt(P) + B*sqrt(Q) = 0 iff A*B <= 0
      isGenuine = aVal.mul(bVal).lte(zeroTol) || (aVal.abs().lte(zeroTol) && bVal.abs().lte(zeroTol));
    } else {
      // two_rad_plus_c: verify residual directly at high precision
      let res = evalQPolyDecimal(form.rationalPart, r.xDec, Cls);
      let scale = res.abs();
      for (const rad of form.radicals) {
        const av = evalQPolyDecimal(rad.coeff, r.xDec, Cls);
        const pv = evalQPolyDecimal(rad.radicand, r.xDec, Cls);
        if (pv.lte(0)) {
          allRadPos = false;
          break;
        }
        const term = av.mul(pv.sqrt());
        res = res.add(term);
        scale = scale.add(term.abs());
      }
      if (allRadPos) {
        isGenuine = res.abs().lte(Decimal.max(zeroTol, scale.mul(Cls.pow(10, -14))));
      }
    }

    if (isGenuine) {
      verified.push({
        ...r,
        method:
          locale === 'en'
            ? `${r.method} (radical eliminant Δ(x))`
            : `${r.method} (khử căn Δ(x))`,
      });
    }
  }

  return { roots: verified, handled: true };
}

/**
 * Exact algebraic limit at ±∞ for radical linear combinations and radical-over-polynomial forms
 * by dividing numerator and denominator by highest power of |x| and rationalizing equal leading terms!
 */
export function computeIrrationalLimitAtInfinity(
  ast: ASTNode,
  side: 'neg' | 'pos',
  displayPrecision: PrecisionLevel
): LimitResult | null {
  const Cls = getDecimalClass(displayPrecision);
  const sgnX = side === 'pos' ? 1 : -1;

  const makeInfLimit = (isPos: boolean): LimitResult => ({
    kind: isPos ? 'pos_inf' : 'neg_inf',
    numeric: isPos ? Infinity : -Infinity,
    displayRaw: isPos ? '+inf' : '-inf',
    displayUnicode: isPos ? '+∞' : '−∞',
    displayLatex: isPos ? '+\\infty' : '-\\infty',
    confidence: 'EXACT',
  });

  const form = extractRadicalLinearForm(ast);
  if (!form) return null;

  // Verify all radicands are strictly positive near ±∞
  for (const radP of form.allRadicandsPositiveRequired) {
    const d = polyDegree(radP);
    if (d < 0) return null;
    const lead = radP[d];
    const leadPos = lead.num > 0n;
    const xPowPos = side === 'pos' || d % 2 === 0;
    if (leadPos !== xPowPos) {
      return {
        kind: 'dne',
        displayRaw: 'DNE',
        displayUnicode: '∄',
        displayLatex: '\\nexists',
        confidence: 'EXACT',
      };
    }
  }

  // Extract asymptotic leading term c * |x|^alpha2 (where alpha2 = 2 * exponent is integer!)
  interface LeadTerm {
    pow2: number; // 2 * degree in |x|
    coeff: Decimal; // sign already accounts for x -> -∞ when side === 'neg'
    exactRatio?: QFrac;
    exactIsSqrt?: boolean;
  }

  const getTermLead = (coeffPoly: QPoly, radPoly: QPoly | null): LeadTerm | null => {
    const cDeg = polyDegree(coeffPoly);
    if (cDeg < 0) return null;
    const cLead = coeffPoly[cDeg];
    let cDec = new Cls(cLead.num.toString()).div(new Cls(cLead.den.toString()));
    if (side === 'neg' && cDeg % 2 === 1) cDec = cDec.neg();
    if (!radPoly) {
      return { pow2: cDeg * 2, coeff: cDec, exactRatio: side === 'neg' && cDeg % 2 === 1 ? { num: -cLead.num, den: cLead.den } : cLead };
    }
    const rDeg = polyDegree(radPoly);
    if (rDeg < 0) return null;
    const rLead = radPoly[rDeg];
    let rLeadAbs = new Cls(rLead.num.toString()).div(new Cls(rLead.den.toString())).abs();
    cDec = cDec.mul(rLeadAbs.sqrt());
    return { pow2: cDeg * 2 + rDeg, coeff: cDec };
  };

  const numTerms: LeadTerm[] = [];
  const rLead = getTermLead(form.rationalPart, null);
  if (rLead) numTerms.push(rLead);
  for (const r of form.radicals) {
    const tLead = getTermLead(r.coeff, r.radicand);
    if (tLead) numTerms.push(tLead);
  }
  if (numTerms.length === 0) {
    return {
      kind: 'finite',
      numeric: 0,
      decimalStr: '0',
      exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
      displayRaw: '0',
      displayUnicode: '0',
      displayLatex: '0',
      confidence: 'EXACT',
    };
  }

  const maxPow2 = Math.max(...numTerms.map((t) => t.pow2));
  let sumLead = new Cls(0);
  for (const t of numTerms) {
    if (t.pow2 === maxPow2) sumLead = sumLead.add(t.coeff);
  }

  const denDeg = polyDegree(form.denominator);
  const denLeadFrac = form.denominator[denDeg];
  let denLeadDec = new Cls(denLeadFrac.num.toString()).div(new Cls(denLeadFrac.den.toString()));
  if (side === 'neg' && denDeg % 2 === 1) denLeadDec = denLeadDec.neg();
  const denPow2 = denDeg * 2;

  // Non-cancelling leading term!
  if (sumLead.abs().gt(Cls.pow(10, -25))) {
    const ratio = sumLead.div(denLeadDec);
    if (maxPow2 > denPow2) {
      return makeInfLimit(ratio.gt(0));
    }
    if (maxPow2 < denPow2) {
      return {
        kind: 'finite',
        numeric: 0,
        decimalStr: '0',
        exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
        displayRaw: '0',
        displayUnicode: '0',
        displayLatex: '0',
        confidence: 'EXACT',
      };
    }
    // Equal degree: finite limit! Check if exact integer/simple rational
    const k = ratio.round();
    if (ratio.sub(k).abs().lte(Cls.pow(10, -24))) {
      const ex = formatExactRational(BigInt(k.toFixed(0)), 1n);
      return {
        kind: 'finite',
        numeric: k.toNumber(),
        decimalStr: ex.raw,
        exact: ex,
        displayRaw: ex.raw,
        displayUnicode: ex.unicode,
        displayLatex: ex.latex,
        confidence: 'EXACT',
      };
    }
    const str = ratio.toSignificantDigits(Math.min(displayPrecision, 12)).toString();
    return {
      kind: 'finite',
      numeric: ratio.toNumber(),
      decimalStr: ratio.toSignificantDigits(displayPrecision).toString(),
      displayRaw: str,
      displayUnicode: str.replace(/-/g, '−'),
      displayLatex: str,
      confidence: 'CERTIFIED',
    };
  }

  // Leading term cancellation! Conjugate multiplication for 1 radical (A*sqrt(P) + C) or 2 radicals (A*sqrt(P) + B*sqrt(Q))
  // Example: sqrt(x^4 + x + 1) - x^2 = (x + 1) / (sqrt(x^4 + x + 1) + x^2) -> 0
  if (form.radicals.length === 1 && form.rationalPart.length > 0) {
    const A = form.radicals[0].coeff;
    const P = form.radicals[0].radicand;
    const C = form.rationalPart;
    const delta = polyTrim(polySub(polyMul(polyMul(A, A), P), polyMul(C, C)));
    const deltaDeg = polyDegree(delta);
    // Conjugate denominator has degree maxPow2/2 + denDeg (same-sign sum of leading terms!)
    // Since leading terms of A*sqrt(P) and C cancelled, A*sqrt(P) - C has leading coeff 2 * lead(A*sqrt(P))
    const aLead = getTermLead(A, P);
    if (aLead) {
      const conjLead = aLead.coeff.mul(2).mul(denLeadDec);
      const conjPow2 = aLead.pow2 + denPow2;
      const dPow2 = deltaDeg * 2;
      if (delta.length === 0) {
        return {
          kind: 'finite',
          numeric: 0,
          decimalStr: '0',
          exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
          displayRaw: '0',
          displayUnicode: '0',
          displayLatex: '0',
          confidence: 'EXACT',
        };
      }
      const dLeadFrac = delta[deltaDeg];
      let dLeadDec = new Cls(dLeadFrac.num.toString()).div(new Cls(dLeadFrac.den.toString()));
      if (side === 'neg' && deltaDeg % 2 === 1) dLeadDec = dLeadDec.neg();
      if (dPow2 < conjPow2) {
        return {
          kind: 'finite',
          numeric: 0,
          decimalStr: '0',
          exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
          displayRaw: '0',
          displayUnicode: '0',
          displayLatex: '0',
          confidence: 'EXACT',
        };
      }
      if (dPow2 > conjPow2) {
        return makeInfLimit(dLeadDec.div(conjLead).gt(0));
      }
      const limVal = dLeadDec.div(conjLead);
      const k = limVal.round();
      if (limVal.sub(k).abs().lte(Cls.pow(10, -24))) {
        const ex = formatExactRational(BigInt(k.toFixed(0)), 1n);
        return {
          kind: 'finite',
          numeric: k.toNumber(),
          decimalStr: ex.raw,
          exact: ex,
          displayRaw: ex.raw,
          displayUnicode: ex.unicode,
          displayLatex: ex.latex,
          confidence: 'EXACT',
        };
      }
      // Try exact rational for integer/half-integer limits like sqrt(x^2 + 3x) - x -> 3/2
      for (const denTry of [2n, 3n, 4n, 6n, 8n, 12n]) {
        const scaled = limVal.mul(Number(denTry));
        const numTry = scaled.round();
        if (scaled.sub(numTry).abs().lte(Cls.pow(10, -22))) {
          const ex = formatExactRational(BigInt(numTry.toFixed(0)), denTry);
          return {
            kind: 'finite',
            numeric: limVal.toNumber(),
            decimalStr: limVal.toSignificantDigits(displayPrecision).toString(),
            exact: ex,
            displayRaw: ex.raw,
            displayUnicode: ex.unicode,
            displayLatex: ex.latex,
            confidence: 'EXACT',
          };
        }
      }
      const str = limVal.toSignificantDigits(Math.min(displayPrecision, 12)).toString();
      return {
        kind: 'finite',
        numeric: limVal.toNumber(),
        decimalStr: limVal.toSignificantDigits(displayPrecision).toString(),
        displayRaw: str,
        displayUnicode: str.replace(/-/g, '−'),
        displayLatex: str,
        confidence: 'CERTIFIED',
      };
    }
  }

  // Leading term cancellation for 2 radicals: A*sqrt(P) + B*sqrt(Q)
  // e.g. sqrt(x^2 + 3x) - sqrt(x^2 - x) -> 4x / (sqrt(...) + sqrt(...)) -> 2
  if (form.radicals.length === 2 && form.rationalPart.length === 0) {
    const A = form.radicals[0].coeff;
    const P = form.radicals[0].radicand;
    const B = form.radicals[1].coeff;
    const Q = form.radicals[1].radicand;
    const aLead = getTermLead(A, P);
    if (aLead) {
      const delta = polyTrim(polySub(polyMul(polyMul(A, A), P), polyMul(polyMul(B, B), Q)));
      if (delta.length === 0) {
        return {
          kind: 'finite',
          numeric: 0,
          decimalStr: '0',
          exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
          displayRaw: '0',
          displayUnicode: '0',
          displayLatex: '0',
          confidence: 'EXACT',
        };
      }
      const deltaDeg = polyDegree(delta);
      const conjLead = aLead.coeff.mul(2).mul(denLeadDec);
      const conjPow2 = aLead.pow2 + denPow2;
      const dPow2 = deltaDeg * 2;
      const dLeadFrac = delta[deltaDeg];
      let dLeadDec = new Cls(dLeadFrac.num.toString()).div(new Cls(dLeadFrac.den.toString()));
      if (side === 'neg' && deltaDeg % 2 === 1) dLeadDec = dLeadDec.neg();
      if (dPow2 < conjPow2) {
        return {
          kind: 'finite',
          numeric: 0,
          decimalStr: '0',
          exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
          displayRaw: '0',
          displayUnicode: '0',
          displayLatex: '0',
          confidence: 'EXACT',
        };
      }
      if (dPow2 > conjPow2) {
        return makeInfLimit(dLeadDec.div(conjLead).gt(0));
      }
      const limVal = dLeadDec.div(conjLead);
      const k = limVal.round();
      if (limVal.sub(k).abs().lte(Cls.pow(10, -24))) {
        const ex = formatExactRational(BigInt(k.toFixed(0)), 1n);
        return {
          kind: 'finite',
          numeric: k.toNumber(),
          decimalStr: ex.raw,
          exact: ex,
          displayRaw: ex.raw,
          displayUnicode: ex.unicode,
          displayLatex: ex.latex,
          confidence: 'EXACT',
        };
      }
      const str = limVal.toSignificantDigits(Math.min(displayPrecision, 12)).toString();
      return {
        kind: 'finite',
        numeric: limVal.toNumber(),
        decimalStr: limVal.toSignificantDigits(displayPrecision).toString(),
        displayRaw: str,
        displayUnicode: str.replace(/-/g, '−'),
        displayLatex: str,
        confidence: 'CERTIFIED',
      };
    }
  }

  void sgnX;
  return null;
}

/**
 * Non-mutating diagnostic probe around an interval that remains `uncertain`.
 * Never promotes an unproven sign to `EXACT` — only provides honest diagnostic telemetry
 * about observed numerical sign consistency or sign flips inside the interval.
 */
export function probeUncertainIntervalDiagnostics(
  derivAst: ASTNode,
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal,
  locale: VTFsLocale = 'vi'
): string | null {
  const isEn = locale === 'en';
  const samples: Decimal[] = [];
  if (isLeftInf && isRightInf) {
    for (const v of [-100, -10, -2, -0.5, 0, 0.5, 2, 10, 100]) samples.push(new Cls(v));
  } else if (isLeftInf) {
    for (const off of [0.01, 0.1, 1, 5, 20, 100]) samples.push(hiDec.sub(off));
  } else if (isRightInf) {
    for (const off of [0.01, 0.1, 1, 5, 20, 100]) samples.push(loDec.add(off));
  } else {
    const w = hiDec.sub(loDec);
    if (w.lte(0)) return null;
    for (let i = 1; i <= 9; i++) {
      samples.push(loDec.add(w.mul(i).div(10)));
    }
  }

  let sawPos = false;
  let sawNeg = false;
  for (const x of samples) {
    const r = evalAstDecimal(derivAst, x, Cls);
    if (!r.ok || !r.value) continue;
    if (r.value.gt(0)) sawPos = true;
    else if (r.value.lt(0)) sawNeg = true;
  }

  if (sawPos && sawNeg) {
    return isEn
      ? 'Diagnostic probe observed both + and − values (possible missed root).'
      : 'Rà soát xấp xỉ ghi nhận cả giá trị + và − (có thể còn nghiệm chưa cô lập).';
  }
  if (sawPos) {
    return isEn
      ? 'Diagnostic probe only observed + values (not formally proven).'
      : 'Rà soát xấp xỉ chỉ thấy dấu + (chưa chứng minh hình thức).';
  }
  if (sawNeg) {
    return isEn
      ? 'Diagnostic probe only observed − values (not formally proven).'
      : 'Rà soát xấp xỉ chỉ thấy dấu − (chưa chứng minh hình thức).';
  }
  return null;
}
