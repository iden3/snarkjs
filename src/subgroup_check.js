/*
    Copyright 2018 0KIMS association.

    This file is part of snarkJS.

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

import { Scalar } from "ffjavascript";

/*
    Tests that points of BLS12-381 belong to the subgroup of order r of their group.

    The points must already be known to be points of the curve with canonical coordinates, or the
    point at infinity (see assertValidPoints).

    The generic test is r*P == 0, which costs a multiplication by a scalar of the size of r per
    point. It is as expensive as applying a contribution to the point.

    Here the test is done with the endomorphisms of the curves [1], and the scalars are
    u^2 (127 bits) in G1 and u (64 bits) in G2, where u = -0xd201000000010000 is the parameter of
    the curve:

        r = u^4 - u^2 + 1
        q = (u-1)^2 * r / 3 + u
        #E(Fq)   = h1*r, with h1 = (u-1)^2 / 3        E:  y^2 = x^3 + 4
        #E'(Fq2) = h2*r                               E': y^2 = x^3 + 4*(1+i)

    G1: phi(x, y) = (beta*x, y), where beta is a primitive cube root of unity of Fq, is an
    endomorphism of E that fulfills phi^2 + phi + 1 = 0. A point P of E is in G1 if and only if

        phi(P) + u^2*P == 0

      - The endomorphism phi + u^2 has degree u^4 - u^2 + 1 = r (the norm of u^2 + w in Z[w],
        w^2 + w + 1 = 0), so its kernel has r points at most. As r is prime, the order of a point
        of the kernel is 1 or r.
      - -u^2 is a root of x^2 + x + 1 modulo r. For one of the two values of beta, phi multiplies
        the points of G1 by it.

    G2: psi(x, y) = (cx*conj(x), cy*conj(y)) is the endomorphism of E' that the Frobenius of E
    gives through the twist. It fulfills psi^2 - t*psi + q = 0, with t = u + 1, and it multiplies
    the points of G2 by q, which is u modulo r. A point P of E'(Fq2) is in G2 if and only if

        psi(P) == u*P

      - The endomorphism psi - u has degree q - u*t + u^2 = q - u = h1*r, so the order of a point
        of its kernel divides h1*r. The order of a point of E'(Fq2) divides h2*r. As h1 and h2
        have no common factor [2], the order divides r.

    The constants beta, cx and cy are not written here: they are calculated from the generators
    (see buildBls12381Params), with the checks that make them the ones of the proof.

    [1] M. Scott. A note on group membership tests for G1, G2 and GT on BLS pairing-friendly
        curves. https://eprint.iacr.org/2021/1130
    [2] Y. El Housni, A. Guillevic, T. Piellard. Co-factor clearing and subgroup membership
        testing on pairing-friendly curves. https://eprint.iacr.org/2022/352
*/

// The parameter of BLS12-381 is u = -BLS12381_U
const BLS12381_U = 0xd201000000010000n;

const paramsOfCurve = new WeakMap();

/*
    Returns the index of the first point of the buffer that is not in the subgroup of order r,
    or -1 if all of them are.

    buffLEM: Points of G1 or G2 of BLS12-381 in affine coordinates (little endian montgomery)
*/
export async function findPointOutOfSubgroupBls12381(curve, groupName, buffLEM) {
    if (curve.name != "bls12381") throw new Error("Subgroup check of bls12381: Invalid curve " + curve.name);

    if (groupName == "G1") return await findPointOutOfG1(curve, buffLEM);
    if (groupName == "G2") return await findPointOutOfG2(curve, buffLEM);

    throw new Error("Subgroup check of bls12381: Invalid group " + groupName);
}

// phi(P) + u^2*P == 0, that is, u^2*P == (beta*x, -y)
async function findPointOutOfG1(curve, buffLEM) {
    const G = curve.G1;
    const F = G.F;
    const sG = F.n8*2;
    const nPoints = buffLEM.byteLength / sG;
    const {u2, beta} = getBls12381Params(curve);

    const buffU2 = await G.batchApplyKey(buffLEM, u2, curve.Fr.one);

    for (let i=0; i<nPoints; i++) {
        const o = i*sG;
        const expectedX = F.mul(beta, buffLEM.subarray(o, o + F.n8));
        const expectedY = F.neg(buffLEM.subarray(o + F.n8, o + sG));
        if (!equalBytes(buffU2, o, expectedX, 0, F.n8) || !equalBytes(buffU2, o + F.n8, expectedY, 0, F.n8)) return i;
    }

    return -1;
}

// psi(P) == u*P. As u is negative, |u|*P == -psi(P) = (cx*conj(x), -cy*conj(y))
async function findPointOutOfG2(curve, buffLEM) {
    const G = curve.G2;
    const F = G.F;
    const sG = F.n8*2;
    const nPoints = buffLEM.byteLength / sG;
    const {u, cx, cyNeg} = getBls12381Params(curve);

    const buffU = await G.batchApplyKey(buffLEM, u, curve.Fr.one);

    for (let i=0; i<nPoints; i++) {
        const o = i*sG;
        const expectedX = F.mul(cx, conjugate(F, buffLEM.subarray(o, o + F.n8)));
        const expectedY = F.mul(cyNeg, conjugate(F, buffLEM.subarray(o + F.n8, o + sG)));
        if (!equalBytes(buffU, o, expectedX, 0, F.n8) || !equalBytes(buffU, o + F.n8, expectedY, 0, F.n8)) return i;
    }

    return -1;
}

function getBls12381Params(curve) {
    let params = paramsOfCurve.get(curve);
    if (!params) {
        params = buildBls12381Params(curve);
        paramsOfCurve.set(curve, params);
    }
    return params;
}

/*
    Calculates the constants of the endomorphisms from the generators of the groups, and checks
    what the tests need to be valid. It throws an error if the curve is not the expected one.
*/
export function buildBls12381Params(curve) {
    const U = BLS12381_U;
    const assert = (condition, msg) => {
        if (!condition) throw new Error("Subgroup check of bls12381: " + msg);
    };

    // The parameters of the curve are the ones of the BLS12 family for u = -U
    const h1 = (U + 1n)**2n / 3n;
    const h2 = Scalar.fromRprLE(curve.G2.cofactor, 0, curve.G2.cofactor.byteLength);
    assert(curve.r == U**4n - U**2n + 1n, "r is not the expected one");
    assert(curve.q == h1 * curve.r - U, "q is not the expected one");
    assert(Scalar.fromRprLE(curve.G1.cofactor, 0, curve.G1.cofactor.byteLength) == h1, "The cofactor of G1 is not the expected one");
    assert(gcd(h1, h2) == 1n, "The cofactors of G1 and G2 have a common factor");

    const F1 = curve.G1.F;
    const F2 = curve.G2.F;

    // G1: u^2*g == -phi(g) = (beta*x, -y)
    const g1 = curve.G1.gAffine;
    const g1U2 = curve.G1.toAffine(curve.G1.timesScalar(g1, U*U));
    const beta = F1.div(g1U2.subarray(0, F1.n8), g1.subarray(0, F1.n8));
    // beta is a primitive cube root of unity, so phi is an endomorphism of the curve that fulfills phi^2 + phi + 1 = 0
    assert(F1.eq(F1.mul(F1.square(beta), beta), F1.one) && !F1.eq(beta, F1.one), "beta is not a primitive cube root of unity");
    assert(F1.eq(g1U2.subarray(F1.n8), F1.neg(g1.subarray(F1.n8))), "phi does not multiply the points of G1 by -u^2");

    // G2: |u|*g == -psi(g) = (cx*conj(x), -cy*conj(y))
    const g2 = curve.G2.gAffine;
    const g2U = curve.G2.toAffine(curve.G2.timesScalar(g2, U));
    const cx = F2.div(g2U.subarray(0, F2.n8), conjugate(F2, g2.subarray(0, F2.n8)));
    const cyNeg = F2.div(g2U.subarray(F2.n8), conjugate(F2, g2.subarray(F2.n8)));
    // (x, y) -> (cx*conj(x), cy*conj(y)) takes the points of E' to points of E' if and only if
    // cy^2 == cx^3 and cy^2*conj(b) == b. The maps that do it are psi and its compositions with
    // the automorphisms of E', and psi is the only one of them that multiplies the points of G2 by u.
    const cy2 = F2.square(cyNeg);
    assert(F2.eq(cy2, F2.mul(F2.square(cx), cx)) && F2.eq(F2.mul(cy2, conjugate(F2, curve.G2.b)), curve.G2.b), "psi is not an endomorphism of the curve");

    return {
        u: curve.Fr.e(U),
        u2: curve.Fr.e(U*U),
        beta,
        cx,
        cyNeg,
    };
}

// The conjugate of an element of Fq2: a + b*i -> a - b*i
function conjugate(F2, a) {
    return F2.op1("_conjugate", a);
}

function equalBytes(buffA, oA, buffB, oB, len) {
    for (let i=0; i<len; i++) {
        if (buffA[oA + i] != buffB[oB + i]) return false;
    }
    return true;
}

function gcd(a, b) {
    while (b != 0n) {
        [a, b] = [b, a % b];
    }
    return a;
}
